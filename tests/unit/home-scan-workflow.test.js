const { openHome } = require('../../src/home-scan/desktop.js');
const { roomKey, rectangle } = require('../../src/home-scan/geometry.js');
const { emptyProject, serializeProject } = require('../../src/home-scan/project.js');
const { enginePanel } = require('../../src/home-scan/install.js');
const dialogs = require('../../src/dialogs.js');
const state = require('../../src/state.js').default;
const { houseWithoutRooms, statesById } = require('../fixtures/starter-homes.js');

const key = roomKey({ homeAssistant: { url: 'https://test.example/ha' } });
const modal = () => document.getElementById('home-scan');
const saved = () => JSON.parse(localStorage.getItem(key));
const setProject = (value) => localStorage.setItem(key, serializeProject(value));
const visible = (item) => !item.closest('[hidden]');
function button(name, container = modal()) {
  const chosen = [...container.querySelectorAll('button')].find(
    (item) =>
      visible(item) &&
      (item.textContent.trim() === name || item.getAttribute('aria-label') === name)
  );
  if (!chosen) throw new Error('No button ' + name);
  return chosen;
}
const click = (...args) => button(...args).click();
const input = (label) =>
  [...modal().querySelectorAll('input, select')].find(
    (c) => c.getAttribute('aria-label') === label && visible(c)
  );
