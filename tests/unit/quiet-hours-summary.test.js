/**
 * @jest-environment node
 */

const {
  UNAVAILABLE_GRACE_MS,
  createAlertEvaluator,
  getQuietHoursAfter,
  isHeldAlertStillTrue,
} = require('../../src/alert-rules.js');
const {
  createQuietHoursSummary,
  findDueHeldAlerts,
  groupHeldAlerts,
  quietHoursSummaryKey,
} = require('../../src/quiet-hours-summary.js');
const { createRecentAlerts } = require('../../src/recent-alerts.js');

const NIGHT = { enabled: true, start: '22:00', end: '07:00' };
// Local times on 4 and 5 October 2026, whatever the test machine's time zone.
const at = (day, hours, minutes = 0) => new Date(2026, 9, day, hours, minutes, 0).getTime();
const minutes = (count) => count * 60 * 1000;

function memoryStorage() {
  const items = new Map();
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
    items,
  };
}

describe('the quiet hours an alert fell in', () => {
  it('ends at the next end time and starts again that evening', () => {
    expect(getQuietHoursAfter(NIGHT, at(4, 23, 30))).toEqual({
      end: at(5, 7),
      nextStart: at(5, 22),
    });
    expect(getQuietHoursAfter(NIGHT, at(5, 2, 14))).toEqual({
      end: at(5, 7),
      nextStart: at(5, 22),
    });
  });

  it('works for quiet hours within one day', () => {
    const afternoon = { enabled: true, start: '13:00', end: '15:30' };
    expect(getQuietHoursAfter(afternoon, at(5, 14))).toEqual({
      end: at(5, 15, 30),
      nextStart: at(6, 13),
    });
  });

  it('is nothing for quiet hours that are off or cannot be used', () => {
    expect(getQuietHoursAfter({ ...NIGHT, enabled: false }, at(5, 2))).toBeNull();
    expect(
      getQuietHoursAfter({ enabled: true, start: '07:00', end: '07:00' }, at(5, 2))
    ).toBeNull();
    expect(
      getQuietHoursAfter({ enabled: true, start: '25:00', end: '07:00' }, at(5, 2))
    ).toBeNull();
    expect(getQuietHoursAfter(undefined, at(5, 2))).toBeNull();
  });
});

describe('whether a held alert is still true', () => {
  const entity = (value) => ({ entity_id: 'cover.garage', state: value });

  it('asks a Specific State or threshold rule about the state now', () => {
    const rule = { onSpecificState: true, targetState: 'open' };
    expect(isHeldAlertStillTrue(rule, { state: 'open' }, entity('open'))).toBe(true);
    expect(isHeldAlertStillTrue(rule, { state: 'open' }, entity('closed'))).toBe(false);
    const cold = { onNumericThreshold: true, comparison: 'below', threshold: 5 };
    expect(isHeldAlertStillTrue(cold, { state: '3' }, entity('4.5'))).toBe(true);
    expect(isHeldAlertStillTrue(cold, { state: '3' }, entity('6'))).toBe(false);
  });

  it('compares a State Change rule with the state it changed to', () => {
    const rule = { onStateChange: true };
    expect(isHeldAlertStillTrue(rule, { state: 'open' }, entity('open'))).toBe(true);
    expect(isHeldAlertStillTrue(rule, { state: 'open' }, entity('closed'))).toBe(false);
  });

  it('judges a held alert whose rule is gone by its state', () => {
    expect(isHeldAlertStillTrue(undefined, { state: 'open' }, entity('open'))).toBe(true);
  });

  it('is not true without the entity or the state it was held for', () => {
    const rule = { onStateChange: true };
    expect(isHeldAlertStillTrue(rule, { state: 'open' }, undefined)).toBe(false);
    expect(isHeldAlertStillTrue(rule, {}, entity('open'))).toBe(false);
  });
});

