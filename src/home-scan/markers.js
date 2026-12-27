import { createLineIcon } from '../entity-icons.js';
import { t, formatNumber } from '../i18n.js';
import { anchored, roomCenter } from './position.js';

const NS = 'http://www.w3.org/2000/svg';
function shape(layer, tag, props) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  layer.append(node);
  return node;
}
const path = (points) => points.map(([x, y]) => x.toFixed(2) + ',' + y.toFixed(2)).join(' ');
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function opening(layer, room, device, { point, wall }, project, plan) {
  const door = device.kind === 'door',
    blind = device.kind === 'blind';
  const height = room.height * 0.84;
  const base = door ? 0 : room.height * 0.32;
  const width = Math.min(wall.length * 0.85, door ? 0.85 : 1.35);
  const start = clamp(wall.fraction * wall.length - width / 2, 0, wall.length - width);
  const along = (distance) =>
    point.map((a, i) => a + wall.tangent[i] * (start + distance - wall.fraction * wall.length));
  const a = along(0),
    b = along(width);
  const color = !device.available ? '#8196aa' : device.active ? '#ffbe75' : '#9ae2f4';
  const segment = (p, q, stroke, w) =>
    shape(layer, 'polyline', {
      points: path([p, q]),
      stroke,
      'stroke-width': w,
      'stroke-linecap': 'round',
      fill: 'none',
    });
  if (plan) {
    segment(project(a), project(b), '#0e1d2c', 6);
    if (door && device.active) {
      const end = [a[0] - wall.tangent[1] * width, a[1] + wall.tangent[0] * width];
      segment(project(a), project(end), color, 3);
    } else segment(project(a), project(b), color, device.active ? 1.5 : 3.5);
    return;
  }
  const panel = [project(a, base), project(b, base), project(b, height), project(a, height)];
  shape(layer, 'polygon', {
    points: path(panel),
    fill: device.active ? '#102235' : '#48778f',
    'fill-opacity': 0.89,
    stroke: color,
    'stroke-width': 1.6,
  });
  if (blind) {
    const position = device.entity?.attributes?.current_position;
    const amount = Number.isFinite(position)
      ? 1 - clamp(position / 100, 0, 1)
      : device.active
        ? 0.08
        : 1;
    for (let i = 0; i < 8 * amount; i++) {
      const y = height - (i * (height - base)) / 8;
      segment(project(a, y), project(b, y), '#c1d6e2', 1.8);
    }
  } else if (!door) {
    const mid = along(width / 2);
    segment(project(mid, base), project(mid, height), color, 1);
  } else if (device.active) {
    const end = [a[0] - wall.tangent[1] * width, a[1] + wall.tangent[0] * width];
    shape(layer, 'polygon', {
      points: path([project(a), project(end), project(end, height), project(a, height)]),
      stroke: color,
      fill: '#674630',
      'fill-opacity': 0.83,
    });
  }
}

// A compact summary remains visible on every room, including rooms whose pins
// are hidden in the full-floor view. It never infers occupancy from a light.
export function roomReadings(room) {
  return [
    room.motion && ['activity', t('Motion')],
    room.temperature && [
      'thermometer',
      [room.temperature, room.sourceName].filter(Boolean).join(' · '),
    ],
    room.sourceUnavailable &&
      room.ambient && ['thermometer', room.sourceName + ' · ' + t('Unavailable')],
    room.openings && ['door-open', t('{{count}} open', { count: formatNumber(room.openings) })],
  ].filter(Boolean);
}
export function roomStatus(layer, room, project, width, plan) {
  const label = roomReadings(room)
    .map(([, text]) => text)
    .join(' · ');
  if (!label || width < 46) return;
  const [x, y] = project(roomCenter(room.points));
  const length = Math.min(200, Math.max(44, label.length * 6.4 + 18));
  const badge = shape(layer, 'g', {
    transform:
      'translate(' +
      clamp(x, length / 2 + 3, 477 - length / 2) +
      ' ' +
      clamp(y + (plan ? 20 : 0), 14, 256) +
      ')',
  });
  shape(badge, 'rect', {
    x: -length / 2,
    y: -10,
    width: length,
    height: 20,
    rx: 8,
    fill: room.motion ? '#6e4526' : '#102437',
    'fill-opacity': 0.95,
    stroke: room.motion ? '#ffbf7b' : '#467b90',
  });
  shape(badge, 'text', {
    'text-anchor': 'middle',
    y: 4,
    'font-size': 11.5,
    'font-weight': 650,
    fill: room.motion ? '#ffe4be' : '#def8ff',
  }).textContent = label;
}

function separate([x, y], taken) {
  // Small callouts shift when anchors coincide (for example a blind and
  // its window). The leader line still lands at the true position.
  for (const radius of [0, 30, 56, 83]) {
    for (let i = 0; i < (radius ? 12 : 1); i++) {
      const a = (i * Math.PI) / 6;
      const point = [
        clamp(x + radius * Math.cos(a), 17, 463),
        clamp(y + radius * Math.sin(a), 17, 253),
      ];
      if (taken.every(([px, py]) => Math.hypot(point[0] - px, point[1] - py) >= 32)) return point;
    }
  }
  return null;
}

