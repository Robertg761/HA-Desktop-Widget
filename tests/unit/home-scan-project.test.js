const {
  emptyProject,
  projectData,
  parseProject,
  serializeProject,
  projectStore,
  replaceRoom,
  MAX_PINS,
  PROJECT_LIMIT,
} = require('../../src/home-scan/project.js');
const { rectangle, translate, roomKey, MAX_ROOMS } = require('../../src/home-scan/geometry.js');
const {
  suggestPin,
  movePin,
  rotatePins,
  adjustedPins,
  anchored,
  bindWindows,
  inside,
  nearestWall,
  roomCenter,
} = require('../../src/home-scan/position.js');
const {
  activeRoom,
  discover,
  inventory,
  deviceKind,
  resolvePin,
  assignPin,
  removeDevice,
  suggestLayout,
} = require('../../src/home-scan/devices.js');
const {
  tenEntityHome,
  houseWithoutRooms,
  largeHouse,
  statesById,
} = require('../fixtures/starter-homes.js');
const room = { name: 'Living room', areaId: 'living_room', height: 2.6, points: rectangle(4, 3) };
const other = { ...room, name: 'Bedroom', areaId: 'bedroom', points: translate(room.points, 5, 0) };
const project = { ...emptyProject(), rooms: [room, other] };
const light = {
  id: 'light.living_room_light',
  name: 'Lamp',
  kind: 'light',
  registryId: 'stable-id',
};
const pin = suggestPin(room, light);
const key = roomKey({
  homeAssistant: { url: 'https://user:password@home.local:8123/ha/?secret=omit' },
});
const example = { ...project, rooms: [{ ...room, pins: [pin] }, other] };
function fromFixture(home) {
  return {
    STATES: statesById(home),
    AREAS: Object.fromEntries(home.areas.map((area) => [area.area_id, area])),
    ENTITY_REGISTRY: home.entities,
    DEVICE_REGISTRY: home.devices,
  };
}
afterEach(() => localStorage.clear());

test('migrates an existing v1 layout and round-trips only geometry, preferences and links', () => {
  const legacy = { version: 1, rooms: [{ ...room, video: 'private', pins: [pin] }] };
  expect(parseProject(JSON.stringify(legacy))).toEqual({ ...emptyProject(), rooms: [room] });
  const linked = replaceRoom(
    { ...example, pending: 'living_room', skipped: ['kitchen', 'living_room'] },
    0,
    {
      ...room,
      floorId: 'ha:lower',
      pins: [{ ...pin, verified: true, entity: { token: 'private' }, image: 'private' }],
      session: 'private',
    },
    { id: 'ha:lower', name: 'Downstairs', other: 'private' }
  );
  const json = serializeProject({ ...linked, token: 'private', CONFIG: { key: 'private' } });
  expect(json).not.toContain('private');
  expect(parseProject(json)).toEqual({
    ...example,
    rooms: [{ ...room, floorId: 'ha:lower', pins: [{ ...pin, verified: true }] }, other],
    floors: [{ id: 'ha:lower', name: 'Downstairs' }],
    skipped: ['kitchen'],
  });
  expect(key).toBe('3d-home:https://home.local:8123/ha');
});

