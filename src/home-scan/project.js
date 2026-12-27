// Only geometry, labels and links belong to a 3D Home. Project backups never
// serialize a state object, HA URL, session, camera frame or control command.
import { MAX_ROOMS, validOutline } from './geometry.js';

export const PROJECT_LIMIT = 2 * 1024 * 1024;
export const MAX_PINS = 128;
export const MOUNTS = ['ceiling', 'wall', 'floor', 'window', 'free'];
export const emptyProject = () => ({ version: 2, rooms: [], floors: [], skipped: [], pending: '' });
const text = (value, max = 128) =>
  typeof value === 'string' &&
  value.length <= max &&
  ![...value].some((ch) => ch.charCodeAt(0) < 32);
const entityId = (id) => text(id, 255) && /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(id);
const finite = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const unique = (items) => new Set(items).size === items.length;

function check(ok) {
  if (!ok) throw new Error('invalid-project');
}
function array(value, max) {
  check(Array.isArray(value) && value.length <= max);
  return value;
}
function pinData(value) {
  const { id, name, registryId, u, v, mount, height, angle, windowId, verified } = value;
  check(entityId(id) && text(name, 128) && name.trim());
  check(registryId === undefined || text(registryId));
  check(finite(u, 1) && finite(v, 1) && finite(height, 10) && finite(angle, 360));
  check(MOUNTS.includes(mount) && (verified === undefined || typeof verified === 'boolean'));
  for (const flag of ['unconfirmed', 'reviewPosition'])
    check(value[flag] === undefined || typeof value[flag] === 'boolean');
  check(!windowId || (entityId(windowId) && windowId !== id && id.startsWith('cover.')));
  return {
    id,
    name,
    u,
    v,
    mount,
    height,
    angle,
    ...(registryId ? { registryId } : {}),
    ...(windowId ? { windowId } : {}),
    ...(value.unconfirmed && { unconfirmed: true }),
    ...(value.reviewPosition && { reviewPosition: true }),
    ...(verified && !value.unconfirmed && !value.reviewPosition ? { verified } : {}),
  };
}

export function doorData(doors, count) {
  return array(doors, 48).map(({ edge, fraction }) => {
    check(Number.isInteger(edge) && edge >= 0 && edge < count && finite(fraction, 1));
    return { edge, fraction };
  });
}

// Strict on import. Silently dropping one room from a damaged file and then
// replacing the current home would turn a recoverable mistake into data loss.
export function projectData(value) {
  const legacy = value?.version === 1;
  check(legacy || value?.version === 2);
  const project = emptyProject();
  if (!legacy) {
    project.floors = array(value.floors, 128).map(({ id, name }) => {
      check(text(id, 160) && id && text(name, 80) && name.trim());
      return { id, name };
    });
    check(unique(project.floors.map((floor) => floor.id)));
    project.skipped = array(value.skipped, 2048);
    check(project.skipped.every((id) => text(id) && id) && unique(project.skipped));
    check(text(value.pending));
    project.pending = value.pending;
  }
  project.rooms = array(value.rooms, MAX_ROOMS).map((entry) => {
    const { name, areaId, height, points } = entry;
    check(text(name, 64) && name.trim() && text(areaId));
    check(finite(height, 10) && height >= 1 && validOutline(points));
    const room = { name, areaId, height, points: points.map(([x, z]) => [x, z]) };
    if (legacy) return room;
    if (entry.floorId !== undefined) {
      check(text(entry.floorId, 160) && project.floors.some((floor) => floor.id === entry.floorId));
      room.floorId = entry.floorId;
    }
    if (entry.schematic !== undefined) check(typeof entry.schematic === 'boolean');
    if (entry.schematic) room.schematic = true;
    if (entry.doors !== undefined) {
      const doors = doorData(entry.doors, points.length);
      if (doors.length) room.doors = doors;
    }
    if (entry.ambient !== undefined) {
      const { id, registryId, name } = entry.ambient;
      check(
        entityId(id) &&
          /^(sensor|climate)\./.test(id) &&
          text(name, 128) &&
          name.trim() &&
          (registryId === undefined || text(registryId))
      );
      room.ambient = { id, name, ...(registryId && { registryId }) };
    }
    const pins = array(entry.pins ?? [], MAX_PINS).map(pinData);
    const hidden = array(entry.hidden ?? [], 2048);
    check(hidden.every(entityId) && unique(hidden));
    check(!pins.some((pin) => hidden.includes(pin.id)));
    for (const pin of pins) {
      if (pin.windowId)
        check(pins.some((target) => target.id === pin.windowId && !target.windowId));
    }
    if (pins.length) room.pins = pins;
    if (hidden.length) room.hidden = hidden;
    return room;
  });
  const pins = project.rooms.flatMap((room) => room.pins || []);
  check(unique(pins.map((pin) => pin.id)));
  check(unique(pins.map((pin) => pin.registryId).filter(Boolean)));
  return project;
}

