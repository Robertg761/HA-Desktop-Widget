/** @jest-environment node */
const {
  pairingKey,
  parseCode,
  localDescription,
  hostScanner,
  joinScanner,
} = require('../../src/home-scan/peer.js');
const {
  MAX_BYTES,
  sendClip,
  receiveClip,
  sendOutline,
  parseOutline,
  outlineFile,
} = require('../../src/home-scan/transfer.js');

test('the URL key authenticates both WebRTC descriptions without being sent as the room ID', async () => {
  const desktop = await pairingKey();
  const fragment = 'v1.fr.' + desktop.code;
  const code = parseCode(fragment);
  expect(code).toEqual({ language: 'fr', key: desktop.code });
  expect(parseCode(fragment + 'bad')).toBeNull();
  expect(parseCode('https://example.org/')).toBeNull();
  const phone = await pairingKey(code.key);
  expect(phone.room).toEqual(desktop.room);
  expect(phone.room).not.toEqual(desktop.code);
  const info = { sdp: 'a=candidate:1 1 UDP 999 192.168.1.101 1234 typ host' };
  const frame = await desktop.seal('offer', info);
  expect(new TextDecoder().decode(frame)).not.toContain('192.168.');
  expect(await phone.open('offer', frame.buffer)).toEqual(info);
  await expect(phone.open('answer', frame.buffer)).rejects.toThrow();
  const unrelated = await pairingKey();
  await expect(unrelated.open('offer', frame.buffer)).rejects.toThrow();
  frame[16] ^= 1;
  await expect(phone.open('offer', frame.buffer)).rejects.toThrow();
  await expect(desktop.seal('answer', { sdp: 'x'.repeat(17000) })).rejects.toThrow();
  await expect(pairingKey('bad')).rejects.toThrow('expired');
});
const media = 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel';
const candidate = (address, type = 'host', transport = 'udp') =>
  'a=candidate:1 1 ' + transport + ' 200 ' + address + ' 54321 typ ' + type;
test('keeps direct LAN candidates only and refuses remote media tracks', () => {
  const keep = [
    '10.0.12.1',
    '192.168.0.8',
    '172.31.0.2',
    'eb06-1.local',
    'fd00:10::8',
    'fe80::1',
  ].map((ip) => candidate(ip));
  const drop = [
    candidate('192.168.0.4', 'relay'),
    candidate('10.0.0.1', 'srflx'),
    candidate('10.0.0.1', 'host', 'tcp'),
    ...['172.32.1.2', '10.2.3.500', '127.0.0.1', '1.1.1.1', 'host.example', '2001:db8::12'].map(
      (ip) => candidate(ip)
    ),
  ];
  const base = ['v=0', media, ...keep];
  expect(localDescription([...base, ...drop].join('\n'))).toEqual(base.join('\r\n') + '\r\n');
  expect(localDescription(base.join('\n'), '192.168.0.6')).toContain(
    '199 192.168.0.6 54321 typ host'
  );
  expect(localDescription(base.join('\n'), '8.8.8.8')).not.toContain('8.8.8.8');
  expect(() => localDescription(media + '\nm=video 0')).toThrow('signal');
  expect(() => localDescription(null)).toThrow('signal');
});
test('cancellation and insecure off-device origins are rejected before dialing', async () => {
  const { code } = await pairingKey();
  const controller = new AbortController();
  const { signal } = controller;
  const origin = 'http://192.168.0.5';
  await expect(hostScanner({ origin, signal, language: 'en' })).rejects.toThrow('insecure');
  await expect(joinScanner(origin, code, signal)).rejects.toThrow('insecure');
  controller.abort();
  await expect(hostScanner({ origin, signal })).rejects.toThrow('closed');
  await expect(joinScanner(origin, code, signal)).rejects.toThrow('closed');
});

function channels() {
  const desktop = new EventTarget(),
    phone = new EventTarget();
  const deliver = (target) =>
    jest.fn((data) => {
      const bytes = data instanceof Uint8Array ? data.slice().buffer : data;
      queueMicrotask(() => target.dispatchEvent(new MessageEvent('message', { data: bytes })));
    });
  desktop.readyState = phone.readyState = 'open';
  desktop.send = deliver(phone);
  phone.send = deliver(desktop);
  return { desktop, phone };
}
test('a validated L-shaped outline uses a single message and no video bytes', async () => {
  const { desktop, phone } = channels();
  const received = jest.fn();
  const dispose = receiveClip(desktop, jest.fn(), received);
  const lens = 1.35;
  const marks = [
    [-1, -1],
    [4, -1],
    [4, 1],
    [1.5, 1],
    [1.5, 3],
    [-1, 3],
  ].map(([x, z], time) => ({
    alpha: (360 + (Math.atan2(-x, -z) * 180) / Math.PI) % 360,
    beta: (Math.atan2(Math.hypot(x, z), lens) * 180) / Math.PI,
    gamma: 0,
    time,
  }));
  for (const text of [
    'bad',
    ' '.repeat(8193),
    outlineFile(marks, 3),
    outlineFile(marks.slice(0, 2), lens),
    outlineFile(
      marks.map((m) => ({ ...m, time: 0 })),
      lens
    ),
    outlineFile(Array(25).fill(marks[0]), lens),
  ]) {
    expect(parseOutline(text)).toBeNull();
  }
  desktop.dispatchEvent(
    new MessageEvent('message', { data: outlineFile(marks.slice(0, 2), lens) })
  );
  expect(desktop.send).toHaveBeenCalledWith('rejected');
  await new Promise((resolve) => queueMicrotask(resolve));
  await sendOutline(phone, marks, lens);
  expect(received).toHaveBeenCalledWith({ marks, lens });
  expect(phone.send.mock.calls.map(([msg]) => msg)).toEqual([outlineFile(marks, lens), 'done']);
  dispose();
});

