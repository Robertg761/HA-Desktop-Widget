/**
 * @jest-environment node
 */

// Standing aside for a browser sign-in: "Always on top" is put down while the browser has the
// page to answer, and comes back afterwards, without the setting itself changing.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createPopupWindowPresenter } = require('../../src/popup-window-presenter.cjs');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function sliceMain(startMarker, endMarker) {
  const start = mainSource.indexOf(startMarker);
  const end = mainSource.indexOf(endMarker, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end);
}

function createWindow() {
  const state = { onTop: null, visible: true };
  return {
    state,
    isDestroyed: () => false,
    isMinimized: () => false,
    isVisible: () => state.visible,
    isFocused: () => true,
    isAlwaysOnTop: () => !!state.onTop,
    show: jest.fn(),
    focus: jest.fn(),
    moveTop: jest.fn(),
    setAlwaysOnTop: jest.fn((flag) => {
      state.onTop = flag;
    }),
    setVisibleOnAllWorkspaces: jest.fn(),
    getBounds: () => ({ x: 300, y: 200, width: 480, height: 640 }),
    setBounds: jest.fn(),
  };
}

function loadMain({
  alwaysOnTop = true,
  platform = 'win32',
  pair = async () => ({ success: true }),
} = {}) {
  const handlers = {};
  const order = [];
  const mainWindow = createWindow();
  const context = vm.createContext({
    process: { platform },
    config: { alwaysOnTop, windowPosition: { x: 300, y: 200 }, windowSize: {} },
    mainWindow,
    isLayerShellChildProcess: false,
    usesCompositorOwnedPlacement: false,
    usesLinuxPopupHotkeyBackend: false,
    layerShellRaiser: null,
    kwinWindowRaiser: null,
    electronScreen: {
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
    },
    resolveWindowDisplayPosition: () => null,
    windowAutoHide: {
      prepareToShow: jest.fn(),
      suspend: () => () => order.push('auto-hide resumed'),
    },
    createPopupWindowPresenter: (options) => createPopupWindowPresenter({ ...options, platform }),
    ipcRoutes: {
      handle: (name, handler) => {
        handlers[name] = handler;
      },
    },
    getHomeAssistantOAuthClient: () => ({
      pair: (...args) => {
        order.push(`pairing, on top: ${mainWindow.state.onTop}`);
        return pair(...args);
      },
    }),
    runSerializedConfigMutation: (task) => task(),
    configStore: { apply: async () => ({ success: true }) },
    refreshTrayMenu: jest.fn(),
    mainT: (key) => key,
    describeLinuxKeyringPairingError: (code) => code,
    showMainWindowFromTray: jest.fn(() => order.push(`raised, on top: ${mainWindow.state.onTop}`)),
    log: { warn: jest.fn(), debug: jest.fn(), info: jest.fn() },
  });
  vm.runInContext(
    sliceMain(
      'const popupWindowPresenter = createPopupWindowPresenter({',
      '// The main window opens hidden'
    ) +
      sliceMain('let alwaysOnTopSuspensions = 0;', 'function focusDesktopPinWindow(') +
      sliceMain("ipcRoutes.handle('start-home-assistant-oauth'", '// Opens the waiting sign-in') +
      sliceMain("ipcRoutes.handle('get-window-state'", "ipcRoutes.handle('choose-profile-sync") +
      sliceMain("ipcRoutes.handle('preview-window-effects'", 'async function updateLayerDrag(') +
      '\nthis.popupWindowPresenter = popupWindowPresenter;',
    context
  );
  return { context, handlers, mainWindow, order };
}

describe('Always on top and macOS full-screen Spaces', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const expectRestingWindow = (window, onTop) => {
    expect(window.state.onTop).toBe(onTop);
    expect(window.setVisibleOnAllWorkspaces).toHaveBeenLastCalledWith(onTop, {
      visibleOnFullScreen: false,
      skipTransformProcessType: true,
    });
  };

  it('drops a raised popup immediately on preview and restores the preference on Cancel', () => {
    const { context, handlers, mainWindow } = loadMain({ platform: 'darwin' });
    context.popupWindowPresenter.showAboveFullScreen(mainWindow);
    handlers['preview-window-effects']({}, { alwaysOnTop: false });
    expectRestingWindow(mainWindow, false);
    expect(context.config.alwaysOnTop).toBe(true);
    jest.runAllTimers();
    expectRestingWindow(mainWindow, false);

    // Bringing the widget forward again should still respect the open form.
    context.popupWindowPresenter.showAboveFullScreen(mainWindow, { keepElevated: false });
    jest.runAllTimers();
    expectRestingWindow(mainWindow, false);
    handlers['preview-window-effects']({}, { alwaysOnTop: null });
    expectRestingWindow(mainWindow, true);
  });

  it('turning the setting off cancels a pending raise and reports the real window level', async () => {
    const { context, handlers, mainWindow } = loadMain({ platform: 'darwin' });
    context.popupWindowPresenter.showAboveFullScreen(mainWindow);
    const result = await handlers['set-always-on-top']({}, false);
    expect(result).toEqual({ success: true, applied: true });
    expect(context.popupWindowPresenter.isElevated()).toBe(false);
    expectRestingWindow(mainWindow, false);
    jest.runAllTimers();
    expectRestingWindow(mainWindow, false);
    expect(handlers['get-window-state']()).toEqual({ alwaysOnTop: false });
  });

  it('releases the popup when another app takes focus with Always on top off', () => {
    const { context, mainWindow } = loadMain({ platform: 'darwin', alwaysOnTop: false });
    context.popupWindowPresenter.showAboveFullScreen(mainWindow);
    jest.runAllTimers();
    expect(mainWindow.state.onTop).toBe(true);
    expect(context.popupWindowPresenter.handleWindowBlur(mainWindow)).toBe(true);
    expectRestingWindow(mainWindow, false);
  });

  it('the preview cannot override a temporary suspension for browser sign-in', () => {
    const { context, handlers, mainWindow } = loadMain({ platform: 'darwin', alwaysOnTop: false });
    const resume = context.suspendAlwaysOnTop();
    handlers['preview-window-effects']({}, { alwaysOnTop: true });
    expectRestingWindow(mainWindow, false);
    resume();
    expectRestingWindow(mainWindow, true);
    handlers['preview-window-effects']({}, { alwaysOnTop: null });
    expectRestingWindow(mainWindow, false);
  });
});

