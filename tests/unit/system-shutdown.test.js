const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const {
  SHUTDOWN_SIGNALS,
  installSystemShutdownHandlers,
} = require('../../src/system-shutdown.cjs');

function install(platform) {
  const processRef = new EventEmitter();
  const powerMonitor = new EventEmitter();
  const onShutdownRequested = jest.fn();
  const onForceExit = jest.fn();
  const result = installSystemShutdownHandlers({
    platform,
    processRef,
    powerMonitor,
    onShutdownRequested,
    onForceExit,
    log: { info: jest.fn(), warn: jest.fn() },
  });
  return { processRef, powerMonitor, onShutdownRequested, onForceExit, result };
}

describe('system shutdown handlers', () => {
  it.each(SHUTDOWN_SIGNALS)('quits cleanly on %s', (signal) => {
    const { processRef, onShutdownRequested, onForceExit } = install('linux');
    processRef.emit(signal);
    expect(onShutdownRequested).toHaveBeenCalledWith(signal);
    expect(onForceExit).not.toHaveBeenCalled();
  });

  it('exits immediately on a repeated signal', () => {
    const { processRef, onShutdownRequested, onForceExit } = install('linux');
    processRef.emit('SIGTERM');
    processRef.emit('SIGTERM');
    expect(onShutdownRequested).toHaveBeenCalledTimes(1);
    expect(onForceExit).toHaveBeenCalledWith('SIGTERM');
  });

  it('holds the logind shutdown delay and quits on PrepareForShutdown', () => {
    const { powerMonitor, onShutdownRequested } = install('linux');
    const event = { preventDefault: jest.fn() };
    powerMonitor.emit('shutdown', event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(onShutdownRequested).toHaveBeenCalledWith('shutdown');
  });

  it('requests the quit once when SIGTERM follows the logind notice', () => {
    const { processRef, powerMonitor, onShutdownRequested, onForceExit } = install('linux');
    powerMonitor.emit('shutdown', { preventDefault: jest.fn() });
    processRef.emit('SIGTERM');
    expect(onShutdownRequested).toHaveBeenCalledTimes(1);
    expect(onForceExit).toHaveBeenCalledWith('SIGTERM');
  });

  it('handles signals but leaves the shutdown event alone on macOS', () => {
    const { processRef, powerMonitor, result } = install('darwin');
    expect(result.installed).toBe(true);
    expect(processRef.listenerCount('SIGTERM')).toBe(1);
    expect(powerMonitor.listenerCount('shutdown')).toBe(0);
  });

  it('installs nothing on Windows', () => {
    const { processRef, powerMonitor, result } = install('win32');
    expect(result.installed).toBe(false);
    expect(processRef.eventNames()).toEqual([]);
    expect(powerMonitor.eventNames()).toEqual([]);
  });

  it('is wired into main so a shutdown skips the save-failure dialog', () => {
    const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
    expect(mainSource).toMatch(
      /installSystemShutdownHandlers\(\{[\s\S]*?onShutdownRequested: quitForSystemShutdown/
    );
    const beforeQuit = mainSource.slice(mainSource.indexOf("app.on('before-quit'"));
    expect(beforeQuit.indexOf('systemShutdownRequested')).toBeLessThan(
      beforeQuit.indexOf('dialog.showErrorBox')
    );
  });
});

test('a canceled quit leaves the dock running until a later save succeeds', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
  const app = Object.assign(new EventEmitter(), { quit: jest.fn() });
  const stop = jest.fn();
  const dialog = { showErrorBox: jest.fn() };
  const noop = () => {};
  const runtime = {
    app,
    dialog,
    mainWindow: { __dock: { stop } },
    gotSingleInstanceLock: true,
    config: {},
    quitFinalized: false,
    quitFinalizationStarted: false,
    systemShutdownRequested: false,
    log: { info: noop, error: noop },
    mainT: (key) => key,
    setTimeout,
    clearTimeout,
    flushConfigForBoundedExit: jest
      .fn()
      .mockRejectedValueOnce(new Error('save timeout'))
      .mockResolvedValueOnce(),
    destroyTrayEntityIcons: noop,
    hyprlandConfigReloadWatcher: null,
    omarchyThemeWatcher: null,
    layerRefreshTimer: null,
    layerDrag: null,
    closeDevReloadWatchers: noop,
    profileSyncEngine: { pause: noop },
    clearHomeAssistantOAuthRefreshTimer: noop,
    hotkeysController: { stop: noop },
    trayHostWatch: null,
    stopOmarchyBarIntegration: noop,
    kwinWindowRaiser: null,
    portalColorSchemeWatcher: null,
    pcSensors: { configure: noop },
    pcPresenceMonitor: { dispose: noop },
  };
  require('vm').runInNewContext(
    source.slice(
      source.indexOf('function shutDownRuntimeAfterConfigFlush()'),
      source.indexOf("app.on('will-quit'")
    ),
    runtime
  );
  async function requestQuit() {
    app.emit('before-quit', { preventDefault: noop });
    await new Promise((resolve) => require('node:timers').setImmediate(resolve));
  }
  await requestQuit();
  expect(dialog.showErrorBox).toHaveBeenCalledTimes(1);
  expect(stop).not.toHaveBeenCalled();
  expect(app.quit).not.toHaveBeenCalled();
  await requestQuit();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(app.quit).toHaveBeenCalledTimes(1);
});
