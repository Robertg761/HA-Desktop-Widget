/** @jest-environment jsdom */
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const {
  floatingDisplays,
  appBarRect,
  createWindowDock,
  dockCapabilities,
  dockWidth,
} = require('../../src/window-dock.cjs');
const { configureDockControl } = require('../../src/window-display-settings.js');
const { buildLayerShellSpawnPlan, readInitialDockEdge } = require('../../src/layer-shell.cjs');
const {
  settingValue,
  storeSetting,
  LOCAL_ONLY_UI_KEYS,
  SHARED_UI_KEYS,
} = require('../../packages/widget-renderer/src/settings-fields.cjs');
const { buildLocalSections } = require('../../profile-sync-core.js');

test.each(['none', 'left', 'right', 'top', null])('local preference %p', (value) => {
  const config = {};
  storeSetting(config, 'ui.dockEdge', value);
  expect(settingValue(config, 'ui.dockEdge')).toBe(
    ['left', 'right'].includes(value) ? value : 'none'
  );
  expect(LOCAL_ONLY_UI_KEYS).toContain('dockEdge');
  expect(SHARED_UI_KEYS).not.toContain('dockEdge');
  expect(JSON.stringify(buildLocalSections(config))).not.toContain('dockEdge');
});

test.each([
  ['linux', true, true],
  ['win32', false, true],
  ['darwin', false, false],
  ['linux', false, false],
])('%s layer mode %s', (platform, layer, enabled) => {
  document.body.innerHTML =
    '<select id="dock-edge"></select><p id="dock-help"></p><p id="dock-unavailable"></p>';
  const caps = dockCapabilities(platform, layer);
  configureDockControl(document, caps);
  expect(document.querySelector('select').disabled).toBe(!enabled);
  expect(document.querySelector('#dock-unavailable').hidden).toBe(enabled);
  expect(document.querySelector('select').getAttribute('aria-describedby')).toBe(
    enabled ? 'dock-help' : 'dock-unavailable'
  );
  expect(!!caps.dockReason).toBe(!enabled);
});

const display = { scaleFactor: 1.5, bounds: { x: -1280, y: 0, width: 1280, height: 800 } };
const physicalOrigin = { x: -1920, y: 0 };
test('physical proposals use the monitor origin and logical size, not a previously reduced work area', () => {
  expect(appBarRect(display, physicalOrigin, 400, 320, 'left')).toEqual({
    x: -1920,
    y: 0,
    width: 600,
    height: 1200,
  });
  expect(appBarRect(display, physicalOrigin, 400, 320, 'right')).toEqual({
    x: -600,
    y: 0,
    width: 600,
    height: 1200,
  });
  expect(dockWidth(1, 1280, 360)).toBe(360);
  expect(dockWidth(2000, 1280)).toBe(640);
  expect(dockWidth(2000, 3840)).toBe(960);
  expect(dockWidth(400, 280)).toBe(280);
});

function mockWindow() {
  return Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isVisible: () => true,
    isDestroyed: () => false,
    getBounds: () => ({}),
    setBounds: jest.fn(),
    getNativeWindowHandle: () => Buffer.from([42, 0, 0, 0]),
    hookWindowMessage: jest.fn(),
    setMovable: jest.fn(),
  });
}

test('AppBar failure restores floating bounds once and ignores stale replies', () => {
  const win = mockWindow();
  const floating = { x: 100, y: 80, width: 420, height: 520 };
  const docked = { x: 0, y: 0, width: 420, height: 1040 };
  let reply, fail;
  const dock = createWindowDock({
    win,
    screen: { dipToScreenPoint: () => physicalOrigin, screenToDipRect: (_, rect) => rect },
    log: { warn: jest.fn() },
    onFailure: (reservation) => {
      expect(reservation.bounds).toEqual(docked);
      expect(dock.active).toBe(false);
      win.setBounds(floating);
    },
    start: (onBounds, onError) => {
      reply = onBounds;
      fail = onError;
      return { send: jest.fn(), close: jest.fn() };
    },
  });
  dock.update({ edge: 'left', display, width: 420, minimum: 320 });
  reply(1, docked);
  fail(new Error('pipe closed'));
  fail(new Error('helper exited'));
  reply(1, docked);
  expect(win.setMovable).toHaveBeenLastCalledWith(true);
  expect(win.setBounds.mock.calls).toEqual([[docked], [floating]]);
});

