/* global Buffer, setTimeout, clearTimeout */
'use strict';

/**
 * Local Home Assistant discovery for the main process.
 *
 * Combines two lightweight, zero-dependency discovery paths:
 * 1. An mDNS DNS-SD PTR query for `_home-assistant._tcp.local` on 224.0.0.251:5353, parsing PTR,
 *    SRV, TXT, A, and AAAA records from any responding Home Assistant instances.
 * 2. Parallel probes of the standard `http://homeassistant.local:8123` and
 *    `http://homeassistant.local` endpoints via `/auth/providers`, so discovery still works when
 *    UDP multicast is filtered on a workstation or VM.
 *
 * Anything on the network can answer an mDNS query, and the answer names its own address
 * (`internal_url`, `base_url`). So an announced address is only listed once it answers
 * `/auth/providers` as Home Assistant does, the same check the two guesses get: a first-run user is
 * never offered, as "found on your local network", an address that is not a Home Assistant.
 */

const dgram = require('dgram');
const {
  HOME_ASSISTANT_PORT,
  isAuthProvidersAnswer,
  normalizeAddress,
} = require('./address-check.cjs');

const MDNS_ADDRESS = '224.0.0.251';
const MDNS_PORT = 5353;
const HA_MDNS_SERVICE = '_home-assistant._tcp.local';
const DEFAULT_DISCOVERY_TIMEOUT_MS = 2500;
// How long an announced address has to answer, and how many announcements are looked at.
const MDNS_VERIFY_TIMEOUT_MS = 1500;
const MAX_MDNS_SERVERS = 8;
const DEFAULT_PROBE_URLS = Object.freeze([
  `http://homeassistant.local:${HOME_ASSISTANT_PORT}`,
  'http://homeassistant.local',
]);

const DNS_TYPE_A = 1;
const DNS_TYPE_PTR = 12;
const DNS_TYPE_TXT = 16;
const DNS_TYPE_AAAA = 28;
const DNS_TYPE_SRV = 33;

/**
 * Encodes a domain name into DNS wire-format labels terminated by a zero length byte.
 *
 * @param {string} name
 * @returns {Buffer}
 */
