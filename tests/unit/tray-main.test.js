const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { normalizeTrayEntitiesConfig } = require('../../src/tray-entities.cjs');
const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function loadTrayRuntime(platform) {
  const createImage = () => ({ addRepresentation: jest.fn(), isEmpty: () => false });
  const context = {
    process: { platform },
    config: { trayEntities: { 'sensor.office': { label: 'Office' } } },
    trayEntityIcons: new Map(),
    latestHaConnectionState: 'connected',
    sendDesktopPinUpdate: jest.fn(),
    trayEntityTicker: { clear: jest.fn(), reconcile: jest.fn() },
    normalizeTrayEntitiesConfig,
    isQuitting: false,
    LIVE_TRAY_VALUES_ENABLED: true,
    app: { isReady: () => true },
    mainWindow: {
      isDestroyed: () => false,
      isVisible: () => true,
      webContents: { send: jest.fn(), setBackgroundThrottling: jest.fn() },
    },
    windowAutoHide: {
      consumeTrayDismissal: jest.fn(() => false),
      suspend: jest.fn(() => jest.fn()),
    },
    hideMainWindowToTray: jest.fn(),
    showMainWindowFromTray: jest.fn(),
    toggleRaisedLayerWidget: jest.fn(),
    isLayerShellChildProcess: false,
    omarchyBarPublisher: null,
    mainT: (key) => key,
    resolveTrayIcon: () => 'app-icon',
    nativeImage: { createEmpty: createImage },
    Menu: { buildFromTemplate: (items) => Object.assign(items, { on: jest.fn() }) },
    log: { debug: jest.fn(), warn: jest.fn() },
    Tray: function (image) {
      this.initialImage = image;
      this.setTitle = jest.fn();
      this.setToolTip = jest.fn();
      this.setImage = jest.fn();
      this.setContextMenu = jest.fn();
      this.on = jest.fn();
      this.destroy = jest.fn();
    },
  };
  require('../helpers/pin-window-context.js')(context, mainSource);
  const menuStart = mainSource.indexOf('function protectAutoHideDuringMenu');
  const menuEnd = mainSource.indexOf('function buildTrayContextMenu', menuStart);
  vm.runInNewContext(mainSource.slice(menuStart, menuEnd), context);
  const start = mainSource.indexOf('function getTrayEntityDisplayName');
  const end = mainSource.indexOf('async function setTrayEntityInternal', start);
  vm.runInNewContext(mainSource.slice(start, end), context);
  return context;
}

