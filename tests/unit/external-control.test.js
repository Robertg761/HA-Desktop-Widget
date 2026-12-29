/** @jest-environment node */
const {
  parseArgv,
  parseUrl,
  resolvePage,
  createDelivery,
} = require('../../src/external-control.cjs');

describe('external control grammar', () => {
  test.each(['show', 'hide', 'toggle', 'search', 'right-now'])(
    '%s from either entry point',
    (kind) => {
      expect(parseUrl('HADW://' + kind + '/')).toEqual({ kind });
      expect(parseArgv(['widget', '--allow-file-access', '--' + kind])).toEqual({ kind });
      expect(parseArgv(['widget', '--', 'hadw://' + kind])).toEqual({ kind });
    }
  );

  test('decodes a page once and prefers exact ids to unique names', () => {
    const page = 'Café + 音楽';
    expect(parseUrl('hadw://page/' + encodeURIComponent(page))).toEqual({ kind: 'page', page });
    expect(parseArgv(['--page=' + page])).toEqual({ kind: 'page', page });
    const pages = [
      { id: '1', name: page },
      { id: '2', name: '1' },
      { id: '3', name: '1' },
    ];
    expect(resolvePage(pages, '1')).toBe('1');
    expect(resolvePage(pages, page)).toBe('1');
    expect(resolvePage(pages.slice(1), '1')).toBeNull();
    expect(resolvePage(pages, 'unknown')).toBeNull();
  });

  test.each([
    ['toggle', 'light.desk', false],
    ['turn_on', 'fan.bedroom', false],
    ['turn_off', 'switch.pump', true],
    ['press', 'button.restart', true],
    ['press', 'input_button.bell', true],
    ['open', 'cover.garage', true],
    ['close', 'cover.blinds', true],
  ])('%s on %s', (action, entityId, confirm) => {
    const command = { kind: 'entity', action, entityId, confirm };
    expect(parseUrl('hadw://entity/' + action + '/' + entityId)).toEqual(command);
    expect(parseArgv(['--entity-action=' + action + '/' + entityId])).toEqual(command);
  });

  test.each([
    null,
    {},
    '',
    'https://show',
    'hadw:show',
    'hadw:///show',
    'hadw://user@show',
    'hadw://show:80',
    'hadw://show//',
    'hadw://hide?',
    'hadw://show#',
    'hadw://show\n',
    'hadw://page/a/../b',
    'hadw://page/%2e%2e',
    'hadw://page/%C3',
    'hadw://page/%',
    'hadw://page/%00',
    'hadw://page/%0d%0a',
    'hadw://page/a%2fb',
    'hadw://page/a%5cb',
    'hadw://page/%252f',
    'hadw://page/',
    'hadw://page/' + 'x'.repeat(257),
    'hadw://page/one?--show',
    'hadw://entity/toggle/light.a#x',
    'hadw://entity/toggle/light.a?service=unlock',
    'hadw://entity/toggle/light.a/',
    'hadw://entity/toggle/light.a" --dev',
    'hadw://entity/toggle/light.a\\b',
  ])('rejects hostile or malformed %p', (raw) => expect(parseUrl(raw)).toBeNull());

  test.each([
    'unlock/lock.front',
    'alarm_disarm/alarm_control_panel.home',
    'toggle/lock.front',
    'toggle/cover.garage',
    'turn_on/script.unlock',
    'press/automation.open',
    'open/valve.gas',
    'press/light.a',
    'toggle/light.__proto__',
    'toggle/light.constructor',
    'toggle/light.all',
    'toggle/light.a,b',
    'toggle/light.a;ls',
    'toggle/light.a\n',
    'toggle/light.a.b',
    'toggle/light.%61',
    'toggle/light.' + 'x'.repeat(250),
    'toggle/Light.a',
    '__proto__/light.a',
    'toggle/light.a/extra',
  ])('refuses %s via both transports', (path) => {
    expect(parseUrl('hadw://entity/' + path)).toBeNull();
    expect(parseArgv(['--entity-action=' + path])).toBeNull();
  });

  test('leaves Omarchy alone and refuses mixed commands', () => {
    expect(parseArgv(['widget', '--dev'])).toBeUndefined();
    expect(parseArgv(['--entity-action=light.a'])).toBeUndefined();
    expect(parseArgv(['--entity-action=light.a', 'hadw://show'])).toBeNull();
    expect(parseArgv(['--entity-action=toggle/light.a', '--hide'])).toBeNull();
    expect(parseArgv(['hadw://bad', 'hadw://entity/toggle/light.a'])).toBeNull();
    expect(parseArgv(['--page=../bad'])).toBeNull();
  });
});

