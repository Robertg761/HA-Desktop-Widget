/** Run device actions, manage connection-scoped caches and roll back failed controls. */
import state from '../state.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import {
  deviceSession,
  hasLiveServices,
  hasLiveState,
  showDeviceConnectionError,
} from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { isolateLtr, t } from '../i18n.js';
import { formatPercent, formatStateName } from '../format.js';
import desktopPinSupport from '../desktop-pin-support.cjs';
import entityActionsModule from '../entity-actions.cjs';
import climateControls from '../climate-controls.cjs';
import { getRendererHost } from '@hadw/renderer/host.js';
import { editState } from './edit-state.js';
import { updateEntityInUI, resyncDesktopPinFromState } from './callbacks.js';

const { getDefaultTemperatureStep } = climateControls;

// The capabilities of a climate entity, with the default step for the unit Home Assistant uses.
function getClimateControlCapabilities(entity) {
  return climateControls.getClimateControlCapabilities(entity, {
    unit: state.UNIT_SYSTEM?.temperature,
  });
}

// Track all active long-press timers to cancel them when mode changes
const activePressTimers = new Set();

const desktopPinLightInteractionState = new Map();

const desktopPinControlInteractionState = new Map();

const { resolveDesktopPinProfile } = desktopPinSupport;

const { describeEntity, getEntityDomain } = entityActionsModule;

const sensorHistoryCache = new Map();

// Series for graphs that look back further than a day, keyed `${hours}|${entityId}`.
const graphRangeCache = new Map();

function isInteractionDebugEnabled() {
  return !!state.CONFIG?.ui?.enableInteractionDebugLogs;
}

function emitUiDebug(event, details = {}) {
  if (!isInteractionDebugEnabled()) return;

  try {
    const payload = {
      scope: 'ui',
      event,
      details: {
        timestamp: new Date().toISOString(),
        ...details,
      },
    };

    console.info('[UI DEBUG]', event, payload.details);
    Promise.resolve(getRendererHost().debugLog(payload)).catch(() => {
      /* no-op */
    });
  } catch {
    // no-op: debug logging must never break UI execution
  }
}

// Tile, Quick Access, pin and hotkey actions on an entity go through this runner
// (entity-actions.cjs), which knows what each kind of entity takes. What is drawn and said about
// it stays here. Not every call does yet: the light, fan, cover and climate dialogs send theirs
// through callServiceWithUiRollback, and helper, to-do and other one-off controls call
// websocket.callService directly.
const entityActions = entityActionsModule.createEntityActions({
  callService: (domain, service, data) => websocket.callService(domain, service, data),
  getEntity: (entityId) => state.STATES?.[entityId],
  getServices: () => (hasLiveServices() ? state.SERVICES : null),
  onChange: (entity) => {
    // A press of the power button wins over a pin's brightness drag that has not been sent.
    if (getEntityDomain(entity) === 'light') clearDesktopPinLightInteraction(entity.entity_id);
    updateEntityInUI(entity, { skipQueueReconcile: true });
    // Send the same optimistic reading and any rollback to every strip showing this tile.
    if (
      Object.values(state.CONFIG?.desktopStrips || {}).some((strip) =>
        strip.entityIds.includes(entity.entity_id)
      )
    ) {
      window.electronAPI
        ?.publishHaEntityUpdate?.(entity)
        ?.catch((error) => console.error('Desktop strip update failed', error));
    }
  },
  debug: emitUiDebug,
});

function entityName(entity) {
  return entity && entity.attributes ? utils.getEntityDisplayName(entity) : entity?.entity_id;
}

/**
 * Act on an entity: see run in entity-actions.cjs for the actions and what the promise says.
 * @returns {Promise<{ok: boolean, sent: boolean, result?: *, error?: Error, superseded?: boolean}>}
 */
function runEntityAction(entity, action, value, options) {
  if (!hasLiveState(entity?.entity_id)) return Promise.resolve({ ok: false, sent: false });
  const generation = ensureEntityCacheScope();
  const started = deviceSession();
  return entityActions.run(entity, action, value, {
    ...options,
    onError(error, affected) {
      if (generation !== entityCacheGeneration) return;
      handleServiceError(error, entityName(affected), started);
      if (started === deviceSession()) resyncDesktopPinFromState(affected?.entity_id);
    },
  });
}