describe('"Always on top" while a browser sign-in is pending', () => {
  it('lets the browser cover the widget, then goes back on top before the widget is raised', async () => {
    const { handlers, mainWindow, order } = loadMain();

    await handlers['start-home-assistant-oauth']({}, 'http://ha.local:8123');

    expect(order).toEqual(['pairing, on top: false', 'raised, on top: true', 'auto-hide resumed']);
    expect(mainWindow.state.onTop).toBe(true);
  });

  it('goes back on top when the sign-in fails', async () => {
    const { handlers, mainWindow } = loadMain({
      pair: async () => {
        throw Object.assign(new Error('declined'), { code: 'OAUTH_AUTHORIZATION_DECLINED' });
      },
    });

    await expect(
      handlers['start-home-assistant-oauth']({}, 'http://ha.local:8123')
    ).resolves.toMatchObject({ success: false, code: 'OAUTH_AUTHORIZATION_DECLINED' });

    expect(mainWindow.state.onTop).toBe(true);
  });

  it('leaves the setting itself alone, and keeps reporting it', async () => {
    let duringPairing;
    const { context, handlers } = loadMain({
      pair: async () => {
        duringPairing = {
          setting: context.config.alwaysOnTop,
          reported: handlers['get-window-state'](),
        };
        return { success: true };
      },
    });

    await handlers['start-home-assistant-oauth']({}, 'http://ha.local:8123');

    expect(duringPairing).toEqual({ setting: true, reported: { alwaysOnTop: true } });
  });

  it('does not put a widget on top that was never set to be', async () => {
    const { handlers, mainWindow } = loadMain({ alwaysOnTop: false });

    await handlers['start-home-assistant-oauth']({}, 'http://ha.local:8123');

    expect(mainWindow.setAlwaysOnTop).not.toHaveBeenCalledWith(true);
  });

  it('stays down after a popup raise that ends while the sign-in is still pending', () => {
    const { context, mainWindow } = loadMain();
    const resume = context.suspendAlwaysOnTop();

    // The popup hotkey lifts the widget above everything, then lets go.
    context.popupWindowPresenter.showAboveFullScreen(mainWindow);
    expect(mainWindow.state.onTop).toBe(true);
    context.popupWindowPresenter.releaseElevation(mainWindow);
    expect(mainWindow.state.onTop).toBe(false);

    resume();
    expect(mainWindow.state.onTop).toBe(true);
  });

  it('does not tell Settings a restart is needed when "Always on top" is turned on mid sign-in', async () => {
    let answer;
    const { context, handlers, mainWindow } = loadMain({
      alwaysOnTop: false,
      pair: async () => {
        answer = await handlers['set-always-on-top']({}, true);
        return { success: true };
      },
    });

    await handlers['start-home-assistant-oauth']({}, 'http://ha.local:8123');

    // Applied as far as it can be: the window stays down for the browser, then goes on top.
    expect(answer).toMatchObject({ success: true, applied: true });
    expect(context.config.alwaysOnTop).toBe(true);
    expect(mainWindow.state.onTop).toBe(true);
  });

  it('still ends the wait and raises the widget when the window refuses a level change', async () => {
    const { context, handlers, mainWindow, order } = loadMain();
    mainWindow.setAlwaysOnTop.mockImplementation(() => {
      throw new Error('window is gone');
    });

    await expect(
      handlers['start-home-assistant-oauth']({}, 'http://ha.local:8123')
    ).resolves.toMatchObject({ success: true });

    expect(order.slice(-2)).toEqual(['raised, on top: null', 'auto-hide resumed']);
    expect(handlers['get-window-state']()).toEqual({ alwaysOnTop: false });
    expect(context.log.warn).toHaveBeenCalled();
  });

  it('waits for every sign-in that asked before going back on top, and counts each only once', () => {
    const { context, mainWindow } = loadMain();
    const first = context.suspendAlwaysOnTop();
    const second = context.suspendAlwaysOnTop();

    first();
    first();
    expect(mainWindow.state.onTop).toBe(false);

    second();
    expect(mainWindow.state.onTop).toBe(true);
  });
});