describe('native tray integration', () => {
  it.each(['win32', 'linux', 'darwin'])(
    'creates and removes %s icons without changing dashboard background throttling',
    (platform) => {
      const runtime = loadTrayRuntime(platform);
      runtime.syncTrayEntitiesWithConfig();
      const icon = runtime.trayEntityIcons.get('sensor.office');
      expect(icon).toBeDefined();
      expect(runtime.mainWindow.webContents.setBackgroundThrottling).not.toHaveBeenCalled();
      expect(icon.setContextMenu.mock.lastCall[0][0].label).toBe('Office');
      runtime.config.trayEntities = {};
      runtime.syncTrayEntitiesWithConfig();
      expect(icon.destroy).toHaveBeenCalledTimes(1);
      expect(runtime.trayEntityTicker.reconcile).toHaveBeenLastCalledWith([]);
      expect(runtime.trayEntityIcons.size).toBe(0);
    }
  );

  it('honors an explicit Show/Hide menu action immediately after auto-hide', () => {
    const runtime = loadTrayRuntime('linux');
    runtime.mainWindow.isVisible = () => false;
    runtime.windowAutoHide.consumeTrayDismissal.mockReturnValue(true);
    const menu = runtime.buildTrayEntityContextMenu('sensor.office');
    menu.find((item) => item.label === 'Show/Hide').click();
    expect(runtime.showMainWindowFromTray).toHaveBeenCalledTimes(1);
  });

  it('still consumes the direct tray click that caused a recent auto-hide', () => {
    const runtime = loadTrayRuntime('linux');
    runtime.mainWindow.isVisible = () => false;
    runtime.windowAutoHide.consumeTrayDismissal.mockReturnValue(true);
    const icon = runtime.createTrayEntityIcon('sensor.office');
    const bounds = { x: 0, y: 0, width: 24, height: 24 };
    icon.on.mock.calls.find(([event]) => event === 'click')[1]({}, bounds);
    expect(runtime.windowAutoHide.consumeTrayDismissal).toHaveBeenCalledWith(bounds);
    expect(runtime.showMainWindowFromTray).not.toHaveBeenCalled();
  });

  it('raises a covered desktop-layer widget on tray click instead of hiding it', () => {
    const runtime = loadTrayRuntime('linux');
    runtime.isLayerShellChildProcess = true;
    const icon = runtime.createTrayEntityIcon('sensor.office');
    icon.on.mock.calls.find(([event]) => event === 'click')[1]({}, undefined);
    expect(runtime.toggleRaisedLayerWidget).toHaveBeenCalledTimes(1);
    expect(runtime.hideMainWindowToTray).not.toHaveBeenCalled();
    // The explicit menu item still hides a visible widget.
    const menu = runtime.buildTrayEntityContextMenu('sensor.office');
    menu.find((item) => item.label === 'Show/Hide').click();
    expect(runtime.hideMainWindowToTray).toHaveBeenCalledTimes(1);
  });

  it('keeps visibility-based tray clicks outside desktop-layer mode', () => {
    const runtime = loadTrayRuntime('linux');
    const icon = runtime.createTrayEntityIcon('sensor.office');
    icon.on.mock.calls.find(([event]) => event === 'click')[1]({}, undefined);
    expect(runtime.toggleRaisedLayerWidget).not.toHaveBeenCalled();
    expect(runtime.hideMainWindowToTray).toHaveBeenCalledTimes(1);
  });

  describe('double-clicking a tray icon', () => {
    // Windows reports it as click, double-click, click.
    function click(runtime, icon, now) {
      runtime.Date = { now: () => now };
      icon.on.mock.calls.find(([event]) => event === 'click')[1]({}, undefined);
    }

    it('toggles the widget once on Windows, not twice', () => {
      const runtime = loadTrayRuntime('win32');
      const icon = runtime.createTrayEntityIcon('sensor.office');

      click(runtime, icon, 10_000);
      click(runtime, icon, 10_120);
      expect(runtime.hideMainWindowToTray).toHaveBeenCalledTimes(1);
    });

    it('toggles again for a click that comes after the double-click time', () => {
      const runtime = loadTrayRuntime('win32');
      const icon = runtime.createTrayEntityIcon('sensor.office');

      click(runtime, icon, 10_000);
      click(runtime, icon, 10_600);
      expect(runtime.hideMainWindowToTray).toHaveBeenCalledTimes(2);
    });

    it('is not delayed on Linux, where one click is one event', () => {
      const runtime = loadTrayRuntime('linux');
      const icon = runtime.createTrayEntityIcon('sensor.office');

      click(runtime, icon, 10_000);
      click(runtime, icon, 10_050);
      expect(runtime.hideMainWindowToTray).toHaveBeenCalledTimes(2);
    });

    it('does not hold back the Show/Hide menu item', () => {
      const runtime = loadTrayRuntime('win32');
      const icon = runtime.createTrayEntityIcon('sensor.office');
      click(runtime, icon, 10_000);

      const menu = runtime.buildTrayEntityContextMenu('sensor.office');
      menu.find((item) => item.label === 'Show/Hide').click();
      expect(runtime.hideMainWindowToTray).toHaveBeenCalledTimes(2);
    });
  });

  it('keeps saved beta preferences dormant in stable builds', () => {
    const runtime = loadTrayRuntime('linux');
    runtime.LIVE_TRAY_VALUES_ENABLED = false;
    runtime.syncTrayEntitiesWithConfig();
    expect(runtime.trayEntityIcons.size).toBe(0);
    expect(runtime.config.trayEntities).toEqual({ 'sensor.office': { label: 'Office' } });
  });

  it('uses native monospaced digits on macOS and leaves clicking to its menu', () => {
    const runtime = loadTrayRuntime('darwin');
    const icon = runtime.createTrayEntityIcon('sensor.office');
    runtime.applyTrayEntityIconPayload(icon, {
      label: 'Office: 21.4 °C',
      tooltip: 'Office',
      representations: [],
    });
    expect(icon.setTitle).toHaveBeenLastCalledWith('Office: 21.4 °C', {
      fontType: 'monospacedDigit',
    });
    expect(icon.on).not.toHaveBeenCalledWith('click', expect.anything());
  });

  it.each(['win32', 'linux'])('publishes all bitmap resolutions on %s', (platform) => {
    const runtime = loadTrayRuntime(platform);
    const icon = runtime.createTrayEntityIcon('sensor.office');
    runtime.applyTrayEntityIconPayload(icon, {
      tooltip: 'Office',
      representations: [1, 1.5, 2, 3].map((scaleFactor) => ({ scaleFactor, dataURL: 'png' })),
    });
    expect(icon.setImage.mock.lastCall[0].addRepresentation).toHaveBeenCalledTimes(4);
    const click = icon.on.mock.calls.find(([event]) => event === 'click')[1];
    click();
    expect(runtime.hideMainWindowToTray).toHaveBeenCalledTimes(1);
  });

  it.each(['win32', 'linux', 'darwin'])(
    'clears cached readings on %s when the renderer cannot respond',
    (platform) => {
      const runtime = loadTrayRuntime(platform);
      runtime.syncTrayEntitiesWithConfig();
      const icon = runtime.trayEntityIcons.get('sensor.office');
      runtime.invalidateTrayEntityIcons();
      expect(icon.setToolTip).toHaveBeenLastCalledWith('Office: Offline');
      if (platform === 'darwin') expect(icon.setTitle).toHaveBeenLastCalledWith('Office: Offline');
      else expect(icon.setImage).toHaveBeenLastCalledWith('app-icon');
    }
  );
});

