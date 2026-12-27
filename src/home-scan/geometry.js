// Sensor rays are [east, north]. Plans are [x right, z down] in metres.
// Convert once at the sensor boundary, before any rotation. Capture uses
// the centre ray of the rear lens, so there is no guess at the phone's field of view.
const DEG = Math.PI / 180;
const PLAN_LIMIT = 250;
// Cancelling large coordinate offsets can turn a 12 cm wall into
// 0.11999999999999922 m. Keep rounding noise out of the physical limits.
const EPSILON = 1e-9;
export const MAX_CORNERS = 24;
export const MAX_ROOMS = 32;

export function floorRay({ alpha, beta, gamma } = {}) {
  if (![alpha, beta, gamma].every(Number.isFinite)) return null;
  const a = alpha * DEG;
  const b = beta * DEG;
  const g = gamma * DEG;
  // W3C device orientation is Z-X'-Y''. The back camera looks along device -Z.
  const down = Math.cos(b) * Math.cos(g);
  if (down < Math.sin(8 * DEG) || down > Math.sin(82 * DEG)) return null;
  return [
    (-Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g)) / down,
    (-Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g)) / down,
  ];
}

export function bounds(points) {
  const xs = points.map(([x]) => x);
  const zs = points.map(([, z]) => z);
  const x = Math.min(...xs);
  const z = Math.min(...zs);
  return { x, z, width: Math.max(...xs) - x, depth: Math.max(...zs) - z };
}

export function signedArea(points) {
  return (
    points.reduce((sum, [x, z], i) => {
      const [u, v] = points[(i + 1) % points.length];
      return sum + x * v - u * z;
    }, 0) / 2
  );
}

function turn(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function intersects(a, b, c, d) {
  if (
    [0, 1].some(
      (k) =>
        Math.max(a[k], b[k]) < Math.min(c[k], d[k]) || Math.max(c[k], d[k]) < Math.min(a[k], b[k])
    )
  )
    return false;
  return turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
}

// A partially traced concave room may cross itself only if the last point
// is joined back to the first. Validate just the edges actually drawn until
// the user accepts the outline, at which point the closing edge is required.
function validPath(points, closed) {
  if (
    !Array.isArray(points) ||
    (closed && points.length < 3) ||
    points.length > MAX_CORNERS ||
    !Array.from(points).every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        Array.from(p).every((n) => Number.isFinite(n) && Math.abs(n) <= PLAN_LIMIT + EPSILON)
    )
  )
    return false;
  if (points.length < 2) return true;
  const { width, depth } = bounds(points);
  if (
    width > 50 + EPSILON ||
    depth > 50 + EPSILON ||
    (closed && Math.abs(signedArea(points)) < 0.5 - EPSILON)
  )
    return false;
  const edges = closed ? points.length : points.length - 1;
  for (let i = 0; i < edges; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.12 - EPSILON) return false;
    if (i > 0) {
      const prev = points[i - 1];
      if (
        Math.abs(turn(prev, a, b)) < EPSILON &&
        (prev[0] - a[0]) * (b[0] - a[0]) + (prev[1] - a[1]) * (b[1] - a[1]) > 0
      )
        return false;
    }
    for (let j = i + 2; j < edges; j++) {
      if (closed && i === 0 && j === edges - 1) continue;
      if (intersects(a, b, points[j], points[(j + 1) % points.length])) return false;
    }
  }
  return true;
}

export const validOutline = (points) => validPath(points, true);
export const validTrace = (points) => validPath(points, false);

export function translate(points, x, z) {
  return points.map(([a, b]) => [a + x, b + z]);
}

export function alignRoom(points) {
  const [x, z] = points[0];
  const angle = Math.atan2(points[1][1] - z, points[1][0] - x);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const rotated = points.map(([u, v]) => [(u - x) * c + (v - z) * s, (v - z) * c - (u - x) * s]);
  const box = bounds(rotated);
  return translate(rotated, -box.x, -box.z);
}

