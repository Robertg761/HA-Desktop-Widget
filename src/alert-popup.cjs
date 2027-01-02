/**
 * Pop-up alert cards: the pure half, shared by the main process (which opens the card and decides
 * what it may do) and the renderer (the Alerts dialog that sets a card up, and the card itself).
 *
 * An alert rule can ask for a small card on the desktop instead of a text-only system notification.
 * The card names the entity and what happened, can show a camera live, and offers up to two buttons
 * that act on entities of the user's choosing (unlock the front door, turn off the porch light).
 * It fades away on its own after a while, or stays until it is closed.
 *
 * The rule keeps `popup: { enabled, camera, actions, seconds }`. A rule saved before this existed
 * has no `popup` and keeps sending the system notification.
 */

const ENTITY_ID_PATTERN = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

// How long a card stays before it fades, in seconds. 0 keeps it until it is closed.
const ALERT_POPUP_DURATIONS = Object.freeze([15, 30, 60, 120, 0]);
const DEFAULT_ALERT_POPUP_SECONDS = 30;
const MIN_COMPANION_POPUP_SECONDS = 5;
const MAX_COMPANION_POPUP_SECONDS = 300;
const MAX_ALERT_POPUP_ACTIONS = 2;
// More than this on screen at once and the oldest goes, so a burst of alerts cannot cover a screen.
const MAX_ALERT_POPUPS = 3;

const ALERT_POPUP_TITLE_LIMIT = 120;
const ALERT_POPUP_MESSAGE_LIMIT = 300;
const ALERT_POPUP_LABEL_LIMIT = 40;

const { describeEntity } = require('./entity-actions.cjs');

// What a card's button may run, by kind of entity: actions Entity Actions takes (run in
// src/entity-actions.cjs). The card asks for a button by its number and the main process runs what
// was decided when the card opened, so nothing else can be run through it; this list is the second
// check, on what the main window asked for.
const ON_OFF = Object.freeze(['turn_on', 'turn_off']);
const ALERT_POPUP_ACTIONS = Object.freeze({
  lock: Object.freeze(['lock', 'unlock']),
  light: ON_OFF,
  switch: ON_OFF,
  fan: ON_OFF,
  input_boolean: ON_OFF,
  siren: ON_OFF,
  humidifier: ON_OFF,
  remote: ON_OFF,
  automation: ON_OFF,
  climate: ON_OFF,
  water_heater: ON_OFF,
  cover: Object.freeze(['open', 'close']),
  valve: Object.freeze(['open', 'close']),
  alarm_control_panel: Object.freeze(['alarm_disarm', 'alarm_arm_away']),
  vacuum: Object.freeze(['start', 'return_to_base']),
  lawn_mower: Object.freeze(['start_mowing', 'dock']),
  timer: Object.freeze(['start', 'cancel']),
  button: Object.freeze(['press']),
  input_button: Object.freeze(['press']),
  scene: Object.freeze(['turn_on']),
  script: Object.freeze(['turn_on']),
  media_player: Object.freeze(['play', 'pause', 'turn_off']),
});

// Kinds of entity that turn on and off and say so as `on` and `off`.
const ON_OFF_DOMAINS = new Set([
  'light',
  'switch',
  'fan',
  'input_boolean',
  'siren',
  'humidifier',
  'remote',
  'automation',
]);
const NO_READING_STATES = new Set(['unavailable', 'unknown']);

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isEntityId(value) {
  return typeof value === 'string' && ENTITY_ID_PATTERN.test(value);
}

function getDomain(entityId) {
  return typeof entityId === 'string' ? entityId.split('.')[0] : '';
}

// A tile colour from Tile settings, as #RRGGBB, or '' for one that follows the accent.
function cleanColor(value) {
  return typeof value === 'string' && HEX_COLOR_PATTERN.test(value) ? value.toUpperCase() : '';
}