export function parseProject(json) {
  check(typeof json === 'string' && json.length <= PROJECT_LIMIT);
  return projectData(JSON.parse(json));
}

export function serializeProject(value) {
  const json = JSON.stringify(projectData(value));
  check(json.length <= PROJECT_LIMIT);
  return json;
}

// Scope each home to the desktop's configured address. A new address may be a
// different building, so copying a previous home always requires confirmation.
export function projectStore(storage, key) {
  let original = null,
    damaged = false;
  const undoKey = '3d-restore:' + key.slice('3d-home:'.length);
  function load() {
    try {
      original = storage.getItem(key);
      damaged = false;
      return original === null ? emptyProject() : parseProject(original);
    } catch {
      damaged = true;
      return emptyProject();
    }
  }
  function write(value, replace = false) {
    const json = serializeProject(value);
    if (storage.getItem(key) !== original || (damaged && !replace)) throw new Error('changed');
    // Only a readable layout can be a recovery copy. Keep the previous one
    // if saving the replacement fails (for example, when storage fills up).
    const saveUndo = replace && !damaged && original !== null;
    const previous = saveUndo ? storage.getItem(undoKey) : null;
    if (saveUndo) storage.setItem(undoKey, original);
    try {
      storage.setItem(key, json);
    } catch (error) {
      if (saveUndo && storage.getItem(undoKey) === original) {
        if (previous === null) storage.removeItem(undoKey);
        else storage.setItem(undoKey, previous);
      }
      throw error;
    }
    original = json;
    damaged = false;
    return JSON.parse(json);
  }
  function copies() {
    const result = [];
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (name === key || !(name === undoKey || name?.startsWith('3d-home:'))) continue;
      try {
        const id = name.slice('3d-home:'.length);
        const host = name === undoKey || id === 'local' ? '' : new URL(id).host;
        const project = parseProject(storage.getItem(name));
        if (project.rooms.length || name === undoKey)
          result.push({ host, previous: name === undoKey, project });
      } catch {
        // One damaged or obsolete copy must not block the remaining homes.
      }
    }
    return result;
  }
  function clear() {
    if (storage.getItem(key) !== original) throw new Error('changed');
    storage.removeItem(undoKey);
    storage.removeItem(key);
    damaged = false;
    original = null;
  }
  return {
    load,
    write,
    copies,
    clear,
    damaged: () => damaged,
    unchanged: () => !damaged && storage.getItem(key) === original,
  };
}

export function replaceRoom(project, index, room, floor) {
  const rooms = project.rooms.slice();
  rooms[index] = room;
  const floors = project.floors.slice();
  if (floor?.id) {
    const at = floors.findIndex((item) => item.id === floor.id);
    floors[at < 0 ? floors.length : at] = floor;
  }
  return {
    ...project,
    rooms,
    floors,
    pending: project.pending === room.areaId ? '' : project.pending,
    skipped: project.skipped.filter((id) => id !== room.areaId),
  };
}
