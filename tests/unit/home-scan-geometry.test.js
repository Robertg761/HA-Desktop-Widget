const {
  floorRay,
  sketchProjection,
  fromCorners,
  alignRoom,
  translate,
  validOutline,
  validTrace,
  signedArea,
  bounds,
  resize,
  rotateQuarter,
  rectangle,
  placeBeside,
  readRooms,
  roomKey,
  roomModel,
  MAX_CORNERS,
  MAX_ROOMS,
  wallLength,
  calibrate,
} = require('../../src/home-scan/geometry.js');
const {
  measureFrame,
  qualityIssue,
  createGuide,
  bearing,
  createSweep,
  SAMPLE_WIDTH,
  SAMPLE_HEIGHT,
} = require('../../src/home-scan/quality.js');

const near = (value, expected) => expect(value).toBeCloseTo(expected, 6);
const rad = 180 / Math.PI;
function angles(x, z, lens = 1.5) {
  return {
    alpha: (360 + Math.atan2(-x, z) * rad) % 360,
    beta: Math.atan2(Math.hypot(x, z), lens) * rad,
    gamma: 0,
  };
}
describe('a room measured from a stationary rear lens', () => {
  it('keeps the phone sketch handedness and corner order for all twelve L-room traces', () => {
    const shape = [
      [-1, -1],
      [4, -1],
      [4, 1],
      [1.5, 1],
      [1.5, 3],
      [-1, 3],
    ];
    for (const loop of [shape, shape.slice().reverse()]) {
      for (let start = 0; start < loop.length; start++) {
        const plan = [...loop.slice(start), ...loop.slice(0, start)];
        const marks = plan.map(([x, z]) => angles(x, -z, 1.35));
        const aligned = fromCorners(marks, 1.35);
        near(signedArea(aligned), signedArea(plan));
        const rays = marks.map(floorRay);
        const { at, scale } = sketchProjection(rays);
        const sketch = alignRoom(rays.map(at));
        const door = (points) => points[0].map((n, k) => n + 0.25 * (points[1][k] - n));
        for (const axis of [0, 1]) near((door(sketch)[axis] * 1.35) / scale, door(aligned)[axis]);
        const [x, z] = plan[0];
        const angle = Math.atan2(plan[1][1] - z, plan[1][0] - x);
        // A doorway a quarter of the way along an edge must stay on the
        // same side of the recess, including traces in reverse order.
        for (const [i, [u, v]] of plan.entries()) {
          for (const axis of [0, 1]) near((sketch[i][axis] * 1.35) / scale, aligned[i][axis]);
          near(
            aligned[i][0] - aligned[0][0],
            (u - x) * Math.cos(angle) + (v - z) * Math.sin(angle)
          );
          near(
            aligned[i][1] - aligned[0][1],
            (v - z) * Math.cos(angle) - (u - x) * Math.sin(angle)
          );
        }
      }
    }
  });
  it('intersects rays with the floor and normalizes the first edge', () => {
    const marks = [
      [-2, -1.5],
      [2, -1.5],
      [2, 1.5],
      [-2, 1.5],
    ].map(([x, z]) => angles(x, z));
    const points = fromCorners(marks, 1.5);
    near(bounds(points).width, 4);
    near(bounds(points).depth, 3);
    near(signedArea(points), -12);
    near(signedArea(fromCorners(marks, 1)), -12 / (1.5 * 1.5));
    near(floorRay({ alpha: 0, beta: 0, gamma: -45 })[0], 1);
    near(floorRay({ alpha: 90, beta: 45, gamma: 0 })[0], -1);
    expect(fromCorners([marks[0], marks[2], marks[1], marks[3]], 1.5)).toBeNull();
    expect(fromCorners(marks, 0.1)).toBeNull();
    expect(fromCorners([null, marks[1], marks[2]], 1.5)).toBeNull();
    expect(fromCorners(Array(3), 1.5)).toBeNull();
  });
  it('rejects missing orientation, near vertical shots, and the horizon', () => {
    for (const beta of [null, NaN, -90, 0, 6, 86, 90, 170])
      expect(floorRay({ alpha: 0, beta, gamma: 0 })).toBeNull();
    expect(floorRay()).toBeNull();
  });
  it('keeps concave geometry through placement, rotation and sizing', () => {
    const shape = [
      [0, 0],
      [3, 0],
      [3, 2],
      [2, 2],
      [2, 4],
      [0, 4],
    ];
    expect(validOutline(shape)).toBe(true);
    expect(Math.abs(signedArea(shape))).toBe(10);
    expect(alignRoom(translate(shape, 5, 7))).toEqual(shape);
    expect(bounds(resize(shape, 6, 3))).toEqual({ x: 0, z: 0, width: 6, depth: 3 });
    expect(bounds(rotateQuarter(shape))).toEqual({ x: 0, z: 0, width: 4, depth: 3 });
    expect(bounds(placeBeside(shape, [{ points: rectangle(4, 5) }])).x).toBeCloseTo(4.1);
    expect(placeBeside(translate(shape, 10, 5), [])).toEqual(shape);
  });
  it('can trace each L and U corner first in either direction, without accepting crossing walls', () => {
    for (const shape of [
      [
        [0, 0],
        [5, 0],
        [5, 2],
        [2.5, 2],
        [2.5, 4],
        [0, 4],
      ],
      [
        [0, 0],
        [5, 0],
        [5, 5],
        [4, 5],
        [4, 2],
        [1, 2],
        [1, 5],
        [0, 5],
      ],
    ]) {
      for (const order of [shape, shape.slice().reverse()]) {
        order.forEach((_, first) => {
          const path = [...order.slice(first), ...order.slice(0, first)];
          for (let n = 1; n <= path.length; n++) expect(validTrace(path.slice(0, n))).toBe(true);
          expect(validOutline(path)).toBe(true);
        });
      }
    }
    expect(
      validTrace([
        [0, 0],
        [4, 4],
        [4, 0],
        [0, 4],
      ])
    ).toBe(false);
    expect(
      validTrace([
        [0, 0],
        [4, 0],
        [1, 0],
      ])
    ).toBe(false);
    expect(
      validTrace([
        [0, 0],
        [0, 0],
      ])
    ).toBe(false);
    expect(
      validTrace([
        [0, 0],
        [1, 0],
        [2, 0],
      ])
    ).toBe(true);
    expect(
      validOutline([
        [0, 0],
        [1, 0],
        [2, 0],
      ])
    ).toBe(false);
  });

  it('places a full floor of large rooms without overlap or leaving the plan', () => {
    const rooms = [];
    for (let i = 0; i < MAX_ROOMS; i++) {
      const points = placeBeside(rectangle(12, 9), rooms);
      expect(validOutline(points)).toBe(true);
      const box = bounds(points);
      for (const { points: existing } of rooms) {
        const other = bounds(existing);
        expect(
          box.x >= other.x + other.width ||
            other.x >= box.x + box.width ||
            box.z >= other.z + other.depth ||
            other.z >= box.z + box.depth
        ).toBe(true);
      }
      rooms.push({ points });
    }
    const edge = translate(rectangle(2, 2), 248, 248);
    expect(validOutline(placeBeside(rectangle(4, 3), [{ points: edge }]))).toBe(true);
  });

  it('preserves the shortest permitted edge when the room moves away from the origin', () => {
    const shape = [
      [0, 0],
      [0.12, 0],
      [3, 0],
      [3, 4],
      [0, 4],
    ];
    expect(validOutline(shape)).toBe(true);
    expect(validOutline(translate(shape, 10, 20))).toBe(true);
    shape[1][0] = 0.119;
    expect(validOutline(translate(shape, 10, 20))).toBe(false);
  });

  it('does not let a single point in the middle of an unsorted cloud shrink the floor plan', () => {
    const { createViewer } = require('../../src/home-scan/viewer.js');
    const cloud = Array.from({ length: 201 }, (_, i) => [i % 6, i % 5, 0]);
    cloud[100] = [150, 140, 0];
    const view = createViewer({
      rooms: [{ points: rectangle(5, 4), height: 2.5 }],
      plan: true,
      cloud,
    });
    const floor = view.element.querySelector('[data-room] polygon').getAttribute('points');
    const xs = floor.split(' ').map((point) => parseFloat(point));
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(200);
  });
  it('rejects invalid corners, self-intersections, tiny edges, outliers and oversized plans', () => {
    for (const shape of [
      null,
      [],
      Array(4),
      [[], [], []],
      [
        [1, 2],
        [3, 4],
        [NaN, 2],
      ],
      rectangle(0.05, 15),
      rectangle(2, 90),
      rectangle(0.4, 0.3),
      [
        [0, 0],
        [3, 3],
        [0, 3],
        [4, 0],
      ],
      [
        [0, 0],
        [1, 1],
        [3, 3],
      ],
      translate(rectangle(4, 4), 300, 0),
      Array(MAX_CORNERS + 1).fill([1, 2]),
    ]) {
      expect(validOutline(shape)).toBe(false);
    }
  });
  it('stores only reviewed geometry, scoped to the HA server without credentials', () => {
    const room = { height: 2.5, areaId: 'kitchen', name: 'Kitchen', points: rectangle(4, 3) };
    const json = (rooms) => JSON.stringify({ version: 1, rooms });
    expect(readRooms(json([{ ...room, video: 'private', marks: [{ alpha: 1 }] }]))).toEqual([room]);
    expect(readRooms(json(Array(70).fill(room)))).toHaveLength(MAX_ROOMS);
    for (const invalid of [
      { ...room, areaId: null },
      { ...room, name: '' },
      { ...room, points: [] },
      { ...room, height: 11 },
    ]) {
      expect(readRooms(json([invalid]))).toEqual([]);
    }
    expect(readRooms('bad JSON')).toEqual([]);
    expect(readRooms('{"version":2,"rooms":[]}')).toEqual([]);
    expect(
      roomKey({ homeAssistant: { url: 'https://user:secret@my.home:8123/ha/?key=access#id' } })
    ).toBe('3d-home:https://my.home:8123/ha');
    expect(roomKey()).toBe('3d-home:local');
  });
});