// One line of text, cut at a character boundary.
function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, limit).join('');
}

/** Whether an entity of this kind can be a card's button. */
function isAlertPopupActionDomain(domain) {
  return Object.prototype.hasOwnProperty.call(ALERT_POPUP_ACTIONS, domain);
}

/**
 * The button an entity gets on a card, from its state when the card opens: a locked lock offers
 * Unlock, a light that is on offers Turn off, an open water valve offers Close. `action` is what
 * Entity Actions runs, `label` the English text and `context` the translation context, which the
 * renderer translates. Null when the entity offers nothing now: it is offline, its feature flags
 * say it cannot (as describeEntity reads them), or it wants a code (a lock or an alarm panel with
 * a code), which a card has nowhere to type.
 */
function getAlertPopupAction(entity) {
  const entityId = entity?.entity_id;
  if (!isEntityId(entityId)) return null;
  const domain = getDomain(entityId);
  const state = typeof entity.state === 'string' ? entity.state : '';
  const attributes = isPlainObject(entity.attributes) ? entity.attributes : {};
  if (!state || NO_READING_STATES.has(state)) return null;
  const { capabilities: can, commands } = describeEntity(entity);
  const action = (name, label, context = '', allowed = true) =>
    allowed ? { entityId, action: name, label, ...(context ? { context } : {}) } : null;

  if (domain === 'lock') {
    if (attributes.code_format) return null;
    return state === 'locked' || state === 'locking'
      ? action('unlock', 'Unlock')
      : action('lock', 'Lock');
  }
  if (ON_OFF_DOMAINS.has(domain)) {
    return state === 'on' ? action('turn_off', 'Turn off') : action('turn_on', 'Turn on');
  }
  if (domain === 'climate' || domain === 'water_heater') {
    return state === 'off'
      ? action('turn_on', 'Turn on', '', can.canTurnOn)
      : action('turn_off', 'Turn off', '', can.canTurnOff);
  }
  if (domain === 'cover' || domain === 'valve') {
    return state === 'open' || state === 'opening'
      ? action('close', 'Close', '', can.canClose)
      : action('open', 'Open', 'Action: Open', can.canOpen);
  }
  if (domain === 'alarm_control_panel') {
    // A panel that wants a code to disarm wants one for everything a card could offer.
    if (attributes.code_format) {
      if (state !== 'disarmed' || attributes.code_arm_required !== false) return null;
    }
    if (state === 'disarmed') {
      return action('alarm_arm_away', 'Arm', '', commands.includes('alarm_arm_away'));
    }
    if (state === 'disarming') return null;
    return action('alarm_disarm', 'Disarm');
  }
  if (domain === 'vacuum') {
    return state === 'cleaning'
      ? action('return_to_base', 'Return', '', can.canReturnHome)
      : action('start', 'Start', '', can.canStart);
  }
  if (domain === 'lawn_mower') {
    return state === 'mowing'
      ? action('dock', 'Return', '', can.canDock)
      : action('start_mowing', 'Start', '', can.canStartMowing);
  }
  if (domain === 'timer') {
    if (state === 'active') return action('cancel', 'Cancel');
    return action('start', state === 'paused' ? 'Resume' : 'Start');
  }
  if (domain === 'button' || domain === 'input_button') return action('press', 'Press');
  if (domain === 'scene') return action('turn_on', 'Activate');
  if (domain === 'script') return action('turn_on', 'Run');
  if (domain === 'media_player') {
    if (state === 'playing') return action('pause', 'Pause', '', can.canPause);
    if (state === 'paused') return action('play', 'Play', '', can.canPlay);
    if (state !== 'off') return action('turn_off', 'Turn off', '', can.canTurnOff);
  }
  return null;
}

/**
 * A rule's pop-up settings in their saved shape, or null when the rule has none (or turned it off
 * and never chose anything). Unknown cameras and buttons are kept as long as they look like entity
 * ids: an entity Home Assistant has not sent yet is not a reason to forget the user's choice.
 */