const change = (label, value) => {
  const el = input(label);
  el.value = value;
  el.dispatchEvent(new Event('change'));
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const pick = (name) => {
  const node = [...modal().querySelectorAll('.hs-device-choice')].find(
    (item) => item.querySelector('strong')?.textContent === name
  );
  if (!node) throw new Error('No device ' + name);
  node.click();
};
const room = { name: 'Kitchen', areaId: 'kitchen', points: rectangle(4, 3), height: 2.5 };
const pin = {
  id: 'light.lamp',
  name: 'Lamp',
  registryId: 'original',
  u: 0.4,
  v: 0.8,
  height: 1.5,
  mount: 'ceiling',
  angle: 0,
  verified: true,
};
const savedModel = { ...emptyProject(), rooms: [{ ...room, pins: [pin] }] };
const lamp = {
  entity_id: 'light.lamp',
  state: 'off',
  attributes: { friendly_name: 'Lamp', supported_features: 8 },
};
const entityRow = { id: 'original', entity_id: lamp.entity_id, area_id: room.areaId };
let options, events, batch, online;
function connect(next) {
  online = next;
  window.dispatchEvent(new Event('ha-connection-change'));
}
beforeEach(() => {
  document.body.innerHTML = '<button id="home-scan-btn"></button><div id="toast-container"></div>';
  state.setConfig({ homeAssistant: { url: 'https://test.example/ha' } });
  state.setStates({ [lamp.entity_id]: lamp });
  state.setFloors({});
  state.setAreas({ kitchen: { area_id: 'kitchen', name: 'Kitchen' } });
  state.setEntityRegistry([entityRow]);
  state.setDeviceRegistry([]);
  events = {};
  batch = null;
  online = 'connected';
  options = {
    session: {
      on(name, handler) {
        events[name] = handler;
        return () => delete events[name];
      },
      subscribe(fn) {
        batch = fn;
        return () => {
          batch = null;
        };
      },
    },
    api: {
      roomEngineReady: async () => false,
      startRoomCapture: jest.fn(async () => ({ error: 'network' })),
      stopRoomCapture: jest.fn(async () => {}),
    },
    connection: () => online,
    retry: jest.fn(() => connect('connected')),
    openSettings: jest.fn(),
    openControls: jest.fn(() => true),
    openTimeline: jest.fn(),
    runLight: jest.fn(),
    flashLight: jest.fn(async () => true),
  };
  localStorage.clear();
});
afterEach(() => {
  if (modal()) click('Close');
  expect(events).toEqual({});
  expect(batch).toBeNull();
  localStorage.clear();
  document.body.replaceChildren();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('setup starts offline and helps a user connect without opening a listener or an engine', async () => {
  online = 'auth-failed';
  openHome(options);
  expect(modal().textContent).toContain('Home Assistant is disconnected');
  expect(options.api.startRoomCapture).not.toHaveBeenCalled();
  expect(saved()).toBeNull();
  click('Open Settings');
  await settle();
  expect(modal()).toBeNull();
  expect(options.openSettings).toHaveBeenCalledTimes(1);
});

test('changing Home Assistant during pairing revokes the outstanding code', async () => {
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: jest.fn() });
  options.api.startRoomCapture.mockResolvedValue({
    id: 'old-home',
    url: 'https://scan.invalid/#private',
    secure: true,
    address: '192.168.1.3',
    expiresAt: Date.now() + 50000,
  });
  options.api.readRoomCapture = jest.fn(async () => ({ phase: 'waiting' }));
  openHome(options);
  click('Scan with phone');
  await settle();
  expect(modal().querySelector('.hs-qr')).toBeTruthy();
  state.setConfig({ homeAssistant: { url: 'https://other.example' } });
  connect('connecting');
  await settle();
  expect(modal()).toBeNull();
  expect(options.api.stopRoomCapture).toHaveBeenCalledWith('old-home');
  expect(saved()).toBeNull();
});
test('changing servers closes Manage home before another layout can be copied or erased', async () => {
  setProject(savedModel);
  openHome(options);
  click('Manage home');
  state.setConfig({ homeAssistant: { url: 'https://other.example' } });
  connect('connected');
  await settle();
  expect(modal()).toBeNull();
  expect(saved()).toEqual(savedModel);
});

test('a late registry and user-chosen area are respected, with a resumable checklist', () => {
  state.setAreas({});
  openHome(options);
  expect(modal().textContent).toContain('No areas found');
  state.setFloors({ upper: { floor_id: 'upper', name: 'Loft' } });
  state.setAreas({
    kitchen: { area_id: 'kitchen', name: 'Kitchen' },
    other: { area_id: 'other', name: 'Kitchen', floor_id: 'upper' },
  });
  events['registries-updated']();
  change('Home Assistant area', 'other');
  expect(saved().pending).toBe('other');
  click('Draw room');
  expect(input('Floor').value).toBe('ha:upper');
  change('Room name', 'Custom name');
  events.snapshot();
  expect(input('Room name').value).toBe('Custom name');
  click('Save room');
  expect(saved().pending).toBe('');
  expect(saved().rooms[0]).toMatchObject({
    areaId: 'other',
    floorId: 'ha:upper',
    name: 'Custom name',
  });
  click('Room checklist');
  click('Start');
  click('Close');
  openHome(options);
  click('Resume · Kitchen');
  expect(input('Home Assistant area').value).toBe('kitchen');
});
test('a pending room survives starting up before its registry and a manual floor is respected', () => {
  state.setAreas({});
  setProject({ ...emptyProject(), pending: 'study' });
  openHome(options);
  state.setAreas({
    kitchen: { area_id: 'kitchen', name: 'Kitchen' },
    study: { area_id: 'study', name: 'Study', floor_id: 'upper' },
  });
  events['registries-updated']();
  expect(input('Home Assistant area').value).toBe('study');
  click('Draw room');
  change('Floor', 'new');
  change('Floor name', 'Mezzanine');
  click('Save room');
  click('Room checklist');
  const search = input('Search rooms');
  search.value = 'Mezzanine';
  search.dispatchEvent(new Event('input'));
  expect(modal().querySelector('.hs-entry strong').textContent).toBe('Study');
  expect(modal().querySelectorAll('.hs-entry')).toHaveLength(1);
});
test('a large home without areas can search, undo and place a device on a named local floor', () => {
  const house = houseWithoutRooms();
  state.setStates(statesById(house));
  state.setAreas({});
  state.setEntityRegistry([]);
  state.setDeviceRegistry([]);
  openHome(options);
  click('Draw room');
  change('Room name', 'Study');
  change('Floor', 'new');
  change('Floor name', 'West wing');
  click('Save room');
  const original = saved();
  expect(original.floors[0].name).toBe('West wing');
  expect(original.rooms[0].floorId).toBe(original.floors[0].id);
  click('Place devices');
  expect(modal().querySelectorAll('.hs-device-choice')).toHaveLength(40);
  const query = input('Search devices');
  query.value = 'attic';
  query.dispatchEvent(new Event('input'));
  expect(modal().querySelectorAll('.hs-device-choice')).toHaveLength(1);
  pick('Attic fan');
  click('Undo');
  click('Discard layout changes');
  expect(saved()).toEqual(original);
  click('Place devices');
  pick('Attic fan');
  click('Mark verified');
  click('Save layout');
  expect(saved().rooms[0].pins[0]).toMatchObject({
    id: 'fan.attic_fan',
    verified: true,
    mount: 'ceiling',
  });
  click('Manage home');
  change('Floor name', 'Upstairs');
  click('Rename');
  expect(saved().floors[0].name).toBe('Upstairs');
  expect(options.runLight).not.toHaveBeenCalled();
  expect(options.openControls).not.toHaveBeenCalled();
});
test('filtering another area and stepping through verification leaves the HA assignment alone', () => {
  const fan = {
    entity_id: 'fan.office',
    state: 'off',
    attributes: { friendly_name: 'Desk fan' },
  };
  const outlet = {
    entity_id: 'switch.unassigned',
    state: 'off',
    attributes: { friendly_name: 'Outlet' },
  };
  const assigned = { id: 'desk', entity_id: fan.entity_id, area_id: 'office' };
  state.setAreas({ ...state.AREAS, office: { area_id: 'office', name: 'Office' } });
  state.setStates({ [lamp.entity_id]: lamp, [fan.entity_id]: fan, [outlet.entity_id]: outlet });
  state.setEntityRegistry([entityRow, assigned]);
  setProject({ ...emptyProject(), rooms: [room] });
  openHome(options);
  click('Place devices');
  click('Add device');
  expect(input('Devices').value).toBe('loose');
  change('Devices', 'area:office');
  expect(modal().querySelectorAll('.hs-device-choice')).toHaveLength(1);
  pick('Desk fan');
  click('Mark verified');
  click('Next device');
  expect(modal().querySelector('.hs-place-form h3').textContent).toBe('Lamp');
  click('Mark verified');
  expect(modal().querySelector('[data-focus-key="hs-Next device"]').hidden).toBe(true);
  click('Save layout');
  expect(saved().rooms[0].pins).toMatchObject([
    { id: fan.entity_id, verified: true },
    { id: lamp.entity_id, verified: true },
  ]);
  expect(state.ENTITY_REGISTRY).toEqual([entityRow, assigned]);
  expect(options.runLight).not.toHaveBeenCalled();
  expect(options.flashLight).not.toHaveBeenCalled();
});
test('updates on a different floor leave the current room and keyboard focus undisturbed', () => {
  const sensor = {
    entity_id: 'sensor.upstairs',
    state: '21',
    attributes: {
      friendly_name: 'Thermometer',
      device_class: 'temperature',
      unit_of_measurement: '°C',
    },
  };
  state.setAreas({ ...state.AREAS, office: { area_id: 'office', name: 'Office' } });
  state.setEntityState(sensor);
  state.setEntityRegistry([
    entityRow,
    { id: 'upstairs', entity_id: sensor.entity_id, area_id: 'office' },
  ]);
  setProject({
    ...savedModel,
    floors: [{ id: 'local:upper', name: 'Upstairs' }],
    rooms: [
      savedModel.rooms[0],
      { ...room, areaId: 'office', name: 'Office', floorId: 'local:upper' },
    ],
  });
  openHome(options);
  const control = modal().querySelector('.hs-device');
  const marker = modal().querySelector('[data-device="light.lamp"]');
  expect(marker).toBeTruthy();
  control.focus();
  const changed = { ...sensor, state: '22.5' };
  state.setEntityState(changed);
  batch([{ entityId: sensor.entity_id, entity: changed }]);
  expect(document.activeElement).toBe(control);
  expect(modal().querySelector('[data-device="light.lamp"]')).toBe(marker);
  change('Floor', 'local:upper');
  expect(modal().querySelector('.hs-glance').textContent).toContain('22.5');
  expect(modal().querySelector('.hs-device')).toBeNull();
});
test('leaving the room editor cancels a pending deletion', async () => {
  setProject(savedModel);
  let approve;
  jest.spyOn(dialogs, 'showConfirm').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        approve = resolve;
      })
  );
  openHome(options);
  click('Edit room');
  click('Delete');
  click('Close');
  approve(true);
  await settle();
  expect(saved()).toEqual(savedModel);
});
test('linked lights, explicit confirmation and live service actions always check the current identity', async () => {
  setProject(savedModel);
  openHome(options);
  click('Place devices');
  expect(options.runLight).not.toHaveBeenCalled();
  click('Toggle');
  expect(options.runLight).not.toHaveBeenCalled();
  modal().querySelector('.hs-test').open = true;
  click('Controls');
  expect(options.openControls).toHaveBeenCalledWith(lamp);
  const answer = jest
    .spyOn(dialogs, 'showConfirm')
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  click('Flash light');
  await settle();
  expect(options.flashLight).not.toHaveBeenCalled();
  click('Flash light');
  await settle();
  expect(options.flashLight).toHaveBeenCalledWith(lamp);
  let approve;
  answer.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        approve = resolve;
      })
  );
  click('Flash light');
  state.setEntityRegistry([{ ...entityRow, id: 'different' }]);
  approve(true);
  await settle();
  click('Toggle');
  expect(options.flashLight).toHaveBeenCalledTimes(1);
  expect(options.runLight).not.toHaveBeenCalled();
  events['registries-updated']();
  expect(modal().textContent).toContain('This device is missing or hidden');
  click('Discard layout changes');
  expect(modal().querySelector('.hs-device')).toBeNull();
  click('Replace');
  pick('Lamp');
  click('Save layout');
  const next = saved().rooms[0].pins[0];
  expect(next).toMatchObject({ registryId: 'different', u: pin.u, v: pin.v });
  expect(next.verified).toBeUndefined();
  expect(options.runLight).not.toHaveBeenCalled();
});
// jsdom has no SVG screen transforms or pointer capture. Keep the plan and
// client coordinates identical and dispatch events on the captured SVG.
function holdLamp() {
  const scene = modal().querySelector('.hs-scene');
  scene.createSVGPoint = () => ({
    matrixTransform() {
      return this;
    },
  });
  scene.getScreenCTM = () => ({ inverse: () => null });
  scene.setPointerCapture = jest.fn();
  scene.hasPointerCapture = () => true;
  scene.releasePointerCapture = jest.fn();
  const send = (type, x = 230, node = scene) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 104 });
    node.dispatchEvent(Object.assign(event, { pointerId: 1 }));
  };
  send('pointerdown', 160, scene.querySelector('[data-device="light.lamp"]'));
  return send;
}

