// One reliable, ordered RTCDataChannel. Acknowledging each block bounds the
// sender's queue on mobile browsers and measures bytes received by the widget.
import { fromCorners } from './geometry.js';

export const OUTLINE_LIMIT = 8192;

export function outlineFile(marks, lens) {
  return JSON.stringify({ kind: '3d-home-outline', version: 1, lens, marks });
}

// Shared validation for saved outlines, local uploads and the data channel.
// A mark list alone can be partial in a clip. A standalone outline must close.
export function parseOutline(text) {
  if (typeof text !== 'string' || text.length > OUTLINE_LIMIT) return null;
  try {
    const data = JSON.parse(text);
    if (data?.kind !== '3d-home-outline' || data.version !== 1 || !Array.isArray(data.marks))
      return null;
    const marks = parseMarks(JSON.stringify(data.marks));
    return fromCorners(marks, data.lens) ? { marks, lens: data.lens } : null;
  } catch {
    return null;
  }
}

export const MAX_BYTES = 64 * 1024 * 1024;
export const TYPES = new Set(['video/webm', 'video/mp4', 'video/quicktime']);
const CHUNK = 16 * 1024;
const BLOCK = 16 * CHUNK;
const TIMEOUT = 15000;

export function parseMarks(input) {
  if (!input) return [];
  try {
    const marks = JSON.parse(input);
    if (!Array.isArray(marks) || marks.length > 24) return null;
    let last = -1;
    const result = [];
    for (const row of marks) {
      const { alpha, beta, gamma, time } = row;
      if (
        ![alpha, beta, gamma, time].every(Number.isFinite) ||
        Math.abs(alpha) > 360 ||
        Math.abs(beta) > 180 ||
        Math.abs(gamma) > 90 ||
        time < 0 ||
        time <= last ||
        time > 120
      )
        return null;
      result.push({ alpha, beta, gamma, time });
      last = time;
    }
    return result;
  } catch {
    return null;
  }
}

export function parseStatus(phase, header) {
  if (!['connected', 'recording', 'review'].includes(phase)) return null;
  if (header === undefined) return { phase, progress: null };
  const guide =
    typeof header === 'string' && /^(corners|move|walls|door|loop)-(\d{1,3})$/.exec(header);
  if (!guide || phase !== 'recording') return null;
  const step = guide[1],
    count = Number(guide[2]);
  if (count > (step === 'corners' ? 24 : 180)) return null;
  return { phase, progress: { step, count } };
}

export function isClip(data, type) {
  if (data.length < 16 || !TYPES.has(type)) return false;
  if (type === 'video/webm')
    return new DataView(data.buffer, data.byteOffset).getUint32(0) === 0x1a45dfa3;
  return ['ftyp', 'moov', 'mdat', 'wide'].includes(String.fromCharCode(...data.subarray(4, 8)));
}

// Register the listener before sending. A closed, stalled or rejected channel
// must leave the review and its download link intact on the phone.
function exchange(channel, expected, write) {
  return new Promise((resolve, reject) => {
    const finish = (ok) => {
      clearTimeout(timer);
      channel.removeEventListener('message', reply);
      channel.removeEventListener('close', fail);
      channel.removeEventListener('error', fail);
      if (ok) resolve();
      else reject(new Error('transfer'));
    };
    const fail = () => finish(false);
    const reply = ({ data }) => finish(data === expected);
    const timer = setTimeout(fail, TIMEOUT);
    channel.addEventListener('message', reply);
    channel.addEventListener('close', fail);
    channel.addEventListener('error', fail);
    try {
      write();
    } catch {
      fail();
    }
  });
}

export async function sendOutline(channel, marks, lens) {
  const text = outlineFile(marks, lens);
  if (!parseOutline(text)) throw new Error('invalid');
  await exchange(channel, 'received', () => channel.send(text));
  acknowledge(channel);
}