function normalizeAlertPopupConfig(popup) {
  if (!isPlainObject(popup)) return null;
  const seconds = Number(popup.seconds);
  const actions = Array.isArray(popup.actions)
    ? [
        ...new Set(
          popup.actions.filter(
            (entityId) => isEntityId(entityId) && isAlertPopupActionDomain(getDomain(entityId))
          )
        ),
      ].slice(0, MAX_ALERT_POPUP_ACTIONS)
    : [];
  return {
    enabled: popup.enabled === true,
    camera: isEntityId(popup.camera) && getDomain(popup.camera) === 'camera' ? popup.camera : '',
    actions,
    seconds: ALERT_POPUP_DURATIONS.includes(seconds) ? seconds : DEFAULT_ALERT_POPUP_SECONDS,
  };
}

// Words that say what kind of thing an entity is rather than where it is: binary_sensor.front_door_ding,
// camera.front_door_camera and lock.front_door_lock are all about the front door.
const PLACE_MATCH_NOISE = new Set([
  'alarm',
  'bell',
  'binary',
  'button',
  'cam',
  'camera',
  'chime',
  'contact',
  'detected',
  'detection',
  'ding',
  'doorbell',
  'event',
  'lamp',
  'leak',
  'light',
  'lights',
  'lock',
  'moisture',
  'motion',
  'occupancy',
  'opener',
  'package',
  'person',
  'presence',
  'press',
  'pressed',
  'ring',
  'sensor',
  'shutoff',
  'snapshot',
  'state',
  'status',
  'valve',
  'visitor',
]);

function placeWords(entityId) {
  const objectId = String(entityId || '').split('.')[1] || '';
  return objectId.split('_').filter((word) => word && !PLACE_MATCH_NOISE.has(word));
}

function entityIdsOf(states, domain) {
  return Object.keys(isPlainObject(states) ? states : {}).filter(
    (candidate) => getDomain(candidate) === domain && isEntityId(candidate)
  );
}

/**
 * The entity of `domain` whose name says it is at the same place as `entityId`: its place words
 * start the trigger's (lock.front_door for binary_sensor.front_door_ding). The closest wins; a tie
 * is no answer, since a wrong guess on an alert card is worse than none.
 */
function findAtSamePlace(entityId, states, domain) {
  const words = placeWords(entityId);
  if (!words.length) return '';
  let best = '';
  let bestLength = 0;
  let tied = false;
  entityIdsOf(states, domain).forEach((candidate) => {
    if (candidate === entityId) return;
    const candidateWords = placeWords(candidate);
    if (!candidateWords.length || candidateWords.length > words.length) return;
    if (!candidateWords.every((word, index) => words[index] === word)) return;
    if (candidateWords.length > bestLength) {
      best = candidate;
      bestLength = candidateWords.length;
      tied = false;
    } else if (candidateWords.length === bestLength) {
      tied = true;
    }
  });
  return tied ? '' : best;
}

// What an entity is about, from its device class and its name: someone at the door, a leak.
const VISITOR_CLASSES = new Set(['doorbell', 'motion', 'occupancy', 'presence', 'sound']);
const VISITOR_WORDS = new Set([
  'ding',
  'doorbell',
  'motion',
  'package',
  'person',
  'ring',
  'visitor',
]);
const LEAK_WORDS = new Set(['flood', 'leak', 'moisture', 'water']);

function describe(entityId, states) {
  const attributes = (isPlainObject(states) && states[entityId]?.attributes) || {};
  const deviceClass = typeof attributes.device_class === 'string' ? attributes.device_class : '';
  const words = (String(entityId).split('.')[1] || '').split('_');
  return {
    visitor: VISITOR_CLASSES.has(deviceClass) || words.some((word) => VISITOR_WORDS.has(word)),
    leak: deviceClass === 'moisture' || words.some((word) => LEAK_WORDS.has(word)),
  };
}