describe('the alert evaluator in quiet hours', () => {
  let notify;
  let hold;
  let config;

  const build = (rule, { withHold = true } = {}) => {
    config = { enabled: true, alerts: { 'cover.garage': rule } };
    notify = jest.fn();
    hold = jest.fn();
    return createAlertEvaluator({
      getConfig: () => config,
      notify,
      ...(withHold ? { hold } : {}),
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(at(4, 23, 30)));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('holds an alert instead of telling about it', () => {
    const evaluator = build({ onSpecificState: true, targetState: 'open', quietHours: NIGHT });
    evaluator.reset({ 'cover.garage': { state: 'closed' } });
    evaluator.check('cover.garage', 'open');
    expect(notify).not.toHaveBeenCalled();
    expect(hold).toHaveBeenCalledWith(
      'cover.garage',
      'closed',
      'open',
      expect.objectContaining({ targetState: 'open' })
    );
  });

  it('still drops it when nothing holds alerts', () => {
    const evaluator = build(
      { onSpecificState: true, targetState: 'open', quietHours: NIGHT },
      { withHold: false }
    );
    evaluator.reset({ 'cover.garage': { state: 'closed' } });
    expect(() => evaluator.check('cover.garage', 'open')).not.toThrow();
    expect(notify).not.toHaveBeenCalled();
  });

  it('holds once the duration has passed, like telling', () => {
    const evaluator = build({
      onSpecificState: true,
      targetState: 'open',
      durationSeconds: 600,
      quietHours: NIGHT,
    });
    evaluator.reset({ 'cover.garage': { state: 'closed' } });
    evaluator.check('cover.garage', 'open');
    expect(hold).not.toHaveBeenCalled();
    jest.advanceTimersByTime(minutes(10));
    expect(hold).toHaveBeenCalledTimes(1);
  });

  it('keeps the cooldown within the night, apart from the day', () => {
    const evaluator = build({ onStateChange: true, cooldownSeconds: 3600, quietHours: NIGHT });
    jest.setSystemTime(new Date(at(5, 6, 30)));
    evaluator.reset({ 'cover.garage': { state: 'closed' } });
    evaluator.check('cover.garage', 'open');
    evaluator.check('cover.garage', 'closed');
    expect(hold).toHaveBeenCalledTimes(1);
    // Quiet hours are over at 07:00, and the alert held at 06:30 does not hold this one back.
    jest.setSystemTime(new Date(at(5, 7, 1)));
    evaluator.check('cover.garage', 'open');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(hold).toHaveBeenCalledTimes(1);
  });

  it('keeps the outage limit for held news of a device going offline', () => {
    const evaluator = build({ onStateChange: true, quietHours: NIGHT });
    evaluator.reset({ 'cover.garage': { state: 'closed' } });
    evaluator.check('cover.garage', 'unavailable');
    jest.advanceTimersByTime(UNAVAILABLE_GRACE_MS);
    evaluator.check('cover.garage', 'closed');
    evaluator.check('cover.garage', 'unavailable');
    jest.advanceTimersByTime(UNAVAILABLE_GRACE_MS);
    expect(hold.mock.calls.map((call) => call[2])).toEqual(['unavailable']);
  });
});

describe('which held alerts are due', () => {
  const rules = { 'cover.garage': { onStateChange: true, quietHours: NIGHT } };
  const held = (id, time, entityId = 'cover.garage') => ({ id, entityId, at: time, held: true });

  it('waits for the end of the quiet hours the alert fell in', () => {
    const entries = [held('a', at(4, 23, 30))];
    expect(findDueHeldAlerts({ entries, rules, now: at(5, 6, 59) })).toEqual({
      due: [],
      missed: [],
    });
    expect(findDueHeldAlerts({ entries, rules, now: at(5, 7) }).due).toEqual(entries);
  });

  it('is still due later in the day, for a widget that was not running at the end', () => {
    const entries = [held('a', at(4, 23, 30))];
    expect(findDueHeldAlerts({ entries, rules, now: at(5, 21, 59) }).due).toEqual(entries);
  });

  it('is missed once the next quiet hours have started', () => {
    const entries = [held('a', at(4, 23, 30))];
    expect(findDueHeldAlerts({ entries, rules, now: at(5, 22) })).toEqual({
      due: [],
      missed: entries,
    });
  });

  it('skips what was summarized already', () => {
    const entries = [held('a', at(4, 23, 30)), held('b', at(5, 1))];
    const { due } = findDueHeldAlerts({
      entries,
      rules,
      summarized: new Set(['a']),
      now: at(5, 8),
    });
    expect(due.map((entry) => entry.id)).toEqual(['b']);
  });

  it('makes alerts due at once, for a day, when their quiet hours are gone', () => {
    const entries = [held('a', at(5, 1), 'light.porch')];
    expect(findDueHeldAlerts({ entries, rules, now: at(5, 1, 5) }).due).toEqual(entries);
    expect(findDueHeldAlerts({ entries, rules, now: at(6, 1) }).missed).toEqual(entries);
  });
});

describe('grouping held alerts', () => {
  it('keeps one line per entity, still true first, then the newest', () => {
    const rules = {
      'cover.garage': { onSpecificState: true, targetState: 'open' },
      'binary_sensor.door': { onStateChange: true },
      'lock.front': { onStateChange: true },
    };
    const states = {
      'cover.garage': { state: 'open' },
      'binary_sensor.door': { state: 'off' },
      'lock.front': { state: 'unlocked' },
    };
    const entries = [
      { id: '1', entityId: 'binary_sensor.door', at: at(5, 3), state: 'on' },
      { id: '2', entityId: 'binary_sensor.door', at: at(5, 2), state: 'on' },
      { id: '3', entityId: 'cover.garage', at: at(4, 23, 30), state: 'open' },
      { id: '4', entityId: 'lock.front', at: at(5, 1), state: 'locked' },
    ];
    expect(groupHeldAlerts(entries, { rules, states })).toEqual([
      expect.objectContaining({ entityId: 'cover.garage', count: 1, stillTrue: true }),
      expect.objectContaining({
        entityId: 'binary_sensor.door',
        count: 2,
        stillTrue: false,
        latest: entries[0],
      }),
      expect.objectContaining({ entityId: 'lock.front', count: 1, stillTrue: false }),
    ]);
  });
});

describe('the quiet hours summary', () => {
  let now;
  let storage;
  let recentAlerts;
  let show;
  let rules;
  let states;
  let summary;

  beforeEach(() => {
    now = at(4, 23, 30);
    storage = memoryStorage();
    recentAlerts = createRecentAlerts({
      storage,
      getStorageKey: () => 'recent-alerts:http://ha.local:8123',
      now: () => now,
    });
    show = jest.fn();
    rules = {
      'cover.garage': { onSpecificState: true, targetState: 'open', quietHours: NIGHT },
      'binary_sensor.doorbell': { onStateChange: true, quietHours: NIGHT },
    };
    states = { 'cover.garage': { state: 'open' }, 'binary_sensor.doorbell': { state: 'off' } };
    summary = createQuietHoursSummary({
      recentAlerts,
      getRules: () => rules,
      getStates: () => states,
      show,
      storage,
      getStorageKey: () => quietHoursSummaryKey('recent-alerts:http://ha.local:8123'),
      now: () => now,
    });
  });

  const holdAt = (time, entityId, message, value) => {
    now = time;
    recentAlerts.record({ entityId, message, held: true, state: value });
  };

  it('tells about everything held, once, when quiet hours end', () => {
    holdAt(at(4, 23, 30), 'cover.garage', 'Garage door is now Open', 'open');
    holdAt(at(5, 2, 14), 'binary_sensor.doorbell', 'Doorbell changed from Off to On', 'on');
    // A shown alert is not part of it.
    now = at(5, 3);
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On' });

    now = at(5, 6, 59);
    expect(summary.check()).toBeNull();

    now = at(5, 7);
    summary.check();
    expect(show).toHaveBeenCalledTimes(1);
    const [{ count, groups }] = show.mock.calls[0];
    expect(count).toBe(2);
    expect(groups.map((group) => [group.entityId, group.stillTrue])).toEqual([
      ['cover.garage', true],
      ['binary_sensor.doorbell', false],
    ]);

    now = at(5, 7, 1);
    expect(summary.check()).toBeNull();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('remembers across a restart what it told about', () => {
    holdAt(at(4, 23, 30), 'cover.garage', 'Garage door is now Open', 'open');
    now = at(5, 7);
    summary.check();
    const again = createQuietHoursSummary({
      recentAlerts,
      getRules: () => rules,
      getStates: () => states,
      show,
      storage,
      getStorageKey: () => quietHoursSummaryKey('recent-alerts:http://ha.local:8123'),
      now: () => now,
    });
    expect(again.check()).toBeNull();
    expect(show).toHaveBeenCalledTimes(1);
    expect(storage.items.has('quiet-hours-summary:http://ha.local:8123')).toBe(true);
  });

  it('tells a widget that slept through the end of quiet hours when it next runs', () => {
    holdAt(at(4, 23, 30), 'cover.garage', 'Garage door is now Open', 'open');
    now = at(5, 9, 40);
    summary.check();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('says nothing a day late, and leaves the alerts in the list', () => {
    holdAt(at(4, 23, 30), 'cover.garage', 'Garage door is now Open', 'open');
    now = at(5, 22, 30);
    expect(summary.check()).toBeNull();
    expect(show).not.toHaveBeenCalled();
    expect(recentAlerts.list({ held: true })).toHaveLength(1);
    // Nor the next morning, for last night's alert.
    now = at(6, 7);
    expect(summary.check()).toBeNull();
  });

  it('only keeps what is still in the list', () => {
    holdAt(at(4, 23, 30), 'cover.garage', 'Garage door is now Open', 'open');
    now = at(5, 7);
    summary.check();
    recentAlerts.clear();
    holdAt(at(5, 23), 'cover.garage', 'Garage door is now Open', 'open');
    now = at(6, 7);
    summary.check();
    expect(show).toHaveBeenCalledTimes(2);
    const stored = JSON.parse(storage.getItem('quiet-hours-summary:http://ha.local:8123'));
    expect(stored.summarized).toHaveLength(1);
  });
});