test('a canceled drag keeps new live readings and discards its position preview', () => {
  setProject(savedModel);
  openHome(options);
  click('Place devices');
  const send = holdLamp();
  send('pointermove');
  const updated = { ...lamp, state: 'on' };
  state.setEntityState(updated);
  batch([{ entityId: lamp.entity_id, entity: updated }]);
  const reading = () =>
    modal().querySelector('[data-device="light.lamp"]').getAttribute('aria-label');
  expect(reading()).toContain('On');
  send('pointercancel');
  expect(reading()).toContain('On');
  click('Save layout');
  expect(saved()).toEqual(savedModel);
});

test('releasing a drag after a rename cannot place another lamp under the old ID', () => {
  setProject(savedModel);
  openHome(options);
  click('Place devices');
  const send = holdLamp();
  send('pointermove');
  const renamed = { ...lamp, entity_id: 'light.renamed' };
  state.setStates({ [renamed.entity_id]: renamed, [lamp.entity_id]: lamp });
  state.setEntityRegistry([
    { ...entityRow, entity_id: renamed.entity_id },
    { ...entityRow, id: 'new' },
  ]);
  events['registries-updated']();
  send('pointerup');
  click('Save layout');
  expect(saved().rooms[0].pins).toEqual([{ ...pin, id: renamed.entity_id }]);
  expect(options.runLight).not.toHaveBeenCalled();
});

test.each(['Place here', 'Place automatically'])(
  'a second light reusing an old entity ID cannot erase the renamed light via %s',
  (place) => {
    setProject(savedModel);
    openHome(options);
    click('Place devices');
    const renamed = { ...lamp, entity_id: 'light.renamed' };
    const second = { ...lamp, attributes: { friendly_name: 'Second lamp' } };
    state.setStates({ [renamed.entity_id]: renamed, [second.entity_id]: second });
    state.setEntityRegistry([
      { ...entityRow, entity_id: renamed.entity_id },
      { ...entityRow, id: 'new' },
    ]);
    events['registries-updated']();
    const selected = modal().querySelector('.hs-place-form h3').textContent;
    expect(saved()).toEqual(savedModel);
    pick('Second lamp');
    click(place);
    click('Save layout');
    expect(saved().rooms[0].pins).toEqual([
      { ...pin, id: 'light.renamed' },
      expect.objectContaining({ id: 'light.lamp', registryId: 'new', name: 'Second lamp' }),
    ]);
    expect(modal().querySelectorAll('[data-device]')).toHaveLength(2);
    expect(selected).toBe('Lamp');
    expect(options.runLight).not.toHaveBeenCalled();
  }
);

