/**
 * Global application state
 * Uses a singleton pattern with getters for reactive access
 */

/** @typedef {import('../../../types/ha').WidgetConfig} WidgetConfig */
/** @typedef {import('../../../types/ha').HaEntity} HaEntity */

/** @type {WidgetConfig | null} */
let CONFIG = null;
let WS = null;
/** @type {Record<string, HaEntity>} */
let STATES = {};
let SERVICES = {};
let AREAS = {};
let FLOORS = {};
let LABELS = {};
let ENTITY_REGISTRY = [];
let DEVICE_REGISTRY = [];
const entityListeners = new Map();

export function subscribeEntity(entityId, listener) {
  if (!entityListeners.has(entityId)) entityListeners.set(entityId, new Set());
  const listeners = entityListeners.get(entityId);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) entityListeners.delete(entityId);
  };
}

const statesListeners = new Set();
const liveStatesListeners = new Set();

/**
 * Follow replacements of the whole state list. A live search also needs to hear about entities
 * outside its results that start matching, available services and the rooms that name targets.
 * @param {Function} listener - Receives (states, entityId, previous) for a single change or
 *   removal and (states) for a full snapshot, service list or room assignment change.
 * @param {{live?: boolean}} [options] - Include individual changes, services and room updates.
 * @returns {Function} Stops the subscription.
 */
