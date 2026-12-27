import { getEntityLineIconName } from '../entity-icons.js';
import { getEntityDisplayName, getEntityDisplayState } from '../utils.js';
import { entityAreaIds } from '../room-dashboard.js';
import { t } from '../i18n.js';
import { atWindow, bindWindows, suggestPin } from './position.js';

const TYPES = new Set([
  'light',
  'switch',
  'fan',
  'climate',
  'cover',
  'camera',
  'media_player',
  'sensor',
  'binary_sensor',
  'vacuum',
  'lock',
  'humidifier',
  'water_heater',
]);
const clean = (name, length) =>
  String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, length);

export function deviceKind(entity) {
  const domain = entity.entity_id.split('.')[0];
  const type = entity.attributes?.device_class;
  if (domain === 'binary_sensor') {
    if (['motion', 'occupancy', 'presence'].includes(type)) return 'motion';
    if (['door', 'garage_door', 'opening'].includes(type)) return 'door';
    if (type === 'window') return 'window';
  }
  if (domain === 'cover') {
    if (['door', 'garage', 'gate'].includes(type)) return 'door';
    if (type === 'window') return 'window';
    return 'blind';
  }
  if (domain === 'switch' && type === 'outlet') return 'plug';
  if (domain === 'sensor' && ['humidity', 'temperature'].includes(type)) return type;
  return domain;
}

export function floorList(project, state) {
  const floors = new Map(project.floors.map((floor) => [floor.id, floor]));
  const haFloors = Object.values(state.FLOORS || {})
    .filter((floor) => floor?.floor_id && floor?.name)
    .sort((a, b) => (a.level || 0) - (b.level || 0));
  for (const floor of haFloors) {
    const id = 'ha:' + floor.floor_id;
    floors.set(id, { id, name: clean(floor.name, 80), level: floor.level });
  }
  // Area access and floor access can be granted separately.
  for (const area of Object.values(state.AREAS || {})) {
    if (!area?.floor_id) continue;
    const id = 'ha:' + area.floor_id;
    if (!floors.has(id)) floors.set(id, { id, name: clean(area.floor_id, 80) });
  }
  return floors;
}

