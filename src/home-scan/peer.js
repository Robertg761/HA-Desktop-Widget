// The QR fragment stays in the two browsers. The service sees its one-way
// room ID, the connection times and two encrypted descriptions. Authenticating
// those descriptions also binds the WebRTC certificate fingerprints to the QR.
import { MAX_BYTES, receiveClip, sendClip, sendOutline } from './transfer.js';

const LIFETIME = 15 * 60 * 1000;
const CONNECT = 18000;
const random = (length) => crypto.getRandomValues(new Uint8Array(length));
const encode = (value) =>
  btoa(String.fromCharCode(...new Uint8Array(value)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const languageCode = (value) => (/^[a-z]{2}$/.test(value) ? value : 'en');

export function parseCode(fragment) {
  const match = /^v1\.([a-z]{2})\.([A-Za-z0-9_-]{43})$/.exec(fragment);
  return match ? { language: match[1], key: match[2] } : null;
}

export async function pairingKey(code = encode(random(32))) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('expired');
  const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) =>
    c.charCodeAt(0)
  );
  if (encode(bytes) !== code) throw new Error('expired');
  const room = encode(await crypto.subtle.digest('SHA-256', bytes));
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const encoder = new TextEncoder();
  const params = (iv, type) => ({
    name: 'AES-GCM',
    iv,
    additionalData: encoder.encode('home-scan/v1/' + type),
  });
  return {
    room,
    code,
    async seal(type, info) {
      const iv = random(12);
      const ciphertext = await crypto.subtle.encrypt(
        params(iv, type),
        key,
        encoder.encode(JSON.stringify(info))
      );
      const frame = new Uint8Array(iv.length + ciphertext.byteLength);
      frame.set(iv);
      frame.set(new Uint8Array(ciphertext), iv.length);
      if (frame.length > 16384) throw new Error('signal');
      return frame;
    },
    async open(type, frame) {
      if (!(frame instanceof ArrayBuffer) || frame.byteLength < 32 || frame.byteLength > 16384)
        throw new Error('signal');
      const clear = await crypto.subtle.decrypt(
        params(frame.slice(0, 12), type),
        key,
        frame.slice(12)
      );
      return JSON.parse(new TextDecoder().decode(clear));
    },
  };
}

function waitFor(target, type, timeout, signal) {
  return new Promise((resolve, reject) => {
    const end = (event) => {
      clearTimeout(timer);
      target.removeEventListener(type, end);
      target.removeEventListener('error', end);
      target.removeEventListener('close', end);
      signal?.removeEventListener('abort', end);
      if (event?.type === type) resolve(event);
      else reject(new Error(event?.code === 4001 ? 'expired' : 'connection'));
    };
    const timer = setTimeout(end, Math.max(1, timeout));
    target.addEventListener(type, end);
    target.addEventListener('error', end);
    target.addEventListener('close', end);
    signal?.addEventListener('abort', end);
    if (signal?.aborted) end();
  });
}

function signaling(origin, role, room) {
  const url = new URL('/v1/' + role + '/' + room, origin);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
    url.protocol = 'ws:';
  else throw new Error('insecure');
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  return socket;
}

function localAddress(address) {
  if (/^[a-z\d-]+\.local\.?$/i.test(address)) return true;
  if (/^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):[a-f0-9:]+$/i.test(address)) return true;
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return false;
  const parts = address.split('.').map(Number);
  const [a, b] = parts;
  return (
    parts.every((n) => n <= 255) &&
    (a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254))
  );
}

// Exchange only LAN host candidates. Never forward public, server-reflexive
// or TURN candidates, even when an OS provides a globally routable IPv6 address.
export function localDescription(sdp, desktopAddress) {
  if (typeof sdp !== 'string' || sdp.length > 16384) throw new Error('signal');
  const lines = sdp.trim().split(/\r?\n/);
  const sections = lines.filter((line) => line.startsWith('m='));
  if (
    sections.length !== 1 ||
    !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/i.test(sections[0])
  )
    throw new Error('signal');
  const local = [];
  for (const line of lines) {
    if (!/^a=candidate:/i.test(line)) {
      local.push(line);
      continue;
    }
    const parts = line.split(/\s+/);
    if (
      parts[6] !== 'typ' ||
      parts[7] !== 'host' ||
      parts[2].toLowerCase() !== 'udp' ||
      !localAddress(parts[4])
    )
      continue;
    local.push(line);
    // Some routers suppress multicast DNS. The desktop may advertise its
    // own unambiguous LAN endpoint to this phone, encrypted like the rest
    // of the offer. Never invent a phone endpoint or probe other addresses.
    if (desktopAddress && localAddress(desktopAddress) && parts[4].endsWith('.local')) {
      parts[4] = desktopAddress;
      parts[3] = String(Math.max(1, Number(parts[3]) - 1));
      local.push(parts.join(' '));
    }
  }
  return local.join('\r\n') + '\r\n';
}