export async function sendClip(channel, video, marks, progress, lens) {
  const type = video.type.split(';')[0].toLowerCase();
  const size = video.size;
  if (!TYPES.has(type) || size < 16 || size > MAX_BYTES) throw new Error('invalid');
  await exchange(channel, 'ready', () => {
    channel.send(JSON.stringify({ kind: 'begin', type, size, marks, lens }));
  });
  for (let start = 0; start < size; start += BLOCK) {
    const end = Math.min(start + BLOCK, size);
    const bytes = new Uint8Array(await video.slice(start, end).arrayBuffer());
    await exchange(channel, 'bytes-' + end, () => {
      for (let i = 0; i < bytes.length; i += CHUNK) channel.send(bytes.subarray(i, i + CHUNK));
    });
    progress?.(end / size);
  }
  await exchange(channel, 'received', () => channel.send('finish'));
  acknowledge(channel);
}

function acknowledge(channel) {
  // The receiver also completes on close if this last confirmation is lost.
  try {
    channel.send('done');
  } catch {
    // Delivery was already acknowledged by the widget.
  }
}

export function receiveClip(channel, update, received) {
  let pending,
    timer,
    accepted = false;
  channel.binaryType = 'arraybuffer';
  const reset = () => {
    clearTimeout(timer);
    pending = null;
  };
  const complete = () => {
    if (!accepted || !pending) return;
    const { data, marks, type, lens } = pending;
    reset();
    received({ marks, ...(data && { data, type }), ...(lens !== undefined && { lens }) });
  };
  const reject = () => {
    reset();
    update({ phase: 'review' });
    if (channel.readyState === 'open') channel.send('rejected');
  };
  const renew = () => {
    clearTimeout(timer);
    timer = setTimeout(reject, TIMEOUT);
  };
  function accept() {
    accepted = true;
    clearTimeout(timer);
    timer = setTimeout(complete, 1500);
    channel.send('received');
  }
  function message({ data }) {
    if (accepted) {
      if (data === 'done') complete();
      return;
    }
    if (data instanceof ArrayBuffer) {
      if (
        !pending ||
        data.byteLength !== Math.min(CHUNK, pending.size - pending.offset) ||
        !data.byteLength
      ) {
        reject();
        return;
      }
      pending.data.set(new Uint8Array(data), pending.offset);
      pending.offset += data.byteLength;
      if (pending.offset % BLOCK === 0 || pending.offset === pending.size) {
        channel.send('bytes-' + pending.offset);
        update({ phase: 'uploading', fraction: pending.offset / pending.size });
        renew();
      }
      return;
    }
    if (data === 'finish') {
      if (!pending || pending.offset !== pending.size || !isClip(pending.data, pending.type)) {
        reject();
        return;
      }
      accept();
      return;
    }
    if (typeof data !== 'string' || data.length > OUTLINE_LIMIT) return reject();
    let info;
    try {
      info = JSON.parse(data);
    } catch {
      return reject();
    }
    if (info?.kind === 'status') {
      const status = parseStatus(info.phase, info.progress);
      if (status && !pending) update(status);
      return;
    }
    if (info?.kind === '3d-home-outline') {
      const outline = parseOutline(data);
      if (!outline) return reject();
      reset();
      pending = outline;
      accept();
      return;
    }
    if (info?.kind !== 'begin') return reject();
    const { size, type, lens } = info;
    if (lens !== undefined && (!Number.isFinite(lens) || lens < 0.5 || lens > 2.5)) return reject();
    const marks = Array.isArray(info.marks) && parseMarks(JSON.stringify(info.marks));
    if (!Number.isSafeInteger(size) || size < 16 || size > MAX_BYTES || !TYPES.has(type) || !marks)
      return reject();
    // A phone can lose access to a file halfway through reading it. The
    // channel is ordered, so a fresh begin supersedes all incomplete blocks
    // without waiting for the old timeout or consuming the first retry.
    reset();
    pending = { size, type, marks, lens, data: new Uint8Array(size), offset: 0 };
    update({ phase: 'uploading', fraction: 0 });
    renew();
    channel.send('ready');
  }
  channel.addEventListener('message', message);
  channel.addEventListener('close', complete);
  return () => {
    channel.removeEventListener('message', message);
    channel.removeEventListener('close', complete);
    reset();
  };
}
