import { compareNames } from './format.js';

const VALID_SOURCE_KINDS = new Set(['area', 'floor', 'label']);
const EXCLUDED_ENTITY_CATEGORIES = new Set(['config', 'diagnostic']);

function toList(collection) {
  if (Array.isArray(collection)) return collection;
  if (collection && typeof collection === 'object') return Object.values(collection);
  return [];
}

function normalizeFallbackIds(entityIds) {
  if (!Array.isArray(entityIds)) return [];
  const seen = new Set();
  const list = [];
  entityIds.forEach((id) => {
    if (typeof id !== 'string') return;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    list.push(trimmed);
  });
  return list;
}

function isDynamicPage(page) {
  const kind = page?.source?.kind;
  const id = page?.source?.id;
  return (
    typeof kind === 'string' &&
    VALID_SOURCE_KINDS.has(kind) &&
    typeof id === 'string' &&
    id.trim().length > 0
  );
}

// HA 2026.9 returns child devices alongside regular ones. A child device with no area of its own
// belongs to its parent's area, and children cannot nest, so one hop is enough.
function buildEffectiveDeviceAreas(devices) {
  const ownAreas = new Map();
  devices.forEach((device) => {
    if (device?.id) ownAreas.set(device.id, device.area_id || null);
  });
  const effective = new Map();
  devices.forEach((device) => {
    if (!device?.id) return;
    const areaId =
      device.area_id || (device.parent_device_id ? ownAreas.get(device.parent_device_id) : null);
    if (areaId) effective.set(device.id, areaId);
  });
  return effective;
}

function buildDeviceLabelMap(devices) {
  const map = new Map();
  devices.forEach((device) => {
    if (device?.id && Array.isArray(device.labels) && device.labels.length > 0) {
      map.set(device.id, device.labels);
    }
  });
  return map;
}

function getEffectiveEntityAreaId(entity, deviceAreas) {
  if (!entity) return null;
  if (entity.area_id) return entity.area_id;
  if (entity.device_id) return deviceAreas.get(entity.device_id) || null;
  return null;
}

function getEntitySortName(entityId, states, customEntityNames) {
  const customName =
    customEntityNames && typeof customEntityNames[entityId] === 'string'
      ? customEntityNames[entityId].trim()
      : '';
  if (customName) return customName;
  const friendlyName = states?.[entityId]?.attributes?.friendly_name;
  if (typeof friendlyName === 'string' && friendlyName.trim()) return friendlyName.trim();
  return entityId;
}

/**
 * Returns non-hidden, non-disabled entity IDs present in `states` that belong to any area on the
 * given floor (including entities inheriting their area from their device or parent device).
 *
 * @param {string} floorId
 * @param {object} context
 * @returns {string[]}
 */
function entitiesForFloor(
  floorId,
  { areas = [], entityRegistry = [], deviceRegistry = [], states = {} } = {}
) {
  if (typeof floorId !== 'string' || !floorId.trim()) return [];
  const floorAreas = new Set(
    toList(areas)
      .filter((area) => area?.floor_id === floorId && area?.area_id)
      .map((area) => area.area_id)
  );
  if (!floorAreas.size) return [];
  const devices = toList(deviceRegistry);
  const deviceAreas = buildEffectiveDeviceAreas(devices);
  const seen = new Set();
  const result = [];
  toList(entityRegistry).forEach((entity) => {
    const id = entity?.entity_id;
    if (!id || seen.has(id) || entity.hidden_by || entity.disabled_by || !states?.[id]) return;
    const areaId = getEffectiveEntityAreaId(entity, deviceAreas);
    if (areaId && floorAreas.has(areaId)) {
      seen.add(id);
      result.push(id);
    }
  });
  return result;
}

/**
 * Returns non-hidden, non-disabled entity IDs present in `states` whose entity registry entry or
 * associated device carries the given Home Assistant label ID.
 *
 * @param {string} labelId
 * @param {object} context
 * @returns {string[]}
 */
function entitiesForLabel(labelId, { entityRegistry = [], deviceRegistry = [], states = {} } = {}) {
  if (typeof labelId !== 'string' || !labelId.trim()) return [];
  const deviceLabels = buildDeviceLabelMap(toList(deviceRegistry));
  const seen = new Set();
  const result = [];
  toList(entityRegistry).forEach((entity) => {
    const id = entity?.entity_id;
    if (!id || seen.has(id) || entity.hidden_by || entity.disabled_by || !states?.[id]) return;
    const directlyLabeled = Array.isArray(entity.labels) && entity.labels.includes(labelId);
    const deviceLabeled =
      Boolean(entity.device_id) && Boolean(deviceLabels.get(entity.device_id)?.includes(labelId));
    if (directlyLabeled || deviceLabeled) {
      seen.add(id);
      result.push(id);
    }
  });
  return result;
}

/**
 * Resolves the live list of entity IDs for a page synced to a Home Assistant Area, Floor, or
 * Label. Preserves user-ordered positions from `page.entityIds` for known entities and appends
 * newly discovered entities sorted by `compareNames()`. Falls back to `page.entityIds` when the
 * required registries or states have not loaded yet (offline or non-admin account).
 *
 * @param {object} page
 * @param {object} [context]
 * @returns {string[]}
 */