function encodeDnsName(name) {
  const labels = String(name || '')
    .replace(/\.$/, '')
    .split('.')
    .filter(Boolean);
  const parts = [];
  for (const label of labels) {
    const buf = Buffer.from(label, 'utf8');
    if (buf.length > 63) throw new Error(`DNS label too long: ${label}`);
    parts.push(Buffer.from([buf.length]), buf);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

/**
 * Builds a standard mDNS PTR query packet for `_home-assistant._tcp.local`.
 *
 * @param {string} [serviceName]
 * @returns {Buffer}
 */
function buildMdnsPtrQuery(serviceName = HA_MDNS_SERVICE) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // Transaction ID (0 for mDNS)
  header.writeUInt16BE(0, 2); // Standard query
  header.writeUInt16BE(1, 4); // QDCOUNT = 1
  const qname = encodeDnsName(serviceName);
  const trailer = Buffer.alloc(4);
  trailer.writeUInt16BE(DNS_TYPE_PTR, 0); // QTYPE = PTR
  trailer.writeUInt16BE(0x0001, 2); // QCLASS = IN
  return Buffer.concat([header, qname, trailer]);
}

/**
 * Reads a DNS name at `offset` (handling compression pointers safely against cycles).
 *
 * @param {Buffer} buffer
 * @param {number} offset
 * @returns {{ name: string, nextOffset: number } | null}
 */
function readDnsName(buffer, offset) {
  const labels = [];
  const visited = new Set();
  let cursor = offset;
  let nextOffset = -1;

  while (cursor < buffer.length) {
    if (visited.has(cursor)) return null;
    visited.add(cursor);

    const len = buffer[cursor];
    if (len === 0) {
      if (nextOffset === -1) nextOffset = cursor + 1;
      return { name: labels.join('.'), nextOffset };
    }
    if ((len & 0xc0) === 0xc0) {
      if (cursor + 1 >= buffer.length) return null;
      const pointer = ((len & 0x3f) << 8) | buffer[cursor + 1];
      if (pointer >= buffer.length) return null;
      if (nextOffset === -1) nextOffset = cursor + 2;
      cursor = pointer;
      continue;
    }
    if ((len & 0xc0) !== 0) return null;
    const end = cursor + 1 + len;
    if (end > buffer.length) return null;
    labels.push(buffer.subarray(cursor + 1, end).toString('utf8'));
    cursor = end;
  }

  return null;
}

/**
 * Parses TXT record key=value entries from a DNS resource record data slice.
 *
 * @param {Buffer} buffer
 * @param {number} offset
 * @param {number} rdLength
 * @returns {Record<string, string>}
 */
function parseTxtRecord(buffer, offset, rdLength) {
  const end = Math.min(buffer.length, offset + rdLength);
  const entries = {};
  let cursor = offset;
  while (cursor < end) {
    const len = buffer[cursor++];
    if (len === 0) continue;
    if (cursor + len > end) break;
    const item = buffer.subarray(cursor, cursor + len).toString('utf8');
    cursor += len;
    const eq = item.indexOf('=');
    if (eq > 0) {
      const key = item.slice(0, eq).trim().toLowerCase();
      const value = item.slice(eq + 1).trim();
      if (key) entries[key] = value;
    }
  }
  return entries;
}

/**
 * Formats a 16-byte IPv6 address buffer into canonical colon-hex notation.
 *
 * @param {Buffer} slice
 * @returns {string}
 */
function formatIpv6(slice) {
  const groups = [];
  for (let index = 0; index < 16; index += 2) {
    groups.push(slice.readUInt16BE(index).toString(16));
  }
  return groups.join(':');
}

/**
 * Parses answer, authority, and additional records from a DNS/mDNS UDP packet.
 *
 * @param {Buffer} buffer
 * @returns {Array<object>}
 */
function parseDnsMessage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return [];
  const qdCount = buffer.readUInt16BE(4);
  const anCount = buffer.readUInt16BE(6);
  const nsCount = buffer.readUInt16BE(8);
  const arCount = buffer.readUInt16BE(10);
  let cursor = 12;

  for (let i = 0; i < qdCount; i += 1) {
    const qname = readDnsName(buffer, cursor);
    if (!qname || qname.nextOffset + 4 > buffer.length) return [];
    cursor = qname.nextOffset + 4;
  }

  const records = [];
  const totalRecords = anCount + nsCount + arCount;
  for (let i = 0; i < totalRecords; i += 1) {
    const rrName = readDnsName(buffer, cursor);
    if (!rrName || rrName.nextOffset + 10 > buffer.length) break;
    cursor = rrName.nextOffset;
    const type = buffer.readUInt16BE(cursor);
    const rdLength = buffer.readUInt16BE(cursor + 8);
    const dataOffset = cursor + 10;
    const dataEnd = dataOffset + rdLength;
    if (dataEnd > buffer.length) break;

    if (type === DNS_TYPE_PTR) {
      const target = readDnsName(buffer, dataOffset);
      if (target?.name) {
        records.push({ type: 'PTR', name: rrName.name.toLowerCase(), target: target.name });
      }
    } else if (type === DNS_TYPE_SRV && rdLength >= 6) {
      const port = buffer.readUInt16BE(dataOffset + 4);
      const target = readDnsName(buffer, dataOffset + 6);
      if (target?.name) {
        records.push({
          type: 'SRV',
          name: rrName.name.toLowerCase(),
          port,
          target: target.name.toLowerCase(),
        });
      }
    } else if (type === DNS_TYPE_TXT) {
      records.push({
        type: 'TXT',
        name: rrName.name.toLowerCase(),
        data: parseTxtRecord(buffer, dataOffset, rdLength),
      });
    } else if (type === DNS_TYPE_A && rdLength === 4) {
      const ip = `${buffer[dataOffset]}.${buffer[dataOffset + 1]}.${buffer[dataOffset + 2]}.${buffer[dataOffset + 3]}`;
      records.push({ type: 'A', name: rrName.name.toLowerCase(), address: ip });
    } else if (type === DNS_TYPE_AAAA && rdLength === 16) {
      records.push({
        type: 'AAAA',
        name: rrName.name.toLowerCase(),
        address: formatIpv6(buffer.subarray(dataOffset, dataEnd)),
      });
    }

    cursor = dataEnd;
  }

  return records;
}