function isEntityAvailable(entity) {
  return describeEntity(entity).available;
}

function getEntityCapabilities(entity) {
  return describeEntity(entity).capabilities;
}

// The media dialog's and tile's buttons are named after the runner's actions.
function canPerformMediaAction(entity, action) {
  if (!hasLiveState(entity?.entity_id)) return false;
  const { available, capabilities } = describeEntity(entity);
  const allowed = {
    play: capabilities.canPlay,
    pause: capabilities.canPause,
    previous_track: capabilities.canPreviousTrack,
    next_track: capabilities.canNextTrack,
    seek_relative: capabilities.canSeek && hasLiveServices() && canSeekMedia(entity),
    volume_set: capabilities.canSetVolume,
    volume_mute: capabilities.canMute,
  };
  return available && !!allowed[action];
}

function getTodoCapabilities(entity) {
  const { available, capabilities } = describeEntity(entity);
  const live = available && hasLiveState(entity?.entity_id);
  return {
    canAdd: live && !!capabilities.canAdd,
    canUpdate: live && !!capabilities.canUpdate,
  };
}

// The entity as it should be drawn: with an on/off change that Home Assistant has not confirmed yet.
function getEntityForDisplay(entity) {
  return entityActions.view(entity);
}

// Socket-level failures reach here as transport jargon ("WebSocket not connected"); say what they
// mean for the user instead. Home Assistant's own service errors are already readable.
const CONNECTION_SERVICE_ERRORS = new Set([
  'WebSocket not connected',
  'WebSocket not authenticated',
  'WebSocket connection closed',
  'WebSocket connection replaced',
  'Home Assistant connection lost',
]);

// A failure of the connection itself, as opposed to Home Assistant refusing the call.
function isConnectionServiceError(error) {
  return (
    CONNECTION_SERVICE_ERRORS.has(error?.message) || error?.message === 'WebSocket request timeout'
  );
}

function describeServiceErrorMessage(error) {
  const message = error?.message || '';
  if (message === 'WebSocket request timeout') return t('Home Assistant did not respond');
  if (CONNECTION_SERVICE_ERRORS.has(message)) return t('Not connected to Home Assistant');
  return message || t('Unknown error');
}

/**
 * Handle WebSocket service call errors with user feedback
 * @param {Error} error - The error that occurred
 * @param {string} entityName - Optional entity name for better error messages
 */
function handleServiceError(error, entityName = null, started = deviceSession()) {
  const errorMessage = describeServiceErrorMessage(error);
  const displayMessage = entityName
    ? t('Failed to control {{entityName}}: {{errorMessage}}', { entityName, errorMessage })
    : t('Service call failed: {{errorMessage}}', { errorMessage });

  // A control used during an outage is an expected outcome, not a fault in the widget.
  console[isConnectionServiceError(error) ? 'warn' : 'error'](
    'WebSocket service call failed:',
    error
  );
  emitUiDebug('service.error', {
    entityName: entityName || null,
    message: error?.message || 'Unknown error',
    code: error?.code || null,
    details: error?.details || null,
  });
  if (isConnectionServiceError(error)) showDeviceConnectionError(displayMessage, started);
  else dialogs.showToast(displayMessage, 'error', 4000);
}

function callServiceWithUiRollback(entity, domain, service, serviceData, rollback = null) {
  if (!hasLiveState(entity.entity_id)) return Promise.resolve({ ok: false });
  const started = deviceSession();
  return websocket
    .callService(domain, service, serviceData)
    .then((result) => ({ ok: started === deviceSession(), result }))
    .catch((error) => {
      if (started === deviceSession() && typeof rollback === 'function') {
        try {
          rollback();
        } catch (rollbackError) {
          console.error('Failed to roll back optimistic control state:', rollbackError);
        }
      }
      handleServiceError(error, utils.getEntityDisplayName(entity), started);
      return { ok: false, error };
    });
}

function serializeDesktopPinActionError(error, fallbackMessage = t('Desktop pin action failed')) {
  const message =
    typeof error?.message === 'string' && error.message.trim() ? error.message : fallbackMessage;
  const serialized = { message };

  if (error?.code) serialized.code = error.code;
  if (error?.details) serialized.details = error.details;

  return serialized;
}

