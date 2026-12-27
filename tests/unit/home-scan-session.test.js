/** @jest-environment node */
const { EventEmitter } = require('node:events');
const http = require('node:http');
const https = require('node:https');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  createCaptureSessions,
  candidates,
  parseMarks,
} = require('../../src/home-scan/session.cjs');
const { makeTestCertificate } = require('../../scripts/home-scan/test-certificate.cjs');

const local = () => ['127.0.0.1'];
function exchange(url, route, { key, method = 'POST', data, headers = {}, ca } = {}) {
  const { origin } = new URL(url);
  const transport = ca ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(
      origin + route,
      {
        method,
        ca,
        agent: false,
        headers: {
          Origin: origin,
          ...(key ? { Authorization: 'Bearer ' + key } : {}),
          ...headers,
        },
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const body = Buffer.concat(chunks).toString();
          resolve({
            code: response.statusCode,
            headers: response.headers,
            body,
            json:
              body && response.headers['content-type'] === 'application/json'
                ? JSON.parse(body)
                : null,
          });
        });
      }
    );
    request.on('error', reject);
    request.end(data);
  });
}

const mp4 = Buffer.from('000000186674797069736f6d0000000069736f6d6d703432', 'hex');
const marks = [
  { alpha: 40, beta: 57, gamma: -2, time: 1.2 },
  { alpha: 80, beta: 48, gamma: 3, time: 2.3 },
];
const owner = new EventEmitter();
let service;
beforeEach(() => {
  service = createCaptureSessions({
    addresses: local,
    env: {},
    maximum: 60,
    locale: () => ({ language: 'de', messages: { title: 'Raum aufnehmen' } }),
  });
});
afterEach(() => {
  service.close();
  expect(owner.eventNames()).toHaveLength(0);
});

test('binds only to a selected private local IPv4 interface', async () => {
  const entries = [
    '0.0.0.0',
    '::1',
    '127.0.0.1',
    '10.0.0.1',
    '172.31.0.2',
    '172.32.1.2',
    '192.168.4.7',
    '192.168.4.7',
    '1.1.1.1',
    '169.254.0.1',
  ].map((address) => ({ address }));
  expect(candidates({ en0: entries, en1: [{ address: '10.0.0.2', internal: true }] })).toEqual([
    '10.0.0.1',
    '172.31.0.2',
    '192.168.4.7',
  ]);
  expect(await service.start(owner, '0.0.0.0')).toEqual({ error: 'network' });
  expect(await createCaptureSessions({ addresses: () => [] }).start(owner)).toEqual({
    error: 'network',
  });
  for (const env of [
    { HADW_SCAN_HOST: 'scan.example' },
    { HADW_SCAN_KEY: 'file' },
    { HADW_SCAN_CERT: 'missing', HADW_SCAN_KEY: 'missing' },
  ]) {
    expect(await createCaptureSessions({ addresses: local, env }).start(owner)).toEqual({
      error: 'tls',
    });
  }
});
test('serves a fixed asset list, never includes the fragment, and denies cross-origin posts', async () => {
  const { url } = await service.start(owner);
  const key = new URL(url).hash.slice(1);
  expect(key.length).toBeGreaterThanOrEqual(32);
  for (const route of ['/', '/phone.js', '/phone.css', '/quality.js', '/geometry.js', '/strings']) {
    const response = await exchange(url, route, { method: 'GET' });
    expect(response.code).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['permissions-policy']).toContain('microphone=()');
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.body).not.toContain(key);
    if (route === '/strings') expect(response.json.language).toBe('de');
  }
  expect((await exchange(url, '/session.cjs', { method: 'GET' })).code).toBe(403);
  for (const headers of [
    { Origin: 'null' },
    { Origin: 'https://other.example' },
    { Host: 'other.example' },
  ]) {
    expect((await exchange(url, '/pair', { key, headers })).code).toBe(403);
  }
  expect((await exchange(url, '/pair', { key: 'wrong' })).code).toBe(403);
  expect((await exchange(url, '/pair', { key })).code).toBe(200);
  expect((await exchange(url, '/pair', { key })).code).toBe(403);
});
test('local transfer validates an outline and never returns video bytes for it', async () => {
  const { url, id } = await service.start(owner);
  const { json } = await exchange(url, '/pair', { key: new URL(url).hash.slice(1) });
  const marks = [0, 90, 180, 270].map((alpha, time) => ({ alpha, beta: 60, gamma: 0, time }));
  const upload = (lens, key = json.token) =>
    exchange(url, '/outline', {
      key,
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ kind: '3d-home-outline', version: 1, lens, marks }),
    });
  expect((await upload(1.35, 'wrong')).code).toBe(403);
  expect((await upload(10)).code).toBe(415);
  expect((await upload(1.35)).code).toBe(201);
  expect(service.read(owner, id)).toEqual({ phase: 'received', video: { marks, lens: 1.35 } });
  expect(service.read(owner, id).phase).toBe('expired');
});