/**
 * The camera a new pop-up should start with: the entity itself when it is a camera, otherwise the
 * camera whose name says it is at the same place (camera.front_door for
 * binary_sensor.front_door_ding), otherwise, for a doorbell or a motion sensor in a home with one
 * camera, that camera. Empty when no camera clearly fits. The user can always pick another.
 */
function suggestAlertPopupCamera(entityId, states = {}) {
  if (!isEntityId(entityId)) return '';
  if (getDomain(entityId) === 'camera') return entityId;
  const atSamePlace = findAtSamePlace(entityId, states, 'camera');
  if (atSamePlace) return atSamePlace;
  const cameras = entityIdsOf(states, 'camera');
  return cameras.length === 1 && describe(entityId, states).visitor ? cameras[0] : '';
}

// The kinds of entity a card's buttons are looked for at the same place, most useful first: the
// door's lock before its light.
const SAME_PLACE_ACTION_DOMAINS = Object.freeze([
  'lock',
  'cover',
  'valve',
  'alarm_control_panel',
  'light',
  'siren',
  'switch',
  'fan',
]);

/**
 * The buttons a new pop-up should start with: the entity's own when it has one (the garage door's
 * Close), then what is at the same place (the front door's lock for its doorbell), and for a leak
 * sensor the home's only water valve. At most two.
 */
function suggestAlertPopupActions(entityId, states = {}) {
  if (!isEntityId(entityId)) return [];
  const suggested = [];
  const add = (candidate) => {
    if (candidate && !suggested.includes(candidate) && suggested.length < MAX_ALERT_POPUP_ACTIONS)
      suggested.push(candidate);
  };
  if (isAlertPopupActionDomain(getDomain(entityId))) add(entityId);
  if (describe(entityId, states).leak) {
    const valves = entityIdsOf(states, 'valve');
    add(findAtSamePlace(entityId, states, 'valve') || (valves.length === 1 ? valves[0] : ''));
  }
  SAME_PLACE_ACTION_DOMAINS.forEach((domain) => add(findAtSamePlace(entityId, states, domain)));
  return suggested;
}

// The buttons a mis-aimed click must not run: see the confirm in sanitizeAlertPopupRequest.
function needsSecondPress(action) {
  if (action.action === 'unlock' || action.action === 'alarm_disarm') return true;
  const domain = getDomain(action.entityId);
  return action.action === 'open' && (domain === 'cover' || domain === 'valve');
}

// Default English labels for explicit actions sent by a Companion show_popup command.
function defaultLabelForAction(domain, action) {
  if (action === 'turn_on') {
    if (domain === 'scene') return { label: 'Activate' };
    if (domain === 'script') return { label: 'Run' };
    return { label: 'Turn on' };
  }
  const byAction = {
    lock: { label: 'Lock' },
    unlock: { label: 'Unlock' },
    turn_off: { label: 'Turn off' },
    open: { label: 'Open', context: 'Action: Open' },
    close: { label: 'Close' },
    alarm_disarm: { label: 'Disarm' },
    alarm_arm_away: { label: 'Arm' },
    start: { label: 'Start' },
    return_to_base: { label: 'Return' },
    start_mowing: { label: 'Start' },
    dock: { label: 'Return' },
    cancel: { label: 'Cancel' },
    press: { label: 'Press' },
    pause: { label: 'Pause' },
    play: { label: 'Play' },
  };
  return byAction[action] || { label: action };
}

function isCompanionPopupSeconds(value) {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (value === 0 || (value >= MIN_COMPANION_POPUP_SECONDS && value <= MAX_COMPANION_POPUP_SECONDS))
  );
}