it('publishes demo readiness using the supported connection state without enabling live tray data', () => {
  const rendererSource = fs.readFileSync(path.resolve(__dirname, '../../renderer.js'), 'utf8');
  const start = rendererSource.indexOf('function updateMainConnectionState(');
  const end = rendererSource.indexOf('let firstRunWizard', start);
  const publishHaConnectionState = jest.fn().mockResolvedValue({ success: true });
  const runtime = {
    IS_DESKTOP_PIN_MODE: false,
    IS_SPECIAL_PIN_MODE: false,
    haSession: { keptFavoriteIds: () => [] },
    setDeviceConnection: jest.fn(),
    deviceServicesReceived: jest.fn(),
    window: { electronAPI: { publishHaConnectionState } },
    setTrayEntityConnectionState: jest.fn(),
    log: { warn: jest.fn() },
  };
  vm.runInNewContext(rendererSource.slice(start, end), runtime);
  runtime.updateMainConnectionState('demo');
  expect(publishHaConnectionState).toHaveBeenCalledWith('connected');
  expect(runtime.mainConnectionState).toBe('demo');
  expect(runtime.setDeviceConnection).toHaveBeenCalledWith(true, []);
  expect(runtime.deviceServicesReceived).toHaveBeenCalledTimes(1);
  expect(runtime.setTrayEntityConnectionState).toHaveBeenCalledWith(false);
});