test.each([
  { version: 3 },
  { pending: 10 },
  { skipped: ['a', 'a'] },
  { rooms: Array(MAX_ROOMS + 1).fill(room) },
  {
    floors: [
      { name: 'duplicate', id: 'one' },
      { name: 'same', id: 'one' },
    ],
  },
  { rooms: [{ ...room, floorId: 'unknown' }] },
  { rooms: [{ ...room, pins: [pin, pin] }] },
  {
    rooms: [
      room,
      {
        ...room,
        points: [
          [1, 1],
          [3, 3],
          [3, 1],
          [1, 3],
        ],
      },
    ],
  },
  { rooms: [{ ...room, pins: [pin], hidden: [pin.id] }] },
  {
    rooms: [
      { ...room, pins: [pin] },
      { ...other, pins: [{ ...pin, id: 'light.other' }] },
    ],
  },
  {
    rooms: [
      { ...room, pins: [{ ...pin, id: 'cover.shades', windowId: 'binary_sensor.nonexistent' }] },
    ],
  },
])('rejects the whole backup when part of it is invalid %#', (bad) => {
  expect(() => projectData({ ...example, ...bad })).toThrow();
});
test.each([
  { name: '\n' },
  { id: 'light.xxx/../../bad' },
  { u: -0.1 },
  { v: 1.2 },
  { height: NaN },
  { angle: 361 },
  { mount: 'untrusted' },
  { verified: 'yes' },
  { windowId: 'light.x' },
])('rejects invalid saved pins %#', (bad) => {
  expect(() =>
    projectData({ ...example, rooms: [{ ...room, pins: [{ ...pin, ...bad }] }] })
  ).toThrow();
});
test('rejects oversized and truncated backups before replacing anything', () => {
  expect(() => parseProject(' '.repeat(PROJECT_LIMIT + 1))).toThrow();
  expect(() => parseProject('{"version":')).toThrow();
  expect(() =>
    projectData({ ...example, rooms: [{ ...room, pins: Array(MAX_PINS + 1).fill(pin) }] })
  ).toThrow();
});
test('changed addresses and restores remain isolated and undoable, clearing targets only this address', () => {
  const first = projectStore(localStorage, key);
  first.load();
  first.write(example);
  const second = projectStore(localStorage, '3d-home:https://second.local');
  expect(second.load()).toEqual(emptyProject());
  expect(second.copies()).toEqual([{ previous: false, host: 'home.local:8123', project: example }]);
  second.write(project);
  second.write(example, true);
  expect(second.copies().find((c) => c.previous).project).toEqual(project);
  second.clear();
  expect(second.copies()).toHaveLength(1);
  expect(second.load()).toEqual(emptyProject());
  expect(first.load()).toEqual(example);
});
test.each([true, false])(
  'a failed restore preserves the existing layout and undo history (earlier restore: %s)',
  (hasPrevious) => {
    const store = projectStore(localStorage, key);
    store.load();
    if (hasPrevious) store.write(project);
    store.write(example, hasPrevious);
    const before = store.copies();
    const write = Storage.prototype.setItem;
    const fail = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (name, value) {
        if (name === key) throw new DOMException('Full', 'QuotaExceededError');
        write.call(this, name, value);
      });
    try {
      expect(() => store.write(emptyProject(), true)).toThrow('Full');
      expect(store.load()).toEqual(example);
      expect(store.copies()).toEqual(before);
    } finally {
      fail.mockRestore();
    }
    store.write(project, true);
    expect(store.copies().find((copy) => copy.previous).project).toEqual(example);
  }
);

test('restoring over a damaged layout keeps the last readable recovery copy', () => {
  const store = projectStore(localStorage, key);
  store.load();
  store.write(example);
  store.write(project, true);
  localStorage.setItem(key, 'truncated');
  store.load();
  expect(store.damaged()).toBe(true);
  store.write(emptyProject(), true);
  expect(store.load()).toEqual(emptyProject());
  expect(store.copies()).toEqual([{ previous: true, host: '', project: example }]);
});

test('does not overwrite damaged storage, external edits or an unreadable profile', () => {
  const store = projectStore(localStorage, key);
  localStorage.setItem(key, 'broken');
  expect(store.load()).toEqual(emptyProject());
  expect(store.damaged()).toBe(true);
  expect(() => store.write(project)).toThrow();
  expect(localStorage.getItem(key)).toBe('broken');
  store.write(example, true);
  expect(store.damaged()).toBe(false);
  const other = projectStore(localStorage, key);
  other.load();
  other.write(project);
  expect(() => store.write(emptyProject(), true)).toThrow();
  expect(() => store.clear()).toThrow();
  expect(store.load()).toEqual(project);
  const blocked = projectStore(undefined, key);
  expect(blocked.load()).toEqual(emptyProject());
  expect(() => blocked.write(example)).toThrow();
});