// The canvas keeps the first ray at the top and the phone in the centre.
// Both screen projections use +x right, +z down before rotation.
const planPoint = ([east, north], scale) => [east * scale, -north * scale];
export function sketchProjection(rays) {
  const angle = Math.atan2(rays[0][0], rays[0][1]);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const scale = 77 / Math.max(1, ...rays.map(([x, z]) => Math.hypot(x, z)));
  const at = (ray) => {
    const [x, z] = planPoint(ray, scale);
    return [96 + x * c + z * s, 96 - x * s + z * c];
  };
  return { at, scale };
}

export function fromCorners(marks, lensHeight) {
  if (
    !Number.isFinite(lensHeight) ||
    lensHeight < 0.5 ||
    lensHeight > 2.5 ||
    !Array.isArray(marks) ||
    marks.length < 3 ||
    marks.length > MAX_CORNERS
  )
    return null;
  const rays = Array.from(marks, (mark) => floorRay(mark || {}));
  if (rays.includes(null)) return null;
  const points = rays.map((ray) => planPoint(ray, lensHeight));
  return validOutline(points) ? alignRoom(points) : null;
}

export function feetAndInches(metres) {
  const total = Math.round((metres / 0.0254) * 100) / 100;
  const feet = Math.floor(total / 12);
  return [feet, Number((total - feet * 12).toFixed(2))];
}

export function toMetres(feet, inches) {
  return Number.isInteger(feet) && feet >= 0 && inches >= 0 && inches < 12
    ? (feet * 12 + inches) * 0.0254
    : NaN;
}

export function resize(points, width, depth) {
  const b = bounds(points);
  return points.map(([x, z]) => [
    b.x + ((x - b.x) * width) / b.width,
    b.z + ((z - b.z) * depth) / b.depth,
  ]);
}

export function wallLength(points, edge) {
  const [x, z] = points[edge],
    [u, v] = points[(edge + 1) % points.length];
  return Math.hypot(u - x, v - z);
}

// A single measured wall fixes the scale ambiguity of monocular video.
// Keep the room's plan position and proportions, including diagonal walls.
export function calibrate(points, edge, length) {
  const ratio = length / wallLength(points, edge);
  const { x, z } = bounds(points);
  return points.map(([u, v]) => [x + (u - x) * ratio, z + (v - z) * ratio]);
}

export function mirrorRoom(points) {
  const { x, width } = bounds(points);
  return points.map(([u, v]) => [2 * x + width - u, v]);
}

export function rotateQuarter(points) {
  const { x, z, depth } = bounds(points);
  return points.map(([u, v]) => [x + depth - (v - z), z + u - x]);
}

export function rectangle(width, depth) {
  return [
    [0, 0],
    [width, 0],
    [width, depth],
    [0, depth],
  ];
}

// A replacement can be larger than the old room. Keep its origin wherever
// possible, moving only far enough to fit the new footprint inside the plan.
export function placeAt(points, { x, z }) {
  const frame = bounds(points);
  const origin = (value, size) => Math.max(-PLAN_LIMIT, Math.min(value, PLAN_LIMIT - size));
  return translate(points, origin(x, frame.width) - frame.x, origin(z, frame.depth) - frame.z);
}

export function placeBeside(points, rooms) {
  const frame = bounds(points);
  if (!rooms.length) return translate(points, -frame.x, -frame.z);
  const other = bounds(rooms.flatMap((room) => room.points));
  const gap = 0.1;
  const right = other.x + other.width + gap;
  if (rooms.length === 1 && right + frame.width <= PLAN_LIMIT)
    return placeAt(points, { x: right, z: other.z });

  // Prefer a compact floor with a modest landscape aspect ratio. Reuse
  // interior gaps before growing the outer bounds, without moving a room.
  const boxes = rooms.map((room) => bounds(room.points));
  const candidates = (axis, size) =>
    [
      ...new Set([
        other[axis],
        ...boxes.map((box) => box[axis] + box[size] + gap),
        ...boxes.map((box) => box[axis] - frame[size] - gap),
        0,
        -PLAN_LIMIT,
      ]),
    ].filter((start) => start >= -PLAN_LIMIT && start + frame[size] <= PLAN_LIMIT);
  const xs = candidates('x', 'width');
  let best = Infinity,
    next = null;
  for (const z of candidates('z', 'depth')) {
    for (const x of xs) {
      if (
        boxes.every(
          (box) =>
            x + frame.width <= box.x ||
            x >= box.x + box.width ||
            z + frame.depth <= box.z ||
            z >= box.z + box.depth
        )
      ) {
        const w = Math.max(x + frame.width, other.x + other.width) - Math.min(x, other.x);
        const h = Math.max(z + frame.depth, other.z + other.depth) - Math.min(z, other.z);
        const cost = w * h + 0.4 * (w - 1.4 * h) ** 2;
        if (cost < best - 1e-6) {
          best = cost;
          next = { x, z };
        }
      }
    }
  }
  return next ? placeAt(points, next) : translate(points, -frame.x, -frame.z);
}

