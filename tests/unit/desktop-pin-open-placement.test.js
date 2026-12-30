/**
 * @jest-environment node
 */

// Where main.js opens a newly pinned tile, and what it tells the renderer about the place: the
// first pin beside the widget, the corner when there is no room there, "the desktop decided"
// where a window cannot be placed, and nothing it cannot be sure of.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  findFreeDesktopPinOrigin,
  findDesktopPinOriginBeside,
  getDesktopPinBaseBounds,
} = require('../../src/desktop-pin-bounds.js');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function sliceMain(startMarker, endMarker) {
  const start = mainSource.indexOf(startMarker);
  const end = mainSource.indexOf(endMarker, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end);
}

// A light's pin at 100%.
const PIN = getDesktopPinBaseBounds('light.desk', 1);
// An ultrawide monitor with a panel along its top.
const WIDE = { x: 0, y: 32, width: 3440, height: 1408 };
const WIDGET = { x: 200, y: 300, width: 500, height: 620 };

/**
 * main.js's pinning, from the pin being asked for to its answer, around a desktop described by
 * the options. `layer` is a layer-shell widget: `{ hyprland, monitor: {name, x, y, workArea} }`,
 * with `widget` and each of `pinWindows` ({ position, size }) in the monitor's own coordinates,
 * as main.js keeps them.
 */
function loadPinning({
  workArea = WIDE,
  widget = WIDGET,
  widgetVisible = true,
  desktopPins = {},
  layerPositionsSaved = undefined,
  nativeWayland = false,
  layer = null,
  pinWindows = {},
  scale = 1,
  saveFails = false,
} = {}) {
  const calls = [];
  const context = {
    config: {
      desktopPins,
      favoriteEntities: ['light.desk', 'light.lamp', 'light.strip'],
      ui: { scale },
      ...(layerPositionsSaved ? { layerPositions: layerPositionsSaved } : {}),
    },
    usesCompositorOwnedPlacement: nativeWayland || !!layer,
    isLayerShellChildProcess: !!layer,
    mainWindow: {
      isDestroyed: () => false,
      isVisible: () => widgetVisible,
      getBounds: () => widget,
    },
    // Hyprland alone knows where the layer widget is.
    getMainLayerRect: () =>
      layer?.hyprland
        ? { ...widget, x: layer.monitor.x + widget.x, y: layer.monitor.y + widget.y }
        : null,
    isHyprland: () => !!layer?.hyprland,
    getLayerPlacementMonitor: () => layer?.monitor || null,
    desktopPinWindows: new Map(
      Object.entries(pinWindows).map(([id, pin]) => [
        id,
        { getBounds: () => ({ x: 0, y: 0, ...(pin.size || PIN) }) },
      ])
    ),
    layerPositions: new Map(Object.entries(pinWindows).map(([id, pin]) => [id, pin.position])),
    electronScreen: {
      getDisplayMatching: jest.fn(() => ({ workArea })),
      getDisplayNearestPoint: jest.fn(() => ({ workArea })),
      getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    },
    isPlainObject: (value) => !!value && typeof value === 'object' && !Array.isArray(value),
    getDesktopPinWindowBounds: (_entityId, bounds) => bounds,
    getDesktopPinBaseBounds,
    findFreeDesktopPinOrigin,
    findDesktopPinOriginBeside,
    normalizeEntityId: (value) => String(value || '').trim(),
    resolveDesktopPinSupportDecision: () => ({ supported: true }),
    // What clampDesktopPinBounds does with no saved place: cascade from the top-left.
    getDesktopPinBounds: (_entityId, bounds) => ({ x: 24, y: 24, ...PIN, ...bounds }),
    normalizeDesktopPinsConfig: () => {},
    normalizeTrayEntitiesConfigInPlace: () => {},
    trayQuickActions: { setPinsHidden: jest.fn(() => calls.push('pins shown')) },
    mainT: (text) => text,
    log: { warn: jest.fn() },
  };
  context.electronScreen.getDisplayMatching.mockImplementation(() => {
    calls.push('place chosen');
    return { workArea };
  });
  context.configStore = {
    apply: jest.fn(async (change) => {
      if (saveFails) return { success: false, error: 'disk full' };
      change(context.config);
      return { success: true, runtimeWarnings: [] };
    }),
  };
  require('../helpers/pin-window-context.js')(context, mainSource);
  vm.runInNewContext(
    sliceMain(
      'const desktopPinsToHighlight = new Set();',
      'async function unpinEntityFromDesktopInternal('
    ) + '\nthis.desktopPinsToHighlight = desktopPinsToHighlight;',
    context
  );
  context.calls = calls;
  return context;
}

