const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  emitsSettledBoundsEvents,
  onWindowBoundsChanged,
} = require('../../src/window-bounds-events.cjs');
const {
  getDesktopPinBaseBounds,
  getDesktopPinDomain,
  clampDesktopPinBounds,
  getDesktopPinWindowBounds,
} = require('../../src/desktop-pin-bounds.js');
const { snapDesktopPinPosition } = require('../../src/desktop-pin-snap.cjs');
const settingsFields = require('../../packages/widget-renderer/src/settings-fields.cjs');
const { getMainWindowMinimumSize } = require('../../src/layer-shell.cjs');
const { boundsVisibleOnAnyWorkArea } = require('../../src/window-placement.cjs');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function sliceMain(startMarker, endMarker) {
  const start = mainSource.indexOf(startMarker);
  const end = mainSource.indexOf(endMarker, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end);
}

/** A BrowserWindow stand-in that, like Electron on Linux, emits 'move'/'resize' for every change. */
class FakeWindow extends EventEmitter {
  constructor(bounds = { x: 0, y: 0, width: 500, height: 600 }) {
    super();
    this.bounds = { ...bounds };
    this.webContents = new EventEmitter();
    this.webContents.send = jest.fn();
  }

  getBounds() {
    return { ...this.bounds };
  }

  setBounds(next) {
    const moved = next.x !== this.bounds.x || next.y !== this.bounds.y;
    const resized = next.width !== this.bounds.width || next.height !== this.bounds.height;
    this.bounds = { ...this.bounds, ...next };
    if (moved) this.emit('move');
    if (resized) this.emit('resize');
  }

  setPosition(x, y) {
    this.setBounds({ x, y });
  }

  setSize(width, height) {
    this.setBounds({ width, height });
  }

  isDestroyed() {
    return false;
  }

  isVisible() {
    return true;
  }

  isMaximized() {
    return !!this.maximized;
  }

  isFullScreen() {
    return !!this.fullScreen;
  }
}

function baseContext(platform) {
  const context = {
    process: { platform },
    usesCompositorOwnedPlacement: false,
    isLayerShellChildProcess: false,
    getMainWindowMinimumSize,
    onWindowBoundsChanged,
    setTimeout,
    clearTimeout,
    configStore: { save: jest.fn() },
    runBackgroundConfigMutation: jest.fn((mutation) => mutation()),
    log: { warn: jest.fn() },
  };
  return context;
}

function loadMainWindowRuntime(platform, overrides = {}) {
  const context = {
    ...baseContext(platform),
    config: { windowPosition: { x: 100, y: 100 }, windowSize: { width: 500, height: 600 } },
    windowStateSaveTimer: null,
    pendingWindowBounds: null,
    ...overrides,
  };
  vm.runInNewContext(
    `var windowStateSaveTimer = null; var pendingWindowBounds = null;\n${sliceMain(
      'function mainWindowMatchesSavedBounds',
      'function createWindow()'
    )}`,
    context
  );
  const mainWindow = new FakeWindow({ x: 100, y: 100, width: 500, height: 600 });
  context.watchMainWindowBounds(mainWindow);
  return { context, mainWindow };
}

describe('window bounds events', () => {
  it.each([
    ['linux', ['move', 'resize']],
    ['darwin', ['moved', 'resized']],
    ['win32', ['moved', 'resized']],
  ])('listens to the events Electron emits on %s', (platform, events) => {
    const target = new FakeWindow();
    expect(
      onWindowBoundsChanged(target, { platform, onMove: jest.fn(), onResize: jest.fn() })
    ).toEqual(events);
    expect(target.eventNames()).toEqual(events);
    expect(emitsSettledBoundsEvents(platform)).toBe(platform !== 'linux');
  });
});

