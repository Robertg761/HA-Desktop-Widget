/* global WebSocketPair */
import { isWithinLimit } from '../shared/rate-limit-key.js';

const LIFETIME = 15 * 60 * 1000;
const MAX_SIGNAL = 16 * 1024;
const PATH = /^\/v1\/(desktop|phone)\/([A-Za-z0-9_-]{43})$/;

function reject(status) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

// The service has no POST, upload, account, analytics or media endpoint.
export async function handleScanner(request, env, assets) {
  const url = new URL(request.url);
  if (url.search || request.method !== 'GET') return reject(404);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 308);
  }
  const match = PATH.exec(url.pathname);
  if (match) {
    const [, role, room] = match;
    const origin = request.headers.get('Origin');
    // The desktop is Electron's packaged file:// page. Origin checks keep
    // other sites out. Possession of the QR key authenticates both peers.
    if (
      request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
      (role === 'phone' ? origin !== url.origin : !['file://', 'null'].includes(origin))
    )
      return reject(403);
    if (!(await isWithinLimit(env.PAIR_LIMITER, request))) return reject(429);
    return env.PAIRS.get(env.PAIRS.idFromName(room)).fetch(request);
  }
  const asset = assets[url.pathname];
  if (!asset) return reject(404);
  const [type, text] = asset;
  return new Response(text, {
    headers: {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Strict-Transport-Security': 'max-age=31536000',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy':
        'camera=(self), microphone=(), geolocation=(), accelerometer=(self), gyroscope=(self)',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'self'; media-src 'self' blob:; img-src 'self' blob:; connect-src 'self' wss://" +
        url.host +
        "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    },
  });
}

// One opaque ID per single-use link. Hibernation keeps an idle, unscanned
// code cheap. Only a deadline and a sent flag live on each socket. The alarm
// removes abandoned pairs even if the desktop sleeps without closing TCP.
export class ScanPair {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const [, role] = PATH.exec(new URL(request.url).pathname);
    const [desktop] = this.state.getWebSockets('desktop');
    if (this.state.getWebSockets(role).length) return reject(409);
    if (role === 'phone' && (!desktop || desktop.readyState !== 1)) return reject(410);
    const expires = desktop ? desktop.deserializeAttachment().expires : Date.now() + LIFETIME;
    if (Date.now() >= expires) return reject(410);
    const [client, socket] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(socket, [role]);
    socket.serializeAttachment({ role, expires, sent: false });
    if (desktop) desktop.send('joined');
    else {
      await this.state.storage.setAlarm(expires);
      socket.send('ready');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    const info = socket.deserializeAttachment();
    const offering = info.role === 'desktop';
    const [other] = this.state.getWebSockets(offering ? 'phone' : 'desktop');
    // One encrypted WebRTC offer and one answer, in order. No general relay.
    if (
      info.sent ||
      Date.now() >= info.expires ||
      !other ||
      other.readyState !== 1 ||
      other.deserializeAttachment().sent !== !offering ||
      !(message instanceof ArrayBuffer) ||
      message.byteLength < 32 ||
      message.byteLength > MAX_SIGNAL
    )
      return this.finish(1008);
    socket.serializeAttachment({ ...info, sent: true });
    other.send(message);
    if (!offering) this.finish(1000);
  }

  finish(code) {
    for (const socket of this.state.getWebSockets()) {
      if (socket.readyState === 1) socket.close(code);
    }
  }

  webSocketClose() {
    this.finish(1001);
  }

  webSocketError() {
    this.finish(1011);
  }

  alarm() {
    this.finish(4001);
  }
}
