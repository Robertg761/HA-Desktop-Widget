/**
 * @jest-environment jsdom
 */

// Recent alerts: the list of what the alert rules raised on this computer, kept for the bell's
// Alerts tab. What it keeps, for how long, and what counts as unseen.

const {
  RECENT_ALERT_LIMIT,
  RECENT_ALERT_MAX_AGE_MS,
  createRecentAlerts,
  recentAlertsKey,
} = require('../../src/recent-alerts.js');

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function setup({ storage = memoryStorage(), start = 1_000_000_000_000, key = 'k' } = {}) {
  let time = start;
  const alerts = createRecentAlerts({
    storage,
    getStorageKey: () => (typeof key === 'function' ? key() : key),
    now: () => time,
  });
  return {
    alerts,
    storage,
    advance: (ms) => {
      time += ms;
    },
    now: () => time,
  };
}

describe('recent alerts', () => {
  test('records alerts newest first, with what was shown and when', () => {
    const { alerts, advance, now } = setup();
    alerts.record({ entityId: 'binary_sensor.door', message: 'Front door is now Open' });
    advance(1000);
    alerts.record({ entityId: 'sensor.leak', message: 'Leak is now Wet', held: true });

    expect(alerts.list()).toEqual([
      expect.objectContaining({
        entityId: 'sensor.leak',
        message: 'Leak is now Wet',
        at: now(),
        held: true,
      }),
      expect.objectContaining({
        entityId: 'binary_sensor.door',
        message: 'Front door is now Open',
        at: now() - 1000,
        held: false,
      }),
    ]);
    const ids = alerts.list().map((entry) => entry.id);
    expect(new Set(ids).size).toBe(2);
  });

  test('keeps the raw state an alert was about, when given', () => {
    const { alerts } = setup();
    alerts.record({ entityId: 'cover.garage', message: 'Garage is now Open', state: 'open' });
    alerts.record({ entityId: 'light.a', message: 'No state' });
    const [withoutState, withState] = alerts.list();
    expect(withState.state).toBe('open');
    expect(withoutState).not.toHaveProperty('state');
  });

  test('keeps only the newest 50', () => {
    const { alerts, advance } = setup();
    for (let index = 0; index < RECENT_ALERT_LIMIT + 5; index += 1) {
      alerts.record({ entityId: 'light.a', message: `Alert ${index}` });
      advance(1);
    }
    const list = alerts.list();
    expect(list).toHaveLength(RECENT_ALERT_LIMIT);
    expect(list[0].message).toBe(`Alert ${RECENT_ALERT_LIMIT + 4}`);
    expect(list.at(-1).message).toBe('Alert 5');
  });

  test('forgets alerts older than 7 days', () => {
    const { alerts, advance } = setup();
    alerts.record({ entityId: 'light.a', message: 'Old' });
    advance(RECENT_ALERT_MAX_AGE_MS - 1);
    alerts.record({ entityId: 'light.a', message: 'New' });
    expect(alerts.list()).toHaveLength(2);
    advance(2);
    expect(alerts.list().map((entry) => entry.message)).toEqual(['New']);
  });

  test('survives a restart: a new list on the same storage reads it back', () => {
    const storage = memoryStorage();
    setup({ storage }).alerts.record({ entityId: 'lock.front', message: 'Front is now Unlocked' });
    const { alerts } = setup({ storage });
    expect(alerts.list()).toEqual([expect.objectContaining({ entityId: 'lock.front' })]);
  });

  test('keeps one list per server', () => {
    let key = 'a';
    const { alerts } = setup({ key: () => key });
    alerts.record({ entityId: 'light.a', message: 'On server a' });
    key = 'b';
    expect(alerts.list()).toEqual([]);
    key = 'a';
    expect(alerts.list()).toHaveLength(1);
  });

  test('filters by time and by held', () => {
    const { alerts, advance, now } = setup();
    alerts.record({ entityId: 'light.a', message: 'Before' });
    advance(1000);
    const since = now();
    alerts.record({ entityId: 'light.a', message: 'Held', held: true });
    alerts.record({ entityId: 'light.a', message: 'Shown' });

    expect(alerts.list({ since }).map((entry) => entry.message)).toEqual(
      expect.arrayContaining(['Held', 'Shown'])
    );
    expect(alerts.list({ since })).toHaveLength(2);
    expect(alerts.list({ held: true }).map((entry) => entry.message)).toEqual(['Held']);
    expect(alerts.list({ held: false })).toHaveLength(2);
  });

  test('counts unseen alerts until the list is looked at', () => {
    const { alerts, advance } = setup();
    expect(alerts.unseenCount()).toBe(0);
    alerts.record({ entityId: 'light.a', message: 'One' });
    advance(1);
    alerts.record({ entityId: 'light.a', message: 'Two' });
    expect(alerts.unseenCount()).toBe(2);
    alerts.markSeen();
    expect(alerts.unseenCount()).toBe(0);
    advance(1);
    alerts.record({ entityId: 'light.a', message: 'Three' });
    expect(alerts.unseenCount()).toBe(1);
  });

  test('clear empties the list and leaves nothing unseen', () => {
    const { alerts, advance } = setup();
    alerts.record({ entityId: 'light.a', message: 'One' });
    alerts.clear();
    expect(alerts.list()).toEqual([]);
    expect(alerts.unseenCount()).toBe(0);
    advance(1);
    alerts.record({ entityId: 'light.a', message: 'Two' });
    expect(alerts.unseenCount()).toBe(1);
  });

  test('tells subscribers about each change', () => {
    const { alerts } = setup();
    const listener = jest.fn();
    const stop = alerts.subscribe(listener);
    alerts.record({ entityId: 'light.a', message: 'One' });
    alerts.markSeen();
    alerts.markSeen(); // nothing new to mark
    alerts.clear();
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    alerts.record({ entityId: 'light.a', message: 'Two' });
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test('ignores what is not an alert, and damaged storage', () => {
    const storage = memoryStorage({ k: '{not json' });
    const { alerts } = setup({ storage });
    expect(alerts.list()).toEqual([]);
    expect(alerts.record({ entityId: 'light.a' })).toBeNull();
    expect(alerts.record({ message: 'No entity' })).toBeNull();
    storage.values.set(
      'k',
      JSON.stringify({ entries: [{ id: 'x', entityId: 'light.a', message: 'ok', at: 'soon' }, 5] })
    );
    expect(alerts.list()).toEqual([]);
  });

  test('keeps working in memory when storage throws', () => {
    const storage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const { alerts } = setup({ storage });
    alerts.record({ entityId: 'light.a', message: 'Still listed' });
    expect(alerts.list()).toHaveLength(1);
  });

  test('names the storage key after the server, like the other per-server lists', () => {
    expect(recentAlertsKey({ homeAssistant: { url: 'http://ha.local:8123/' } })).toBe(
      'recent-alerts:http://ha.local:8123'
    );
    expect(recentAlertsKey({})).toBe('recent-alerts:local');
  });
});