describe('main window bounds on Linux', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('saves a user move and resize once the 400 ms debounce settles', () => {
    const { context, mainWindow } = loadMainWindowRuntime('linux');
    mainWindow.setPosition(300, 200);
    mainWindow.setPosition(320, 210);
    mainWindow.setSize(520, 640);
    jest.advanceTimersByTime(399);
    expect(context.configStore.save).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(context.configStore.save).toHaveBeenCalledTimes(1);
    expect(context.config.windowPosition).toEqual({ x: 320, y: 210 });
    expect(context.config.windowSize).toEqual({ width: 520, height: 640 });
  });

  it('an older queued save leaves a newer user resize pending until its own save runs', () => {
    const queued = [];
    const { context, mainWindow } = loadMainWindowRuntime('linux', {
      runBackgroundConfigMutation: (mutation) => queued.push(mutation),
    });
    mainWindow.setSize(501, 600);
    jest.advanceTimersByTime(400);
    mainWindow.setSize(502, 600);
    jest.advanceTimersByTime(400);

    queued[0]();
    expect(context.config.windowSize.width).toBe(501);
    expect(context.pendingWindowBounds.width).toBe(502);
    queued[1]();
    expect(context.config.windowSize.width).toBe(502);
    expect(context.pendingWindowBounds).toBeNull();
  });

  it('does not save programmatic moves back to the saved bounds', () => {
    const { context, mainWindow } = loadMainWindowRuntime('linux');
    // The compositor drops the window elsewhere on show; the popup presenter restores it.
    mainWindow.setPosition(0, 0);
    mainWindow.setPosition(100, 100);
    // "Show" restores the saved size.
    mainWindow.setSize(500, 600);
    jest.advanceTimersByTime(1000);
    expect(context.configStore.save).not.toHaveBeenCalled();
    expect(context.pendingWindowBounds).toBeNull();
  });

  it('keeps positions unsaved where the compositor owns placement', () => {
    const { context, mainWindow } = loadMainWindowRuntime('linux', {
      usesCompositorOwnedPlacement: true,
    });
    mainWindow.setBounds({ x: 40, y: 40, width: 560, height: 600 });
    jest.advanceTimersByTime(400);
    expect(context.config.windowPosition).toEqual({ x: 100, y: 100 });
    expect(context.config.windowSize).toEqual({ width: 560, height: 600 });
  });

  // A window manager that ignores the minimum size must not get a sliver saved, which the next
  // start would open with its buttons out of reach.
  it('never saves a size below the minimum', () => {
    const { context, mainWindow } = loadMainWindowRuntime('linux');
    mainWindow.setBounds({ x: 100, y: 100, width: 100, height: 1 });
    jest.advanceTimersByTime(400);
    expect(context.config.windowSize).toEqual({ width: 320, height: 360 });
  });

  // The minimum grows with "Text and control size", and a window manager that ignores the hint
  // used to get 320x360 saved at 150% text: a layout only 213x240 CSS pixels wide, accepted again
  // on the next start.
  it.each([
    [1.15, { width: 368, height: 414 }],
    [1.3, { width: 416, height: 468 }],
    [1.5, { width: 480, height: 540 }],
  ])('never saves a size below the minimum for %sx text', (scale, minimum) => {
    const { context, mainWindow } = loadMainWindowRuntime('linux', {
      config: {
        windowPosition: { x: 100, y: 100 },
        windowSize: { width: 700, height: 700 },
        ui: { scale },
      },
    });
    mainWindow.setBounds({ x: 100, y: 100, width: 320, height: 360 });
    jest.advanceTimersByTime(400);
    expect(context.config.windowSize).toEqual(minimum);

    mainWindow.setBounds({ x: 100, y: 100, width: 100, height: 1 });
    jest.advanceTimersByTime(400);
    expect(context.config.windowSize).toEqual(minimum);

    // A size above the minimum is saved as it is.
    mainWindow.setBounds({ x: 100, y: 100, width: 640, height: 720 });
    jest.advanceTimersByTime(400);
    expect(context.config.windowSize).toEqual({ width: 640, height: 720 });
  });

  it('does not save the size a maximized or full-screen window has', () => {
    const { context, mainWindow } = loadMainWindowRuntime('linux');
    mainWindow.maximized = true;
    mainWindow.setBounds({ x: 0, y: 0, width: 1920, height: 1080 });
    jest.advanceTimersByTime(1000);
    expect(context.configStore.save).not.toHaveBeenCalled();
    expect(context.config.windowSize).toEqual({ width: 500, height: 600 });

    mainWindow.maximized = false;
    mainWindow.fullScreen = true;
    mainWindow.setBounds({ x: 0, y: 0, width: 1920, height: 1080 });
    jest.advanceTimersByTime(1000);
    expect(context.configStore.save).not.toHaveBeenCalled();

    // The user's own resize afterwards is saved as usual.
    mainWindow.fullScreen = false;
    mainWindow.setBounds({ x: 100, y: 100, width: 520, height: 640 });
    jest.advanceTimersByTime(400);
    expect(context.config.windowSize).toEqual({ width: 520, height: 640 });
  });

  it('leaves layer-shell placement to the layer drag path', () => {
    const { mainWindow } = loadMainWindowRuntime('linux', { isLayerShellChildProcess: true });
    expect(mainWindow.eventNames()).toEqual([]);
  });

  it.each(['darwin', 'win32'])('still saves only on moved/resized on %s', (platform) => {
    const { context, mainWindow } = loadMainWindowRuntime(platform);
    mainWindow.setPosition(300, 200);
    jest.advanceTimersByTime(400);
    expect(context.configStore.save).not.toHaveBeenCalled();
    mainWindow.emit('moved');
    jest.advanceTimersByTime(400);
    expect(context.config.windowPosition).toEqual({ x: 300, y: 200 });
  });
});

