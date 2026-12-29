/**
 * @jest-environment node
 */

// What main.js does with the tray quick actions: hidden pins have no windows, paused hotkeys hold
// no key, and the moments that bring either back.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createTrayQuickActions } = require('../../src/tray-quick-actions.cjs');
const { liveEntityHotkeys, resolveEntityHotkeyAction } = require('../../src/entity-hotkeys.cjs');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function sliceMain(startMarker, endMarker) {
  const start = mainSource.indexOf(startMarker);
  const end = mainSource.indexOf(endMarker, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end);
}

describe('hidden desktop pins', () => {
  function loadPins() {
    const pinBounds = { x: 10, y: 20, width: 168, height: 148 };
    const context = {
      config: {
        desktopPins: { 'light.office': { ...pinBounds }, 'sensor.desk': { ...pinBounds, x: 300 } },
      },
      desktopPinWindows: new Map(),
      latestEntityStates: new Map([['light.office', { state: 'on' }]]),
      hasPublishedHaSnapshot: true,
      desktopPinSnapshotRequestedAt: 0,
      desktopPinEditMode: false,
      desktopPinResizeSessions: new Map(),
      getDesktopPinBounds: (_entityId, bounds) => bounds,
      applyDesktopPinBoundsToWindowIfMoved: jest.fn(),
      applyDesktopPinEditModeToWindow: jest.fn(),
      sendDesktopPinUpdate: jest.fn(),
      endDesktopPinEditModeFromMainProcess: jest.fn(),
      mainWindow: null,
    };
    context.createDesktopPinWindow = jest.fn((entityId) => {
      context.desktopPinWindows.set(entityId, { isDestroyed: () => false });
    });
    context.closeDesktopPinWindow = jest.fn((entityId) =>
      context.desktopPinWindows.delete(entityId)
    );
    context.trayQuickActions = createTrayQuickActions({
      applyPinsHidden: (hidden) => {
        if (hidden) context.endDesktopPinEditModeFromMainProcess();
        context.syncDesktopPinWindowsWithConfig();
      },
    });
    require('../helpers/pin-window-context.js')(context, mainSource);
    vm.runInNewContext(
      sliceMain(
        'function syncDesktopPinWindowsWithConfig',
        'function applyMainWindowSettingSideEffects'
      ) + sliceMain('function setDesktopPinEditMode(', '/**\n * Ends pin edit mode'),
      context
    );
    context.syncDesktopPinWindowsWithConfig();
    return context;
  }

  it('closes every pin window and keeps where the pins are saved', () => {
    const context = loadPins();
    const saved = JSON.parse(JSON.stringify(context.config.desktopPins));
    expect([...context.desktopPinWindows.keys()]).toEqual(['light.office', 'sensor.desk']);

    context.trayQuickActions.setPinsHidden(true);
    expect(context.desktopPinWindows.size).toBe(0);
    expect(context.config.desktopPins).toEqual(saved);
    // The pins are still configured, so the cached states they need stay.
    expect(context.latestEntityStates.size).toBe(1);
    expect(context.hasPublishedHaSnapshot).toBe(true);
    expect(context.endDesktopPinEditModeFromMainProcess).toHaveBeenCalled();

    // A config change while hidden (another pin moved, a sync) opens nothing.
    context.syncDesktopPinWindowsWithConfig();
    expect(context.createDesktopPinWindow).toHaveBeenCalledTimes(2);
  });

  it('keeps a strip as a single window even when there are no single pins', () => {
    const context = loadPins();
    const strip = {
      entityIds: ['light.office', 'sensor.desk'],
      orientation: 'horizontal',
      bounds: { x: 30, y: 60, width: 296, height: 90 },
    };
    context.config.desktopPins = {};
    context.config.desktopStrips = { 'strip:work': strip };
    context.syncDesktopPinWindowsWithConfig();
    expect([...context.desktopPinWindows.keys()]).toEqual(['strip:work']);
    context.trayQuickActions.setPinsHidden(true);
    expect(context.desktopPinWindows.size).toBe(0);
    expect(context.latestEntityStates.size).toBe(1);
    context.trayQuickActions.setPinsHidden(false);
    expect([...context.desktopPinWindows.keys()]).toEqual(['strip:work']);
    expect(context.config.desktopStrips['strip:work']).toEqual(strip);
  });

  it('opens them again where they were when shown', () => {
    const context = loadPins();
    context.trayQuickActions.setPinsHidden(true);
    context.trayQuickActions.setPinsHidden(false);
    expect([...context.desktopPinWindows.keys()]).toEqual(['light.office', 'sensor.desk']);
    expect(context.createDesktopPinWindow).toHaveBeenCalledTimes(4);
  });

  it('shows them for Reorganize, which moves them', () => {
    const context = loadPins();
    context.trayQuickActions.setPinsHidden(true);
    context.setDesktopPinEditMode(false);
    expect(context.trayQuickActions.arePinsHidden()).toBe(true);
    context.setDesktopPinEditMode(true);
    expect(context.trayQuickActions.arePinsHidden()).toBe(false);
    expect(context.desktopPinWindows.size).toBe(2);
  });

  it('shows them when an entity is pinned, so a new pin never opens hidden', () => {
    const pinSource = sliceMain(
      'async function pinEntityToDesktopInternal(',
      'async function unpinEntityFromDesktopInternal('
    );
    // Before the pin is saved, and before its place is chosen: a free spot is one the other
    // pins' windows are not in.
    expect(pinSource).toMatch(
      /trayQuickActions\.setPinsHidden\(false, 'entity pinned'\);[\s\S]*?getDesktopPinOpenPlacement\(normalizedEntityId\);[\s\S]*?const persistence = await configStore\.apply\(/
    );
  });
});

describe('paused hotkeys', () => {
  const hotkeys = {
    'light.desk': { hotkey: 'Ctrl+Alt+D', action: 'turn_on' },
    'switch.kettle': 'Ctrl+Alt+K',
  };

  function loadHotkeys({ portal = false } = {}) {
    const context = {
      config: {
        globalHotkeys: { enabled: true, hotkeys },
        popupHotkey: 'Ctrl+Alt+H',
      },
      liveEntityHotkeys,
      resolveEntityHotkeyAction,
      describeEntityShortcut: (entityId) => entityId,
      PORTAL_ENTITY_SHORTCUT_PREFIX: 'entity:',
      PORTAL_POPUP_SHORTCUT_ID: 'popup',
      portalShortcutsActive: portal,
      hotkeyRecording: false,
      hasLegacyGlobalShortcutFallback: true,
      registeredEntityHotkeyAccelerators: new Set(),
      globalShortcut: { register: jest.fn(() => true), unregister: jest.fn() },
      mainWindow: { isDestroyed: () => false, webContents: { send: jest.fn() } },
      linuxPopupHotkeyController: { handleShortcut: jest.fn() },
      unregisterPopupHotkey: jest.fn(() => ({ success: true })),
      syncPortalShortcuts: jest.fn(),
      lastDesktopShortcutActivation: null,
      mainT: (text) => text,
      log: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
      Date,
    };
    context.trayQuickActions = createTrayQuickActions({});
    vm.runInNewContext(
      sliceMain('function collectPortalShortcuts(', '// What an entity hotkey does') +
        sliceMain('function handlePortalShortcutActivated(', '// Hyprland binds name') +
        sliceMain('function registerGlobalHotkeys()', '// Whether an accelerator may become') +
        sliceMain('function registerPopupHotkey()', '  if (!hasLegacyGlobalShortcutFallback) {') +
        '  return { success: true, backend: "test" };\n}\n',
      context
    );
    return context;
  }

  it('lets go of every entity hotkey, and grabs them again on resume', () => {
    const context = loadHotkeys();
    context.registerGlobalHotkeys();
    expect(context.globalShortcut.register).toHaveBeenCalledTimes(2);

    context.trayQuickActions.setHotkeysPaused(true);
    context.globalShortcut.register.mockClear();
    expect(context.registerGlobalHotkeys()).toMatchObject({ success: true });
    expect(context.globalShortcut.register).not.toHaveBeenCalled();
    expect(context.globalShortcut.unregister).toHaveBeenCalledWith('Ctrl+Alt+D');
    expect(context.globalShortcut.unregister).toHaveBeenCalledWith('Ctrl+Alt+K');

    context.trayQuickActions.setHotkeysPaused(false);
    context.registerGlobalHotkeys();
    expect(context.globalShortcut.register).toHaveBeenCalledTimes(2);
  });

  it('lets go of the show-widget hotkey too', () => {
    const context = loadHotkeys();
    context.trayQuickActions.setHotkeysPaused(true);
    context.registerPopupHotkey();
    expect(context.unregisterPopupHotkey).toHaveBeenCalledTimes(1);

    context.trayQuickActions.setHotkeysPaused(false);
    expect(context.registerPopupHotkey()).toMatchObject({ backend: 'test' });
    expect(context.unregisterPopupHotkey).toHaveBeenCalledTimes(1);
  });

  it('binds nothing through the desktop portal while paused, which closes its session', () => {
    const context = loadHotkeys({ portal: true });
    expect(context.collectPortalShortcuts().map((shortcut) => shortcut.id)).toEqual([
      'entity:light.desk',
      'entity:switch.kettle',
      'popup',
    ]);
    context.trayQuickActions.setHotkeysPaused(true);
    expect(context.collectPortalShortcuts()).toEqual([]);
  });

  it('ignores a key the compositor still holds (a Hyprland bind) while paused', () => {
    const context = loadHotkeys({ portal: true });
    context.trayQuickActions.setHotkeysPaused(true);
    context.handlePortalShortcutActivated('entity:light.desk');
    context.handlePortalShortcutActivated('popup');
    expect(context.mainWindow.webContents.send).not.toHaveBeenCalled();
    expect(context.linuxPopupHotkeyController.handleShortcut).not.toHaveBeenCalled();

    context.trayQuickActions.setHotkeysPaused(false);
    context.handlePortalShortcutActivated('entity:light.desk');
    expect(context.mainWindow.webContents.send).toHaveBeenCalledWith('hotkey-triggered', {
      entityId: 'light.desk',
      hotkey: 'Ctrl+Alt+D',
      action: 'turn_on',
    });
  });

  it('ends the pause when hotkeys are changed in Settings, so the check that a key is free is real', () => {
    for (const channel of [
      'register-hotkey',
      'unregister-hotkey',
      'register-hotkeys',
      'toggle-hotkeys',
      'register-popup-hotkey',
      'unregister-popup-hotkey',
    ]) {
      const start = mainSource.indexOf(`ipcRoutes.handle('${channel}',`);
      expect(start).toBeGreaterThan(-1);
      const firstLine = mainSource.slice(start, mainSource.indexOf('\n', start) + 1);
      const body = mainSource.slice(start + firstLine.length);
      expect(body.trimStart().startsWith('resumePausedHotkeysForEdit();')).toBe(true);
    }
  });
});
