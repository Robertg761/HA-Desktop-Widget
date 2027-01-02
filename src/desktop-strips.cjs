// A strip owns one pin window. Its key cannot collide with a Home Assistant entity id.
const MAX_TILES = 8;
const isStripId = (id) => /^strip:[a-z0-9-]+$/.test(id);

/**
 * @param {unknown} ids
 * @returns {string[]}
 */
function stripMembers(ids) {
  if (!Array.isArray(ids)) return [];
  return [
    ...new Set(
      ids.filter(
        (id) => typeof id === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id) && id.length <= 255
      )
    ),
  ].slice(0, MAX_TILES);
}

/**
 * @typedef {{entityIds: string[], orientation: 'horizontal' | 'vertical'}} Strip
 * @param {Strip} strip
 */
function stripSize({ entityIds, orientation }) {
  const vertical = orientation === 'vertical';
  return {
    width: 148 * (vertical ? 1 : entityIds.length),
    height: 90 * (vertical ? entityIds.length : 1),
  };
}

function normalizeStrips(strips, clamp) {
  const result = {};
  for (const [id, value] of Object.entries(strips || {})) {
    const entityIds = stripMembers(value?.entityIds);
    if (!isStripId(id) || entityIds.length < 2) continue;
    /** @type {Strip & {bounds?: object}} */
    const strip = {
      entityIds,
      orientation: value.orientation === 'vertical' ? 'vertical' : 'horizontal',
    };
    strip.bounds = clamp({ x: value.bounds?.x, y: value.bounds?.y, ...stripSize(strip) }, id);
    result[id] = strip;
  }
  return result;
}

// Menu callbacks can outlive the layout that opened them. Recheck membership and limits on write.
function editStrip(strip, action, entityId) {
  const ids = strip.entityIds;
  const index = ids.indexOf(entityId);
  if (action === 'add') {
    if (index < 0 && ids.length < MAX_TILES && stripMembers([entityId]).length) ids.push(entityId);
  } else if (index >= 0) {
    if (action === 'remove' && ids.length > 2) ids.splice(index, 1);
    if (action === 'earlier' && index > 0) ids.splice(index - 1, 0, ...ids.splice(index, 1));
    if (action === 'later' && index < ids.length - 1)
      ids.splice(index + 1, 0, ...ids.splice(index, 1));
    if (['horizontal', 'vertical'].includes(action)) strip.orientation = action;
  }
}

function pinnedEntityIds(config) {
  return [
    ...new Set([
      ...Object.keys(config?.desktopPins || {}),
      ...Object.values(config?.desktopStrips || {}).flatMap((strip) => strip.entityIds),
    ]),
  ];
}

/**
 * @param {Strip | null} strip
 * @param {ReadonlyMap<string, import('../types/ha').HaEntity>} states
 */
function stripSnapshot(strip, states) {
  if (!strip) return {};
  const { entityIds, orientation } = strip;
  return {
    strip: {
      entityIds,
      orientation,
      states: Object.fromEntries(
        entityIds.filter((id) => states.has(id)).map((id) => [id, states.get(id)])
      ),
    },
  };
}

module.exports = {
  MAX_TILES,
  isStripId,
  stripMembers,
  stripSize,
  normalizeStrips,
  editStrip,
  pinnedEntityIds,
  stripSnapshot,
};
