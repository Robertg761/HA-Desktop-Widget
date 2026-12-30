/** @jest-environment node */
const { createPcSensors, usage } = require('../../src/pc-system-metrics.cjs');
const { applyPcCommand, readActiveApp } = require('../../src/pc-platform.cjs');
const { commandPermissions, optionalCapabilities } = require('../../src/companion-permissions.cjs');

describe('optional computer sensors', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test.each([
    [100, -1, 100],
    [100, 101, 0],
    [3, 2, 33],
    [0, 0, undefined],
    [NaN, 1, undefined],
    [1, Infinity, undefined],
  ])('usage(%s, %s)', (total, free, expected) => {
    expect(usage(total, free)).toBe(expected);
  });

  test('samples CPU deltas and memory once a minute and the system volume every 15 minutes', async () => {
    const system = {
      cpus: jest
        .fn()
        .mockReturnValueOnce([{ times: { idle: 100, user: 50 } }])
        .mockReturnValue([{ times: { idle: 125, user: 125 } }]),
      totalmem: () => 100,
      freemem: () => 20,
    };
    const disk = jest.fn(async () => ({ blocks: 10, bfree: 3 }));
    const app = jest.fn();
    const sensors = createPcSensors({ system, disk, app });
    sensors.configure({ reportPcSystemMetrics: 'true' });
    expect(system.cpus).not.toHaveBeenCalled();
    expect(disk).not.toHaveBeenCalled();
    const ui = { reportPcSystemMetrics: true };
    sensors.configure(ui);
    sensors.configure(ui);
    await jest.advanceTimersByTimeAsync(59999);
    expect(sensors.snapshot(ui)).toEqual({ memory_usage: 80, disk_usage: 70 });
    await jest.advanceTimersByTimeAsync(1);
    expect(sensors.snapshot(ui)).toEqual({ cpu_usage: 75, memory_usage: 80, disk_usage: 70 });
    expect(sensors.snapshot({})).toEqual({});
    expect(system.cpus).toHaveBeenCalledTimes(2);
    expect(disk).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(14 * 60000);
    expect(disk).toHaveBeenCalledTimes(2);
    expect(sensors.snapshot(ui)).not.toHaveProperty('cpu_usage');
    expect(app).not.toHaveBeenCalled();
    sensors.configure(null);
    expect(jest.getTimerCount()).toBe(0);
    expect(sensors.snapshot(ui)).toEqual({});
  });

  test('app sharing alone never samples metrics and discards a late result after revocation', async () => {
    let resolve;
    const app = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          })
      )
      .mockResolvedValueOnce('Editor')
      .mockRejectedValueOnce(new Error());
    const disk = jest.fn();
    const system = { totalmem: jest.fn() };
    const sensors = createPcSensors({ app, disk, system });
    const ui = { reportPcActiveApp: true };
    sensors.configure(ui);
    await jest.advanceTimersByTimeAsync(120000);
    expect(app).toHaveBeenCalledTimes(1);
    sensors.configure({});
    sensors.configure(ui);
    resolve('Private');
    await jest.advanceTimersByTimeAsync(0);
    expect(sensors.snapshot(ui)).toEqual({ active_app: 'Editor' });
    await jest.advanceTimersByTimeAsync(60000);
    expect(sensors.snapshot(ui)).toEqual({});
    expect(system.totalmem).not.toHaveBeenCalled();
    expect(disk).not.toHaveBeenCalled();
    sensors.configure(null);
  });
});

test.each(['darwin', 'win32'])('reads only the foreground app on %s', async (platform) => {
  const exec = jest.fn(async () => '  Editor  ');
  expect(await readActiveApp({ platform, exec })).toBe('Editor');
  expect(exec.mock.calls[0][1].join(' ')).toContain(
    platform === 'darwin' ? 'frontmostApplication' : 'GetForegroundWindow'
  );
});
test('uses only a validated X11 id and WM_CLASS, skips Wayland and tolerates missing xprop', async () => {
  const exec = jest
    .fn()
    .mockResolvedValueOnce('window id # 0x15')
    .mockResolvedValueOnce('WM_CLASS(STRING) = "editor", "Editor"')
    .mockResolvedValueOnce('# 0x15; echo bad')
    .mockRejectedValueOnce(new Error());
  const options = { platform: 'linux', exec, env: { DISPLAY: ':0' } };
  expect(
    await readActiveApp({ ...options, env: { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' } })
  ).toBeNull();
  expect(exec).not.toHaveBeenCalled();
  expect(await readActiveApp(options)).toBe('Editor');
  expect(exec).toHaveBeenLastCalledWith('/usr/bin/xprop', ['-id', '0x15', 'WM_CLASS']);
  expect(await readActiveApp(options)).toBeNull();
  expect(await readActiveApp(options)).toBeNull();
  expect(exec).toHaveBeenCalledTimes(4);
});

describe('local command authority', () => {
  const log = { info: jest.fn(), warn: jest.fn() };
  test.each(Object.entries(commandPermissions))(
    '%s requires its own explicit boolean permission',
    async (action, key) => {
      const exec = jest.fn();
      const others = Object.fromEntries(
        Object.values(commandPermissions)
          .filter((k) => k !== key)
          .map((k) => [k, true])
      );
      for (const ui of [
        undefined,
        others,
        { [key]: false },
        { [key]: 1 },
        { [key]: 'true' },
        Object.create({ [key]: true }),
      ]) {
        expect(await applyPcCommand(action, ui, log, { exec })).toMatchObject({ success: false });
      }
      expect(exec).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith('Denied disabled companion command', action);
      expect(optionalCapabilities({ [key]: true })).toEqual([action]);
      for (const platform of ['linux', 'darwin', 'win32']) {
        const result = await applyPcCommand(action, { [key]: true }, log, { platform, exec });
        expect(result.success).toBe(true);
        expect(exec).toHaveBeenLastCalledWith(
          expect.stringMatching(/^(\/usr\/bin\/|.*\\System32\\)/),
          expect.any(Array)
        );
      }
      expect(exec).toHaveBeenCalledTimes(3);
      expect(log.info).toHaveBeenCalledWith('Dispatched companion command', action);
    }
  );

  test('refuses unlisted actions and hides platform errors', async () => {
    const exec = jest.fn().mockRejectedValue(new Error('private details'));
    for (const action of ['__proto__', 'constructor', 'lock_screen; whoami', ['lock_screen']]) {
      expect(await applyPcCommand(action, { allowLockScreen: true }, log, { exec })).toMatchObject({
        success: false,
      });
    }
    expect(exec).not.toHaveBeenCalled();
    expect(
      await applyPcCommand('lock_screen', { allowLockScreen: true }, log, {
        exec,
        platform: 'linux',
      })
    ).toEqual({ success: false, error: 'Desktop command failed or unavailable' });
    expect(exec).toHaveBeenCalledWith('/usr/bin/loginctl', ['lock-session']);
  });
});
