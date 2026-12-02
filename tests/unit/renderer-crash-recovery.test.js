/** @jest-environment node */
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const {
  RENDERER_CRASH_HISTORY_ENV,
  createCrashBudget,
  createRendererRecovery,
  describeRendererGone,
  formatCrashHistory,
  readCrashHistory,
} = require('../../src/renderer-crash-recovery.cjs');

const MINUTE = 60 * 1000;

describe('the crash budget', () => {
  it('allows three recoveries in five minutes, each waiting longer, then gives up', () => {
    let now = 1_000_000;
    const budget = createCrashBudget({ now: () => now });
    expect([budget.record(), budget.record(), budget.record()]).toEqual([
      { allowed: true, delayMs: 1000 },
      { allowed: true, delayMs: 4000 },
      { allowed: true, delayMs: 16000 },
    ]);
    now += MINUTE;
    expect(budget.record()).toEqual({ allowed: false, delayMs: 0 });
  });

  it('forgets crashes older than five minutes', () => {
    let now = 1_000_000;
    const budget = createCrashBudget({ now: () => now });
    budget.record();
    budget.record();
    budget.record();
    now += 5 * MINUTE;
    expect(budget.record()).toEqual({ allowed: true, delayMs: 1000 });
    expect(budget.history()).toEqual([now]);
  });

  it('reads nothing from a missing or garbled history', () => {
    expect(readCrashHistory({})).toEqual([]);
    expect(readCrashHistory({ [RENDERER_CRASH_HISTORY_ENV]: 'x,,-5,12' })).toEqual([12]);
  });

  it('describes why the renderer went for the log', () => {
    expect(describeRendererGone({ reason: 'oom', exitCode: 9 })).toBe('reason: oom, exit code: 9');
    expect(describeRendererGone(undefined)).toBe('reason: unknown, exit code: unknown');
  });
});