function actionRequiresCode(domain, action, entity) {
  const attributes = isPlainObject(entity?.attributes) ? entity.attributes : {};
  if (!attributes.code_format) return false;
  if (domain === 'lock') return true;
  if (domain === 'alarm_control_panel') {
    if (action === 'alarm_disarm') return true;
    if (action === 'alarm_arm_away' && attributes.code_arm_required !== false) return true;
  }
  return false;
}

/**
 * Validates a Home Assistant Companion `show_popup` command payload and converts it into a pop-up
 * card request for `showAlertPopup`. Throws a descriptive Error when any field is invalid so the
 * Companion client can acknowledge the command as failed.
 */
function buildCompanionPopupRequest(
  payload,
  {
    states = {},
    getEntityName = (entity) => entity?.attributes?.friendly_name || entity?.entity_id || '',
    getTileColor = /** @type {(id: string) => string} */ (() => ''),
    translateLabel = /** @type {(label: string, context?: string) => string} */ ((label) => label),
    now = Date.now(),
  } = {}
) {
  if (!isPlainObject(payload)) {
    throw new Error('Invalid show_popup payload');
  }
  if (typeof payload.title !== 'string') {
    throw new Error('Popup title must be a string');
  }
  const title = cleanText(payload.title, ALERT_POPUP_TITLE_LIMIT);
  if (!title) {
    throw new Error('Popup title is required');
  }
  if (
    payload.message !== undefined &&
    payload.message !== null &&
    typeof payload.message !== 'string'
  ) {
    throw new Error('Popup message must be a string');
  }
  const message =
    typeof payload.message === 'string'
      ? cleanText(payload.message, ALERT_POPUP_MESSAGE_LIMIT)
      : '';

  let entityId = '';
  if (payload.entity_id !== undefined && payload.entity_id !== null && payload.entity_id !== '') {
    if (!isEntityId(payload.entity_id)) {
      throw new Error('Invalid popup entity_id');
    }
    entityId = payload.entity_id;
  }

  let camera = '';
  if (payload.camera !== undefined && payload.camera !== null && payload.camera !== '') {
    if (!isEntityId(payload.camera) || getDomain(payload.camera) !== 'camera') {
      throw new Error('Invalid popup camera entity_id');
    }
    const hasLoadedStates = isPlainObject(states) && Object.keys(states).length > 0;
    const cameraEntity = hasLoadedStates ? states[payload.camera] : null;
    if (!hasLoadedStates || !cameraEntity || cameraEntity.state !== 'unavailable') {
      camera = payload.camera;
    }
  }

  let seconds = DEFAULT_ALERT_POPUP_SECONDS;
  if (payload.seconds !== undefined && payload.seconds !== null) {
    if (!isCompanionPopupSeconds(payload.seconds)) {
      throw new Error(
        `Popup seconds must be 0 or an integer between ${MIN_COMPANION_POPUP_SECONDS} and ${MAX_COMPANION_POPUP_SECONDS}`
      );
    }
    seconds = payload.seconds;
  }

  const resolvedActions = [];
  if (payload.actions !== undefined && payload.actions !== null) {
    if (!Array.isArray(payload.actions)) {
      throw new Error('Popup actions must be an array');
    }
    if (payload.actions.length > MAX_ALERT_POPUP_ACTIONS) {
      throw new Error(`Popup supports at most ${MAX_ALERT_POPUP_ACTIONS} actions`);
    }
    for (const item of payload.actions) {
      if (typeof item === 'string') {
        if (!isEntityId(item)) {
          throw new Error('Invalid popup action entity_id');
        }
        const domain = getDomain(item);
        if (!isAlertPopupActionDomain(domain)) {
          throw new Error(`Unsupported popup action entity domain: ${domain}`);
        }
        const entity = isPlainObject(states) ? states[item] : null;
        const derived = getAlertPopupAction(entity);
        if (!derived) continue;
        resolvedActions.push({
          entityId: item,
          action: derived.action,
          label: cleanText(translateLabel(derived.label, derived.context), ALERT_POPUP_LABEL_LIMIT),
          name: cleanText(getEntityName(entity), ALERT_POPUP_TITLE_LIMIT),
          ...(cleanColor(getTileColor(item)) ? { color: cleanColor(getTileColor(item)) } : {}),
        });
        continue;
      }

      if (!isPlainObject(item)) {
        throw new Error('Invalid popup action entry');
      }
      const actionEntityId = item.entity_id ?? item.entityId;
      if (!isEntityId(actionEntityId)) {
        throw new Error('Invalid popup action entity_id');
      }
      const domain = getDomain(actionEntityId);
      const allowedActions = ALERT_POPUP_ACTIONS[domain];
      if (!allowedActions) {
        throw new Error(`Unsupported popup action entity domain: ${domain}`);
      }
      if (item.label !== undefined && item.label !== null && typeof item.label !== 'string') {
        throw new Error('Popup action label must be a string');
      }
      const customLabel =
        typeof item.label === 'string' ? cleanText(item.label, ALERT_POPUP_LABEL_LIMIT) : '';
      const entity = isPlainObject(states) ? states[actionEntityId] : null;

      if (item.action !== undefined && item.action !== null && item.action !== '') {
        if (typeof item.action !== 'string' || !allowedActions.includes(item.action)) {
          throw new Error(`Unsupported popup action "${String(item.action)}" for ${domain}`);
        }
        if (actionRequiresCode(domain, item.action, entity)) {
          throw new Error('Popup action entity requires a code');
        }
        const fallback = defaultLabelForAction(domain, item.action);
        resolvedActions.push({
          entityId: actionEntityId,
          action: item.action,
          label:
            customLabel ||
            cleanText(translateLabel(fallback.label, fallback.context), ALERT_POPUP_LABEL_LIMIT),
          name: entity ? cleanText(getEntityName(entity), ALERT_POPUP_TITLE_LIMIT) : '',
          ...(cleanColor(getTileColor(actionEntityId))
            ? { color: cleanColor(getTileColor(actionEntityId)) }
            : {}),
        });
      } else {
        const derived = getAlertPopupAction(entity);
        if (!derived) continue;
        resolvedActions.push({
          entityId: actionEntityId,
          action: derived.action,
          label:
            customLabel ||
            cleanText(translateLabel(derived.label, derived.context), ALERT_POPUP_LABEL_LIMIT),
          name: cleanText(getEntityName(entity), ALERT_POPUP_TITLE_LIMIT),
          ...(cleanColor(getTileColor(actionEntityId))
            ? { color: cleanColor(getTileColor(actionEntityId)) }
            : {}),
        });
      }
    }
  }

  const entity = entityId && isPlainObject(states) ? states[entityId] : null;
  const color = entityId ? cleanColor(getTileColor(entityId)) : '';
  return {
    source: 'companion',
    entityId,
    title,
    message,
    icon: entity
      ? {
          state: entity.state,
          attributes: {
            icon: entity.attributes?.icon,
            device_class: entity.attributes?.device_class,
          },
        }
      : {
          state: '',
          attributes: {
            icon: 'mdi:bell-outline',
          },
        },
    camera,
    ...(color ? { color } : {}),
    actions: resolvedActions,
    seconds,
    at: Number.isFinite(Number(now)) ? Number(now) : Date.now(),
  };
}

