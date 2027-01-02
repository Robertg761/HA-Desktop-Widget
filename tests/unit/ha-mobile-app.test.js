const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createMobileApp,
  createRegistrationStore,
  parseNotification,
  sensorReadings,
} = require('../../src/ha-mobile-app.cjs');
const { createMobileAppClient } = require('../../src/ha-mobile-app-client');

const url = 'https://ha.example';
const response = (data) => ({ ok: true, json: async () => data });

function setup() {
  const live = {
    server: url,
    url,
    token: 'access',
    snapshot: { user_active: false, battery_level: 0 },
  };
  let record = { device_id: 'pc' };
  let count = 0;
  const store = jest.fn(() => ({
    record,
    save: (value) => {
      record = value;
    },
  }));
  const fetchImpl = jest.fn(async (_, init) => {
    const { type, data } = JSON.parse(init.body);
    if (!type) return response({ webhook_id: 'hook' + ++count });
    if (type === 'update_sensor_states') {
      return response(
        Object.fromEntries(data.map(({ unique_id }) => [unique_id, { success: true }]))
      );
    }
    return response({ success: true });
  });
  const showPopup = jest.fn(() => ({ success: true }));
  const notify = jest.fn();
  const app = createMobileApp({
    getSession: () => (live.enabled === false ? null : live),
    store,
    fetchImpl,
    showPopup,
    notify,
    warn: jest.fn(),
    version: '1',
  });
  const bodies = () => fetchImpl.mock.calls.map(([, init]) => JSON.parse(init.body));
  return { app, live, fetchImpl, showPopup, notify, bodies, store };
}

test('only registers on the active server, sends the bearer once and batches readings', async () => {
  const { app, live, fetchImpl, bodies } = setup();
  live.enabled = false;
  await app.sync(url);
  live.enabled = true;
  await app.sync('https://other');
  expect(fetchImpl).not.toHaveBeenCalled();
  await Promise.all([app.sync(url), app.sync(url)]);
  expect(fetchImpl.mock.calls[0]).toEqual([
    url + '/api/mobile_app/registrations',
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      headers: expect.objectContaining({ Authorization: 'Bearer access' }),
    }),
  ]);
  expect(bodies()[0]).toMatchObject({
    device_id: 'pc',
    app_data: { push_websocket_channel: true },
  });
  expect(bodies().map((b) => b.type)).toEqual([
    undefined,
    'register_sensor',
    'register_sensor',
    'update_sensor_states',
    'update_sensor_states',
  ]);
  expect(bodies()[3].data).toEqual([
    expect.objectContaining({ unique_id: 'user_active', type: 'binary_sensor', state: false }),
    expect.objectContaining({ unique_id: 'battery_level', type: 'sensor', state: 0 }),
  ]);
  for (const [endpoint, init] of fetchImpl.mock.calls.slice(1)) {
    expect(endpoint).toBe(url + '/api/webhook/hook1');
    expect(init.headers.Authorization).toBeUndefined();
  }
  app.reset();
  expect(await app.sync(url)).toBe('hook1');
});

test('media readings require consent and unknown sensor values are omitted', () => {
  const snapshot = {
    user_active: true,
    idle_seconds: 0,
    screen_locked: false,
    suspended: false,
    battery_level: 87,
    battery_charging: true,
    on_battery: false,
    mic_active: true,
    camera_active: false,
    secret: 'hidden',
  };
  expect(sensorReadings(snapshot, false).map((s) => s.unique_id)).toEqual([
    'user_active',
    'idle_seconds',
    'screen_locked',
    'suspended',
    'on_battery',
    'battery_level',
    'battery_charging',
  ]);
  expect(
    sensorReadings(snapshot, true)
      .slice(-2)
      .map((s) => s.unique_id)
  ).toEqual(['mic_active', 'camera_active']);
  expect(sensorReadings({ screen_locked: null, battery_level: 'unknown' }, true)).toEqual([]);
});

test('410 replaces the registration and re-registers sensors, transient failures keep the hook', async () => {
  const { app, fetchImpl, bodies } = setup();
  await app.sync(url);
  fetchImpl.mockResolvedValueOnce({ ok: false, status: 500 });
  expect(await app.sync(url)).toBe('hook1');
  fetchImpl.mockResolvedValueOnce({ ok: false, status: 410 });
  expect(await app.sync(url)).toBe('hook2');
  expect(
    bodies()
      .slice(-3)
      .map((b) => b.type)
  ).toEqual(['register_sensor', 'register_sensor', 'update_sensor_states']);
  expect(await app.sync(url, 'hook1')).toBe('hook2');
  expect(await app.sync(url, 'hook2')).toBe('hook3');
});