const twoRooms = {
  ...savedModel,
  rooms: [{ ...room, name: 'Office', areaId: 'office' }, ...savedModel.rooms],
};
test('a new lamp cannot take a missing lamp’s saved position from another room through Add device', () => {
  setProject(twoRooms);
  state.setEntityRegistry([{ ...entityRow, id: 'replacement' }]);
  openHome(options);
  click('Place devices');
  expect(input('Devices').value).toBe('all');
  expect(modal().querySelectorAll('.hs-device-choice')).toHaveLength(0);
  click('Back');
  click('Save layout');
  expect(saved()).toEqual(twoRooms);
  click('Kitchen');
  click('Replace');
  pick('Lamp');
  click('Save layout');
  expect(saved().rooms[1].pins).toEqual([
    expect.objectContaining({ registryId: 'replacement', u: pin.u, v: pin.v }),
  ]);
  expect(saved().rooms[1].pins[0].verified).toBeUndefined();
  expect(options.runLight).not.toHaveBeenCalled();
});

test.each(['cancel', 'approve', 'replaced'])(
  'moving a lamp between rooms rechecks its identity on confirmation (%s)',
  async (choice) => {
    setProject(twoRooms);
    let answer;
    const confirm = jest.spyOn(dialogs, 'showConfirm').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    openHome(options);
    click('Place devices');
    pick('Lamp');
    expect(confirm).toHaveBeenCalledWith(
      'Move device?',
      expect.stringContaining('Kitchen'),
      expect.any(Object)
    );
    if (choice === 'replaced') {
      state.setEntityRegistry([{ ...entityRow, id: 'different-lamp' }]);
      events['registries-updated']();
    }
    answer(choice !== 'cancel');
    await settle();
    expect(saved()).toEqual(twoRooms);
    if (choice !== 'approve') click('Back');
    click('Save layout');
    if (choice === 'approve') {
      expect(saved().rooms[0].pins).toEqual([
        expect.objectContaining({ id: pin.id, registryId: pin.registryId }),
      ]);
      expect(saved().rooms[0].pins[0].verified).toBeUndefined();
      expect(saved().rooms[1].pins).toBeUndefined();
    } else expect(saved()).toEqual(twoRooms);
    expect(options.runLight).not.toHaveBeenCalled();
    expect(options.flashLight).not.toHaveBeenCalled();
  }
);