function localPeer() {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel('room-v1', { negotiated: true, id: 0, ordered: true });
  const controller = new AbortController();
  const close = () => {
    controller.abort();
    channel.close();
    pc.close();
  };
  async function describe(description, address) {
    await pc.setLocalDescription(description);
    // No trickle ICE. Wait for the complete list so the pairing service can
    // be closed permanently before the recording crosses the data channel.
    while (pc.iceGatheringState !== 'complete') {
      try {
        await waitFor(pc, 'icegatheringstatechange', 8000, controller.signal);
      } catch (error) {
        // A mobile browser can delay the last gathering event. ICE may
        // still connect through the other peer's known LAN candidate.
        if (controller.signal.aborted || !pc.localDescription) throw error;
        break;
      }
    }
    return localDescription(pc.localDescription.sdp, address);
  }
  async function connected() {
    if (channel.readyState !== 'open') await waitFor(channel, 'open', CONNECT, controller.signal);
  }
  return { pc, channel, describe, connected, close };
}

// The widget displays a QR only after the room is reserved. This session
// never starts the optional HTTP listener or creates a phone certificate.
export async function hostScanner({ origin, address, signal, language }) {
  const key = await pairingKey();
  if (signal.aborted) throw new Error('closed');
  const socket = signaling(origin, 'desktop', key.room);
  const expiresAt = Date.now() + LIFETIME;
  const remaining = () => expiresAt - Date.now();
  let peer,
    detach,
    timer,
    stopped = false;
  let state = { phase: 'waiting' };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    socket.close();
    detach?.();
    peer?.close();
    state = { phase: 'expired' };
  };
  const fail = () => {
    if (stopped) return;
    stop();
    if (remaining() > 0) state = { phase: 'failed' };
  };
  signal.addEventListener('abort', stop, { once: true });
  timer = setTimeout(stop, LIFETIME);
  try {
    if ((await waitFor(socket, 'message', 10000, signal)).data !== 'ready')
      throw new Error('signal');
  } catch (error) {
    stop();
    throw error;
  }
  async function pair() {
    const join = await waitFor(socket, 'message', remaining(), signal);
    if (join.data !== 'joined' || stopped) throw new Error('signal');
    state = { phase: 'paired' };
    peer = localPeer();
    const { pc, channel } = peer;
    const sdp = await peer.describe(await pc.createOffer(), address);
    socket.send(await key.seal('offer', { sdp, remaining: remaining(), outlines: true }));
    const reply = await waitFor(socket, 'message', remaining(), signal);
    const answer = await key.open('answer', reply.data);
    socket.close();
    if (stopped) return;
    state = { phase: 'linking' };
    const update = (value) => {
      if (!stopped) state = value;
    };
    detach = receiveClip(channel, update, (video) => {
      if (stopped) return;
      stop();
      state = { phase: 'received', video };
    });
    channel.addEventListener('close', fail);
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed') fail();
    });
    await pc.setRemoteDescription({ type: 'answer', sdp: localDescription(answer.sdp) });
    await peer.connected();
    if (state.phase === 'linking') update({ phase: 'connected' });
  }
  pair().catch(fail);
  return {
    direct: true,
    secure: true,
    expiresAt,
    url: origin + '/#v1.' + languageCode(language) + '.' + key.code,
    read() {
      const current = state;
      if (current.video) state = { phase: 'expired' };
      return current;
    },
    stop,
  };
}

// Wait for the user's camera gesture before gathering phone candidates.
// Safari can restrict local candidates until camera access has been granted.
export async function joinScanner(origin, code, signal, onDisconnect) {
  const key = await pairingKey(code);
  if (signal.aborted) throw new Error('closed');
  const socket = signaling(origin, 'phone', key.room);
  let peer,
    connecting,
    answered = false,
    closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    socket.close();
    peer?.close();
  };
  signal.addEventListener('abort', close, { once: true });
  try {
    const message = await waitFor(socket, 'message', CONNECT, signal);
    const offer = await key.open('offer', message.data);
    const sdp = localDescription(offer.sdp);
    if (!(offer.remaining > 0 && offer.remaining <= LIFETIME)) throw new Error('expired');
    async function answer() {
      if (signal.aborted || socket.readyState !== 1) throw new Error('expired');
      peer = localPeer();
      await peer.pc.setRemoteDescription({ type: 'offer', sdp });
      const response = await peer.describe(await peer.pc.createAnswer());
      socket.send(await key.seal('answer', { sdp: response }));
      answered = true;
      await peer.connected();
      socket.close();
      const lost = () => {
        if (closed) return;
        close();
        onDisconnect?.();
      };
      peer.channel.addEventListener('close', lost);
      peer.pc.addEventListener('connectionstatechange', () => {
        if (peer.pc.connectionState === 'failed') lost();
      });
    }
    const connect = () =>
      connecting ||
      (connecting = answer().catch((error) => {
        close();
        throw error;
      }));
    return {
      direct: true,
      maximum: MAX_BYTES,
      remaining: offer.remaining,
      connect,
      close,
      active: () =>
        !closed && (answered ? peer.channel.readyState !== 'closed' : socket.readyState === 1),
      report(phase, progress) {
        const { channel, pc } = peer || {};
        if (
          channel?.readyState !== 'open' ||
          ['disconnected', 'failed', 'closed'].includes(pc.connectionState)
        )
          throw new Error('connection');
        channel.send(JSON.stringify({ kind: 'status', phase, progress }));
      },
      supportsOutline: offer.outlines === true,
      async send(video, marks, progress, lens) {
        await connect();
        if (!video) {
          if (!offer.outlines) throw new Error('unsupported');
          return sendOutline(peer.channel, marks, lens);
        }
        await sendClip(peer.channel, video, marks, progress, lens);
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