function pixels(make) {
  const data = new Uint8ClampedArray(SAMPLE_WIDTH * SAMPLE_HEIGHT * 4);
  for (let i = 0; i < data.length / 4; i++) {
    const v = make(i % SAMPLE_WIDTH, Math.floor(i / SAMPLE_WIDTH));
    data.set([v, v, v, 255], i * 4);
  }
  return data;
}
const scene = (offset) =>
  pixels((x, y) =>
    Math.round(
      124 + 59 * Math.sin((x + offset) * 0.56) + 43 * Math.cos((y + x * 0.4 + offset * 0.4) * 0.47)
    )
  );
describe('camera feedback without image recognition', () => {
  it('flags exposure, lack of detail, and lost overlap', () => {
    for (const [n, reason] of [
      [0, 'dark'],
      [254, 'glare'],
      [122, 'detail'],
    ]) {
      expect(qualityIssue(measureFrame(pixels(() => n)))).toBe(reason);
    }
    const first = measureFrame(scene(0));
    expect(qualityIssue(first)).toBeNull();
    const moved = measureFrame(scene(3), first);
    expect(moved.motion.dx).toBe(-3);
    expect(qualityIssue(moved)).toBeNull();
    expect(qualityIssue({ ...moved, motion: { error: 50, still: 80, shift: 2 } })).toBe('fast');
  });
  it('does not advance on time, identical frames or a dark image', () => {
    const guide = createGuide();
    expect(guide.sample(scene(0), 0).views).toBe(1);
    guide.sample(scene(0), 200);
    expect(guide.sample(scene(0), 1800)).toMatchObject({ views: 1, issue: 'still' });
    expect(guide.advance()).toBe(false);
    expect(
      guide.sample(
        pixels(() => 1),
        2400
      ).views
    ).toBe(1);
    const walk = createGuide();
    let time = 0;
    for (let stage = 0; stage < 4; stage++) {
      for (let n = 0; n < 3; n++) {
        const state = walk.sample(scene(time / 600), time);
        expect(state).toMatchObject({ stage, stageViews: n + 1 });
        time += 600;
      }
      expect(walk.advance()).toBe(stage < 3);
    }
  });
  it('rejects a 36 second back-and-forth loop and advances on a walk without sensors', () => {
    const guide = createGuide();
    let sample;
    for (let i = 0; i < 180; i++) {
      sample = guide.sample(scene((Math.floor(i / 3) % 2) * 3), i * 200);
      expect(guide.suggestNext(i * 200)).toBe(false);
    }
    expect(sample).toMatchObject({ views: 2, stage: 0, issue: 'repeat' });
    const walk = createGuide();
    for (let i = 0; i < 60; i++) {
      sample = walk.sample(scene(i), i * 600);
      walk.suggestNext(i * 600);
    }
    expect(sample.stage).toBe(3);
  });
  it('counts relative directions only for clear views and handles the wraparound', () => {
    const observe = createSweep();
    expect(bearing({ alpha: 10, beta: 0, gamma: 0 })).toBeNull();
    expect(bearing({ alpha: 0, beta: 0, gamma: -90 })).toBe(90);
    expect(observe(null, true)).toBeNull();
    const sample = (alpha, ok = true) => observe({ alpha, beta: 67, gamma: 0 }, ok);
    expect(sample(355, false)).toBeNull();
    expect(sample(355).current).toBe(0);
    expect(sample(2).current).toBe(0);
    expect(sample(265, false).seen.size).toBe(1);
    expect(sample(265).seen).toEqual(new Set([0, 3]));
  });
});