test('permits one bounded video, and only its owner can retrieve it once', async () => {
  const { url, id } = await service.start(owner);
  expect(service.read(owner, id).phase).toBe('waiting');
  const first = new URL(url).hash.slice(1);
  const { json } = await exchange(url, '/pair', { key: first });
  const key = json.token;
  expect(key).not.toBe(first);
  expect(json.remaining).toBeGreaterThan(0);
  expect(service.read(owner, id).phase).toBe('connected');
  expect(
    (await exchange(url, '/status', { key, headers: { 'X-Capture-Phase': 'received' } })).code
  ).toBe(400);
  expect(
    (await exchange(url, '/status', { key, headers: { 'X-Capture-Phase': 'recording' } })).code
  ).toBe(200);
  expect(service.read(owner, id).phase).toBe('recording');
  const upload = (data = mp4, type = 'video/mp4', value = marks, token = key) =>
    exchange(url, '/clip', {
      key: token,
      data,
      headers: { 'Content-Type': type, 'X-Capture-Marks': JSON.stringify(value) },
    });
  expect((await upload(mp4, 'video/mp4', marks, first)).code).toBe(403);
  expect((await upload(Buffer.alloc(100))).code).toBe(413);
  expect((await upload(mp4, 'application/octet-stream')).code).toBe(415);
  expect((await upload(Buffer.alloc(32))).code).toBe(415);
  expect((await upload(mp4, 'video/mp4', [{}])).code).toBe(400);
  expect((await upload()).code).toBe(201);
  expect(service.read(new EventEmitter(), id).phase).toBe('expired');
  expect(service.read(owner, id)).toEqual({
    phase: 'received',
    video: { data: mp4, marks, type: 'video/mp4' },
  });
  expect(service.read(owner, id).phase).toBe('expired');
  await expect(exchange(url, '/pair', { key: first })).rejects.toThrow();
});
test('rejects fabricated sensors and strips fields outside the angle and time schema', () => {
  expect(parseMarks(JSON.stringify([{ ...marks[0], metadata: 'untrusted' }]))).toEqual([marks[0]]);
  for (const row of [
    'bad',
    '[null]',
    '{}',
    JSON.stringify(marks.slice().reverse()),
    JSON.stringify(Array(25).fill(marks[0])),
    JSON.stringify([{ ...marks[0], time: 121 }]),
    JSON.stringify([{ ...marks[0], beta: 500 }]),
  ]) {
    expect(parseMarks(row)).toBeNull();
  }
});
test('revokes on replacement, navigation, renderer failure, timeout and dismissal', async () => {
  const first = await service.start(owner);
  const second = await service.start(owner);
  service.stop(first.id);
  expect(service.read(owner, first.id).phase).toBe('expired');
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  expect(service.read(owner, second.id).phase).toBe('waiting');
  owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  expect(service.read(owner, second.id).phase).toBe('expired');
  for (const event of ['render-process-gone', 'destroyed']) {
    const { id } = await service.start(owner);
    owner.emit(event);
    expect(service.read(owner, id).phase).toBe('expired');
  }
  service = createCaptureSessions({ addresses: local, env: {}, lifetime: 20 });
  const { id } = await service.start(owner);
  await new Promise((resolve) => setTimeout(resolve, 45));
  expect(service.read(owner, id).phase).toBe('expired');
});
test('closes a superseded listener even when it was still starting', async () => {
  const one = service.start(owner),
    two = service.start(owner);
  expect(await one).toEqual({ error: 'closed' });
  const current = await two;
  expect(current.id).toEqual(expect.any(String));
  service.stop(current.id);
  expect(service.read(owner, current.id).phase).toBe('expired');
});