test('a renamed window and its blind stay linked when another sensor reuses the old ID', () => {
  const win = {
    ...pin,
    id: 'binary_sensor.window',
    registryId: 'window',
    name: 'Window',
    mount: 'window',
  };
  const blind = {
    ...pin,
    id: 'cover.blind',
    registryId: 'blind',
    name: 'Blind',
    mount: 'window',
    windowId: win.id,
  };
  const next = 'binary_sensor.north';
  const states = [
    {
      entity_id: next,
      state: 'off',
      attributes: { friendly_name: 'Window', device_class: 'window' },
    },
    { entity_id: win.id, state: 'on', attributes: { friendly_name: 'Door', device_class: 'door' } },
    {
      entity_id: blind.id,
      state: 'open',
      attributes: { friendly_name: 'Blind', device_class: 'blind' },
    },
  ];
  state.setStates(Object.fromEntries(states.map((s) => [s.entity_id, s])));
  state.setEntityRegistry(
    states.map((s, i) => ({
      entity_id: s.entity_id,
      area_id: 'kitchen',
      id: ['window', 'door', 'blind'][i],
    }))
  );
  setProject({ ...emptyProject(), rooms: [{ ...room, pins: [win, blind] }] });
  openHome(options);
  click('Place devices');
  pick('Blind');
  expect(input('Link to window').value).toBe(next);
  click('Place automatically');
  click('Save layout');
  expect(saved().rooms[0].pins).toMatchObject([
    { id: next, registryId: 'window' },
    { id: blind.id, windowId: next },
    { id: win.id, registryId: 'door' },
  ]);
});
test('an unsupported light cannot flash and an unavailable device cannot be toggled or verified', () => {
  state.setStates({ [lamp.entity_id]: { ...lamp, attributes: { friendly_name: 'Lamp' } } });
  setProject({ ...emptyProject(), rooms: [room] });
  openHome(options);
  click('Place devices');
  expect(modal().textContent).not.toContain('Flash light');
  state.setEntityState(lamp);
  batch([{ entityId: lamp.entity_id, entity: lamp }]);
  expect(button('Flash light').disabled).toBe(false);
  const limited = { ...lamp, attributes: { friendly_name: 'Lamp', supported_features: 0 } };
  state.setEntityState(limited);
  batch([{ entityId: limited.entity_id, entity: limited }]);
  expect(modal().textContent).not.toContain('Flash light');
  const old = button('Toggle');
  state.setEntityState({ ...lamp, state: 'unavailable' });
  old.click();
  batch([{ entityId: lamp.entity_id, entity: state.STATES[lamp.entity_id] }]);
  expect(button('Mark verified').disabled).toBe(true);
  expect(button('Toggle').disabled).toBe(true);
  expect(options.runLight).not.toHaveBeenCalled();
  state.setEntityState(lamp);
  batch([{ entityId: lamp.entity_id, entity: lamp }]);
  expect(button('Toggle').disabled).toBe(false);
  click('Mark verified');
  click('Discard layout changes');
  expect(saved().rooms[0].pins).toBeUndefined();
});
test('new devices appear from the state feed, reconnect refreshes controls, and changed server scopes close the dialog', () => {
  setProject(savedModel);
  openHome(options);
  const plug = {
    entity_id: 'switch.plug',
    state: 'off',
    attributes: { friendly_name: 'New plug', device_class: 'outlet' },
  };
  state.setEntityState(plug);
  batch([{ entityId: plug.entity_id, entity: plug }]);
  expect(modal().textContent).toMatch(/unassigned device/i);
  connect('disconnected');
  expect(modal().querySelector('.hs-device').disabled).toBe(true);
  click('Retry');
  expect(options.retry).toHaveBeenCalledTimes(1);
  expect(modal().querySelector('.hs-device').disabled).toBe(false);
  state.deleteEntityState(plug.entity_id);
  batch([{ entityId: plug.entity_id, entity: null }]);
  expect(modal().textContent).not.toMatch(/unassigned device/i);
  state.setConfig({ homeAssistant: { url: 'https://another.example' } });
  modal().querySelector('.hs-device').click();
  expect(options.runLight).not.toHaveBeenCalled();
  events.snapshot();
  expect(modal()).toBeNull();
  expect(saved()).toEqual(savedModel);
});
test('a cold offline start keeps markers editable without losing their identity or enabling controls', () => {
  setProject(savedModel);
  state.setStates({});
  state.setEntityRegistry([]);
  online = 'disconnected';
  openHome(options);
  const marker = () => modal().querySelector('[data-device="light.lamp"]');
  expect(marker().getAttribute('aria-label')).toContain('Offline');
  expect(modal().querySelector('.hs-device')).toBeNull();
  click('Place devices');
  expect(modal().textContent).not.toContain('Flash light');
  change('X position (m)', '1.8');
  click('Save layout');
  expect(saved().rooms[0].pins).toEqual([{ ...pin, u: 0.45 }]);
  state.setStates({ [lamp.entity_id]: lamp });
  state.setEntityRegistry([{ ...entityRow, id: 'reused' }]);
  connect('connected');
  expect(marker().getAttribute('aria-label')).toContain('Missing device');
  expect(modal().querySelector('.hs-device')).toBeNull();
  state.setEntityRegistry([entityRow]);
  events['registries-updated']();
  expect(marker().getAttribute('aria-label')).toContain('Off');
  expect(modal().querySelector('.hs-device').disabled).toBe(false);
  expect(options.runLight).not.toHaveBeenCalled();
  expect(options.flashLight).not.toHaveBeenCalled();
});
test.each([
  [5, 6],
  [248, 248],
])(
  'a replacement scan at (%i, %i) respects plan bounds and keeps the layout until saved',
  async (x, z) => {
    const original = {
      ...savedModel,
      rooms: [
        {
          ...savedModel.rooms[0],
          points: [
            [x, z],
            [x + 2, z],
            [x + 2, z + 2],
            [x, z + 2],
          ],
          floorId: 'local:floor',
        },
      ],
      floors: [{ id: 'local:floor', name: 'Floor' }],
    };
    setProject(original);
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: jest.fn() });
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    URL.createObjectURL = jest.fn(() => 'blob:mock');
    URL.revokeObjectURL = jest.fn();
    const marks = [0, 90, 180, 270].map((alpha, time) => ({
      alpha,
      beta: 55,
      gamma: 0,
      time: time + 1,
    }));
    options.api.startRoomCapture = jest.fn(async () => ({
      id: 'capture',
      url: 'https://scan.invalid/#code',
      secure: true,
      address: '192.168.1.3',
      addresses: ['192.168.1.3'],
      expiresAt: Date.now() + 50000,
    }));
    options.api.readRoomCapture = async () => ({
      phase: 'received',
      video: { marks, type: 'video/mp4', data: new Uint8Array(11) },
    });
    openHome(options);
    click('Edit room');
    click('Rescan room');
    click('Scan with phone');
    await settle();
    expect(saved()).toEqual(original);
    click('Use outline');
    expect(saved()).toEqual(original);
    click('Save room');
    const next = saved().rooms[0];
    expect(next).toMatchObject({
      pins: [pin],
      floorId: 'local:floor',
      areaId: 'kitchen',
      name: 'Kitchen',
    });
    expect(next.points).not.toEqual(original.rooms[0].points);
    const side = 1.5 * Math.SQRT2 * Math.tan((55 * Math.PI) / 180);
    expect(Math.min(...next.points.map(([px]) => px))).toBeCloseTo(Math.min(x, 250 - side));
    expect(Math.min(...next.points.map(([, pz]) => pz))).toBeCloseTo(Math.min(z, 250 - side));
    expect(saved().rooms).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  }
);
test('a damaged layout is protected and clearing requires explicit confirmation', async () => {
  localStorage.setItem(key, 'broken');
  openHome(options);
  expect(modal().textContent).toContain('could not be read');
  click('Manage home');
  jest.spyOn(dialogs, 'showConfirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  click('Clear 3D Home');
  await settle();
  expect(localStorage.getItem(key)).toBe('broken');
  click('Clear 3D Home');
  await settle();
  expect(saved()).toBeNull();
  expect(modal().textContent).toContain('Capture a room');
});
test('the capture screen confirms a completed installation once', async () => {
  const controller = new AbortController();
  const container = document.createElement('div');
  let ready = false;
  const api = {
    roomEngineStatus: async () => ({ ready, supported: true, bytes: 42384971 }),
    installRoomEngine: async () => {
      ready = true;
    },
  };
  enginePanel({ api, signal: controller.signal, container });
  await settle();
  click('Install video matching', container);
  await settle();
  expect(container.textContent).toContain('Installed.');
  controller.abort();
  const reopened = new AbortController();
  enginePanel({ api, signal: reopened.signal, container });
  await settle();
  expect(container.textContent).toBe('');
  reopened.abort();
});
test('installing is opt-in and the same clip resumes only when the runtime is ready', async () => {
  jest.useFakeTimers();
  const status = { ready: false, supported: true, received: 0, bytes: 42384971, installing: false };
  const controller = new AbortController(),
    container = document.createElement('div');
  const api = {
    roomEngineStatus: jest.fn(async () => ({ ...status })),
    installRoomEngine: jest.fn(async () => {
      status.installing = true;
    }),
  };
  const onReady = jest.fn();
  enginePanel({ api, signal: controller.signal, container, onReady });
  await jest.advanceTimersByTimeAsync(0);
  expect(api.installRoomEngine).not.toHaveBeenCalled();
  expect(container.textContent).toContain('43 MB');
  click('Install video matching', container);
  await jest.advanceTimersByTimeAsync(0);
  expect(container.querySelector('progress')).toBeTruthy();
  expect(onReady).not.toHaveBeenCalled();
  status.ready = true;
  status.installing = false;
  await jest.advanceTimersByTimeAsync(500);
  expect(onReady).toHaveBeenCalledTimes(1);
  controller.abort();
  await jest.advanceTimersByTimeAsync(2000);
  expect(onReady).toHaveBeenCalledTimes(1);
});

test('Escape and Close keep room and placement drafts isolated until resume, save or discard', async () => {
  openHome(options);
  click('Draw room');
  const name = input('Room name');
  name.value = 'Workshop';
  name.dispatchEvent(new Event('input'));
  change('Width (m)', '5');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  expect(modal()).toBeNull();
  expect(saved()).toBeNull();
  openHome(options);
  click('Resume');
  expect(input('Room name').value).toBe('Workshop');
  expect(input('Width (m)').value).toBe('5');
  click('Save room');
  const original = saved();
  click('Place devices');
  click('Place automatically');
  change('Mount', 'floor');
  click('Close');
  expect(saved()).toEqual(original);
  openHome(options);
  click('Resume');
  expect(input('Mount').value).toBe('floor');
  click('Save layout');
  expect(saved().rooms[0].pins[0].mount).toBe('floor');
  expect(options.runLight).not.toHaveBeenCalled();
  click('Edit room');
  change('Room name', 'Not committed');
  click('Close');
  openHome(options);
  click('Discard');
  click('Close');
  openHome(options);
  expect(modal().querySelector('.hs-recovery')).toBeNull();
  expect(saved().rooms[0].name).toBe('Workshop');
});

test('import preview distinguishes confirmed, ambiguous and missing links and asks before enabling controls', async () => {
  const second = { ...lamp, entity_id: 'light.hall' };
  state.setStates({ [lamp.entity_id]: lamp, [second.entity_id]: second });
  state.setEntityRegistry([
    entityRow,
    { ...entityRow, entity_id: second.entity_id, id: 'hall-registry' },
  ]);
  const restored = {
    ...savedModel,
    rooms: [
      {
        ...room,
        pins: [
          { ...pin, name: 'Old home lamp', registryId: undefined },
          { ...pin, id: 'light.old_hall', registryId: 'hall-registry' },
          { ...pin, id: 'light.stale', registryId: 'missing' },
        ],
      },
    ],
  };
  const confirm = jest.spyOn(dialogs, 'showConfirm').mockResolvedValue(true);
  openHome(options);
  click('Manage home');
  const file = modal().querySelector('input[type=file]');
  Object.defineProperty(file, 'files', {
    value: [{ size: 200, text: async () => serializeProject(restored) }],
  });
  file.dispatchEvent(new Event('change'));
  await settle();
  const preview = confirm.mock.calls[0][1].textContent;
  for (const kind of ['Confirmed', 'Ambiguous', 'Missing'])
    expect(preview).toContain(kind + ' links · 1');
  let [ambiguous, exact] = saved().rooms[0].pins;
  expect(ambiguous.unconfirmed).toBe(true);
  expect(ambiguous.verified).toBeUndefined();
  expect(exact).toMatchObject({ id: 'light.hall', registryId: 'hall-registry', verified: true });
  expect(modal().querySelectorAll('.hs-device')).toHaveLength(1);
  click('Review link');
  expect(modal().textContent).toContain('Old home lamp');
  expect(modal().querySelector('.hs-place-form').textContent).not.toContain('Toggle');
  confirm.mockResolvedValueOnce(false);
  click('Confirm link');
  await settle();
  expect(button('Confirm link')).toBeTruthy();
  click('Confirm link');
  await settle();
  click('Save layout');
  ambiguous = saved().rooms[0].pins[0];
  expect(ambiguous.unconfirmed).toBeUndefined();
  expect(ambiguous.registryId).toBe('original');
  expect(ambiguous.verified).toBeUndefined();
  expect(modal().querySelectorAll('.hs-device')).toHaveLength(2);
  expect(options.runLight).not.toHaveBeenCalled();
  expect(options.openControls).not.toHaveBeenCalled();
});

test('a closed rescan only recovers geometry, with a warning before losing the phone video', async () => {
  setProject(savedModel);
  const original = saved();
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: jest.fn() });
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  URL.createObjectURL = jest.fn(() => 'blob:private-video');
  URL.revokeObjectURL = jest.fn();
  const marks = [0, 90, 180, 270].map((alpha, time) => ({ alpha, beta: 55, gamma: 0, time }));
  options.api.startRoomCapture = async () => ({
    id: 'capture',
    url: 'https://scan.invalid/#code',
    secure: true,
    address: '192.168.1.3',
    addresses: ['192.168.1.3'],
    expiresAt: Date.now() + 50000,
  });
  options.api.readRoomCapture = async () => ({
    phase: 'received',
    video: { marks, lens: 1.35, type: 'video/mp4', data: new Uint8Array(18) },
  });
  const confirm = jest
    .spyOn(dialogs, 'showConfirm')
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  openHome(options);
  click('Edit room');
  click('Rescan room');
  click('Scan with phone');
  await settle();
  expect(input('Lens height (m)').value).toBe('1.35');
  click('Close');
  await settle();
  expect(confirm.mock.calls[0][1]).toContain('Download');
  expect(modal()).toBeTruthy();
  click('Close');
  await settle();
  expect(saved()).toEqual(original);
  expect(JSON.stringify(localStorage)).not.toMatch(/blob:|alpha|gamma|video\/mp4|marks|cloud/);
  openHome(options);
  click('Resume');
  expect(modal().querySelector('video')).toBeNull();
  expect(button('Use outline')).toBeTruthy();
  click('Cancel');
  expect(saved()).toEqual(original);
  delete URL.createObjectURL;
  delete URL.revokeObjectURL;
});