test('a home with no areas or registry access can place individual devices without guessing', () => {
  const state = fromFixture(houseWithoutRooms());
  expect(Object.keys(state.STATES)).toHaveLength(114);
  const catalog = discover({ STATES: state.STATES }, project);
  expect(catalog.areas).toEqual([]);
  expect(catalog.devices).toHaveLength(111);
  expect(catalog.devices.every((d) => d.unassigned)).toBe(true);
  const device = catalog.devices.find((d) => d.kind === 'climate');
  const placed = assignPin(project, 0, suggestPin(room, device));
  const links = inventory(placed, catalog);
  expect(links.assigned[0]).toEqual([expect.objectContaining({ id: device.id })]);
  expect(links.loose).toHaveLength(110);
  expect(project.rooms[0].pins).toBeUndefined();
});
test('walks the full 595 entity home without discarding areas or double-counting entities', () => {
  const state = fromFixture(largeHouse({ rooms: true }));
  const catalog = discover(state, project);
  expect(catalog.devices).toHaveLength(595);
  expect(catalog.areas).toHaveLength(30);
  const model = {
    ...emptyProject(),
    rooms: catalog.areas.map((a) => ({ ...room, name: a.name, areaId: a.id })),
  };
  const links = inventory(model, catalog);
  expect(links.assigned.flat()).toHaveLength(595);
  expect(links.loose).toHaveLength(0);
  const mapped = {
    ...model,
    rooms: model.rooms.map((r, i) => suggestLayout(r, links.assigned[i], MAX_PINS)),
  };
  expect(parseProject(serializeProject(mapped)).rooms.flatMap((r) => r.pins)).toHaveLength(595);
});
test('follows parent device areas, direct overrides and floors, hiding disabled, diagnostic and hidden entities', () => {
  const home = fromFixture(tenEntityHome());
  const [first, second, third, fourth, fifth] = home.ENTITY_REGISTRY;
  first.area_id = 'living_room';
  second.disabled_by = 'integration';
  third.hidden_by = 'user';
  fourth.entity_category = 'diagnostic';
  const tv = home.DEVICE_REGISTRY.find((d) => d.id === fifth.device_id);
  tv.area_id = null;
  tv.parent_device_id = first.device_id;
  home.FLOORS = { lower: { name: 'Lower', floor_id: 'lower', level: 0 } };
  home.AREAS.bedroom.floor_id = 'lower';
  const c = discover(home, project);
  expect(c.byId.get(first.entity_id).areaId).toBe('living_room');
  expect(c.byId.get(fifth.entity_id).areaId).toBe('bedroom');
  expect(c.devices).toHaveLength(7);
  expect(c.areas.find((a) => a.id === 'bedroom')).toMatchObject({
    label: 'Bedroom · Lower',
    floorId: 'ha:lower',
  });
  expect(c.byId.get('binary_sensor.front_door').unassigned).toBe(true);
});
test('moving, hiding and replacing are local overrides and preserve the marker position', () => {
  const home = fromFixture(tenEntityHome());
  const before = JSON.stringify(home);
  const c = discover(home, project);
  const lamp = c.byId.get(light.id);
  const moved = assignPin(project, 1, suggestPin(other, lamp));
  const links = inventory(moved, c);
  expect(links.claimed.get(lamp.id)).toBe(1);
  expect(links.assigned[0].some((d) => d.id === lamp.id)).toBe(false);
  const replacement = { ...moved.rooms[1].pins[0], id: 'light.bedside_lamp' };
  const next = assignPin(moved, 1, replacement, lamp.id);
  expect(next.rooms[1].pins).toEqual([replacement]);
  expect(next.rooms[1].hidden).toContain(lamp.id);
  expect(removeDevice(next.rooms[1], replacement)).toMatchObject({
    pins: [],
    hidden: expect.arrayContaining([replacement.id]),
  });
  expect(JSON.stringify(home)).toBe(before);
});
test('registry identity follows a rename and does not act on an old name given to another device', () => {
  const home = fromFixture(tenEntityHome());
  const row = home.ENTITY_REGISTRY.find((d) => d.entity_id === light.id);
  row.id = 'replacement';
  expect(resolvePin(pin, discover(home, example))).toBeUndefined();
  expect(inventory(example, discover(home, example)).assigned[0][0].missing).toBe(true);
  home.ENTITY_REGISTRY.find((d) => d.entity_id === 'light.bedside_lamp').id = light.registryId;
  const c = discover(home, example);
  expect(resolvePin(pin, c)?.id).toBe('light.bedside_lamp');
  expect(inventory(example, c).claimed.get('light.bedside_lamp')).toBe(0);
  expect(resolvePin(pin, discover({ STATES: home.STATES }, example))).toBeUndefined();
});

