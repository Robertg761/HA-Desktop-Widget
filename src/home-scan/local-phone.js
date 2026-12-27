// This module is served only by the optional local listener. It is deliberately
// excluded from the hosted phone bundle so the hosted scanner has no HTTP
// transport for video, camera metadata or progress.
import { outlineFile } from './transfer.js';

async function post(route, key, headers = {}, body, signal) {
  const response = await fetch('/' + route, {
    method: 'POST',
    headers: { ...headers, Authorization: 'Bearer ' + key },
    credentials: 'omit',
    redirect: 'error',
    body,
    signal,
  });
  if (!response.ok)
    throw new Error(response.status === 403 || response.status === 410 ? 'expired' : 'failed');
  return response.json();
}

export async function joinLocal(pairingKey) {
  let key;
  try {
    key = sessionStorage.getItem('room-upload');
  } catch {
    /* Private browser */
  }
  if (!pairingKey && !key) throw new Error('expired');
  const info = pairingKey
    ? await post('pair', pairingKey)
    : await post('status', key, { 'X-Capture-Phase': 'connected' });
  key = info.token || key;
  try {
    sessionStorage.setItem('room-upload', key);
  } catch {
    /* No refresh support */
  }
  return {
    remaining: info.remaining,
    maximum: info.maximum,
    report(phase, progress, signal) {
      const headers = { 'X-Capture-Phase': phase };
      if (progress) headers['X-Capture-Progress'] = progress;
      return post('status', key, headers, undefined, signal);
    },
    supportsOutline: true,
    send(video, marks, progress, lens) {
      if (!video)
        return post(
          'outline',
          key,
          { 'Content-Type': 'application/json' },
          outlineFile(marks, lens)
        );
      return post(
        'clip',
        key,
        {
          'Content-Type': video.type.split(';')[0],
          'X-Capture-Marks': JSON.stringify(marks),
          ...(lens !== undefined && { 'X-Capture-Lens': String(lens) }),
        },
        video
      );
    },
    close() {
      try {
        sessionStorage.removeItem('room-upload');
      } catch {
        /* Private browser */
      }
    },
  };
}