describe('a renderer that goes', () => {
  let now;
  let env;
  let deps;
  let recovery;
  let notices;
  let pins;

  const webContents = () => new EventEmitter();
  const pinWindow = () => {
    const window = new EventEmitter();
    window.webContents = webContents();
    window.destroyed = false;
    window.isDestroyed = () => window.destroyed;
    return window;
  };
  const crash = (contents, reason = 'crashed') =>
    contents.emit('render-process-gone', {}, { reason, exitCode: 11 });
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  };

  const start = (initialEnv = {}) => {
    env = { ...initialEnv };
    notices = [];
    pins = new Map();
    deps = {
      env,
      restartApp: jest.fn(async () => {
        deps.restartedWith = env[RENDERER_CRASH_HISTORY_ENV];
      }),
      closePin: jest.fn((entityId) => {
        const window = pins.get(entityId);
        window.destroyed = true;
        pins.delete(entityId);
        window.emit('closed');
      }),
      recreatePins: jest.fn(),
      isPinned: jest.fn(() => true),
      pinName: (entityId) => `Name of ${entityId}`,
      notify: (notice) => notices.push(notice),
      canRecover: jest.fn(() => true),
      t: (text, vars = {}) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name]),
      log: { error: jest.fn(), warn: jest.fn() },
      now: () => now,
    };
    recovery = createRendererRecovery(deps);
  };
  const pin = (entityId) => {
    const window = pinWindow();
    pins.set(entityId, window);
    recovery.watchDesktopPin(entityId, window);
    return window;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    now = 1_000_000;
  });
  afterEach(() => jest.useRealTimers());

  describe('in the widget window', () => {
    it('restarts the app after a short wait, and logs why', async () => {
      start();
      const contents = webContents();
      recovery.watchMainWindow(contents);
      contents.emit('render-process-gone', {}, { reason: 'oom', exitCode: -9 });

      expect(deps.restartApp).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1000);
      await flush();
      expect(deps.restartApp).toHaveBeenCalledTimes(1);
      expect(deps.restartedWith).toBe('1000000');
      expect(deps.log.error).toHaveBeenCalledWith(
        expect.stringContaining('reason: oom, exit code: -9')
      );
    });

    it('waits longer each time, counting crashes from before a restart', () => {
      start({ [RENDERER_CRASH_HISTORY_ENV]: formatCrashHistory([now - 2 * MINUTE]) });
      // Read once at start, so it does not reach anything else this process starts.
      expect(env[RENDERER_CRASH_HISTORY_ENV]).toBeUndefined();
      const contents = webContents();
      recovery.watchMainWindow(contents);
      crash(contents);

      jest.advanceTimersByTime(3999);
      expect(deps.restartApp).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(deps.restartApp).toHaveBeenCalledTimes(1);
    });

    it('gives up on the fourth crash in five minutes, and a click on the notice starts over', () => {
      start({
        [RENDERER_CRASH_HISTORY_ENV]: formatCrashHistory([
          now - 3 * MINUTE,
          now - 2 * MINUTE,
          now - MINUTE,
        ]),
      });
      const contents = webContents();
      recovery.watchMainWindow(contents);
      crash(contents);
      jest.runAllTimers();

      expect(deps.restartApp).not.toHaveBeenCalled();
      expect(notices).toEqual([
        expect.objectContaining({
          title: 'HA Desktop Widget stopped working',
          body: expect.stringContaining('crashed several times'),
        }),
      ]);
      notices[0].onClick();
      expect(deps.restartApp).toHaveBeenCalledTimes(1);
      expect(deps.restartedWith).toBe('');
    });

    it('says so when the restart fails, and tries again when the notice is clicked', async () => {
      start();
      deps.restartApp.mockRejectedValueOnce(new Error('no relaunch'));
      const contents = webContents();
      recovery.watchMainWindow(contents);
      crash(contents);
      jest.advanceTimersByTime(1000);
      await flush();

      expect(env[RENDERER_CRASH_HISTORY_ENV]).toBeUndefined();
      expect(notices).toHaveLength(1);
      expect(notices[0].body).toBe(
        'Its window crashed and could not be restarted. Click to try again.'
      );
      notices[0].onClick();
      expect(deps.restartApp).toHaveBeenCalledTimes(2);
    });

    it('is left alone while quitting, or in a smoke test', () => {
      start();
      deps.canRecover.mockReturnValue(false);
      const contents = webContents();
      recovery.watchMainWindow(contents);
      crash(contents, 'killed');
      jest.runAllTimers();

      expect(deps.restartApp).not.toHaveBeenCalled();
      expect(notices).toEqual([]);
    });
  });

  describe('in a desktop pin', () => {
    it('is closed and made again from config after a wait, without restarting the app', () => {
      start();
      const lamp = pin('light.lamp');
      crash(lamp.webContents);

      expect(deps.closePin).toHaveBeenCalledWith('light.lamp');
      expect(deps.recreatePins).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1000);
      expect(deps.recreatePins).toHaveBeenCalledTimes(1);
      expect(deps.restartApp).not.toHaveBeenCalled();
    });

    it('is not made again once it was unpinned', () => {
      start();
      const lamp = pin('light.lamp');
      crash(lamp.webContents);
      deps.isPinned.mockReturnValue(false);
      jest.runAllTimers();

      expect(deps.recreatePins).not.toHaveBeenCalled();
    });

    it('that keeps crashing is closed and announced once; a click brings it back', () => {
      start();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        crash(pin('light.lamp').webContents);
        jest.runAllTimers();
      }
      const other = pin('sensor.other');
      crash(other.webContents);
      jest.runAllTimers();
      expect(deps.recreatePins).toHaveBeenCalledTimes(4);

      crash(pin('light.lamp').webContents);
      jest.runAllTimers();
      expect(deps.recreatePins).toHaveBeenCalledTimes(4);
      expect(notices).toEqual([
        expect.objectContaining({
          title: 'A desktop pin stopped working',
          body: expect.stringContaining('The desktop pin for Name of light.lamp crashed'),
        }),
      ]);
      // A config change makes it again, and it crashes again: not announced a second time.
      crash(pin('light.lamp').webContents);
      expect(notices).toHaveLength(1);

      notices[0].onClick();
      jest.runAllTimers();
      expect(deps.recreatePins).toHaveBeenCalledTimes(5);
      crash(pin('light.lamp').webContents);
      jest.runAllTimers();
      expect(deps.recreatePins).toHaveBeenCalledTimes(6);
    });
  });
});

describe('main', () => {
  const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

  it('watches the widget window and every pin', () => {
    const createWindowStart = mainSource.indexOf('function createWindow(');
    expect(mainSource.indexOf('rendererRecovery.watchMainWindow(mainWindow.webContents);')).toBe(
      mainSource.indexOf('rendererRecovery.watchMainWindow(', createWindowStart)
    );
    const pinStart = mainSource.indexOf('function createDesktopPinWindow(');
    const pinEnd = mainSource.indexOf('\n}\n', pinStart);
    expect(mainSource.slice(pinStart, pinEnd)).toContain(
      'rendererRecovery.watchDesktopPin(normalizedEntityId, pinWindow);'
    );
  });
});