test('hands-free cues need multiple recent views and a wide sweep when sensors are available', () => {
  const walk = createGuide();
  const views = (start, n) => {
    for (let i = 0; i < n; i++) walk.sample(scene(start + i), 600 * (start + i));
  };
  views(0, 11);
  expect(walk.suggestNext(6000, 1)).toBe(true);
  views(11, 22);
  expect(walk.suggestNext(19200, 2)).toBe(false);
  expect(walk.suggestNext(19200, 8)).toBe(true);
  views(33, 14);
  expect(walk.suggestNext(27600, 10)).toBe(true);
  expect(walk.sample(scene(47), 28200).stage).toBe(3);
  expect(walk.suggestNext(55000, 12)).toBe(false);
});

test('exports only the approved geometry, with floor and wall indices for each room', () => {
  const model = roomModel([
    { name: 'Private room', areaId: 'private_id', points: rectangle(4, 3), height: 2.5 },
    { points: translate(rectangle(3, 2), 4, 0).reverse(), height: 3 },
  ]);
  expect(model).not.toMatch(/private/i);
  expect(model.match(/^v /gm)).toHaveLength(16);
  expect(model.match(/^f /gm)).toHaveLength(10);
  expect(model).toContain('f 4 3 2 1');
  expect(model).toContain('f 12 11 10 9');
  expect(model).toContain('v 7.0000 3.0000 2.0000');
});

