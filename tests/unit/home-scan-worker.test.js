/** @jest-environment node */
const { scannerAssets } = require('../../scripts/home-scan/build-scanner.cjs');
const { handleScanner, ScanPair } = require('../../services/home-scan/worker.js');

const scanOrigin = 'https://scan.hadesktopwidget.com';
const room = 'b'.repeat(43);
const assets = scannerAssets();
const request = (path, init) => new Request(scanOrigin + path, init);
const handshake = (role, sender = role === 'phone' ? scanOrigin : 'file://') =>
  request('/v1/' + role + '/' + room, { headers: { Origin: sender, Upgrade: 'websocket' } });

test('serves only the phone modules and capture translations, with a restrictive browser policy', async () => {
  expect(Object.keys(assets).sort()).toEqual([
    '/',
    '/geometry.js',
    '/peer.js',
    '/phone.css',
    '/phone.js',
    '/quality.js',
    '/strings',
    '/transfer.js',
  ]);
  for (const path of Object.keys(assets)) {
    const response = await handleScanner(request(path), {}, assets);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('permissions-policy')).toContain('microphone=()');
    if (path === '/strings') {
      const config = await response.json();
      expect(config.direct).toBe(true);
      expect(Object.keys(config.locales).sort()).toEqual([
        'ar',
        'de',
        'en',
        'es',
        'fr',
        'hi',
        'zh',
      ]);
      for (const translations of Object.values(config.locales)) {
        expect(Object.keys(translations)).toEqual(Object.keys(config.locales.en));
        expect(translations.manual).toBeTruthy();
      }
    }
  }
  for (const path of ['/clip', '/pair', '/status', '/strings', '/', '/v1/phone/' + room]) {
    const response = await handleScanner(
      request(path, { method: 'POST', body: 'reject' }),
      {},
      assets
    );
    expect(response.status).toBe(404);
  }
  expect(
    (await handleScanner(new Request('http://scan.hadesktopwidget.com/'), {}, assets)).status
  ).toBe(308);
  expect(JSON.stringify(assets)).not.toContain("method: 'POST'");
  for (const path of [
    '/local-phone.js',
    '/session.cjs',
    '/reconstruct.py',
    '/index.js',
    '/phone.js?test',
    '/main.js',
  ]) {
    expect((await handleScanner(request(path), {}, assets)).status).toBe(404);
  }
});

test('accepts only valid WebSocket origins and rate limits before allocating a pair', async () => {
  const fetch = jest.fn(() => new Response('valid'));
  const env = {
    PAIR_LIMITER: { limit: jest.fn(async () => ({ success: true })) },
    PAIRS: { idFromName: jest.fn((id) => id), get: jest.fn(() => ({ fetch })) },
  };
  for (const req of [
    handshake('desktop', scanOrigin),
    handshake('phone', 'https://other.example'),
    handshake('phone', 'null'),
    request('/v1/phone/' + room),
  ]) {
    expect((await handleScanner(req, env, assets)).status).toBe(403);
  }
  expect((await handleScanner(request('/v1/phone/abc'), env, assets)).status).toBe(404);
  env.PAIR_LIMITER.limit.mockResolvedValueOnce({ success: false });
  expect((await handleScanner(handshake('phone'), env, assets)).status).toBe(429);
  expect(env.PAIRS.get).not.toHaveBeenCalled();
  for (const req of [handshake('desktop'), handshake('desktop', 'null'), handshake('phone')]) {
    expect((await handleScanner(req, env, assets)).status).toBe(200);
    expect(env.PAIRS.idFromName).toHaveBeenLastCalledWith(room);
    expect(fetch).toHaveBeenLastCalledWith(req);
  }
});

function socket(role) {
  let info = { role, expires: Date.now() + 50000, sent: false };
  const result = {
    readyState: 1,
    send: jest.fn(),
    close: jest.fn(() => {
      result.readyState = 3;
    }),
    serializeAttachment(value) {
      info = value;
    },
    deserializeAttachment() {
      return info;
    },
  };
  return result;
}
function pair() {
  const desktop = socket('desktop'),
    phone = socket('phone');
  const state = {
    getWebSockets: (role) =>
      role === 'desktop' ? [desktop] : role === 'phone' ? [phone] : [desktop, phone],
  };
  return { desktop, phone, service: new ScanPair(state) };
}
const frame = new ArrayBuffer(300);
test('forwards a single bounded offer and answer, then closes both sockets', async () => {
  const { desktop, phone, service } = pair();
  for (const role of ['phone', 'desktop'])
    expect((await service.fetch(handshake(role))).status).toBe(409);
  expect((await new ScanPair({ getWebSockets: () => [] }).fetch(handshake('phone'))).status).toBe(
    410
  );
  service.webSocketMessage(desktop, frame);
  expect(phone.send).toHaveBeenCalledWith(frame);
  expect(phone.close).not.toHaveBeenCalled();
  service.webSocketMessage(phone, frame);
  expect(desktop.send).toHaveBeenCalledWith(frame);
  expect(desktop.close).toHaveBeenCalledWith(1000);
  expect(phone.close).toHaveBeenCalledWith(1000);
  service.webSocketMessage(desktop, frame);
  expect(phone.send).toHaveBeenCalledTimes(1);
});
test.each([new ArrayBuffer(31), new ArrayBuffer(16385), 'plain text'])(
  'rejects invalid signaling data %#',
  (data) => {
    const { desktop, phone, service } = pair();
    service.webSocketMessage(desktop, data);
    expect(phone.send).not.toHaveBeenCalled();
    expect(desktop.close).toHaveBeenCalledWith(1008);
  }
);
test('refuses out-of-order, duplicate and expired frames, and closes abandoned pairs', () => {
  for (const reason of [
    'order',
    'duplicate',
    'expired',
    'alarm',
    'webSocketClose',
    'webSocketError',
  ]) {
    const { desktop, phone, service } = pair();
    if (reason === 'order') service.webSocketMessage(phone, frame);
    else if (reason === 'duplicate') {
      service.webSocketMessage(desktop, frame);
      service.webSocketMessage(desktop, frame);
      expect(phone.send).toHaveBeenCalledTimes(1);
    } else if (reason === 'expired') {
      desktop.deserializeAttachment().expires = Date.now();
      service.webSocketMessage(desktop, frame);
    } else service[reason]();
    if (reason !== 'duplicate') expect(phone.send).not.toHaveBeenCalled();
    expect(desktop.send).not.toHaveBeenCalled();
    expect(desktop.close).toHaveBeenCalled();
    expect(phone.close).toHaveBeenCalled();
  }
});