function normalizeDesktopPinActionResult(result) {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    return { success: result.success !== false, ...result };
  }
  return { success: true, result };
}

function respondToDesktopPinActionRequest(requestId, response) {
  if (!requestId || !window?.electronAPI?.respondDesktopPinActionRequest) return;
  window.electronAPI.respondDesktopPinActionRequest(requestId, response).catch((error) => {
    console.error('Error sending desktop pin action response:', error);
  });
}

/**
 * Clear all active long-press timers
 * Called when reorganize mode changes to prevent inconsistent state
 */
function clearAllPressTimers() {
  activePressTimers.forEach((timer) => clearTimeout(timer));
  activePressTimers.clear();
}

function isPrimaryControlElement(el) {
  return Boolean(el && el.dataset && el.dataset.primaryCard === 'true');
}

function shouldBlockInteraction(el) {
  return editState.isReorganizeMode && !isPrimaryControlElement(el);
}

const todoItemsCacheByEntity = new Map();

const todoItemsPendingByEntity = new Map();

let entityCacheIdentity = null;

let entityCacheGeneration = 0;

const entityDetailClosers = new Set();

// Lets a dialog that closes itself programmatically unregister from entityDetailClosers too.
const entityDetailModalClosers = new WeakMap();

function ensureEntityCacheScope({ force = false } = {}) {
  const connection = state.CONFIG?.homeAssistant || {};
  const account =
    connection.authMethod === 'oauth'
      ? connection.oauthAuthorizationId || connection.token
      : connection.token;
  const identity = JSON.stringify([connection.url, connection.authMethod, account]);
  if (!force && identity === entityCacheIdentity) return entityCacheGeneration;
  entityCacheIdentity = identity;
  entityCacheGeneration += 1;
  sensorHistoryCache.clear();
  graphRangeCache.clear();
  todoItemsCacheByEntity.clear();
  todoItemsPendingByEntity.clear();
  entityActions.reset();
  [...desktopPinControlInteractionState.keys()].forEach(clearDesktopPinControlInteraction);
  [...desktopPinLightInteractionState.keys()].forEach(clearDesktopPinLightInteraction);
  closeAllEntityDetailDialogs();
  return entityCacheGeneration;
}

// A device dialog is built once, with its words in place, so after a language change it would go on
// speaking the old language until closed. The renderer closes them when the language changes.
function closeAllEntityDetailDialogs() {
  [...entityDetailClosers].forEach((close) => close());
}

function escapeHtmlAttribute(value) {
  return utils.escapeHtmlAttribute(value);
}

function hasEntityService(entity, serviceName) {
  const domain = getEntityDomain(entity?.entity_id);
  if (!domain || !serviceName) return false;
  // Only the main window asks Home Assistant for its services. A pin window has none, so a
  // vacuum's Start, Pause and Return come from the features it advertises instead.
  if (domain === 'vacuum' && !state.SERVICES?.vacuum) {
    const capabilities = getEntityCapabilities(entity);
    return !!{
      start: capabilities.canStart,
      turn_on: capabilities.canTurnOn,
      pause: capabilities.canPause,
      return_to_base: capabilities.canReturnHome,
      stop: capabilities.canStop,
      turn_off: capabilities.canTurnOff,
    }[serviceName];
  }
  return !!state.SERVICES?.[domain]?.[serviceName];
}

function callServiceWithResponse(domain, service, serviceData = {}) {
  if (typeof websocket.callServiceWithResponse === 'function') {
    return websocket.callServiceWithResponse(domain, service, serviceData);
  }
  return websocket.callService(domain, service, serviceData, { returnResponse: true });
}

// Some short words need a different translation per context ("Cool" as a colour temperature is not
// the HVAC mode). The context lives in the key; English, where the key is missing, shows the word.
function translateInContext(key, fallback) {
  const label = t(key);
  return label === key ? fallback : label;
}

// Capitalized, translated device state ("open" -> "Open"), from the shared state names.
function getLocalizedEntityStateLabel(value) {
  return formatStateName(value);
}

