/* global Buffer, process, setTimeout, clearTimeout, __dirname */
// One listener per open pairing screen. A QR grants only a single upload, never
// a widget sign-in, an HA connection, a file browser or access to earlier clips.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { randomBytes, timingSafeEqual, X509Certificate } = require('node:crypto');
const { isIPv4 } = require('node:net');

const {
  MAX_BYTES,
  OUTLINE_LIMIT,
  parseOutline,
  TYPES,
  parseMarks,
  parseStatus,
  isClip,
} = require('./transfer.js');
const LIFETIME_MS = 15 * 60 * 1000;
const FILES = new Map([
  ['/', ['phone.html', 'text/html']],
  ['/phone.css', ['phone.css', 'text/css']],
  ['/phone.js', ['phone.js', 'text/javascript']],
  ['/local-phone.js', ['local-phone.js', 'text/javascript']],
  ['/peer.js', ['peer.js', 'text/javascript']],
  ['/transfer.js', ['transfer.js', 'text/javascript']],
  ['/quality.js', ['quality.js', 'text/javascript']],
  ['/geometry.js', ['geometry.js', 'text/javascript']],
]);
const secret = () => randomBytes(24).toString('base64url');

function candidates(interfaces = os.networkInterfaces()) {
  const addresses = Object.values(interfaces)
    .flat()
    .filter((entry) => {
      if (!entry || entry.internal || !isIPv4(entry.address)) return false;
      const [a, b] = entry.address.split('.').map(Number);
      return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
    })
    .map((entry) => entry.address);
  return [...new Set(addresses)];
}

function settings(env, addresses, selected) {
  const { HADW_SCAN_CERT: cert, HADW_SCAN_KEY: key, HADW_SCAN_HOST: hostname } = env;
  if ((cert || key || hostname) && !(cert && key)) throw new Error('tls');
  const address = selected || env.HADW_SCAN_ADDRESS || addresses[0];
  if (!addresses.includes(address)) throw new Error('network');
  if (hostname && !/^(?=.{1,253}$)[a-z0-9][a-z0-9.-]*[a-z0-9]$/i.test(hostname))
    throw new Error('tls');
  const host = hostname?.toLowerCase() || address;
  if (!cert) return { address, host, tls: null };
  const chain = fs.readFileSync(cert);
  const leaf = new X509Certificate(chain);
  const name = isIPv4(host) ? leaf.checkIP(host) : leaf.checkHost(host);
  if (!name || Date.parse(leaf.validFrom) > Date.now() || Date.parse(leaf.validTo) <= Date.now())
    throw new Error('tls');
  return { address, host, tls: { cert: chain, key: fs.readFileSync(key), minVersion: 'TLSv1.2' } };
}

function authorized(req, expected) {
  const auth = req.headers.authorization;
  if (!expected || typeof auth !== 'string') return false;
  const claimed = Buffer.from(auth),
    actual = Buffer.from('Bearer ' + expected);
  return claimed.length === actual.length && timingSafeEqual(claimed, actual);
}