test('chooses ambient temperature explicitly and follows its registry ID through reordering, rename and outage', () => {
  const air = {
    entity_id: 'sensor.air',
    state: '21',
    attributes: {
      friendly_name: 'Kitchen air',
      device_class: 'temperature',
      unit_of_measurement: '°C',
    },
  };
  const fridge = {
    ...air,
    entity_id: 'sensor.fridge',
    state: '3.1',
    attributes: { ...air.attributes, friendly_name: 'Fridge' },
  };
  state.setStates({ [fridge.entity_id]: fridge, [air.entity_id]: air });
  state.setEntityRegistry(
    [fridge, air].map((e) => ({ id: e.entity_id, entity_id: e.entity_id, area_id: 'kitchen' }))
  );
  setProject({ ...emptyProject(), rooms: [room] });
  openHome(options);
  const reading = () => modal().querySelector('.hs-glance').textContent;
  expect(reading()).not.toContain('3.1');
  change('Temperature source', air.entity_id);
  expect(reading()).toMatch(/21.*Kitchen air/);
  expect(saved().rooms[0].ambient.registryId).toBe('sensor.air');
  click('Close');
  const renamed = { ...air, entity_id: 'sensor.renamed' };
  state.setStates({ [renamed.entity_id]: renamed, [fridge.entity_id]: fridge });
  state.setEntityRegistry([
    { entity_id: renamed.entity_id, id: air.entity_id, area_id: 'kitchen' },
    { entity_id: fridge.entity_id, id: fridge.entity_id, area_id: 'kitchen' },
  ]);
  openHome(options);
  expect(input('Temperature source').value).toBe('sensor.renamed');
  expect(reading()).toMatch(/21.*Kitchen air/);
  const offline = { ...renamed, state: 'unavailable' };
  state.setEntityState(offline);
  batch([{ entityId: offline.entity_id, entity: offline }]);
  expect(reading()).toContain('Unavailable');
  expect(reading()).not.toContain('3.1');
  state.deleteEntityState(offline.entity_id);
  batch([{ entityId: offline.entity_id, entity: null }]);
  expect(reading()).toContain('Unavailable');
  change('Temperature source', 'sensor.fridge');
  expect(reading()).toMatch(/3.1.*Fridge/);
});