test('two lights can swap IDs across rooms without swapping positions or verification', () => {
  const second = { ...pin, id: 'light.bedside_lamp', registryId: 'second', u: 0.1 };
  const original = {
    ...project,
    rooms: [
      { ...room, pins: [{ ...pin, verified: true }], hidden: [second.id] },
      { ...other, pins: [second] },
    ],
  };
  const home = fromFixture(tenEntityHome());
  home.ENTITY_REGISTRY.find((d) => d.entity_id === light.id).id = second.registryId;
  home.ENTITY_REGISTRY.find((d) => d.entity_id === second.id).id = pin.registryId;
  const c = discover(home, original);
  const links = inventory(original, c);
  const saved = parseProject(serializeProject(links.project));
  expect(saved.rooms[0].pins[0]).toMatchObject({
    ...pin,
    id: second.id,
    name: c.byId.get(second.id).name,
    verified: true,
  });
  expect(saved.rooms[0].hidden).toBeUndefined();
  expect(saved.rooms[1].pins[0]).toMatchObject({
    ...second,
    id: pin.id,
    name: c.byId.get(pin.id).name,
  });
  expect(original.rooms[0].pins[0].id).toBe(pin.id);
  expect(inventory(saved, c).renamed.size).toBe(0);
});

test('a rename into a missing link reserves both markers rather than operating the wrong one', () => {
  const second = { ...pin, id: 'light.bedside_lamp', registryId: 'missing', u: 0.1 };
  const original = { ...example, rooms: [example.rooms[0], { ...other, pins: [second] }] };
  const home = fromFixture(tenEntityHome());
  home.ENTITY_REGISTRY.find((d) => d.entity_id === second.id).id = pin.registryId;
  const c = discover(home, original);
  const links = inventory(original, c);
  expect(links.assigned[0][0]).toMatchObject({ missing: true, id: pin.id });
  expect(links.assigned[1][0]).toMatchObject({ missing: true, id: second.id });
  expect(links.blocked.has(second.id)).toBe(true);
  expect(links.project).toBe(original);
  const repaired = {
    ...original,
    rooms: [original.rooms[0], removeDevice(original.rooms[1], second)],
  };
  expect(inventory(repaired, c).assigned[0][0]).toMatchObject({
    id: second.id,
    registryId: pin.registryId,
  });
});
test.each([
  ['light', '', 'light', 'ceiling'],
  ['fan', '', 'fan', 'ceiling'],
  ['media_player', 'tv', 'media_player', 'wall'],
  ['switch', 'outlet', 'plug', 'wall'],
  ['camera', '', 'camera', 'wall'],
  ['climate', '', 'climate', 'wall'],
  ['binary_sensor', 'motion', 'motion', 'wall'],
  ['binary_sensor', 'door', 'door', 'wall'],
  ['cover', 'garage', 'door', 'wall'],
  ['cover', 'shade', 'blind', 'window'],
  ['binary_sensor', 'window', 'window', 'window'],
  ['vacuum', '', 'vacuum', 'floor'],
])('uses realistic mounts for %s %s', (domain, device_class, kind, mount) => {
  const id = domain + '.device';
  expect(deviceKind({ entity_id: id, attributes: { device_class } })).toBe(kind);
  const suggested = suggestPin(room, { id, kind, name: 'Device' });
  expect(suggested.mount).toBe(mount);
  const at = anchored(room, suggested);
  if (mount === 'wall' || mount === 'window') expect(at.wall.gap).toBeCloseTo(0);
  if (mount === 'ceiling') expect(at.height).toBeCloseTo(room.height);
  if (mount === 'floor') expect(at.height).toBe(0);
  if (kind === 'plug') expect(at.height).toBeCloseTo(0.3);
  if (kind === 'motion' || kind === 'camera') expect(suggested.angle).toBe(180);
});
test('constrains markers to concave rooms, including after translation, scaling and rotation', () => {
  const polygon = [
    [0, 0],
    [5, 0],
    [5, 1],
    [1, 1],
    [1, 4],
    [0, 4],
  ];
  const concave = { ...room, points: polygon };
  expect(inside(polygon, roomCenter(polygon))).toBe(true);
  expect(anchored(concave, movePin(concave, pin, [4, 3])).point).toEqual([4, 1]);
  expect(nearestWall(room.points, [9, -1]).point).toEqual([4, 0]);
  const shifted = movePin(room, pin, [1, 1.5]);
  const rotated = rotatePins([shifted], 1)[0];
  expect(rotated).toMatchObject({ u: 0.5, v: 0.25, angle: 90 });
  expect(rotatePins([rotated], 3)[0]).toEqual(shifted);
  expect(anchored({ ...other, points: translate(rectangle(6, 8), 10, 10) }, rotated).point).toEqual(
    [13, 12]
  );
});
test('blinds follow their linked window and detach when it is removed', () => {
  const win = { ...pin, id: 'binary_sensor.window', mount: 'window', u: 0.24, v: 0, height: 1.3 };
  const shade = { ...pin, id: 'cover.blind', registryId: 'shade', windowId: win.id };
  const devices = new Map([
    [win.id, { kind: 'window' }],
    [shade.id, { kind: 'blind' }],
  ]);
  expect(bindWindows([shade, win], devices)[0]).toMatchObject({
    u: 0.24,
    v: 0,
    height: 1.3,
    mount: 'window',
  });
  const model = { ...project, rooms: [{ ...room, pins: [win, shade] }] };
  const unlinked = removeDevice(model.rooms[0], win).pins[0];
  expect(unlinked.windowId).toBeUndefined();
  expect(unlinked).toMatchObject({ u: 0.24, v: 0, height: 1.3 });
  const moved = assignPin(model, 0, { ...win, u: 0.6 }, win.id, 'window');
  expect(moved.rooms[0].pins[1]).toMatchObject({ windowId: win.id, u: 0.6 });
  const replacement = { ...win, id: 'binary_sensor.new', registryId: 'new' };
  const next = assignPin(model, 0, replacement, win.id, 'window');
  expect(next.rooms[0].pins[1].windowId).toBe(replacement.id);
  const otherType = assignPin(model, 0, replacement, win.id, 'door');
  expect(otherType.rooms[0].pins[1]).toEqual(unlinked);
});
test('room temperature, motion, openings and light follow HA availability, never stale data', () => {
  const states = [
    ['sensor.temp', '19.8', 'temperature'],
    ['binary_sensor.movement', 'on', 'occupancy'],
    ['binary_sensor.window', 'on', 'window'],
    ['cover.garage', 'open', 'garage'],
    [light.id, 'on', ''],
  ].map(([entity_id, state, device_class]) => ({
    entity_id,
    state,
    attributes: { device_class, unit_of_measurement: '°C' },
  }));
  const home = { STATES: statesById({ states }) };
  const c = discover(home, project);
  const current = activeRoom(room, c.devices, home, true);
  expect(current.temperature).toContain('19.8');
  expect(current).toMatchObject({ lit: true, motion: true, openings: 2 });
  home.STATES[light.id].state = 'unavailable';
  expect(activeRoom(room, c.devices, home, true).lit).toBe(false);
  expect(activeRoom(room, c.devices, home, false)).toMatchObject({
    lit: false,
    temperature: '',
    motion: false,
    openings: 0,
  });
});

