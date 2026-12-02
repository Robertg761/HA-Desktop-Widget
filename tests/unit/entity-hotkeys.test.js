/**
 * @jest-environment node
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const {
  getEntityHotkeyActions,
  liveEntityHotkeys,
  resolveEntityHotkeyAction,
  supportsEntityHotkey,
} = require('../../src/entity-hotkeys.cjs');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

describe('the entities a hotkey can act on', () => {
  it.each([
    'light.desk',
    'switch.kettle',
    'scene.movie_time',
    'script.good_night',
    'automation.porch_lights',
    'button.restart',
    'input_button.doorbell',
    'input_boolean.guest_mode',
    'fan.bedroom',
    // A tile's menu has added hotkeys to these since 3.4.8. A toggle opens or closes, or switches
    // them, as a click on the tile does; a lock's hotkey locks, or unlocks after asking.
    'cover.garage',
    'valve.garden',
    'lock.front',
    'humidifier.bedroom',
    'siren.hall',
  ])('takes %s, whose domain Settings has actions for', (entityId) => {
    expect(supportsEntityHotkey(entityId)).toBe(true);
  });

  it.each([
    'sensor.office_temp',
    'binary_sensor.front_door',
    'camera.porch',
    'media_player.living_room',
    'climate.hall',
    'timer.laundry',
    'weather.home',
  ])('refuses %s, where a toggle would do nothing', (entityId) => {
    expect(supportsEntityHotkey(entityId)).toBe(false);
  });

  it('refuses anything that is not an entity id', () => {
    for (const value of ['', 'light', '.light', undefined, null, 42, { entity_id: 'light.a' }]) {
      expect(supportsEntityHotkey(value)).toBe(false);
    }
  });

  it('is the list the Settings hotkey page and main both read', () => {
    const hotkeysSource = fs.readFileSync(path.resolve(__dirname, '../../src/hotkeys.js'), 'utf8');
    expect(hotkeysSource).toContain('entityHotkeys.supportsEntityHotkey(e.entity_id)');
    expect(hotkeysSource).not.toMatch(/HOTKEY_SUPPORTED_DOMAINS/);
    expect(mainSource).toContain("require('./src/entity-hotkeys.cjs')");
    // Each a list of actions Entity Actions runs (entity-actions.test.js holds it to that).
    expect(getEntityHotkeyActions('light.desk')).toContain('brightness_up');
    expect(getEntityHotkeyActions(undefined)).toEqual([]);
  });
});

describe('the action a hotkey runs', () => {
  it('is the one it was saved with, where its domain offers it', () => {
    expect(resolveEntityHotkeyAction('light.desk', 'brightness_up')).toBe('brightness_up');
    expect(resolveEntityHotkeyAction('lock.front', 'unlock')).toBe('unlock');
    expect(resolveEntityHotkeyAction('cover.garage', 'close')).toBe('close');
  });

  // A lock offers no toggle, so a toggle saved on one by an older version, or the bare accelerator
  // it saved before actions existed, locks. Unlocking is never what a forgotten hotkey does.
  it('locks for a toggle saved on a lock, or for none', () => {
    expect(resolveEntityHotkeyAction('lock.front', 'toggle')).toBe('lock');
    expect(resolveEntityHotkeyAction('lock.front', undefined)).toBe('lock');
  });

  it("is the domain's first otherwise, what a new hotkey runs", () => {
    expect(resolveEntityHotkeyAction('scene.movie', 'toggle')).toBe('turn_on');
    expect(resolveEntityHotkeyAction('light.desk', 'unlock')).toBe('toggle');
    expect(resolveEntityHotkeyAction('automation.porch', undefined)).toBe('trigger');
  });
});

describe("a tile menu's edit items", () => {
  const start = mainSource.indexOf('function entityTileEditMenuItems(');
  const end = mainSource.indexOf("ipcRoutes.handle('show-entity-tile-menu'", start);

  const itemsFor = (reorganizing) => {
    const requestTileAction = jest.fn();
    const context = { mainT: (text) => text };
    vm.runInNewContext(mainSource.slice(start, end), context);
    const items = context.entityTileEditMenuItems(reorganizing, requestTileAction);
    return { labels: items.map((item) => item.label), items, requestTileAction };
  };

  it('leads the menu, ahead of the hotkey items, and follows Reorganize mode', () => {
    expect(start).toBeGreaterThan(-1);
    const handler = mainSource.slice(end, mainSource.indexOf('menu.popup(', end));
    expect(handler).toContain('entityTileEditMenuItems(desktopPinEditMode,');
    expect(handler.indexOf('...editItems')).toBeLessThan(handler.indexOf('...hotkeyItems'));
    expect(handler).toContain("'entity-tile-action-requested'");
  });

  it('offers the tile settings and Reorganize, or the way out of it while it is on', () => {
    expect(itemsFor(false).labels).toEqual(['Edit Tile Settings...', 'Reorganize Quick Access']);
    expect(itemsFor(true).labels).toEqual(['Edit Tile Settings...', 'Finish Reorganizing']);
  });

  it('asks the renderer for the action each item names', () => {
    const off = itemsFor(false);
    off.items.forEach((item) => item.click());
    expect(off.requestTileAction.mock.calls).toEqual([['edit-settings'], ['reorganize']]);
    const on = itemsFor(true);
    on.items[1].click();
    expect(on.requestTileAction.mock.calls).toEqual([['finish-reorganize']]);
  });
});

describe("a tile menu's Move to Page item", () => {
  const start = mainSource.indexOf('const MAX_TILE_MOVE_PAGES');
  const end = mainSource.indexOf("ipcRoutes.handle('show-entity-tile-menu'", start);

  const itemsFor = (movePages, known = ['a', 'b', 'c']) => {
    const requestMove = jest.fn();
    const context = { mainT: (text) => text };
    vm.runInNewContext(mainSource.slice(start, end), context);
    const items = context.entityTileMoveMenuItems(movePages, new Set(known), requestMove);
    return { items, requestMove };
  };

  it('sits with the edit items, and sends the page chosen to the renderer', () => {
    expect(start).toBeGreaterThan(-1);
    const handler = mainSource.slice(end, mainSource.indexOf('menu.popup(', end));
    expect(handler.indexOf('...moveItems')).toBeGreaterThan(handler.indexOf('...editItems'));
    expect(handler.indexOf('...moveItems')).toBeLessThan(handler.indexOf('...hotkeyItems'));
    expect(handler).toContain("action: 'move-to-page'");
  });

  it('lists the pages offered that the config has, by name, once each', () => {
    const { items, requestMove } = itemsFor([
      { id: 'b', name: 'Bed & Bath' },
      { id: 'gone', name: 'Gone' },
      { id: 'b', name: 'Again' },
      { id: 'c', name: '  ' },
      'nonsense',
      { id: 'a', name: 'All' },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].label).toBe('Move to Page');
    expect(items[0].submenu.map((item) => item.label)).toEqual(['Bed && Bath', 'All']);
    items[0].submenu[1].click();
    expect(requestMove).toHaveBeenCalledWith('a');
  });

  it('is left out when there is nowhere to move the tile', () => {
    expect(itemsFor(null).items).toEqual([]);
    expect(itemsFor([]).items).toEqual([]);
    expect(itemsFor([{ id: 'x', name: 'X' }]).items).toEqual([]);
  });
});

describe("a tile menu's hotkey items", () => {
  const start = mainSource.indexOf('function entityTileHotkeyMenuItems(');
  const end = mainSource.indexOf("ipcRoutes.handle('show-entity-tile-menu'", start);

  const itemsFor = (entityId, hasHotkey) => {
    const requestHotkey = jest.fn();
    const context = { supportsEntityHotkey, mainT: (text) => text };
    vm.runInNewContext(mainSource.slice(start, end), context);
    const items = context.entityTileHotkeyMenuItems(entityId, hasHotkey, requestHotkey);
    return { labels: items.map((item) => item.label), items, requestHotkey };
  };

  it('is found in main, ahead of the menu that uses it', () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const handler = mainSource.slice(end, mainSource.indexOf('menu.popup(', end));
    expect(handler).toContain('entityTileHotkeyMenuItems(normalizedEntityId, hasHotkey');
    // No leading separator when a tile has no hotkey items at all.
    expect(handler).toContain("...(hotkeyItems.length ? [{ type: 'separator' }] : [])");
  });

  it('offers Add Hotkey on a light, and Edit and Remove once it has one', () => {
    expect(itemsFor('light.desk', false).labels).toEqual(['Add Hotkey']);
    expect(itemsFor('light.desk', true).labels).toEqual(['Edit Hotkey', 'Remove Hotkey']);
  });

  it('offers Add Hotkey on a garage door and a lock, as it did before 4.0', () => {
    expect(itemsFor('cover.garage', false).labels).toEqual(['Add Hotkey']);
    expect(itemsFor('lock.front', true).labels).toEqual(['Edit Hotkey', 'Remove Hotkey']);
  });

  it('offers nothing on a sensor, which a hotkey cannot act on', () => {
    expect(itemsFor('sensor.office_temp', false).labels).toEqual([]);
    expect(itemsFor('camera.porch', false).labels).toEqual([]);
  });

  it('still offers Remove on a sensor an earlier version gave a hotkey, so it can be cleared', () => {
    expect(itemsFor('sensor.office_temp', true).labels).toEqual(['Remove Hotkey']);
  });

  it('asks the renderer to record for Add and Edit, and to remove for Remove', () => {
    const { items, requestHotkey } = itemsFor('light.desk', true);
    items[0].click();
    items[1].click();
    expect(requestHotkey.mock.calls).toEqual([[false], [true]]);
  });
});

describe("main's register-hotkey handler", () => {
  it('refuses an entity a hotkey cannot act on before it takes the chord', () => {
    const start = mainSource.indexOf("'register-hotkey',");
    const handler = mainSource.slice(start, mainSource.indexOf("'unregister-hotkey',", start));
    const refusal = handler.indexOf('if (!supportsEntityHotkey(normalizedEntityId))');
    expect(refusal).toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(
      handler.indexOf('config.globalHotkeys.hotkeys[normalizedEntityId] =')
    );
    expect(handler).toContain("mainT('Hotkeys cannot control this kind of entity')");
  });
});

describe('a hotkey an earlier version saved on an entity it cannot act on', () => {
  const { acceleratorsConflict } = require('../../src/accelerators.cjs');
  const between = (from, to) => {
    const start = mainSource.indexOf(from);
    const end = mainSource.indexOf(to, start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return mainSource.slice(start, end);
  };
  const hotkeys = {
    'sensor.office_temp': 'Ctrl+Alt+T',
    'camera.porch': { hotkey: 'Ctrl+Alt+P', action: 'toggle' },
    'light.desk': { hotkey: 'Ctrl+Alt+D', action: 'turn_on' },
    'switch.kettle': 'Ctrl+Alt+K',
  };
  const mainWith = () => {
    const context = {
      config: { globalHotkeys: { enabled: true, hotkeys }, popupHotkey: '' },
      liveEntityHotkeys,
      resolveEntityHotkeyAction,
      acceleratorsConflict,
      process: { platform: 'linux' },
      mainT: (text, vars = {}) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name]),
      portalShortcutsActive: false,
      hotkeyRecording: false,
      hasLegacyGlobalShortcutFallback: true,
      trayQuickActions: { areHotkeysPaused: () => false },
      registeredEntityHotkeyAccelerators: new Set(),
      globalShortcut: { register: jest.fn(() => true), unregister: jest.fn() },
      mainWindow: { isDestroyed: () => false, webContents: { send: jest.fn() } },
      log: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      Date,
    };
    vm.runInNewContext(
      [
        "const PORTAL_ENTITY_SHORTCUT_PREFIX = 'entity.';",
        "const PORTAL_POPUP_SHORTCUT_ID = 'popup-toggle';",
        between('function registerGlobalHotkeys()', 'function validateHotkey('),
        between('function findConfiguredEntityHotkey(', '// Popup Hotkey Management'),
        between('function collectPortalShortcuts()', 'function reportPortalShortcutSyncResult('),
        between('function handlePortalShortcutActivated(', '// Hyprland binds name the portal'),
        'this.api = { registerGlobalHotkeys, findConfiguredEntityHotkey, collectPortalShortcuts, handlePortalShortcutActivated };',
      ].join('\n'),
      context
    );
    return { ...context.api, context };
  };

  it('is the list main reads, and leaves out what cannot act', () => {
    expect(liveEntityHotkeys(hotkeys)).toEqual([
      ['light.desk', { hotkey: 'Ctrl+Alt+D', action: 'turn_on' }],
      ['switch.kettle', { hotkey: 'Ctrl+Alt+K', action: 'toggle' }],
    ]);
    expect(liveEntityHotkeys({ 'light.a': '  ', 'light.b': null, 'light.c': {} })).toEqual([]);
    expect(liveEntityHotkeys(undefined)).toEqual([]);
  });

  it('is not registered as a global shortcut', () => {
    const { registerGlobalHotkeys, context } = mainWith();
    expect(registerGlobalHotkeys()).toMatchObject({ success: true });
    expect(context.globalShortcut.register.mock.calls.map(([accelerator]) => accelerator)).toEqual([
      'Ctrl+Alt+D',
      'Ctrl+Alt+K',
    ]);
  });

  it('is not bound through the desktop portal, and a stale portal session cannot fire it', () => {
    const { collectPortalShortcuts, handlePortalShortcutActivated, context } = mainWith();
    expect(collectPortalShortcuts().map((shortcut) => shortcut.id)).toEqual([
      'entity.light.desk',
      'entity.switch.kettle',
    ]);

    handlePortalShortcutActivated('entity.sensor.office_temp');
    expect(context.mainWindow.webContents.send).not.toHaveBeenCalled();
    handlePortalShortcutActivated('entity.light.desk');
    expect(context.mainWindow.webContents.send).toHaveBeenCalledWith('hotkey-triggered', {
      entityId: 'light.desk',
      hotkey: 'Ctrl+Alt+D',
      action: 'turn_on',
    });
  });

  it('does not hold its chord against another entity or the popup', () => {
    const { findConfiguredEntityHotkey } = mainWith();
    expect(findConfiguredEntityHotkey('Ctrl+Alt+T', 'light.desk')).toBeNull();
    expect(findConfiguredEntityHotkey('Ctrl+Alt+T')).toBeNull();
    expect(findConfiguredEntityHotkey('Ctrl+Alt+P')).toBeNull();
    // A hotkey that can act still does.
    expect(findConfiguredEntityHotkey('Ctrl+Alt+K', 'light.desk')?.[0]).toBe('switch.kettle');
  });
});

describe('global hotkeys while a hotkey is being recorded', () => {
  const between = (from, to) => {
    const start = mainSource.indexOf(from);
    const end = mainSource.indexOf(to, start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return mainSource.slice(start, end);
  };
  const mainWith = ({ portal = false, linuxPopup = false } = {}) => {
    const context = {
      config: {
        globalHotkeys: {
          enabled: true,
          hotkeys: { 'cover.garage': { hotkey: 'Ctrl+Alt+G', action: 'open' } },
        },
        popupHotkey: 'Ctrl+Shift+Space',
      },
      liveEntityHotkeys,
      mainT: (text) => text,
      portalShortcutsActive: portal,
      hotkeyRecording: false,
      trayQuickActions: { areHotkeysPaused: () => false },
      hasLegacyGlobalShortcutFallback: true,
      usesLinuxPopupHotkeyBackend: linuxPopup,
      linuxPopupHotkeyController: {
        register: jest.fn(),
        unregister: jest.fn(),
        handleShortcut: jest.fn(),
      },
      registeredEntityHotkeyAccelerators: new Set(),
      syncPortalShortcuts: jest.fn(),
      globalShortcut: { register: jest.fn(() => true), unregister: jest.fn() },
      mainWindow: { isDestroyed: () => false, webContents: { send: jest.fn() } },
      log: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
      Date,
      String,
      Boolean,
    };
    vm.runInNewContext(
      [
        "const PORTAL_ENTITY_SHORTCUT_PREFIX = 'entity.';",
        "const PORTAL_POPUP_SHORTCUT_ID = 'popup-toggle';",
        between('function registerGlobalHotkeys()', 'function validateHotkey('),
        between('function handlePortalShortcutActivated(', '// Hyprland binds name the portal'),
        between('function setHotkeyRecording(', "ipcRoutes.handle('set-hotkey-recording'"),
        'this.api = { registerGlobalHotkeys, handlePortalShortcutActivated, setHotkeyRecording };',
      ].join('\n'),
      context
    );
    return { ...context.api, context };
  };

  it('releases the entity chords while recording, so the recorder gets them and nothing runs', () => {
    const { registerGlobalHotkeys, setHotkeyRecording, context } = mainWith();
    registerGlobalHotkeys();
    const [[accelerator, fire]] = context.globalShortcut.register.mock.calls;
    expect(accelerator).toBe('Ctrl+Alt+G');

    expect(setHotkeyRecording(true)).toEqual({ success: true, active: true });
    expect(context.globalShortcut.unregister).toHaveBeenCalledWith('Ctrl+Alt+G');
    // A press that still reaches an old registration does not open the garage.
    fire();
    expect(context.mainWindow.webContents.send).not.toHaveBeenCalled();
    // Nothing re-registers the chord while the recorder listens.
    context.globalShortcut.register.mockClear();
    registerGlobalHotkeys();
    expect(context.globalShortcut.register).not.toHaveBeenCalled();

    setHotkeyRecording(false);
    expect(context.globalShortcut.register).toHaveBeenCalledWith(
      'Ctrl+Alt+G',
      expect.any(Function)
    );
    context.globalShortcut.register.mock.calls.at(-1)[1]();
    expect(context.mainWindow.webContents.send).toHaveBeenCalledWith('hotkey-triggered', {
      entityId: 'cover.garage',
      hotkey: 'Ctrl+Alt+G',
      action: 'open',
    });
  });

  it('does nothing when asked twice for the same state', () => {
    const { setHotkeyRecording, context } = mainWith();
    setHotkeyRecording(false);
    expect(context.globalShortcut.register).not.toHaveBeenCalled();
    setHotkeyRecording(true);
    setHotkeyRecording(true);
    expect(context.globalShortcut.unregister).toHaveBeenCalledTimes(0);
  });

  it('reports a failed restore instead of calling it done', () => {
    const { registerGlobalHotkeys, setHotkeyRecording, context } = mainWith();
    registerGlobalHotkeys();
    setHotkeyRecording(true);
    context.globalShortcut.register.mockImplementation(() => false);
    expect(setHotkeyRecording(false)).toEqual({
      success: false,
      active: false,
      error: 'One or more entity hotkeys could not be registered',
    });
  });

  it('frees and restores the Linux popup hotkey, which is a global shortcut too', () => {
    const { setHotkeyRecording, context } = mainWith({ linuxPopup: true });
    setHotkeyRecording(true);
    expect(context.linuxPopupHotkeyController.unregister).toHaveBeenCalledTimes(1);
    setHotkeyRecording(false);
    expect(context.linuxPopupHotkeyController.register).toHaveBeenCalledWith('Ctrl+Shift+Space');
  });

  it('leaves the Linux popup hotkey free after a recording while hotkeys are paused from the tray', () => {
    const { setHotkeyRecording, context } = mainWith({ linuxPopup: true });
    context.trayQuickActions.areHotkeysPaused = () => true;
    setHotkeyRecording(true);
    setHotkeyRecording(false);
    expect(context.linuxPopupHotkeyController.register).not.toHaveBeenCalled();
    expect(context.globalShortcut.register).not.toHaveBeenCalled();
  });

  it('ignores desktop portal activations while recording, and acts on them afterwards', () => {
    const { handlePortalShortcutActivated, setHotkeyRecording, context } = mainWith({
      portal: true,
    });
    setHotkeyRecording(true);
    expect(context.globalShortcut.unregister).not.toHaveBeenCalled();
    handlePortalShortcutActivated('entity.cover.garage');
    handlePortalShortcutActivated('popup-toggle');
    expect(context.mainWindow.webContents.send).not.toHaveBeenCalled();
    expect(context.linuxPopupHotkeyController.handleShortcut).not.toHaveBeenCalled();

    setHotkeyRecording(false);
    handlePortalShortcutActivated('entity.cover.garage');
    expect(context.mainWindow.webContents.send).toHaveBeenCalledTimes(1);
  });

  it('ends a recording when the window hides, loses focus or its page crashes', () => {
    const hide = between("mainWindow.on('hide', () => {", "mainWindow.on('show'");
    const blur = between("mainWindow.on('blur', () => {", 'windowAutoHide.handleBlur();');
    const crash = between(
      "mainWindow.webContents.on('render-process-gone', () => {",
      "mainWindow.on('unresponsive'"
    );
    for (const handler of [hide, blur, crash])
      expect(handler).toContain('setHotkeyRecording(false);');
  });
});