/**
 * Quiet/focus safety check for Home Assistant Companion pop-up cards: suppresses pop-ups while the
 * screen is locked or the computer is suspended, or while the referenced entity is snoozed or in
 * its alert rule's quiet hours.
 *
 * @param {object} [options]
 * @param {string} [options.entityId]
 * @param {{entityAlerts?: {alerts?: Record<string, {quietHours?: import('../types/ha').QuietHours}>}} | null} [options.config]
 * @param {((id: string, now: number) => boolean) | null} [options.isSnoozed]
 * @param {((hours: import('../types/ha').QuietHours, date: Date) => boolean) | null} [options.isInQuietHours]
 * @param {{screen_locked?: boolean, suspended?: boolean} | null} [options.mainState]
 * @param {number} [options.now]
 */
function shouldSuppressCompanionPopup({
  entityId = '',
  config = null,
  isSnoozed = null,
  isInQuietHours = null,
  mainState = null,
  now = Date.now(),
} = {}) {
  if (mainState?.screen_locked === true) {
    return { suppressed: true, reason: 'screen_locked' };
  }
  if (mainState?.suspended === true) {
    return { suppressed: true, reason: 'suspended' };
  }
  if (entityId) {
    if (typeof isSnoozed === 'function' && isSnoozed(entityId, now)) {
      return { suppressed: true, reason: 'snoozed' };
    }
    const quietHours = config?.entityAlerts?.alerts?.[entityId]?.quietHours;
    if (
      quietHours &&
      typeof isInQuietHours === 'function' &&
      isInQuietHours(quietHours, new Date(now))
    ) {
      return { suppressed: true, reason: 'quiet_hours' };
    }
  }
  return { suppressed: false, reason: '' };
}

