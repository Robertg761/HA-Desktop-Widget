/**
 * @jest-environment node
 */

const EventEmitter = require('events');
const { MessageType, Variant } = require('dbus-next');
const {
  createLinuxScreenLockWatcher,
  createPcPresenceMonitor,
  getNetSystemBusAddress,
  parseLinuxBatteryReadings,
  parseMacPmsetBattery,
  parseWindowsBattery,
  parseWindowsMediaDevices,
  probeBattery,
  probeLinuxBattery,
  probeLinuxMediaDevices,
  probeMediaDevices,
} = require('../../src/pc-presence.cjs');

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

  it('reports battery level/charging and opt-in media devices via injected probes', async () => {
    const pm = createFakePowerMonitor({ idleSeconds: 5, onBattery: true });
    const changes = [];
    let batteryState = { battery_level: 82, battery_charging: false };
    let mediaState = { mic_active: true, camera_active: false };
    const batteryProbe = jest.fn(async () => batteryState);
    const mediaDevicesProbe = jest.fn(async () => mediaState);

    const monitor = createPcPresenceMonitor({
      powerMonitor: pm,
      onChange: (snapshot) => changes.push(snapshot),
      platform: 'win32',
      batteryProbe,
      mediaDevicesProbe,
    });

    monitor.setEnabled(true);
    await new Promise((resolve) => setImmediate(resolve));

    // Battery is probed when presence is enabled; media devices stay off until opted in.
    expect(batteryProbe).toHaveBeenCalledTimes(1);
    expect(mediaDevicesProbe).not.toHaveBeenCalled();
    expect(monitor.getSnapshot()).toMatchObject({
      battery_level: 82,
      battery_charging: false,
    });
    expect(monitor.getSnapshot()).not.toHaveProperty('mic_active');
    expect(monitor.getSnapshot()).not.toHaveProperty('camera_active');

    // Opting in to media devices probes and reports mic/camera activity.
    expect(monitor.setMediaDevicesEnabled(true)).toBe(true);
    expect(monitor.setMediaDevicesEnabled(true)).toBe(false);
    await new Promise((resolve) => setImmediate(resolve));

    expect(mediaDevicesProbe).toHaveBeenCalledTimes(1);
    expect(monitor.getSnapshot()).toMatchObject({
      battery_level: 82,
      battery_charging: false,
      mic_active: true,
      camera_active: false,
    });

    // Plugging in AC updates battery charging state via sensor poll.
    batteryState = { battery_level: 84, battery_charging: true };
    mediaState = { mic_active: false, camera_active: true };
    pm.emit('on-ac');
    await new Promise((resolve) => setImmediate(resolve));

    expect(monitor.getSnapshot()).toMatchObject({
      on_battery: false,
      battery_level: 84,
      battery_charging: true,
      mic_active: false,
      camera_active: true,
    });

    // Turning media device reporting off clears mic/camera immediately.
    expect(monitor.setMediaDevicesEnabled(false)).toBe(true);
    expect(monitor.getSnapshot()).not.toHaveProperty('mic_active');
    expect(monitor.getSnapshot()).not.toHaveProperty('camera_active');

    monitor.dispose();
  });

  it('coalesces wake and re-enable behind a stale probe and drops it on disposal', async () => {
    const pm = createFakePowerMonitor();
    let release;
    const batteryProbe = jest.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const monitor = createPcPresenceMonitor({ powerMonitor: pm, platform: 'win32', batteryProbe });
    monitor.setEnabled(true);
    await Promise.resolve();
    pm.emit('suspend');
    monitor.setEnabled(false);
    monitor.setEnabled(true);
    pm.emit('suspend');
    pm.emit('resume');
    await Promise.resolve();
    expect(batteryProbe).toHaveBeenCalledTimes(1);
    release({ battery_level: 12 });
    await new Promise((resolve) => setImmediate(resolve));
    expect(batteryProbe).toHaveBeenCalledTimes(2);
    expect(monitor.getSnapshot().battery_level).not.toBe(12);
    monitor.pollIdle();
    monitor.dispose();
    release({ battery_level: 22 });
    await new Promise((resolve) => setImmediate(resolve));
    expect(batteryProbe).toHaveBeenCalledTimes(2);
    expect(pm.listenerCount('resume')).toBe(0);
  });

  it('re-probes immediately when media devices are enabled while an initial battery poll is in flight', async () => {
    const pm = createFakePowerMonitor({ idleSeconds: 1, onBattery: false });
    let releaseFirstBattery;
    const batteryProbe = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirstBattery = resolve;
          })
      )
      .mockResolvedValue({ battery_level: 95, battery_charging: true });
    const mediaDevicesProbe = jest.fn(async () => ({ mic_active: true, camera_active: false }));

    const monitor = createPcPresenceMonitor({
      powerMonitor: pm,
      platform: 'win32',
      batteryProbe,
      mediaDevicesProbe,
    });

    monitor.setEnabled(true);
    monitor.setMediaDevicesEnabled(true);
    await Promise.resolve();
    releaseFirstBattery({ battery_level: 95, battery_charging: true });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(mediaDevicesProbe).toHaveBeenCalledTimes(1);
    expect(monitor.getSnapshot()).toMatchObject({
      battery_level: 95,
      battery_charging: true,
      mic_active: true,
      camera_active: false,
    });
    monitor.dispose();
  });

  it('uses an injected Linux screen-lock watcher and omits screen_locked until confirmed', async () => {
    const pm = createFakePowerMonitor({ idleSeconds: 4, onBattery: false });
    const changes = [];
    let emitLock = null;
    const watcher = {
      start: jest.fn((onLockChange) => {
        emitLock = onLockChange;
      }),
      close: jest.fn(),
    };
    const monitor = createPcPresenceMonitor({
      powerMonitor: pm,
      onChange: (snapshot) => changes.push(snapshot),
      platform: 'linux',
      screenLockWatcher: watcher,
      batteryProbe: async () => null,
    });

    monitor.setEnabled(true);
    expect(watcher.start).toHaveBeenCalledTimes(1);
    expect(monitor.getSnapshot()).not.toHaveProperty('screen_locked');

    emitLock(true);
    expect(changes.at(-1)).toMatchObject({ screen_locked: true, user_active: false });

    emitLock(false);
    expect(changes.at(-1)).toMatchObject({ screen_locked: false, user_active: true });

    monitor.setEnabled(false);
    expect(watcher.close).toHaveBeenCalledTimes(1);
    monitor.dispose();
  });
});

