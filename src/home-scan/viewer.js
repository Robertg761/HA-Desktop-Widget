import { bounds, signedArea, translate, validOutline, wallLength } from './geometry.js';
import { formatMeasurement } from '../format.js';
import { t } from '../i18n.js';
import { drawDevices, roomStatus } from './markers.js';
import { anchor } from './layout.js';
import { movePin, roomCenter } from './position.js';

const W = 480,
  H = 270,
  NS = 'http://www.w3.org/2000/svg';
const START_ANGLE = -0.66;
function svg(parent, name, attrs) {
  const child = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, String(value));
  parent.append(child);
  return child;
}
const list = (points) => points.map(([x, y]) => x.toFixed(2) + ',' + y.toFixed(2)).join(' ');

function camera(
  { rooms, selected, focusRoom, cloud, path, plan, angle, lens = 1.5, blueprint, preview },
  locked
) {
  const c = plan ? 1 : Math.cos(angle),
    s = plan ? 0 : Math.sin(angle);
  const raw = ([x, z], h = 0) => [x * c - z * s, plan ? z : (x * s + z * c) * 0.54 - h * 0.84];
  const focus = focusRoom && rooms[selected]?.points.length >= 3;
  const hull = (focus ? [rooms[selected]] : rooms).flatMap((room) =>
    room.points.flatMap((p) => [raw(p), raw(p, room.height)])
  );
  if (plan && preview && !focus) hull.push(...preview);
  if (plan && blueprint && !focus)
    hull.push(
      [blueprint.x, blueprint.z],
      [blueprint.x + blueprint.width, blueprint.z + blueprint.depth]
    );
  if (!focus && !locked && cloud?.length) {
    // Trim both projected axes independently. An arbitrary point halfway
    // through the unsorted cloud could itself be an extreme outlier.
    const sample = cloud.map(([x, z, h]) => raw([x, z], h));
    const sorted = [0, 1].map((axis) => sample.map((p) => p[axis]).sort((a, b) => a - b));
    for (const quantile of [0.015, 0.985]) {
      const index = Math.floor(sample.length * quantile);
      hull.push([sorted[0][index], sorted[1][index]]);
    }
    for (const point of path || []) hull.push(raw(point, lens));
  }
  const box = bounds(
    hull.length
      ? hull
      : [
          [0, 0],
          [5, 4],
        ]
  );
  const scale =
    locked?.scale ?? Math.min((W - 70) / Math.max(1, box.width), (H - 52) / Math.max(1, box.depth));
  const ox = locked?.ox ?? W / 2 - (box.x + box.width / 2) * scale,
    oy = locked?.oy ?? H / 2 - (box.z + box.depth / 2) * scale;
  function project(point, height = 0) {
    const [x, y] = raw(point, height);
    return [x * scale + ox, y * scale + oy];
  }
  return { project, scale, ox, oy, unproject: ([x, y]) => [(x - ox) / scale, (y - oy) / scale] };
}

function drawCloud(parent, { cloud, path, plan, lens = 1.5 }, project) {
  if (!cloud?.length) return;
  for (const [low, high, color] of [
    [-Infinity, 0.12, '#58849e'],
    [0.12, 1.9, '#74dfc9'],
    [1.9, Infinity, '#b5cdf3'],
  ]) {
    let d = '';
    for (const [x, z, h] of cloud) {
      if (h < low || h >= high) continue;
      const [px, py] = project([x, z], h);
      d += 'M' + px.toFixed(1) + ' ' + py.toFixed(1) + 'h0.3';
    }
    svg(parent, 'path', {
      d,
      stroke: color,
      'stroke-width': 2.3,
      'stroke-linecap': 'round',
      opacity: 0.75,
    });
  }
  if (path?.length) {
    const route = path.map((p) => project(p, plan ? 0 : lens));
    svg(parent, 'polyline', {
      points: list(route),
      stroke: '#ffbc77',
      fill: 'none',
      'stroke-width': 1.8,
      'stroke-dasharray': '4 3',
    });
    svg(parent, 'circle', { cx: route[0][0], cy: route[0][1], r: 3, fill: '#ffbc77' });
  }
}

