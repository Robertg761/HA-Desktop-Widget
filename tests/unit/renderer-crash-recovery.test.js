/** @jest-environment node */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  RENDERER_CRASH_HISTORY_ENV,
  createCrashBudget,
  describeRendererGone,
  formatCrashHistory,
  readCrashHistory,
} = require('../../src/renderer-crash-recovery.cjs');

const MINUTE = 60 * 1000;

describe('the crash budget', () => {
  it('allows three recoveries in five minutes, then gives up', () => {
    let now = 1_000_000;
    const budget = createCrashBudget({ now: () => now });
    expect([budget.record(), budget.record(), budget.record()]).toEqual([true, true, true]);
    now += MINUTE;
    expect(budget.record()).toBe(false);
  });

  it('forgets crashes older than five minutes', () => {
    let now = 1_000_000;
    const budget = createCrashBudget({ now: () => now });
    budget.record();
    budget.record();
    budget.record();
    now += 5 * MINUTE;
    expect(budget.record()).toBe(true);
    expect(budget.history()).toEqual([now]);
  });

  it('counts the crashes from before a restart', () => {
    const now = 1_000_000;
    const history = readCrashHistory({
      [RENDERER_CRASH_HISTORY_ENV]: formatCrashHistory([now - 2 * MINUTE, now - MINUTE]),
    });
    const budget = createCrashBudget({ history, now: () => now });
    expect(budget.record()).toBe(true);
    expect(budget.record()).toBe(false);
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

describe('recovering a crashed renderer in main', () => {
  const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
  const start = mainSource.indexOf("// The main window's renderer holds the Home Assistant");
  const end = mainSource.indexOf('async function restartApplication() {', start);

  function loadRecovery({ env = {}, smoke = false, now = 1_000_000 } = {}) {
    const notifications = [];
    class FakeNotification {
      constructor(options) {
        this.options = options;
        this.handlers = {};
        notifications.push(this);
      }
      static isSupported() {
        return true;
      }
      on(event, handler) {
        this.handlers[event] = handler;
      }
      show() {
        this.shown = true;
      }
    }
    const context = {
      process: { env: { ...env } },
      Date: { now: () => context.now },
      now,
      log: { error: jest.fn(), warn: jest.fn() },
      mainT: (text) => text,
      IS_SMOKE_TEST_MODE: smoke,
      isQuitting: false,
      quitFinalized: false,
      ElectronNotification: FakeNotification,
      restartApplication: jest.fn(async () => {
        context.restartedWith = context.process.env[RENDERER_CRASH_HISTORY_ENV];
      }),
      closeDesktopPinWindow: jest.fn(),
      RENDERER_CRASH_HISTORY_ENV,
      createCrashBudget: (options = {}) =>
        createCrashBudget({ now: () => context.now, ...options }),
      describeRendererGone,
      formatCrashHistory,
      readCrashHistory,
    };
    vm.createContext(context);
    vm.runInContext(mainSource.slice(start, end), context);
    return { context, notifications };
  }

  it('restarts the app when the widget window crashes, and logs why', async () => {
    const { context } = loadRecovery();
    context.recoverFromMainRendererGone({ reason: 'oom', exitCode: -9 });
    await Promise.resolve();

    expect(context.restartApplication).toHaveBeenCalledTimes(1);
    expect(context.restartedWith).toBe('1000000');
    expect(context.log.error).toHaveBeenCalledWith(
      expect.stringContaining('reason: oom, exit code: -9')
    );
  });

  it('gives up after three crashes in five minutes, across restarts, and says so', () => {
    const history = formatCrashHistory([1_000_000 - 3 * MINUTE, 1_000_000 - 2 * MINUTE]);
    const { context, notifications } = loadRecovery({
      env: { [RENDERER_CRASH_HISTORY_ENV]: history },
    });
    // Read once at start, so it does not reach anything else this process starts.
    expect(context.process.env[RENDERER_CRASH_HISTORY_ENV]).toBeUndefined();

    context.recoverFromMainRendererGone({ reason: 'crashed', exitCode: 11 });
    expect(context.restartApplication).toHaveBeenCalledTimes(1);
    context.recoverFromMainRendererGone({ reason: 'crashed', exitCode: 11 });
    expect(context.restartApplication).toHaveBeenCalledTimes(1);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].shown).toBe(true);

    // Clicking it is asking for a restart, which starts with a clean slate.
    notifications[0].handlers.click();
    expect(context.restartApplication).toHaveBeenCalledTimes(2);
    context.recoverFromMainRendererGone({ reason: 'crashed', exitCode: 11 });
    expect(context.restartApplication).toHaveBeenCalledTimes(3);
  });

  it('leaves a renderer that went while quitting, or in a smoke test, alone', () => {
    const quitting = loadRecovery();
    quitting.context.isQuitting = true;
    quitting.context.recoverFromMainRendererGone({ reason: 'killed' });
    const smoke = loadRecovery({ smoke: true });
    smoke.context.recoverFromMainRendererGone({ reason: 'crashed' });

    expect(quitting.context.restartApplication).not.toHaveBeenCalled();
    expect(smoke.context.restartApplication).not.toHaveBeenCalled();
  });

  it('reloads a crashed desktop pin, and closes one that keeps crashing', () => {
    const { context } = loadRecovery();
    const pinWindow = { isDestroyed: () => false, webContents: { reload: jest.fn() } };
    const otherPin = { isDestroyed: () => false, webContents: { reload: jest.fn() } };
    for (let crash = 0; crash < 3; crash += 1) {
      context.recoverFromDesktopPinRendererGone('light.lamp', pinWindow, { reason: 'crashed' });
    }
    context.recoverFromDesktopPinRendererGone('sensor.other', otherPin, { reason: 'crashed' });
    expect(pinWindow.webContents.reload).toHaveBeenCalledTimes(3);
    expect(otherPin.webContents.reload).toHaveBeenCalledTimes(1);

    context.recoverFromDesktopPinRendererGone('light.lamp', pinWindow, { reason: 'crashed' });
    expect(pinWindow.webContents.reload).toHaveBeenCalledTimes(3);
    expect(context.closeDesktopPinWindow).toHaveBeenCalledWith('light.lamp');
    expect(context.restartApplication).not.toHaveBeenCalled();
  });

  it('is wired to the widget window and to every pin', () => {
    expect(mainSource).toMatch(
      /mainWindow\.webContents\.on\('render-process-gone', \(_event, details\) => \{\n\s+invalidateHaConnectionState\('disconnected'\);\n\s+recoverFromMainRendererGone\(details\);/
    );
    const pinStart = mainSource.indexOf('function createDesktopPinWindow(');
    const pinEnd = mainSource.indexOf('\n}\n', pinStart);
    expect(mainSource.slice(pinStart, pinEnd)).toContain(
      'recoverFromDesktopPinRendererGone(normalizedEntityId, pinWindow, details)'
    );
  });
});