const marks = [{ alpha: 45, beta: 50, gamma: 0, time: 1.25 }];
const mp4 = (length = 32) => {
  const data = new Uint8Array(length);
  data.set([102, 116, 121, 112], 4);
  return data;
};
test('streams bounded blocks in order, reports progress and acknowledges only one complete recording', async () => {
  const { desktop, phone } = channels();
  const status = jest.fn(),
    received = jest.fn(),
    progress = jest.fn();
  const dispose = receiveClip(desktop, status, received);
  phone.send(JSON.stringify({ kind: 'status', phase: 'recording', progress: 'walls-17' }));
  await Promise.resolve();
  expect(status).toHaveBeenCalledWith({
    phase: 'recording',
    progress: { step: 'walls', count: 17 },
  });
  const data = mp4(2 * 256 * 1024 + 37);
  data[data.length - 1] = 77;
  const clip = new Blob([data], { type: 'video/mp4;codecs=avc1' });
  await sendClip(phone, clip, marks, progress);
  await Promise.resolve();
  expect(received).toHaveBeenCalledTimes(1);
  const result = received.mock.calls[0][0];
  expect(result.marks).toEqual(marks);
  expect(result.type).toBe('video/mp4');
  expect(Buffer.compare(Buffer.from(result.data), Buffer.from(data))).toBe(0);
  expect(progress).toHaveBeenCalledTimes(3);
  expect(progress).toHaveBeenLastCalledWith(1);
  expect(status).toHaveBeenLastCalledWith({ phase: 'uploading', fraction: 1 });
  expect(
    phone.send.mock.calls.every(([item]) => typeof item === 'string' || item.byteLength <= 16384)
  ).toBe(true);
  phone.send('done');
  await Promise.resolve();
  expect(received).toHaveBeenCalledTimes(1);
  dispose();
});
test('malformed sensor data, sizes, headers and truncated frames cannot start reconstruction', async () => {
  const { desktop, phone } = channels();
  const received = jest.fn();
  const dispose = receiveClip(desktop, jest.fn(), received);
  const clip = new Blob([mp4()], { type: 'video/mp4' });
  for (const invalid of [[], [{}], Array(25).fill(marks[0])]) {
    const file = invalid.length ? clip : new Blob([new Uint8Array(24)], { type: 'video/mp4' });
    await expect(sendClip(phone, file, invalid)).rejects.toThrow('transfer');
  }
  for (const data of [
    new Uint8Array(16),
    'not json',
    'finish',
    JSON.stringify({ kind: 'begin', type: 'video/mp4', size: MAX_BYTES + 1, marks }),
  ]) {
    phone.send(data);
    await Promise.resolve();
    expect(desktop.send).toHaveBeenLastCalledWith('rejected');
  }
  phone.send(JSON.stringify({ kind: 'begin', type: 'video/mp4', size: 60, marks }));
  phone.send(mp4(30));
  phone.send('finish');
  await Promise.resolve();
  expect(received).not.toHaveBeenCalled();
  // A failed transfer must not consume the slot for a successful retry.
  await sendClip(phone, clip, marks);
  await Promise.resolve();
  expect(received).toHaveBeenCalledTimes(1);
  dispose();
});
test('an interrupted file read can retry immediately on the same ordered channel', async () => {
  const { desktop, phone } = channels();
  const received = jest.fn();
  const dispose = receiveClip(desktop, jest.fn(), received);
  const clip = new Blob([mp4(300000)], { type: 'video/mp4' });
  const slice = clip.slice.bind(clip);
  jest
    .spyOn(clip, 'slice')
    .mockImplementationOnce(slice)
    .mockImplementationOnce(() => ({
      arrayBuffer: async () => {
        throw new Error('interrupted');
      },
    }));
  try {
    await expect(sendClip(phone, clip, marks)).rejects.toThrow('interrupted');
    expect(received).not.toHaveBeenCalled();
    await sendClip(phone, new Blob([mp4(123)], { type: 'video/mp4' }), []);
    expect(received).toHaveBeenCalledTimes(1);
    expect(received.mock.calls[0][0].data).toEqual(mp4(123));
    expect(received.mock.calls[0][0].marks).toEqual([]);
  } finally {
    dispose();
  }
});

test('a lost receiver aborts the sender without reporting success', async () => {
  const { phone } = channels();
  const progress = jest.fn();
  const sending = sendClip(phone, new Blob([mp4()], { type: 'video/mp4' }), marks, progress);
  phone.dispatchEvent(new Event('close'));
  await expect(sending).rejects.toThrow('transfer');
  expect(progress).not.toHaveBeenCalled();
});
