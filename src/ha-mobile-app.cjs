'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { createHash, randomUUID } = require('crypto');

const sensors = [
  ['user_active', 'User active', 'mdi:account', 'occupancy'],
  ['idle_seconds', 'Idle time', 'mdi:timer-outline', 'duration', 's'],
  ['screen_locked', 'Screen locked', 'mdi:lock'],
  ['suspended', 'Suspended', 'mdi:power-sleep'],
  ['on_battery', 'On battery', 'mdi:battery'],
  ['battery_level', 'Battery level', 'mdi:battery', 'battery', '%'],
  ['battery_charging', 'Battery charging', 'mdi:battery-charging', 'battery_charging'],
  ['mic_active', 'Microphone active', 'mdi:microphone'],
  ['camera_active', 'Camera active', 'mdi:camera'],
];

function sensorReadings(snapshot, media) {
  const readings = [];
  for (const [unique_id, name, icon, device_class, unit] of sensors) {
    if (!media && ['mic_active', 'camera_active'].includes(unique_id)) continue;
    const state = snapshot?.[unique_id];
    if (unit ? !Number.isFinite(state) : typeof state !== 'boolean') continue;
    const type = unit ? 'sensor' : 'binary_sensor';
    readings.push({
      type,
      unique_id,
      name,
      icon,
      state,
      ...(device_class && { device_class }),
      ...(unit && { unit_of_measurement: unit }),
    });
  }
  return readings;
}

// Keep credentials out of config, backups, profile documents and the renderer's settings.
function createRegistrationStore(directory, storage, secure) {
  return (server) => {
    if (!secure()) throw new Error('Secure storage unavailable');
    const key = createHash('sha256').update(server).digest('hex');
    const file = path.join(directory, 'mobile-app-' + key);
    const save = (value) => {
      const bytes = storage.encryptString(JSON.stringify(value));
      fs.writeFileSync(file + '.tmp', bytes, { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    };
    const record = fs.existsSync(file)
      ? JSON.parse(storage.decryptString(fs.readFileSync(file)))
      : { device_id: randomUUID() };
    if (!record.webhook_id) save(record);
    return { record, save };
  };
}

const validHook = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);

function parseNotification(event) {
  const text = (value, limit) => (typeof value === 'string' ? value.trim().slice(0, limit) : '');
  const message = text(event?.message, 1024);
  if (!message) return null;
  const title = text(event.title, 128) || 'Home Assistant';
  const data = event.data;
  const camera =
    typeof data?.camera === 'string' && /^camera\.[a-z0-9_]{1,128}$/.test(data.camera)
      ? data.camera
      : '';
  const actions = [];
  for (const item of Array.isArray(data?.actions) ? data.actions.slice(0, 2) : []) {
    const label = text(item?.title, 64);
    if (label && typeof item.action === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(item.action)) {
      actions.push({ label, id: item.action });
    }
  }
  return { title, message, camera, actions };
}

function createMobileApp({ getSession, store, fetchImpl, version, showPopup, notify, warn }) {
  let current;
  let pending = Promise.resolve();

  function active(session) {
    const live = getSession();
    return (
      current === session &&
      live?.server === session.server &&
      live?.url === session.url &&
      live?.account === session.account
    );
  }

  async function post(session, type, data) {
    if (!active(session)) throw new Error('Session changed');
    const registration = type === 'register';
    const endpoint = registration ? 'mobile_app/registrations' : 'webhook/' + session.id;
    const response = await fetchImpl(session.url + '/api/' + endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        ...(registration && { Authorization: 'Bearer ' + getSession().token }),
      },
      body: JSON.stringify(registration ? data : { type, data }),
    });
    if (!registration && response.status === 410) {
      forget(session);
      throw new Error('Registration removed');
    }
    if (!response.ok) throw new Error('Mobile app request failed');
    return type === 'fire_event' ? null : response.json();
  }

  function forget(session) {
    if (current !== session) return;
    session.removed = true;
    session.save({ device_id: session.device_id });
    current = null;
  }

  async function register({ server, url, account }) {
    const { record, save } = store(server);
    const session = {
      server,
      url,
      account,
      save,
      device_id: record.device_id,
      id: record.account === account ? record.webhook_id : null,
      known: new Set(),
    };
    current = session;
    if (!validHook(session.id)) {
      const result = await post(session, 'register', {
        app_id: 'com.hadesktopwidget.desktop',
        app_name: 'HA Desktop Widget',
        app_version: version,
        device_id: session.device_id,
        device_name: os.hostname() || 'Desktop',
        manufacturer: 'HA Desktop Widget',
        model: os.arch(),
        os_name: os.type(),
        os_version: os.release(),
        supports_encryption: false,
        app_data: { push_websocket_channel: true },
      });
      if (!validHook(result?.webhook_id)) throw new Error('Invalid registration');
      save({ device_id: session.device_id, account, webhook_id: result.webhook_id });
      session.id = result.webhook_id;
    }
    return session;
  }

  async function report(session) {
    const { snapshot, media } = getSession();
    const updates = [];
    for (const reading of sensorReadings(snapshot, media)) {
      const { type, unique_id, state, icon } = reading;
      if (!session.known.has(unique_id)) {
        const result = await post(session, 'register_sensor', reading);
        if (result?.success) session.known.add(unique_id);
      }
      updates.push({ type, unique_id, state, icon });
    }
    if (!updates.length) return;
    const results = await post(session, 'update_sensor_states', updates);
    for (const { unique_id } of updates) {
      if (!results?.[unique_id]?.success) session.known.delete(unique_id);
    }
  }

  async function sync(url, missingId) {
    const live = getSession();
    if (!live || live.url !== url) return null;
    if (current && active(current) && missingId && missingId === current.id) forget(current);
    for (let attempt = 0; attempt < 2; attempt++) {
      const session =
        current && active(current) && validHook(current.id) ? current : await register(live);
      if (!active(session)) return null;
      try {
        await report(session);
      } catch {
        if (session.removed && !current) continue;
        warn('Mobile App sensor update failed');
      }
      return active(session) ? session.id : null;
    }
    return null;
  }

  function receive(id, event) {
    const session = current;
    if (!session || !validHook(id) || session.id !== id || !active(session)) return;
    const card = parseNotification(event);
    if (!card) return;
    if (card.camera || card.actions.length) {
      const result = showPopup(card, async (index) => {
        const button = card.actions[index];
        if (!button || !active(session)) return { success: false };
        try {
          await post(session, 'fire_event', {
            event_type: 'mobile_app_notification_action',
            event_data: { action: button.id, device_id: session.device_id },
          });
          return { success: true };
        } catch {
          return { success: false };
        }
      });
      if (result?.success) return;
    }
    notify({ title: card.title, body: card.message });
  }

  return {
    receive,
    sync(url, missingId) {
      pending = pending
        .then(() => sync(url, missingId))
        .catch(() => {
          warn('Mobile App registration failed. Check secure storage and Home Assistant.');
          return null;
        });
      return pending;
    },
    reset() {
      current = null;
    },
  };
}

module.exports = { createMobileApp, createRegistrationStore, parseNotification, sensorReadings };
