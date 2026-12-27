import { bounds, convexParts, rectangle, signedArea, translate, wallLength } from './geometry.js';
import { nearestWall } from './position.js';

export function template(shape, width = 4, depth = 3) {
  if (shape === 'l')
    return [
      [0, 0],
      [width, 0],
      [width, depth / 2],
      [width / 2, depth / 2],
      [width / 2, depth],
      [0, depth],
    ];
  if (shape === 'u')
    return [
      [0, 0],
      [width, 0],
      [width, depth],
      [(2 * width) / 3, depth],
      [(2 * width) / 3, depth / 2],
      [width / 3, depth / 2],
      [width / 3, depth],
      [0, depth],
    ];
  return rectangle(width, depth);
}

const edges = (points, visit) =>
  points.forEach((a, i) => visit(a, points[(i + 1) % points.length], i));
const cross = ([x, z], [u, v], [a, b]) => (u - x) * (b - z) - (v - z) * (a - x);
const interpolate = (a, b, fraction) => a.map((n, i) => n + (b[i] - n) * fraction);
export function anchor(points, { edge, fraction = 0.5 }) {
  return interpolate(points[edge], points[(edge + 1) % points.length], fraction);
}

// Sutherland–Hodgman clipping of convex parts gives the actual intersection
// to paint. Touching edges and single points have zero area. This also covers
// identical rooms and containment, where no boundary crosses another.
export function intersections(first, second) {
  const a = bounds(first),
    b = bounds(second);
  if (a.x + a.width <= b.x || b.x + b.width <= a.x || a.z + a.depth <= b.z || b.z + b.depth <= a.z)
    return [];
  const pieces = [];
  const clips = convexParts(second);
  for (const subject of convexParts(first)) {
    for (const clip of clips) {
      let polygon = subject;
      edges(clip, (p, q) => {
        const out = [];
        edges(polygon, (start, end) => {
          const u = cross(p, q, start),
            v = cross(p, q, end);
          if (u >= 0) out.push(start);
          if (u >= 0 !== v >= 0) out.push(interpolate(start, end, u / (u - v)));
        });
        polygon = out;
      });
      if (polygon.length >= 3 && Math.abs(signedArea(polygon)) > 1e-6) pieces.push(polygon);
    }
  }
  return pieces;
}

export function alignWalls(points, source, targetPoints, target) {
  const angle = (loop, i) => {
    const [x, z] = loop[i],
      [u, v] = loop[(i + 1) % loop.length];
    return Math.atan2(v - z, u - x);
  };
  // Interior normals must point to opposite sides of the common edge,
  // including rooms drawn in opposite directions.
  const flip = signedArea(points) * signedArea(targetPoints) > 0;
  const radians =
    angle(targetPoints, target.edge) - angle(points, source.edge) + (flip ? Math.PI : 0);
  const [x, z] = anchor(points, source),
    [u, v] = anchor(targetPoints, target);
  const c = Math.cos(radians),
    s = Math.sin(radians);
  return {
    points: points.map(([a, b]) => [u + (a - x) * c - (b - z) * s, v + (a - x) * s + (b - z) * c]),
    turns: (Math.atan2(s, c) * 2) / Math.PI,
  };
}

export function snapToWall(points, neighbors, tolerance = 0.14) {
  let best = tolerance,
    offset;
  const direction = Math.sign(signedArea(points));
  edges(points, (a, b, i) => {
    const length = wallLength(points, i);
    const dx = (b[0] - a[0]) / length,
      dz = (b[1] - a[1]) / length;
    for (const neighbor of neighbors) {
      const winding = Math.sign(signedArea(neighbor.points));
      edges(neighbor.points, (c, d) => {
        const p = (c[0] - a[0]) * dx + (c[1] - a[1]) * dz,
          q = (d[0] - a[0]) * dx + (d[1] - a[1]) * dz;
        if (
          (q - p) * direction * winding >= 0 ||
          Math.min(length, Math.max(p, q)) - Math.max(0, Math.min(p, q)) < 0.12
        )
          return;
        const gap = cross(a, b, c) / length;
        if (Math.abs(gap) >= best || Math.abs(gap - cross(a, b, d) / length) > 0.002) return;
        best = Math.abs(gap);
        offset = [-dz * gap, dx * gap];
      });
    }
  });
  return offset ? translate(points, ...offset) : points;
}

// Keep a door on its edge when reshaping. On insertion/deletion use its
// previous physical anchor to find the corresponding new segment.
export function remapDoors(doors, before, after) {
  if (!doors.length || after.length < 3) return [];
  if (before.length === after.length) return doors;
  return doors.map((door) => {
    const { edge, fraction } = nearestWall(after, anchor(before, door));
    return { edge, fraction };
  });
}