test('cross-floor alerts respect registry visibility, link to a room, clear live and restore the pinned shortcut and plan', () => {
  const eventsInKitchen = [
    ['binary_sensor.leak', 'Sink leak', 'moisture', 'on'],
    ['lock.rear', 'Rear lock', null, 'unlocked'],
    ['alarm_control_panel.home', 'House alarm', null, 'triggered'],
    ['binary_sensor.hidden', 'Private smoke', 'smoke', 'on'],
  ].map(([entity_id, friendly_name, device_class, value]) => ({
    entity_id,
    state: value,
    attributes: { friendly_name, device_class },
  }));
  state.setStates(Object.fromEntries(eventsInKitchen.map((d) => [d.entity_id, d])));
  state.setDeviceRegistry([{ id: 'kitchen_device', area_id: 'kitchen' }]);
  state.setEntityRegistry(
    eventsInKitchen.map(({ entity_id }, i) => ({
      id: 'r' + i,
      entity_id,
      device_id: 'kitchen_device',
      hidden_by: i === 3 ? 'user' : null,
      entity_category: i === 0 ? 'diagnostic' : null,
    }))
  );
  setProject({
    ...emptyProject(),
    rooms: [room, { ...room, areaId: '', floorId: 'upper', name: 'Study' }],
    floors: [{ id: 'upper', name: 'Upstairs' }],
  });
  openHome(options);
  change('Floor', 'upper');
  click('Pin floor');
  click('Floor plan');
  click('Close');
  openHome(options);
  expect(input('Floor').value).toBe('upper');
  expect(modal().querySelector('.hs-plan')).toBeTruthy();
  const panel = () => modal().querySelector('.hs-attention');
  expect(panel().textContent).toContain('Sink leak');
  expect(panel().textContent).toContain('Rear lock');
  expect(panel().textContent).toContain('House alarm');
  expect(panel().textContent).not.toContain('Private smoke');
  panel().querySelector('[data-attention="alarms"]').click();
  expect(modal().querySelector('.hs-summary').textContent).toContain('Kitchen');
  expect(options.openControls).not.toHaveBeenCalled();
  click('Go to Upstairs');
  expect(input('Floor').value).toBe('upper');
  const changes = eventsInKitchen.map((d, i) => {
    const entity = { ...d, state: ['off', 'locked', 'disarmed', 'off'][i] };
    state.setEntityState(entity);
    return { entity, entityId: d.entity_id };
  });
  batch(changes);
  expect(panel().hidden).toBe(true);
  expect(panel().textContent).toBe('');
  expect(saved().rooms[0]).toEqual(room);
});

test('cluster opens a chooser and every entity stays searchable at the 128-marker cap', () => {
  const entities = {},
    registry = [];
  for (let i = 0; i < 129; i++) {
    const id = 'sensor.probe_' + i;
    entities[id] = { entity_id: id, state: '20', attributes: { friendly_name: 'Probe ' + i } };
    registry.push({
      id: 'r' + i,
      entity_id: id,
      device_id: 'dev' + Math.floor(i / 4),
      area_id: 'kitchen',
    });
  }
  state.setStates(entities);
  state.setEntityRegistry(registry);
  setProject({ ...emptyProject(), rooms: [room] });
  openHome(options);
  click('Place devices');
  click('Place automatically');
  expect(modal().textContent).toContain('1 unplaced at the marker limit');
  const find = (text) => {
    const search = input('Search devices');
    search.value = text;
    search.dispatchEvent(new Event('input'));
  };
  find('probe_128');
  expect(modal().querySelectorAll('.hs-device-choice')).toHaveLength(1);
  find('');
  click('Save layout');
  const pins = saved().rooms[0].pins;
  expect(pins).toHaveLength(128);
  const anchors = new Map();
  for (const pin of pins) {
    const hardware = registry.find((r) => r.entity_id === pin.id).device_id;
    const xy = pin.u + ',' + pin.v;
    if (anchors.has(hardware)) expect(xy).toBe(anchors.get(hardware));
    else anchors.set(hardware, xy);
  }
  expect(anchors.size).toBe(32);
  expect(new Set(anchors.values()).size).toBe(32);
  expect(modal().querySelectorAll('.hs-physical')).toHaveLength(32);
  const cluster = modal().querySelector('[data-cluster]');
  cluster.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(modal().querySelector('.hs-chooser').hidden).toBe(false);
  expect(options.openControls).not.toHaveBeenCalled();
  expect(options.runLight).not.toHaveBeenCalled();
  expect(modal().querySelectorAll('.hs-chooser button').length).toBeGreaterThan(2);
  click('Back');
  change('Filter', 'lights');
  expect(modal().querySelectorAll('.hs-device-row')).toHaveLength(0);
  change('Filter', 'sensors');
  expect(modal().querySelectorAll('.hs-device-row')).toHaveLength(129);
  find('probe_128');
  expect(modal().querySelector('.hs-device-row').textContent).toContain('Probe 128');
  expect(modal().querySelectorAll('.hs-device-row')).toHaveLength(1);
});

