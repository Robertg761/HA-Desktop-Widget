/**
 * @jest-environment node
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMainConfigStore } = require('../helpers/main-config-store');
const { getWindowDisplayState, formatWindowDisplayLabel } = require('../../src/window-display.cjs');
const { createTrayQuickActions } = require('../../src/tray-quick-actions.cjs');
const { buildTrayQuickAccessMenuItems } = require('../../src/tray-quick-access.cjs');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function sliceMain(startMarker, endMarker) {
  const start = mainSource.indexOf(startMarker);
  const end = mainSource.indexOf(endMarker, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end);
}

function loadTrayMenu({
  isPackaged = true,
  isDev = false,
  alwaysOnTop = true,
  trayQuickAccessItems = [],
} = {}) {
  const config = { alwaysOnTop };
  const store = createMainConfigStore(config);
  const applyPinsHidden = jest.fn();
  const applyHotkeysPaused = jest.fn();
  const context = {
    serverRegistry: {
      snapshot: () => ({ activeId: 'home', servers: [{ id: 'home', name: 'Home' }] }),
    },
    manageServer: jest.fn(),
    applyPinsHidden,
    applyHotkeysPaused,
    trayQuickActions: createTrayQuickActions({ applyPinsHidden, applyHotkeysPaused }),
    trayQuickAccessItems,
    buildTrayQuickAccessMenuItems,
    hasConfiguredDesktopPins: jest.fn(() => true),
    hasConfiguredGlobalHotkeys: jest.fn(() => true),
    restartApplication: jest.fn(async () => {}),
    app: { isPackaged },
    IS_DEV_MODE: isDev,
    config,
    configStore: store.configStore,
    failNextWrite: store.failNextWrite,
    isLayerShellChildProcess: false,
    usesCompositorOwnedPlacement: false,
    layerShellRaiser: null,
    layerShellMonitors: [],
    getWindowDisplayState,
    formatWindowDisplayLabel,
    electronScreen: {
      getPrimaryDisplay: () => ({ id: 1 }),
      getAllDisplays: () => [
        { id: 1, label: 'Laptop', workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
        { id: 2, label: 'Desk', workArea: { x: 1920, y: 0, width: 1920, height: 1080 } },
      ],
    },
    applyWindowDisplayChoice: jest.fn(),
    applyLayerShellMonitorChoice: jest.fn(),
    omarchyBarPublisher: null,
    omarchyBarEntry: { present: false },
    mainWindow: {
      isDestroyed: () => false,
      reload: jest.fn(),
      webContents: { openDevTools: jest.fn(), send: jest.fn() },
    },
    pkg: { bugs: { url: 'https://example.invalid/issues' } },
    shell: { openExternal: jest.fn() },
    mainT: (key) => key,
    Menu: { buildFromTemplate: (items) => items },
    protectAutoHideDuringMenu: (menu) => menu,
    toggleMainWindowFromTrayEntity: jest.fn(),
    applyAlwaysOnTopPreference: jest.fn(),
    refreshTrayMenu: jest.fn(),
    runSerializedConfigMutation: jest.fn((task) => task()),
    log: { warn: jest.fn() },
    showMainWindowFromTray: jest.fn(),
    checkForUpdatesForCurrentPackage: jest.fn(async () => ({ status: 'none' })),
    describeUpdateError: (error) => error.message,
    fs: { rmSync: jest.fn() },
    isQuitting: false,
  };
  vm.runInNewContext(
    sliceMain('function getWindowDisplaySettings()', 'function getWindowDisplayChoicePatch(') +
      sliceMain('function serverMenuItems()', 'function getOmarchyBarEntities()'),
    context
  );
  return context;
}

const labels = (menu) => menu.map((item) => item.label ?? '---');

describe('the tray menu', () => {
  it('shows a server menu only for multiple homes and switches by ID', () => {
    const context = loadTrayMenu();
    expect(labels(context.buildTrayContextMenu())).not.toContain('Servers');
    context.serverRegistry.snapshot = () => ({
      activeId: 'home',
      servers: [
        { id: 'home', name: 'Home' },
        { id: 'office', name: 'Office' },
      ],
    });
    const menu = context.buildTrayContextMenu().find((item) => item.label === 'Servers').submenu;
    expect(menu.map((item) => item.checked)).toEqual([true, false]);
    menu[1].click();
    expect(context.manageServer).toHaveBeenCalledWith({ action: 'switch', id: 'office' });
  });

  it('offers native monitor choices and marks a disconnected preference', () => {
    const context = loadTrayMenu();
    context.config.windowDisplay = { id: '3', label: 'Office', offset: { x: 100, y: 100 } };
    const submenu = context
      .buildTrayContextMenu()
      .find((item) => item.label === 'Move to Monitor').submenu;
    expect(submenu).toHaveLength(4);
    expect(submenu[0]).toMatchObject({ label: 'Automatic', checked: false });
    expect(submenu[3]).toMatchObject({ checked: true, enabled: false });
    submenu[2].click();
    expect(context.applyWindowDisplayChoice).toHaveBeenCalledWith('2');
    submenu[0].click();
    expect(context.applyWindowDisplayChoice).toHaveBeenLastCalledWith('');
  });

  it('keeps the layer monitor picker and omits native choices on other Wayland desktops', () => {
    const context = loadTrayMenu();
    context.usesCompositorOwnedPlacement = true;
    expect(labels(context.buildTrayContextMenu())).not.toContain('Move to Monitor');
    context.isLayerShellChildProcess = true;
    context.layerShellRaiser = {};
    context.layerShellMonitors = [{ name: 'DP-1', description: 'Desk' }];
    const submenu = context
      .buildTrayContextMenu()
      .find((item) => item.label === 'Move to Monitor').submenu;
    submenu[1].click();
    expect(context.applyLayerShellMonitorChoice).toHaveBeenCalledWith('DP-1');
    expect(context.applyWindowDisplayChoice).not.toHaveBeenCalled();
  });
  it('leaves the debugging commands out of a release build', () => {
    const menu = loadTrayMenu({ isPackaged: true }).buildTrayContextMenu();
    expect(labels(menu)).not.toContain('DevTools');
    expect(labels(menu)).not.toContain('Reload');
    // No separator is left doubled up where they were.
    for (let index = 1; index < menu.length; index += 1) {
      expect(menu[index].type === 'separator' && menu[index - 1].type === 'separator').toBe(false);
    }
    expect(labels(menu)).toEqual(
      expect.arrayContaining(['Show/Hide', 'Always on Top', 'Open Settings', 'Quit'])
    );
  });

  it('keeps them for a build run from source and for --dev', () => {
    for (const options of [{ isPackaged: false }, { isPackaged: true, isDev: true }]) {
      const context = loadTrayMenu(options);
      const menu = context.buildTrayContextMenu();
      expect(labels(menu)).toEqual(expect.arrayContaining(['DevTools', 'Reload']));

      menu.find((item) => item.label === 'DevTools').click();
      menu.find((item) => item.label === 'Reload').click();
      expect(context.mainWindow.webContents.openDevTools).toHaveBeenCalledWith({ mode: 'detach' });
      expect(context.mainWindow.reload).toHaveBeenCalledTimes(1);
    }
  });

  it('does not fail when the window is gone by the time DevTools or Reload is clicked', () => {
    const context = loadTrayMenu({ isPackaged: false });
    const menu = context.buildTrayContextMenu();
    context.mainWindow = null;
    expect(() => menu.find((item) => item.label === 'DevTools').click()).not.toThrow();
    expect(() => menu.find((item) => item.label === 'Reload').click()).not.toThrow();
  });

  it('offers Support Development, which brings the widget up with the donate dialog', () => {
    const context = loadTrayMenu();
    context.mainWindow.webContents.send = jest.fn();
    const menu = context.buildTrayContextMenu();
    const item = menu.find((entry) => entry.label === 'Support Development \u2665');
    expect(item).toBeDefined();
    // Beside Report Issue, above Quit.
    expect(menu.indexOf(item)).toBe(menu.findIndex((entry) => entry.label === 'Report Issue') + 1);

    item.click();
    expect(context.showMainWindowFromTray).toHaveBeenCalled();
    expect(context.mainWindow.webContents.send).toHaveBeenCalledWith('open-support-development');
  });

  describe('quick actions', () => {
    it('sits between the window items and Settings, with Restart Widget just above Quit', () => {
      const menu = loadTrayMenu().buildTrayContextMenu();
      const names = labels(menu);
      const hide = names.indexOf('Hide Desktop Pins');
      expect(names.slice(hide - 1, hide + 3)).toEqual([
        '---',
        'Hide Desktop Pins',
        'Pause Hotkeys',
        '---',
      ]);
      expect(names.slice(-2)).toEqual(['Restart Widget', 'Quit']);
    });

    it('hides the pins and pauses the hotkeys until unticked', () => {
      const context = loadTrayMenu();
      const menu = context.buildTrayContextMenu();
      menu.find((item) => item.label === 'Hide Desktop Pins').click({ checked: true });
      menu.find((item) => item.label === 'Pause Hotkeys').click({ checked: true });
      expect(context.applyPinsHidden).toHaveBeenCalledWith(true);
      expect(context.applyHotkeysPaused).toHaveBeenCalledWith(true);

      const next = context.buildTrayContextMenu();
      expect(next.find((item) => item.label === 'Hide Desktop Pins').checked).toBe(true);
      expect(next.find((item) => item.label === 'Pause Hotkeys').checked).toBe(true);
    });

    it('greys out the switches when there are no pins or hotkeys', () => {
      const context = loadTrayMenu();
      context.hasConfiguredDesktopPins.mockReturnValue(false);
      context.hasConfiguredGlobalHotkeys.mockReturnValue(false);
      const menu = context.buildTrayContextMenu();
      expect(menu.find((item) => item.label === 'Hide Desktop Pins').enabled).toBe(false);
      expect(menu.find((item) => item.label === 'Pause Hotkeys').enabled).toBe(false);
    });

    it('restarts the widget, and a failed restart is only logged', async () => {
      const context = loadTrayMenu();
      context.restartApplication.mockRejectedValueOnce(new Error('spawn failed'));
      context
        .buildTrayContextMenu()
        .find((item) => item.label === 'Restart Widget')
        .click();
      await new Promise((resolve) => setImmediate(resolve));
      expect(context.restartApplication).toHaveBeenCalledTimes(1);
      expect(context.log.warn).toHaveBeenCalledWith(
        'Failed to restart from the tray:',
        'spawn failed'
      );
    });
  });

  describe('Always on Top', () => {
    const alwaysOnTopItem = (context) =>
      context.buildTrayContextMenu().find((item) => item.label === 'Always on Top');

    it('flips the setting as it is now, even when the menu was built before Settings changed it', async () => {
      const context = loadTrayMenu({ alwaysOnTop: true });
      const item = alwaysOnTopItem(context);
      expect(item.checked).toBe(true);

      // Settings turns it off; this menu still shows the check mark it was built with.
      context.config.alwaysOnTop = false;
      item.click({ checked: false });
      await Promise.resolve();

      // One click turns it on, instead of asking for "off" again and doing nothing.
      expect(context.config.alwaysOnTop).toBe(true);
      expect(context.applyAlwaysOnTopPreference).toHaveBeenCalled();
    });

    it('leaves the clicked item and the next menu on the saved value after a click from a stale menu', async () => {
      const context = loadTrayMenu({ alwaysOnTop: true });
      const item = alwaysOnTopItem(context);

      // Settings turned it off; the menu still shows it checked. Electron flips the item it
      // displayed, to unchecked, while the click turns the setting on.
      context.config.alwaysOnTop = false;
      const menuItem = { checked: false };
      item.click(menuItem);
      await new Promise((resolve) => setImmediate(resolve));

      expect(context.config.alwaysOnTop).toBe(true);
      expect(menuItem.checked).toBe(true);
      expect(context.refreshTrayMenu).toHaveBeenCalledTimes(1);
    });

    it('turns it off again from the same menu', async () => {
      const context = loadTrayMenu({ alwaysOnTop: true });
      context.previewAlwaysOnTop = true;
      alwaysOnTopItem(context).click({ checked: false });
      await Promise.resolve();
      expect(context.previewAlwaysOnTop).toBeNull();
      await Promise.resolve();
      expect(context.config.alwaysOnTop).toBe(false);
    });

    it('puts the setting and the check mark back when it cannot be saved', async () => {
      const context = loadTrayMenu({ alwaysOnTop: true });
      context.failNextWrite('disk full');
      const item = alwaysOnTopItem(context);
      const menuItem = { checked: false };
      item.click(menuItem);
      await new Promise((resolve) => setImmediate(resolve));

      expect(context.config.alwaysOnTop).toBe(true);
      expect(menuItem.checked).toBe(true);
      expect(context.refreshTrayMenu).toHaveBeenCalledTimes(1);
    });
  });
});

describe('keeping the tray menu in step with the settings', () => {
  it('rebuilds it after Always on top changes in Settings or arrives from a sync', () => {
    const setIpc = sliceMain(
      "ipcRoutes.handle('set-always-on-top'",
      'async function updateLayerDrag'
    );
    expect(setIpc.match(/refreshTrayMenu\(\)/g)).toHaveLength(2);

    const sideEffects = sliceMain(
      'function applyMainWindowSettingSideEffects',
      'function configSectionChanged'
    );
    expect(sideEffects).toMatch(
      /previousConfig\?\.alwaysOnTop !== nextConfig\?\.alwaysOnTop\) \{\s*applyAlwaysOnTopPreference\(\);\s*refreshTrayMenu\(\);/
    );
  });

  it('only rebuilds a tray that exists, and not while quitting', () => {
    const createTray = jest.fn();
    const context = { tray: null, isQuitting: false, createTray };
    vm.runInNewContext(sliceMain('/** Rebuild the tray menu', 'function createTray()'), context);

    context.refreshTrayMenu();
    expect(createTray).not.toHaveBeenCalled();

    context.tray = { isDestroyed: () => false };
    context.refreshTrayMenu();
    expect(createTray).toHaveBeenCalledTimes(1);

    context.tray = { isDestroyed: () => true };
    context.refreshTrayMenu();
    context.tray = { isDestroyed: () => false };
    context.isQuitting = true;
    context.refreshTrayMenu();
    expect(createTray).toHaveBeenCalledTimes(1);
  });

  it('shows a Quick Access submenu when favorite entities are published and forwards clicks', () => {
    const context = loadTrayMenu({
      trayQuickAccessItems: [
        { entityId: 'light.desk', label: 'Desk Lamp', isToggle: true, checked: true },
        { entityId: 'scene.movie', label: 'Movie Time', isToggle: false, checked: false },
      ],
    });
    const menu = context.buildTrayContextMenu();
    const quickAccess = menu.find((item) => item.label === 'Quick Access');
    expect(quickAccess).toBeDefined();
    expect(quickAccess.submenu).toHaveLength(2);
    quickAccess.submenu[0].click();
    expect(context.mainWindow.webContents.send).toHaveBeenCalledWith('tray-quick-access-action', {
      entityId: 'light.desk',
    });
  });
});