function formatInstanceLabel(instanceName) {
  const suffix = `.${HA_MDNS_SERVICE}`;
  const lower = String(instanceName || '').toLowerCase();
  const raw = lower.endsWith(suffix)
    ? String(instanceName).slice(0, instanceName.length - suffix.length)
    : String(instanceName || '');
  return raw.trim();
}

/**
 * Extracts normalized Home Assistant server entries from collected mDNS DNS records.
 *
 * @param {Array<object>} records
 * @returns {Array<{ url: string, name: string, version: string, source: 'mdns' }>}
 */
function extractDiscoveredServersFromRecords(records) {
  const instances = new Set();
  const srvs = new Map();
  const txts = new Map();
  const ipv4ByHost = new Map();

  for (const record of records || []) {
    if (!record || typeof record !== 'object') continue;
    if (record.type === 'PTR' && record.name === HA_MDNS_SERVICE && record.target) {
      instances.add(record.target);
    } else if (record.type === 'SRV' && record.name?.endsWith(`.${HA_MDNS_SERVICE}`)) {
      instances.add(record.name);
      srvs.set(record.name.toLowerCase(), record);
    } else if (record.type === 'TXT' && record.name?.endsWith(`.${HA_MDNS_SERVICE}`)) {
      instances.add(record.name);
      const prev = txts.get(record.name.toLowerCase()) || {};
      txts.set(record.name.toLowerCase(), { ...prev, ...(record.data || {}) });
    } else if (record.type === 'A' && record.name && record.address) {
      if (!ipv4ByHost.has(record.name)) ipv4ByHost.set(record.name, record.address);
    }
  }

  const byUrl = new Map();
  for (const instance of instances) {
    const key = instance.toLowerCase();
    const srv = srvs.get(key);
    const txt = txts.get(key) || {};
    const name = txt.location_name || formatInstanceLabel(instance) || 'Home Assistant';
    const version = txt.version || '';

    const candidates = [txt.internal_url, txt.base_url];
    if (srv?.target && srv.port) {
      const portPart = srv.port === 80 ? '' : `:${srv.port}`;
      candidates.push(`http://${srv.target}${portPart}`);
      const ipv4 = ipv4ByHost.get(srv.target);
      if (ipv4) candidates.push(`http://${ipv4}${portPart}`);
    }

    const url = candidates.map((candidate) => normalizeAddress(candidate)).find(Boolean);
    if (!url || byUrl.has(url)) continue;
    byUrl.set(url, { url, name, version, source: 'mdns' });
  }

  return Array.from(byUrl.values());
}

/**
 * Probes a candidate Home Assistant base URL by checking `/auth/providers`.
 *
 * @param {string} baseUrl
 * @param {(url: string, options: object) => Promise<{ status: number, body: string }>} fetchText
 * @param {number} timeoutMs
 * @returns {Promise<{ url: string, name: string, version: string, source: 'probe' } | null>}
 */