describe('external command delivery', () => {
  const light = parseUrl('hadw://entity/toggle/light.desk');
  const door = parseUrl('hadw://entity/open/cover.garage');
  function setup() {
    const state = { enabled: true, connected: true, time: 0 };
    const send = jest.fn();
    const confirm = jest.fn(async () => true);
    const delivery = createDelivery({
      enabled: () => state.enabled,
      connected: () => state.connected,
      now: () => state.time,
      send,
      confirm,
    });
    return { state, send, confirm, delivery };
  }

  test('navigation waits for UI, devices wait for a snapshot and execute once', async () => {
    const { state, send, delivery } = setup();
    state.connected = false;
    await delivery.accept(light);
    await delivery.accept({ kind: 'search' });
    delivery.reset();
    expect(send).not.toHaveBeenCalled();
    await delivery.loaded();
    expect(send).toHaveBeenCalledWith({ kind: 'search' });
    state.connected = true;
    await delivery.flush();
    await delivery.flush();
    expect(send).toHaveBeenLastCalledWith(light);
    expect(send).toHaveBeenCalledTimes(2);
  });

  test.each(['disabled', 'expired', 'offline', 'reload'])('drops %s requests', async (reason) => {
    const { state, send, delivery, confirm } = setup();
    state.connected = false;
    if (reason === 'offline') await delivery.loaded();
    await delivery.accept(door);
    if (reason === 'disabled') state.enabled = false;
    if (reason === 'expired') state.time = 30000;
    await delivery.loaded();
    if (reason === 'reload') delivery.reset();
    state.enabled = state.connected = true;
    await delivery.loaded();
    expect(confirm).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  test.each(['cancel', 'disable', 'reload', 'disconnect', 'expire', 'accept'])(
    'confirmation %s',
    async (choice) => {
      const { state, send, delivery, confirm } = setup();
      await delivery.loaded();
      confirm.mockResolvedValue(choice !== 'cancel');
      const waiting = delivery.accept(door);
      const concurrent = delivery.accept(door);
      if (choice === 'disable') state.enabled = false;
      if (choice === 'disconnect') state.connected = false;
      if (choice === 'reload') delivery.reset();
      if (choice === 'expire') state.time = 30000;
      await Promise.all([waiting, concurrent]);
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(choice === 'accept' ? 1 : 0);
    }
  );
});

describe('Electron integration', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const source = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
  const handler = source.slice(
    source.indexOf('const externalControl = require('),
    source.indexOf('// A Wayland compositor places windows itself')
  );

  function launch(argv, env = {}) {
    const events = {};
    const send = jest.fn();
    const context = {
      require: () => require('../../src/external-control.cjs'),
      app: { requestSingleInstanceLock: () => true, on: (name, fn) => (events[name] = fn) },
      process: { argv, env },
      getLaunchAction: require('../../src/linux-desktop.cjs').getLaunchAction,
      getOmarchyBarActionRequest: require('../../src/omarchy-bar.cjs').getOmarchyBarActionRequest,
      mainWindow: { webContents: { send }, isVisible: () => true },
      initialLaunchRaise: false,
      isLayerShellChildProcess: false,
      config: { ui: {} },
      latestHaConnectionState: 'connected',
      showMainWindowFromTray: jest.fn(),
      hideMainWindowToTray: jest.fn(),
      toggleRaisedLayerWidget: jest.fn(),
    };
    vm.runInNewContext(handler + '\nthis.delivery = externalDelivery;', context);
    return { events, context, send };
  }

  test('a desktop menu raises the widget unless a protocol action takes precedence', async () => {
    const menu = ['widget', '--show'];
    expect(launch(menu).context.initialLaunchRaise).toBe(true);
    expect(launch(['widget', '--toggle']).context.initialLaunchRaise).toBe(true);
    expect(launch(menu, { HA_WIDGET_LAUNCH_VISIBILITY: 'hide' }).context.initialLaunchRaise).toBe(
      false
    );
    const hidden = launch([...menu, 'hadw://hide']);
    expect(hidden.context.initialLaunchAction).toBe('hide');
    expect(hidden.context.initialLaunchRaise).toBe(false);

    const url = 'hadw://entity/toggle/light.desk';
    const { context, send, events } = launch([...menu, url]);
    expect(context.initialLaunchRaise).toBe(false);
    context.config.ui.allowExternalActions = true;
    await context.delivery.loaded();
    expect(send).toHaveBeenCalledWith('external-control', parseUrl(url));
    events['second-instance']({}, [...menu, url]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(context.showMainWindowFromTray).not.toHaveBeenCalled();
    expect(parseArgv([...menu, 'hadw://hide', url])).toBeNull();
    expect(parseArgv([...menu, '--hide'])).toBeNull();
  });

  test('startup, macOS open-url and second launches share one window', async () => {
    const { events, context, send } = launch(['widget', 'hadw://page/Den']);
    expect(context.initialLaunchAction).toBe('show');
    expect(send).not.toHaveBeenCalled();
    await context.delivery.loaded();
    expect(send).toHaveBeenCalledWith('external-control', { kind: 'page', page: 'Den' });
    const event = { preventDefault: jest.fn() };
    events['open-url'](event, 'hadw://hide');
    expect(event.preventDefault).toHaveBeenCalled();
    expect(context.hideMainWindowToTray).toHaveBeenCalledTimes(1);
    events['second-instance']({}, ['widget', '--search']);
    expect(send).toHaveBeenLastCalledWith('external-control', { kind: 'search' });
    events['second-instance']({}, ['widget', 'hadw://entity/unlock/lock.front']);
    expect(context.showMainWindowFromTray).toHaveBeenCalledTimes(1);
    context.isLayerShellChildProcess = true;
    events['second-instance']({}, ['widget', '--toggle']);
    expect(context.toggleRaisedLayerWidget).toHaveBeenCalledTimes(1);
  });

  test('only explicit boolean consent permits a live action, and restarts do not replay it', async () => {
    const argv = ['widget', '--entity-action=turn_on/light.a'];
    const { events, context, send } = launch(argv);
    await context.delivery.loaded();
    context.config.ui.allowExternalActions = 'true';
    events['second-instance']({}, argv);
    expect(send).not.toHaveBeenCalled();
    context.config.ui.allowExternalActions = true;
    events['second-instance']({}, argv);
    expect(send).toHaveBeenCalledTimes(1);
    const restarted = launch(argv, { HA_WIDGET_LAUNCH_VISIBILITY: 'show' });
    restarted.context.config.ui.allowExternalActions = true;
    await restarted.context.delivery.loaded();
    expect(restarted.send).not.toHaveBeenCalled();
  });
});