function getDeviceTileStateText(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const attributes = entity?.attributes || {};
  if (domain === 'light') {
    const brightness = Number(attributes.brightness);
    if (entity.state === 'on' && attributes.brightness != null && brightness >= 0) {
      return formatPercent(utils.brightnessToPercent(brightness));
    }
    return getLocalizedEntityStateLabel(entity.state);
  }
  const label = getLocalizedEntityStateLabel(entity?.state);
  const percent =
    domain === 'cover' && entity.state !== 'closed'
      ? attributes.current_position
      : domain === 'fan' && entity.state === 'on'
        ? attributes.percentage
        : null;
  // The percentage keeps its left-to-right order after an Arabic word, so it reads "70%" as a
  // light's brightness does, not "%70".
  return percent != null && Number.isFinite(Number(percent))
    ? `${label} ${isolateLtr(formatPercent(Math.round(Number(percent))))}`
    : label;
}

function getDesktopPinControlInteraction(entityId) {
  if (!entityId) return null;
  return desktopPinControlInteractionState.get(entityId) || null;
}

function clearDesktopPinControlInteraction(entityId) {
  const interaction = desktopPinControlInteractionState.get(entityId);
  if (!interaction) return;
  if (interaction.releaseTimer) {
    clearTimeout(interaction.releaseTimer);
  }
  desktopPinControlInteractionState.delete(entityId);
}

function clearDesktopPinLightInteraction(entityId) {
  const interaction = desktopPinLightInteractionState.get(entityId);
  if (!interaction) return;
  if (interaction.releaseTimer) {
    clearTimeout(interaction.releaseTimer);
  }
  desktopPinLightInteractionState.delete(entityId);
}

function parseMediaSeconds(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const numericValue = Number(trimmed);
  if (!isNaN(numericValue) && numericValue >= 0) {
    return numericValue;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((part) => /^\d+$/.test(part))) return null;

  const [hours, minutes, seconds] =
    parts.length === 3
      ? [Number(parts[0]), Number(parts[1]), Number(parts[2])]
      : [0, Number(parts[0]), Number(parts[1])];

  if (seconds > 59) return null;
  if (parts.length === 3 && minutes > 59) return null;

  return hours * 3600 + minutes * 60 + seconds;
}

function hasMediaSeekData(entity) {
  const attrs = entity?.attributes || {};
  const hasPosition = parseMediaSeconds(attrs.media_position) != null;
  const hasDuration = parseMediaSeconds(attrs.media_duration) != null;
  return hasPosition || hasDuration;
}

function canSeekMedia(entity) {
  if (!isEntityAvailable(entity)) return false;
  if (!entity?.entity_id?.startsWith('media_player.')) return false;
  if (!hasEntityService(entity, 'media_seek')) return false;
  if (!getEntityCapabilities(entity).canSeek) return false;
  return hasMediaSeekData(entity);
}

export {
  getDefaultTemperatureStep,
  getClimateControlCapabilities,
  activePressTimers,
  desktopPinLightInteractionState,
  desktopPinControlInteractionState,
  resolveDesktopPinProfile,
  describeEntity,
  getEntityDomain,
  sensorHistoryCache,
  graphRangeCache,
  emitUiDebug,
  entityActions,
  runEntityAction,
  isEntityAvailable,
  getEntityCapabilities,
  canPerformMediaAction,
  getTodoCapabilities,
  getEntityForDisplay,
  isConnectionServiceError,
  describeServiceErrorMessage,
  handleServiceError,
  callServiceWithUiRollback,
  serializeDesktopPinActionError,
  normalizeDesktopPinActionResult,
  respondToDesktopPinActionRequest,
  clearAllPressTimers,
  shouldBlockInteraction,
  todoItemsCacheByEntity,
  todoItemsPendingByEntity,
  entityDetailClosers,
  entityDetailModalClosers,
  ensureEntityCacheScope,
  closeAllEntityDetailDialogs,
  escapeHtmlAttribute,
  hasEntityService,
  callServiceWithResponse,
  translateInContext,
  getLocalizedEntityStateLabel,
  getDeviceTileStateText,
  getDesktopPinControlInteraction,
  clearDesktopPinControlInteraction,
  clearDesktopPinLightInteraction,
  parseMediaSeconds,
  hasMediaSeekData,
  canSeekMedia,
};
