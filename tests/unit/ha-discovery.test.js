/**
 * @jest-environment node
 */

const { EventEmitter } = require('events');
const {
  HA_MDNS_SERVICE,
  buildMdnsPtrQuery,
  discoverHomeAssistantServers,
  encodeDnsName,
  extractDiscoveredServersFromRecords,
  parseDnsMessage,
} = require('../../src/ha-discovery.cjs');

function buildDnsRecord(name, type, rdata) {
  const encodedName = encodeDnsName(name);
  const meta = Buffer.alloc(10);
  meta.writeUInt16BE(type, 0);
  meta.writeUInt16BE(1, 2); // IN
  meta.writeUInt32BE(120, 4); // TTL
  meta.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([encodedName, meta, rdata]);
}

function buildTxtData(entries) {
  return Buffer.concat(
    entries.map((entry) => {
      const buf = Buffer.from(entry, 'utf8');
      return Buffer.concat([Buffer.from([buf.length]), buf]);
    })
  );
}

function buildMockMdnsResponse() {
  const instance = `Home.${HA_MDNS_SERVICE}`;
  const ptr = buildDnsRecord(HA_MDNS_SERVICE, 12, encodeDnsName(instance));
  const srvHeader = Buffer.alloc(6);
  srvHeader.writeUInt16BE(0, 0);
  srvHeader.writeUInt16BE(0, 2);
  srvHeader.writeUInt16BE(8123, 4);
  const srv = buildDnsRecord(
    instance,
    33,
    Buffer.concat([srvHeader, encodeDnsName('homeassistant.local')])
  );
  const txt = buildDnsRecord(
    instance,
    16,
    buildTxtData([
      'location_name=My Smart Home',
      'version=2026.10.0',
      'internal_url=http://192.168.1.50:8123',
    ])
  );
  const aRecord = buildDnsRecord('homeassistant.local', 1, Buffer.from([192, 168, 1, 50]));

  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x8400, 2); // Response
  header.writeUInt16BE(4, 6); // ANCOUNT = 4
  return Buffer.concat([header, ptr, srv, txt, aRecord]);
}

describe('ha-discovery', () => {
  test('builds a valid mDNS PTR query for _home-assistant._tcp.local', () => {
    const query = buildMdnsPtrQuery();
    expect(query.readUInt16BE(4)).toBe(1);
    expect(query.includes(Buffer.from('_home-assistant', 'utf8'))).toBe(true);
  });

  test('parses mDNS PTR/SRV/TXT/A records into normalized Home Assistant servers', () => {
    const packet = buildMockMdnsResponse();
    const records = parseDnsMessage(packet);
    const servers = extractDiscoveredServersFromRecords(records);

    expect(servers).toEqual([
      {
        url: 'http://192.168.1.50:8123',
        name: 'My Smart Home',
        version: '2026.10.0',
        source: 'mdns',
      },
    ]);
  });

  test('combines mDNS results and direct homeassistant.local probes with deduplication', async () => {
    const createSocket = () => {
      const sock = new EventEmitter();
      sock.bind = (_port, cb) => cb();
      sock.send = () => {
        setTimeout(() => sock.emit('message', buildMockMdnsResponse()), 5);
      };
      sock.close = jest.fn();
      return sock;
    };

    const fetchText = jest.fn(async (url) => {
      if (
        url === 'http://homeassistant.local:8123/auth/providers' ||
        url === 'http://192.168.1.50:8123/auth/providers'
      ) {
        return { status: 200, body: JSON.stringify({ providers: [{ type: 'homeassistant' }] }) };
      }
      throw new Error('ECONNREFUSED');
    });

    const result = await discoverHomeAssistantServers({
      timeoutMs: 250,
      createSocket,
      fetchText,
    });

    expect(result.servers).toEqual([
      {
        url: 'http://192.168.1.50:8123',
        name: 'My Smart Home',
        version: '2026.10.0',
        source: 'mdns',
      },
      {
        url: 'http://homeassistant.local:8123',
        name: 'Home Assistant',
        version: '',
        source: 'probe',
      },
    ]);
  });

  test('leaves out an announced address that does not answer as Home Assistant', async () => {
    const createSocket = () => {
      const sock = new EventEmitter();
      sock.bind = (_port, cb) => cb();
      sock.send = () => {
        setTimeout(() => sock.emit('message', buildMockMdnsResponse()), 5);
      };
      sock.close = jest.fn();
      return sock;
    };
    // Something on the network announced itself as Home Assistant, and is a web page of its own.
    const fetchText = jest.fn(async () => ({ status: 200, body: '<html>Sign in</html>' }));

    const result = await discoverHomeAssistantServers({ timeoutMs: 250, createSocket, fetchText });

    expect(fetchText).toHaveBeenCalledWith(
      'http://192.168.1.50:8123/auth/providers',
      expect.any(Object)
    );
    expect(result.servers).toEqual([]);
  });
});
