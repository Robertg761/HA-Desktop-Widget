const { isTimerLikeSensor } = require('../packages/widget-renderer/src/timer-sensors.cjs');

const DESKTOP_PIN_SUPPORTED_FAMILIES = new Set([
  'light',
  'climate',
  'fan',
  'cover',
  'media',
  'camera',
  'timer',
  'sensor',
  'scene',
  'toggle',
  'action',
  'numeric',
  'enum',
  'presence',
  'weather',
  'vacuum',
  'unsupported',
]);

function normalizeEntityId(entityId) {
  if (typeof entityId !== 'string') return '';
  return entityId.trim();
}

/**
 * @param {string | import('../types/ha').HaEntity | null} [entityOrEntityId]
 */
function getDesktopPinDomain(entityOrEntityId = '') {
  const entityId =
    typeof entityOrEntityId === 'object' && entityOrEntityId?.entity_id
      ? entityOrEntityId.entity_id
      : entityOrEntityId;
  const normalizedEntityId = normalizeEntityId(entityId);
  if (!normalizedEntityId) return '';
  const [domain = ''] = normalizedEntityId.split('.');
  return domain;
}

// One rule for every surface; see isTimerLikeSensor.
function isTimerSensorEntity(entity) {
  return isTimerLikeSensor(entity);
}

function isTimerLikeEntity(entity) {
  if (!entity?.entity_id) return false;
  return entity.entity_id.startsWith('timer.') || isTimerSensorEntity(entity);
}

function sanitizeDesktopPinSupportInfo(input = {}, fallbackEntityId = '') {
  const entityId = normalizeEntityId(input?.entityId || fallbackEntityId);
  const family = typeof input?.family === 'string' ? input.family.trim() : '';
  const label = typeof input?.label === 'string' ? input.label.trim() : '';
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
  const primaryAction = typeof input?.primaryAction === 'string' ? input.primaryAction.trim() : '';
  const secondaryAction =
    typeof input?.secondaryAction === 'string' ? input.secondaryAction.trim() : '';

  return {
    entityId,
    supported: !!input?.supported,
    interactive: !!input?.interactive,
    family: DESKTOP_PIN_SUPPORTED_FAMILIES.has(family) ? family : 'unsupported',
    label,
    reason,
    primaryAction,
    secondaryAction,
  };
}

/**
 * @param {string | import('../types/ha').HaEntity | null} [entityOrEntityId]
 */
function resolveDesktopPinProfile(entityOrEntityId = null) {
  const entity =
    typeof entityOrEntityId === 'object' && entityOrEntityId?.entity_id ? entityOrEntityId : null;
  const entityId = normalizeEntityId(entity?.entity_id || entityOrEntityId);
  const domain = getDesktopPinDomain(entityId);

  const baseProfile = {
    entityId,
    domain,
    supported: true,
    interactive: true,
    family: 'unsupported',
    label: 'Desktop pin',
    reason: '',
    primaryAction: '',
    secondaryAction: '',
  };

  if (!entityId) {
    return {
      ...baseProfile,
      supported: false,
      interactive: false,
      family: 'unsupported',
      label: 'Desktop pin not available',
      reason: 'Missing entity ID.',
    };
  }

  // A timer entity is recognised by its ID alone, so a pin works before the first Home Assistant
  // snapshot has loaded the entity (and for one that has since been deleted). Timer-like sensors
  // need the entity's attributes.
  if (domain === 'timer' || isTimerLikeEntity(entity)) {
    return {
      ...baseProfile,
      family: 'timer',
      label: 'Timer tile',
    };
  }

  switch (domain) {
    case 'light':
      return { ...baseProfile, family: 'light', label: 'Light tile', primaryAction: 'toggle' };
    case 'climate':
      return {
        ...baseProfile,
        family: 'climate',
        label: 'Climate tile',
        primaryAction: 'set-temperature',
      };
    case 'fan':
      return { ...baseProfile, family: 'fan', label: 'Fan tile', primaryAction: 'set-speed' };
    case 'cover':
      return {
        ...baseProfile,
        family: 'cover',
        label: 'Cover tile',
        primaryAction: 'set-position',
      };
    case 'media_player':
      return { ...baseProfile, family: 'media', label: 'Media tile', primaryAction: 'play-pause' };
    case 'camera':
      return {
        ...baseProfile,
        family: 'camera',
        label: 'Camera tile',
        primaryAction: 'open-camera',
      };
    case 'sensor':
    case 'binary_sensor':
      return { ...baseProfile, family: 'sensor', label: 'Status tile', interactive: false };
    case 'scene':
    case 'script':
      return { ...baseProfile, family: 'scene', label: 'Scene tile', primaryAction: 'turn_on' };
    case 'switch':
    case 'input_boolean':
    case 'lock':
    case 'humidifier':
    case 'siren':
    case 'water_heater':
      return { ...baseProfile, family: 'toggle', label: 'Toggle tile', primaryAction: 'toggle' };
    case 'valve':
      return { ...baseProfile, family: 'toggle', label: 'Valve tile', primaryAction: 'toggle' };
    case 'todo':
      return {
        ...baseProfile,
        family: 'presence',
        label: 'To-do tile',
        primaryAction: 'focus-main',
      };
    case 'calendar':
      return {
        ...baseProfile,
        family: 'presence',
        label: 'Calendar tile',
        primaryAction: 'focus-main',
      };
    case 'alarm_control_panel':
      return {
        ...baseProfile,
        family: 'presence',
        label: 'Alarm tile',
        primaryAction: 'focus-main',
      };
    case 'automation':
      return {
        ...baseProfile,
        family: 'action',
        label: 'Automation tile',
        primaryAction: 'trigger',
      };
    case 'button':
    case 'input_button':
      return { ...baseProfile, family: 'action', label: 'Button tile', primaryAction: 'press' };
    case 'number':
    case 'input_number':
      return {
        ...baseProfile,
        family: 'numeric',
        label: 'Number tile',
        primaryAction: 'set-value',
      };
    case 'select':
    case 'input_select':
      return {
        ...baseProfile,
        family: 'enum',
        label: 'Select tile',
        primaryAction: 'previous-option',
        secondaryAction: 'next-option',
      };
    case 'person':
    case 'device_tracker':
      return {
        ...baseProfile,
        family: 'presence',
        label: 'Presence tile',
        primaryAction: 'focus-main',
      };
    case 'weather':
      return {
        ...baseProfile,
        family: 'weather',
        label: 'Weather tile',
        primaryAction: 'focus-main',
      };
    case 'vacuum':
      return {
        ...baseProfile,
        family: 'vacuum',
        label: 'Vacuum tile',
        primaryAction: 'vacuum-primary',
        secondaryAction: 'vacuum-secondary',
      };
    default:
      return {
        ...baseProfile,
        supported: false,
        interactive: false,
        family: 'unsupported',
        label: 'Desktop pin not supported yet',
        reason: `The “${domain || 'unknown'}” domain does not have a desktop-pin profile yet.`,
      };
  }
}

module.exports = {
  DESKTOP_PIN_SUPPORTED_FAMILIES,
  normalizeEntityId,
  getDesktopPinDomain,
  isTimerSensorEntity,
  isTimerLikeEntity,
  sanitizeDesktopPinSupportInfo,
  resolveDesktopPinProfile,
};
