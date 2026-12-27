const {
  bounds,
  rectangle,
  translate,
  validOutline,
  signedArea,
  placeBeside,
  roomModel,
} = require('../../src/home-scan/geometry.js');
const {
  alignWalls,
  anchor,
  template,
  intersections,
  snapToWall,
  remapDoors,
} = require('../../src/home-scan/layout.js');
const { emptyProject, parseProject, serializeProject } = require('../../src/home-scan/project.js');
const { draftStore } = require('../../src/home-scan/drafts.js');
const { starterMap } = require('../../src/home-scan/starter.js');
const { discover } = require('../../src/home-scan/devices.js');
const { createViewer } = require('../../src/home-scan/viewer.js');
const rect = rectangle(5, 4);
const room = { name: 'Living', points: rect, areaId: '', height: 2.6 };
const project = { ...emptyProject(), rooms: [room] };

const shared = (a, b) =>
  intersections(a, b).reduce((sum, loop) => sum + Math.abs(signedArea(loop)), 0);
test('touching vertices and coplanar walls are distinct from containment and identical footprints', () => {
  const l = template('l', 5, 4);
  const u = template('u', 6, 4);
  for (const polygon of [rect, l, u]) {
    expect(validOutline(polygon)).toBe(true);
    expect(shared(polygon, polygon.slice().reverse())).toBeCloseTo(Math.abs(signedArea(polygon)));
    expect(shared(polygon, translate(polygon, bounds(polygon).width, 0))).toBe(0);
    expect(shared(polygon, translate(polygon, bounds(polygon).width, 4))).toBe(0);
  }
  expect(shared(rect, l)).toBeCloseTo(15);
  expect(shared(l, translate(rectangle(2.5, 2), 2.5, 2))).toBe(0);
  expect(shared(l, translate(rectangle(3, 3), 2, 1))).toBeCloseTo(4);
  expect(shared(u, translate(rectangle(2, 2), 2, 2))).toBe(0);
  expect(
    shared(rect, [
      [2, -1],
      [3, -1],
      [3, 6],
      [2, 6],
    ])
  ).toBeCloseTo(4);
  expect(
    shared(rect, [
      [0, 2],
      [2, 0],
      [4, 2],
      [2, 4],
    ])
  ).toBeCloseTo(8);
});
test('joining rooms rotates chosen doorways onto the same anchor with opposite interior normals', () => {
  for (const points of [rect, rect.slice().reverse()]) {
    const neighbor = translate(rectangle(6, 5), 10, 7);
    const door = { edge: 0, fraction: 0.25 };
    const target = { edge: 1, fraction: 0.7 };
    const result = alignWalls(points, door, neighbor, target);
    expect(Math.abs(result.turns)).toBeCloseTo(1);
    expect(shared(result.points, neighbor)).toBeCloseTo(0);
    anchor(result.points, door).forEach((n, i) =>
      expect(n).toBeCloseTo(anchor(neighbor, target)[i])
    );
  }
  const neighbor = { points: translate(rect, 5.1, 0) };
  const snapped = snapToWall(rect, [neighbor]);
  expect(snapped[1][0]).toBeCloseTo(5.1);
  expect(intersections(snapped, neighbor.points)).toEqual([]);
  expect(snapToWall(rect, [{ points: translate(rect, 5.3, 0) }])).toBe(rect);
  const split = [
    [0, 0],
    [2.5, 0],
    [5, 0],
    [5, 4],
    [0, 4],
  ];
  const doors = remapDoors([{ edge: 0, fraction: 0.75 }], rect, split);
  expect(doors).toEqual([{ edge: 1, fraction: 0.5 }]);
  expect(anchor(split, doors[0])).toEqual([3.75, 0]);
});

