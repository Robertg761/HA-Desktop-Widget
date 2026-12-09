/**
 * Three homes for the Starter (the dialog that makes a newcomer's first page): a flat of 10
 * entities with rooms, a house of 114 with no rooms set up, and a large house of 595 that can be
 * built with or without its 30 rooms. They are the sizes the December 2026 onboarding review
 * walked through, and are built the same way on every run. A fourth, the bungalow, sits on the
 * line between a small home and a bigger one.
 *
 * Each home is what the Starter reads from Home Assistant: `states` (get_states), and the area,
 * entity and device registries.
 */

// Home Assistant started, and nothing has been touched since: every entity "last changed" then.
const STARTED = '2026-12-01T06:00:00.000Z';
// Used since: switched by somebody the evening before the widget was installed.
const USED = '2026-12-05T19:30:00.000Z';

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

function createHome() {
  const home = { states: [], areas: [], entities: [], devices: [] };
  const add = (domain, name, { state = 'off', area = null, device = null, used = false } = {}) => {
    const entity_id = `${domain}.${slug(name)}`;
    home.states.push({
      entity_id,
      state,
      attributes: { friendly_name: name },
      last_changed: used ? USED : STARTED,
      last_updated: used ? USED : STARTED,
    });
    const device_id = device || `device_${slug(name)}`;
    if (!home.devices.some((entry) => entry.id === device_id)) {
      home.devices.push({ id: device_id, area_id: area, parent_device_id: null });
    }
    // Rooms are set on the device, the way Home Assistant does it for most integrations.
    home.entities.push({ entity_id, device_id, area_id: null });
    return entity_id;
  };
  const room = (name) => {
    const area_id = slug(name);
    home.areas.push({ area_id, name });
    return area_id;
  };
  return { home, add, room };
}

/**
 * A flat: three rooms, seven things to control, three sensors. The busiest room is the bedroom,
 * and the one light that is on is in the living room.
 */
function tenEntityHome() {
  const { home, add, room } = createHome();
  const bedroom = room('Bedroom');
  const living = room('Living room');
  const kitchen = room('Kitchen');
  add('light', 'Bedroom ceiling', { area: bedroom });
  add('light', 'Bedside lamp', { area: bedroom });
  add('fan', 'Bedroom fan', { area: bedroom });
  add('light', 'Living room light', { area: living, state: 'on', used: true });
  add('media_player', 'Living room TV', { area: living });
  add('light', 'Kitchen light', { area: kitchen });
  add('switch', 'Coffee machine', { area: kitchen });
  add('sensor', 'Living room temperature', { area: living, state: '21.5' });
  add('sensor', 'Kitchen humidity', { area: kitchen, state: '48' });
  add('binary_sensor', 'Front door', { state: 'off' });
  return home;
}

/**
 * A bungalow: the flat with a hallway and a bathroom, and the appliances a home has one of. It
 * has exactly 12 things to control, the most a small home has, or 13 with `porchLight`.
 * @param {object} [options]
 * @param {boolean} [options.porchLight=false]
 */
function bungalow({ porchLight = false } = {}) {
  const home = tenEntityHome();
  const add = (domain, name, areaName, state = 'off') => {
    const area_id = slug(areaName);
    if (!home.areas.some((area) => area.area_id === area_id)) {
      home.areas.push({ area_id, name: areaName });
    }
    const entity_id = `${domain}.${slug(name)}`;
    home.states.push({
      entity_id,
      state,
      attributes: { friendly_name: name },
      last_changed: STARTED,
      last_updated: STARTED,
    });
    home.devices.push({ id: `device_${slug(name)}`, area_id, parent_device_id: null });
    home.entities.push({ entity_id, device_id: `device_${slug(name)}`, area_id: null });
  };
  add('light', 'Hallway light', 'Hallway');
  add('vacuum', 'Robot vacuum', 'Hallway', 'docked');
  add('switch', 'Towel rail', 'Bathroom');
  add('humidifier', 'Bathroom dehumidifier', 'Bathroom');
  add('water_heater', 'Boiler', 'Bathroom', 'eco');
  if (porchLight) add('light', 'Porch light', 'Hallway');
  return home;
}

const HOUSE_ROOMS = [
  'Dining room',
  'Entrance',
  'Garage',
  'Hallway',
  'Kitchen',
  'Living room',
  'Office',
  'Porch',
  'Study',
  'Utility room',
];