const tlsTest = spawnSync('openssl', ['version']).status === 0 ? test : test.skip;
tlsTest(
  'validates HTTPS with the generated public root and exposes no key files',
  async () => {
    service = createCaptureSessions({
      addresses: local,
      env: {},
      issueCertificate: makeTestCertificate,
    });
    const config = await service.start(owner, undefined, true);
    expect(config.secure).toBe(true);
    const file = service.certificatePath(owner, config.id);
    expect(fs.readdirSync(path.dirname(file))).toEqual(['3D-Home-Test.cer']);
    expect(service.certificatePath(new EventEmitter(), config.id)).toBeNull();
    const certificate = new X509Certificate(fs.readFileSync(file));
    expect(certificate.fingerprint256).toBe(config.certificate.fingerprint);
    const result = await exchange(config.url, '/', { method: 'GET', ca: certificate.toString() });
    expect(result.code).toBe(200);
    const next = await service.start(owner);
    expect(next.certificate).toEqual(config.certificate);
    expect(service.certificatePath(owner, config.id)).toBeNull();
    service.close();
    expect(fs.existsSync(file)).toBe(false);
  },
  15000
);

test('only allows bounded counts for known recording steps, cleared upon review', async () => {
  const { url, id } = await service.start(owner);
  const { json } = await exchange(url, '/pair', { key: new URL(url).hash.slice(1) });
  const report = (progress, phase = 'recording') =>
    exchange(url, '/status', {
      key: json.token,
      headers: { 'X-Capture-Phase': phase, 'X-Capture-Progress': progress },
    });
  expect((await report('corners-3')).code).toBe(200);
  expect(service.read(owner, id)).toEqual({
    phase: 'recording',
    progress: { step: 'corners', count: 3 },
  });
  for (const header of ['corners-25', 'walls-183', '<script>-1', 'move--1', 'north-123']) {
    expect((await report(header)).code).toBe(400);
  }
  expect((await report('walls-9', 'review')).code).toBe(400);
  expect((await report('walls-38')).code).toBe(200);
  expect(service.read(owner, id)).toEqual({
    phase: 'recording',
    progress: { step: 'walls', count: 38 },
  });
  await exchange(url, '/status', { key: json.token, headers: { 'X-Capture-Phase': 'review' } });
  expect(service.read(owner, id)).toEqual({ phase: 'review' });
});

test('a hosted scan never opens a local listener or asks for a certificate', async () => {
  const issueCertificate = jest.fn(),
    addresses = jest.fn(() => ['192.168.4.6']);
  const origin = 'https://scan.hadesktopwidget.com';
  const hosted = createCaptureSessions({
    hostedOrigin: origin,
    env: {},
    addresses,
    issueCertificate,
  });
  expect(await hosted.start(owner)).toEqual({ direct: true, origin, address: '192.168.4.6' });
  expect(owner.eventNames()).toHaveLength(0);
  addresses.mockReturnValue(['10.0.0.1', '192.168.4.6']);
  expect((await hosted.start(owner)).address).toBeUndefined();
  addresses.mockReturnValue([]);
  expect(issueCertificate).not.toHaveBeenCalled();
  expect(await hosted.start(owner, undefined, false)).toEqual({ error: 'network' });
  expect(addresses).toHaveBeenCalledTimes(3);
  hosted.close();
});