describe('desktop pin bounds on Linux', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function loadPinRuntime({ platform = 'linux', scale = 1, editMode = true, ...overrides } = {}) {
    const workArea = { x: 0, y: 0, width: 1280, height: 720 };
    const windows = [];
    const context = {
      ...baseContext(platform),
      trayQuickActions: { arePinsHidden: () => false },
      config: {
        ui: { scale },
        desktopPins: { 'light.office': { x: 200, y: 120, width: 168, height: 148 } },
      },
      desktopPinEditMode: editMode,
      rendererRecovery: { watchDesktopPin: () => {} },
      isQuitting: false,
      electronScreen: {
        getPrimaryDisplay: () => ({ workArea }),
        getDisplayMatching: () => ({ workArea }),
        getAllDisplays: () => [{ workArea }],
      },
      boundsVisibleOnAnyWorkArea,
      desktopPinContentMinBounds: new Map(),
      desktopPinWindows: new Map(),
      latestEntityStates: new Map(),
      clampDesktopPinBoundsWithWorkArea: clampDesktopPinBounds,
      getDesktopPinBaseBounds,
      getDesktopPinDomain,
      getDesktopPinWindowBoundsInWorkArea: getDesktopPinWindowBounds,
      snapDesktopPinPosition,
      settingsFields,
      isPlainObject: (value) => !!value && typeof value === 'object' && !Array.isArray(value),
      normalizeEntityId: (id) => String(id || '').trim(),
      BrowserWindow: function (options) {
        const window = new FakeWindow({
          x: options.x,
          y: options.y,
          width: options.width,
          height: options.height,
        });
        Object.assign(window, {
          options,
          setMenuBarVisibility: jest.fn(),
          loadFile: jest.fn(),
          setShape: jest.fn(),
        });
        windows.push(window);
        return window;
      },
      getAppIconPath: () => 'icon.png',
      getWindowTransparencyOptions: () => ({ transparent: true, backgroundColor: '#00000000' }),
      hardenRendererNavigation: jest.fn(),
      keepOutOfTaskbarWhenShown: jest.fn(),
      placeLayerWindow: jest.fn(),
      applyWindowOpacity: jest.fn(),
      applyDesktopPinWindowShape: jest.fn(),
      applyDesktopPinWindowEffects: jest.fn(),
      wireWindowEffectsRefresh: jest.fn(),
      applyDesktopPinEditModeToWindow: jest.fn(),
      applyDesktopPinDesktopBehavior: jest.fn(),
      focusDesktopPinWindow: jest.fn(),
      sendDesktopPinUpdate: jest.fn(),
      pushConfigToRenderer: jest.fn(),
      getDesktopPinWindowTitle: (id) => `HA Pin: ${id}`,
      PRELOAD_SCRIPT_PATH: 'preload.js',
      __dirname: '/app',
      ...overrides,
    };
    require('../helpers/pin-window-context.js')(context, mainSource);
    vm.runInNewContext(
      [
        sliceMain(
          'function getDesktopPinCascadeOrigin',
          'async function syncDesktopPinContentMinBounds'
        ),
        sliceMain('function getDesktopPinBounds(', 'function applyDesktopPinDesktopBehavior'),
        sliceMain('function createDesktopPinWindow(', 'function syncDesktopPinWindowsWithConfig'),
        sliceMain(
          'function syncDesktopPinWindowsWithConfig',
          'function applyMainWindowSettingSideEffects'
        ),
      ].join('\n'),
      context
    );
    context.createDesktopPinWindow('light.office');
    return { context, pinWindow: windows[0], windows };
  }

  it('saves a moved pin after the 180 ms debounce, keeping its 100% size at 150%', () => {
    const { context, pinWindow } = loadPinRuntime({ scale: 1.5 });
    expect(pinWindow.getBounds()).toEqual({ x: 200, y: 120, width: 252, height: 222 });
    pinWindow.setPosition(400, 300);
    jest.advanceTimersByTime(179);
    expect(context.configStore.save).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(context.configStore.save).toHaveBeenCalledTimes(1);
    expect(context.config.desktopPins['light.office']).toEqual({
      x: 400,
      y: 300,
      width: 168,
      height: 148,
    });
  });

  it('does not save moves the app makes to a pin', () => {
    const { context, pinWindow } = loadPinRuntime();
    const saved = { ...context.config.desktopPins['light.office'] };

    // A scale change resizes the pin, and near the edge moves it to stay on screen.
    context.config.desktopPins['light.office'] = { x: 1100, y: 560, width: 168, height: 148 };
    context.config.ui.scale = 1.5;
    context.syncDesktopPinWindowsWithConfig();
    expect(pinWindow.getBounds()).toEqual({ x: 1028, y: 498, width: 252, height: 222 });
    // The window system echoes the applied bounds after the applying flag is cleared.
    pinWindow.emit('move');
    jest.advanceTimersByTime(1000);
    expect(context.configStore.save).not.toHaveBeenCalled();
    expect(context.config.desktopPins['light.office']).toEqual({
      x: 1100,
      y: 560,
      width: 168,
      height: 148,
    });
    expect(saved).toEqual({ x: 200, y: 120, width: 168, height: 148 });
  });

  it('ignores moves outside edit mode and where the compositor owns placement', () => {
    for (const overrides of [{ editMode: false }, { usesCompositorOwnedPlacement: true }]) {
      const { context, pinWindow } = loadPinRuntime(overrides);
      pinWindow.setPosition(400, 300);
      jest.advanceTimersByTime(1000);
      expect(context.configStore.save).not.toHaveBeenCalled();
    }
  });

  it('snaps a pin dropped past the screen edge back inside when its position is saved', () => {
    const { context, pinWindow } = loadPinRuntime();
    pinWindow.setPosition(1250, 300);
    jest.advanceTimersByTime(180);

    // The saved bounds are held to the work area, and so is the window, at once.
    expect(context.config.desktopPins['light.office']).toMatchObject({ x: 1112, y: 300 });
    expect(pinWindow.getBounds()).toMatchObject({ x: 1112, y: 300 });
  });

  it('opens a strip in one floating window and snaps its saved position to the screen', () => {
    const { context, windows } = loadPinRuntime();
    const strip = {
      entityIds: ['light.office', 'sensor.solar'],
      orientation: 'horizontal',
      bounds: { x: 400, y: 300, width: 296, height: 90 },
    };
    context.config.desktopStrips = { 'strip:desk': strip };
    const dock = context.createDesktopPinWindow('strip:desk');
    expect(context.createDesktopPinWindow('strip:desk')).toBe(dock);
    expect(windows).toHaveLength(2);
    expect(dock.options).toMatchObject({
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      width: 296,
      height: 90,
    });
    dock.setPosition(980, 400);
    jest.advanceTimersByTime(180);
    expect(strip.bounds).toEqual({ x: 984, y: 400, width: 296, height: 90 });
    expect(context.config.desktopPins['strip:desk']).toBeUndefined();
  });

  it('lines a dropped pin up with the pin beside it when the drop is close', () => {
    const { context, pinWindow, windows } = loadPinRuntime();
    context.config.desktopPins['sensor.solar'] = { x: 200, y: 300, width: 168, height: 148 };
    context.createDesktopPinWindow('sensor.solar');
    const solarWindow = windows[1];

    // Dropped 7 px right of the pin above it and 21 px under it: it lines up under the pin and
    // keeps the space it was dropped at.
    solarWindow.setPosition(207, 289);
    jest.advanceTimersByTime(180);

    expect(context.config.desktopPins['sensor.solar']).toMatchObject({ x: 200, y: 289 });
    expect(solarWindow.getBounds()).toMatchObject({ x: 200, y: 289 });
    expect(pinWindow.getBounds()).toMatchObject({ x: 200, y: 120 });

    // Dropped well away from it, the pin stays where it was dropped.
    solarWindow.setPosition(600, 400);
    jest.advanceTimersByTime(180);
    expect(context.config.desktopPins['sensor.solar']).toMatchObject({ x: 600, y: 400 });
  });

  it('leaves a dropped pin where it was dropped with snapping turned off', () => {
    const { context, windows } = loadPinRuntime();
    context.config.ui.desktopPinSnap = false;
    context.config.desktopPins['sensor.solar'] = { x: 200, y: 300, width: 168, height: 148 };
    context.createDesktopPinWindow('sensor.solar');
    const solarWindow = windows[1];

    solarWindow.setPosition(207, 289);
    jest.advanceTimersByTime(180);

    expect(context.config.desktopPins['sensor.solar']).toMatchObject({ x: 207, y: 289 });
    expect(solarWindow.getBounds()).toMatchObject({ x: 207, y: 289 });
  });

  it('puts a pin back where it is saved after a window manager moved it outside Reorganize', () => {
    const { context, pinWindow } = loadPinRuntime({ editMode: false });
    pinWindow.setPosition(400, 300);

    // Not at once: a window manager drag is still in progress.
    jest.advanceTimersByTime(249);
    expect(pinWindow.getBounds()).toMatchObject({ x: 400, y: 300 });
    jest.advanceTimersByTime(1);
    expect(pinWindow.getBounds()).toMatchObject({ x: 200, y: 120 });
    // The move was not the user's choice, so nothing is saved.
    expect(context.configStore.save).not.toHaveBeenCalled();
    expect(context.config.desktopPins['light.office']).toMatchObject({ x: 200, y: 120 });
  });

  it('does not snap a pin back once Reorganize starts', () => {
    const { context, pinWindow } = loadPinRuntime({ editMode: false });
    pinWindow.setPosition(400, 300);
    context.desktopPinEditMode = true;
    jest.advanceTimersByTime(1000);
    expect(pinWindow.getBounds()).toMatchObject({ x: 400, y: 300 });
  });

  it('stops chasing a pin that a window manager will not leave on its saved spot', () => {
    const { pinWindow } = loadPinRuntime({ editMode: false });
    // A window manager that never leaves a window where it was asked to put it, and reports the
    // move a moment later, after the app has stopped applying its own bounds.
    let drift = 0;
    pinWindow.setBounds = jest.fn((next) => {
      pinWindow.bounds = { ...pinWindow.bounds, ...next, x: next.x + 40 + (drift += 7) };
      setTimeout(() => pinWindow.emit('move'), 10);
    });
    pinWindow.setPosition(400, 300);

    jest.advanceTimersByTime(250 * 10);

    // The first move plus three corrections, not a loop that never ends.
    expect(pinWindow.setBounds.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it.each(['darwin', 'win32'])('still saves pin moves only on moved on %s', (platform) => {
    const { context, pinWindow } = loadPinRuntime({ platform });
    pinWindow.setPosition(400, 300);
    jest.advanceTimersByTime(1000);
    expect(context.configStore.save).not.toHaveBeenCalled();
    pinWindow.emit('moved');
    jest.advanceTimersByTime(180);
    expect(context.config.desktopPins['light.office']).toMatchObject({ x: 400, y: 300 });
  });
});