test('Windows session releases on hide, monitor replacement, crash, undock and quit, and ignores stale replies', () => {
  const win = mockWindow();
  const commands = [],
    close = jest.fn();
  let reply;
  const screen = {
    dipToScreenPoint: () => physicalOrigin,
    screenToDipRect: jest.fn(() => ({ x: -1280, y: 40, width: 400, height: 760 })),
  };
  const dock = createWindowDock({
    win,
    screen,
    start: (fn) => {
      reply = fn;
      return { send: (...args) => commands.push(args), close };
    },
  });
  const target = { edge: 'left', display, width: 400, minimum: 320 };
  dock.update(target);
  expect(commands[1]).toEqual(['ABM_NEW', 1, 0, -1920, 0, 600, 1200]);
  const clipped = { x: -1920, y: 60, width: 600, height: 1140 };
  reply(1, clipped);
  expect(screen.screenToDipRect).toHaveBeenCalledWith(null, clipped);
  expect(win.setBounds).toHaveBeenCalledWith({ x: -1280, y: 40, width: 400, height: 760 });
  win.emit('hide');
  reply(1, clipped);
  expect(win.setBounds).toHaveBeenCalledTimes(1);
  win.emit('show');
  dock.update({ ...target, display: { ...display, id: 2 } });
  win.webContents.emit('render-process-gone');
  win.webContents.emit('did-finish-load');
  dock.update(null);
  dock.update(target);
  dock.stop();
  expect(commands.map(([name]) => name)).toEqual([
    'INIT',
    ...Array(4).fill(['ABM_NEW', 'ABM_REMOVE']).flat(),
    'INIT',
    'ABM_NEW',
    'ABM_REMOVE',
  ]);
  expect(close).toHaveBeenCalledTimes(2);
});
test('native bridge negotiates before committing and removes on EOF', () => {
  const script = fs.readFileSync(require.resolve('../../src/window-dock.ps1'), 'utf8');
  expect(script).toMatch(
    /SHAppBarMessage\(ABM_NEW[^]*SHAppBarMessage\(ABM_QUERYPOS[^]*SHAppBarMessage\(ABM_SETPOS/
  );
  expect(script).toContain('finally { [WidgetBar]::Remove() }');
});

test.each(['left', 'right', 'none', 'bad'])('layer placement %s', (edge) => {
  const dockEdge = readInitialDockEdge('/test', {
    readFileSync: () => JSON.stringify({ ui: { dockEdge: edge } }),
  });
  const { args } = buildLayerShellSpawnPlan({
    dockEdge,
    windowSize: { width: 700, height: 500 },
    monitorWidth: 1200,
    positionFilePath: '/position',
    env: {},
    argv: [],
  });
  if (['left', 'right'].includes(edge)) {
    expect(args[args.indexOf('--anchor') + 1]).toBe('top,bottom,' + edge);
    expect(args[args.indexOf('--exclusive-zone') + 1]).toBe('600');
    expect(args).toContain('600x500');
    expect(args).not.toContain('--position-file');
  } else {
    expect(args).not.toContain('--exclusive-zone');
    expect(args).toContain('--position-file');
  }
});

test.each([
  [true, false],
  [false, false],
  [true, true],
  [false, true],
])(
  'undocking restores floating bounds (preferred display %s, stale reservation %s)',
  (preferred, stale) => {
    const source = fs.readFileSync(require.resolve('../../main.js'), 'utf8');
    const dock = { active: true, update: jest.fn() };
    const primary = { id: 1, workArea: { x: 0, y: 40, width: 1280, height: 720 } };
    if (stale) {
      primary.workArea.x = 420;
      primary.workArea.width -= 420;
      dock.update.mockReturnValue({ displayId: 1, edge: 'left', bounds: { x: 0, width: 420 } });
    }
    const config = {
      ui: { dockEdge: 'none' },
      windowPosition: { x: stale ? 0 : 2020, y: 100 },
      windowSize: { width: stale ? 420 : 500, height: 600 },
      windowDisplay: preferred ? { id: '2', label: 'Desk', offset: { x: 100, y: 100 } } : null,
    };
    const moveMainWindowToPosition = jest.fn();
    const runtime = {
      floatingDisplays,
      config,
      moveMainWindowToPosition,
      settingsFields: { settingValue },
      mainWindow: { __dock: dock, isDestroyed: () => false },
      electronScreen: { getAllDisplays: () => [primary], getPrimaryDisplay: () => primary },
      resolveWindowDisplayPosition: require('../../src/window-display.cjs')
        .resolveWindowDisplayPosition,
      clampPositionToWorkAreas: require('../../src/window-placement.cjs').clampPositionToWorkAreas,
    };
    require('vm').runInNewContext(
      source.slice(source.indexOf('function applyDock()'), source.indexOf('let tray;')),
      runtime
    );
    runtime.applyDock();
    expect(dock.update).toHaveBeenCalledWith(null);
    const expected = preferred ? { x: 100, y: 140 } : { x: stale ? 0 : 780, y: 100 };
    expect(moveMainWindowToPosition).toHaveBeenCalledWith(expected, config.windowSize);
    expect(config.windowPosition).toEqual(expected);
    if (preferred) expect(config.windowDisplay.id).toBe('2');
  }
);

test.each(['left', 'right'])(
  'undocking restores the %s strip only while still reserved',
  (edge) => {
    const win = mockWindow();
    let reply;
    const dock = createWindowDock({
      win,
      screen: { dipToScreenPoint: () => physicalOrigin, screenToDipRect: (_, rect) => rect },
      start: (fn) => {
        reply = fn;
        return { send: jest.fn(), close: jest.fn() };
      },
    });
    dock.update({ edge, display: { ...display, id: 1 }, width: 420, minimum: 320 });
    reply(1, { x: edge === 'left' ? 0 : 1500, y: 40, width: 420, height: 1000 });
    const released = dock.update(null);
    const full = { id: 1, workArea: { x: 0, y: 40, width: 1920, height: 1000 } };
    const stale = {
      id: 1,
      workArea: { ...full.workArea, x: edge === 'left' ? 420 : 0, width: 1500 },
    };
    const other = { ...stale, id: 2 };
    expect(floatingDisplays([stale, other], released)).toEqual([full, other]);
    expect(floatingDisplays([full], released)).toEqual([full]);
  }
);