const overlap = (a, b) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

describe('where a newly pinned tile opens', () => {
  it('opens the first pin next to the widget on a wide screen, not in the far corner', async () => {
    const context = loadPinning();

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result).toMatchObject({ success: true, pinned: true, placement: 'beside-widget' });
    // Right of the widget, level with its top.
    expect(result.pinBounds).toMatchObject({ x: 716, y: 300 });
    // The corner it used to open in was the width of the screen away.
    expect(findFreeDesktopPinOrigin({ size: PIN, workArea: WIDE }).x - WIDGET.x).toBeGreaterThan(
      2900
    );
  });

  it('leaves room for the pin as it is drawn at a larger text and control size', async () => {
    // On the right of the screen the pin goes on the widget's left, a pin's width away.
    const widget = { x: 2900, y: 300, width: 500, height: 620 };
    const atFull = await loadPinning({ widget }).pinEntityToDesktopInternal('light.desk');
    const enlarged = await loadPinning({ widget, scale: 1.5 }).pinEntityToDesktopInternal(
      'light.desk'
    );
    const drawn = getDesktopPinBaseBounds('light.desk', 1.5);

    expect(drawn.width).toBeGreaterThan(PIN.width);
    expect(atFull.pinBounds.x).toBe(2900 - 16 - PIN.width);
    expect(enlarged.pinBounds.x).toBe(2900 - 16 - drawn.width);
  });

  it('uses the top-right corner, and says so, when there is no room beside the widget', async () => {
    const small = { x: 0, y: 0, width: 800, height: 900 };
    const context = loadPinning({
      workArea: small,
      widget: { x: 100, y: 200, width: 600, height: 620 },
    });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result.placement).toBe('top-right');
    expect(result.pinBounds).toMatchObject({ x: 800 - 24 - PIN.width, y: 24 });
  });

  it('uses the corner when the widget is hidden, since nobody is looking beside it', async () => {
    const context = loadPinning({ widgetVisible: false });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result.placement).toBe('top-right');
    expect(result.pinBounds).toMatchObject({ x: 3440 - 24 - PIN.width, y: 32 + 24 });
  });

  it('puts later pins where pins collect, and calls all of that corner the top-right', async () => {
    const context = loadPinning({
      desktopPins: { 'light.lamp': { x: 716, y: 300, ...PIN } },
    });

    const second = await context.pinEntityToDesktopInternal('light.desk');
    expect(second.placement).toBe('top-right');
    expect(second.pinBounds).toMatchObject({ x: 3248, y: 56 });

    // The one next to it is in the top-right of the screen just as much.
    const third = await context.pinEntityToDesktopInternal('light.strip');
    expect(third.placement).toBe('top-right');
    expect(third.pinBounds).toMatchObject({ x: 3248 - 16 - PIN.width, y: 56 });
  });

  it('does not call a spot in the other half of the screen the top-right', async () => {
    // The right half of the screen is taken, top to bottom.
    const context = loadPinning({
      desktopPins: { 'light.lamp': { x: 1720, y: 32, width: 1720, height: 1408 } },
    });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result.pinBounds.x + PIN.width).toBeLessThanOrEqual(1720);
    expect(result.placement).toBe('elsewhere');
  });

  it('says the desktop decided where a window cannot be placed', async () => {
    const context = loadPinning({ nativeWayland: true });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    // Never "beside the widget" or "top-right": the compositor puts it where it likes.
    expect(result.placement).toBe('desktop');
    expect(result.success).toBe(true);
    // What is saved is still a sensible place, for a later session that can place windows.
    expect(result.pinBounds).toMatchObject({ x: 3440 - 24 - PIN.width, y: 56 });
  });

  it('says nothing about a place when the screen is full and the pin cascades', async () => {
    const context = loadPinning({
      desktopPins: { 'light.lamp': { ...WIDE } },
    });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result.placement).toBe('elsewhere');
    expect(result.pinBounds).toMatchObject({ x: 24, y: 24 });
  });

  it('shows hidden pins before it looks for a free spot among them', async () => {
    const context = loadPinning();

    await context.pinEntityToDesktopInternal('light.desk');

    expect(context.calls.slice(0, 2)).toEqual(['pins shown', 'place chosen']);
  });

  it('does not move, or call new, a pin that is already there', async () => {
    const saved = { x: 1200, y: 700, ...PIN };
    const context = loadPinning({ desktopPins: { 'light.desk': saved } });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result).toMatchObject({ success: true, existed: true });
    expect(result).not.toHaveProperty('placement');
    expect(result.pinBounds).toMatchObject({ x: 1200, y: 700 });
    expect([...context.desktopPinsToHighlight]).toEqual([]);
  });
});