test.each([
  [
    'L',
    [
      [0, 0],
      [5, 0],
      [5, 2],
      [2.5, 2],
      [2.5, 4],
      [0, 4],
    ],
    15,
  ],
  [
    'U',
    [
      [0, 0],
      [5, 0],
      [5, 4],
      [3.5, 4],
      [3.5, 2],
      [1.5, 2],
      [1.5, 4],
      [0, 4],
    ],
    16,
  ],
  [
    'subdivided L',
    [
      [0, 0],
      [2, 0],
      [5, 0],
      [5, 2],
      [2.5, 2],
      [2.5, 4],
      [0, 4],
    ],
    15,
  ],
])(
  'exports an upward-facing %s floor from any starting corner or direction',
  (_, outline, area) => {
    for (const ring of [outline, [...outline].reverse()]) {
      for (let i = 0; i < ring.length; i++) {
        const points = translate([...ring.slice(i), ...ring.slice(0, i)], 7, -5);
        const model = roomModel([
          { points: rectangle(2, 1), height: 2 },
          { points, height: 3 },
        ]);
        const vertices = model.match(/^v .+$/gm).map((v) => {
          const [, x, , z] = v.split(' ').map(Number);
          return [x, z];
        });
        const faces = model.split('o Room_2')[1].match(/^f .+$/gm);
        const floor = faces.slice(0, -ring.length);
        expect(floor).toHaveLength(ring.length - 2);
        let total = 0;
        for (const face of floor) {
          const ids = face.split(' ').slice(1).map(Number);
          expect(ids).toHaveLength(3);
          expect(ids.every((id) => id >= 9 && id < 9 + ring.length)).toBe(true);
          const signed = signedArea(ids.map((id) => vertices[id - 1]));
          expect(signed).toBeLessThan(0);
          total -= signed;
        }
        expect(total).toBeCloseTo(area);
      }
    }
  }
);

test('uses a diagonal closing wall as the scale reference without moving an offset room', () => {
  const points = [
    [2, -3],
    [5, -3],
    [5, 1],
  ];
  expect(wallLength(points, 2)).toBe(5);
  const next = calibrate(points, 2, 6);
  expect(bounds(next).x).toBe(2);
  expect(bounds(next).z).toBe(-3);
  expect(wallLength(next, 0)).toBeCloseTo(3.6);
  expect(wallLength(next, 1)).toBeCloseTo(4.8);
  expect(wallLength(next, 2)).toBeCloseTo(6);
  expect(validOutline(calibrate(points, 2, 69))).toBe(false);
});