test('a cutout invalidates location only, while rigid moves, flips and rotations keep verification', () => {
  const lamp = { ...pin, u: 0.85, v: 0.82, verified: true, angle: 30 };
  const old = { ...room, points: rectangle(5, 4), pins: [lamp] };
  const next = {
    ...room,
    points: [
      [0, 0],
      [5, 0],
      [5, 2],
      [2.5, 2],
      [2.5, 4],
      [0, 4],
    ],
  };
  const moved = adjustedPins(old, next);
  expect(moved.changes[0].distance).toBeCloseTo(1.28);
  expect(moved.changes[0].to).toEqual([4.25, 2]);
  expect(moved.pins[0]).toMatchObject({
    registryId: lamp.registryId,
    verified: false,
    reviewPosition: true,
    v: 0.5,
  });
  const translated = { ...room, points: translate(old.points, 12, -7) };
  expect(adjustedPins(old, translated)).toEqual({ pins: [lamp], changes: [] });
  expect(adjustedPins(old, translated, 0, true).pins[0]).toMatchObject({
    u: 0.15,
    v: 0.82,
    angle: 330,
    verified: true,
  });
  expect(adjustedPins(old, { ...room, points: rectangle(4, 5) }, 1).pins[0]).toMatchObject({
    u: 0.18,
    v: 0.85,
    angle: 120,
    verified: true,
  });
  const wall = { ...old, pins: [{ ...lamp, u: 1, v: 0.85, mount: 'wall' }] };
  expect(adjustedPins(wall, next).pins[0].reviewPosition).toBe(true);
});