describe('owner connection lifecycle', () => {
  it.each([
    ['did-start-loading', 'connecting'],
    ['render-process-gone', 'disconnected'],
    ['unresponsive', 'disconnected'],
  ])('marks cached pins and tray stale on %s', (eventName, expectedState) => {
    const runtime = loadTrayRuntime('linux');
    runtime.omarchyBarPublisher = { update: jest.fn() };
    runtime.externalDelivery = { reset: jest.fn() };
    runtime.setHotkeyRecording = jest.fn();
    runtime.setAlwaysOnTopPreview = jest.fn();
    runtime.config.desktopPins = { 'light.office': {} };
    runtime.syncTrayEntitiesWithConfig();
    const handlers = new Map();
    runtime.mainWindow.webContents.on = (event, callback) => handlers.set(event, callback);
    runtime.mainWindow.on = (event, callback) => handlers.set(event, callback);
    // Restarting after a crash is tests/unit/renderer-crash-recovery.test.js's.
    runtime.rendererRecovery = { watchMainWindow: jest.fn() };
    const start = mainSource.indexOf("  mainWindow.webContents.on('did-start-loading'");
    const end = mainSource.indexOf('  // Load the index.html file', start);
    vm.runInNewContext(mainSource.slice(start, end), runtime);
    handlers.get(eventName)();
    if (eventName !== 'unresponsive') {
      expect(runtime.externalDelivery.reset).toHaveBeenCalledTimes(1);
      expect(runtime.setAlwaysOnTopPreview).toHaveBeenCalledWith(null);
    }
    expect(runtime.latestHaConnectionState).toBe(expectedState);
    expect(runtime.sendDesktopPinUpdate).toHaveBeenCalledWith('light.office', {
      type: 'connection',
    });
    expect(runtime.trayEntityIcons.get('sensor.office').setToolTip).toHaveBeenLastCalledWith(
      'Office: Offline'
    );
    // The Omarchy bar hears about it at once, not at its next heartbeat.
    expect(runtime.omarchyBarPublisher.update).toHaveBeenCalled();
  });

  it('reconnects on wake even when no tray values are configured', () => {
    const runtime = loadTrayRuntime('linux');
    runtime.config.desktopPins = { 'light.office': {} };
    const handlers = new Map();
    runtime.powerMonitor = { on: (event, callback) => handlers.set(event, callback) };
    runtime.profileSyncEngine = { requestSync: jest.fn() };
    const start = mainSource.indexOf('function setupProfileSyncWakeTriggers()');
    const end = mainSource.indexOf(
      '/**\n * Apply or remove platform-appropriate frosted glass',
      start
    );
    vm.runInNewContext(mainSource.slice(start, end), runtime);
    runtime.setupProfileSyncWakeTriggers();
    handlers.get('suspend')();
    expect(runtime.latestHaConnectionState).toBe('disconnected');
    handlers.get('resume')();
    expect(runtime.latestHaConnectionState).toBe('connecting');
    expect(runtime.mainWindow.webContents.send).toHaveBeenCalledWith(
      'tray-entities-refresh-needed',
      { reconnect: true }
    );
  });
});

describe('tray connection lifecycle wiring', () => {
  it.each([false, true])(
    'only reconnects an already-open socket when offline was reported: %s',
    (wasOffline) => {
      const rendererSource = fs.readFileSync(path.resolve(__dirname, '../../renderer.js'), 'utf8');
      const start = rendererSource.indexOf("window.addEventListener('online'");
      const end = rendererSource.indexOf("window.addEventListener('offline'", start);
      let onOnline;
      const context = {
        window: {
          addEventListener: (_event, callback) => {
            onOnline = callback;
          },
        },
        resetConnectionToastTracking: jest.fn(),
        browserReportedOffline: wasOffline,
        websocket: { ws: { readyState: 1 }, resetEndpointPreference: jest.fn() },
        WebSocket: { OPEN: 1 },
        setDisconnectedStatus: jest.fn(),
        connectWebSocket: jest.fn(),
        t: (key) => key,
      };
      vm.runInNewContext(rendererSource.slice(start, end), context);
      onOnline();
      expect(context.connectWebSocket).toHaveBeenCalledTimes(wasOffline ? 1 : 0);
      // connectWebSocket() says it is connecting; a "network restored" status set first would be
      // replaced in the same tick, before it could be painted.
      expect(context.setDisconnectedStatus).not.toHaveBeenCalled();
    }
  );
});
