// Positions are stored in the room's own bounding box so translations, edits
// and a new scan preserve the layout even when the floor is traced differently.
import { bounds } from './geometry.js';

const clamp = (value) => Math.min(1, Math.max(0, value));
const round = (value) => Math.round(value * 10000) / 10000;

export function inside(points, [x, z]) {
  let result = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = points[i],
      [c, d] = points[j];
    if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a) result = !result;
  }
  return result;
}

export function nearestWall(points, [x, z]) {
  let best;
  points.forEach(([a, b], edge) => {
    const [c, d] = points[(edge + 1) % points.length];
    const dx = c - a,
      dz = d - b;
    const distance = Math.hypot(dx, dz);
    const fraction = clamp(((x - a) * dx + (z - b) * dz) / (distance * distance));
    const point = [a + fraction * dx, b + fraction * dz];
    const gap = Math.hypot(point[0] - x, point[1] - z);
    if (!best || gap < best.gap)
      best = {
        edge,
        point,
        gap,
        fraction,
        length: distance,
        tangent: [dx / distance, dz / distance],
      };
  });
  return best;
}

export function anchored(room, pin) {
  const box = bounds(room.points);
  const raw = [box.x + pin.u * box.width, box.z + pin.v * box.depth];
  const wall = nearestWall(room.points, raw);
  const attached = pin.mount === 'wall' || pin.mount === 'window';
  const point = attached || !inside(room.points, raw) ? wall.point : raw;
  const height =
    pin.mount === 'ceiling'
      ? room.height
      : pin.mount === 'floor'
        ? 0
        : Math.min(pin.height, room.height);
  return { point, height, wall };
}

export function movePin(room, pin, point) {
  const box = bounds(room.points);
  const [x, z] = point;
  const target = { ...pin, u: clamp((x - box.x) / box.width), v: clamp((z - box.z) / box.depth) };
  const {
    point: [a, b],
  } = anchored(room, target);
  return {
    ...target,
    u: round(clamp((a - box.x) / box.width)),
    v: round(clamp((b - box.z) / box.depth)),
  };
}

export function rotatePins(pins = [], turns = 0) {
  return pins.map((pin) => {
    let result = pin;
    for (let i = 0; i < turns % 4; i++)
      result = { ...result, u: round(1 - result.v), v: result.u, angle: (result.angle + 90) % 360 };
    return result;
  });
}

// Compare placements in the local coordinate system of the new room.
// Rigid transformations affect both the original attachment and the new
// marker. Only re-projection, a changed wall or a clamped height needs review.
export function adjustedPins(original, room, turns = 0, mirrored = false) {
  const changes = [];
  if (!original?.pins?.length) return { pins: [], changes };
  const angle = (turns * Math.PI) / 2;
  const transform = ([x, z]) => {
    const u = mirrored ? -x : x;
    return [u * Math.cos(angle) - z * Math.sin(angle), u * Math.sin(angle) + z * Math.cos(angle)];
  };
  const before = bounds(original.points.map(transform));
  const after = bounds(room.points);
  const project = ([x, z]) => [
    after.x + ((x - before.x) * after.width) / before.width,
    after.z + ((z - before.z) * after.depth) / before.depth,
  ];
  const previous = new Map(original.pins.map((p) => [p.id, p]));
  const pins = original.pins.map((old) => {
    const base = atWindow(old, previous.get(old.windowId));
    const source = anchored(original, base);
    const expected = project(transform(source.point));
    let pin = base;
    if (mirrored || turns % 4) {
      const bearing = ((mirrored ? -base.angle : base.angle) + turns * 90) % 360;
      pin = {
        ...base,
        u: round(clamp((expected[0] - after.x) / after.width)),
        v: round(clamp((expected[1] - after.z) / after.depth)),
        angle: round((bearing + 360) % 360) % 360,
      };
    }
    const target = anchored(room, pin);
    const distance = Math.hypot(expected[0] - target.point[0], expected[1] - target.point[1]);
    const [a, b] = transform(source.wall.tangent);
    const [c, d] = target.wall.tangent;
    const attached = ['wall', 'window'].includes(pin.mount);
    const changedWall = attached && Math.abs(a * d - b * c) > 0.12;
    const clipped = target.height < source.height - 0.05 && pin.mount !== 'ceiling';
    if (distance <= 0.03 && !changedWall && !clipped) return pin;
    changes.push({
      id: old.id,
      name: old.name,
      from: expected,
      to: target.point,
      distance,
      changedWall,
      clipped,
    });
    const placed = movePin(room, pin, target.point);
    return { ...placed, verified: false, reviewPosition: true };
  });
  return { pins, changes };
}

// Pick a real point in a concave room for its label and the first ceiling light.
export function roomCenter(points) {
  const box = bounds(points);
  const middle = [box.x + box.width / 2, box.z + box.depth / 2];
  if (inside(points, middle)) return middle;
  let best = points[0],
    gap = 0;
  for (let i = 1; i < 10; i++)
    for (let j = 1; j < 10; j++) {
      const point = [box.x + (box.width * i) / 10, box.z + (box.depth * j) / 10];
      if (!inside(points, point)) continue;
      const distance = nearestWall(points, point).gap;
      if (distance > gap) {
        gap = distance;
        best = point;
      }
    }
  return best;
}

export function suggestPin(room, device, index = 0) {
  const { id, registryId, name, kind } = device;
  let mount = 'wall',
    height = 1.35;
  if (['light', 'fan'].includes(kind)) mount = 'ceiling';
  if (['camera', 'motion'].includes(kind)) height = 2.15;
  if (['window', 'blind'].includes(kind)) mount = 'window';
  if (['plug', 'switch'].includes(kind)) height = 0.3;
  if (kind === 'door') height = 1;
  if (kind === 'vacuum') mount = 'floor';
  const pin = {
    id,
    name: name.slice(0, 128),
    ...(registryId ? { registryId } : {}),
    mount,
    height: Math.min(height, room.height),
    angle: 0,
  };
  const middle = roomCenter(room.points);
  const edge = index % room.points.length;
  const start = room.points[edge],
    end = room.points[(edge + 1) % room.points.length];
  // Subdivide the largest free intervals instead of recycling five slots
  // on a wall. Dyadic fractions stay distinct up to the project pin cap.
  const lane = Math.floor(index / room.points.length) + 1;
  const startLane = 2 ** Math.floor(Math.log2(lane));
  const t = (2 * (lane - startLane) + 1) / (2 * startLane);
  const target = start.map((n, i) => n + (end[i] - n) * t);
  if (['camera', 'motion'].includes(kind)) {
    const dx = middle[0] - target[0],
      dz = middle[1] - target[1];
    pin.angle = (Math.round((Math.atan2(dx, -dz) * 180) / Math.PI) + 360) % 360;
  }
  if (mount === 'ceiling' || mount === 'floor')
    return movePin(room, pin, !index ? middle : middle.map((n, i) => n * 0.45 + target[i] * 0.55));
  return movePin(room, pin, target);
}

export function atWindow(pin, win) {
  if (!win) return pin;
  return { ...pin, u: win.u, v: win.v, height: win.height, mount: 'window' };
}

export function bindWindows(pins, devices) {
  const windows = new Map(
    pins
      .filter((pin) => ['window', 'missing'].includes(devices.get(pin.id)?.kind))
      .map((p) => [p.id, p])
  );
  return pins.map((pin) => atWindow(pin, windows.get(pin.windowId)));
}