describe('where a newly pinned tile opens as a layer surface', () => {
  // The second monitor, to the right of a 1920 px one, with a bar along its top.
  const monitor = {
    name: 'DP-2',
    x: 1920,
    y: 0,
    width: 3440,
    height: 1440,
    workArea: { x: 0, y: 32, width: 3440, height: 1408 },
  };
  const hyprland = { hyprland: true, monitor };

  it('opens the first pin beside the widget on Hyprland, on the monitor the widget is on', async () => {
    const context = loadPinning({ layer: hyprland });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result.placement).toBe('beside-widget');
    // Saved in the desktop's coordinates: the monitor starts at 1920.
    expect(result.pinBounds).toMatchObject({ x: 1920 + 716, y: 300 });
  });

  it('keeps clear of where the other pins really are, which is where they were dragged to', async () => {
    // The first pin is saved beside the widget, and was dragged into the top-right corner.
    const corner = { x: 3440 - 24 - PIN.width, y: 56 };
    const context = loadPinning({
      layer: hyprland,
      desktopPins: { 'light.lamp': { x: 1920 + 716, y: 300, ...PIN } },
      pinWindows: { 'light.lamp': { position: corner } },
    });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    const dragged = { x: 1920 + corner.x, y: corner.y, ...PIN };
    expect(overlap({ ...PIN, ...result.pinBounds }, dragged)).toBe(false);
    expect(result.pinBounds).toMatchObject({ x: dragged.x - 16 - PIN.width, y: 56 });
    expect(result.placement).toBe('top-right');
  });

  it('forgets where a pin of the same entity was once dragged to', async () => {
    const context = loadPinning({
      layer: hyprland,
      layerPositionsSaved: {
        main: { 'DP-2': { x: 200, y: 300 } },
        'light.desk': { 'DP-2': { x: 900, y: 700 } },
      },
    });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    // It opens where the answer says, so nothing may send it back to 900,700.
    expect(result.placement).toBe('beside-widget');
    expect(context.config.layerPositions).toEqual({ main: { 'DP-2': { x: 200, y: 300 } } });
  });

  it('claims no place on Sway, niri and river, where the output is not known', async () => {
    const context = loadPinning({ layer: { hyprland: false, monitor } });

    const result = await context.pinEntityToDesktopInternal('light.desk');

    expect(result.success).toBe(true);
    expect(result.placement).toBe('elsewhere');
  });
});