/**
 * A house whose owner never set up rooms. In name order its first controls are the air
 * conditioner, three media players, a fan and the blinds; its lights start at "Dining room".
 * Three lights and an outlet were used last evening, and one of those lights is still on.
 */
function houseWithoutRooms() {
  const { home, add } = createHome();
  for (const name of HOUSE_ROOMS) {
    for (const kind of ['ceiling', 'lamp', 'strip']) add('light', `${name} ${kind}`);
    // One double socket: two switches on the same device.
    const socket = `device_socket_${slug(name)}`;
    add('switch', `${name} outlet`, { device: socket });
    add('switch', `${name} heater`, { device: socket });
    for (const kind of ['temperature', 'humidity', 'power', 'battery']) {
      add('sensor', `${name} ${kind}`, { state: '20' });
    }
    add('binary_sensor', `${name} motion`);
  }
  for (const name of ['Apple TV', 'Bathroom speaker', 'Bedroom speaker', 'Chromecast']) {
    add('media_player', name, { state: name === 'Apple TV' ? 'playing' : 'off' });
  }
  add('climate', 'Air conditioner');
  add('climate', 'Central heating', { state: 'heat' });
  for (const name of ['Blind left', 'Blind right', 'Garage door']) {
    add('cover', name, { state: 'closed' });
  }
  add('fan', 'Attic fan');
  add('fan', 'Ceiling fan');
  add('person', 'Sam', { state: 'home' });
  add('sun', 'Sun', { state: 'above_horizon' });
  add('zone', 'Home', { state: '1' });

  const use = (entity_id, state) => {
    const entity = home.states.find((entry) => entry.entity_id === entity_id);
    entity.state = state;
    entity.last_changed = USED;
    entity.last_updated = USED;
  };
  use('light.kitchen_ceiling', 'on');
  use('light.living_room_lamp', 'off');
  use('light.office_strip', 'off');
  use('switch.office_outlet', 'off');
  return home;
}

const LARGE_HOUSE_ROOMS = [
  'Attic',
  'Basement',
  'Bathroom',
  'Bedroom',
  'Boiler room',
  'Cellar',
  'Cloakroom',
  'Conservatory',
  'Den',
  'Dining room',
  'Dressing room',
  'Ensuite',
  'Entrance',
  'Game room',
  'Garage',
  'Guest room',
  'Gym',
  'Hallway',
  'Kitchen',
  'Landing',
  'Laundry',
  'Library',
  'Living room',
  'Nursery',
  'Office',
  'Pantry',
  'Patio',
  'Playroom',
  'Studio',
  'Workshop',
];

/**
 * A large house: 30 rooms' worth of devices, 595 entities. Without `rooms` none of it is assigned
 * to a room and the names are all there is to go by; with `rooms` every device is in its room.
 * Either way nothing has been used since Home Assistant started, except the kitchen and living
 * room ceiling lights, which are on.
 * @param {object} [options]
 * @param {boolean} [options.rooms=false]
 */
function largeHouse({ rooms = false } = {}) {
  const { home, add, room } = createHome();
  LARGE_HOUSE_ROOMS.forEach((name, index) => {
    const area = rooms ? room(name) : null;
    for (const kind of ['ceiling', 'lamp', 'spots', 'strip', 'wall light']) {
      const on = kind === 'ceiling' && (name === 'Kitchen' || name === 'Living room');
      add('light', `${name} ${kind}`, { area, state: on ? 'on' : 'off', used: on });
    }
    // A three-gang wall switch: three switches on one device.
    const gang = `device_gang_${slug(name)}`;
    for (const kind of ['socket 1', 'socket 2', 'socket 3']) {
      add('switch', `${name} ${kind}`, { area, device: gang });
    }
    add('cover', `${name} blind`, { area, state: 'closed' });
    if (index % 3 === 0) add('media_player', `${name} speaker`, { area });
    if (index % 2 === 0) add('climate', `${name} radiator`, { area });
    for (const kind of [
      'temperature',
      'humidity',
      'illuminance',
      'power',
      'energy',
      'battery',
      'signal',
      'voltage',
      'uptime',
    ]) {
      add('sensor', `${name} ${kind}`, { area, state: '1' });
    }
    add('binary_sensor', `${name} motion`, { area });
  });
  return home;
}

/** What `get_states` answers for a home, keyed by entity id as the Starter keeps it. */
const statesById = (home) =>
  Object.fromEntries(home.states.map((entity) => [entity.entity_id, entity]));

module.exports = { tenEntityHome, bungalow, houseWithoutRooms, largeHouse, statesById };
