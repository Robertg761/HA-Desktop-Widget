/** Create alert popup windows and route their actions to the main renderer. */
const { BrowserWindow } = require('electron');
const log = require('electron-log');
const { createDesktopPinRendererConfig } = require('../desktop-pin-ipc.cjs');
const { createAlertPopupManager } = require('../alert-popup-windows.cjs');
const { getAppIconPath } = require('../platform.cjs');

function createAlertPopupsController(runtime) {
  const {
    PRELOAD_SCRIPT_PATH,
    isLayerShellChildProcess,
    electronScreen,
    hardenRendererNavigation,
    getAlertPopupWindowTitle,
    usesCompositorOwnedPlacement,
    NATIVE_GLASS_SUPPORTED,
    getWindowTransparencyOptions,
    ipcRoutes,
    normalizeDesktopPinActionError,
    forwardDesktopPinActionToMainWindow,
    keepOutOfTaskbarWhenShown,
    focusMainWindow,
    appRoot,
  } = runtime;

  /**
   * A pop-up alert card's window: the page in alert-popup mode, frameless, above other windows and
   * out of the taskbar. It shows without taking the focus, so a card that appears while the user
   * types does not take their keystrokes. Where it goes is up to alertPopupManager.
   */
  function createAlertPopupWindow({ id, bounds }) {
    const transparencyOptions = getWindowTransparencyOptions(runtime.config);
    const windowOptions = {
      ...(usesCompositorOwnedPlacement ? {} : { x: bounds.x, y: bounds.y }),
      width: bounds.width,
      height: bounds.height,
      transparent: transparencyOptions.transparent,
      backgroundColor: transparencyOptions.backgroundColor,
      frame: false,
      // Stable and per card, like a pin's, so a compositor window rule can target the cards.
      title: getAlertPopupWindowTitle(id),
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      movable: false,
      icon: getAppIconPath(appRoot),
      show: false,
      webPreferences: {
        preload: PRELOAD_SCRIPT_PATH,
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        spellcheck: false,
      },
    };
    if (process.platform === 'linux') windowOptions.roundedCorners = false;

    const popupWindow = new BrowserWindow(windowOptions);
    keepOutOfTaskbarWhenShown(popupWindow);
    hardenRendererNavigation(popupWindow);
    popupWindow.setMenuBarVisibility(false);
    // Above full-screen video and games too, like the popup hotkey's raise. On macOS another app's
    // full-screen window is its own Space, which the card must be allowed onto; skipping the
    // process-type transform keeps that from bringing back the Dock icon app.dock.hide() removed.
    try {
      popupWindow.setAlwaysOnTop(true, 'screen-saver');
      popupWindow.setVisibleOnAllWorkspaces?.(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    } catch (error) {
      log.warn('Failed to raise the alert pop-up above other windows:', error.message);
    }
    popupWindow.on('page-title-updated', (event) => event.preventDefault());
    // A card whose page cannot load or has crashed would sit there empty for good.
    popupWindow.webContents.on('did-fail-load', () => alertPopupManager.close(id));
    popupWindow.webContents.on('render-process-gone', () => alertPopupManager.close(id));
    popupWindow.webContents.once('did-finish-load', () => {
      if (popupWindow.isDestroyed()) return;
      if (typeof popupWindow.showInactive === 'function') popupWindow.showInactive();
      else popupWindow.show();
    });
    popupWindow.loadFile('index.html', { query: { mode: 'alert-popup', popupId: id } });
    return popupWindow;
  }

  const alertPopupManager = createAlertPopupManager({
    createWindow: createAlertPopupWindow,
    // The screen the user is looking at, which is where the mouse is.
    getWorkArea: () => {
      try {
        return electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint())
          .workArea;
      } catch {
        return electronScreen.getPrimaryDisplay()?.workArea;
      }
    },
    forwardAction: (entityId, action, payload, options) =>
      forwardDesktopPinActionToMainWindow(entityId, action, payload, options).catch((error) => ({
        success: false,
        error: normalizeDesktopPinActionError(error?.message || error),
      })),
    focusMain: () => focusMainWindow(),
    log,
  });

  // Cards on a screen that went away, or under a taskbar that moved, are put back on the screen in use.
  function watchAlertPopupDisplays() {
    let timer = null;
    ['display-added', 'display-removed', 'display-metrics-changed'].forEach((eventName) => {
      electronScreen.on(eventName, () => {
        clearTimeout(timer);
        timer = setTimeout(() => alertPopupManager.refreshWorkArea(), 250);
      });
    });
  }

  // Pop-up alert cards. The main window opens one when an alert rule asks for it; the card asks for
  // what it shows and tells what was pressed.
  ipcRoutes.handle('show-alert-popup', (_sender, request) => {
    // Under the layer-shell helper every window of the app becomes a layer surface on the bottom
    // layer, and only the main widget is ever raised: a card would open underneath every window,
    // on top of the widget, where nobody sees it. Saying no makes the alert fall back to the
    // system notification, which the compositor does show.
    if (isLayerShellChildProcess) {
      return { success: false, error: 'Pop-up cards cannot be shown above other windows here.' };
    }
    return alertPopupManager.show(request);
  });

  ipcRoutes.handle('get-alert-popup-bootstrap', (sender) => {
    return {
      id: sender.popup.id,
      popup: sender.popup.request,
      config: {
        ...createDesktopPinRendererConfig(runtime.config),
        desktopAppearance: runtime.omarchyThemeWatcher?.get() || null,
        // What the card's window effects need to draw opacity and glass as a desktop pin does.
        desktopCapabilities: {
          layerMode: isLayerShellChildProcess,
          canDrag: false,
          nativeGlassSupported: NATIVE_GLASS_SUPPORTED,
        },
      },
    };
  });

  ipcRoutes.handle('alert-popup-action', (sender, action, target) => {
    return alertPopupManager.handleAction(
      sender.popup,
      typeof action === 'number' ? action : String(action || ''),
      typeof target === 'string' ? target : ''
    );
  });

  return { alertPopupManager, watchAlertPopupDisplays };
}

module.exports = { createAlertPopupsController };
