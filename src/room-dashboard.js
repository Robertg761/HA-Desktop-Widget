import { t } from './i18n.js';
import entityActions from './entity-actions.cjs';

// HA 2026.9 returns child devices alongside regular ones. A child device with no area
// of its own belongs to its parent's area, and children cannot nest, so one hop is enough.
function effectiveDeviceAreas(devices) {
  const ownAreas = new Map(devices.map((device) => [device.id, device.area_id]));
  return new Map(
    devices.map((device) => [
      device.id,
      device.area_id || (device.parent_device_id ? ownAreas.get(device.parent_device_id) : null),
    ])
  );
}

// The room each registry entity is in, by entity id: its own, or else its device's. An entity in
// no room, and one the registry does not list, has no entry.
function entityAreaIds(entities, devices) {
  const deviceAreas = effectiveDeviceAreas(devices);
  const areas = new Map();
  entities.forEach((entity) => {
    const areaId = entity.area_id || deviceAreas.get(entity.device_id);
    if (areaId) areas.set(entity.entity_id, areaId);
  });
  return areas;
}

function entitiesForArea(areaId, entities, devices, states) {
  const areas = entityAreaIds(entities, devices);
  return entities
    .filter(
      (entity) =>
        !entity.disabled_by &&
        !entity.hidden_by &&
        states[entity.entity_id] &&
        areas.get(entity.entity_id) === areaId
    )
    .map((entity) => entity.entity_id);
}

// A first page is made of what a person switches or sets. A lock, a scene or a script does
// something with one click, so those stay in the list unticked, like sensors and buttons.
const PAGE_DEVICE_DOMAINS = ['light', 'switch', 'climate', 'fan', 'cover', 'media_player'];
// Appliances come after a room's lights and switches when the page has no room for all of them.
const PAGE_APPLIANCE_DOMAINS = ['vacuum', 'humidifier', 'water_heater'];
// Every kind of Control: what the Starter counts, lists first and ticks.
const PAGE_CONTROL_DOMAINS = [...PAGE_DEVICE_DOMAINS, ...PAGE_APPLIANCE_DOMAINS];
const UNREADY_STATES = new Set(['unknown', 'unavailable']);

// The entities among these ids that a new page can start with: available, in one of the domains
// above, and not a device's own configuration or diagnostic entity (the "LED indicator" and "Child
// lock" switches a Zigbee or Z-Wave device adds to every room). Those stay in the list for anyone
// who wants them. An id with no registry entry is a state-only entity and counts like any other.
function defaultPageEntityIds(entityIds, registryEntities, states, limit = Infinity) {
  const deviceSettings = new Set(
    registryEntities.filter((entity) => entity.entity_category).map((entity) => entity.entity_id)
  );
  const ready = entityIds.filter(
    (id) => !deviceSettings.has(id) && !UNREADY_STATES.has(states[id]?.state)
  );
  const inDomains = (domains) =>
    ready.filter((id) => domains.includes(entityActions.getEntityDomain(id)));
  return [...inDomains(PAGE_DEVICE_DOMAINS), ...inDomains(PAGE_APPLIANCE_DOMAINS)].slice(0, limit);
}

// The Starter's first page holds this many tiles when it has to choose.
const STARTER_PAGE_SIZE = 8;
// A home with this many controls or fewer gets all of them on its first page: one room of a small
// flat leaves most of it out.
const SMALL_HOME_CONTROLS = 12;

// The order a page the Starter fills is laid out in: what is switched most first, and the wide
// media tiles last.
const PAGE_KIND_ORDER = [
  'light',
  'switch',
  'climate',
  'fan',
  'cover',
  ...PAGE_APPLIANCE_DOMAINS,
  'media_player',
];
const kindRank = (id) => {
  const rank = PAGE_KIND_ORDER.indexOf(entityActions.getEntityDomain(id));
  return rank === -1 ? PAGE_KIND_ORDER.length : rank;
};

/**
 * These ids in the order a page shows them: lights and switches first, media players last, and
 * anything else (a sensor someone ticked) after those. Within a kind the order given is kept.
 */