async function probeHomeAssistantUrl(baseUrl, fetchText, timeoutMs) {
  const normalized = normalizeAddress(baseUrl);
  if (!normalized || typeof fetchText !== 'function') return null;
  try {
    const response = await fetchText(`${normalized}/auth/providers`, { timeoutMs });
    if (
      response &&
      response.status >= 200 &&
      response.status < 300 &&
      isAuthProvidersAnswer(response.body)
    ) {
      return {
        url: normalized,
        name: 'Home Assistant',
        version: '',
        source: 'probe',
      };
    }
  } catch {
    // Unreachable or not Home Assistant; discovery treats misses as normal.
  }
  return null;
}

/**
 * Queries the local network over mDNS for `_home-assistant._tcp.local` services.
 *
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
function queryMdnsHomeAssistant({
  timeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS,
  createSocket = () => dgram.createSocket({ type: 'udp4', reuseAddr: true }),
} = {}) {
  return new Promise((resolve) => {
    const records = [];
    let socket = null;
    let settled = false;
    let timer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (socket) {
        try {
          socket.close();
        } catch {
          /* Socket already closed */
        }
      }
      resolve(extractDiscoveredServersFromRecords(records));
    };

    try {
      socket = createSocket();
    } catch {
      finish();
      return;
    }

    timer = setTimeout(finish, Math.max(200, timeoutMs));
    timer.unref?.();

    socket.on('error', () => finish());
    socket.on('message', (message) => {
      try {
        records.push(...parseDnsMessage(message));
      } catch {
        /* Ignore malformed packets */
      }
    });

    try {
      socket.bind(0, () => {
        try {
          const query = buildMdnsPtrQuery(HA_MDNS_SERVICE);
          socket.send(query, 0, query.length, MDNS_PORT, MDNS_ADDRESS, () => {});
        } catch {
          finish();
        }
      });
    } catch {
      finish();
    }
  });
}

/**
 * Discovers Home Assistant servers on the local network using both mDNS and direct
 * `homeassistant.local` probing, returning a deduplicated list of normalized servers.
 *
 * @param {object} [options]
 * @returns {Promise<{ servers: Array<{ url: string, name: string, version: string, source: string }> }>}
 */
async function discoverHomeAssistantServers({
  timeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS,
  fetchText = null,
  createSocket = undefined,
  probeUrls = DEFAULT_PROBE_URLS,
} = {}) {
  const mdnsPromise = queryMdnsHomeAssistant({
    timeoutMs,
    ...(createSocket ? { createSocket } : {}),
  });
  const probePromises = (Array.isArray(probeUrls) ? probeUrls : []).map((url) =>
    probeHomeAssistantUrl(url, fetchText, timeoutMs)
  );

  // Each announced address is checked as soon as the announcements are in, while the two guesses
  // are still being probed.
  const verifiedMdnsPromise = mdnsPromise.then((announced) =>
    Promise.all(
      announced.slice(0, MAX_MDNS_SERVERS).map(async (server) => {
        const answered = await probeHomeAssistantUrl(
          server.url,
          fetchText,
          Math.min(timeoutMs, MDNS_VERIFY_TIMEOUT_MS)
        );
        return answered ? server : null;
      })
    )
  );
  const [mdnsServers, ...probedServers] = await Promise.all([
    verifiedMdnsPromise,
    ...probePromises,
  ]);
  const byUrl = new Map();

  for (const server of mdnsServers) {
    if (server?.url && !byUrl.has(server.url)) {
      byUrl.set(server.url, server);
    }
  }
  for (const server of probedServers) {
    if (server?.url && !byUrl.has(server.url)) {
      byUrl.set(server.url, server);
    }
  }

  return { servers: Array.from(byUrl.values()) };
}

module.exports = {
  DEFAULT_DISCOVERY_TIMEOUT_MS,
  DEFAULT_PROBE_URLS,
  HA_MDNS_SERVICE,
  MDNS_ADDRESS,
  MDNS_PORT,
  buildMdnsPtrQuery,
  discoverHomeAssistantServers,
  encodeDnsName,
  extractDiscoveredServersFromRecords,
  parseDnsMessage,
  probeHomeAssistantUrl,
  queryMdnsHomeAssistant,
};