test('an explicit live test survives discarding placement and the live readout follows the feed', async () => {
  setProject(savedModel);
  openHome(options);
  click('Place devices');
  change('Mount', 'wall');
  click('Verified');
  expect(options.runLight).not.toHaveBeenCalled();
  const panel = modal().querySelector('.hs-test');
  expect(panel.open).toBe(false);
  expect(panel.textContent).toContain('Lamp · light.lamp');
  panel.open = true;
  click('Toggle');
  await settle();
  expect(options.runLight).toHaveBeenCalledTimes(1);
  const next = { ...lamp, state: 'on' };
  state.setEntityState(next);
  batch([{ entityId: next.entity_id, entity: next }]);
  expect(modal().querySelector('.hs-place-form .hs-reading').textContent).toBe('On');
  expect(panel.querySelector('[role=status]').textContent).toBe('On');
  click('Discard layout changes');
  expect(saved()).toEqual(savedModel);
  expect(modal().querySelector('.hs-device').getAttribute('aria-pressed')).toBe('true');
});

test('displaced markers need review without changing registry identity or sending a command', () => {
  const original = { ...room, points: rectangle(5, 4), pins: [{ ...pin, u: 0.85, v: 0.82 }] };
  setProject({ ...emptyProject(), rooms: [original] });
  openHome(options);
  click('Edit room');
  click('L shape');
  expect(modal().querySelectorAll('[data-shift]')).toHaveLength(1);
  expect(modal().textContent).toContain('1.28');
  expect(saved().rooms[0].pins[0].verified).toBe(true);
  click('Save room');
  expect(saved().rooms[0].pins[0]).toMatchObject({
    registryId: 'original',
    reviewPosition: true,
    u: 0.85,
    v: 0.5,
  });
  expect(saved().rooms[0].pins[0].verified).toBeFalsy();
  click('Check position');
  expect(modal().textContent).toContain('The room shape changed.');
  click('Mark verified');
  click('Save layout');
  click('Edit room');
  change('X position (m)', '8');
  click('Turn room');
  expect(modal().querySelectorAll('[data-shift]')).toHaveLength(0);
  click('Save room');
  expect(saved().rooms[0].pins[0]).toMatchObject({ registryId: 'original', verified: true });
  expect(saved().rooms[0].pins[0].reviewPosition).toBeUndefined();
  expect(options.runLight).not.toHaveBeenCalled();
});

test('two doorway anchors align across a shared wall with no sensor and no collision upstairs', () => {
  const { anchor } = require('../../src/home-scan/layout.js');
  const adjacent = {
    ...room,
    areaId: '',
    name: 'Hall',
    points: room.points.map(([x, z]) => [x + 4.1, z]),
    doors: [{ edge: 3, fraction: 0.75 }],
  };
  const upstairs = { ...room, areaId: '', name: 'Office', floorId: 'local:upper' };
  setProject({
    ...emptyProject(),
    rooms: [room, adjacent, upstairs],
    floors: [{ id: 'local:upper', name: 'Upstairs' }],
  });
  openHome(options);
  click('Edit room');
  change('Doorway wall', '1');
  change('Distance from first corner (m)', '0.75');
  click('Add doorway');
  expect(modal().querySelectorAll('[data-door]')).toHaveLength(2);
  change('Align by', '0-0');
  click('Preview join');
  expect(saved().rooms[0].doors).toBeUndefined();
  click('Apply join');
  expect(button('Save room').disabled).toBe(false);
  click('Save room');
  const [a, b] = saved().rooms;
  const [x, z] = anchor(a.points, a.doors[0]);
  const [u, v] = anchor(b.points, b.doors[0]);
  expect(x).toBeCloseTo(u);
  expect(z).toBeCloseTo(v);
  expect(x).toBeCloseTo(4.1);
  expect(z).toBeCloseTo(0.75);
  expect(a.pins?.length || 0).toBe(0);
  expect(options.runLight).not.toHaveBeenCalled();
});

test('processing offers a download and guards a phone-only video even when decoding fails', async () => {
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: jest.fn() });
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  jest
    .spyOn(require('../../src/home-scan/video.js'), 'openVideo')
    .mockRejectedValue(new Error('video'));
  URL.createObjectURL = jest.fn(() => 'blob:only-video');
  URL.revokeObjectURL = jest.fn();
  options.api.startRoomCapture = async () => ({
    id: 'capture',
    url: 'https://scan.invalid/#code',
    secure: true,
    address: '192.168.1.3',
    addresses: ['192.168.1.3'],
    expiresAt: Date.now() + 50000,
  });
  options.api.readRoomCapture = async () => ({
    phase: 'received',
    video: { marks: [], type: 'video/mp4', data: new Uint8Array(18) },
  });
  const confirm = jest
    .spyOn(dialogs, 'showConfirm')
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  openHome(options);
  click('Scan with phone');
  await settle();
  expect(button('Download video only')).toBeTruthy();
  click('Cancel');
  await settle();
  expect(confirm.mock.calls[0][1]).toContain('Download');
  expect(button('Download video only')).toBeTruthy();
  click('Draw room');
  await settle();
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(input('Width (m)')).toBeTruthy();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:only-video');
  expect(JSON.stringify(localStorage)).not.toContain('blob:only-video');
  delete URL.createObjectURL;
  delete URL.revokeObjectURL;
});