/**
 * What the main window asks the main process to open, checked: the main process trusts the main
 * window, but the card is a separate window and is told only what passed here. Null when there is
 * nothing to open.
 */
function sanitizeAlertPopupRequest(request) {
  if (!isPlainObject(request)) return null;
  const isCompanion = request.source === 'companion';
  const hasEntityId = isEntityId(request.entityId);
  const cleanedTitle = cleanText(request.title, ALERT_POPUP_TITLE_LIMIT);
  if (!hasEntityId && !(isCompanion && cleanedTitle)) return null;
  const entityId = hasEntityId ? request.entityId : '';
  const seconds = Number(request.seconds);
  const validSeconds = isCompanion
    ? isCompanionPopupSeconds(seconds)
    : ALERT_POPUP_DURATIONS.includes(seconds);
  const icon = isPlainObject(request.icon) ? request.icon : {};
  const iconAttributes = isPlainObject(icon.attributes) ? icon.attributes : {};
  const actions = (Array.isArray(request.actions) ? request.actions : [])
    .filter(
      (action) =>
        isPlainObject(action) &&
        isEntityId(action.entityId) &&
        (ALERT_POPUP_ACTIONS[getDomain(action.entityId)] || []).includes(action.action)
    )
    .slice(0, MAX_ALERT_POPUP_ACTIONS)
    .map((action) => ({
      entityId: action.entityId,
      action: action.action,
      label: cleanText(action.label, ALERT_POPUP_LABEL_LIMIT) || action.action,
      name: cleanText(action.name, ALERT_POPUP_TITLE_LIMIT),
      // The card's own rule, kept here where main checks every request: a card appears unasked
      // over whatever the user is clicking, so a button that lets someone in asks first: any
      // Unlock (a tile asks only for a locked lock; see describeEntity's confirm), Disarm, and
      // Open on a cover (a garage door, a gate) or a valve. The card says the question itself.
      ...(needsSecondPress(action) ? { confirm: true } : {}),
      // The button takes its entity's tile colour, as its tile does.
      ...(cleanColor(action.color) ? { color: cleanColor(action.color) } : {}),
    }));
  return {
    entityId,
    title: cleanedTitle || entityId,
    message: cleanText(request.message, ALERT_POPUP_MESSAGE_LIMIT),
    // Enough of the entity to draw its icon, and nothing more.
    icon: {
      entity_id: entityId,
      state: cleanText(icon.state, 64),
      attributes: {
        ...(typeof iconAttributes.icon === 'string'
          ? { icon: cleanText(iconAttributes.icon, 64) }
          : {}),
        ...(typeof iconAttributes.device_class === 'string'
          ? { device_class: cleanText(iconAttributes.device_class, 64) }
          : {}),
      },
    },
    camera:
      isEntityId(request.camera) && getDomain(request.camera) === 'camera' ? request.camera : '',
    // The alerting entity's tile colour, for the card's icon and its glow.
    ...(cleanColor(request.color) ? { color: cleanColor(request.color) } : {}),
    actions,
    seconds: validSeconds ? seconds : DEFAULT_ALERT_POPUP_SECONDS,
    at: Number.isFinite(Number(request.at)) ? Number(request.at) : Date.now(),
    ...(isCompanion ? { source: 'companion' } : {}),
    // A card shown by Test alert. It has no Snooze: that would silence the saved rule for an hour.
    ...(request.preview === true ? { preview: true } : {}),
  };
}

