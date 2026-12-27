import { MAX_ROOMS, validOutline, validTrace } from './geometry.js';
import { PROJECT_LIMIT, doorData, projectData } from './project.js';

function cleanRoom(value) {
  const { points, tracing, name, areaId, level, floorName, lens, height, turns } = value;
  const text = (s, max) => typeof s === 'string' && s.length <= max && !/[\r\n]/.test(s);
  if (
    !(tracing ? validTrace(points) : validOutline(points)) ||
    !text(name, 64) ||
    !text(areaId, 128) ||
    !text(level, 160) ||
    !text(floorName, 80) ||
    !Number.isFinite(lens) ||
    lens < 0.5 ||
    lens > 2.5 ||
    !Number.isFinite(height) ||
    height < 1 ||
    height > 10 ||
    !Number.isFinite(turns)
  )
    throw new Error('invalid-draft');
  // Never put a File, image URL, reference video, camera path, angles or
  // scene cloud into storage. Recovered scans are reviewed as geometry.
  return {
    points: points.map(([x, z]) => [x, z]),
    name,
    areaId,
    level,
    floorName,
    lens,
    height,
    turns,
    tracing: !!tracing,
    schematic: !!value.schematic,
    mirrored: !!value.mirrored,
    review: !!value.review,
    ...(value.schematic &&
      Array.isArray(value.dimensions) && {
        dimensions: value.dimensions.slice(0, 3).map((n) => (Number.isFinite(n) ? n : null)),
      }),
    requiresCheck: !!value.requiresCheck,
    doors: doorData(value.doors || [], points.length),
  };
}

// Drafts are scoped to the same HA address as the project and never appear
// in the backup or in other homes' restore lists. A device edit can move
// pins between rooms, so it must match the entire saved layout on resume.
export function draftStore(storage, key) {
  const prefix = '3d-draft:' + encodeURIComponent(key) + ':';
  const name = (kind, index) => prefix + kind + '-' + index;
  const base = (project, kind, index) =>
    JSON.stringify(kind === 'layout' ? project.rooms : project.rooms[index] || null);
  function data(kind, value) {
    return kind === 'layout' ? { rooms: projectData(value).rooms } : cleanRoom(value);
  }
  function entries(project) {
    const result = [];
    if (!storage) return result;
    for (let i = 0; i < storage.length; i++) {
      const id = storage.key(i);
      if (!id?.startsWith(prefix)) continue;
      try {
        const json = storage.getItem(id);
        if (!json || json.length > 3 * PROJECT_LIMIT) continue;
        const { version, index, kind, original, draft } = JSON.parse(json);
        if (
          version !== 1 ||
          !['layout', 'room'].includes(kind) ||
          id !== name(kind, index) ||
          !Number.isInteger(index) ||
          index < 0 ||
          index >= MAX_ROOMS ||
          index > project.rooms.length ||
          (kind === 'layout' && !project.rooms[index]) ||
          original !== base(project, kind, index)
        )
          continue;
        const value =
          kind === 'layout' ? projectData({ ...project, rooms: draft.rooms }) : cleanRoom(draft);
        if (kind === 'layout' && value.rooms.length !== project.rooms.length) continue;
        result.push({ kind, index, value });
      } catch {
        /* A corrupt draft must not block its committed room. */
      }
    }
    return result;
  }
  function save(project, kind, index, value) {
    if (!storage) throw new Error('storage');
    const json = JSON.stringify({
      version: 1,
      kind,
      index,
      original: base(project, kind, index),
      draft: data(kind, value),
    });
    if (json.length > 3 * PROJECT_LIMIT) throw new Error('large-draft');
    storage.setItem(name(kind, index), json);
  }
  function discard(kind, index) {
    storage?.removeItem(name(kind, index));
  }
  function clear() {
    if (!storage) return;
    for (let i = storage.length - 1; i >= 0; i--) {
      const id = storage.key(i);
      if (id?.startsWith(prefix)) storage.removeItem(id);
    }
  }
  return { entries, save, discard, clear };
}
