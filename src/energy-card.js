// The Energy primary card: live solar, grid, battery and home readings from sensors the user
// picks. Pure helpers only; ui.js draws the card and settings.js edits the sensors.
import { getSensorReading } from './format.js';

const ENERGY_CARD_ROLES = ['solarEntity', 'gridEntity', 'batteryEntity', 'homeEntity'];

// What each role's sensor looks like. A role's sensor must be a numeric sensor with one of the
// device classes (or a power unit), and its id or name matches the pattern. The first match in
// name order wins, so a suggestion is stable between opens of Settings.
const ROLE_HINTS = {
  solarEntity: { classes: ['power'], pattern: /solar|photovoltaic|\bpv\b|inverter/i },
  gridEntity: { classes: ['power'], pattern: /grid|mains|import|export|net_power|meter/i },
  batteryEntity: { classes: ['battery', 'power'], pattern: /batter|powerwall|storage/i },
  homeEntity: { classes: ['power'], pattern: /home|house|load|consumption|usage/i },
};
const POWER_UNITS = new Set(['W', 'kW', 'MW']);

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isEnergySensorCandidate(entity) {
  if (!entity?.entity_id?.startsWith('sensor.')) return false;
  const attributes = entity.attributes || {};
  return (
    ['power', 'battery'].includes(attributes.device_class) ||
    POWER_UNITS.has(attributes.unit_of_measurement)
  );
}

/** The sensors that can fill a role, as entities: power sensors, plus battery levels. */
function getEnergyCardCandidates(states) {
  return Object.values(isObject(states) ? states : {}).filter(isEnergySensorCandidate);
}

/**
 * A sensor for each role that looks like it fits, or null. A sensor suggested for one role is not
 * suggested for another.
 *
 * @param {Object<string, Object>} states
 * @returns {{solarEntity: ?string, gridEntity: ?string, batteryEntity: ?string, homeEntity: ?string}}
 */
function suggestEnergyCardEntities(states) {
  const candidates = getEnergyCardCandidates(states).sort((a, b) =>
    a.entity_id.localeCompare(b.entity_id)
  );
  const taken = new Set();
  const suggestion = {};
  ENERGY_CARD_ROLES.forEach((role) => {
    const { classes, pattern } = ROLE_HINTS[role];
    const match = candidates.find((entity) => {
      if (taken.has(entity.entity_id)) return false;
      const attributes = entity.attributes || {};
      const classMatches =
        classes.includes(attributes.device_class) ||
        (classes.includes('power') && POWER_UNITS.has(attributes.unit_of_measurement));
      return classMatches && pattern.test(`${entity.entity_id} ${attributes.friendly_name || ''}`);
    });
    suggestion[role] = match ? match.entity_id : null;
    if (match) taken.add(match.entity_id);
  });
  return suggestion;
}

/** The config's energy sensors, one string or null per role. */
function normalizeEnergyCard(value) {
  const source = isObject(value) ? value : {};
  return Object.fromEntries(
    ENERGY_CARD_ROLES.map((role) => {
      const id = typeof source[role] === 'string' ? source[role].trim() : '';
      return [role, id || null];
    })
  );
}

function hasEnergyCardEntities(value) {
  return Object.values(normalizeEnergyCard(value)).some(Boolean);
}

/**
 * What the card shows, one row per sensor that is set.
 *
 * `direction` is only given for the grid, whose sensor is net power: positive is power drawn from
 * the grid, negative is power sent back to it. `text` is null while the sensor has no numeric reading.
 *
 * @param {Object} energyCard - The config's `energyCard`.
 * @param {Object<string, Object>} states
 * @returns {Array<{role: string, entityId: string, text: ?string, direction: ?('import'|'export')}>}
 */
function getEnergyCardRows(energyCard, states) {
  const config = normalizeEnergyCard(energyCard);
  return ENERGY_CARD_ROLES.filter((role) => config[role]).map((role) => {
    const entityId = config[role];
    const entity = states?.[entityId];
    let reading = entity ? getSensorReading(entity) : null;
    let direction = null;
    if (role === 'gridEntity' && reading) {
      // The direction says which way it flows, so the figure beside it is the size of the flow.
      const number = Number(entity.state);
      if (number > 0) direction = 'import';
      else if (number < 0) direction = 'export';
      if (number < 0) reading = getSensorReading({ ...entity, state: String(-number) });
    }
    return { role, entityId, text: reading ? reading.text : null, direction };
  });
}

export {
  ENERGY_CARD_ROLES,
  getEnergyCardCandidates,
  getEnergyCardRows,
  hasEnergyCardEntities,
  normalizeEnergyCard,
  suggestEnergyCardEntities,
};