// Reserve a separate target for the active drag handle. Other close
// anchors and physical-device siblings share a numbered, inert chooser.
export function markerGroups(pins, project, placement, currentDevice) {
  const groups = [];
  const dense = pins.length > 12;
  for (const pin of pins) {
    const { device, position } = pin;
    const point = project(position.point, position.height);
    const selected = placement && device.id === currentDevice;
    if (placement && (point[0] < -12 || point[0] > 492 || point[1] < -12 || point[1] > 282))
      continue;
    const distance = (g) => Math.hypot(g.anchor[0] - point[0], g.anchor[1] - point[1]);
    const sibling =
      !placement &&
      device.deviceId &&
      !device.unconfirmed &&
      groups.find((g) =>
        g.members.some((m) => m.device.deviceId === device.deviceId && !m.device.unconfirmed)
      );
    const near = sibling || groups.find((g) => !g.selected && distance(g) < (dense ? 32 : 1.5));
    if (near && !selected) {
      near.members.push(pin);
      continue;
    }
    const center = selected
      ? point
      : separate(
          point,
          groups.map((g) => g.center)
        );
    if (!center) {
      const closest = groups
        .filter((g) => !g.selected)
        .sort((a, b) => distance(a) - distance(b))[0];
      if (closest) {
        closest.members.push(pin);
        continue;
      }
    }
    groups.push({ anchor: point, center: center || point, members: [pin], selected });
  }
  return groups;
}

function drawCluster(parent, group) {
  const {
    center: [x, y],
    members,
  } = group;
  const ids = members.map((m) => m.device.id);
  const label = t('Choose from {{count}} entities', { count: formatNumber(ids.length) });
  const layer = shape(parent, 'g', {
    'data-cluster': ids.join(' '),
    'aria-label': label,
    role: 'button',
    tabindex: 0,
    transform: 'translate(' + x + ' ' + y + ')',
  });
  shape(layer, 'title', {}).textContent = label;
  const color = members.some((m) => m.device.active) ? '#ffce89' : '#9feadd';
  shape(layer, 'circle', { r: 15, fill: '#102738', stroke: color, 'stroke-width': 2 });
  shape(layer, 'text', {
    'text-anchor': 'middle',
    'font-size': 12,
    'font-weight': 700,
    y: 4,
    fill: color,
  }).textContent = formatNumber(ids.length);
}

export function drawDevices(parent, options, project, preview) {
  const { rooms, selected, plan, placement, currentDevice } = options;
  const pins = [];
  rooms.forEach((room, index) => {
    if (!room.markers?.length) return;
    const walls = shape(parent, 'g', { 'pointer-events': 'none' });
    for (const marker of room.markers) {
      const device = marker.id === preview?.id ? { ...marker, pin: preview } : marker;
      const position = anchored(room, device.pin);
      if (
        ['door', 'window', 'blind'].includes(device.kind) &&
        ['wall', 'window'].includes(device.pin.mount)
      )
        opening(walls, room, device, position, project, plan);
      if (index === selected) pins.push({ device, position });
    }
  });
  if (!pins.length) return;
  pins.sort(
    (a, b) => Number(b.device.id === currentDevice) - Number(a.device.id === currentDevice)
  );
  const groups = markerGroups(pins, project, placement, currentDevice);
  for (const groupInfo of groups.reverse()) {
    if (groupInfo.members.length > 1) {
      drawCluster(parent, groupInfo);
      continue;
    }
    const {
      device,
      position: { point, height },
    } = groupInfo.members[0];
    const chosen = currentDevice === device.id;
    const {
      anchor,
      center: [x, y],
    } = groupInfo;
    const foot = project(point);
    const color = !device.available ? '#a2b3c1' : device.active ? '#ffce89' : '#9feadd';
    const layer = shape(parent, 'g', {
      'data-device': device.id,
      role: 'button',
      tabindex: 0,
      'aria-label': device.name + ' · ' + device.value,
    });
    shape(layer, 'title', {}).textContent = device.name + ' · ' + device.value;
    if (!plan || x !== anchor[0] || y !== anchor[1]) {
      shape(layer, 'polyline', {
        points: path([foot, anchor, [x, y]]),
        fill: 'none',
        stroke: color,
        'stroke-width': 1.35,
        'stroke-dasharray': '3 2',
        'pointer-events': 'none',
        'stroke-opacity': 0.78,
      });
      shape(layer, 'circle', { cx: foot[0], cy: foot[1], r: 2.5, fill: color });
    }
    if (['camera', 'motion'].includes(device.kind) && (placement || device.active)) {
      const rays = [-29, 29].map((degrees) => {
        const a = ((device.pin.angle + degrees) * Math.PI) / 180;
        return project([point[0] + 1.4 * Math.sin(a), point[1] - 1.4 * Math.cos(a)], height);
      });
      shape(layer, 'polygon', {
        points: path([anchor, ...rays]),
        fill: color,
        'fill-opacity': 0.2,
        stroke: color,
        'stroke-opacity': 0.55,
        'pointer-events': 'none',
      });
    }
    const group = shape(layer, 'g', { transform: 'translate(' + x + ' ' + y + ')' });
    if (device.active || chosen)
      shape(group, 'circle', {
        r: 17,
        fill: color,
        'fill-opacity': 0.22,
        stroke: chosen ? '#fff' : 'none',
        'stroke-width': 1.5,
      });
    shape(group, 'circle', {
      r: 13,
      fill: device.active ? color : '#102738',
      stroke: color,
      'stroke-width': 1.5,
    });
    const icon = createLineIcon(device.icon);
    for (const [key, value] of Object.entries({
      x: -8,
      y: -8,
      width: 16,
      height: 16,
      color: device.active ? '#342318' : color,
    }))
      icon.setAttribute(key, value);
    group.append(icon);
    shape(group, 'circle', { r: 15, fill: 'transparent' });
  }
}