function resolveDynamicPageEntities(
  page,
  {
    states = {},
    areas = [],
    floors: _floors = [],
    labels: _labels = [],
    entityRegistry = [],
    deviceRegistry = [],
    customEntityNames = {},
  } = {}
) {
  const fallback = normalizeFallbackIds(page?.entityIds);
  if (!isDynamicPage(page)) return fallback;

  const { kind, id: sourceId } = page.source;
  const entities = toList(entityRegistry);
  const devices = toList(deviceRegistry);
  const areaList = toList(areas);
  const stateMap = states && typeof states === 'object' ? states : {};

  // Offline or non-admin graceful fallback: keep the saved snapshot until registries & states load.
  if (entities.length === 0 || Object.keys(stateMap).length === 0) return fallback;
  if (kind === 'floor' && areaList.length === 0) return fallback;

  const matched = new Set();

  if (kind === 'area') {
    const deviceAreas = buildEffectiveDeviceAreas(devices);
    entities.forEach((entity) => {
      const entityId = entity?.entity_id;
      if (
        !entityId ||
        entity.hidden_by ||
        entity.disabled_by ||
        EXCLUDED_ENTITY_CATEGORIES.has(entity.entity_category) ||
        !Object.prototype.hasOwnProperty.call(stateMap, entityId)
      ) {
        return;
      }
      if (getEffectiveEntityAreaId(entity, deviceAreas) === sourceId) {
        matched.add(entityId);
      }
    });
  } else if (kind === 'floor') {
    const floorAreaIds = new Set(
      areaList
        .filter((area) => area?.floor_id === sourceId && area?.area_id)
        .map((area) => area.area_id)
    );
    if (floorAreaIds.size > 0) {
      const deviceAreas = buildEffectiveDeviceAreas(devices);
      entities.forEach((entity) => {
        const entityId = entity?.entity_id;
        if (
          !entityId ||
          entity.hidden_by ||
          entity.disabled_by ||
          EXCLUDED_ENTITY_CATEGORIES.has(entity.entity_category) ||
          !Object.prototype.hasOwnProperty.call(stateMap, entityId)
        ) {
          return;
        }
        const areaId = getEffectiveEntityAreaId(entity, deviceAreas);
        if (areaId && floorAreaIds.has(areaId)) {
          matched.add(entityId);
        }
      });
    }
  } else if (kind === 'label') {
    const deviceLabels = buildDeviceLabelMap(devices);
    entities.forEach((entity) => {
      const entityId = entity?.entity_id;
      if (
        !entityId ||
        entity.hidden_by ||
        entity.disabled_by ||
        !Object.prototype.hasOwnProperty.call(stateMap, entityId)
      ) {
        return;
      }
      const directlyLabeled = Array.isArray(entity.labels) && entity.labels.includes(sourceId);
      const deviceLabeled =
        Boolean(entity.device_id) &&
        Boolean(deviceLabels.get(entity.device_id)?.includes(sourceId));
      if (!directlyLabeled && !deviceLabeled) return;
      // Config/diagnostic entities are excluded unless explicitly labeled directly on the entity.
      if (EXCLUDED_ENTITY_CATEGORIES.has(entity.entity_category) && !directlyLabeled) return;
      matched.add(entityId);
    });
  }

  const orderedKnown = fallback.filter((entityId) => matched.has(entityId));
  const knownSet = new Set(orderedKnown);
  const newlyDiscovered = [...matched]
    .filter((entityId) => !knownSet.has(entityId))
    .sort(
      (a, b) =>
        compareNames(
          getEntitySortName(a, stateMap, customEntityNames),
          getEntitySortName(b, stateMap, customEntityNames)
        ) || compareNames(a, b)
    );

  return [...orderedKnown, ...newlyDiscovered];
}

/**
 * Resolves the human-readable name of a dynamic page's Home Assistant Area, Floor, or Label
 * source from the loaded registries, falling back to its ID when unavailable.
 *
 * @param {{ kind: string, id: string } | null | undefined} source
 * @param {object} [context]
 * @returns {{ kind: string, id: string, name: string, found: boolean } | null}
 */
function describeDynamicPageSource(source, { areas = {}, floors = {}, labels = {} } = {}) {
  if (
    !source ||
    !VALID_SOURCE_KINDS.has(source.kind) ||
    typeof source.id !== 'string' ||
    !source.id
  ) {
    return null;
  }
  const { kind, id } = source;
  let entry = null;
  if (kind === 'area') {
    entry = Array.isArray(areas) ? areas.find((a) => a?.area_id === id) : areas?.[id];
  } else if (kind === 'floor') {
    entry = Array.isArray(floors) ? floors.find((f) => f?.floor_id === id) : floors?.[id];
  } else if (kind === 'label') {
    entry = Array.isArray(labels) ? labels.find((l) => l?.label_id === id) : labels?.[id];
  }
  const name = typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : id;
  return { kind, id, name, found: Boolean(entry) };
}

export {
  describeDynamicPageSource,
  entitiesForFloor,
  entitiesForLabel,
  isDynamicPage,
  resolveDynamicPageEntities,
};