export function subscribeStates(listener, { live = false } = {}) {
  const listeners = live ? liveStatesListeners : statesListeners;
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyStates(listeners, entityId, previous) {
  if (!listeners.size) return;
  listeners.forEach((listener) => {
    try {
      if (entityId) listener(STATES, entityId, previous);
      else listener(STATES);
    } catch (error) {
      console.error('Error updating states subscriber:', error);
    }
  });
}

function notifyEntity(entityId) {
  entityListeners.get(entityId)?.forEach((listener) => {
    try {
      listener(STATES?.[entityId]);
    } catch (error) {
      console.error('Error updating entity subscriber:', error);
    }
  });
}
export const ACTIVE_HLS = new Map();
let UNIT_SYSTEM = {
  temperature: '°C',
  length: 'km',
  wind_speed: 'm/s',
  pressure: 'hPa',
  precipitation: 'mm',
  volume: 'L',
  mass: 'kg',
};

// Setter functions
/** @param {WidgetConfig | null} newConfig */
export function setConfig(newConfig) {
  try {
    if (
      newConfig &&
      typeof newConfig === 'object' &&
      (Object.prototype.hasOwnProperty.call(newConfig, 'configRecovery') ||
        Object.prototype.hasOwnProperty.call(newConfig, 'configRevision') ||
        Object.prototype.hasOwnProperty.call(newConfig, 'persistenceWarnings') ||
        Object.prototype.hasOwnProperty.call(newConfig, 'runtimeWarnings'))
    ) {
      const persistentConfig = { ...newConfig };
      delete persistentConfig.configRecovery;
      delete persistentConfig.configRevision;
      delete persistentConfig.persistenceWarnings;
      delete persistentConfig.runtimeWarnings;
      CONFIG = persistentConfig;
    } else {
      CONFIG = newConfig;
    }
  } catch (error) {
    console.error('Error setting config:', error);
  }
}
export function setWs(newWs) {
  try {
    WS = newWs;
  } catch (error) {
    console.error('Error setting WebSocket:', error);
  }
}
/** @param {Record<string, HaEntity>} newStates */
export function setStates(newStates) {
  try {
    STATES = newStates;
    entityListeners.forEach((_, entityId) => notifyEntity(entityId));
    notifyStates(statesListeners);
    notifyStates(liveStatesListeners);
  } catch (error) {
    console.error('Error setting states:', error);
  }
}
/** @param {HaEntity} entity */
export function setEntityState(entity) {
  try {
    if (!entity || typeof entity !== 'object' || !entity.entity_id) return;
    const previous = STATES[entity.entity_id];
    STATES[entity.entity_id] = entity;
    notifyEntity(entity.entity_id);
    notifyStates(liveStatesListeners, entity.entity_id, previous);
  } catch (error) {
    console.error('Error setting entity state:', error);
  }
}
export function deleteEntityState(entityId) {
  try {
    if (typeof entityId !== 'string' || !entityId.trim()) return false;
    if (!STATES || typeof STATES !== 'object') return false;
    const normalizedEntityId = entityId.trim();
    if (!Object.prototype.hasOwnProperty.call(STATES, normalizedEntityId)) return false;
    const previous = STATES[normalizedEntityId];
    delete STATES[normalizedEntityId];
    notifyEntity(normalizedEntityId);
    notifyStates(liveStatesListeners, normalizedEntityId, previous);
    return true;
  } catch (error) {
    console.error('Error deleting entity state:', error);
    return false;
  }
}
export function setServices(newServices) {
  try {
    SERVICES = newServices;
    notifyStates(liveStatesListeners);
  } catch (error) {
    console.error('Error setting services:', error);
  }
}
export function setAreas(newAreas) {
  try {
    AREAS = newAreas;
    notifyStates(liveStatesListeners);
  } catch (error) {
    console.error('Error setting areas:', error);
  }
}
export function setFloors(newFloors) {
  try {
    FLOORS =
      newFloors && typeof newFloors === 'object' && !Array.isArray(newFloors) ? newFloors : {};
  } catch (error) {
    console.error('Error setting floors:', error);
  }
}
export function setLabels(newLabels) {
  try {
    LABELS =
      newLabels && typeof newLabels === 'object' && !Array.isArray(newLabels) ? newLabels : {};
  } catch (error) {
    console.error('Error setting labels:', error);
  }
}
export function setEntityRegistry(newEntityRegistry) {
  try {
    ENTITY_REGISTRY = Array.isArray(newEntityRegistry) ? newEntityRegistry : [];
    notifyStates(liveStatesListeners);
  } catch (error) {
    console.error('Error setting entity registry:', error);
  }
}
export function setDeviceRegistry(newDeviceRegistry) {
  try {
    DEVICE_REGISTRY = Array.isArray(newDeviceRegistry) ? newDeviceRegistry : [];
    notifyStates(liveStatesListeners);
  } catch (error) {
    console.error('Error setting device registry:', error);
  }
}
// Home Assistant's own time zone (get_config), for times it reports without an offset.
let TIME_ZONE = null;
export function setTimeZone(timeZone) {
  TIME_ZONE = typeof timeZone === 'string' && timeZone ? timeZone : null;
}
export function setUnitSystem(newUnitSystem) {
  try {
    UNIT_SYSTEM = newUnitSystem;
  } catch (error) {
    console.error('Error setting unit system:', error);
  }
}

// State object with getters for reactive access
// This pattern allows other modules to always get the current value
const state = {
  get CONFIG() {
    return CONFIG;
  },
  get WS() {
    return WS;
  },
  get STATES() {
    return STATES;
  },
  get SERVICES() {
    return SERVICES;
  },
  get AREAS() {
    return AREAS;
  },
  get FLOORS() {
    return FLOORS;
  },
  get LABELS() {
    return LABELS;
  },
  get ENTITY_REGISTRY() {
    return ENTITY_REGISTRY;
  },
  get DEVICE_REGISTRY() {
    return DEVICE_REGISTRY;
  },
  ACTIVE_HLS,
  get UNIT_SYSTEM() {
    return UNIT_SYSTEM;
  },
  get TIME_ZONE() {
    return TIME_ZONE;
  },
  setConfig,
  setWs,
  setStates,
  setEntityState,
  subscribeEntity,
  subscribeStates,
  deleteEntityState,
  setServices,
  setAreas,
  setFloors,
  setLabels,
  setEntityRegistry,
  setDeviceRegistry,
  setUnitSystem,
  setTimeZone,
};

export default state;