export function roomKey(config) {
  try {
    const url = new URL(config?.homeAssistant?.url);
    return '3d-home:' + url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return '3d-home:local';
  }
}

export function readRooms(json) {
  try {
    const data = JSON.parse(json);
    if (data?.version !== 1 || !Array.isArray(data.rooms)) return [];
    return data.rooms
      .slice(0, MAX_ROOMS)
      .filter(
        (room) =>
          validOutline(room?.points) &&
          typeof room.name === 'string' &&
          room.name.length > 0 &&
          room.name.length <= 64 &&
          typeof room.areaId === 'string' &&
          room.areaId.length <= 128 &&
          Number.isFinite(room.height) &&
          room.height >= 1 &&
          room.height <= 10
      )
      .map(({ name, areaId, height, points }) => ({ name, areaId, height, points }));
  } catch {
    return [];
  }
}

// OBJ readers often split a polygon into a fan from its first vertex. On a
// concave floor that can put triangles across the cutout. Clip ears on the
// validated, counterclockwise loop and reverse each face to point up in XZ.
function floorFaces(loop) {
  const ring = loop.map((_, i) => i);
  const corner = (i) => [ring.at(i - 1), ring[i], ring[(i + 1) % ring.length]];
  const convex = ([a, b, c]) => turn(loop[a], loop[b], loop[c]) >= 0;
  if (ring.every((_, i) => convex(corner(i)))) return [ring.reverse()];
  const faces = [];
  while (ring.length > 3) {
    const ear = ring.findIndex((_, i) => {
      const [a, b, c] = corner(i);
      if (turn(loop[a], loop[b], loop[c]) <= 0) return false;
      // A vertex on the proposed diagonal also prevents clipping this ear.
      return !ring.some(
        (p) =>
          p !== a &&
          p !== b &&
          p !== c &&
          turn(loop[a], loop[b], loop[p]) >= 0 &&
          turn(loop[b], loop[c], loop[p]) >= 0 &&
          turn(loop[c], loop[a], loop[p]) >= 0
      );
    });
    // Degenerate input must never trap the exporter in a loop.
    if (ear < 0) break;
    faces.push(corner(ear).reverse());
    ring.splice(ear, 1);
  }
  faces.push(ring.reverse());
  return faces;
}

export function convexParts(points) {
  const loop = signedArea(points) > 0 ? points : points.slice().reverse();
  return floorFaces(loop).map((indices) => indices.reverse().map((i) => loop[i]));
}

// Open-top Wavefront OBJ, in metres with Y up. Anonymous geometry only.
export function roomModel(rooms) {
  const out = ['# 3D Home (m)'];
  let offset = 1;
  rooms
    .filter((room) => !room.schematic)
    .forEach(({ points, height }, i) => {
      const loop = signedArea(points) > 0 ? points : points.slice().reverse();
      const n = loop.length;
      out.push('o Room_' + (i + 1));
      for (const y of [0, height]) {
        for (const [x, z] of loop)
          out.push('v ' + [x, y, z].map((value) => value.toFixed(4)).join(' '));
      }
      for (const face of floorFaces(loop)) out.push('f ' + face.map((k) => offset + k).join(' '));
      for (let k = 0; k < n; k++) {
        const a = offset + k,
          b = offset + ((k + 1) % n);
        out.push('f ' + [a, b, b + n, a + n].join(' '));
      }
      offset += 2 * n;
    });
  return out.join('\n') + '\n';
}
