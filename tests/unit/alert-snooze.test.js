const { createAlertSnoozeStore, DEFAULT_ALERT_SNOOZE_MS } = require('../../src/alert-snooze.js');
const { createAlertEvaluator } = require('../../src/alert-rules.js');

describe('alert snooze store', () => {
  it('snoozes an entity until expiry, notifies listeners, and clears cleanly', () => {
    let clock = 1_000_000;
    const storageData = new Map();
    const storage = {
      getItem: (k) => (storageData.has(k) ? storageData.get(k) : null),
      setItem: (k, v) => storageData.set(k, v),
      removeItem: (k) => storageData.delete(k),
    };
    const store = createAlertSnoozeStore({
      storage,
      getStorageKey: () => 'alert-snoozes:http://ha.local:8123',
      now: () => clock,
    });
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.isSnoozed('binary_sensor.front_door')).toBe(false);
    const until = store.snooze('binary_sensor.front_door');
    expect(until).toBe(clock + DEFAULT_ALERT_SNOOZE_MS);
    expect(store.isSnoozed('binary_sensor.front_door')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    clock += DEFAULT_ALERT_SNOOZE_MS - 1;
    expect(store.isSnoozed('binary_sensor.front_door')).toBe(true);

    clock += 1;
    expect(store.isSnoozed('binary_sensor.front_door')).toBe(false);

    store.snooze('binary_sensor.front_door', 15 * 60 * 1000);
    expect(store.clear('binary_sensor.front_door')).toBe(true);
    expect(store.isSnoozed('binary_sensor.front_door')).toBe(false);
    expect(store.clear('binary_sensor.front_door')).toBe(false);

    unsubscribe();
  });

  it('suppresses alert notifications while snoozed and resumes after expiry', () => {
    let clock = 10_000;
    const snoozed = new Map();
    const notify = jest.fn();
    const config = {
      enabled: true,
      alerts: {
        'binary_sensor.door': { onSpecificState: true, targetState: 'on' },
      },
    };
    const evaluator = createAlertEvaluator({
      getConfig: () => config,
      notify,
      isSnoozed: (id, timestamp) => (snoozed.get(id) || 0) > timestamp,
      now: () => clock,
    });

    evaluator.reset({ 'binary_sensor.door': { state: 'off' } });
    snoozed.set('binary_sensor.door', clock + 60_000);

    evaluator.check('binary_sensor.door', 'on');
    expect(notify).not.toHaveBeenCalled();

    evaluator.check('binary_sensor.door', 'off');
    clock += 60_000;
    evaluator.check('binary_sensor.door', 'on');
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