test.each([12, 32])('focus and zoom keep individual grips and measurements for %i rooms', (n) => {
  const rooms = [];
  for (let i = 0; i < n; i++) rooms.push({ ...room, points: placeBeside(rectangle(4, 3), rooms) });
  expect(bounds(rooms.flatMap((r) => r.points)).width).toBeLessThan(30);
  const viewer = createViewer({
    rooms,
    selected: n - 1,
    plan: true,
    editing: true,
    calibratable: true,
  });
  viewer.fit(true);
  const svg = viewer.element;
  const grips = () =>
    [...svg.querySelectorAll('[data-corner]')].map((e) => [
      +e.getAttribute('cx'),
      +e.getAttribute('cy'),
    ]);
  expect(grips()).toHaveLength(4);
  expect(svg.querySelectorAll('[data-wall]')).toHaveLength(4);
  const points = grips();
  for (const [i, a] of points.entries())
    for (const b of points.slice(i + 1))
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(35);
  viewer.zoom(1.2);
  const before = grips();
  const next = rooms.slice();
  next[n - 1] = { ...next[n - 1], points: translate(next[n - 1].points, 0.1, 0) };
  viewer.update({ rooms: next });
  expect(grips()[0][0]).toBeGreaterThan(before[0][0]);
  expect(grips()[1][0] - grips()[0][0]).toBeCloseTo(before[1][0] - before[0][0]);
  svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
  expect(grips()[0][0]).toBeLessThan(before[0][0]);
});

test('starter cells follow selected HA floors and existing markers, and never export fake dimensions', () => {
  const state = { AREAS: {}, FLOORS: {}, STATES: {}, ENTITY_REGISTRY: [] };
  for (let i = 0; i < 36; i++) {
    const id = 'a' + i;
    state.AREAS[id] = { area_id: id, name: 'Room ' + i, floor_id: i % 2 ? 'upper' : 'lower' };
    state.STATES['light.' + id] = {
      entity_id: 'light.' + id,
      state: 'off',
      attributes: { friendly_name: id },
    };
    state.ENTITY_REGISTRY.push({ entity_id: 'light.' + id, area_id: id, id: 'registry' + i });
  }
  const catalog = discover(state, project);
  const result = starterMap(emptyProject(), catalog, new Set(['a1', 'a2', 'a3']));
  expect(result.floors).toHaveLength(2);
  expect(result.rooms).toHaveLength(3);
  expect(result.rooms.every((r) => r.schematic && r.pins.length === 1)).toBe(true);
  expect(roomModel(result.rooms)).not.toMatch(/^v /m);
  expect(starterMap(result, catalog, new Set(['a1'])).rooms).toEqual(result.rooms);
  expect(starterMap(result, catalog, new Set(Object.keys(state.AREAS))).rooms).toHaveLength(32);
  expect(parseProject(serializeProject(result)).rooms).toEqual(result.rooms);
});

test('drafts whitelist recoverable fields and reject stale, corrupted and cross-home input', () => {
  localStorage.clear();
  const drafts = draftStore(localStorage, '3d-home:https://one');
  const draft = {
    ...room,
    level: '',
    floorName: '',
    lens: 1.5,
    turns: 0,
    cloud: 'private',
    video: 'private',
    token: 'private',
    image: 'private',
    tracing: true,
    points: [
      [1, 2],
      [3, 4],
    ],
  };
  drafts.save(project, 'room', 0, draft);
  expect(drafts.entries(project)[0].value.points).toEqual(draft.points);
  expect(JSON.stringify(localStorage)).not.toContain('private');
  expect(draftStore(localStorage, '3d-home:https://two').entries(project)).toHaveLength(0);
  expect(drafts.entries({ ...project, rooms: [{ ...room, name: 'Changed' }] })).toHaveLength(0);
  localStorage.setItem(localStorage.key(0), 'bad');
  expect(drafts.entries(project)).toHaveLength(0);
  drafts.clear();
  expect(localStorage.length).toBe(0);
});

test('bad door positions and invalid sensor references cannot enter a backup', () => {
  for (const extra of [
    { doors: [{ edge: 4, fraction: 0.5 }] },
    { doors: [{ edge: 2, fraction: 3 }] },
    { ambient: { id: 'light.bad', name: 'Lamp' } },
    { schematic: 'no' },
  ])
    expect(() => serializeProject({ ...project, rooms: [{ ...room, ...extra }] })).toThrow();
});