describe('Linux D-Bus screen-lock watcher', () => {
  function createFakeBus(handler) {
    const bus = new EventEmitter();
    bus.calls = [];
    bus.disconnected = false;
    bus.call = jest.fn(async (message) => {
      bus.calls.push(message);
      return handler(message);
    });
    bus.disconnect = jest.fn(() => {
      bus.disconnected = true;
    });
    return bus;
  }

  it('rewrites DBUS_SYSTEM_BUS_ADDRESS for net.Socket', () => {
    expect(getNetSystemBusAddress({})).toBe('unix:socket=/run/dbus/system_bus_socket');
    expect(
      getNetSystemBusAddress({ DBUS_SYSTEM_BUS_ADDRESS: 'unix:path=/var/run/dbus/custom_socket' })
    ).toBe('unix:socket=/var/run/dbus/custom_socket');
    expect(
      getNetSystemBusAddress({ DBUS_SYSTEM_BUS_ADDRESS: 'unix:abstract=/tmp/dbus-test,guid=1' })
    ).toBe('unix:socket=\u0000/tmp/dbus-test,guid=1');
  });

  it('reads initial state and ActiveChanged signals from org.freedesktop.ScreenSaver', async () => {
    const sessionBus = createFakeBus((msg) => {
      if (msg.member === 'AddMatch') return { body: [] };
      if (msg.interface === 'org.freedesktop.ScreenSaver' && msg.member === 'GetActive') {
        return { body: [false] };
      }
      throw new Error('unsupported');
    });
    const changes = [];
    const watcher = createLinuxScreenLockWatcher({
      platform: 'linux',
      onChange: (locked) => changes.push(locked),
      createSessionBus: () => sessionBus,
      createSystemBus: () => null,
      log: { debug: jest.fn(), warn: jest.fn() },
    });

    await watcher.start();
    expect(watcher.getLocked()).toBe(false);
    expect(changes).toEqual([false]);

    sessionBus.emit('message', {
      type: MessageType.SIGNAL,
      interface: 'org.freedesktop.ScreenSaver',
      member: 'ActiveChanged',
      body: [true],
    });
    expect(watcher.getLocked()).toBe(true);
    expect(changes).toEqual([false, true]);

    sessionBus.emit('message', {
      type: MessageType.SIGNAL,
      interface: 'org.gnome.ScreenSaver',
      member: 'ActiveChanged',
      body: [false],
    });
    expect(watcher.getLocked()).toBe(false);
    expect(changes).toEqual([false, true, false]);

    watcher.close();
    expect(sessionBus.disconnected).toBe(true);
    expect(watcher.getLocked()).toBeNull();
  });

  it('falls back to org.gnome.ScreenSaver when org.freedesktop.ScreenSaver GetActive fails', async () => {
    const sessionBus = createFakeBus((msg) => {
      if (msg.member === 'AddMatch') return { body: [] };
      if (msg.interface === 'org.gnome.ScreenSaver' && msg.member === 'GetActive') {
        return { body: [true] };
      }
      throw new Error('not available');
    });
    const watcher = createLinuxScreenLockWatcher({
      platform: 'linux',
      createSessionBus: () => sessionBus,
      createSystemBus: () => null,
      log: { debug: jest.fn(), warn: jest.fn() },
    });

    await watcher.start();
    expect(watcher.getLocked()).toBe(true);
    watcher.close();
  });

  it('watches org.freedesktop.login1 Lock/Unlock and LockedHint signals on the system bus', async () => {
    const sessionPath = '/org/freedesktop/login1/session/_32';
    const systemBus = createFakeBus((msg) => {
      if (msg.member === 'GetSessionByPID') return { body: [sessionPath] };
      if (msg.member === 'AddMatch') return { body: [] };
      if (msg.member === 'Get' && msg.body?.[1] === 'LockedHint') {
        return { body: [new Variant('b', false)] };
      }
      throw new Error('unexpected');
    });
    const changes = [];
    const watcher = createLinuxScreenLockWatcher({
      platform: 'linux',
      pid: 4242,
      onChange: (locked) => changes.push(locked),
      createSessionBus: () => null,
      createSystemBus: () => systemBus,
      log: { debug: jest.fn(), warn: jest.fn() },
    });

    await watcher.start();
    expect(watcher.getLocked()).toBe(false);
    expect(changes).toEqual([false]);

    systemBus.emit('message', {
      type: MessageType.SIGNAL,
      path: sessionPath,
      interface: 'org.freedesktop.login1.Session',
      member: 'Lock',
      body: [],
    });
    expect(watcher.getLocked()).toBe(true);

    systemBus.emit('message', {
      type: MessageType.SIGNAL,
      path: sessionPath,
      interface: 'org.freedesktop.login1.Session',
      member: 'Unlock',
      body: [],
    });
    expect(watcher.getLocked()).toBe(false);

    systemBus.emit('message', {
      type: MessageType.SIGNAL,
      path: sessionPath,
      interface: 'org.freedesktop.DBus.Properties',
      member: 'PropertiesChanged',
      body: ['org.freedesktop.login1.Session', { LockedHint: new Variant('b', true) }, []],
    });
    expect(watcher.getLocked()).toBe(true);
    expect(changes).toEqual([false, true, false, true]);

    watcher.close();
    expect(systemBus.disconnected).toBe(true);
  });

  it('leaves locked as null when no D-Bus screen-lock provider is available', async () => {
    const sessionBus = createFakeBus((msg) => {
      if (msg.member === 'AddMatch') return { body: [] };
      throw new Error('no screensaver service');
    });
    const systemBus = createFakeBus(() => {
      throw new Error('no login1');
    });
    const onChange = jest.fn();
    const watcher = createLinuxScreenLockWatcher({
      platform: 'linux',
      onChange,
      createSessionBus: () => sessionBus,
      createSystemBus: () => systemBus,
      log: { debug: jest.fn(), warn: jest.fn() },
    });

    await watcher.start();
    expect(watcher.getLocked()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(systemBus.disconnected).toBe(true);
    watcher.close();
  });
});

describe('PC presence battery and media device probes', () => {
  // The probes build paths with path.join, which uses backslashes on Windows test runners.
  const toPosixPath = (value) => String(value).replace(/\\/g, '/');

  it('parses Linux /sys/class/power_supply battery readings and returns null on desktops', async () => {
    const laptopFs = {
      readdir: jest.fn(async () => ['AC', 'BAT0', 'BAT1']),
      readFile: jest.fn(async (rawPath) => {
        const filePath = toPosixPath(rawPath);
        if (filePath.endsWith('BAT0/capacity')) return '60\n';
        if (filePath.endsWith('BAT0/status')) return 'Charging\n';
        if (filePath.endsWith('BAT1/capacity')) return '80\n';
        if (filePath.endsWith('BAT1/status')) return 'Full\n';
        throw new Error('ENOENT');
      }),
    };
    await expect(probeLinuxBattery({ fsPromises: laptopFs })).resolves.toEqual({
      battery_level: 70,
      battery_charging: true,
    });

    const desktopFs = {
      readdir: jest.fn(async () => ['AC0']),
      readFile: jest.fn(),
    };
    await expect(probeLinuxBattery({ fsPromises: desktopFs })).resolves.toBeNull();
    expect(parseLinuxBatteryReadings([])).toBeNull();
  });

  it('parses macOS pmset -g batt output for laptops and desktops', () => {
    expect(
      parseMacPmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t85%; charging; 0:45 remaining present: true\n"
      )
    ).toEqual({ battery_level: 85, battery_charging: true });

    expect(
      parseMacPmsetBattery(
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t42%; discharging; 3:10 remaining present: true\n"
      )
    ).toEqual({ battery_level: 42, battery_charging: false });

    expect(
      parseMacPmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true\n"
      )
    ).toEqual({ battery_level: 100, battery_charging: false });

    expect(parseMacPmsetBattery("Now drawing from 'AC Power'\n")).toBeNull();
  });

  it('parses Windows Win32_Battery JSON output for laptops and desktops', async () => {
    expect(
      parseWindowsBattery(JSON.stringify({ EstimatedChargeRemaining: 76, BatteryStatus: 6 }))
    ).toEqual({ battery_level: 76, battery_charging: true });

    expect(
      parseWindowsBattery(JSON.stringify({ EstimatedChargeRemaining: 100, BatteryStatus: 2 }))
    ).toEqual({ battery_level: 100, battery_charging: false });

    expect(
      parseWindowsBattery(
        JSON.stringify([
          { EstimatedChargeRemaining: 50, BatteryStatus: 1 },
          { EstimatedChargeRemaining: 70, BatteryStatus: 1 },
        ])
      )
    ).toEqual({ battery_level: 60, battery_charging: false });

    expect(parseWindowsBattery('')).toBeNull();

    await expect(
      probeBattery({
        platform: 'win32',
        execFileAsync: async () =>
          JSON.stringify({ EstimatedChargeRemaining: 44, BatteryStatus: 2 }),
      })
    ).resolves.toEqual({ battery_level: 44, battery_charging: true });
  });

  it('probes Linux ALSA capture substreams and UVC camera refcount without child processes', async () => {
    const activeFs = {
      readdir: jest.fn(async (rawDir) => {
        const dir = toPosixPath(rawDir);
        if (dir === '/proc/asound') return ['card0', 'cards'];
        if (dir === '/proc/asound/card0') return ['pcm0p', 'pcm0c'];
        if (dir === '/proc/asound/card0/pcm0c') return ['sub0'];
        if (dir === '/dev') return ['null', 'video0', 'video1'];
        if (dir === '/sys/module/uvcvideo/holders') return [];
        throw new Error('ENOENT');
      }),
      readFile: jest.fn(async (rawPath) => {
        const filePath = toPosixPath(rawPath);
        if (filePath === '/proc/asound/card0/pcm0c/sub0/status') {
          return 'state: RUNNING\nowner_pid   : 1234\n';
        }
        if (filePath === '/sys/module/uvcvideo/refcnt') return '1\n';
        throw new Error('ENOENT');
      }),
    };
    await expect(probeLinuxMediaDevices({ fsPromises: activeFs })).resolves.toEqual({
      mic_active: true,
      camera_active: true,
    });

    const idleFs = {
      readdir: jest.fn(async (rawDir) => {
        const dir = toPosixPath(rawDir);
        if (dir === '/proc/asound') return ['card0'];
        if (dir === '/proc/asound/card0') return ['pcm0c'];
        if (dir === '/proc/asound/card0/pcm0c') return ['sub0'];
        if (dir === '/dev') return ['video0'];
        if (dir === '/sys/module/uvcvideo/holders') return ['snd_usb_audio'];
        throw new Error('ENOENT');
      }),
      readFile: jest.fn(async (rawPath) => {
        const filePath = toPosixPath(rawPath);
        if (filePath === '/proc/asound/card0/pcm0c/sub0/status') return 'closed\n';
        if (filePath === '/sys/module/uvcvideo/refcnt') return '1\n';
        throw new Error('ENOENT');
      }),
    };
    await expect(probeLinuxMediaDevices({ fsPromises: idleFs })).resolves.toEqual({
      mic_active: false,
      camera_active: false,
    });

    // Missing procfs/video devices omit sensors rather than reporting false.
    const unavailableFs = {
      readdir: jest.fn(async () => {
        throw new Error('ENOENT');
      }),
      readFile: jest.fn(async () => {
        throw new Error('ENOENT');
      }),
    };
    await expect(probeLinuxMediaDevices({ fsPromises: unavailableFs })).resolves.toEqual({});
  });

  it('parses Windows media device JSON and safely omits on macOS', async () => {
    expect(parseWindowsMediaDevices('{"mic_active":true,"camera_active":false}')).toEqual({
      mic_active: true,
      camera_active: false,
    });
    expect(parseWindowsMediaDevices('invalid')).toEqual({});
    await expect(
      probeMediaDevices({
        platform: 'win32',
        execFileAsync: async () => '{"mic_active":false,"camera_active":true}',
      })
    ).resolves.toEqual({ mic_active: false, camera_active: true });
    await expect(probeMediaDevices({ platform: 'darwin' })).resolves.toEqual({});
  });
});