function orderForPage(entityIds) {
  return entityIds
    .map((id, index) => ({ id, index, rank: kindRank(id) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.id);
}

// Doing something now, as far as its state says: a light that is on, a player that is playing.
const MEDIA_IN_USE = new Set(['playing', 'paused', 'buffering', 'on']);
function isInUse(id, states) {
  const state = states[id]?.state;
  switch (entityActions.getEntityDomain(id)) {
    case 'light':
    case 'switch':
    case 'fan':
    case 'humidifier':
      return state === 'on';
    case 'climate':
    case 'water_heater':
      return !!state && state !== 'off';
    case 'media_player':
      return MEDIA_IN_USE.has(state);
    case 'vacuum':
      return state === 'cleaning' || state === 'returning';
    case 'cover':
      return state === 'opening' || state === 'closing';
    default:
      return false;
  }
}

// Some of a list, taken evenly from along it and never bunched at its start. The lists are in
// name order, and names are all a home with no rooms has to say where a thing is ("Attic lamp",
// "Kitchen ceiling"): the first eight names are one or two rooms, and every eighth name is a tour
// of the house.
function spreadAlong(list, count) {
  if (count >= list.length) return [...list];
  return Array.from(
    { length: count },
    (_, index) => list[Math.floor(((index + 0.5) * list.length) / count)]
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the Starter ticks for a page when nobody has chosen: up to `limit` of the entities a page
 * can start with (see defaultPageEntityIds), in the order the page shows them.
 *
 * With room for all of them it is all of them. Otherwise it is mostly lights and switches (more
 * than half of those lights, where the home has them: plugs that are always on would otherwise
 * leave no room for one), one or two of climate, fans and covers, and one media player; within
 * each, what is in use now comes first, then what was used in the last day, then the rest; no
 * device gives a second entity while another has given none (a three-gang switch would fill the
 * page); and among equals the picks are spread along the list instead of taken from its top.
 * @param {string[]} entityIds - The list to choose from, in the order it is shown (by name).
 * @param {object[]} registryEntities
 * @param {object} states
 * @param {number} [limit]
 * @returns {string[]}
 */
function starterPageEntityIds(entityIds, registryEntities, states, limit = STARTER_PAGE_SIZE) {
  const candidates = defaultPageEntityIds(entityIds, registryEntities, states);
  if (candidates.length <= limit) return orderForPage(candidates);

  const position = new Map(entityIds.map((id, index) => [id, index]));
  const inListOrder = (ids) => [...ids].sort((a, b) => position.get(a) - position.get(b));
  const devices = new Map(
    registryEntities
      .filter((entity) => entity.device_id)
      .map((entity) => [entity.entity_id, entity.device_id])
  );
  // An entity with no device is its own.
  const deviceOf = (id) => devices.get(id) || id;

  // "The last day" ends at the newest change Home Assistant reports, not at this computer's
  // clock: after a restart every entity changed then, and none of them is a preference.
  const changedAt = (id) => Date.parse(states[id]?.last_changed);
  const newest = Math.max(...candidates.map(changedAt).filter(Number.isFinite), -Infinity);
  const usedLately = (id) => newest - changedAt(id) < DAY_MS;

  const picked = [];
  // Each pick with the tier it came from: 0 in use, 1 used lately, 2 the rest.
  const pickedTier = new Map();
  const usedDevices = new Set();
  const take = (ids, tier) =>
    ids.forEach((id) => {
      picked.push(id);
      pickedTier.set(id, tier);
      usedDevices.add(deviceOf(id));
    });
  // Up to `slots` of a group: by tier, a new device each time first, and seconds only after.
  const pickFrom = (group, slots) => {
    const target = Math.min(limit, picked.length + slots);
    const tiers = () => {
      const byTier = [[], [], []];
      group
        .filter((id) => !pickedTier.has(id))
        .forEach((id) => {
          let tier = 2;
          if (isInUse(id, states)) tier = 0;
          else if (usedLately(id)) tier = 1;
          byTier[tier].push(id);
        });
      return byTier;
    };
    tiers().forEach((ids, tier) => {
      if (picked.length >= target) return;
      const seen = new Set(usedDevices);
      const newDevices = ids.filter((id) => {
        const device = deviceOf(id);
        if (seen.has(device)) return false;
        seen.add(device);
        return true;
      });
      take(spreadAlong(newDevices, target - picked.length), tier);
    });
    tiers().forEach((ids, tier) => {
      if (picked.length >= target) return;
      take(spreadAlong(ids, target - picked.length), tier);
    });
  };

  const ofKinds = (...domains) =>
    inListOrder(candidates.filter((id) => domains.includes(entityActions.getEntityDomain(id))));
  const everyday = ofKinds('light', 'switch');
  const comfort = ofKinds('climate', 'fan', 'cover');
  const media = ofKinds('media_player');
  const appliances = ofKinds(...PAGE_APPLIANCE_DOMAINS);
  const everydaySlots = Math.ceil((limit * 5) / 8);
  pickFrom(everyday, everydaySlots);
  // More than half of those are lights, where the home has them. Plugs that are always on
  // outrank every light that is off, and six of them would leave the page without one: the
  // switches furthest down give way.
  const lights = ofKinds('light');
  const isLight = (id) => lights.includes(id);
  const short = Math.min(
    Math.ceil(everydaySlots / 2) - picked.filter(isLight).length,
    lights.filter((id) => !pickedTier.has(id)).length
  );
  if (short > 0) {
    picked
      .filter((id) => !isLight(id))
      .sort((a, b) => pickedTier.get(b) - pickedTier.get(a) || position.get(b) - position.get(a))
      .slice(0, short)
      .forEach((id) => {
        picked.splice(picked.indexOf(id), 1);
        pickedTier.delete(id);
      });
    usedDevices.clear();
    picked.forEach((id) => usedDevices.add(deviceOf(id)));
    pickFrom(lights, short);
  }
  pickFrom(comfort, Math.floor(limit / 4));
  pickFrom(media, limit >= 4 ? 1 : 0);
  // A home short of one kind has room for more of the others.
  for (const group of [everyday, comfort, appliances, media]) {
    pickFrom(group, limit - picked.length);
  }
  // Within a kind: what is in use, then what was used lately, then the rest, each in list order.
  return orderForPage(
    picked.sort(
      (a, b) => pickedTier.get(a) - pickedTier.get(b) || position.get(a) - position.get(b)
    )
  );
}

// The room a first-run page starts from: the one with the most controllable entities. Rooms that
// tie go by how much in them is in use right now (in a house of thirty similar rooms, the kitchen
// with its light on and not the attic), and then by name. A room that holds only sensors or a
// device's settings is not a start, and with no room that has anything to control the starter
// shows every device instead (an empty id).
function pickStarterArea(areas, entities, devices, states) {
  let best = { areaId: '', count: 0, inUse: 0 };
  [...areas]
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((area) => {
      const controls = defaultPageEntityIds(
        entitiesForArea(area.area_id, entities, devices, states),
        entities,
        states
      );
      const count = controls.length;
      const inUse = controls.filter((id) => isInUse(id, states)).length;
      if (count > best.count || (count === best.count && inUse > best.inUse)) {
        best = { areaId: area.area_id, count, inUse };
      }
    });
  return best.areaId;
}

/**
 * What the Starter opens on, from what the home has.
 * - 'everything': a small home (SMALL_HOME_CONTROLS or fewer): every control, on one page.
 * - 'rooms': a bigger home with rooms: the person ticks rooms, each becomes a page, and each room
 *   says how much there is to control in it. It starts on the room with the most.
 * - 'entities': a bigger home with no rooms to go by: the Starter's own choice from all of it.
 *   A home whose rooms hold less than half of what there is to control counts as one: somebody
 *   put one plug in "Porch" and went no further, and a first page of that one plug is no start.
 * @param {(a: string, b: string) => number} [compareNames] - The order rooms are listed in.
 * @returns {{mode: 'everything'|'rooms'|'entities', controls: number, startAreaId: string,
 *   busiestAreaId: string, rooms: Array<{areaId: string, name: string, count: number}>}}
 *   `rooms` leaves out the rooms with nothing to control. `busiestAreaId` is the room with the
 *   most to control whatever the mode, for a page that is not the home's first (pickStarterArea).
 */
function planStarter(
  areas,
  entities,
  devices,
  states,
  compareNames = (a, b) => a.localeCompare(b)
) {
  const controls = defaultPageEntityIds(
    selectableEntityIds(states, entities),
    entities,
    states
  ).length;
  const rooms = [...areas]
    .sort((a, b) => compareNames(a.name, b.name))
    .map((area) => ({
      areaId: area.area_id,
      name: area.name,
      count: defaultPageEntityIds(
        entitiesForArea(area.area_id, entities, devices, states),
        entities,
        states
      ).length,
    }))
    .filter((room) => room.count > 0);
  const inRooms = rooms.reduce((sum, room) => sum + room.count, 0);
  let mode = 'entities';
  if (controls <= SMALL_HOME_CONTROLS) mode = 'everything';
  else if (inRooms * 2 >= controls) mode = 'rooms';
  const busiestAreaId = pickStarterArea(areas, entities, devices, states);
  return {
    mode,
    controls,
    rooms,
    busiestAreaId,
    startAreaId: mode === 'rooms' ? busiestAreaId : '',
  };
}

// The Starter's quick picks hold this many rooms: a row or two of chips, not the whole house.
const STARTER_QUICK_PICKS = 6;

/**
 * The rooms the Starter offers as quick picks: the home's own, never a list of likely names. Of
 * `rooms` (a plan's, which leaves out rooms with nothing to control) the ones with the most to
 * control, in the order they were given. Rooms that tie keep that order too.
 */
function starterQuickPicks(rooms, limit = STARTER_QUICK_PICKS) {
  const kept = new Set(
    rooms
      .map((room, index) => ({ room, index }))
      .sort((a, b) => b.room.count - a.room.count || a.index - b.index)
      .slice(0, limit)
      .map(({ room }) => room)
  );
  return rooms.filter((room) => kept.has(room));
}

/**
 * What a picker row says under an entity's name, so that two rows with one name can be told
 * apart: the room and the kind of entity ("Garage · Cover"). When another row of the list has the
 * same name the entity id stands where the kind would ("Garage · cover.garage_door_2"): two of a
 * name are usually of a kind, and often in one room. `roomOf` and `kindOf` answer for an entity
 * id; a list of one room passes a `roomOf` that says nothing, since every row would say the same.
 * The names are counted once, and a row is described when it is drawn: a list can name every
 * entity of a large home and draws a hundred of them.
 * @param {Array<{id: string, name: string}>} rows - The whole list, drawn or not.
 * @returns {(row: {id: string, name: string}) => string}
 */
function pickerRowDescriber(rows, { roomOf = () => '', kindOf = () => '' } = {}) {
  const sameName = (name) => String(name).trim().toLocaleLowerCase();
  const counts = new Map();
  rows.forEach(({ name }) => counts.set(sameName(name), (counts.get(sameName(name)) || 0) + 1));
  return ({ id, name }) =>
    [roomOf(id), counts.get(sameName(name)) > 1 ? id : kindOf(id)].filter(Boolean).join(' · ');
}

async function loadRoomRegistry(websocket) {
  const responses = await Promise.all(
    ['area', 'entity', 'device'].map((kind) =>
      websocket.request({ type: `config/${kind}_registry/list` })
    )
  );
  if (
    responses.some((response) => response?.success === false || !Array.isArray(response?.result))
  ) {
    // Home Assistant answered but refused, so retrying will not help (unlike a dropped connection).
    const error = new Error(
      t('Room information is unavailable. Check your Home Assistant permissions.')
    );
    error.code = 'registry_unavailable';
    throw error;
  }
  return {
    areas: responses[0].result,
    entities: responses[1].result,
    devices: responses[2].result,
  };
}

/**
 * Loads Home Assistant's optional floor and label registries. Non-admin accounts and older
 * Home Assistant instances may refuse or omit these commands, so failures return the provided
 * fallback lists instead of blocking page creation.
 */
async function loadOptionalPageSources(websocket, { floors = [], labels = [] } = {}) {
  const fetchList = async (type, fallbackList) => {
    try {
      const response = await websocket.request({ type });
      if (response?.success !== false && Array.isArray(response?.result)) {
        return response.result;
      }
      return fallbackList;
    } catch {
      return fallbackList;
    }
  };
  const [loadedFloors, loadedLabels] = await Promise.all([
    fetchList('config/floor_registry/list', floors),
    fetchList('config/label_registry/list', labels),
  ]);
  return { floors: loadedFloors, labels: loadedLabels };
}

// Registry entries can omit state-only entities. Exclude known hidden/disabled entries
// without dropping those state-only entities or requiring administrator access.
function selectableEntityIds(states, entities = []) {
  const excluded = new Set(
    entities
      .filter((entity) => entity.hidden_by || entity.disabled_by)
      .map((entity) => entity.entity_id)
  );
  return Object.keys(states).filter((id) => !excluded.has(id));
}

async function waitForRoomConnection(websocket, isActive, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (isActive()) {
    if (websocket.isConnected()) return true;
    if (Date.now() >= deadline) throw new Error(t('Connection is not ready'));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

export {
  PAGE_CONTROL_DOMAINS,
  SMALL_HOME_CONTROLS,
  STARTER_PAGE_SIZE,
  STARTER_QUICK_PICKS,
  defaultPageEntityIds,
  entitiesForArea,
  entityAreaIds,
  loadOptionalPageSources,
  loadRoomRegistry,
  orderForPage,
  pickStarterArea,
  pickerRowDescriber,
  planStarter,
  selectableEntityIds,
  starterPageEntityIds,
  starterQuickPicks,
  waitForRoomConnection,
};