export function areasForSetup(state, floors) {
  return Object.values(state.AREAS || {})
    .filter((a) => a?.area_id && a.name)
    .map((a) => {
      const floorId = a.floor_id ? 'ha:' + a.floor_id : '';
      const name = clean(a.name, 64);
      const level = floors.get(floorId)?.name;
      return { id: a.area_id, name, floorId, label: level ? name + ' · ' + level : name };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

// Use the same precedence as the widget's Starter. State-only entities are
// still available to place by hand if the account cannot read the registries.
export function discover(state, project) {
  const floors = floorList(project, state);
  const areas = areasForSetup(state, floors);
  const known = new Set(areas.map((area) => area.id));
  const registry = state.ENTITY_REGISTRY || [];
  const areaIds = entityAreaIds(registry, state.DEVICE_REGISTRY || []);
  const physical = new Map(
    (state.DEVICE_REGISTRY || []).map((d) => [d.id, clean(d.name_by_user || d.name, 128)])
  );
  const entries = new Map(registry.map((entry) => [entry.entity_id, entry]));
  const byId = new Map(),
    byRegistry = new Map(),
    byArea = new Map();
  for (const [id, entity] of Object.entries(state.STATES || {})) {
    const row = entries.get(id);
    const domain = id.split('.')[0];
    if (
      !TYPES.has(domain) ||
      row?.hidden_by ||
      row?.disabled_by ||
      row?.entity_category ||
      !entity?.entity_id ||
      id !== entity.entity_id ||
      !/^[a-z_]+\.[a-z0-9_]+$/.test(id)
    )
      continue;
    const areaId = areaIds.get(id) || '';
    const device = {
      id,
      domain,
      kind: deviceKind(entity),
      areaId,
      unassigned: !known.has(areaId),
      registryId: row?.id || '',
      deviceId: row?.device_id || '',
      deviceName: physical.get(row?.device_id) || '',
      name: clean(getEntityDisplayName(entity), 128) || id,
    };
    byId.set(id, device);
    if (device.registryId) byRegistry.set(device.registryId, device);
    if (!byArea.has(areaId)) byArea.set(areaId, []);
    byArea.get(areaId).push(device);
  }
  const devices = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  const ignored = new Set(Object.keys(state.STATES || {}).filter((id) => !byId.has(id)));
  return { floors, areas, devices, byId, byRegistry, byArea, ignored };
}

// HA can add a state without a registry update, including on accounts which
// cannot read the registry. Ordinary readings need no new discovery pass.
export function catalogChanged(catalog, changes) {
  return changes.some(({ entityId, entity }) => {
    const device = catalog.byId.get(entityId);
    if (entity === null) return !!device;
    if (!entity) return false;
    if (!device) return !catalog.ignored.has(entityId);
    return (
      device.kind !== deviceKind(entity) ||
      device.name !== (clean(getEntityDisplayName(entity), 128) || entityId)
    );
  });
}

export function readDevice(device, state, online = true) {
  const entity = !device.missing && state.STATES?.[device.id];
  const available = !!entity && !['unknown', 'unavailable'].includes(entity.state) && online;
  const active =
    available &&
    (['on', 'open', 'opening', 'playing', 'recording', 'detected'].includes(entity.state) ||
      (device.kind === 'climate' &&
        ['heating', 'cooling'].includes(entity.attributes?.hvac_action)));
  const icon = entity ? getEntityLineIconName(entity) : 'triangle-alert';
  const value = !online
    ? t('Offline')
    : !entity
      ? t('Missing device')
      : getEntityDisplayState(entity);
  return { ...device, entity, icon, value, active, available };
}

// A registry id survives an entity-id rename. Never silently attach an old
// placement to a different registry entry that reused its friendly id.
export function resolvePin(pin, catalog) {
  const exact = catalog.byId.get(pin.id);
  if (!pin.registryId) return exact;
  const match =
    exact?.registryId === pin.registryId ? exact : catalog.byRegistry.get(pin.registryId);
  return match?.domain === pin.id.split('.')[0] ? match : undefined;
}

// Update the draft as a single operation, including swaps and window links.
// Replacing by stale text IDs can otherwise remove the old lamp when a new
// one takes its name. A name held by a missing pin is reserved until the user
// repairs that link. Propagate that reservation back along a rename chain.
function followRenames(project, catalog) {
  const renamed = new Map(),
    incoming = new Map(),
    reserved = new Set(),
    blocked = new Set();
  for (const room of project.rooms) {
    for (const pin of room.pins || []) {
      const next = resolvePin(pin, catalog);
      if (!next || next.id === pin.id) reserved.add(pin.id);
      else {
        renamed.set(pin.id, next.id);
        incoming.set(next.id, pin.id);
      }
    }
  }
  for (const id of reserved) {
    const old = incoming.get(id);
    if (!old) continue;
    renamed.delete(old);
    blocked.add(id);
    reserved.add(old);
  }
  if (renamed.size) {
    const rooms = project.rooms.map((room) => {
      if (!room.pins?.some((p) => renamed.has(p.id))) return room;
      const pins = room.pins.map((pin) => {
        const id = renamed.get(pin.id);
        const windowId = renamed.get(pin.windowId);
        return {
          ...pin,
          ...(id && { id, name: catalog.byId.get(id).name }),
          ...(windowId && { windowId }),
        };
      });
      const next = { ...room, pins };
      if (room.hidden) next.hidden = room.hidden.filter((id) => !pins.some((p) => p.id === id));
      return next;
    });
    project = { ...project, rooms };
  }
  return { project, renamed, blocked };
}

export function inventory(source, catalog) {
  const { project, renamed, blocked } = followRenames(source, catalog);
  const claimed = new Map();
  const assigned = project.rooms.map((room, index) => {
    const rows = [];
    for (const pin of room.pins || []) {
      const match = resolvePin(pin, catalog);
      const device = (!blocked.has(pin.id) && match?.id === pin.id && match) || {
        id: pin.id,
        name: pin.name,
        registryId: pin.registryId,
        missing: true,
        kind: 'missing',
      };
      claimed.set(device.id, index);
      rows.push({ ...device, pin, ...(pin.unconfirmed && { unconfirmed: true }) });
    }
    return rows;
  });
  project.rooms.forEach((room, index) => {
    if (!room.areaId) return;
    for (const device of catalog.byArea.get(room.areaId) || []) {
      if (claimed.has(device.id) || room.hidden?.includes(device.id)) continue;
      assigned[index].push(device);
      claimed.set(device.id, index);
    }
  });
  const loose = catalog.devices.filter((device) => !claimed.has(device.id));
  return { project, renamed, blocked, assigned, claimed, loose };
}

// Restored entity IDs may refer to different hardware in this home. Only a
// matching registry identity of the same domain can retain verification.
// Reserve missing IDs too, so a future registry update cannot enable them.
export function previewRestore(project, catalog) {
  const model = {
    ...project,
    rooms: project.rooms.map((room) =>
      !room.pins
        ? room
        : {
            ...room,
            pins: room.pins.map((pin) =>
              pin.registryId && !pin.unconfirmed
                ? pin
                : { ...pin, unconfirmed: true, verified: false }
            ),
          }
    ),
  };
  const links = inventory(model, catalog);
  const groups = { confirmed: [], ambiguous: [], missing: [] };
  for (const device of links.assigned.flat()) {
    if (!device.pin) continue;
    const group = device.missing
      ? groups.missing
      : device.unconfirmed
        ? groups.ambiguous
        : groups.confirmed;
    group.push(device.pin.name + ' · ' + device.id);
  }
  return { project: links.project, groups };
}

export function activeRoom(room, rows, state, online) {
  const devices = rows.map((d) => readDevice(d, state, online));
  // A saved marker still has a position on a cold offline start. Missing
  // devices get an inert warning icon, never a reading from a reused ID.
  const placed = devices.filter((d) => d.pin);
  const markers = bindWindows(
    placed.map((d) => d.pin),
    new Map(placed.map((d) => [d.pin.id, d]))
  ).map((pin, i) => ({ ...placed[i], pin }));
  const sources = devices
    .filter((d) => !d.unconfirmed && ['temperature', 'climate'].includes(d.kind))
    .sort((a, b) => a.id.localeCompare(b.id));
  const sensors = sources.filter((d) => d.kind === 'temperature');
  const automatic = sensors.length ? sensors : sources;
  // Multiple temperature sensors can include appliances. Never choose an
  // arbitrary first reading, or switch sensors when one goes offline.
  const source = room.ambient
    ? sources.find((d) =>
        room.ambient.registryId
          ? d.registryId === room.ambient.registryId
          : d.id === room.ambient.id
      )
    : automatic.length === 1
      ? automatic[0]
      : undefined;
  const current = source?.entity?.attributes?.current_temperature;
  let temperature = '';
  if (source?.available) {
    if (source.kind === 'temperature') temperature = source.value;
    else if (Number.isFinite(current))
      temperature =
        current.toLocaleString() +
        (source.entity.attributes.temperature_unit || state.UNIT_SYSTEM?.temperature || '°');
  }
  const sourceName = source?.name || room.ambient?.name;
  return {
    ...room,
    devices,
    markers,
    temperature,
    sources,
    sourceName,
    sourceId: source?.id,
    sourceUnavailable: !!sourceName && !temperature,
    lit: devices.some((d) => d.kind === 'light' && d.active),
    motion: devices.some((d) => d.kind === 'motion' && d.active),
    openings: devices.filter((d) => ['door', 'window'].includes(d.kind) && d.active).length,
  };
}

// Explicit placements take precedence over area inheritance. Moving or hiding
// an entity changes only the project, never HA's area or device registries.
export function assignPin(project, index, pin, replaceId = pin.id, kind) {
  const rooms = project.rooms.map((room, i) => {
    const removed = new Set([pin.id]);
    for (const old of room.pins || [])
      if (pin.registryId && old.registryId === pin.registryId) removed.add(old.id);
    if (i === index) removed.add(replaceId);
    const pins = (room.pins || [])
      .filter((old) => !removed.has(old.id))
      .map((old) => {
        if (!removed.has(old.windowId)) return old;
        // Keep the blind at the last real window position when detaching.
        // Replacing a contact with another type must not link it to a door.
        const keep =
          i === index &&
          old.windowId === replaceId &&
          !pin.windowId &&
          (kind === 'window' || (pin.id === replaceId && (!kind || kind === 'missing')));
        const anchor = keep ? pin : room.pins.find((p) => p.id === old.windowId);
        return { ...atWindow(old, anchor), windowId: keep ? pin.id : undefined };
      });
    const hidden = new Set(room.hidden || []);
    if (i === index) {
      const previous = room.pins?.findIndex((old) => old.id === replaceId) ?? -1;
      if (previous === -1) pins.push(pin);
      else pins.splice(previous, 0, pin);
      hidden.delete(pin.id);
      if (pin.id !== replaceId) hidden.add(replaceId);
    }
    return { ...room, pins, hidden: [...hidden] };
  });
  return { ...project, rooms };
}

export function removeDevice(room, device) {
  const id = device.pin?.id || device.id;
  const anchor = room.pins?.find((p) => p.id === id);
  const pins = (room.pins || [])
    .filter((p) => p.id !== id)
    .map((p) => (p.windowId === id ? { ...atWindow(p, anchor), windowId: undefined } : p));
  const hidden = [...new Set([...(room.hidden || []), device.id])];
  return { ...room, pins, hidden };
}

export function suggestLayout(room, rows, limit) {
  const pins = [...(room.pins || [])];
  const counts = new Map();
  const anchors = new Map();
  // Give sensors on one physical device the same suggested location.
  // Respect existing placements and keep distinct mounts independent.
  for (const device of rows) {
    if (device.missing || pins.length >= limit) continue;
    const suggestion = suggestPin(room, device);
    const group = ['wall', 'window'].includes(suggestion.mount) ? 'wall' : suggestion.mount;
    const key = device.deviceId && !device.unconfirmed ? group + ':' + device.deviceId : null;
    const sibling = key && anchors.get(key);
    const index = counts.get(group) || 0;
    const pin = device.pin || suggestPin(room, device, index);
    if (!device.pin) pins.push(sibling ? { ...pin, u: sibling.u, v: sibling.v } : pin);
    if (!sibling) {
      if (key) anchors.set(key, pin);
      counts.set(group, index + 1);
    }
  }
  return { ...room, pins };
}
