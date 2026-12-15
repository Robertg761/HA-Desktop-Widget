/**
 * @jest-environment node
 */

const EventEmitter = require('events');
const { createPcPresenceMonitor } = require('../../src/pc-presence.cjs');

describe('PC presence monitor', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  function createFakePowerMonitor({ idleSeconds = 0, onBattery = false } = {}) {
    const emitter = new EventEmitter();
    let currentIdle = idleSeconds;
    let currentBattery = onBattery;
    emitter.getSystemIdleTime = jest.fn(() => currentIdle);
    emitter.isOnBatteryPower = jest.fn(() => currentBattery);
    emitter.setIdleTime = (seconds) => {
      currentIdle = seconds;
    };
    emitter.setOnBattery = (value) => {
      currentBattery = value;
    };
    return emitter;
  }

  it('attaches no listeners and returns null while disabled', () => {
    const pm = createFakePowerMonitor();
    const onChange = jest.fn();
    const monitor = createPcPresenceMonitor({ powerMonitor: pm, onChange, platform: 'win32' });

    expect(monitor.isEnabled()).toBe(false);
    expect(monitor.getSnapshot()).toBeNull();
    expect(pm.listenerCount('lock-screen')).toBe(0);

    pm.emit('lock-screen');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('leaves the screen lock out where Electron cannot tell (Linux)', () => {
    const pm = createFakePowerMonitor({ idleSeconds: 3 });
    const onChange = jest.fn();
    const monitor = createPcPresenceMonitor({ powerMonitor: pm, onChange, platform: 'linux' });
    monitor.setEnabled(true);

    expect(pm.listenerCount('lock-screen')).toBe(0);
    expect(pm.listenerCount('unlock-screen')).toBe(0);
    expect(pm.listenerCount('suspend')).toBe(1);
    // Not "false": that would say the screen is unlocked while the computer sits locked.
    expect(monitor.getSnapshot()).toEqual({
      user_active: true,
      idle_seconds: 3,
      suspended: false,
      on_battery: false,
    });
    monitor.dispose();
  });

  it('tracks lock/unlock, suspend/resume, battery/AC, and active/idle transitions when enabled', () => {
    jest.useFakeTimers();
    const pm = createFakePowerMonitor({ idleSeconds: 12, onBattery: false });
    const changes = [];
    const monitor = createPcPresenceMonitor({
      powerMonitor: pm,
      onChange: (snapshot) => changes.push(snapshot),
      idleThresholdSeconds: 300,
      pollIntervalMs: 30_000,
      platform: 'win32',
    });

    expect(monitor.setEnabled(true)).toBe(true);
    expect(monitor.setEnabled(true)).toBe(false);
    expect(monitor.getSnapshot()).toEqual({
      screen_locked: false,
      user_active: true,
      idle_seconds: 12,
      suspended: false,
      on_battery: false,
    });

    pm.emit('lock-screen');
    expect(changes.at(-1)).toMatchObject({ screen_locked: true, user_active: false });

    pm.emit('unlock-screen');
    expect(changes.at(-1)).toMatchObject({ screen_locked: false, user_active: true });

    pm.emit('on-battery');
    expect(changes.at(-1)).toMatchObject({ on_battery: true });

    pm.emit('on-ac');
    expect(changes.at(-1)).toMatchObject({ on_battery: false });

    pm.emit('suspend');
    expect(changes.at(-1)).toMatchObject({ suspended: true, user_active: false });

    pm.emit('resume');
    expect(changes.at(-1)).toMatchObject({ suspended: false, user_active: true });

    // Polling while still active does not spam change events.
    const countBeforeIdle = changes.length;
    pm.setIdleTime(120);
    jest.advanceTimersByTime(30_000);
    expect(changes).toHaveLength(countBeforeIdle);

    // Crossing the idle threshold emits once.
    pm.setIdleTime(305);
    jest.advanceTimersByTime(30_000);
    expect(changes).toHaveLength(countBeforeIdle + 1);
    expect(changes.at(-1)).toMatchObject({ user_active: false, idle_seconds: 305 });

    // Staying idle does not emit again.
    pm.setIdleTime(420);
    jest.advanceTimersByTime(30_000);
    expect(changes).toHaveLength(countBeforeIdle + 1);

    // Returning to activity emits once.
    pm.setIdleTime(2);
    jest.advanceTimersByTime(30_000);
    expect(changes).toHaveLength(countBeforeIdle + 2);
    expect(changes.at(-1)).toMatchObject({ user_active: true, idle_seconds: 2 });

    // Disabling detaches all listeners and stops timers.
    expect(monitor.setEnabled(false)).toBe(true);
    expect(monitor.getSnapshot()).toBeNull();
    expect(pm.listenerCount('lock-screen')).toBe(0);
    expect(pm.listenerCount('suspend')).toBe(0);
    expect(pm.listenerCount('on-battery')).toBe(0);

    monitor.dispose();
  });
});