test('native notifications and camera cards only fire a fixed event for the chosen button', async () => {
  const { app, showPopup, notify, bodies, live } = setup();
  await app.sync(url);
  app.receive('other', { message: 'ignored' });
  app.receive('hook1', { message: 'Hi' });
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith({ title: 'Home Assistant', body: 'Hi' });
  app.receive('hook1', {
    message: 'Visitor',
    data: { camera: 'camera.door', actions: [{ title: 'Answer', action: 'ANSWER' }] },
  });
  const [card, click] = showPopup.mock.calls[0];
  expect(card.camera).toBe('camera.door');
  expect(await click(1)).toEqual({ success: false });
  expect(await click(0)).toEqual({ success: true });
  expect(bodies().at(-1)).toEqual({
    type: 'fire_event',
    data: {
      event_type: 'mobile_app_notification_action',
      event_data: { action: 'ANSWER', device_id: 'pc' },
    },
  });
  live.server = 'https://other';
  expect(await click(0)).toEqual({ success: false });
});

test('ignores arbitrary targets, URLs, service payloads and malformed fields', () => {
  expect(parseNotification({ message: {} })).toBeNull();
  expect(parseNotification({ message: '   ' })).toBeNull();
  expect(
    parseNotification({
      message: 'ok',
      title: 42,
      data: {
        camera: 'camera.foo/../../bar',
        url: 'file:///etc',
        actions: [
          { action: 'javascript:alert(1)', title: 'Bad' },
          { action: 'unlock', title: 'Door', entityId: 'lock.home', service: 'lock.unlock' },
          { action: 'third', title: 'third' },
        ],
      },
    })
  ).toEqual({
    message: 'ok',
    title: 'Home Assistant',
    camera: '',
    actions: [{ label: 'Door', id: 'unlock' }],
  });
});

test('per-server records are encrypted and fail closed without a keyring', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-'));
  try {
    const storage = {
      encryptString: (value) => Buffer.from(value).toString('base64'),
      decryptString: (bytes) => Buffer.from(bytes.toString(), 'base64').toString(),
    };
    const store = createRegistrationStore(dir, storage, () => true);
    const { record, save } = store(url);
    save({ ...record, webhook_id: 'private-hook' });
    expect(store(url).record.webhook_id).toBe('private-hook');
    expect(store('https://other').record.webhook_id).toBeUndefined();
    for (const file of fs.readdirSync(dir))
      expect(fs.readFileSync(path.join(dir, file), 'utf8')).not.toContain('private-hook');
    expect(() => createRegistrationStore(dir, storage, () => false)(url)).toThrow();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local push follows the authenticated socket, forgets missing channels and drops stale events', async () => {
  const unsubscribe = jest.fn();
  const websocket = {
    isConnected: () => true,
    getActiveUrl: () => url,
    subscribeMessage: jest.fn(() => unsubscribe),
  };
  const api = {
    syncMobileApp: jest.fn().mockResolvedValueOnce('hook').mockResolvedValue('new'),
    receiveMobileAppPush: jest.fn(async () => {}),
  };
  const client = createMobileAppClient({ websocket, api, enabled: () => true });
  await client.update();
  const [payload, push, { onResult }] = websocket.subscribeMessage.mock.calls[0];
  expect(payload).toEqual({ type: 'mobile_app/push_notification_channel', webhook_id: 'hook' });
  push({ message: 'hi' });
  expect(api.receiveMobileAppPush).toHaveBeenCalledWith('hook', { message: 'hi' });
  onResult({ success: false, error: { code: 'not_found' } });
  await client.update();
  expect(api.syncMobileApp).toHaveBeenLastCalledWith(url, 'hook');
  client.stop();
  push({ message: 'late' });
  expect(api.receiveMobileAppPush).toHaveBeenCalledTimes(1);
  expect(unsubscribe).toHaveBeenCalledTimes(2);
});

test('a new sign-in cannot use the previous account’s webhook or open buttons', async () => {
  const { app, live, showPopup } = setup();
  live.account = 'first';
  await app.sync(url);
  app.receive('hook1', { message: 'Hi', data: { actions: [{ title: 'OK', action: 'OK' }] } });
  live.account = 'second';
  expect(await showPopup.mock.calls[0][1](0)).toEqual({ success: false });
  expect(await app.sync(url)).toBe('hook2');
});

test('a server cannot supply a webhook that changes the request path', async () => {
  const { app, fetchImpl } = setup();
  fetchImpl.mockResolvedValueOnce(response({ webhook_id: '../services/lock/unlock' }));
  expect(await app.sync(url)).toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('a failed channel cannot deliver pushes or cancel its replacement on the same webhook', async () => {
  jest.useFakeTimers();
  const unsubscribe = jest.fn();
  const websocket = {
    isConnected: () => true,
    getActiveUrl: () => url,
    subscribeMessage: jest.fn(() => unsubscribe),
  };
  const api = { syncMobileApp: async () => 'hook', receiveMobileAppPush: jest.fn(async () => {}) };
  const client = createMobileAppClient({ websocket, api, enabled: () => true });
  try {
    await client.update();
    const [, stalePush, { onResult }] = websocket.subscribeMessage.mock.calls[0];
    onResult({ success: false });
    await client.update();
    stalePush({});
    onResult({ success: false });
    expect(api.receiveMobileAppPush).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(1);
    client.stop();
    expect(jest.getTimerCount()).toBe(0);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});