describe('highlighting a newly pinned tile', () => {
  it('marks the new pin for its window to highlight, and not when the save fails', async () => {
    const context = loadPinning();
    await context.pinEntityToDesktopInternal('light.desk');
    expect([...context.desktopPinsToHighlight]).toEqual(['light.desk']);

    const failing = loadPinning({ saveFails: true });
    const result = await failing.pinEntityToDesktopInternal('light.desk');
    expect(result.success).toBe(false);
    expect([...failing.desktopPinsToHighlight]).toEqual([]);
  });

  it('tells the pin window once, when it has loaded', () => {
    const windowSource = sliceMain(
      'function createDesktopPinWindow(',
      'function syncDesktopPinWindowsWithConfig('
    );
    // Taken off the list as it is sent: a reload after a crash is not a new pin.
    expect(windowSource).toMatch(
      /on\('did-finish-load', \(\) => \{[^}]*const highlight = desktopPinsToHighlight\.delete\(normalizedEntityId\);\s*sendDesktopPinUpdate\(normalizedEntityId, \{\s*type: 'bootstrap',\s*\.\.\.\(highlight && \{ highlight \}\),?\s*\}\);/
    );
  });

  it('forgets a pin that is unpinned before its window loaded', () => {
    const unpinSource = sliceMain(
      'async function unpinEntityFromDesktopInternal(',
      'function applyWindowEffectsToWindow('
    );
    expect(unpinSource).toContain('desktopPinsToHighlight.delete(normalizedEntityId);');
  });
});

describe('a tile pinned from its right-click menu', () => {
  it('has the widget told where the new pin opened, since the menu has nobody to answer', () => {
    const menuSource = sliceMain("mainT('Unpin from Desktop')", 'LIVE_TRAY_VALUES_ENABLED');
    expect(menuSource).toMatch(
      /if \(result\?\.placement && mainWindow && !mainWindow\.isDestroyed\(\)\) \{\s*mainWindow\.webContents\.send\('desktop-pin-opened', \{\s*entityId: normalizedEntityId,\s*placement: result\.placement,\s*\}\);/
    );
  });
});

test('Quick Access creates one local strip, extends it, then edits and unpins it by its stable id', async () => {
  const context = loadPinning();
  let pending;
  Object.assign(context, {
    nodeCrypto: { randomUUID: () => 'desk' },
    resolveDesktopPinProfile: require('../../src/desktop-pin-support.cjs').resolveDesktopPinProfile,
    getTrayEntityDisplayName: (id) => id,
    runBackgroundConfigMutation: (task) => {
      pending = task();
    },
    normalizeDesktopPinsConfig: (current) => {
      current.desktopStrips = context.normalizeStrips(current.desktopStrips, (bounds) => bounds);
    },
  });
  vm.runInNewContext(
    sliceMain('function changeDesktopStrip(', "ipcRoutes.handle('request-desktop-pin-action'"),
    context
  );
  const menu = context.desktopStripMenuItems('light.desk', ['light.desk', 'graph:1', 'light.lamp']);
  expect(menu[0].submenu.map((item) => item.label)).toEqual(['light.lamp']);
  menu[0].submenu[0].click();
  await pending;
  const current = () => context.config.desktopStrips['strip:desk'];
  expect(current()).toMatchObject({
    entityIds: ['light.desk', 'light.lamp'],
    orientation: 'horizontal',
    bounds: { width: 296, height: 90 },
  });
  expect(context.desktopStripMenuItems('light.desk', [])).toHaveLength(0);
  context.desktopStripMenuItems('switch.extra', [])[0].submenu[0].click();
  await pending;
  const click = async (label) => {
    context
      .stripTileMenu('strip:desk', current(), 'switch.extra')
      .find((item) => item.label === label)
      .click();
    await pending;
  };
  await click('Move earlier');
  await click('Vertical');
  expect(current().entityIds).toEqual(['light.desk', 'switch.extra', 'light.lamp']);
  expect(current().bounds).toMatchObject({ width: 148, height: 270 });
  await click('Remove tile');
  expect(current().entityIds).toEqual(['light.desk', 'light.lamp']);
  context
    .stripTileMenu('strip:desk', current(), 'light.desk')
    .find((item) => item.label === 'Unpin desktop strip')
    .click();
  await pending;
  expect(current()).toBeUndefined();
  expect(context.config.desktopPins).toEqual({});
});