function dimensions(layer, points, base, { edge, calibratable }) {
  const side = Math.sign(signedArea(points));
  base.forEach(([x, z], i) => {
    const [u, v] = base[(i + 1) % base.length];
    const size = Math.hypot(u - x, v - z);
    const selected = edge === i;
    if (selected)
      svg(layer, 'line', { x1: x, y1: z, x2: u, y2: v, stroke: '#ffcd80', 'stroke-width': 5 });
    if (size < 61) return;
    // Offset the dimension away from the floor. Keep labels upright even
    // when the user traced the room in the opposite direction.
    let angle = (Math.atan2(v - z, u - x) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
    const px = (x + u) / 2 + (side * (v - z) * 14) / size;
    const py = (z + v) / 2 - (side * (u - x) * 14) / size;
    const label = svg(layer, 'text', {
      transform: 'translate(' + px + ' ' + py + ') rotate(' + angle + ')',
      'text-anchor': 'middle',
      'dominant-baseline': 'middle',
      'font-size': 12,
      'font-weight': 600,
      'paint-order': 'stroke',
      'stroke-width': 4,
      stroke: '#0e1d2c',
      fill: selected ? '#ffcd80' : '#def3ff',
      ...(calibratable ? { 'data-wall': i } : { 'pointer-events': 'none' }),
    });
    label.textContent = formatMeasurement(wallLength(points, i), 'm', { maximumFractionDigits: 2 });
  });
}

function drawRoom(parent, room, index, options, { project, scale }) {
  const { plan, selected, editing, trace, cloud } = options;
  const active = index === selected;
  const color = room.motion ? '#ffab68' : room.lit ? '#ffcf84' : active ? '#83ecd5' : '#a8c7de';
  const base = room.points.map((p) => project(p));
  const top = room.points.map((p) => project(p, room.height));
  const layer = svg(parent, 'g', { 'data-room': index, 'stroke-linejoin': 'round' });
  const closed = base.length >= 3 && (!trace || validOutline(room.points));
  if (closed) {
    if (!plan) {
      const bottom = room.points.map((p) => project(p, -0.11));
      svg(layer, 'polygon', {
        points: list(bottom),
        fill: '#162b3d',
        stroke: '#7092a6',
        'stroke-width': 1.2,
      });
    }
    svg(layer, 'polygon', {
      points: list(base),
      fill: room.motion ? '#81523d' : room.lit ? '#805d35' : active ? '#235963' : '#284156',
      'fill-opacity': cloud || (plan && options.blueprint) ? 0.36 : room.schematic ? 0.65 : 1,
      ...(room.schematic && { 'stroke-dasharray': '6 3' }),
      stroke: color,
      'stroke-width': plan ? 2.6 : 1.6,
    });
    if (!plan) {
      const sign = Math.sign(signedArea(room.points));
      for (let i = 0; i < base.length; i++) {
        const j = (i + 1) % base.length;
        const side = sign * (base[j][0] - base[i][0]);
        const facing = side > 0;
        const a = facing ? top[i] : project(room.points[i], 0.13);
        const b = facing ? top[j] : project(room.points[j], 0.13);
        const fill = room.lit ? '#735439' : active ? '#306376' : '#324e65';
        svg(layer, 'polygon', {
          points: list([base[i], a, b, base[j]]),
          fill,
          stroke: color,
          'fill-opacity': cloud ? 0.16 : 0.91,
          'stroke-opacity': 0.75,
          'stroke-width': 1,
        });
        if (facing && (base[j][1] - base[i][1]) * sign > 0)
          svg(layer, 'polygon', {
            points: list([base[i], a, b, base[j]]),
            fill: '#091322',
            opacity: 0.25,
          });
        svg(layer, 'polyline', {
          points: list([a, b]),
          stroke: color,
          'stroke-width': Math.max(1.5, Math.min(4, scale * 0.07)),
        });
      }
    }
  } else if (base.length >= 2)
    svg(layer, 'polyline', { points: list(base), fill: 'none', stroke: color, 'stroke-width': 2 });
  if (closed)
    for (const door of room.doors || []) {
      const p = anchor(room.points, door);
      const [u, v] = room.points[door.edge],
        [a, b] = room.points[(door.edge + 1) % base.length];
      const length = Math.hypot(a - u, b - v);
      const width = Math.min(0.9, length * 0.8);
      const offset =
        Math.max(0, Math.min(door.fraction * length - width / 2, length - width)) -
        door.fraction * length;
      const point = (n) => [p[0] + ((a - u) * n) / length, p[1] + ((b - v) * n) / length];
      const start = point(offset),
        end = point(offset + width);
      const marker = svg(layer, 'g', { 'data-door': door.edge, 'pointer-events': 'none' });
      const stroke = (points, color, size) =>
        svg(marker, 'polyline', {
          points: list(points),
          fill: 'none',
          stroke: color,
          'stroke-width': size,
        });
      stroke([project(start), project(end)], '#0e1d2c', 6);
      if (plan) {
        const turn = (Math.sign(signedArea(room.points)) * width) / length;
        const open = [start[0] - (b - v) * turn, start[1] + (a - u) * turn];
        stroke([project(start), project(open)], '#ffdb98', 2.5);
        stroke([project(start), project(end)], '#ffdb98', 1.5);
      } else {
        const h = Math.min(2.1, room.height * 0.85);
        stroke([project(start), project(start, h), project(end, h), project(end)], '#ffdb98', 2.2);
      }
    }
  if (
    plan &&
    !editing &&
    !options.placement &&
    room.name &&
    base.length >= 3 &&
    (!active || !room.markers?.length)
  ) {
    const labelBox = bounds(base);
    if (labelBox.width > 64 && labelBox.depth > 25) {
      const [cx, cy] = project(roomCenter(room.points));
      const label = svg(layer, 'text', {
        x: cx,
        y: cy + 4,
        'text-anchor': 'middle',
        fill: '#f2fcff',
        'font-size': 13,
        'font-weight': 600,
      });
      const max = Math.floor((labelBox.width - 12) / 8);
      label.textContent = room.name.length > max ? room.name.slice(0, max - 1) + '…' : room.name;
    }
  }
  if (!active && !editing && !options.placement && base.length >= 3 && room.devices)
    roomStatus(layer, room, project, bounds(base).width, plan);
  if ((editing && plan && active) || options.example) {
    if (!options.example && closed && !room.schematic)
      dimensions(layer, room.points, base, options);
    base.forEach(([x, y], i) => {
      svg(layer, 'circle', {
        cx: x,
        cy: y,
        r: options.example ? 4 : options.trace || options.numbered ? 9 : 6.5,
        stroke: '#0e2735',
        'stroke-width': 2,
        fill:
          options.highlight === i ||
          options.edge === i ||
          options.edge === (i + base.length - 1) % base.length
            ? '#ffcd80'
            : color,
      });
      if (!options.example && (options.trace || options.numbered)) {
        svg(layer, 'text', {
          x,
          y: y + 3.5,
          'text-anchor': 'middle',
          'font-size': 10,
          'font-weight': 700,
          fill: '#081e29',
          'pointer-events': 'none',
        }).textContent = String(i + 1);
      }
      if (!options.example)
        svg(layer, 'circle', { cx: x, cy: y, r: 14, fill: 'transparent', 'data-corner': i });
    });
    if (trace && base.length > 2)
      svg(layer, 'circle', { cx: base[0][0], cy: base[0][1], r: 10, fill: 'none', stroke: color });
  }
}

// Project 3D world coordinates into an orthographic view. In plan mode keep
// the projection frozen during a drag so the pointer stays on the same corner.
export function createViewer(initial) {
  const element = document.createElementNS(NS, 'svg');
  element.classList.add('hs-scene');
  element.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  element.setAttribute('role', initial.device ? 'group' : 'img');
  element.setAttribute('aria-label', t('3D Home'));
  const options = { angle: START_ANGLE, plan: false, selected: 0, ...initial };
  let drag = null,
    locked = null,
    view;
  function draw(fit = true) {
    if (fit) view = camera(options, options.plan ? locked : null);
    element.classList.toggle('hs-panning', !!options.pan && options.plan);
    element.classList.toggle('hs-plan', options.plan);
    element.classList.toggle('hs-trace', !!options.trace);
    element.replaceChildren();
    const { project } = view;
    if (options.plan && options.blueprint) {
      const { url, x, z, width, depth } = options.blueprint;
      const [left, top] = project([x, z]);
      svg(element, 'image', {
        href: url,
        x: left,
        y: top,
        width: width * view.scale,
        height: depth * view.scale,
        opacity: 0.82,
        'pointer-events': 'none',
        preserveAspectRatio: 'none',
      });
    }
    drawCloud(element, options, project);
    const rows = options.rooms.map((room, index) => ({
      room,
      index,
      depth: room.points.reduce((n, p) => n + project(p)[1], 0) / Math.max(room.points.length, 1),
    }));
    if (!options.plan) rows.sort((a, b) => a.depth - b.depth);
    else if (options.editing)
      rows.sort(
        (a, b) => Number(a.index === options.selected) - Number(b.index === options.selected)
      );
    rows.forEach(({ room, index }) => drawRoom(element, room, index, options, view));
    if (options.plan) {
      for (const overlap of options.overlaps || [])
        svg(element, 'polygon', {
          points: list(overlap.map((p) => project(p))),
          'data-overlap': '',
          fill: '#ff695d',
          'fill-opacity': 0.62,
          'pointer-events': 'none',
        });
      if (options.preview)
        svg(element, 'polygon', {
          points: list(options.preview.map((p) => project(p))),
          'data-preview': '',
          fill: '#83ecd5',
          'fill-opacity': 0.22,
          stroke: '#83ecd5',
          'stroke-width': 3,
          'stroke-dasharray': '6 4',
          'pointer-events': 'none',
        });
    }
    for (const span of options.weakSpans || []) {
      const [a, b] = span.map((p) => project(p));
      svg(element, 'line', {
        x1: a[0],
        y1: a[1],
        x2: b[0],
        y2: b[1],
        stroke: '#ffb453',
        'stroke-width': 5,
        'stroke-dasharray': '8 5',
        'pointer-events': 'none',
        'data-gap': '',
      });
    }
    for (const { from, to, name } of options.shifts || []) {
      const [x1, y1] = project(from),
        [x2, y2] = project(to);
      const group = svg(element, 'g', {
        'data-shift': '',
        'pointer-events': 'none',
        stroke: '#ffbc77',
        'stroke-width': 2.5,
      });
      svg(group, 'title', {}).textContent = name;
      svg(group, 'line', { x1, y1, x2, y2, 'stroke-dasharray': '4 3' });
      svg(group, 'circle', { cx: x1, cy: y1, r: 7, fill: '#0e1d2c' });
      svg(group, 'circle', { cx: x2, cy: y2, r: 5, fill: '#ffbc77' });
    }
    drawDevices(element, options, project, drag?.preview);
    element.classList.toggle('hs-placing', !!options.placement);
  }
  function local(event) {
    const point = element.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const { x, y } = point.matrixTransform(element.getScreenCTM().inverse());
    return [x, y];
  }
  function freeze() {
    if (options.plan) locked = { scale: view.scale, ox: view.ox, oy: view.oy };
  }
  function shift(dx, dy) {
    if (!options.plan) return;
    locked = { scale: view.scale, ox: view.ox + dx, oy: view.oy + dy };
    draw();
  }
  function zoom(factor, [x, y] = [W / 2, H / 2]) {
    if (!options.plan) return;
    const scale = Math.max(0.1, Math.min(2000, view.scale * factor));
    const ratio = scale / view.scale;
    locked = { scale, ox: x + (view.ox - x) * ratio, oy: y + (view.oy - y) * ratio };
    draw();
  }
  if (options.editing || options.placement) {
    element.setAttribute('tabindex', '0');
    element.addEventListener(
      'wheel',
      (event) => {
        if (!options.plan || (!event.ctrlKey && !event.metaKey)) return;
        event.preventDefault();
        zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, local(event));
      },
      { passive: false }
    );
    element.addEventListener('keydown', (event) => {
      if (!options.plan || event.altKey || event.metaKey || event.ctrlKey) return;
      const pan = {
        ArrowUp: [0, 28],
        ArrowDown: [0, -28],
        ArrowRight: [-28, 0],
        ArrowLeft: [28, 0],
      }[event.key];
      if (pan) shift(...pan);
      else if (['+', '=', '-'].includes(event.key)) zoom(event.key === '-' ? 0.8 : 1.25);
      else if (event.key === '0') {
        locked = null;
        draw();
      } else return;
      event.preventDefault();
    });
  }
  if (!options.example) {
    element.addEventListener('keydown', (event) => {
      if (!['Enter', ' '].includes(event.key)) return;
      const marker = event.target.closest('[data-cluster],[data-device]');
      if (!marker) return;
      event.preventDefault();
      if (marker.dataset.cluster) options.cluster?.(marker.dataset.cluster.split(' '));
      else options.device?.(marker.dataset.device);
    });
    element.addEventListener('pointerdown', (event) => {
      if (drag || event.button !== 0) return;
      const room = event.target.closest('[data-room]')?.dataset.room;
      const corner = event.target.closest('[data-corner]')?.dataset.corner;
      const point = local(event);
      const device = event.target.closest('[data-device]')?.dataset.device;
      const target = device || (options.placement && options.currentDevice);
      drag = {
        id: event.pointerId,
        point,
        panning:
          options.plan && (options.pan || (options.editing && !options.trace && !room && !device)),
        ox: view.ox,
        oy: view.oy,
        angle: options.angle,
        room: Number(room),
        device,
        cluster: event.target.closest('[data-cluster]')?.dataset.cluster,
        marker: options.rooms[options.selected]?.markers?.find((m) => m.id === target),
        corner: Number(corner),
        wall: Number(event.target.closest('[data-wall]')?.dataset.wall),
        points: options.rooms[options.selected]?.points,
        moved: false,
      };
      element.setPointerCapture(event.pointerId);
    });
    element.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const [x, y] = local(event),
        dx = x - drag.point[0],
        dy = y - drag.point[1];
      if (Math.hypot(dx, dy) < 3 && !drag.moved) return;
      drag.moved = true;
      if (drag.cluster) return;
      if (drag.panning) {
        locked = { scale: view.scale, ox: drag.ox + dx, oy: drag.oy + dy };
        draw();
      } else if (!options.plan) {
        options.angle = drag.angle + dx / 120;
        draw();
      } else if (options.placement && drag.device && drag.marker) {
        const item = options.rooms[options.selected];
        // Keep the preview separate so live readings can update mid-drag.
        drag.preview = movePin(item, drag.marker.pin, view.unproject([x, y]));
        draw(false);
      } else if (options.editing && drag.room === options.selected && drag.points.length) {
        const amount = (n) => Math.round((n / view.scale) * 100) / 100;
        const points = Number.isInteger(drag.corner)
          ? drag.points.map(([u, v], i) =>
              drag.corner === i ? [u + amount(dx), v + amount(dy)] : [u, v]
            )
          : translate(drag.points, amount(dx), amount(dy));
        const preview =
          !Number.isInteger(drag.corner) && options.snap ? options.snap(points) : points;
        options.rooms[options.selected] = { ...options.rooms[options.selected], points: preview };
        if (options.collisions) options.overlaps = options.collisions(preview);
        draw(false);
      }
    });
    function end(event, canceled = false) {
      if (!drag || event.pointerId !== drag.id) return;
      const was = drag;
      drag = null;
      if (element.hasPointerCapture(event.pointerId))
        element.releasePointerCapture(event.pointerId);
      if (was.panning) return;
      if (was.cluster) {
        if (!canceled && !was.moved) options.cluster?.(was.cluster.split(' '));
        return;
      }
      if (was.moved && !options.plan) options.onView?.(options.plan, options.angle);
      if (was.moved && options.plan && options.placement && was.device) {
        if (!canceled) options.position?.(was.device, view.unproject(local(event)));
        draw(false);
      } else if (was.moved && options.plan && options.editing && was.room === options.selected) {
        const points = options.rooms[options.selected].points;
        if (canceled || !options.change(points))
          options.rooms[options.selected].points = was.points;
        if (canceled && options.collisions) options.overlaps = options.collisions(was.points);
        draw();
      } else if (!canceled && !was.moved) {
        if (was.device) options.device?.(was.device);
        else if (options.plan && options.placement && options.currentDevice)
          options.position?.(options.currentDevice, view.unproject(was.point));
        else if (options.plan && Number.isInteger(was.corner) && was.room === options.selected)
          options.selectCorner?.(was.corner);
        else if (options.plan && Number.isInteger(was.wall)) options.selectWall?.(was.wall);
        else if (options.plan && options.trace && !Number.isInteger(was.corner))
          options.add(view.unproject(was.point));
        else if (Number.isInteger(was.room)) options.select?.(was.room);
      }
    }
    element.addEventListener('pointerup', (event) => end(event));
    element.addEventListener('pointercancel', (event) => end(event, true));
    element.addEventListener('lostpointercapture', (event) => end(event, true));
  }
  draw();
  return {
    element,
    freeze,
    reveal(point) {
      if (!options.plan) return;
      const [x, y] = view.project(point);
      if (x >= 24 && x <= W - 24 && y >= 24 && y <= H - 24) return;
      locked = null;
      draw();
      freeze();
    },
    zoom,
    fit(focusRoom = false) {
      locked = null;
      options.focusRoom = focusRoom;
      draw();
    },
    update(changes, fit = true) {
      if (drag?.marker && changes.rooms) {
        // An entity ID may be reassigned between pointerdown and pointerup.
        // Cancel the gesture if the original marker is no longer under it.
        const { marker, id } = drag;
        const room = changes.rooms[changes.selected ?? options.selected];
        const next = room?.markers?.find((m) => m.id === marker.id);
        if (!next || next.registryId !== marker.registryId || next.missing !== marker.missing) {
          drag = null;
          if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
        }
      }
      const changedPlan = changes.plan !== undefined && changes.plan !== options.plan;
      Object.assign(options, changes);
      if (changedPlan) options.onView?.(options.plan, options.angle);
      draw(fit && !drag?.preview);
    },
    turn() {
      options.angle += Math.PI / 4;
      draw();
      options.onView?.(options.plan, options.angle);
    },
  };
}