const ALERT_POPUP_WIDTH = 340;
const ALERT_POPUP_BASE_HEIGHT = 104;
// A 16:9 picture the width of the card, less its padding.
const ALERT_POPUP_CAMERA_HEIGHT = 174;
const ALERT_POPUP_ACTIONS_HEIGHT = 52;
const ALERT_POPUP_MARGIN = 16;
const ALERT_POPUP_GAP = 12;

/** A card's size: taller with a camera, and with a row of buttons. */
function getAlertPopupSize(popup) {
  return {
    width: ALERT_POPUP_WIDTH,
    height:
      ALERT_POPUP_BASE_HEIGHT +
      (popup?.camera ? ALERT_POPUP_CAMERA_HEIGHT : 0) +
      (popup?.actions?.length ? ALERT_POPUP_ACTIONS_HEIGHT : 0),
  };
}

/** Whether a stack of cards of these sizes fits the height of the work area, margins and all. */
function fitsAlertPopups(sizes, workArea) {
  if (!isPlainObject(workArea) || !Number.isFinite(workArea.height)) return true;
  const height = sizes.reduce((total, size) => total + size.height, 0);
  const gaps = Math.max(0, sizes.length - 1) * ALERT_POPUP_GAP;
  return height + gaps + ALERT_POPUP_MARGIN * 2 <= workArea.height;
}

/**
 * Where each card goes: stacked up from the bottom-right corner of the work area, newest at the
 * bottom, where notifications appear on Windows and most Linux desktops. `sizes` lists the cards
 * oldest first. A card that would leave the top of the work area is placed anyway at its top edge;
 * MAX_ALERT_POPUPS keeps that from happening on any ordinary screen.
 */
function layoutAlertPopups(sizes, workArea) {
  const area = isPlainObject(workArea) ? workArea : { x: 0, y: 0, width: 1280, height: 720 };
  let bottom = area.y + area.height - ALERT_POPUP_MARGIN;
  const placed = [];
  for (let index = sizes.length - 1; index >= 0; index -= 1) {
    const { width, height } = sizes[index];
    const y = Math.max(area.y, bottom - height);
    placed[index] = {
      x: Math.round(area.x + area.width - ALERT_POPUP_MARGIN - width),
      y: Math.round(y),
      width,
      height,
    };
    bottom = y - ALERT_POPUP_GAP;
  }
  return placed;
}

module.exports = {
  ALERT_POPUP_DURATIONS,
  ALERT_POPUP_ACTIONS,
  DEFAULT_ALERT_POPUP_SECONDS,
  MIN_COMPANION_POPUP_SECONDS,
  MAX_COMPANION_POPUP_SECONDS,
  MAX_ALERT_POPUP_ACTIONS,
  MAX_ALERT_POPUPS,
  buildCompanionPopupRequest,
  fitsAlertPopups,
  getAlertPopupAction,
  getAlertPopupSize,
  isAlertPopupActionDomain,
  layoutAlertPopups,
  normalizeAlertPopupConfig,
  sanitizeAlertPopupRequest,
  shouldSuppressCompanionPopup,
  suggestAlertPopupActions,
  suggestAlertPopupCamera,
};