function createCaptureSessions({
  addresses = candidates,
  env = process.env,
  lifetime = LIFETIME_MS,
  maximum = MAX_BYTES,
  issueCertificate = null,
  hostedOrigin = null,
  locale = () => ({ language: 'en', messages: {} }),
} = {}) {
  let active = null,
    certificate = null;
  function clearCertificate() {
    if (!certificate) return;
    certificate.tls.key.fill(0);
    try {
      certificate.cleanup();
    } catch {
      /* Only the public certificate is left on disk. */
    }
    certificate = null;
  }
  function certificatePath(owner, id) {
    return active && active.id === id && active.owner === owner && active.temporary
      ? certificate?.share
      : null;
  }
  function close() {
    stop();
    clearCertificate();
  }
  function stop(id) {
    if (!active || (id !== undefined && active.id !== id)) return;
    const current = active;
    active = null;
    clearTimeout(current.timer);
    current.unsubscribe?.();
    current.video = null;
    current.server.close();
    current.server.closeAllConnections();
  }

  async function start(owner, selected, temporary) {
    stop();
    // A hosted scan has no listening socket, certificate or upload token on
    // the main process. Only an explicit local choice starts a LAN server.
    if (
      hostedOrigin &&
      selected === undefined &&
      temporary === undefined &&
      !(env.HADW_SCAN_CERT || env.HADW_SCAN_KEY || env.HADW_SCAN_HOST)
    ) {
      // A single known LAN address can be sent inside the encrypted offer
      // as a fallback for Wi-Fi networks that suppress multicast DNS.
      const local = addresses();
      return {
        direct: true,
        origin: hostedOrigin,
        address: local.length === 1 ? local[0] : undefined,
      };
    }
    const choices = addresses();
    if (!choices.length) return { error: 'network' };
    let opts;
    try {
      opts = settings(env, choices, selected);
    } catch (err) {
      return { error: err.message === 'network' ? 'network' : 'tls' };
    }
    if (certificate && certificate.expiresAt <= Date.now()) clearCertificate();
    const supportsSetup = !!issueCertificate && !opts.tls;
    const useTest =
      supportsSetup &&
      (temporary === true || (temporary === undefined && certificate?.address === opts.address));
    if (useTest) {
      if (certificate?.address !== opts.address) {
        clearCertificate();
        try {
          certificate = issueCertificate(opts.address);
        } catch {
          return { error: 'setup' };
        }
      }
      opts.tls = certificate.tls;
    }
    const current = {
      temporary: useTest,
      id: secret(),
      pairKey: secret(),
      token: null,
      phase: 'waiting',
      expiresAt: Date.now() + lifetime,
      video: null,
      uploading: false,
      owner,
    };
    const remaining = () => ({ remaining: Math.max(0, current.expiresAt - Date.now()), maximum });
    const onRequest = (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'self'; media-src 'self' blob:; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      );
      const reply = (status, body) => {
        res.statusCode = status;
        if (status >= 400) res.setHeader('Connection', 'close');
        res.setHeader('Content-Type', 'application/json');
        res.end(body ? JSON.stringify(body) : undefined);
      };
      if (active !== current || Date.now() >= current.expiresAt || current.video) return reply(410);
      if (
        req.headers.host !== current.host ||
        (req.headers.origin && req.headers.origin !== current.origin)
      )
        return reply(403);
      if (req.method === 'GET' && FILES.has(req.url)) {
        const [file, type] = FILES.get(req.url);
        res.setHeader('Content-Type', type + '; charset=utf-8');
        fs.readFile(path.join(__dirname, file), (error, buffer) => {
          if (error) return reply(500);
          res.end(buffer);
        });
        return;
      }
      if (req.method === 'GET' && req.url === '/strings') return reply(200, locale());
      if (req.method !== 'POST' || req.headers.origin !== current.origin) return reply(403);
      if (req.url === '/pair' && authorized(req, current.pairKey)) {
        current.token = secret();
        current.pairKey = null;
        current.phase = 'connected';
        return reply(200, { token: current.token, ...remaining() });
      }
      if (!authorized(req, current.token)) return reply(403);
      if (req.url === '/status') {
        const status = parseStatus(
          req.headers['x-capture-phase'],
          req.headers['x-capture-progress']
        );
        if (!status) return reply(400);
        if (!current.uploading) Object.assign(current, status);
        return reply(200, remaining());
      }
      const outline = req.url === '/outline';
      if (!outline && req.url !== '/clip') return reply(404);
      if (current.uploading) return reply(409);
      const type = req.headers['content-type']?.split(';')[0];
      const size = Number(req.headers['content-length']);
      if (!Number.isSafeInteger(size) || size < 16 || size > (outline ? OUTLINE_LIMIT : maximum))
        return reply(413);
      if (outline ? type !== 'application/json' : !TYPES.has(type)) return reply(415);
      const lens =
        req.headers['x-capture-lens'] === undefined
          ? undefined
          : Number(req.headers['x-capture-lens']);
      if (lens !== undefined && (!Number.isFinite(lens) || lens < 0.5 || lens > 2.5))
        return reply(400);
      const marks = parseMarks(req.headers['x-capture-marks']);
      if (!marks) return reply(400);
      current.uploading = true;
      current.phase = 'uploading';
      const chunks = [];
      let total = 0;
      const reset = () => {
        current.uploading = false;
        current.phase = 'review';
        chunks.length = 0;
      };
      req.on('error', reset);
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > size || active !== current) {
          reset();
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (active !== current || Date.now() >= current.expiresAt) return reply(410);
        const data = Buffer.concat(chunks, total);
        const capture = outline
          ? parseOutline(data.toString('utf8'))
          : isClip(data, type) && { type, marks, data, ...(lens !== undefined && { lens }) };
        if (total !== size || !capture) {
          reset();
          return reply(415);
        }
        current.video = capture;
        current.phase = 'received';
        current.token = null;
        res.setHeader('Connection', 'close');
        reply(201, { ok: true });
        current.server.close();
      });
    };
    let server;
    try {
      server = opts.tls ? https.createServer(opts.tls, onRequest) : http.createServer(onRequest);
    } catch {
      return { error: 'tls' };
    }
    current.server = server;
    server.requestTimeout = 90000;
    server.headersTimeout = 10000;
    server.maxConnections = 8;
    server.setTimeout(30000, (socket) => socket.destroy());
    active = current;
    const abandon = () => stop(current.id);
    const closeOnNavigation = ({ isSameDocument, isMainFrame }) => {
      if (!isSameDocument && isMainFrame) abandon();
    };
    owner.once('destroyed', abandon);
    owner.once('render-process-gone', abandon);
    owner.on('did-start-navigation', closeOnNavigation);
    current.unsubscribe = () => {
      owner.removeListener('destroyed', abandon);
      owner.removeListener('render-process-gone', abandon);
      owner.removeListener('did-start-navigation', closeOnNavigation);
    };
    current.timer = setTimeout(abandon, lifetime);
    current.timer.unref?.();
    return new Promise((resolve) => {
      server.once('error', () => {
        abandon();
        resolve({ error: 'network' });
      });
      server.once('close', () => resolve({ error: 'closed' }));
      server.listen(0, opts.address, () => {
        if (active !== current) {
          server.close();
          resolve({ error: 'closed' });
          return;
        }
        current.host = opts.host + ':' + server.address().port;
        current.origin = (opts.tls ? 'https://' : 'http://') + current.host;
        resolve({
          id: current.id,
          url: current.origin + '/#' + current.pairKey,
          expiresAt: current.expiresAt,
          addresses: choices,
          address: opts.address,
          secure: !!opts.tls,
          supportsSetup,
          certificate: useTest
            ? { issuer: certificate.issuer, fingerprint: certificate.fingerprint }
            : null,
        });
      });
    });
  }

  function read(owner, id) {
    if (!active || active.owner !== owner || active.id !== id) return { phase: 'expired' };
    const { phase, video } = active;
    if (!video)
      return phase === 'recording' && active.progress
        ? { phase, progress: active.progress }
        : { phase };
    stop(id);
    return { phase, video };
  }
  return { start, stop, read, certificatePath, close };
}
module.exports = { createCaptureSessions, candidates, parseMarks, MAX_BYTES };
