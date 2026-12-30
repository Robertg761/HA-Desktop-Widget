import { MANUAL_PAGE_GRACE_MS, nextPage } from './page-rules.js';
import state from './state.js';
import { bindQuickAdjust, syncQuickAdjust } from './quick-adjust.js';
import alertSnooze from './alert-snooze.js';
import { getScriptFields, getFieldInitialValue, buildScriptFieldData } from './script-fields.js';
import {
  getHelperActions,
  getHelperServiceData,
  getHelperFieldKind,
  getHelperDateTimeParts,
} from './helper-controls.js';
import { mountSensorHistoryDetail, summarizeHistory } from './sensor-history-detail.js';
import { openEntityTimelineModal } from './entity-timeline.js';
import { dashboardSnapshot } from './dashboard-history.js';
import configStore from './config-store.js';
import {
  PAGE_CONTROL_DOMAINS,
  STARTER_PAGE_SIZE,
  entitiesForArea,
  entityAreaIds,
  loadOptionalPageSources,
  loadRoomRegistry,
  orderForPage,
  pickerRowDescriber,
  planStarter,
  selectableEntityIds,
  starterPageEntityIds,
  starterQuickPicks,
  waitForRoomConnection,
} from './room-dashboard.js';
import {
  describeDynamicPageSource,
  entitiesForFloor,
  entitiesForLabel,
  isDynamicPage,
  resolveDynamicPageEntities,
} from './dynamic-pages.js';
import * as utils from './utils.js';
import websocket from './websocket.js';
import {
  deviceSession,
  hasLiveServices,
  hasLiveState,
  showDeviceConnection,
  showDeviceConnectionError,
  subscribeDeviceConnection,
} from './device-connection.js';
import * as cameraOptions from './camera-options.js';
import {
  applyUpdateEvent,
  describeUpdateState,
  getUpdateState,
  subscribeToUpdateState,
} from './update-status.js';
import * as uiUtils from './ui-utils.js';
import * as dialogs from './dialogs.js';
import { getTileColorStyle, hexToRgb, miredsToKelvin } from './color-math.js';
import {
  formatDate,
  formatNumber,
  getFormatLocale,
  getLocaleState,
  isolateLtr,
  t,
  translateDocument,
} from './i18n.js';
import {
  compareNames,
  formatClockDateTime,
  formatClockTime,
  formatDayAndTime,
  formatDayLabel,
  formatKelvin,
  formatList,
  formatMeasurement,
  formatNumberEntityValue,
  formatPercent,
  formatReadingNumber,
  formatStateName,
  formatTemperature,
  getClimateTemperature,
  getClockDateOptions,
  getClockFaceTimeOptions,
  getSensorReading,
  HVAC_MODE_NAMES,
  joinUnit,
  parseNumericState,
  titleCase,
} from './format.js';
import { applyCloseButtonIcons, setIconContent } from './icons.js';
import {
  createWeatherIcon,
  getWeatherConditionLabel,
  normalizeWeatherCondition,
  renderWeatherIcon,
} from './weather-icons.js';
import {
  computeDailyTemperatureBounds,
  formatDailyDateLabel,
  formatForecastPrecipitation,
  formatForecastPrecipitationProbability,
  formatForecastTemperature,
  formatForecastWindSpeed,
  formatHourlyTimeLabel,
  resolveWeatherUnits,
  subscribeWeatherForecasts,
} from './weather-forecast.js';
import {
  createLineIcon,
  entityIconMarkup,
  getEntityIconDescriptor,
  getEntityLineIconName,
  lineIconMarkup,
  renderEntityIcon,
  setLineIconContent,
} from './entity-icons.js';
import {
  animateEnter,
  animateLayoutChange,
  captureLayout,
  isLeaving,
  prefersReducedMotion,
  pulse,
  syncSlidingIndicator,
} from './motion.js';
import { normalizePrimaryCards, PRIMARY_CARD_ENERGY, PRIMARY_CARD_NONE } from './primary-cards.js';
import { getEnergyCardRows, hasEnergyCardEntities, normalizeEnergyCard } from './energy-card.js';
import { appendHistoryPoint, buildSparklinePoints, compactHistorySeries } from './sparklines.js';
import {
  SENSOR_TILE_CHART_OPTIONS,
  buildGaugeArc,
  clampGaugeFraction,
  formatGaugeBoundLabel,
  normalizeGaugeBound,
  normalizeSensorTileChartType,
  resolveGaugeRange,
} from './sensor-gauge.js';
import trayEntitySupport from './tray-entities.cjs';
import desktopPinSupport from './desktop-pin-support.cjs';
import entityActionsModule from './entity-actions.cjs';
import accelerators from './accelerators.cjs';
import climateControls from './climate-controls.cjs';
import pageNameRules from './page-names.cjs';
import {
  RIGHT_NOW_PAGE_ID,
  buildRightNowPage,
  classifyRightNowEntity,
  findRightNowAlarms,
  getRightNowTurnOffIds,
  isRightNowPageEnabled,
  mergeLingeringIds,
} from './right-now.js';
import entityHotkeys from './entity-hotkeys.cjs';
import { DEV_CLIMATE_DEMO_ENTITY_ID, isClimateDemoOverlayConfig } from '@dev-climate-demo';
import {
  addEntityToQuickAccessView,
  addQuickAccessView,
  deleteQuickAccessView,
  getActiveQuickAccessTab,
  getQuickAccessStripOrder,
  getRightNowPageIndex,
  moveQuickAccessStripItem,
  moveQuickAccessView,
  moveTileToQuickAccessView,
  normalizePageSource,
  normalizeQuickAccessConfig,
  removeEntityFromQuickAccessView,
  renameQuickAccessView,
  reorderQuickAccessView,
  RIGHT_NOW_STRIP_ID,
  setActiveQuickAccessView,
  setQuickAccessViewSource,
} from './quick-access-tabs.js';
import {
  QUICK_ACCESS_TAB_EDGE_INSET,
  getFittedSensorValueFontSize,
  getNextQuickAccessFocusIndex,
  getNextQuickAccessFocusIndexByLayout,
  getQuickAccessTabOverflow,
  getQuickAccessTabRevealDelta,
  getQuickAccessTabWheelDelta,
  watchSensorValueFitInputs,
} from './quick-access-ui-helpers.js';
import {
  bindTabListKeyboard,
  getNextTabIndex,
  getTextDirection,
  syncRovingTabIndex,
} from './tab-navigation.js';
import { duplicateQuickAccessView } from './page-duplication.js';
import { releasePageUrl } from './update-thanks.js';
import { createPressConfirmation, preventRepeatedEnter } from './press-confirmation.js';
import { getRendererHost } from '@hadw/renderer/host.js';
import {
  attachOpenInHomeAssistantHeaderButton,
  openEntityInHomeAssistant,
  openHomeAssistantDashboard,
} from './ha-open-link.js';
import {
  COMPARISON_GRAPH_HOURS_OPTIONS,
  COMPARISON_GRAPH_SPAN_OPTIONS,
  MAX_COMPARISON_GRAPH_SERIES,
  addComparisonGraph,
  normalizeComparisonGraphHours,
  normalizeComparisonGraphSpan,
  sliceSeriesToWindow,
  buildTimeSeriesPoints,
  computeTimeDomain,
  computeValueDomainsByUnit,
  findSampleAtOrBefore,
  splitSeriesAtWindow,
  toFiniteNumber,
  getComparisonGraph,
  getComparisonGraphEntityIds,
  getGraphSeriesAttribute,
  getSeriesColorSlot,
  groupSeriesByUnit,
  isComparisonGraphId,
  isGraphableEntity,
  normalizeComparisonGraphsConfig,
  readGraphSeriesUnit,
  readGraphSeriesValue,
  removeComparisonGraph,
  updateComparisonGraph,
} from './comparison-graphs.js';
import {
  fetchLongTermStatistics,
  getStatisticsPeriod,
  statisticsToSeries,
} from './sensor-statistics.js';
import Sortable from 'sortablejs';

const { getDefaultTemperatureStep } = climateControls;

// The capabilities of a climate entity, with the default step for the unit Home Assistant uses.
function getClimateControlCapabilities(entity) {
  return climateControls.getClimateControlCapabilities(entity, {
    unit: state.UNIT_SYSTEM?.temperature,
  });
}

let isReorganizeMode = false;
// Set when a drag in the current reorganize session actually changed a page's order.
let quickAccessOrderChanged = false;
// Track all active long-press timers to cancel them when mode changes
const activePressTimers = new Set();
const failedMediaArtworkRetryAtByUrl = new Map();
const desktopPinLightInteractionState = new Map();
const desktopPinControlInteractionState = new Map();
const desktopPinSceneMinSyncState = new Map();
const MEDIA_ARTWORK_RETRY_DELAY_MS = 30000;
const LIGHT_COLOR_MODES = new Set(['rgb', 'rgbw', 'rgbww', 'hs', 'xy']);
// The colours the light dialog offers, each with the name a screen reader and a tooltip use; a hex
// code is not something anyone can hear. The names are translated where they are read.
const LIGHT_COLOR_PRESETS = [
  { hex: '#FFB347', name: 'Amber' },
  { hex: '#FFD966', name: 'Yellow' },
  { hex: '#FFFFFF', name: 'White' },
  { hex: '#9FD8FF', name: 'Sky blue' },
  { hex: '#7C83FF', name: 'Indigo' },
  { hex: '#FF6B9D', name: 'Pink' },
];
const DESKTOP_PIN_SCENE_BASE_MIN_BOUNDS = { width: 97, height: 83 };
const DESKTOP_PIN_SCENE_DEFAULT_BOUNDS = { width: 168, height: 148 };
const QUICK_ACCESS_TILE_VALUE_SIZE_OPTIONS = new Set([
  'auto',
  'small',
  'normal',
  'large',
  'extra-large',
]);
const QUICK_ACCESS_TILE_VALUE_SIZE_LABELS = [
  { value: 'auto', label: 'Auto (default)' },
  { value: 'small', label: 'Small' },
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
  { value: 'extra-large', label: 'Extra large' },
];
const TODO_ITEMS_CACHE_TTL_MS = 2 * 60 * 1000;
const TODO_ITEMS_REFRESH_THROTTLE_MS = 30 * 1000;
const SENSOR_HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000;
const SENSOR_HISTORY_REFRESH_THROTTLE_MS = 5 * 60 * 1000;
const SENSOR_SPARKLINE_SVG_NS = 'http://www.w3.org/2000/svg';
const SENSOR_TILE_SPARKLINE_WIDTH = 96;
const SENSOR_TILE_SPARKLINE_HEIGHT = 24;
// A near-square box so the arc, not the tile width, sets the dial size and the reading fits inside it.
const SENSOR_TILE_GAUGE_WIDTH = 80;
const SENSOR_TILE_GAUGE_HEIGHT = 32;
const SENSOR_TILE_GAUGE_STROKE_WIDTH = 6;
const SENSOR_DETAIL_SPARKLINE_WIDTH = 420;
const SENSOR_DETAIL_SPARKLINE_HEIGHT = 120;
const COMPARISON_GRAPH_WIDTH = 260;
const COMPARISON_GRAPH_HEIGHT = 90;
// The plot is inset so 2px strokes and the end-dot rings aren't clipped by the viewBox edge.
const COMPARISON_GRAPH_INSET = 4;
// The hover tooltip keeps this far from the pointer, and its series names never shrink below this.
const COMPARISON_GRAPH_TOOLTIP_GAP = 14;
const COMPARISON_GRAPH_TOOLTIP_NAME_MIN_WIDTH = 48;
const COMPARISON_GRAPH_REDRAW_INTERVAL_MS = 250;
// How often a sensor dialog's value is spoken to a screen reader, whatever its update rate.
const SENSOR_ANNOUNCE_INTERVAL_MS = 8000;
const DESKTOP_PIN_CLIMATE_MODE_PRIORITY = [
  'off',
  'heat',
  'cool',
  'auto',
  'heat_cool',
  'fan_only',
  'dry',
  'eco',
];
// The HVAC modes are named from the shared state table, so a pin, the climate dialog, the palette
// and an alert call one mode the same thing.
const DESKTOP_PIN_CLIMATE_MODE_LABELS = {
  ...HVAC_MODE_NAMES,
  eco: 'Eco',
};
// Labels for Home Assistant's standard HVAC, fan and preset modes in the climate dialog, translated
// where they are shown. Modes outside this list are integration-specific and shown as reported.
const CLIMATE_OPTION_LABELS = {
  ...HVAC_MODE_NAMES,
  on: 'On',
  low: 'Low',
  medium: 'Medium',
  middle: 'Middle',
  high: 'High',
  focus: 'Focus',
  diffuse: 'Diffuse',
  none: 'None',
  eco: 'Eco',
  away: 'Away',
  boost: 'Boost',
  comfort: 'Comfort',
  home: 'Home',
  sleep: 'Sleep',
  activity: 'Activity',
  vertical: 'Vertical',
  horizontal: 'Horizontal',
  both: 'Both',
};
const DESKTOP_PIN_LIGHT_PRESETS = [25, 50, 75, 100];
const DESKTOP_PIN_FAN_PRESETS_FULL = [
  { value: 0, label: 'Off' },
  { value: 33, label: 'Low' },
  { value: 66, label: 'Mid' },
  { value: 100, label: 'High' },
];
const DESKTOP_PIN_FAN_PRESETS_TIGHT = [
  { value: 0, label: 'Off' },
  { value: 66, label: 'Mid' },
  { value: 100, label: 'High' },
];
const { resolveDesktopPinProfile } = desktopPinSupport;
const { describeEntity, getEntityDomain } = entityActionsModule;
const sensorHistoryCache = new Map();
// Series for graphs that look back further than a day, keyed `${hours}|${entityId}`.
const graphRangeCache = new Map();

function pruneExpiredArtworkRetryEntries(now = Date.now()) {
  failedMediaArtworkRetryAtByUrl.forEach((retryAt, key) => {
    if (!retryAt || retryAt <= now) {
      failedMediaArtworkRetryAtByUrl.delete(key);
    }
  });
}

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

subscribeDeviceConnection(({ connection, entityId }) => {
  if (connection || entityId) {
    document.querySelectorAll('#quick-controls .control-item').forEach((tile) => {
      if (!entityId || tile.dataset.entityId === entityId) syncQuickAdjust(tile);
    });
  }
  if (!connection) return;
  if (!hasLiveState()) {
    entityActions.cancelPending();
    todoItemsPendingByEntity.clear();
  }
  // Losing the connection changes which devices can be switched off without changing any state.
  if (isRightNowPageShowing()) syncRightNowTurnOffButton();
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
  return isReorganizeMode && !isPrimaryControlElement(el);
}

let sortableInstance = null; // SortableJS instance for reorganize mode
let pageSortableInstance = null; // The same for the page tabs, while reorganizing
let quickAccessViewIdCounter = 0;
let quickAccessRovingIndex = 0;
let dialogModalIdCounter = 0;

const visibleEntityIds = new Set();
let isTimeCardVisible = false;
let hasVisibleTimerEntities = false;
let isMediaTileVisible = false;
let lastMediaTileRenderSignature = '';
let lastMediaTileArtworkSrc = '';

let weatherCardTemplate = null;
let timeCardTemplate = null;
const todoItemsCacheByEntity = new Map();
const todoItemsPendingByEntity = new Map();
let entityCacheIdentity = null;
let entityCacheGeneration = 0;
const entityDetailClosers = new Set();
// One entity can render as a primary card, a Quick Access tile and a pin at once, so readout IDs
// belong to the tile element rather than the entity.
const tileStateReadoutIds = new WeakMap();
let tileStateReadoutCount = 0;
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

const WEATHER_UNAVAILABLE_STATES = new Set(['unknown', 'unavailable']);

function generateQuickAccessViewId() {
  quickAccessViewIdCounter += 1;
  const randomPart = Math.random().toString(36).slice(2, 8);
  return `view-${Date.now().toString(36)}-${quickAccessViewIdCounter}-${randomPart}`;
}

function cloneConfigSnapshot(config = state.CONFIG) {
  return JSON.parse(JSON.stringify(config || {}));
}

// `restorePoint` says how the layout this replaces is kept for Restore dashboard (see
// rememberDashboard); an ordinary edit leaves it out.
function persistAuthoritativeConfig(nextConfig, restorePoint) {
  return configStore.update(nextConfig, { history: restorePoint || true });
}

async function persistAuthoritativeEntityIdReplacement(oldEntityId, newEntityId) {
  const host = getRendererHost();
  if (!host.canPersistConfig || typeof host.replaceConfigEntityId !== 'function') {
    throw new Error(t('Configuration updates are unavailable on this build.'));
  }
  try {
    const result = await host.replaceConfigEntityId(oldEntityId, newEntityId);
    const config = configStore.adopt(result?.config);
    return { changed: result?.changed === true, config };
  } catch (error) {
    const recoveredConfig = error?.result?.config;
    if (recoveredConfig?.homeAssistant) configStore.adopt(recoveredConfig);
    throw error;
  }
}

function showConfigPersistenceError(error) {
  const message = t('Error: {{error}}', {
    error: error?.message || t('Unknown error'),
  });
  dialogs.showToast(message, 'error', 4000);
}

function isQuickAccessManageModalOpen() {
  const modal = document.getElementById('quick-controls-modal');
  return !!modal && !modal.classList.contains('hidden') && modal.style.display !== 'none';
}

function renderQuickAccessConfigState() {
  renderQuickControls();
  // The manage list holds a row for every entity in the install, so rebuilding it on each page
  // switch is the most expensive part of the render. It is rebuilt again when the dialog opens.
  if (isQuickAccessManageModalOpen()) populateQuickControlsList({ resetSearch: false });
}

function buildQuickAccessConfigPatch(config) {
  return {
    ...(Array.isArray(config?.pageRules)
      ? { pageRules: cloneConfigSnapshot(config.pageRules) }
      : {}),
    customTabs: cloneConfigSnapshot(config?.customTabs || []),
    // Null, not left out, so moving Right now back to the end reaches main too.
    rightNowPageAfter:
      typeof config?.rightNowPageAfter === 'string' ? config.rightNowPageAfter : null,
    activeTabId: config?.activeTabId,
    favoriteEntities: [...(config?.favoriteEntities || [])],
    comparisonGraphs: cloneConfigSnapshot(config?.comparisonGraphs || []),
  };
}

// The layout as the host stores it, for telling whether a save changed it. A page nobody named is
// drawn with its name in the language and a marker, and comes back from the host unnamed: the same
// layout, not one to draw again.
function getStoredQuickAccessLayout(config) {
  const patch = buildQuickAccessConfigPatch(config);
  return JSON.stringify({ ...patch, customTabs: pageNameRules.toStoredPages(patch.customTabs) });
}

// Quick Access saves waiting for main. Duplicate page and Undo/Restore dashboard wait for these,
// which they would build on, but not for other config writes (a collapsed section, a colour).
let pendingQuickAccessWrites = 0;

// Holds a Quick Access layout at once and saves it. Main is sent only the Quick Access keys, so an
// older snapshot of the rest of the config cannot undo a change made elsewhere meanwhile.
function persistQuickAccessConfig(nextConfig, { rollbackOnFailure = true } = {}) {
  const pending = configStore.update(buildQuickAccessConfigPatch(nextConfig), {
    optimistic: true,
    rollbackOnFailure,
    history: true,
  });
  pendingQuickAccessWrites += 1;
  const settled = () => {
    pendingQuickAccessWrites -= 1;
  };
  pending.then(settled, settled);
  const rendered = getStoredQuickAccessLayout(state.CONFIG);
  return pending.then(
    (config) => {
      const isCurrent = config === state.CONFIG;
      // The optimistic render already drew this layout; only redraw when the host changed it.
      if (isCurrent && getStoredQuickAccessLayout(config) !== rendered) {
        renderQuickAccessConfigState();
      }
      return { success: true, config, isCurrent };
    },
    (error) => {
      console.error('Failed to persist Quick Access configuration:', error);
      const isCurrent = error?.superseded !== true;
      if (isCurrent) {
        if (rollbackOnFailure) renderQuickAccessConfigState();
        showConfigPersistenceError(error);
      }
      return { success: false, error, isCurrent };
    }
  );
}

function ensureQuickAccessConfig() {
  const normalized = normalizeQuickAccessConfig(state.CONFIG || {}, { withChanged: true });
  if (!state.CONFIG || normalized.changed) {
    void persistQuickAccessConfig(normalized.config, {
      // Keep the valid in-memory normalization if an automatic migration cannot
      // be written; the app can retry it later without restoring malformed state.
      rollbackOnFailure: false,
    });
  }
  return normalized.config;
}

function setQuickAccessConfig(nextConfig, options = {}) {
  const normalized = normalizeQuickAccessConfig(nextConfig || {});
  // A change that picks another page (adding one, deleting the one chosen) shows that page.
  if (normalized.activeTabId !== state.CONFIG?.activeTabId) rightNowSelected = false;
  const persistence = persistQuickAccessConfig(normalized);
  if (options.render !== false) {
    renderQuickAccessConfigState();
  }
  return persistence;
}

// --- Right now page ---
// A page nobody builds: what is on, open, running, low on battery or offline, worked out from the
// live states each time it is drawn (see right-now.js). It is not stored with the pages, and being
// on it is not saved either: the widget opens on the person's own page.
let rightNowSelected = false;
// Home Assistant's entity registry, read the first time the page is shown, for hidden entities,
// a device's own settings and one entry per offline device. The page works from states alone
// until it arrives, or if it cannot be read.
let rightNowRegistry = null;
let rightNowRegistryRequest = null;
// What the page last drew, and when each tile that has since left it goes.
let rightNowShownIds = [];
let rightNowPage = null;
const rightNowLingerUntil = new Map();
let rightNowLingerTimer = null;
let rightNowRefreshTimer = null;
// Alarms going off, shared by the page strip and the fixed header.
let rightNowAlarmCount = 0;
let rightNowAlarmTimer = null;
let rightNowAlarmObserver = null;
// Long enough to see the switch-off land and to switch it back on.
const RIGHT_NOW_LINGER_MS = 5000;
const RIGHT_NOW_REFRESH_DELAY_MS = 150;

function isRightNowPageShowing(config = state.CONFIG) {
  return rightNowSelected && isRightNowPageEnabled(config) && !isReorganizeMode;
}

function loadRightNowRegistry() {
  if (rightNowRegistry || rightNowRegistryRequest || !websocket.isConnected?.()) return;
  rightNowRegistryRequest = loadRoomRegistry(websocket)
    .then((registry) => {
      rightNowRegistry = registry;
      if (isRightNowPageShowing()) renderQuickControls();
      // A hidden or disabled alarm leaves the dot too, once the registry says so.
      syncRightNowAlarmDot();
    })
    .catch((error) => {
      console.warn('[UI] Right now page is using states only:', error?.message || error);
    })
    .finally(() => {
      rightNowRegistryRequest = null;
    });
}

/** A renamed, hidden or re-assigned entity: the registry is read again when next needed. */
function invalidateRightNowRegistry() {
  rightNowRegistry = null;
  if (isRightNowPageShowing() || rightNowAlarmCount > 0) loadRightNowRegistry();
}

function computeRightNowPage() {
  return buildRightNowPage(state.STATES, rightNowRegistry, {
    getName: (entity) => utils.getEntityDisplayName(entity),
    batteryThreshold: state.CONFIG?.ui?.rightNowBatteryThreshold,
    hiddenEntities: state.CONFIG?.rightNowHiddenEntities,
    includeSwitches: state.CONFIG?.ui?.rightNowIncludeSwitches === true,
    includeUpdates: state.CONFIG?.ui?.rightNowIncludeUpdates !== false,
  });
}

async function hideEntityFromRightNow(entityId) {
  const normalizedId = typeof entityId === 'string' ? entityId.trim() : '';
  if (!normalizedId) return false;
  const current = Array.isArray(state.CONFIG?.rightNowHiddenEntities)
    ? state.CONFIG.rightNowHiddenEntities
    : [];
  if (current.includes(normalizedId)) return true;
  const nextHidden = [...current, normalizedId];
  const nextConfig = {
    ...(state.CONFIG || {}),
    rightNowHiddenEntities: nextHidden,
  };
  try {
    await configStore.update(nextConfig, { optimistic: true });
    rightNowLingerUntil.delete(normalizedId);
    if (isRightNowPageShowing()) renderQuickControls();
    dialogs.showToast(
      t('Hidden from Right now. Restore it in Settings > Dashboard.'),
      'info',
      4000
    );
    return true;
  } catch (error) {
    console.error('Failed to hide entity from Right now:', error);
    return false;
  }
}

function scheduleRightNowLingerExpiry(expiry, now) {
  if (rightNowLingerTimer) clearTimeout(rightNowLingerTimer);
  rightNowLingerTimer = null;
  if (expiry === null) return;
  rightNowLingerTimer = setTimeout(
    () => {
      rightNowLingerTimer = null;
      if (isRightNowPageShowing()) renderQuickControls();
    },
    Math.max(0, expiry - now) + 20
  );
}

function getRightNowEntityIds() {
  const page = computeRightNowPage();
  const now = Date.now();
  const current = new Set(page.entityIds);
  rightNowShownIds.forEach((id) => {
    if (!current.has(id) && !rightNowLingerUntil.has(id)) {
      rightNowLingerUntil.set(id, now + RIGHT_NOW_LINGER_MS);
    }
  });
  rightNowLingerUntil.forEach((until, id) => {
    if (current.has(id) || until <= now) rightNowLingerUntil.delete(id);
  });
  const merged = mergeLingeringIds(rightNowShownIds, page.entityIds, rightNowLingerUntil, now);
  scheduleRightNowLingerExpiry(merged.nextExpiry, now);
  rightNowPage = page;
  rightNowShownIds = merged.entityIds;
  return merged.entityIds;
}

/**
 * Live state changes, from the renderer. The page is drawn again only when what belongs on it
 * changed: a tile that stays is kept up to date like any other.
 */
function refreshRightNowPage(changedEntityIds = []) {
  scheduleRightNowAlarmDotSync(changedEntityIds);
  if (!isRightNowPageShowing() || !changedEntityIds.length) return;
  // While tile changes are batched, the button must drop anything that went off or offline.
  // New targets join it once the page shows them.
  if (changedEntityIds.some((id) => rightNowPage?.groups.on.includes(id))) {
    syncRightNowTurnOffButton();
  }
  if (rightNowRefreshTimer) return;
  rightNowRefreshTimer = setTimeout(() => {
    rightNowRefreshTimer = null;
    if (!isRightNowPageShowing()) return;
    const next = computeRightNowPage();
    const drawn = rightNowShownIds.filter((id) => !rightNowLingerUntil.has(id));
    // A tile can move between groups, including Offline and Alarms, without changing position.
    const same =
      RIGHT_NOW_SUMMARY_GROUPS.every(
        ({ group }) => next.groups[group].length === rightNowPage?.groups[group].length
      ) &&
      next.entityIds.length === drawn.length &&
      next.entityIds.every((id, index) => id === drawn[index]);
    if (!same) renderQuickControls();
  }, RIGHT_NOW_REFRESH_DELAY_MS);
}

// Only these can raise or clear an alarm (see right-now.js).
function canChangeRightNowAlarms(entityId) {
  return (
    typeof entityId === 'string' &&
    (entityId.startsWith('binary_sensor.') || entityId.startsWith('alarm_control_panel.'))
  );
}

function scheduleRightNowAlarmDotSync(changedEntityIds = []) {
  if (rightNowAlarmTimer || !changedEntityIds.some(canChangeRightNowAlarms)) return;
  rightNowAlarmTimer = setTimeout(() => {
    rightNowAlarmTimer = null;
    syncRightNowAlarmDot();
  }, RIGHT_NOW_REFRESH_DELAY_MS);
}

// Only an explicit press leaves the person's page. The strip itself can be above or below the
// window, even when Right now is already selected. Bring the tab and the alarms under it into view.
function openRightNowAlarms() {
  exitReorganizeMode();
  void switchQuickAccessPage(RIGHT_NOW_PAGE_ID);
  const tab = document.getElementById('quick-access-tab-right-now');
  tab?.focus({ preventScroll: true });
  tab?.scrollIntoView?.({ block: 'start', inline: 'nearest' });
}

function isRightNowAlarmDotVisible() {
  const dot = document.querySelector('.right-now-alarm-dot');
  const strip = dot?.closest('.quick-access-tab-scroll');
  if (!strip) return false;
  const box = dot.getBoundingClientRect();
  const view = strip.getBoundingClientRect();
  const panel = strip.closest('.widget-content')?.getBoundingClientRect();
  // A number under the strip's fade can be unreadable even when it fits inside the scroll box.
  // The two edges are physical in both reading directions, like getQuickAccessTabOverflow.
  const { overflow } = strip.dataset;
  const left = overflow === 'left' || overflow === 'both' ? QUICK_ACCESS_TAB_EDGE_INSET : 0;
  const right = overflow === 'right' || overflow === 'both' ? QUICK_ACCESS_TAB_EDGE_INSET : 0;
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.left >= Math.max(0, view.left + left) &&
    box.right <= Math.min(window.innerWidth, view.right - right) &&
    box.top >= Math.max(0, panel?.top ?? 0, view.top) &&
    box.bottom <= Math.min(window.innerHeight, panel?.bottom ?? window.innerHeight, view.bottom)
  );
}

function updateRightNowAlarmVisibility() {
  const action = document.getElementById('right-now-alarm-btn');
  // If the strip comes back into view, keep a focused shortcut until the person leaves it.
  if (!action || action === document.activeElement) return;
  action.classList.toggle('hidden', isRightNowAlarmDotVisible());
}

function syncRightNowAlarmButton(count, text) {
  const controls = document.querySelector('.header-controls');
  if (!controls) return;
  let action = document.getElementById('right-now-alarm-btn');
  if (!rightNowAlarmCount) {
    if (action === document.activeElement) {
      document.getElementById('command-palette-btn')?.focus({ preventScroll: true });
    }
    action?.remove();
    return;
  }
  if (!action) {
    action = document.createElement('button');
    action.type = 'button';
    action.id = 'right-now-alarm-btn';
    action.className = 'control-btn';
    action.setAttribute('aria-controls', 'quick-controls');
    action.append(createLineIcon('siren'), document.createElement('span'));
    action.addEventListener('click', openRightNowAlarms);
    action.addEventListener('blur', updateRightNowAlarmVisibility);
    controls.prepend(action);
  }
  const label = `${text}\n${t('Show the Right now page')}`;
  if (action.title !== label) {
    action.querySelector('span').textContent = count;
    action.title = label;
    action.setAttribute('aria-label', label);
  }
  updateRightNowAlarmVisibility();
}

async function announceRightNowAlarms(count, text) {
  const live = document.getElementById('right-now-alarm-live');
  if (!live) return;
  // The first registry read can remove hidden sensors from the count. Give it one refresh
  // interval to settle before speaking, without holding up the visible alarm or waiting on a
  // slow connection. A newer count supersedes this one, including a clear before we spoke.
  if (count && !rightNowRegistry && rightNowRegistryRequest) {
    await Promise.race([
      rightNowRegistryRequest,
      new Promise((resolve) => setTimeout(resolve, RIGHT_NOW_REFRESH_DELAY_MS)),
    ]);
  }
  if (count !== rightNowAlarmCount || (!count && !live.textContent) || live.textContent === text)
    return;
  live.textContent = text;
}

/** The dot and its shortcut count exactly the alarms the page lists. See ADR 0003. */
function syncRightNowAlarmDot() {
  const previous = rightNowAlarmCount;
  const enabled = isRightNowPageEnabled(state.CONFIG);
  rightNowAlarmCount = enabled ? findRightNowAlarms(state.STATES, rightNowRegistry).length : 0;
  if (!previous && !rightNowAlarmCount) return;
  // Read once an alarm is seen, so a hidden or disabled one does not keep the dot lit.
  if (rightNowAlarmCount > 0) loadRightNowRegistry();
  const count = formatNumber(rightNowAlarmCount);
  const text = t('Alarms going off: {{count}}', { count });
  if (previous !== rightNowAlarmCount) {
    void announceRightNowAlarms(rightNowAlarmCount, enabled ? text : '');
  }

  // In Reorganize mode the page can only be moved. Keep its drag hint and use the header alone.
  const button = document.querySelector('.right-now-tab-link[role="tab"]');
  let dot = button?.querySelector('.right-now-alarm-dot');
  button?.classList.toggle('has-alarms', rightNowAlarmCount > 0);
  if (!rightNowAlarmCount || !button) {
    rightNowAlarmObserver?.disconnect();
    dot?.remove();
    if (button) button.title = t('What is on, open or needs attention right now');
    syncRightNowAlarmButton(count, text);
    return;
  }
  if (!dot) {
    dot = document.createElement('span');
    dot.className = 'right-now-alarm-dot';
    const value = document.createElement('span');
    value.className = 'right-now-alarm-dot-count';
    value.setAttribute('aria-hidden', 'true');
    const spoken = document.createElement('span');
    spoken.className = 'sr-only';
    dot.append(value, spoken);
    button.appendChild(dot);
    // The whole strip can leave the viewport on a vertical scroll or a change above it. Follow
    // the new dot after each rebuild, releasing the one on the previous strip.
    if (typeof IntersectionObserver === 'function') {
      rightNowAlarmObserver ??= new IntersectionObserver(updateRightNowAlarmVisibility, {
        threshold: 1,
      });
      rightNowAlarmObserver.disconnect();
      rightNowAlarmObserver.observe(dot);
    }
  }
  if (button.title !== text) {
    dot.querySelector('.right-now-alarm-dot-count').textContent = count;
    dot.querySelector('.sr-only').textContent = text;
    button.title = text;
  }
  syncRightNowAlarmButton(count, text);
}

function notifyRightNowPageChanged() {
  window.dispatchEvent(new CustomEvent('quick-access-right-now-changed'));
}

function showRightNowPage() {
  if (!isRightNowPageEnabled(state.CONFIG) || isReorganizeMode) return { success: false };
  if (rightNowSelected) return { success: true, unchanged: true };
  rightNowSelected = true;
  rightNowPage = null;
  rightNowShownIds = [];
  rightNowLingerUntil.clear();
  loadRightNowRegistry();
  renderQuickAccessConfigState();
  notifyRightNowPageChanged();
  return { success: true };
}

/** Back to the person's own page, for whatever edits it: reorganizing, adding tiles. */
function leaveRightNowPage({ render = true } = {}) {
  if (!rightNowSelected) return false;
  rightNowSelected = false;
  rightNowPage = null;
  rightNowShownIds = [];
  rightNowLingerUntil.clear();
  scheduleRightNowLingerExpiry(null, 0);
  if (render) {
    renderQuickAccessConfigState();
    notifyRightNowPageChanged();
  }
  return true;
}

function rightNowTurnOffLabel(ids) {
  const count = formatNumber(ids.length);
  const hasLights = ids.some((id) => getEntityDomain(id) === 'light');
  const hasFans = ids.some((id) => getEntityDomain(id) === 'fan');
  if (hasLights && hasFans) return t('Turn off lights and fans ({{count}})', { count });
  if (hasLights) return t('Turn off lights ({{count}})', { count });
  return t('Turn off fans ({{count}})', { count });
}

// Keep the same button and its focus as targets change. Its text is also its accessible name.
// Return the ids behind that label for the click to act on.
function syncRightNowTurnOffButton(
  summary = document.getElementById('right-now-summary'),
  candidates = rightNowPage?.groups.on
) {
  if (!summary) return [];
  // Kept favorites can still read "on" before this connection has reported them.
  const ids = getRightNowTurnOffIds(state.STATES, candidates).filter(hasLiveState);
  let button = summary.querySelector('.right-now-all-off');
  // A single light or fan already has its own tile.
  if (ids.length < 2) {
    button?.remove();
    return [];
  }
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary btn-sm right-now-all-off';
    summary.appendChild(button);
  }
  button.onclick = () => void turnOffRightNowDevices(button, ids);
  const label = rightNowTurnOffLabel(ids);
  if (button.textContent !== label) button.textContent = label;
  return ids;
}

async function turnOffRightNowDevices(button, shownIds) {
  if (!button.isConnected) return;
  // A change between frames can remove a target, but cannot add one the label left out.
  const entities = syncRightNowTurnOffButton(button.parentElement, shownIds).map(
    (id) => state.STATES[id]
  );
  if (!entities.length) return;
  const reenable = dialogs.disableControlsKeepingFocus([button]);
  try {
    // Each through the action runner, as a tile click is: the tiles show off at once, and a
    // failure is reported there.
    await Promise.all(entities.map((entity) => runEntityAction(entity, 'turn_off')));
  } finally {
    reenable();
  }
}

const RIGHT_NOW_SUMMARY_GROUPS = [
  { group: 'alarms', label: 'Alarms', icon: 'siren' },
  { group: 'on', label: 'On', icon: 'lightbulb' },
  { group: 'media', label: 'Playing', icon: 'music' },
  { group: 'timers', label: 'Timers', icon: 'timer' },
  { group: 'open', label: 'Open', icon: 'door-open' },
  { group: 'unlocked', label: 'Unlocked', icon: 'lock-open' },
  { group: 'problems', label: 'Problems', icon: 'circle-x' },
  { group: 'battery', label: 'Low battery', icon: 'battery' },
  { group: 'updates', label: 'Updates', icon: 'refresh-cw' },
  { group: 'offline', label: 'Offline', icon: 'triangle-alert' },
];

// The line above the tiles: how many of each kind, and a way to switch off lights and fans. With
// nothing on the page it says so, in place of the tiles.
function syncRightNowSummary(container, showing) {
  let summary = document.getElementById('right-now-summary');
  if (!showing) {
    summary?.remove();
    container.classList.remove('right-now-page');
    return;
  }
  container.classList.add('right-now-page');
  if (!summary) {
    summary = document.createElement('div');
    summary.id = 'right-now-summary';
    summary.className = 'right-now-summary';
    container.before(summary);
  }
  const groups = rightNowPage?.groups || {};
  const total = rightNowPage?.entityIds?.length || 0;
  const signature = JSON.stringify([
    getLocaleState().activeLocale,
    getFormatLocale(),
    RIGHT_NOW_SUMMARY_GROUPS.map(({ group }) => groups[group]?.length || 0),
  ]);
  if (summary.dataset.signature === signature) {
    // The same On count can now be two fans in place of two lights.
    if (total) syncRightNowTurnOffButton(summary);
    return;
  }
  summary.dataset.signature = signature;
  summary.classList.toggle('is-empty', total === 0);

  if (total === 0) {
    const icon = document.createElement('span');
    icon.className = 'right-now-empty-icon';
    icon.setAttribute('aria-hidden', 'true');
    setLineIconContent(icon, 'circle-check');
    const title = document.createElement('p');
    title.className = 'right-now-empty-title';
    title.textContent = t('Nothing needs you right now');
    const message = document.createElement('p');
    message.className = 'right-now-empty-message';
    message.textContent = t(
      'Smoke and leak alarms, lights left on, open doors and windows, running timers, device problems, low batteries and offline devices show up here.'
    );
    summary.replaceChildren(icon, title, message);
    return;
  }

  const chips = document.createElement('ul');
  chips.className = 'right-now-chips';
  chips.setAttribute('aria-label', t('Right now'));
  RIGHT_NOW_SUMMARY_GROUPS.forEach(({ group, label, icon }) => {
    const count = groups[group]?.length || 0;
    if (!count) return;
    const chip = document.createElement('li');
    chip.className = 'right-now-chip';
    chip.dataset.group = group;
    const glyph = document.createElement('span');
    glyph.className = 'right-now-chip-icon';
    glyph.setAttribute('aria-hidden', 'true');
    setLineIconContent(glyph, icon);
    const value = document.createElement('span');
    value.className = 'right-now-chip-count';
    value.textContent = formatNumber(count);
    const text = document.createElement('span');
    text.className = 'right-now-chip-label';
    text.textContent = t(label);
    chip.append(glyph, value, text);
    chips.appendChild(chip);
  });
  const previousChips = summary.querySelector('.right-now-chips');
  if (previousChips) previousChips.replaceWith(chips);
  else summary.replaceChildren(chips);
  syncRightNowTurnOffButton(summary);
}

function formatDynamicPageSourceLabel(source) {
  const info = describeDynamicPageSource(source, {
    areas: state.AREAS,
    floors: state.FLOORS,
    labels: state.LABELS,
  });
  if (!info) return '';
  if (info.kind === 'floor') return t('Synced with floor: {{name}}', { name: info.name });
  if (info.kind === 'label') return t('Synced with label: {{name}}', { name: info.name });
  return t('Synced with area: {{name}}', { name: info.name });
}

function getResolvedQuickAccessTabEntityIds(tab, config = state.CONFIG) {
  if (!tab) return [];
  if (!isDynamicPage(tab)) return tab.entityIds || [];
  return resolveDynamicPageEntities(tab, {
    states: state.STATES,
    areas: state.AREAS,
    floors: state.FLOORS,
    labels: state.LABELS,
    entityRegistry: state.ENTITY_REGISTRY,
    deviceRegistry: state.DEVICE_REGISTRY,
    customEntityNames: config?.customEntityNames,
  });
}

function syncDynamicPageBanner(container, activeTab, showingRightNow, resolvedCount) {
  let banner = document.getElementById('dynamic-page-banner');
  if (showingRightNow || !isDynamicPage(activeTab)) {
    banner?.remove();
    container.classList.remove('dynamic-page');
    return;
  }
  container.classList.add('dynamic-page');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'dynamic-page-banner';
    banner.className = 'dynamic-page-banner';
    container.before(banner);
  }
  const sourceLabel = formatDynamicPageSourceLabel(activeTab.source);
  const isEmpty = resolvedCount === 0;
  const signature = JSON.stringify([
    getLocaleState?.().locale || '',
    activeTab.id,
    activeTab.source?.kind || '',
    activeTab.source?.id || '',
    sourceLabel,
    isReorganizeMode,
    isEmpty,
  ]);
  if (banner.dataset.signature === signature) return;
  banner.dataset.signature = signature;
  banner.classList.toggle('is-empty', isEmpty);

  const headerRow = document.createElement('div');
  headerRow.className = 'dynamic-page-banner-row';

  const badge = document.createElement('span');
  badge.className = 'dynamic-page-badge';
  const badgeIcon = document.createElement('span');
  badgeIcon.className = 'dynamic-page-badge-icon';
  badgeIcon.setAttribute('aria-hidden', 'true');
  setLineIconContent(badgeIcon, 'refresh-cw');
  const badgeText = document.createElement('span');
  badgeText.className = 'dynamic-page-badge-text';
  badgeText.dir = 'auto';
  badgeText.textContent = sourceLabel;
  badge.append(badgeIcon, badgeText);
  headerRow.appendChild(badge);

  if (isReorganizeMode) {
    const actions = document.createElement('div');
    actions.className = 'dynamic-page-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-sm dynamic-page-edit-btn';
    editBtn.textContent = t('Edit source');
    editBtn.addEventListener('click', () => showEditPageSourceModal(activeTab.id));

    const unlinkBtn = document.createElement('button');
    unlinkBtn.type = 'button';
    unlinkBtn.className = 'btn btn-secondary btn-sm dynamic-page-unlink-btn';
    unlinkBtn.textContent = t('Convert to manual');
    unlinkBtn.addEventListener('click', () => void convertDynamicPageToManual(activeTab.id));

    actions.append(editBtn, unlinkBtn);
    headerRow.appendChild(actions);
  }

  const children = [headerRow];
  if (isEmpty) {
    const emptyMessage = document.createElement('p');
    emptyMessage.className = 'dynamic-page-empty';
    emptyMessage.textContent = t('No matching entities found in Home Assistant.');
    children.push(emptyMessage);
  }
  banner.replaceChildren(...children);
}

function getActiveQuickAccessEntityIds() {
  const config = ensureQuickAccessConfig();
  // What the page drew; only a render works it out again (see getRightNowEntityIds).
  if (isRightNowPageShowing(config))
    return rightNowPage ? rightNowShownIds : getRightNowEntityIds();
  const entityIds = getResolvedQuickAccessTabEntityIds(getActiveQuickAccessTab(config), config);
  if (isClimateDemoOverlayConfig(config) && !entityIds.includes(DEV_CLIMATE_DEMO_ENTITY_ID)) {
    return [DEV_CLIMATE_DEMO_ENTITY_ID, ...entityIds];
  }
  return entityIds;
}

function isDevelopmentClimateOverlayEntity(entityId) {
  return entityId === DEV_CLIMATE_DEMO_ENTITY_ID && isClimateDemoOverlayConfig(state.CONFIG);
}

// Likely page names, offered as quick picks when adding a Quick Access page. The Starter offers the
// home's own rooms instead (starterQuickPicks).
const QUICK_ACCESS_PAGE_PRESETS = [
  'Living Room',
  'Bedroom',
  'Kitchen',
  'Office',
  'Bathroom',
  'Garage',
];

let manualPagePauseUntil = 0;

function applyPageRules() {
  const config = state.CONFIG;
  if (!config?.pageRules?.length || pendingQuickAccessWrites) return;
  const target = nextPage({
    rules: config.pageRules,
    states: state.STATES,
    pageIds: getQuickAccessPageStripIds(config),
    current: isRightNowPageShowing() ? RIGHT_NOW_PAGE_ID : config.activeTabId,
    now: Date.now(),
    pausedUntil: manualPagePauseUntil,
    blocked: isReorganizeMode || dialogs.hasOpenDialog(),
  });
  if (target) void switchQuickAccessPage(target, { automatic: true });
}

async function switchQuickAccessPage(tabId, { automatic = false } = {}) {
  if (!automatic) manualPagePauseUntil = Date.now() + MANUAL_PAGE_GRACE_MS;
  if (tabId === RIGHT_NOW_PAGE_ID) return showRightNowPage();
  // Choosing the page already shown changes nothing to save and nobody to tell. From the Right now
  // page, the page that was last chosen is shown again, also without a save.
  if (tabId === state.CONFIG?.activeTabId) {
    return leaveRightNowPage() ? { success: true } : { success: true, unchanged: true };
  }
  leaveRightNowPage({ render: false });
  const nextConfig = setActiveQuickAccessView(state.CONFIG, tabId);
  const result = await setQuickAccessConfig(nextConfig);
  if (result?.success !== false) {
    window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
  }
  return result;
}

// --- Quick Access page tabs ---
// The pages sit in a strip inside the bar (#quick-access-tabs). The bar is the pill, or the
// editing row; the strip is what scrolls, so the bar keeps its shape and the Add page button
// beside it can never be scrolled out of reach.

function getQuickAccessTabScroller(tabBar) {
  let scroller = tabBar.querySelector(':scope > .quick-access-tab-scroll');
  if (scroller) return scroller;

  scroller = document.createElement('div');
  scroller.className = 'quick-access-tab-scroll';
  tabBar.appendChild(scroller);
  bindQuickAccessTabScroller(scroller);
  return scroller;
}

// Tells the stylesheet which edges have more pages beyond them, so it can fade them.
function updateQuickAccessTabOverflow(scroller) {
  const { left, right } = getQuickAccessTabOverflow({
    scrollLeft: scroller.scrollLeft,
    scrollWidth: scroller.scrollWidth,
    clientWidth: scroller.clientWidth,
    direction: getTextDirection(scroller),
  });
  const overflow = left && right ? 'both' : left ? 'left' : right ? 'right' : '';
  if (overflow) scroller.dataset.overflow = overflow;
  else delete scroller.dataset.overflow;
  if (rightNowAlarmCount) updateRightNowAlarmVisibility();
}

// Scrolls the strip so the active page is fully in view. The strip is scrolled itself, never with
// scrollIntoView, which would also move the panel around it. While the strip has no layout (the
// window is hidden) there is nothing to measure; its resize observer calls this again once it has.
function revealActiveQuickAccessTab(scroller) {
  const active = scroller.querySelector('.quick-access-tab.active');
  if (!active || !scroller.clientWidth) return;

  const view = scroller.getBoundingClientRect();
  const box = active.getBoundingClientRect();
  const delta = getQuickAccessTabRevealDelta({
    itemLeft: box.left - view.left,
    itemRight: box.right - view.left,
    viewWidth: scroller.clientWidth,
    direction: getTextDirection(scroller),
  });
  if (delta) {
    // The first reveal (the window just opened) jumps; later ones glide, like the pill does.
    const behavior =
      scroller.dataset.revealed === 'true' && !prefersReducedMotion() ? 'smooth' : 'auto';
    const left = scroller.scrollLeft + delta;
    if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ left, behavior });
    else scroller.scrollLeft = left;
  }
  scroller.dataset.revealed = 'true';
}

function bindQuickAccessTabScroller(scroller) {
  // The arrows move focus along the pages and choose the one reached (not while reorganizing,
  // when the pages are buttons in a group). The switch rebuilds the bar, which puts focus back on
  // the button for the same page.
  bindTabListKeyboard(scroller, '.quick-access-tab-link');
  scroller.addEventListener('keydown', handleQuickAccessPageMoveKeydown);
  scroller.addEventListener('scroll', () => updateQuickAccessTabOverflow(scroller), {
    passive: true,
  });
  // A plain wheel only turns vertically, so it scrolls the row sideways. At either end it lets
  // go, and the panel behind scrolls as usual.
  scroller.addEventListener(
    'wheel',
    (event) => {
      const direction = getTextDirection(scroller);
      const delta = getQuickAccessTabWheelDelta(event, scroller.clientWidth, direction);
      if (!delta) return;
      const { left, right } = getQuickAccessTabOverflow({
        scrollLeft: scroller.scrollLeft,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        direction,
      });
      if (delta > 0 ? !right : !left) return;
      event.preventDefault();
      scroller.scrollLeft += delta;
    },
    { passive: false }
  );
  if (typeof ResizeObserver === 'function') {
    // A resized window or a wider label can push the active page out of view, and a strip drawn
    // while the window was hidden gets its first layout here.
    new ResizeObserver(() => {
      revealActiveQuickAccessTab(scroller);
      updateQuickAccessTabOverflow(scroller);
    }).observe(scroller);
  }
}

// Reorganize mode without a mouse: Alt and Left or Right move the page whose tab (or one of its
// buttons) has focus one place along, as they move a tile. The rebuild gives focus back.
function handleQuickAccessPageMoveKeydown(event) {
  if (!isReorganizeMode) return;
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  // In the field a page is renamed in, Option and an arrow move the caret a word on a Mac; the
  // field sits inside its tab, so without this the page moved and the rename ended.
  if (event.target?.matches?.('input, textarea, [contenteditable="true"]')) return;
  const tabId = event.target?.closest?.('.quick-access-tab')?.dataset.tab;
  const order = getQuickAccessPageStripIds(ensureQuickAccessConfig());
  const index = order.indexOf(tabId);
  if (index < 0) return;

  event.preventDefault();
  const forward =
    (event.key === 'ArrowRight') !== (getTextDirection(event.currentTarget) === 'rtl');
  moveQuickAccessPage(tabId, index + (forward ? 1 : -1));
}

// The ids along the page strip as drawn: the pages, with the Right now page at its place when it
// is on.
function getQuickAccessPageStripIds(config) {
  return isRightNowPageEnabled(config)
    ? getQuickAccessStripOrder(config).map((id) =>
        id === RIGHT_NOW_STRIP_ID ? RIGHT_NOW_PAGE_ID : id
      )
    : (config.customTabs || []).map((tab) => tab.id);
}

// Puts a page, or the Right now page, at another place along the page strip and says where it
// went. The page on screen stays the one on screen.
function moveQuickAccessPage(tabId, toIndex) {
  const config = ensureQuickAccessConfig();
  const nextConfig = isRightNowPageEnabled(config)
    ? moveQuickAccessStripItem(
        config,
        tabId === RIGHT_NOW_PAGE_ID ? RIGHT_NOW_STRIP_ID : tabId,
        toIndex
      )
    : moveQuickAccessView(config, tabId, toIndex);
  const before = getQuickAccessPageStripIds(config);
  const after = getQuickAccessPageStripIds(nextConfig);
  if (before.join('\n') === after.join('\n')) return null;
  const pending = setQuickAccessConfig(nextConfig);
  announceQuickAccessChange(
    t('Moved to position {{position}} of {{total}}', {
      position: formatNumber(after.indexOf(tabId) + 1),
      total: formatNumber(after.length),
    })
  );
  return pending;
}

// While reorganizing, the page tabs can be dragged along the strip. Sortable moves the tab on
// screen; the drop saves the order, and the rebuild that follows draws the pages as saved.
function syncQuickAccessPageSorting(scroller, reorganizing) {
  if (!reorganizing) {
    pageSortableInstance?.destroy();
    pageSortableInstance = null;
    return;
  }
  if (pageSortableInstance && pageSortableInstance.el === scroller) return;
  pageSortableInstance?.destroy();
  pageSortableInstance = Sortable.create(scroller, {
    animation: 150,
    direction: 'horizontal',
    draggable: '.quick-access-tab',
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    dragClass: 'sortable-drag',
    // The edit buttons and the rename field do their own work.
    filter: '.qa-tab-btn, .qa-tab-rename-input',
    preventOnFilter: false,
    onEnd: (event) => {
      const tabId = event.item?.dataset.tab;
      if (!tabId || event.oldDraggableIndex === event.newDraggableIndex) return;
      moveQuickAccessPage(tabId, event.newDraggableIndex);
    },
  });
}

// The buttons the bar rebuilds. Which one has focus is remembered so the rebuild can give it back
// to its twin; the rename field is not among them, as it ends by handing focus back itself.
const QUICK_ACCESS_TAB_CONTROLS = [
  'quick-access-tab-link',
  'qa-tab-rename',
  'qa-tab-sync',
  'qa-tab-duplicate',
  'qa-tab-delete',
];

function getFocusedQuickAccessTabControl(scroller) {
  const focused = document.activeElement;
  const tab = focused && scroller.contains(focused) ? focused.closest('.quick-access-tab') : null;
  if (!tab) return null;
  return {
    tabId: tab.dataset.tab,
    className: QUICK_ACCESS_TAB_CONTROLS.find((name) => focused.classList.contains(name)),
  };
}

function restoreQuickAccessTabFocus(scroller, control) {
  if (!control?.className) return;
  const tab = [...scroller.querySelectorAll('.quick-access-tab')].find(
    (element) => element.dataset.tab === control.tabId
  );
  const target =
    tab?.querySelector(`.${control.className}`) || tab?.querySelector('.quick-access-tab-link');
  target?.focus({ preventScroll: true });
}

// Leave room for the page name, its three edit buttons, both fades and the two header gaps.
// A synced page has another button and a sync icon. Reserve those throughout reorganizing
// so the actions stay in place when switching pages.
function fitQuickAccessActionLabels(header) {
  const toolbar = header?.querySelector('.section-buttons');
  const addButton = header?.querySelector('.qa-tab-add');
  if (!toolbar || !addButton) return;

  toolbar.classList.remove('icons-only');
  const remaining = header.clientWidth - addButton.offsetWidth - toolbar.offsetWidth;
  const hasSyncControls = isReorganizeMode && state.CONFIG?.customTabs?.some(isDynamicPage);
  toolbar.classList.toggle('icons-only', remaining < (hasSyncControls ? 224 : 184));
}

// Add page stays beside the scrolling strip in and out of reorganize mode. Keeping one button
// between renders preserves focus.
function syncQuickAccessAddPageButton(tabBar) {
  let addBtn = tabBar.nextElementSibling?.classList.contains('qa-tab-add')
    ? tabBar.nextElementSibling
    : null;

  if (!addBtn) {
    addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'qa-tab-add';
    setLineIconContent(addBtn, 'file-plus');
    addBtn.appendChild(document.createElement('span'));
    addBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      // A home whose one page is still empty has its first page to make: the Starter fills that
      // page, as the empty dashboard's own button does, where a page added beside it would leave
      // the empty one in front. While reorganizing, Add page adds a page and no more. Nor without
      // a connection: the Starter waits for Home Assistant before it lets anything be saved, and
      // the empty dashboard offers it only once connected.
      const pages = state.CONFIG?.customTabs || [];
      const firstPageToMake =
        !isReorganizeMode &&
        pages.length === 1 &&
        !pages[0].entityIds?.length &&
        !!websocket.isConnected?.();
      showAddPageModal({ starter: firstPageToMake });
    });
    tabBar.after(addBtn);
    // The strip itself resizes when the labels go away. Watch the header and Add page, whose
    // widths don't depend on that decision.
    if (typeof ResizeObserver === 'function') {
      const header = tabBar.parentElement;
      const observer = new ResizeObserver(() => fitQuickAccessActionLabels(header));
      observer.observe(header);
      observer.observe(addBtn);
    }
  }
  addBtn.title = t('Add page');
  addBtn.setAttribute('aria-label', t('Add page'));
  addBtn.querySelector('span').textContent = t('Add page');
}

function renderQuickAccessTabs(config = ensureQuickAccessConfig()) {
  const tabBar = document.getElementById('quick-access-tabs');
  if (!tabBar) return;
  const scroller = getQuickAccessTabScroller(tabBar);

  const tabs = config.customTabs || [];
  const reorganizing = isReorganizeMode;
  const focusedControl = getFocusedQuickAccessTabControl(scroller);
  const scrollLeft = scroller.scrollLeft;

  // Clear everything but the sliding pill: the bar is rebuilt on every switch (often twice, once
  // for the optimistic update and once for the saved config), and replacing the pill would cut
  // its slide short.
  [...scroller.children].forEach((child) => {
    if (!child.classList.contains('sliding-indicator')) child.remove();
  });
  tabBar.classList.toggle('reorganize', reorganizing);
  syncQuickAccessPageSorting(scroller, reorganizing);

  // In normal mode, only surface tabs once there is more than one page, or the Right now page
  // beside the one. In reorganize mode, always show the bar so pages can be renamed and moved; the
  // Right now page is among them there too, to be moved like a page. Add page is beside the bar
  // either way.
  const withRightNow = isRightNowPageEnabled(config);
  const rightNowShowing = isRightNowPageShowing(config);
  const shouldShow = reorganizing || tabs.length > 1 || withRightNow;
  tabBar.classList.toggle('hidden', !shouldShow);
  syncQuickAccessAddPageButton(tabBar);

  // The pages are tabs for the grid below only outside reorganize mode. While reorganizing the
  // bar also holds the rename, duplicate and delete buttons, which a tab list may not contain.
  const asTabs = shouldShow && !reorganizing;
  scroller.setAttribute('role', asTabs ? 'tablist' : 'group');
  scroller.setAttribute('aria-label', t('Quick Access views'));
  const panel = document.getElementById('quick-controls');
  if (asTabs) {
    // Named for the active tab, below.
    panel?.setAttribute('role', 'tabpanel');
  } else {
    panel?.removeAttribute('role');
    panel?.removeAttribute('aria-labelledby');
  }

  if (!shouldShow) {
    syncRightNowAlarmDot();
    syncSlidingIndicator(scroller, null);
    updateQuickAccessTabOverflow(scroller);
    return;
  }

  // A tab list has one tab stop and the arrow keys reach the rest: the active page, or the first.
  // While reorganizing the pages are plain buttons beside their own edit buttons, and every one
  // of them can be tabbed to.
  const stopId = rightNowShowing
    ? RIGHT_NOW_PAGE_ID
    : tabs.some((tab) => tab.id === config.activeTabId)
      ? config.activeTabId
      : tabs[0]?.id;

  const rightNowIndex = withRightNow ? getRightNowPageIndex(config) : -1;
  tabs.forEach((tab, index) => {
    if (index === rightNowIndex) {
      scroller.appendChild(createRightNowTab({ active: rightNowShowing, stopId, panel, asTabs }));
    }
    const isActive = tab.id === config.activeTabId && !rightNowShowing;
    const isSynced = isDynamicPage(tab);
    const syncLabel = isSynced ? formatDynamicPageSourceLabel(tab.source) : '';

    const tabEl = document.createElement('div');
    tabEl.className = 'quick-access-tab';
    tabEl.classList.toggle('active', isActive);
    tabEl.classList.toggle('is-dynamic', isSynced);
    tabEl.dataset.tab = tab.id;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tab-link quick-access-tab-link';
    button.classList.toggle('active', isActive);
    button.id = `quick-access-tab-${index}`;
    button.dataset.tab = tab.id;
    button.tabIndex = !asTabs || tab.id === stopId ? 0 : -1;
    if (isSynced) {
      const syncIcon = document.createElement('span');
      syncIcon.className = 'quick-access-tab-sync-icon';
      syncIcon.setAttribute('aria-hidden', 'true');
      setLineIconContent(syncIcon, 'refresh-cw');
      button.appendChild(syncIcon);
    }
    const label = document.createElement('span');
    label.className = 'quick-access-tab-label';
    // A name is in whatever script the person typed, which need not be the interface's: it is
    // aligned and cut short from its own start.
    label.dir = 'auto';
    label.textContent = tab.name;
    button.appendChild(label);
    if (asTabs) {
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
      button.setAttribute('aria-controls', 'quick-controls');
      if (isActive) panel?.setAttribute('aria-labelledby', button.id);
    } else if (isActive) {
      button.setAttribute('aria-current', 'page');
    }
    // A long name is cut short with an ellipsis; the tooltip has all of it.
    const baseTitle = syncLabel ? `${tab.name}\n${syncLabel}` : tab.name;
    button.title = reorganizing
      ? `${baseTitle}\n${t('Double-click to rename')}\n${t('Drag to move')}`
      : baseTitle;
    button.addEventListener('click', () => switchQuickAccessPage(tab.id));

    if (reorganizing) {
      button.addEventListener('dblclick', (event) => {
        event.preventDefault();
        event.stopPropagation();
        beginInlineTabRename(tab.id, button);
      });
    }

    tabEl.appendChild(button);

    if (reorganizing && isActive) {
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'qa-tab-btn qa-tab-rename';
      renameBtn.title = t('Rename page');
      renameBtn.setAttribute('aria-label', t('Rename page'));
      setChipIcon(renameBtn, 'pencil', 12);
      renameBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        beginInlineTabRename(tab.id, button);
      });
      tabEl.appendChild(renameBtn);

      if (isSynced) {
        const syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.className = 'qa-tab-btn qa-tab-sync';
        syncBtn.title = t('Edit page sync');
        syncBtn.setAttribute('aria-label', t('Edit page sync'));
        setChipIcon(syncBtn, 'refresh-cw', 12);
        syncBtn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          showEditPageSourceModal(tab.id);
        });
        tabEl.appendChild(syncBtn);
      }

      const duplicateBtn = document.createElement('button');
      duplicateBtn.type = 'button';
      duplicateBtn.className = 'qa-tab-btn qa-tab-duplicate';
      duplicateBtn.title = t('Duplicate page');
      duplicateBtn.setAttribute('aria-label', t('Duplicate page'));
      setChipIcon(duplicateBtn, 'copy', 12);
      duplicateBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void duplicateQuickAccessPage(tab.id);
      });
      tabEl.appendChild(duplicateBtn);

      if (tabs.length > 1) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'qa-tab-btn qa-tab-delete';
        deleteBtn.title = t('Delete page');
        deleteBtn.setAttribute('aria-label', t('Delete page'));
        setChipIcon(deleteBtn, 'x', 12);
        deleteBtn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          deleteQuickAccessPage(tab.id);
        });
        tabEl.appendChild(deleteBtn);
      }
    }

    scroller.appendChild(tabEl);
  });

  if (rightNowIndex === tabs.length) {
    scroller.appendChild(createRightNowTab({ active: rightNowShowing, stopId, panel, asTabs }));
  }
  syncRightNowAlarmDot();

  // A rebuild must not move a strip the person has scrolled; only the active page's visibility
  // may (below).
  scroller.scrollLeft = scrollLeft;

  // A pill slides between pages; reorganize mode keeps its own editing highlight.
  syncSlidingIndicator(
    scroller,
    reorganizing ? null : scroller.querySelector('.quick-access-tab-link.active')
  );
  restoreQuickAccessTabFocus(scroller, focusedControl);
  revealActiveQuickAccessTab(scroller);
  updateQuickAccessTabOverflow(scroller);
}

// The Right now page's tab, at its place among the person's own pages. It is marked with an icon,
// as it is not a page they made and cannot be renamed, duplicated or deleted. While reorganizing
// it can only be moved: its tiles are not the person's to arrange, so it does not open.
function createRightNowTab({ active, stopId, panel, asTabs = true }) {
  const tabEl = document.createElement('div');
  tabEl.className = 'quick-access-tab right-now-tab';
  tabEl.classList.toggle('active', active);
  tabEl.dataset.tab = RIGHT_NOW_PAGE_ID;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tab-link quick-access-tab-link right-now-tab-link';
  button.classList.toggle('active', active);
  button.id = 'quick-access-tab-right-now';
  button.dataset.tab = RIGHT_NOW_PAGE_ID;
  button.tabIndex = !asTabs || stopId === RIGHT_NOW_PAGE_ID ? 0 : -1;
  const icon = document.createElement('span');
  icon.className = 'right-now-tab-icon';
  icon.setAttribute('aria-hidden', 'true');
  setLineIconContent(icon, 'activity');
  const label = document.createElement('span');
  label.className = 'quick-access-tab-label';
  label.textContent = t('Right now');
  button.append(icon, label);
  if (!asTabs) {
    button.title = `${t('Right now')}\n${t('Drag to move')}`;
    button.setAttribute('aria-disabled', 'true');
    tabEl.appendChild(button);
    return tabEl;
  }
  button.title = t('What is on, open or needs attention right now');
  button.setAttribute('role', 'tab');
  button.setAttribute('aria-selected', active ? 'true' : 'false');
  button.setAttribute('aria-controls', 'quick-controls');
  if (active) panel?.setAttribute('aria-labelledby', button.id);
  button.addEventListener('click', () => switchQuickAccessPage(RIGHT_NOW_PAGE_ID));
  tabEl.appendChild(button);
  return tabEl;
}

function beginInlineTabRename(tabId, buttonEl) {
  if (!buttonEl || buttonEl.dataset.renaming === 'true') return;
  const currentName =
    buttonEl.querySelector('.quick-access-tab-label')?.textContent || buttonEl.textContent || '';
  buttonEl.dataset.renaming = 'true';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'qa-tab-rename-input';
  input.dir = 'auto';
  input.value = currentName;
  input.maxLength = 40;
  input.setAttribute('aria-label', t('Rename page'));

  buttonEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  // Enter and Escape hand focus back to the page's tab; leaving the field by clicking or tabbing
  // away keeps focus wherever the person went.
  const finish = (save, restoreFocus = false) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    if (save && value && value !== currentName) {
      const nextConfig = renameQuickAccessView(state.CONFIG, tabId, value);
      void setQuickAccessConfig(nextConfig).then((result) => {
        if (result.success) {
          dialogs.showToast(t('Page renamed'), 'success', 1600);
        }
      });
    } else {
      // Re-render to restore the tab label (revert or no-op change).
      renderQuickAccessTabs();
    }
    if (restoreFocus) {
      [...document.querySelectorAll('#quick-access-tabs .quick-access-tab-link')]
        .find((tab) => tab.dataset.tab === tabId)
        ?.focus({ preventScroll: true });
    }
  };

  input.addEventListener('keydown', (event) => {
    // The Enter that commits an input method's candidate is not the end of the rename.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      finish(true, true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation(); // do not exit reorganize mode mid-edit
      finish(false, true);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (event) => event.stopPropagation());
  input.addEventListener('dblclick', (event) => event.stopPropagation());
}

async function duplicateQuickAccessPage(tabId) {
  if (pendingQuickAccessWrites) {
    dialogs.showToast(t('Wait for the current dashboard save to finish.'), 'info', 1600);
    return;
  }
  const config = ensureQuickAccessConfig();
  if (!config.customTabs.some((tab) => tab.id === tabId)) return;
  const pending = setQuickAccessConfig(duplicateQuickAccessView(config, tabId));
  focusActiveQuickAccessPage();
  const result = await pending;
  if (result.success) {
    dialogs.showToast(t('Page duplicated'), 'success', 1600);
    window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
  }
  // Keep focus on the authoritative page after saving or rolling back a failed save.
  renderQuickAccessTabs();
  focusActiveQuickAccessPage();
}

async function deleteQuickAccessPage(tabId) {
  const config = ensureQuickAccessConfig();
  if ((config.customTabs || []).length <= 1) return;
  const tab = config.customTabs.find((view) => view.id === tabId);
  if (!tab) return;

  const confirmed = await dialogs.showConfirm(
    t('Delete page'),
    // The page itself goes, with its tiles; the entities are still in Home Assistant, and on any other
    // page that shows them.
    t('Delete “{{name}}” and its tiles?', { name: tab.name }),
    { confirmText: t('Delete'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;

  const previousActiveTabId = state.CONFIG?.activeTabId;
  // A graph only the deleted page showed (a duplicated page's copy) goes with it; Undo restores
  // both from the saved layout.
  const nextConfig = normalizeComparisonGraphsConfig(deleteQuickAccessView(state.CONFIG, tabId));
  const pending = setQuickAccessConfig(nextConfig);
  // The deleted page's tab took the focused button with it.
  focusActiveQuickAccessPage();
  const result = await pending;
  if (result.success) {
    dialogs.showToast(t('Page deleted'), 'info', 1600);
    if (state.CONFIG?.activeTabId !== previousActiveTabId) {
      window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
    }
  }
}

// After the control that changed the pages is gone (a deleted tab, a closed starter), keep
// keyboard focus on the page now on screen: its tab when the tab bar shows, else its first tile.
function focusActiveQuickAccessPage() {
  setTimeout(() => {
    const active = document.activeElement;
    // Focus still in a dialog that is animating out (the delete confirmation) is about to drop.
    if (active && active !== document.body && !active.closest('.modal-closing')) return;
    const target =
      document.querySelector('#quick-access-tabs:not(.hidden) .quick-access-tab-link.active') ||
      document.querySelector(
        '#quick-controls button:not([disabled]), #quick-controls [tabindex]:not([tabindex="-1"])'
      );
    target?.focus();
  }, 0);
}

// One page, or several at once (the Starter makes one for each room ticked), in one save: one
// step for Undo, and no half-made set of pages if a save in the middle fails. The first of them
// is the page left showing.
function createQuickAccessPages(pages, { fillEmptyPage = false } = {}) {
  // First-run setup starts from the empty default page; fill that page rather than leaving it
  // empty beside the new one, still inviting the user to set up a page.
  const activePage = fillEmptyPage ? getActiveQuickAccessTab(state.CONFIG) : null;
  const fillsActivePage = !!activePage && !activePage.entityIds.length;
  // Filling the home's only page makes its first page, which to the person is a page added. An
  // empty page beside others is one they made and named: that one is updated.
  const fillsOnePageOfMany = fillsActivePage && (state.CONFIG.customTabs?.length ?? 0) > 1;
  let nextConfig = state.CONFIG;
  let firstPageId = null;
  pages.forEach(({ name, entityIds, source }, index) => {
    const fills = index === 0 && fillsActivePage;
    const normalizedSource = normalizePageSource(source);
    nextConfig = fills
      ? renameQuickAccessView(nextConfig, activePage.id, name)
      : addQuickAccessView(nextConfig, name, {
          idFactory: generateQuickAccessViewId,
          ...(normalizedSource ? { source: normalizedSource } : {}),
        });
    const pageId = fills ? activePage.id : nextConfig.activeTabId;
    const targetTab = nextConfig.customTabs.find((tab) => tab.id === pageId);
    targetTab.entityIds = entityIds;
    if (normalizedSource) targetTab.source = normalizedSource;
    else delete targetTab.source;
    firstPageId ??= pageId;
  });
  nextConfig.activeTabId = firstPageId;
  return setQuickAccessConfig(nextConfig).then((result) => {
    if (result.success) {
      let message = fillsOnePageOfMany ? t('Page updated') : t('Page added');
      if (pages.length > 1) {
        message = t('{{count}} pages added', { count: formatNumber(pages.length) });
      }
      dialogs.showToast(message, 'success', 1600);
      // Adding a page switches to it; filling the empty active page keeps the same page. Made
      // from the Right now page (Add page is offered there too), the page that was filled is
      // still the one to look at.
      if (fillsActivePage) leaveRightNowPage();
      else window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
    }
    return result;
  });
}

// The room and starter lists can name every entity in a large home, and the first dialog a new
// user without rooms sees lists them all. Like the other pickers it draws the first rows of the
// list and narrows it a moment after typing pauses, instead of building and filtering thousands
// of rows on every key.
const ROOM_LIST_MAX_ROWS = 100;
const ROOM_SEARCH_DELAY_MS = 150;

// The rows a search keeps, in their order, matched as every entity picker and the command
// palette match: by name, loosely, and by id, which is not a word to abbreviate. A list whose rows
// say more under the name (a room, a kind) is searched by that too, as it is written.
function filterEntityRows(rows, query, getName, getEntityId, getDetail = null) {
  return utils.filterSearchMatches(
    rows,
    (row) =>
      utils.getSearchScore(getName(row), query) +
      utils.getSearchScore(getEntityId(row), query, { fuzzy: false }) +
      (getDetail ? utils.getSearchScore(getDetail(row), query, { fuzzy: false }) : 0)
  );
}

function populatePageSourceSelect(
  selectEl,
  registry,
  { includeEmptyOption = false, emptyLabel = '', currentSource = null } = {}
) {
  selectEl.replaceChildren();
  if (includeEmptyOption) {
    selectEl.add(new Option(emptyLabel, ''));
  }
  const areas = [...(registry?.areas || [])].sort((a, b) => compareNames(a.name, b.name));
  const floors = [...(registry?.floors || [])].sort((a, b) => compareNames(a.name, b.name));
  const labels = [...(registry?.labels || [])].sort((a, b) => compareNames(a.name, b.name));
  const useGroups =
    floors.length > 0 ||
    labels.length > 0 ||
    currentSource?.kind === 'floor' ||
    currentSource?.kind === 'label';

  const makeOption = (name, value, kind, id) => {
    const option = new Option(name, value);
    option.dataset.sourceKind = kind;
    option.dataset.sourceId = id;
    return option;
  };

  if (!useGroups) {
    areas.forEach((area) => {
      selectEl.add(makeOption(area.name, area.area_id, 'area', area.area_id));
    });
  } else {
    if (areas.length) {
      const group = document.createElement('optgroup');
      group.label = t('Areas');
      areas.forEach((area) => {
        group.appendChild(makeOption(area.name, area.area_id, 'area', area.area_id));
      });
      selectEl.appendChild(group);
    }
    if (floors.length) {
      const group = document.createElement('optgroup');
      group.label = t('Floors');
      floors.forEach((floor) => {
        group.appendChild(
          makeOption(floor.name, `floor:${floor.floor_id}`, 'floor', floor.floor_id)
        );
      });
      selectEl.appendChild(group);
    }
    if (labels.length) {
      const group = document.createElement('optgroup');
      group.label = t('Labels');
      labels.forEach((label) => {
        group.appendChild(
          makeOption(label.name, `label:${label.label_id}`, 'label', label.label_id)
        );
      });
      selectEl.appendChild(group);
    }
  }

  if (currentSource?.kind && currentSource?.id) {
    const expectedValue =
      currentSource.kind === 'area'
        ? currentSource.id
        : `${currentSource.kind}:${currentSource.id}`;
    const hasOption = [...selectEl.options].some(
      (option) =>
        option.dataset.sourceKind === currentSource.kind &&
        option.dataset.sourceId === currentSource.id
    );
    if (!hasOption) {
      const info = describeDynamicPageSource(currentSource, {
        areas: registry?.areas || state.AREAS,
        floors: registry?.floors || state.FLOORS,
        labels: registry?.labels || state.LABELS,
      });
      selectEl.add(
        makeOption(
          info?.name || currentSource.id,
          expectedValue,
          currentSource.kind,
          currentSource.id
        )
      );
    }
    selectEl.value = expectedValue;
  }
}

function readSelectedPageSource(selectEl, registry) {
  const value = selectEl?.value || '';
  if (!value) return null;
  const selectedOption = selectEl.selectedOptions?.[0];
  if (selectedOption?.dataset?.sourceKind && selectedOption?.dataset?.sourceId) {
    return normalizePageSource({
      kind: selectedOption.dataset.sourceKind,
      id: selectedOption.dataset.sourceId,
    });
  }
  if (value.startsWith('floor:')) {
    return normalizePageSource({ kind: 'floor', id: value.slice('floor:'.length) });
  }
  if (value.startsWith('label:')) {
    return normalizePageSource({ kind: 'label', id: value.slice('label:'.length) });
  }
  if (registry?.areas?.some((entry) => entry.area_id === value) || state.AREAS?.[value]) {
    return normalizePageSource({ kind: 'area', id: value });
  }
  return null;
}

async function convertDynamicPageToManual(tabId) {
  const config = ensureQuickAccessConfig();
  const tab = config.customTabs.find((entry) => entry.id === tabId);
  if (!tab || !isDynamicPage(tab)) return { success: false };
  const resolvedIds = getResolvedQuickAccessTabEntityIds(tab, config);
  const nextConfig = setQuickAccessViewSource(config, tabId, null, { entityIds: resolvedIds });
  const result = await setQuickAccessConfig(nextConfig);
  if (result.success) {
    dialogs.showToast(t('Page converted to manual'), 'info', 1800);
  }
  return result;
}

function closeEditPageSourceModal() {
  const modal = document.getElementById('edit-page-source-modal');
  if (modal) void dialogs.closeDialog(modal, { remove: true, animate: false });
}

function showEditPageSourceModal(tabId) {
  closeEditPageSourceModal();
  const config = ensureQuickAccessConfig();
  const tab = config.customTabs.find((entry) => entry.id === tabId);
  if (!tab) return;

  const modal = document.createElement('div');
  modal.id = 'edit-page-source-modal';
  modal.className = 'modal edit-page-source-modal';
  modal.setAttribute('aria-labelledby', 'edit-page-source-title');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h2 id="edit-page-source-title">${utils.escapeHtml(t('Page sync'))}</h2>
        <button class="close-btn" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
      </div>
      <div class="modal-body">
        <p class="workflow-description">${utils.escapeHtml(
          t('Entities added or removed in Home Assistant will update this page automatically.')
        )}</p>
        <div class="form-group">
          <label for="edit-page-source-select">${utils.escapeHtml(t('Sync source'))}</label>
          <select id="edit-page-source-select" class="form-control"></select>
        </div>
      </div>
      <div class="modal-footer">
        <button id="edit-page-source-unlink-btn" type="button" class="btn btn-secondary">${utils.escapeHtml(t('Convert to manual page'))}</button>
        <button id="edit-page-source-cancel-btn" type="button" class="btn btn-secondary btn-neutral">${utils.escapeHtml(t('Cancel'))}</button>
        <button id="edit-page-source-save-btn" type="button" class="btn btn-primary">${utils.escapeHtml(t('Save'))}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);

  const selectEl = modal.querySelector('#edit-page-source-select');
  const unlinkBtn = modal.querySelector('#edit-page-source-unlink-btn');
  const cancelBtn = modal.querySelector('#edit-page-source-cancel-btn');
  const saveBtn = modal.querySelector('#edit-page-source-save-btn');
  const closeBtn = modal.querySelector('.close-btn');

  let registry = {
    areas: Object.values(state.AREAS || {}),
    floors: Object.values(state.FLOORS || {}),
    labels: Object.values(state.LABELS || {}),
    entities: state.ENTITY_REGISTRY || [],
    devices: state.DEVICE_REGISTRY || [],
  };
  populatePageSourceSelect(selectEl, registry, { currentSource: tab.source || null });

  let inFlight = false;
  const setInFlight = (busy) => {
    inFlight = busy;
    [...modal.querySelectorAll('select, button')].forEach((control) => {
      control.disabled = busy;
    });
  };
  const close = () => {
    if (!inFlight) void dialogs.closeDialog(modal, { remove: true });
  };

  unlinkBtn.onclick = async () => {
    if (inFlight) return;
    setInFlight(true);
    const result = await convertDynamicPageToManual(tabId);
    if (result.success) {
      void dialogs.closeDialog(modal, { remove: true });
      return;
    }
    if (modal.isConnected) setInFlight(false);
  };

  saveBtn.onclick = async () => {
    if (inFlight) return;
    const nextSource = readSelectedPageSource(selectEl, registry);
    if (!nextSource) return;
    setInFlight(true);
    const latestConfig = ensureQuickAccessConfig();
    const latestTab = latestConfig.customTabs.find((entry) => entry.id === tabId);
    const resolvedIds = resolveDynamicPageEntities(
      { ...(latestTab || tab), source: nextSource },
      {
        states: state.STATES,
        areas: registry.areas,
        floors: registry.floors,
        labels: registry.labels,
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        customEntityNames: latestConfig?.customEntityNames,
      }
    );
    const nextConfig = setQuickAccessViewSource(latestConfig, tabId, nextSource, {
      entityIds: resolvedIds,
    });
    const result = await setQuickAccessConfig(nextConfig);
    if (result.success) {
      dialogs.showToast(t('Page sync updated'), 'success', 1600);
      void dialogs.closeDialog(modal, { remove: true });
      return;
    }
    if (modal.isConnected) setInFlight(false);
  };
  cancelBtn.onclick = close;
  closeBtn.onclick = close;

  dialogs.openDialog(modal, {
    display: null,
    initialFocus: selectEl,
    dismiss: close,
  });

  if (websocket.isConnected?.()) {
    Promise.all([
      loadRoomRegistry(websocket).catch(() => null),
      loadOptionalPageSources(websocket, {
        floors: registry.floors,
        labels: registry.labels,
      }),
    ])
      .then(([roomRegistry, optional]) => {
        if (!modal.isConnected) return;
        const selectedBefore = readSelectedPageSource(selectEl, registry) || tab.source || null;
        if (roomRegistry) {
          registry = {
            areas: roomRegistry.areas,
            entities: roomRegistry.entities,
            devices: roomRegistry.devices,
            floors: optional.floors,
            labels: optional.labels,
          };
        } else {
          registry = {
            ...registry,
            floors: optional.floors,
            labels: optional.labels,
          };
        }
        populatePageSourceSelect(selectEl, registry, { currentSource: selectedBefore });
      })
      .catch(() => {});
  }
}

// Teardown rather than a user-facing dismissal: this runs before re-opening the dialog and when
// reorganize mode exits, so it detaches immediately instead of animating out over a replacement.
function closeAddPageModal() {
  closeEditPageSourceModal();
  const modal = document.getElementById('add-page-modal');
  if (modal) void dialogs.closeDialog(modal, { remove: true, animate: false });
}

// `firstRun` is the Starter opened by the First-run wizard straight after sign-in: nobody asked for
// this dialog, so it says where the newcomer is and that the page can wait.
function showAddPageModal({ starter = false, firstRun = false } = {}) {
  closeAddPageModal();

  // The starter dialog fills the empty page on screen rather than adding one. Beside other pages
  // that page already has a name, which stays, and the dialog says it fills the page; as the only
  // page it is the first-run page, named after the room chosen.
  const activePage = starter ? getActiveQuickAccessTab(state.CONFIG) : null;
  const fillsNamedPage =
    !!activePage && !activePage.entityIds.length && (state.CONFIG.customTabs?.length ?? 0) > 1;
  const dialogTitle = fillsNamedPage ? t('Fill this page') : t('Add page');

  const modal = document.createElement('div');
  modal.id = 'add-page-modal';
  modal.className = 'modal add-page-modal';
  modal.setAttribute('aria-labelledby', 'add-page-title');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h2 id="add-page-title">${utils.escapeHtml(dialogTitle)}</h2>
        <button class="close-btn" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
      </div>
      <div class="modal-body">
        ${
          firstRun
            ? `<p id="add-page-intro" class="workflow-description">${utils.escapeHtml(
                t(
                  'Your connection is saved. Choose what goes on your first page. You can change it later.'
                )
              )}</p>`
            : ''
        }
        <div class="form-group">
          <label for="add-page-name">${utils.escapeHtml(t('Page name'))}</label>
          <input type="text" id="add-page-name" class="form-control" maxlength="40" value="${escapeHtmlAttribute(fillsNamedPage ? activePage.name : '')}" placeholder="${escapeHtmlAttribute(t('Enter page name'))}">
          <p id="add-page-name-error" class="form-help add-page-name-error" role="alert" hidden>${utils.escapeHtml(t('Enter page name'))}</p>
        </div>
        <div class="form-group" hidden>
          <span id="add-page-chips-label" class="form-label">${utils.escapeHtml(t('Quick picks'))}</span>
          <div class="qa-add-chips" role="group" aria-labelledby="add-page-chips-label"></div>
        </div>
      </div>
      <div class="modal-footer">
        <button id="add-page-cancel-btn" class="btn btn-secondary btn-neutral">${utils.escapeHtml(firstRun ? t('Skip for now') : t('Cancel'))}</button>
        <button id="add-page-save-btn" class="btn btn-primary">${utils.escapeHtml(dialogTitle)}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);

  const roomGroup = document.createElement('div');
  roomGroup.className = 'form-group room-dashboard';
  const roomLabel = document.createElement('label');
  roomLabel.htmlFor = 'add-page-room';
  roomLabel.textContent = t('Start with a room');
  const roomSelect = document.createElement('select');
  roomSelect.id = 'add-page-room';
  roomSelect.className = 'form-control';
  roomSelect.add(new Option(t('Empty page'), ''));
  const roomStatus = document.createElement('p');
  roomStatus.setAttribute('role', 'status');
  const roomEntities = document.createElement('div');
  roomEntities.className = 'room-entity-list';
  const loadRooms = document.createElement('button');
  loadRooms.type = 'button';
  loadRooms.className = 'btn btn-secondary';
  loadRooms.textContent = t('Load rooms');
  // The Starter in a home too big for one page: the rooms as a list to tick, each becoming a page
  // and each saying how much there is to control in it, in place of the one-room picker above.
  const roomsLabel = document.createElement('span');
  roomsLabel.id = 'add-page-rooms-label';
  roomsLabel.className = 'form-label';
  roomsLabel.textContent = t('Rooms');
  roomsLabel.hidden = true;
  const roomsHelp = document.createElement('p');
  roomsHelp.id = 'add-page-rooms-help';
  roomsHelp.textContent = t('Each room you select becomes a page.');
  roomsHelp.hidden = true;
  const roomChecks = document.createElement('div');
  roomChecks.className = 'starter-room-list';
  roomChecks.setAttribute('role', 'group');
  roomChecks.setAttribute('aria-labelledby', roomsLabel.id);
  roomChecks.setAttribute('aria-describedby', roomsHelp.id);
  roomChecks.hidden = true;
  const syncSourceLabel = document.createElement('label');
  syncSourceLabel.className = 'room-sync-source';
  const syncSourceCheckbox = document.createElement('input');
  syncSourceCheckbox.type = 'checkbox';
  syncSourceCheckbox.id = 'add-page-sync-source';
  const syncSourceText = document.createElement('span');
  syncSourceText.className = 'room-sync-source-text';
  syncSourceText.textContent = t('Keep in sync with Home Assistant');
  syncSourceLabel.append(syncSourceCheckbox, syncSourceText);
  syncSourceLabel.hidden = true;
  const syncSourceHint = document.createElement('p');
  syncSourceHint.className = 'room-sync-hint';
  syncSourceHint.textContent = t(
    'Entities added or removed in Home Assistant will update this page automatically.'
  );
  syncSourceHint.hidden = true;
  roomGroup.append(
    roomLabel,
    roomSelect,
    roomsLabel,
    roomsHelp,
    roomChecks,
    loadRooms,
    syncSourceLabel,
    syncSourceHint,
    roomStatus,
    roomEntities
  );
  const deviceSearch = document.createElement('input');
  deviceSearch.type = 'search';
  deviceSearch.className = 'form-control room-device-search';
  // Entity names and ids, not prose: no spelling squiggles or menus on them.
  deviceSearch.spellcheck = false;
  deviceSearch.setAttribute('autocapitalize', 'off');
  deviceSearch.placeholder = t('Search entities');
  deviceSearch.setAttribute('aria-label', t('Search entities'));
  // Under the list: how many rows a long list leaves out.
  const roomListNote = document.createElement('p');
  roomListNote.className = 'room-list-note';
  roomListNote.setAttribute('role', 'status');
  roomEntities.after(roomListNote);
  // The list as data: every entity the room (or "All entities") offers, named once, in name order,
  // and the ones ticked. A tick belongs to its entity, so it outlives a search that hides its row
  // and a long list that does not draw it.
  let listRows = [];
  let ticked = new Set();
  // What a row says under its name (pickerRowDescriber), for the list on screen.
  let describeRow = () => '';
  let statusBeforeNoMatches = null;
  const renderRoomRows = () => {
    const query = deviceSearch.value.trim();
    const matches = query
      ? filterEntityRows(
          listRows,
          query,
          (row) => row.name,
          (row) => row.id,
          // "Kitchen" finds the kitchen's rows in a list of the whole home.
          (row) => describeRow(row)
        )
      : listRows;
    roomEntities.replaceChildren(
      ...matches.slice(0, ROOM_LIST_MAX_ROWS).map((row) => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = row.id;
        checkbox.checked = ticked.has(row.id);
        const text = document.createElement('span');
        text.className = 'room-entity-text';
        const name = document.createElement('span');
        name.className = 'room-entity-name';
        name.textContent = row.name;
        text.appendChild(name);
        const detail = describeRow(row);
        if (detail) {
          const line = document.createElement('span');
          line.className = 'room-entity-detail';
          line.textContent = detail;
          // The space is for the row read as one name ("Garage door Garage · Cover").
          text.append(' ', line);
        }
        label.append(checkbox, text);
        return label;
      })
    );
    roomListNote.textContent =
      matches.length > ROOM_LIST_MAX_ROWS
        ? t('Showing the first {{shown}} of {{count}} entities. Type to narrow them.', {
            shown: formatNumber(ROOM_LIST_MAX_ROWS),
            count: formatNumber(matches.length),
          })
        : '';
    // Say so when the search matches nothing, and bring the previous hint back after.
    if (listRows.length && !matches.length) {
      statusBeforeNoMatches ??= roomStatus.textContent;
      roomStatus.textContent = t('No matching entities found.');
    } else if (statusBeforeNoMatches !== null) {
      roomStatus.textContent = statusBeforeNoMatches;
      statusBeforeNoMatches = null;
    }
  };
  let searchTimer = null;
  deviceSearch.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderRoomRows, ROOM_SEARCH_DELAY_MS);
  });
  deviceSearch.hidden = true;
  roomGroup.insertBefore(deviceSearch, roomEntities);
  // With no room chosen the starter lists every entity Home Assistant has: persons, automations,
  // updates and zones among them. It opens on the ones a first page is made of, and this shows the
  // rest.
  const showAllLabel = document.createElement('label');
  showAllLabel.className = 'room-show-all';
  const showAll = document.createElement('input');
  showAll.type = 'checkbox';
  showAllLabel.append(showAll, document.createTextNode(t('Show all entities')));
  showAllLabel.hidden = true;
  roomGroup.insertBefore(showAllLabel, deviceSearch);
  modal.querySelector('.modal-body').appendChild(roomGroup);
  let registry = null;
  let availableStates = state.STATES;
  // What the Starter opens on in this home (planStarter), once its rooms have loaded.
  let starterPlan = null;
  // The Starter's own choice for the list on screen, in the order it made it.
  let suggestedIds = [];
  const preview = document.createElement('div');
  preview.className = 'room-dashboard-preview';
  // Only the count is announced. The rows under it are rebuilt on every toggle, and a live region
  // around them read up to ten of them out again each time. The count stays in the page for the
  // dialog's whole life, so its text changes in place: a live region that is inserted together
  // with its text is announced unreliably.
  const title = document.createElement('p');
  title.setAttribute('role', 'status');
  preview.appendChild(title);
  const clearPreviewRows = () => {
    while (preview.lastChild !== title) preview.lastChild.remove();
  };
  roomGroup.appendChild(preview);
  // What the page gets: the ticked entities of this list, searched away or not. Lights and
  // switches first and media players last, and within a kind what was suggested (what is on, what
  // was used lately) before what the person added from the list.
  const selectedIds = () => {
    const suggested = suggestedIds.filter((id) => ticked.has(id));
    const added = listRows
      .filter((row) => ticked.has(row.id) && !suggested.includes(row.id))
      .map((row) => row.id);
    return orderForPage([...suggested, ...added]);
  };
  // With two or more rooms ticked there is a page for each, filled with the Starter's choice for
  // that room. One room, or none, is the single page whose list is on screen.
  // The room that was on screen when a second one was ticked keeps what the person chose for it
  // there (its entities, and a name they typed): {areaId, name, ids, ticked}.
  let keptPage = null;
  const tickedRooms = () =>
    roomChecks.hidden
      ? []
      : [...roomChecks.querySelectorAll('input:checked')].map((box) =>
          starterPlan.rooms.find((room) => room.areaId === box.value)
        );
  const getSelectedSource = () => readSelectedPageSource(roomSelect, registry);
  const getSyncedPreviewIds = (source) => {
    if (!source || !registry) return [];
    return resolveDynamicPageEntities(
      { source, entityIds: [] },
      {
        states: availableStates,
        areas: registry.areas,
        floors: registry.floors || [],
        labels: registry.labels || [],
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        customEntityNames: state.CONFIG?.customEntityNames,
      }
    );
  };
  const roomPages = () => {
    const rooms = tickedRooms();
    if (rooms.length < 2) return [];
    const syncRooms = syncSourceCheckbox.checked && !syncSourceLabel.hidden;
    return rooms.map((room) => {
      const source = syncRooms ? { kind: 'area', id: room.areaId } : null;
      if (keptPage?.areaId === room.areaId) {
        return {
          name: keptPage.name || room.name,
          entityIds: source ? getSyncedPreviewIds(source) : keptPage.ids,
          ...(source ? { source } : {}),
        };
      }
      if (source) {
        return {
          name: room.name,
          entityIds: getSyncedPreviewIds(source),
          source,
        };
      }
      const ids = entitiesForArea(room.areaId, registry.entities, registry.devices, availableStates)
        .map((id) => ({ id, name: utils.getEntityDisplayName(availableStates[id]) }))
        .sort((a, b) => compareNames(a.name, b.name))
        .map((row) => row.id);
      return {
        name: room.name,
        entityIds: starterPageEntityIds(ids, registry.entities, availableStates),
      };
    });
  };
  const entityCount = (count) =>
    count === 1 ? t('1 entity') : t('{{count}} entities', { count: formatNumber(count) });
  const updatePreview = () => {
    const pages = roomPages();
    if (pages.length) {
      title.textContent = t('Page preview: {{count}} pages', {
        count: formatNumber(pages.length),
      });
      clearPreviewRows();
      pages.forEach((page) => {
        const tile = document.createElement('div');
        tile.className = 'room-preview-tile';
        tile.textContent = `${page.name} — ${entityCount(page.entityIds.length)}`;
        preview.appendChild(tile);
      });
      return;
    }
    const activeSource =
      syncSourceCheckbox.checked && !syncSourceLabel.hidden ? getSelectedSource() : null;
    const selected = activeSource ? getSyncedPreviewIds(activeSource) : selectedIds();
    title.textContent =
      selected.length === 1
        ? t('Page preview: 1 entity')
        : t('Page preview: {{count}} entities', { count: formatNumber(selected.length) });
    clearPreviewRows();
    selected.slice(0, 8).forEach((value) => {
      const tile = document.createElement('div');
      tile.className = 'room-preview-tile';
      const entity = availableStates[value];
      tile.textContent = `${utils.getEntityDisplayName(entity)} — ${utils.getEntityDisplayState(entity)}`;
      preview.appendChild(tile);
    });
    const remaining = selected.length - 8;
    if (remaining > 0) {
      const more = document.createElement('p');
      more.textContent =
        remaining === 1
          ? t('And 1 more entity')
          : t('And {{count}} more entities', { count: formatNumber(remaining) });
      preview.appendChild(more);
    }
  };
  const syncManualListVisibility = () => {
    const several = tickedRooms().length > 1;
    const syncedSingle = !several && syncSourceCheckbox.checked && !syncSourceLabel.hidden;
    syncSourceHint.hidden = !syncSourceCheckbox.checked || syncSourceLabel.hidden;
    if (several) return;
    roomEntities.hidden = syncedSingle;
    roomListNote.hidden = syncedSingle;
    roomStatus.hidden = syncedSingle;
    deviceSearch.hidden = syncedSingle || !listRows.length;
    if (syncedSingle) showAllLabel.hidden = true;
  };
  syncSourceCheckbox.addEventListener('change', () => {
    syncManualListVisibility();
    updatePreview();
  });
  roomEntities.addEventListener('change', (event) => {
    const box = event.target;
    if (box?.type !== 'checkbox') return;
    if (box.checked) ticked.add(box.value);
    else ticked.delete(box.value);
    updatePreview();
  });
  // Showing more or fewer entities rebuilds the list but keeps the ticks: what was ticked stays
  // ticked and what was cleared stays cleared, and an entity the list stops showing keeps its tick
  // (out of the page and the preview while hidden) for when it is shown again.
  showAll.addEventListener('change', () => {
    const keptTicks = ticked;
    // The status line (rooms unavailable, say) is about the rooms, not about this list.
    const status = roomStatus.textContent;
    roomSelect.onchange();
    roomStatus.textContent = status;
    ticked = keptTicks;
    renderRoomRows();
    updatePreview();
  });
  // Remember the name we filled in from a room so a name the user typed is never overwritten.
  let autoFilledName = '';
  loadRooms.onclick = async () => {
    // Pressed from the keyboard, the button is about to be disabled, which drops focus to <body>.
    // It gets focus back if it is still there (as Retry), and the room picker it filled if not.
    const pressedWithFocus = document.activeElement === loadRooms;
    const enableControls = dialogs.disableControlsKeepingFocus([
      loadRooms,
      starter ? saveBtn : null,
    ]);
    roomStatus.textContent = t('Loading rooms...');
    try {
      if (starter) {
        if (!websocket.isConnected()) roomStatus.textContent = t('Connecting to Home Assistant...');
        if (!(await waitForRoomConnection(websocket, () => modal.isConnected))) return;
        roomStatus.textContent = t('Loading rooms...');
        const response = await websocket.request({ type: 'get_states' });
        if (response?.success === false || !Array.isArray(response?.result))
          throw new Error('states unavailable');
        availableStates = Object.fromEntries(
          response.result.map((entity) => [entity.entity_id, entity])
        );
      }
      let registryUnavailable = false;
      try {
        registry = await loadRoomRegistry(websocket);
      } catch (error) {
        if (!starter) throw error;
        // State access does not require administrator registry permissions.
        registry = { areas: [], entities: [], devices: [] };
        registryUnavailable = true;
      }
      const optionalSources = registryUnavailable
        ? { floors: [], labels: [] }
        : await loadOptionalPageSources(websocket, {
            floors: Object.values(state.FLOORS || {}),
            labels: Object.values(state.LABELS || {}),
          });
      registry.floors = optionalSources.floors;
      registry.labels = optionalSources.labels;
      if (!modal.isConnected) return;
      if (!registryUnavailable) {
        if (registry.areas.length && !Object.keys(state.AREAS || {}).length) {
          state.setAreas(Object.fromEntries(registry.areas.map((a) => [a.area_id, a])));
        }
        if (registry.floors.length && !Object.keys(state.FLOORS || {}).length) {
          state.setFloors(Object.fromEntries(registry.floors.map((f) => [f.floor_id, f])));
        }
        if (registry.labels.length && !Object.keys(state.LABELS || {}).length) {
          state.setLabels(Object.fromEntries(registry.labels.map((l) => [l.label_id, l])));
        }
        if (registry.entities.length && !state.ENTITY_REGISTRY?.length) {
          state.setEntityRegistry(registry.entities);
        }
        if (registry.devices.length && !state.DEVICE_REGISTRY?.length) {
          state.setDeviceRegistry(registry.devices);
        }
      }
      if (!starter) availableStates = state.STATES;
      registry.areas.sort((a, b) => compareNames(a.name, b.name));
      const hasExtraSources = registry.floors.length > 0 || registry.labels.length > 0;
      roomLabel.textContent = hasExtraSources
        ? t('Start with a room, floor, or label')
        : t('Start with a room');
      populatePageSourceSelect(roomSelect, registry, {
        includeEmptyOption: true,
        emptyLabel: starter ? t('All entities') : t('Empty page'),
      });
      roomEntities.replaceChildren();
      const hasAnySource =
        registry.areas.length > 0 || registry.floors.length > 0 || registry.labels.length > 0;
      roomStatus.textContent = hasAnySource ? '' : t('No rooms found in Home Assistant.');
      loadRooms.hidden = true;
      if (starter) {
        starterPlan = planStarter(
          registry.areas,
          registry.entities,
          registry.devices,
          availableStates,
          compareNames
        );
        if (fillsNamedPage) {
          // Not the home's first page: the other pages already hold what they hold, so this one
          // starts from one room, the way Add page does, and not from the whole home.
          starterPlan = { ...starterPlan, mode: 'room', startAreaId: starterPlan.busiestAreaId };
        }
        showRoomChecks(starterPlan.mode === 'rooms');
        // The quick picks are this home's rooms, the ones with the most to control. The list of
        // rooms to tick already is every one of them, so there they are left out.
        showQuickPicks(
          starterPlan.mode === 'rooms'
            ? []
            : starterQuickPicks(starterPlan.rooms).map((room) => ({
                name: room.name,
                areaId: room.areaId,
              }))
        );
        // A small home opens on all of it and a home with no rooms on a choice from all of it;
        // both are the list with no room chosen.
        roomSelect.value = starterPlan.startAreaId;
        roomSelect.onchange();
        if (registryUnavailable) {
          roomStatus.textContent = t('Rooms are unavailable. Choose from your entities instead.');
        } else if (!registry.areas.length) {
          roomStatus.textContent = t(
            'No rooms are set up in Home Assistant yet. Choose from your entities instead.'
          );
        }
        saveBtn.disabled = false;
      } else if (registry.areas.length) {
        // Add page in a home with rooms: its quick picks are those rooms too, once they are in.
        // A likely name that is no room of this home ("Office") would name the page and leave
        // the room that was chosen, and its entities, as they were. Any room can start a page
        // here, so the ones with nothing to control are picks too, after the ones with something.
        const controls = new Map(
          planStarter(
            registry.areas,
            registry.entities,
            registry.devices,
            availableStates,
            compareNames
          ).rooms.map((room) => [room.areaId, room.count])
        );
        showQuickPicks(
          starterQuickPicks(
            registry.areas.map((area) => ({
              areaId: area.area_id,
              name: area.name,
              count: controls.get(area.area_id) || 0,
            }))
          ).map((room) => ({ name: room.name, areaId: room.areaId }))
        );
      }
    } catch (error) {
      if (!modal.isConnected) return;
      if (error?.code === 'registry_unavailable') {
        // Home Assistant refused the request; retrying cannot succeed without new permissions.
        roomStatus.textContent = error.message;
        loadRooms.hidden = true;
        return;
      }
      roomStatus.textContent = t(
        'Could not load rooms. Check your connection and permissions, then retry.'
      );
      loadRooms.textContent = t('Retry');
    } finally {
      // A failed load must not leave the dialog unable to save: an empty page is still a page.
      if (!submissionInFlight) {
        enableControls();
        // A hidden button cannot keep focus; the person has not moved on if focus has gone nowhere.
        const active = document.activeElement;
        const lost = !active || active === document.body || active === loadRooms;
        if (pressedWithFocus && loadRooms.hidden && modal.isConnected && lost) {
          (roomChecks.hidden ? roomSelect : roomChecks.querySelector('input'))?.focus();
        }
      }
    }
  };
  roomSelect.onchange = () => {
    // Reconnect replaces the state map while an existing dialog can stay open.
    // Starter mode owns its explicit get_states snapshot instead.
    if (!starter) availableStates = state.STATES;
    roomEntities.replaceChildren();
    roomListNote.textContent = '';
    title.textContent = '';
    clearPreviewRows();
    statusBeforeNoMatches = null;
    // A different room is a different list; ticks from the last one do not follow it.
    listRows = [];
    ticked = new Set();
    describeRow = () => '';
    suggestedIds = [];
    if ((!roomSelect.value && !starter) || !registry) {
      roomStatus.textContent = '';
      deviceSearch.hidden = true;
      syncSourceLabel.hidden = true;
      syncSourceHint.hidden = true;
      roomEntities.hidden = false;
      roomListNote.hidden = false;
      roomStatus.hidden = false;
      return;
    }
    const selectedSource = getSelectedSource();
    syncSourceLabel.hidden = !selectedSource;
    const sourceInfo = selectedSource
      ? describeDynamicPageSource(selectedSource, {
          areas: registry.areas,
          floors: registry.floors || [],
          labels: registry.labels || [],
        })
      : null;
    if (!input.value.trim() || input.value === autoFilledName) {
      setPageName(sourceInfo?.name || (starter ? t('My entities') : ''));
      autoFilledName = input.value;
    }
    const unscoped = !selectedSource && starter;
    let ids = [];
    if (unscoped) {
      ids = selectableEntityIds(availableStates, registry.entities);
    } else if (selectedSource?.kind === 'floor') {
      ids = entitiesForFloor(selectedSource.id, {
        areas: registry.areas,
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        states: availableStates,
      });
    } else if (selectedSource?.kind === 'label') {
      ids = entitiesForLabel(selectedSource.id, {
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        states: availableStates,
      });
    } else if (selectedSource?.kind === 'area') {
      ids = entitiesForArea(
        selectedSource.id,
        registry.entities,
        registry.devices,
        availableStates
      );
    }
    // Only the controllable kinds, unless asked for more or there is nothing else to show.
    // The kinds of entity a first page is made of (room-dashboard.js) are listed first.
    const controllableIds = ids.filter((id) => PAGE_CONTROL_DOMAINS.includes(getEntityDomain(id)));
    showAllLabel.hidden = !unscoped || controllableIds.length === ids.length;
    if (unscoped && !showAll.checked && controllableIds.length) ids = controllableIds;
    let emptySourceMessage = t('No available entities in this room.');
    if (selectedSource?.kind === 'floor') {
      emptySourceMessage = t('No available entities on this floor.');
    } else if (selectedSource?.kind === 'label') {
      emptySourceMessage = t('No available entities with this label.');
    }
    roomStatus.textContent = ids.length ? t('Choose the entities to include.') : emptySourceMessage;
    // Each name is worked out once: sorting asked for it again at every comparison.
    listRows = ids
      .map((id) => {
        const name = utils.getEntityDisplayName(availableStates[id]);
        return { id, name };
      })
      .sort((a, b) => compareNames(a.name, b.name));
    // Under each name: its room and what kind of entity it is. One room's list leaves the room
    // out, which every row of it would repeat.
    const areaNames = new Map(registry.areas.map((entry) => [entry.area_id, entry.name]));
    const includeRoomInDetail = unscoped || selectedSource?.kind !== 'area';
    const areaIds = includeRoomInDetail
      ? entityAreaIds(registry.entities, registry.devices)
      : new Map();
    describeRow = pickerRowDescriber(listRows, {
      roomOf: (id) => areaNames.get(areaIds.get(id)),
      kindOf: (id) => utils.getEntityTypeDescription(availableStates[id]),
    });
    // Suggest available devices you can control; sensors, buttons and a device's own settings
    // stay optional. A small home's Starter suggests all of them, and everything else a page of
    // eight (starterPageEntityIds says which eight).
    const sortedIds = listRows.map((row) => row.id);
    const everything = unscoped && starterPlan?.mode === 'everything';
    suggestedIds = starterPageEntityIds(
      sortedIds,
      registry.entities,
      availableStates,
      everything ? Infinity : STARTER_PAGE_SIZE
    );
    ticked = new Set(suggestedIds);
    // What is suggested heads the list, in the order the page will have it, and the rest follows
    // by name: in a long list the ticks would otherwise be scattered through rows that are not
    // even drawn.
    const rowsById = new Map(listRows.map((row) => [row.id, row]));
    listRows = [
      ...suggestedIds.map((id) => rowsById.get(id)),
      ...listRows.filter((row) => !ticked.has(row.id)),
    ];
    deviceSearch.hidden = !ids.length;
    renderRoomRows();
    syncManualListVisibility();
    updatePreview();
  };
  const input = modal.querySelector('#add-page-name');
  const nameError = modal.querySelector('#add-page-name-error');
  const clearNameError = () => {
    nameError.hidden = true;
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  };
  // A name filled in for the person (a room, a quick pick) answers a missing-name error the way
  // typing one would, since setting .value fires no input event. An empty fill is still missing.
  const setPageName = (name) => {
    input.value = name;
    if (name.trim()) clearNameError();
  };
  const saveBtn = modal.querySelector('#add-page-save-btn');
  const cancelBtn = modal.querySelector('#add-page-cancel-btn');
  const closeBtn = modal.querySelector('.close-btn');

  // The Starter's room list. Ticking one room, or none, leaves the dialog as it is for one page:
  // its name, and its entities to choose from. Two or more are a page each, named after the room
  // and filled for it, so the name field and the one list give way to the list of pages.
  const nameGroup = input.closest('.form-group');
  function showRoomChecks(show) {
    roomChecks.hidden = !show;
    roomsLabel.hidden = !show;
    roomsHelp.hidden = !show;
    roomLabel.hidden = show;
    roomSelect.hidden = show;
    roomChecks.replaceChildren(
      ...(show ? starterPlan.rooms : []).map((room) => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = room.areaId;
        checkbox.checked = room.areaId === starterPlan.startAreaId;
        const name = document.createElement('span');
        name.className = 'starter-room-name';
        name.textContent = room.name;
        const count = document.createElement('span');
        count.className = 'starter-room-count';
        count.textContent =
          room.count === 1
            ? t('1 control')
            : t('{{count}} controls', { count: formatNumber(room.count) });
        // The space is for the row read as one name ("Attic 11 controls"); it takes no room.
        label.append(checkbox, name, ' ', count);
        return label;
      })
    );
    // A long list of rooms scrolls in its own box, so the entities and the preview under it stay
    // within reach; the room it starts on (not always the first) is brought into view in it.
    const startRow = roomChecks.querySelector('input:checked')?.closest('label');
    if (startRow) {
      const offset = startRow.getBoundingClientRect().top - roomChecks.getBoundingClientRect().top;
      roomChecks.scrollTop += offset - (roomChecks.clientHeight - startRow.offsetHeight) / 2;
    }
  }
  let showingSeveralRooms = false;
  const syncRoomTicks = () => {
    const rooms = tickedRooms();
    const several = rooms.length > 1;
    const wasSeveral = showingSeveralRooms;
    showingSeveralRooms = several;
    if (several && !wasSeveral) {
      const typedName = input.value.trim() !== autoFilledName.trim() ? input.value.trim() : '';
      keptPage = roomSelect.value
        ? { areaId: roomSelect.value, name: typedName, ids: selectedIds(), ticked }
        : null;
    }
    if (keptPage && !rooms.some((room) => room.areaId === keptPage.areaId)) keptPage = null;
    [nameGroup, roomEntities, roomListNote, roomStatus].forEach((element) => {
      element.hidden = several;
    });
    saveBtn.textContent = several
      ? t('Add {{count}} pages', { count: formatNumber(rooms.length) })
      : dialogTitle;
    if (several) {
      clearNameError();
      deviceSearch.hidden = true;
      showAllLabel.hidden = true;
      syncSourceLabel.hidden = false;
      syncSourceHint.hidden = !syncSourceCheckbox.checked;
      updatePreview();
      return;
    }
    // Back to one page: the room that is left, or every entity with none.
    roomSelect.value = rooms[0]?.areaId || '';
    roomSelect.onchange();
    if (keptPage) {
      // The room that is left is the one the person had edited: its ticks are as they left them.
      ({ ticked } = keptPage);
      keptPage = null;
      renderRoomRows();
      updatePreview();
    }
  };
  roomChecks.addEventListener('change', syncRoomTicks);

  let submissionInFlight = false;
  const setSubmissionInFlight = (inFlight) => {
    submissionInFlight = inFlight;
    [...modal.querySelectorAll('input, select, button')].forEach((control) => {
      if (control) control.disabled = inFlight;
    });
  };
  // The launcher the focus trap remembered can be gone by the time the dialog closes: the empty
  // dashboard's button goes with the page it filled, and leaving reorganize mode redraws the
  // header. Fall back so keyboard focus is not dropped.
  const restoreLauncherFocus = () => {
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const addPage = document.querySelector('.qa-tab-add');
      // Outside reorganize mode the launcher that went away was the empty dashboard's button, and
      // the page it filled is where the person is now.
      if (isReorganizeMode && addPage) addPage.focus();
      else focusActiveQuickAccessPage();
    }, 0);
  };
  const closeOptions = {
    remove: true,
    onClosed: () => {
      clearTimeout(searchTimer);
      restoreLauncherFocus();
    },
  };
  const close = () => {
    if (!submissionInFlight) void dialogs.closeDialog(modal, closeOptions);
  };
  const submit = async () => {
    if (submissionInFlight || saveBtn.disabled) return;
    const name = (input?.value || '').trim();
    // Pages for several rooms are named after their rooms.
    if (!name && roomPages().length < 2) {
      // Say what is missing, in words and in the field's own state, and put the caret there.
      nameError.hidden = false;
      input?.setAttribute('aria-invalid', 'true');
      input?.setAttribute('aria-describedby', nameError.id);
      input?.focus();
      return;
    }
    setSubmissionInFlight(true);
    const pages = roomPages();
    let payloadPages = pages;
    if (!payloadPages.length) {
      const source =
        syncSourceCheckbox.checked && !syncSourceLabel.hidden ? getSelectedSource() : null;
      const entityIds = source
        ? resolveDynamicPageEntities(
            { source, entityIds: selectedIds() },
            {
              states: availableStates,
              areas: registry?.areas || [],
              floors: registry?.floors || [],
              labels: registry?.labels || [],
              entityRegistry: registry?.entities || [],
              deviceRegistry: registry?.devices || [],
              customEntityNames: state.CONFIG?.customEntityNames,
            }
          )
        : selectedIds();
      payloadPages = [{ name, entityIds, ...(source ? { source } : {}) }];
    }
    const result = await createQuickAccessPages(payloadPages, { fillEmptyPage: starter });
    if (result.success) {
      void dialogs.closeDialog(modal, closeOptions);
      return;
    }
    if (modal.isConnected) {
      setSubmissionInFlight(false);
      // With several rooms ticked the name field is hidden, and a hidden field takes no focus.
      (pages.length ? saveBtn : input)?.focus();
    }
  };

  // Quick picks: a name for the page and, where the home has a room for it, that room's entities,
  // in one click. They are the home's own rooms once those have loaded: "Office" in a home with
  // no office only renamed the page and left another room's entities ticked. Until then, and in
  // a home with no rooms, Add page offers likely names, which name the page and no more; the
  // Starter is a newcomer's first dialog and offers nothing until the rooms are in.
  const chipsRow = modal.querySelector('.qa-add-chips');
  function showQuickPicks(picks) {
    chipsRow.replaceChildren(
      ...picks.map(({ name, areaId }) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'qa-add-chip';
        chip.dataset.name = name;
        if (areaId) chip.dataset.area = areaId;
        chip.textContent = name;
        return chip;
      })
    );
    chipsRow.closest('.form-group').hidden = !picks.length;
  }
  showQuickPicks(starter ? [] : QUICK_ACCESS_PAGE_PRESETS.map((preset) => ({ name: t(preset) })));
  chipsRow.addEventListener('click', (event) => {
    const chip = event.target.closest?.('.qa-add-chip');
    if (!chip || !input) return;
    setPageName(chip.dataset.name || chip.textContent || '');
    // One of the home's rooms is that room, by its id: two rooms can share a name. A likely name
    // (shown only while no rooms are known) names the page and no more.
    const area =
      chip.dataset.area && registry?.areas.find((entry) => entry.area_id === chip.dataset.area);
    if (area) {
      // The name came from a room, whether or not the room was already the one chosen: a room
      // chosen after this renames the page, as it does after any name the dialog filled in.
      const chipName = input.value;
      autoFilledName = chipName;
      if (roomSelect.value !== area.area_id) {
        roomSelect.value = area.area_id;
        roomSelect.onchange();
        setPageName(chipName);
        autoFilledName = chipName;
      }
    }
    input.focus();
  });

  if (saveBtn) saveBtn.onclick = submit;
  if (cancelBtn) cancelBtn.onclick = close;
  if (closeBtn) closeBtn.onclick = close;

  if (input) input.addEventListener('input', clearNameError);

  // The page name is where typing starts; Enter in it (or in the device search) adds the page.
  dialogs.openDialog(modal, {
    display: null,
    initialFocus: input,
    ...(firstRun ? { describedBy: 'add-page-intro' } : {}),
    dismiss: close,
    onEnter: (event) => {
      if (event.target === input) void submit();
    },
  });
  if (starter || websocket.isConnected?.()) void loadRooms.onclick();
}

// Puts a saved layout back: one picked in Restore dashboard, or the step Undo goes back to (`undo`).
async function restoreDashboard(layout, { activeTabId, undo = false } = {}) {
  if (pendingQuickAccessWrites)
    throw new Error(t('Wait for the current dashboard save to finish.'));
  const current = normalizeQuickAccessConfig(state.CONFIG);
  const next = normalizeQuickAccessConfig({ ...state.CONFIG, ...dashboardSnapshot(layout) });
  // Return to the page the layout was saved on, else stay put, else land on the page now in the
  // current page's position rather than jumping to the first one.
  const tabIds = next.customTabs.map((tab) => tab.id);
  const currentIndex = current.customTabs.findIndex((tab) => tab.id === current.activeTabId);
  next.activeTabId =
    [activeTabId, current.activeTabId].find((id) => tabIds.includes(id)) ??
    tabIds[Math.min(Math.max(currentIndex, 0), tabIds.length - 1)];
  // The layout this replaces gets a restore point of its own, however soon after an edit it comes.
  await persistAuthoritativeConfig(next, { wholeLayout: true, undone: undo });
  renderQuickAccessConfigState();
  if (state.CONFIG?.activeTabId !== current.activeTabId) {
    window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
  }
}

function getQuickAccessTiles() {
  const container = document.getElementById('quick-controls');
  if (!container) return [];
  return Array.from(container.querySelectorAll('.control-item[data-entity-id]')).filter(
    (tile) => !isLeaving(tile) && !tile.inert
  );
}

function getQuickAccessGridColumnCount(container) {
  if (!container || typeof window?.getComputedStyle !== 'function') return 1;
  const columns = window.getComputedStyle(container).gridTemplateColumns || '';
  const count = columns.split(' ').filter(Boolean).length;
  return count > 0 ? count : 1;
}

// Only one tile is in the tab order. Reorganize replaces its device action with Move, while
// Pin, Edit and Remove stay separate stops, just as Controls is outside Reorganize.
function getQuickAccessFocusTarget(tile) {
  return (
    tile.querySelector(isReorganizeMode ? '.tile-reorder-button' : '.tile-primary-button') || tile
  );
}

function syncQuickAccessRovingTabIndex(preferredTile = null) {
  const visibleTiles = getQuickAccessTiles();
  if (!visibleTiles.length) {
    quickAccessRovingIndex = 0;
    return;
  }

  const preferredIndex = preferredTile ? visibleTiles.indexOf(preferredTile) : -1;
  if (preferredIndex >= 0) {
    quickAccessRovingIndex = preferredIndex;
  } else {
    quickAccessRovingIndex = Math.min(Math.max(quickAccessRovingIndex, 0), visibleTiles.length - 1);
  }

  visibleTiles.forEach((tile, index) => {
    const target = getQuickAccessFocusTarget(tile);
    if (target !== tile) tile.removeAttribute('tabindex');
    target.setAttribute('tabindex', index === quickAccessRovingIndex ? '0' : '-1');
  });
}

function focusQuickAccessTile(tile, control = getQuickAccessFocusTarget(tile)) {
  syncQuickAccessRovingTabIndex(tile);
  control.focus();
}

function tileControlSelector(control) {
  return [
    '.rename-btn',
    '.remove-btn',
    '.desktop-pin-quick-toggle',
    '.tile-reorder-button',
    '.tile-details-button',
    '.tile-adjust',
    '.tile-primary-button',
  ].find((selector) => control.matches(selector));
}

// Says something to screen readers without showing anything.
function announceQuickAccessChange(message) {
  let region = document.getElementById('quick-access-announcer');
  if (!region) {
    region = document.createElement('div');
    region.id = 'quick-access-announcer';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    document.body.appendChild(region);
  }
  region.textContent = message;
}

// Puts a tile where another is, the other making way, and saves the order like a drag does.
function moveQuickAccessTile(tile, target, control) {
  const tiles = getQuickAccessTiles();
  const index = tiles.indexOf(tile);
  const targetIndex = tiles.indexOf(target);
  if (index < 0 || targetIndex < 0 || index === targetIndex) return;

  setPickedUpTile(null);
  tile.parentElement.insertBefore(tile, targetIndex > index ? target.nextSibling : target);
  saveQuickAccessOrder(tile);
  // Moving the node drops its focus. Keep the same button under the keyboard at its new place.
  focusQuickAccessTile(tile, control);
  announceQuickAccessChange(
    t('Moved to position {{position}} of {{total}}', {
      position: formatNumber(targetIndex + 1),
      total: formatNumber(tiles.length),
    })
  );
}

// Reorganize mode without a mouse: Alt and an arrow key move the tile that has focus (or one of its
// buttons) to where its neighbour in that direction is.
function handleQuickAccessReorderKeydown(event) {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const tile = event.target?.closest?.('#quick-controls .control-item[data-entity-id]');
  if (!tile) return;

  event.preventDefault();
  const tiles = getQuickAccessTiles();
  const index = tiles.indexOf(tile);
  let targetIndex = getNextQuickAccessFocusIndexByLayout(
    tiles.map((item) => item.getBoundingClientRect()),
    index,
    event.key
  );
  if (targetIndex < 0) {
    // Nothing is laid out to go by: a step is a place in the order.
    targetIndex = getNextQuickAccessFocusIndex(
      index,
      tiles.length,
      event.key,
      1,
      window.getComputedStyle(tile.parentElement).direction || document.documentElement.dir
    );
  }
  moveQuickAccessTile(tile, tiles[targetIndex], event.target);
}

// --- Moving a tile to another page ---

// Moves a tile on the page on screen to the end of another page. The page on screen stays (the
// person may be clearing several tiles off it), and a short note says where the tile went.
function moveQuickAccessTileToPage(entityId, pageId) {
  const config = ensureQuickAccessConfig();
  if (isRightNowPageShowing(config)) return Promise.resolve(null);
  const from = getActiveQuickAccessTab(config);
  const to = config.customTabs.find((tab) => tab.id === pageId);
  const nextConfig = moveTileToQuickAccessView(config, entityId, from?.id, pageId);
  if (!to || JSON.stringify(nextConfig.customTabs) === JSON.stringify(config.customTabs)) {
    return Promise.resolve(null);
  }
  return setQuickAccessConfig(nextConfig).then((result) => {
    if (result.success)
      dialogs.showToast(t('Moved to {{page}}', { page: to.name }), 'success', 1600);
    return result;
  });
}

// The pages a tile's menu offers to move it to: every page of the person's own but the one it is
// on. None for a tile that is on no page (the Right now page's, a primary card's).
function getTileMovePages(tile) {
  const config = ensureQuickAccessConfig();
  if (!tile?.closest?.('#quick-controls') || isRightNowPageShowing(config)) return [];
  const from = getActiveQuickAccessTab(config);
  if (!from?.entityIds.includes(tile.dataset.entityId)) return [];
  return config.customTabs
    .filter((tab) => tab.id !== from.id)
    .map((tab) => ({ id: tab.id, name: tab.name }));
}

// While a tile is dragged, the tab of another of the person's pages under the pointer is where it
// goes if dropped there. Native drags report the pointer with dragover; touch and pen drags, which
// Sortable draws itself, with pointer and touch moves.
let tileDropPageTab = null;
const TILE_DROP_EVENTS = ['dragover', 'drop', 'dragleave', 'pointermove', 'touchmove'];

function findTileDropPageTab(point) {
  if (!point || typeof document.elementFromPoint !== 'function') return null;
  const tab = document
    .elementFromPoint(point.x, point.y)
    ?.closest?.('#quick-access-tabs .quick-access-tab');
  const config = ensureQuickAccessConfig();
  const pageId = tab?.dataset.tab;
  if (!pageId || pageId === config.activeTabId) return null;
  return config.customTabs.some((page) => page.id === pageId) ? tab : null;
}

function getEventPoint(event) {
  const source = event?.touches?.[0] || event?.changedTouches?.[0] || event;
  return Number.isFinite(source?.clientX) && Number.isFinite(source?.clientY)
    ? { x: source.clientX, y: source.clientY }
    : null;
}

function setTileDropPageTab(tab) {
  if (tileDropPageTab === tab) return;
  tileDropPageTab?.classList.remove('tile-drop-target');
  tileDropPageTab = tab;
  tab?.classList.add('tile-drop-target');
}

function trackTileDropTarget(event) {
  // Leaving the window drops nothing on a tab.
  if (event.type === 'dragleave') {
    if (!event.relatedTarget) setTileDropPageTab(null);
    return;
  }
  if (event.type !== 'drop') setTileDropPageTab(findTileDropPageTab(getEventPoint(event)));
  // Over a tab the drop is allowed (no "not here" cursor), and the browser does nothing of its own
  // with what was dropped.
  if (tileDropPageTab && (event.type === 'dragover' || event.type === 'drop')) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  }
}

function startTileDropTracking() {
  setTileDropPageTab(null);
  TILE_DROP_EVENTS.forEach((name) =>
    document.addEventListener(name, trackTileDropTarget, { capture: true, passive: false })
  );
}

// Ends the tracking and returns the page the tile was dropped on, if any.
function stopTileDropTracking(endEvent) {
  TILE_DROP_EVENTS.forEach((name) =>
    document.removeEventListener(name, trackTileDropTarget, { capture: true })
  );
  // A touch drag's last move can be its end.
  const tab = tileDropPageTab || findTileDropPageTab(getEventPoint(endEvent));
  setTileDropPageTab(null);
  return tab?.dataset.tab || null;
}

// Reorganize mode without dragging: select a tile, then the tile that should take its place. The
// selection ends with the move, with Escape, or with leaving reorganize mode.
let pickedUpTile = null;
let lastQuickAccessDragEnd = 0;

function syncQuickAccessMoveState(move) {
  const tile = move.parentElement;
  const name = tile.getAttribute('aria-label');
  const destination = pickedUpTile && pickedUpTile !== tile;
  move.title = destination
    ? t('Move {{name}} to the position of {{target}}', {
        name: pickedUpTile.getAttribute('aria-label'),
        target: name,
      })
    : t('Move {{name}}', { name });
  move.setAttribute('aria-label', move.title);
  if (destination) move.removeAttribute('aria-pressed');
  else move.setAttribute('aria-pressed', String(tile === pickedUpTile));
  tile.classList.toggle('reorder-picked', tile === pickedUpTile);
}

function syncQuickAccessMoveTargets() {
  document
    .querySelectorAll('#quick-controls .tile-reorder-button')
    .forEach(syncQuickAccessMoveState);
}

function setPickedUpTile(tile) {
  if (tile === pickedUpTile) return;
  pickedUpTile?.classList.remove('reorder-picked');
  pickedUpTile = tile;
  syncQuickAccessMoveTargets();
}

function cancelQuickAccessMove() {
  const tile = pickedUpTile;
  setPickedUpTile(null);
  focusQuickAccessTile(tile);
  announceQuickAccessChange(t('Move canceled'));
}

function handleQuickAccessReorderClick(event) {
  if (!isReorganizeMode) return;
  // A drag that ends over a tile can still be followed by a click.
  if (Date.now() - lastQuickAccessDragEnd < 400) return;
  const tile = event.target?.closest?.('#quick-controls .control-item[data-entity-id]');
  // Pin, Edit and Remove do their own work. A click on the tile or its Move button is the
  // same selection, including a button activated by assistive technology.
  if (!tile || tile.inert || event.target.closest('button:not(.tile-reorder-button)')) return;
  selectQuickAccessTileForMove(tile);
}

function selectQuickAccessTileForMove(tile) {
  if (!pickedUpTile?.isConnected) {
    setPickedUpTile(tile);
    focusQuickAccessTile(tile);
    // Said, not shown: the highlight on the tile is the cue, and a toast would cover the tiles
    // that come next.
    announceQuickAccessChange(
      t(
        'Picked up {{name}}. Select the tile whose place it should take, or press Escape to cancel.',
        { name: getQuickAccessTileLabel(tile) }
      )
    );
    return;
  }
  if (pickedUpTile === tile) cancelQuickAccessMove();
  else moveQuickAccessTile(pickedUpTile, tile);
}

function handleQuickAccessGridKeydown(event) {
  if (isReorganizeMode) {
    if (event.altKey) return handleQuickAccessReorderKeydown(event);
    // The other buttons keep their native Enter/Space and leave the plain arrows alone.
    if (!event.target?.matches?.('.tile-reorder-button')) return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const tile = event.target?.closest?.('#quick-controls .control-item');
  if (!tile) return;

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    // A held key repeats about 30 times a second: one press is one action, not a script run
    // dozens of times or a cover flipping between open and stop.
    if (event.repeat) return;
    if (isReorganizeMode) {
      if (!event.shiftKey) selectQuickAccessTileForMove(tile);
    } else if (event.shiftKey) {
      const entity = state.STATES?.[tile.dataset.entityId];
      if (entity && !shouldBlockInteraction(tile)) openEntityControls(entity);
    } else {
      tile.click();
    }
    return;
  }

  const navigationKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!navigationKeys.includes(event.key)) return;

  const container = document.getElementById('quick-controls');
  const visibleTiles = getQuickAccessTiles();
  const currentIndex = visibleTiles.indexOf(tile);
  if (!container || currentIndex < 0) return;

  event.preventDefault();
  // Wide tiles (media players, graphs, spans) make the tile one step on in the DOM a different tile
  // from the one next to it on screen, so the arrows follow where the tiles are drawn.
  let nextIndex = getNextQuickAccessFocusIndexByLayout(
    visibleTiles.map((item) => item.getBoundingClientRect()),
    currentIndex,
    event.key
  );
  if (nextIndex < 0) {
    // Nothing is laid out to go by; count in DOM order.
    nextIndex = getNextQuickAccessFocusIndex(
      currentIndex,
      visibleTiles.length,
      event.key,
      getQuickAccessGridColumnCount(container),
      window.getComputedStyle(container).direction || document.documentElement.dir
    );
    // Left and right stay within the row, and never jump to the far edge of the next one.
    if (
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      Math.abs(
        (visibleTiles[nextIndex] || tile).getBoundingClientRect().top -
          tile.getBoundingClientRect().top
      ) > 1
    ) {
      return;
    }
  }
  const nextTile = visibleTiles[nextIndex];
  if (!nextTile) return;

  focusQuickAccessTile(nextTile);
}

function setupQuickAccessGridKeyboardNavigation() {
  const container = document.getElementById('quick-controls');
  if (!container || container.dataset.keyboardNavigationBound === 'true') return;
  container.addEventListener('keydown', handleQuickAccessGridKeydown);
  // Capturing, as the tiles stop their own clicks while reorganizing.
  container.addEventListener('click', handleQuickAccessReorderClick, true);
  container.dataset.keyboardNavigationBound = 'true';
}

function cachePrimaryCardTemplates() {
  if (!weatherCardTemplate) {
    const weatherCard = document.getElementById('weather-card');
    if (weatherCard) weatherCardTemplate = weatherCard.innerHTML;
  }
  if (!timeCardTemplate) {
    const timeCard = document.getElementById('time-card');
    if (timeCard) timeCardTemplate = timeCard.innerHTML;
  }
}

function getPrimaryCardSelections() {
  return normalizePrimaryCards(state.CONFIG?.primaryCards);
}

function addVisibleEntityCandidate(target, entityId) {
  if (!entityId || typeof entityId !== 'string') return;
  target.add(entityId);
  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  target.add(resolvedEntityId);
}

function isTimerEntityForLiveUpdates(entity) {
  return (
    !!entity?.entity_id &&
    (entity.entity_id.startsWith('timer.') || isTimerLikeSensorEntity(entity))
  );
}

function getDefaultWeatherEntity() {
  const weatherEntities = Object.values(state.STATES || {}).filter(
    (entity) => typeof entity?.entity_id === 'string' && entity.entity_id.startsWith('weather.')
  );
  if (!weatherEntities.length) return null;
  const availableWeatherEntities = weatherEntities.filter(
    (entity) => !WEATHER_UNAVAILABLE_STATES.has(String(entity.state || '').toLowerCase())
  );
  const candidates = availableWeatherEntities.length ? availableWeatherEntities : weatherEntities;
  candidates.sort((a, b) =>
    compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b))
  );
  return candidates[0];
}

function getDefaultWeatherEntityId() {
  return getDefaultWeatherEntity()?.entity_id || null;
}

function resolveSelectedWeatherEntityId() {
  const selectedWeatherEntity = state.CONFIG?.selectedWeatherEntity;
  const selectedEntity = selectedWeatherEntity ? state.STATES?.[selectedWeatherEntity] : null;
  if (
    typeof selectedEntity?.entity_id === 'string' &&
    selectedEntity.entity_id.startsWith('weather.') &&
    !WEATHER_UNAVAILABLE_STATES.has(String(selectedEntity.state || '').toLowerCase())
  ) {
    return selectedWeatherEntity;
  }
  return getDefaultWeatherEntityId();
}

function refreshVisibleTimerEntityFlag() {
  hasVisibleTimerEntities = Array.from(visibleEntityIds).some((entityId) =>
    isTimerEntityForLiveUpdates(state.STATES?.[entityId])
  );
}

function refreshVisibleEntityCache() {
  try {
    const nextVisibleIds = new Set();
    const favorites = getActiveQuickAccessEntityIds();
    favorites.forEach((entityId) => {
      addVisibleEntityCandidate(nextVisibleIds, entityId);
    });

    const [slotOne, slotTwo] = getPrimaryCardSelections();
    [slotOne, slotTwo].forEach((selection) => {
      if (
        selection &&
        selection !== PRIMARY_CARD_NONE &&
        selection !== 'weather' &&
        selection !== 'time' &&
        selection !== PRIMARY_CARD_ENERGY
      ) {
        addVisibleEntityCandidate(nextVisibleIds, selection);
      }
    });
    if ([slotOne, slotTwo].includes(PRIMARY_CARD_ENERGY)) {
      Object.values(normalizeEnergyCard(state.CONFIG?.energyCard)).forEach((entityId) => {
        if (entityId) addVisibleEntityCandidate(nextVisibleIds, entityId);
      });
    }
    isTimeCardVisible = slotOne === 'time' || slotTwo === 'time';

    // A selected weather entity can arrive after the first render, even after a fallback.
    addVisibleEntityCandidate(nextVisibleIds, state.CONFIG?.selectedWeatherEntity);
    addVisibleEntityCandidate(nextVisibleIds, resolveSelectedWeatherEntityId());

    addVisibleEntityCandidate(nextVisibleIds, state.CONFIG?.primaryMediaPlayer);

    // Sensors plotted inside a graph are visible even though they have no tile of their own.
    getComparisonGraphEntityIds(state.CONFIG || {}).forEach((entityId) => {
      addVisibleEntityCandidate(nextVisibleIds, entityId);
    });

    visibleEntityIds.clear();
    nextVisibleIds.forEach((entityId) => {
      visibleEntityIds.add(entityId);
    });

    refreshVisibleTimerEntityFlag();
  } catch (error) {
    console.error('Error refreshing visible entity cache:', error);
  }
}

function isEntityVisible(entityId) {
  if (!entityId || typeof entityId !== 'string') return false;
  if (visibleEntityIds.size === 0) return true;
  if (visibleEntityIds.has(entityId)) return true;

  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  return visibleEntityIds.has(resolvedEntityId);
}

function getTickTargets() {
  const primaryPlayer = state.CONFIG?.primaryMediaPlayer;
  const mediaEntity = primaryPlayer ? state.STATES?.[primaryPlayer] : null;
  return {
    timeVisible: isTimeCardVisible,
    hasVisibleTimers: hasVisibleTimerEntities,
    mediaEntity: isMediaTileVisible && mediaEntity?.state === 'playing' ? mediaEntity : null,
  };
}

// The primary light card's warm icon and glow key on the card's own data-state, and the card
// outlives the control inside it, so every repaint of that control has to refresh it too.
function syncPrimaryCardState(cardEl, entity) {
  const displayState = getEntityForDisplay(entity)?.state;
  if (displayState) {
    cardEl.dataset.state = displayState;
  } else {
    cardEl.removeAttribute('data-state');
  }
}

function renderPrimaryEntityCard(cardEl, entityId) {
  if (!cardEl) return;

  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  const entity = state.STATES[resolvedEntityId];
  emitUiDebug('primary.render_entity_card', {
    requestedEntityId: entityId,
    resolvedEntityId,
    entityFound: !!entity,
  });
  const control = entity ? createControlElement(entity) : createUnavailableElement(entityId);

  control.dataset.primaryCard = 'true';
  if (!entity && control.classList.contains('repairable')) {
    control.setAttribute('tabindex', '0');
    control.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      control.click();
    });
  }

  cardEl.classList.add('primary-entity-card');
  cardEl.classList.toggle('primary-light-card', resolvedEntityId.startsWith('light.'));
  cardEl.dataset.primaryType = 'entity';
  cardEl.dataset.entityId = resolvedEntityId;
  syncPrimaryCardState(cardEl, entity);

  cardEl.innerHTML = '';
  cardEl.appendChild(control);
}

function renderPrimaryCard(cardEl, selection, slotIndex) {
  if (!cardEl) return;

  cardEl.dataset.primarySlot = String(slotIndex);
  cardEl.classList.remove(
    'weather-card',
    'time-card',
    'entity-card',
    'primary-entity-card',
    'primary-light-card',
    'energy-card',
    'unavailable-entity',
    'primary-card-hidden'
  );
  cardEl.removeAttribute('data-entity-id');
  cardEl.removeAttribute('data-state');
  ['tabindex', 'role', 'aria-label', 'aria-haspopup', 'aria-keyshortcuts'].forEach((name) =>
    cardEl.removeAttribute(name)
  );
  cardEl.title = '';

  if (selection === PRIMARY_CARD_NONE) {
    cardEl.dataset.primaryType = 'none';
    cardEl.classList.add('primary-card-hidden');
    cardEl.innerHTML = '';
    return;
  }

  if (selection === 'weather') {
    cardEl.dataset.primaryType = 'weather';
    cardEl.classList.add('weather-card');
    cardEl.title = t('Click to view weather forecast');
    cardEl.innerHTML = weatherCardTemplate || '';
    // Keyboard users open the weather picker with Enter, Space, Shift+Enter or the menu key.
    cardEl.tabIndex = 0;
    cardEl.setAttribute('role', 'button');
    cardEl.setAttribute('aria-haspopup', 'dialog');
    cardEl.setAttribute('aria-keyshortcuts', 'Enter Space Shift+Enter');
    // The markup was saved in the startup language; relabel its icons for the current one.
    translateDocument(cardEl);
    return;
  }

  if (selection === 'time') {
    cardEl.dataset.primaryType = 'time';
    cardEl.classList.add('time-card');
    cardEl.title = t('Current time');
    cardEl.innerHTML = timeCardTemplate || '';
    translateDocument(cardEl);
    return;
  }

  if (selection === PRIMARY_CARD_ENERGY) {
    renderEnergyCard(cardEl);
    return;
  }

  renderPrimaryEntityCard(cardEl, selection);
}

/**
 * Draws the Energy card: one row per sensor chosen in Settings, in a fixed order. The card is
 * redrawn from state whenever one of its sensors reports (see refreshEnergyCards).
 */
function renderEnergyCard(cardEl) {
  cardEl.dataset.primaryType = PRIMARY_CARD_ENERGY;
  cardEl.classList.add('energy-card');
  cardEl.setAttribute('role', 'group');
  cardEl.setAttribute('aria-label', t('Energy'));
  cardEl.textContent = '';

  const content = document.createElement('div');
  content.className = 'energy-card-content';
  const title = document.createElement('span');
  title.className = 'energy-card-title';
  title.textContent = t('Energy');
  content.appendChild(title);

  const rows = getEnergyCardRows(state.CONFIG?.energyCard, state.STATES);
  if (!rows.length) {
    const empty = document.createElement('span');
    empty.className = 'energy-card-empty';
    empty.textContent = t('Choose energy sensors in Settings.');
    content.appendChild(empty);
    cardEl.appendChild(content);
    return;
  }

  const labels = {
    solarEntity: t('Solar'),
    gridEntity: t('Grid'),
    batteryEntity: t('Battery'),
    homeEntity: t('Home'),
  };
  const list = document.createElement('dl');
  list.className = 'energy-card-rows';
  rows.forEach((row) => {
    const entity = state.STATES?.[row.entityId];
    const item = document.createElement('div');
    item.className = 'energy-card-row';
    item.dataset.role = row.role;
    if (entity) item.title = utils.getEntityDisplayName(entity);

    const label = document.createElement('dt');
    label.className = 'energy-card-label';
    label.textContent = labels[row.role];
    const value = document.createElement('dd');
    value.className = 'energy-card-value';
    value.textContent = row.text ?? t('No data');
    item.append(label, value);

    if (row.direction) {
      const direction = document.createElement('span');
      direction.className = 'energy-card-direction';
      direction.dataset.direction = row.direction;
      direction.textContent = row.direction === 'import' ? t('Importing') : t('Exporting');
      value.appendChild(direction);
    }
    list.appendChild(item);
  });
  content.appendChild(list);
  cardEl.appendChild(content);
}

/** Redraws an Energy card when one of its sensors changes. */
function refreshEnergyCards(entityId) {
  if (!hasEnergyCardEntities(state.CONFIG?.energyCard)) return;
  if (!Object.values(normalizeEnergyCard(state.CONFIG.energyCard)).includes(entityId)) return;
  document
    .querySelectorAll('.status-card[data-primary-type="energy"]')
    .forEach((cardEl) => renderEnergyCard(cardEl));
}

function renderPrimaryCards() {
  try {
    const weatherCard = document.getElementById('weather-card');
    const timeCard = document.getElementById('time-card');
    if (!weatherCard || !timeCard) return;
    const grid = document.querySelector('.status-grid');

    cachePrimaryCardTemplates();

    const [slotOne, slotTwo] = getPrimaryCardSelections();
    renderPrimaryCard(weatherCard, slotOne, 1);
    renderPrimaryCard(timeCard, slotTwo, 2);

    if (grid) {
      const visibleCount = [slotOne, slotTwo].filter(
        (selection) => selection !== PRIMARY_CARD_NONE
      ).length;
      grid.classList.toggle('single-card', visibleCount === 1);
      grid.classList.toggle('primary-cards-hidden', visibleCount === 0);
      grid.classList.remove('primary-cards-weather-only');
    }

    if (slotOne === 'weather' || slotTwo === 'weather') {
      updateWeatherFromHA();
    }
    isTimeCardVisible = slotOne === 'time' || slotTwo === 'time';
    // The renderer's tick keeps the clock current; this only draws it once for a card that has just
    // appeared.
    if (isTimeCardVisible) updateTimeDisplay();
    refreshVisibleEntityCache();
  } catch (error) {
    console.error('[UI] Error rendering primary cards:', error);
  }
}

function syncReorganizeButton() {
  const button = document.getElementById('reorganize-quick-controls-btn');
  if (!button) return;

  // A language change while reorganizing must keep the Done action and its Escape hint.
  const name = isReorganizeMode ? 'Save and exit reorganize mode (Esc)' : 'Reorganize Quick Access';
  button.dataset.i18nTitle = name;
  // Voice controls should accept the words printed on the button, even when only its icon fits.
  button.dataset.i18nAriaLabel = isReorganizeMode ? 'Done' : 'Edit';
  button.classList.toggle('reorganize-active', isReorganizeMode);
  const label = document.createElement('span');
  label.className = 'qa-action-label';
  label.dataset.i18n = button.dataset.i18nAriaLabel;
  button.replaceChildren(createLineIcon(isReorganizeMode ? 'check' : 'pencil'), label);
  translateDocument(button);
  fitQuickAccessActionLabels(button.closest('.quick-access-header'));
}

function toggleReorganizeMode() {
  try {
    // Clear any active long-press timers to prevent state inconsistency
    clearAllPressTimers();

    // The Right now page has nothing to arrange: reorganizing works on the person's own page, which
    // is drawn first so the drag and the saved order are about its tiles.
    if (!isReorganizeMode) leaveRightNowPage();

    isReorganizeMode = !isReorganizeMode;
    const container = document.getElementById('quick-controls');
    const focusedTile = document.activeElement?.closest('#quick-controls .control-item');
    syncReorganizeButton();

    if (isReorganizeMode) {
      quickAccessOrderChanged = false;
      lastQuickAccessDragEnd = 0;
      container.classList.add('reorganize-mode');

      // Initialize SortableJS for drag-and-drop
      sortableInstance = Sortable.create(container, {
        animation: 150,
        ghostClass: 'sortable-ghost',
        chosenClass: 'sortable-chosen',
        dragClass: 'sortable-drag',
        handle: '.control-item', // Allow dragging by any part of the item
        filter: '.remove-btn, .rename-btn, .desktop-pin-quick-toggle', // Ignore edit controls
        preventOnFilter: false, // Allow clicks on filtered elements
        onStart: () => startTileDropTracking(),
        onEnd: (evt) => {
          lastQuickAccessDragEnd = Date.now();
          setPickedUpTile(null);
          // Dropped on another page's tab: the tile goes to that page, and the order it was
          // dragged through on the way is not saved (the redraw puts it back).
          const pageId = stopTileDropTracking(evt?.originalEvent);
          const entityId = evt?.item?.dataset?.entityId;
          if (pageId && entityId) {
            void moveQuickAccessTileToPage(entityId, pageId);
            return;
          }
          // SortableJS has already reordered the DOM
          // Just save the new order (pass moved item for duplicate cleanup)
          saveQuickAccessOrder(evt?.item || null);
          syncQuickAccessRovingTabIndex(evt?.item);
        },
      });

      addRemoveButtons();
      // A status region must be in the page before the first pickup is announced.
      announceQuickAccessChange('');
      addEscapeKeyListener();
      window.electronAPI.setDesktopPinEditMode(true).catch((error) => {
        console.error('Failed to enable desktop pin edit mode:', error);
      });
      // A notice, not a question: passive, so it cannot swallow the first drag it sits over. The
      // Alt key is named as this keyboard prints it: Option on a Mac.
      dialogs.showToast(
        t('Reorganize mode on. Drag or press {{modifier}}+arrow keys to reorder. Esc to finish.', {
          modifier: accelerators.formatAccelerator('Alt', window.electronAPI?.platform),
        }),
        'info',
        4500,
        { passive: true }
      );
    } else {
      // Destroy Sortable instance
      if (sortableInstance) {
        sortableInstance.destroy();
        sortableInstance = null;
      }

      closeAddPageModal();
      setPickedUpTile(null);
      announceQuickAccessChange('');
      container.classList.remove('reorganize-mode');
      saveQuickAccessOrder();
      removeRemoveButtons();
      removeEscapeKeyListener();
      window.electronAPI.setDesktopPinEditMode(false).catch((error) => {
        console.error('Failed to disable desktop pin edit mode:', error);
      });
      if (quickAccessOrderChanged) {
        dialogs.showToast(t('Quick Access order saved'), 'success', 2000);
      }
      quickAccessOrderChanged = false;
    }

    // Entering from a tile's menu or finishing with Escape replaces the focused action. The
    // header's Reorganize/Done button, on the other hand, keeps focus when used directly.
    syncQuickAccessRovingTabIndex(focusedTile);
    if (focusedTile && !focusedTile.inert) getQuickAccessFocusTarget(focusedTile).focus();

    // Refresh the tab bar and dynamic page banner so page-management affordances
    // reflect the new reorganize state.
    const config = ensureQuickAccessConfig();
    renderQuickAccessTabs(config);
    syncDynamicPageBanner(
      container,
      getActiveQuickAccessTab(config),
      isRightNowPageShowing(config),
      getActiveQuickAccessEntityIds().length
    );
  } catch (error) {
    console.error('Error toggling reorganize mode:', error);
  }
}

/**
 * Leaves Reorganize mode if it is on. Main calls for this when it ended the pins' edit mode itself
 * (it hid the window, taking the exit controls with it), so the dashboard does not come back
 * reorganizing while the pins are no longer editable.
 */
function exitReorganizeMode() {
  if (isReorganizeMode) toggleReorganizeMode();
}

/** Turns Reorganize mode on if it is off: the tile menu's Reorganize item, which never toggles. */
function enterReorganizeMode() {
  if (!isReorganizeMode) toggleReorganizeMode();
}

/** Opens a Quick Access tile's settings, as its pencil in Reorganize mode does: the tile menu. */
function openTileSettings(entityId) {
  showRenameModal(entityId);
}

function addRemoveButtons() {
  try {
    const controls = document.querySelectorAll('#quick-controls .control-item');
    controls.forEach((item) => {
      addButtonsToElement(item);
    });
  } catch (error) {
    console.error('Error adding remove buttons:', error);
  }
}

function removeRemoveButtons() {
  try {
    document.querySelectorAll('#quick-controls .control-item').forEach((item) => {
      item
        .querySelectorAll('.remove-btn, .rename-btn, .desktop-pin-quick-toggle')
        .forEach((btn) => btn.remove());
      restoreQuickAccessTileActions(item);
    });
  } catch (error) {
    console.error('Error removing remove buttons:', error);
  }
}

// What a tile is called, for the labels of its edit buttons.
function getQuickAccessTileLabel(item) {
  const name = item.querySelector('.control-name, .comparison-graph-title')?.textContent.trim();
  return name || item.dataset.entityId || '';
}

// A device's controls and title keep getting refreshed while the page is being arranged.
// Expose only the actions that work now, including on single-action tiles and placeholders.
function syncQuickAccessMoveButton(item, name) {
  syncQuickAdjust(item);
  let move = item.querySelector('.tile-reorder-button');
  if (!move) {
    move = document.createElement('button');
    move.type = 'button';
    move.className = 'tile-reorder-button';
    move.tabIndex = -1;
    move.setAttribute(
      'aria-keyshortcuts',
      'Enter Space Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown'
    );
    move.setAttribute(
      'aria-description',
      t(
        'Press Enter or Space to pick up or drop a tile. Use the arrow keys to choose a position. Escape cancels. {{modifier}}+arrow keys move the tile directly.',
        {
          modifier: accelerators.formatAccelerator('Alt', window.electronAPI?.platform),
        }
      )
    );
    item.prepend(move);
  }
  if (item.hasAttribute('title')) {
    move.dataset.deviceTitle = item.title;
    item.removeAttribute('title');
  }
  item.setAttribute('role', 'group');
  item.setAttribute('aria-label', name);
  // A rename of the picked tile also changes the action on every destination.
  if (item === pickedUpTile) syncQuickAccessMoveTargets();
  else syncQuickAccessMoveState(move);
  item.removeAttribute('tabindex');
  item.removeAttribute('aria-keyshortcuts');
  item.removeAttribute('aria-describedby');
  item.querySelectorAll('.tile-primary-button, .tile-details-button').forEach((button) => {
    button.hidden = true;
    button.tabIndex = -1;
    button.removeAttribute('aria-keyshortcuts');
  });
  const unavailable = item.querySelector('.unavailable-state');
  if (unavailable) {
    item.classList.remove('repairable');
    unavailable.textContent = t('Unavailable');
  }
}

function restoreQuickAccessTileActions(item) {
  const entityId = item.dataset.entityId;
  if (isDevelopmentClimateOverlayEntity(entityId)) item.inert = false;
  const move = item.querySelector('.tile-reorder-button');
  if (!move) return;
  if (move.dataset.deviceTitle !== undefined) item.title = move.dataset.deviceTitle;
  move.remove();
  syncQuickAdjust(item);
  if (isComparisonGraphId(entityId)) return;
  item.querySelectorAll('.tile-primary-button, .tile-details-button').forEach((button) => {
    button.hidden = false;
    button.removeAttribute('tabindex');
  });
  applyQuickAccessDeviceActions(item, getQuickAccessTileLabel(item));
  if (item.classList.contains('unavailable-entity'))
    updateExistingUnavailableControl(item, entityId);
}

// The Reorganize chips (edit, duplicate, remove) draw with the same line icons as the pin beside
// them, so a tile's three round buttons share one weight and style.
function setChipIcon(button, name, size) {
  const icon = setLineIconContent(button, name);
  icon.setAttribute('width', String(size));
  icon.setAttribute('height', String(size));
}

function addButtonsToElement(item) {
  try {
    if (!item || item.dataset.primaryCard === 'true') return;
    if (isDevelopmentClimateOverlayEntity(item.dataset.entityId)) {
      item.inert = true;
      return;
    }

    // A placeholder stands in for something Home Assistant has not reported: there is nothing
    // to edit or pin, only to remove.
    const isPlaceholder = item.classList.contains('unavailable-entity');

    // Add rename button
    if (!isPlaceholder && !item.querySelector('.rename-btn')) {
      const renameBtn = document.createElement('button');
      renameBtn.className = 'rename-btn';
      setChipIcon(renameBtn, 'pencil', 14);
      renameBtn.title = t('Edit tile settings');
      renameBtn.setAttribute('draggable', 'false');
      renameBtn.addEventListener(
        'mousedown',
        (e) => {
          e.stopPropagation();
        },
        true
      );
      renameBtn.addEventListener(
        'dragstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          return false;
        },
        true
      );
      renameBtn.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          e.preventDefault();
          showRenameModal(item.dataset.entityId);
        },
        true
      );
      item.appendChild(renameBtn);
    }

    // Add remove button (synced pages follow Home Assistant membership, so tiles are not removed individually)
    const activeTabIsDynamic = isDynamicPage(getActiveQuickAccessTab(state.CONFIG));
    if (!activeTabIsDynamic && !item.querySelector('.remove-btn')) {
      const removeBtn = document.createElement('button');
      removeBtn.className = 'remove-btn';
      setChipIcon(removeBtn, 'x', 16);
      // Named as the dialog it opens is: the tile goes from this page, not from every page.
      removeBtn.title = t('Remove tile');
      removeBtn.setAttribute('draggable', 'false');
      removeBtn.addEventListener(
        'mousedown',
        (e) => {
          e.stopPropagation();
        },
        true
      );
      removeBtn.addEventListener(
        'dragstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          return false;
        },
        true
      );
      removeBtn.addEventListener(
        'click',
        async (e) => {
          e.stopPropagation();
          e.preventDefault();

          const entityId = item.dataset.entityId;
          // Removing a graph tile deletes the graph, so it says that, with the words of the
          // editor's own Delete. Any other tile is named as the tile shows itself: its custom
          // name, or the name a missing entity's placeholder carries, never a bare id.
          const confirmed = await (isComparisonGraphId(entityId)
            ? dialogs.showConfirm(t('Delete graph'), t('This removes the graph and its tile.'), {
                confirmText: t('Delete'),
                confirmClass: 'btn-danger',
              })
            : dialogs.showConfirm(
                // The question below names the page; the title does not claim a wider scope.
                t('Remove tile'),
                // Removing a tile takes it off the page it is on; the same entity on another page stays.
                t('Remove “{{name}}” from “{{page}}”?', {
                  name: getQuickAccessTileLabel(item),
                  page: getActiveQuickAccessTab(state.CONFIG)?.name || '',
                }),
                { confirmText: t('Remove'), confirmClass: 'btn-danger' }
              ));

          if (confirmed) {
            await removeFromQuickAccess(entityId);
          }
        },
        true
      );
      item.appendChild(removeBtn);
    }

    // The buttons are named for their tile, as the icons inside them only say "Edit" and "Close".
    // Tiles are reused when renamed, so this runs every time.
    const tileName = getQuickAccessTileLabel(item);
    syncQuickAccessMoveButton(item, tileName);
    item
      .querySelector('.rename-btn')
      ?.setAttribute('aria-label', t('Edit settings for {{name}}', { name: tileName }));
    const pageName = getActiveQuickAccessTab(state.CONFIG)?.name || '';
    item
      .querySelector('.remove-btn')
      ?.setAttribute(
        'aria-label',
        t('Remove {{name}} from {{page}}', { name: tileName, page: pageName })
      );

    if (!isPlaceholder) syncQuickAccessControlButton(item, item.dataset.entityId);
  } catch (error) {
    console.error('Error adding buttons to element:', error);
  }
}

function showRenameModal(entityId) {
  try {
    // Graph tiles are not entities; their Edit button opens the graph editor instead.
    if (isComparisonGraphId(entityId)) {
      showComparisonGraphModal(entityId);
      return;
    }

    const entity = state.STATES[entityId];
    if (!entity) return;

    // The name the tile shows: its custom name, Home Assistant's, or the entity id in words. The
    // bare id ('switch.no_name') is never shown for a tile titled 'no name'.
    let currentName = utils.getEntityDisplayName(entity);
    const hasValueSizeControl = isQuickAccessTileValueSizeApplicable(entity);
    const hasCameraPreviewControl = getEntityDomain(entity.entity_id) === 'camera';
    const hasChartControl = isQuickAccessSensorChartApplicable(entity);
    const hasTrayControl = !!getRendererHost().capabilities?.supportsTray;
    const desktopPinSupport = getDesktopPinSupportInfo(entity);
    const desktopPinFamily = desktopPinSupport.supported ? desktopPinSupport.family : '';
    // A scene pin's name is all it shows, sized to fill the pin, and its icon is not hidden, so its
    // tile has no pin text, name or icon choice that would change anything.
    const hasDesktopPinControl = !!desktopPinFamily && desktopPinFamily !== 'scene';
    // Climate, media and timer pins draw no icon of their own, so they have none to hide.
    const hasDesktopPinIconControl =
      hasDesktopPinControl && !['climate', 'media', 'timer'].includes(desktopPinFamily);
    // The pin's own choices; '' follows Settings > Readability.
    let currentPinTextSize = getDesktopPinTextSizeOverride(entityId);
    let currentPinNameSize = getDesktopPinNameSizeOverride(entityId);
    let currentPinIcon = getDesktopPinIconOverride(entityId);
    let currentValueSize = getQuickAccessTileValueSize(entityId);
    let currentCameraPreviewRefresh = getCameraPreviewPreference(entityId);
    let currentChartType = getQuickAccessTileChartType(entityId);
    let currentGaugeRange = getQuickAccessTileGaugeRange(entityId);
    let currentTrayEnabled = isEntityInTray(entityId);
    let currentTileColor = getQuickAccessTileColor(entityId);
    let currentTrayOptions = trayEntitySupport.normalizeTrayEntityOptions(
      state.CONFIG.trayEntities?.[entityId]
    );
    const supportsTrayColor = window.electronAPI?.platform !== 'darwin';
    const valueSizeOptionsMarkup = QUICK_ACCESS_TILE_VALUE_SIZE_LABELS.map(
      (option) => `
                <option value="${escapeHtmlAttribute(option.value)}"${option.value === currentValueSize ? ' selected' : ''}>${utils.escapeHtml(t(option.label))}</option>`
    ).join('');
    const valueSizeControlMarkup = hasValueSizeControl
      ? `
          <div class="form-group">
            <label for="tile-value-size-select">${utils.escapeHtml(t('Value font size'))}</label>
            <select id="tile-value-size-select" class="form-control">
              ${valueSizeOptionsMarkup}
            </select>
            <div class="form-help">${utils.escapeHtml(t('Adjusts the state or readout text size for this Quick Access tile.'))}</div>
          </div>`
      : '';
    const chartOptionsMarkup = SENSOR_TILE_CHART_OPTIONS.map(
      (option) => `
                <option value="${escapeHtmlAttribute(option.value)}"${option.value === currentChartType ? ' selected' : ''}>${utils.escapeHtml(t(option.label))}</option>`
    ).join('');
    const formatGaugeBoundInput = (value) =>
      value === null ? '' : escapeHtmlAttribute(String(value));
    const chartControlMarkup = hasChartControl
      ? `
          <div class="form-group">
            <label for="tile-chart-type-select">${utils.escapeHtml(t('Chart'))}</label>
            <select id="tile-chart-type-select" class="form-control">
              ${chartOptionsMarkup}
            </select>
            <div class="form-help">${utils.escapeHtml(t('Choose how this sensor tile visualizes its value.'))}</div>
          </div>
          <div class="form-group tile-gauge-range-setting" id="tile-gauge-range-group"${currentChartType === 'gauge' ? '' : ' hidden'}>
            <label for="tile-gauge-min-input">${utils.escapeHtml(t('Gauge range'))}</label>
            <div class="tile-gauge-range-inputs">
              <input type="number" step="any" id="tile-gauge-min-input" class="form-control" value="${formatGaugeBoundInput(currentGaugeRange.min)}" placeholder="${escapeHtmlAttribute(t('Auto'))}" aria-label="${escapeHtmlAttribute(t('Min'))}">
              <span class="tile-gauge-range-separator" aria-hidden="true">–</span>
              <input type="number" step="any" id="tile-gauge-max-input" class="form-control" value="${formatGaugeBoundInput(currentGaugeRange.max)}" placeholder="${escapeHtmlAttribute(t('Auto'))}" aria-label="${escapeHtmlAttribute(t('Max'))}">
            </div>
            <div class="form-help">${utils.escapeHtml(t('Leave a field blank to size that side of the gauge automatically from the sensor unit, attributes, or recent history.'))}</div>
          </div>`
      : '';
    // The colours on offer are the accent presets and the user's own custom colours, each once.
    // The tile keeps the hex colour itself, so a custom colour deleted later stays on the tile.
    const tileColorChoices = [];
    (uiUtils.getAccentThemes?.() || []).forEach((theme) => {
      const color = getTileColorStyle(theme.color)?.color;
      if (color && !tileColorChoices.some((choice) => choice.color === color)) {
        tileColorChoices.push({ color, name: theme.name });
      }
    });
    const tileColorOptionMarkup = (color, name, { extraClass = '', visibleLabel = '' } = {}) => `
                <label class="tile-color-option${extraClass}" title="${escapeHtmlAttribute(name)}">
                  <input type="radio" name="tile-color" value="${escapeHtmlAttribute(color)}"${color === currentTileColor ? ' checked' : ''}${visibleLabel ? ` aria-label="${escapeHtmlAttribute(name)}"` : ''}>
                  <span class="tile-color-swatch" aria-hidden="true"${color ? ` style="--swatch: ${escapeHtmlAttribute(color)}"` : ''}></span>
                  ${visibleLabel ? `<span aria-hidden="true">${utils.escapeHtml(visibleLabel)}</span>` : `<span class="sr-only">${utils.escapeHtml(name)}</span>`}
                </label>`;
    const tileColorControlMarkup = `
          <fieldset class="form-group tile-color-setting">
            <legend class="form-label">${utils.escapeHtml(t('Tile color'))}</legend>
            <div class="tile-color-swatches">
              ${tileColorOptionMarkup('', t('Use the accent color'), { extraClass: ' tile-color-option-accent', visibleLabel: t('Accent') })}
              ${tileColorChoices.map((choice) => tileColorOptionMarkup(choice.color, choice.name)).join('')}
              <input type="color" id="tile-color-custom" class="tile-color-custom" value="${escapeHtmlAttribute((currentTileColor || tileColorChoices[0]?.color || '#64B5F6').toLowerCase())}" title="${escapeHtmlAttribute(t('Pick another color'))}" aria-label="${escapeHtmlAttribute(t('Pick another color'))}"${currentTileColor && !tileColorChoices.some((choice) => choice.color === currentTileColor) ? ' data-selected="true"' : ''}>
            </div>
            <div class="form-help">${utils.escapeHtml(t("Colors this tile's icon, its controls and its glow when it is on. High contrast keeps its own colors."))}</div>
          </fieldset>`;
    const trayControlMarkup = hasTrayControl
      ? `
          <div class="form-group tile-tray-setting">
            <label>
              <input type="checkbox" id="tile-tray-checkbox"${currentTrayEnabled ? ' checked' : ''} />
              <span>${utils.escapeHtml(t('Show in system tray'))} (${utils.escapeHtml(t('Beta'))})</span>
            </label>
            <div class="form-help">${utils.escapeHtml(t("Shows this entity's current value as its own icon in the system tray."))}</div>
          </div>
          <div id="tile-tray-options"${currentTrayEnabled ? '' : ' hidden'}>
            <div class="form-group">
              <label for="tile-tray-label">${utils.escapeHtml(t('Tray short name'))}</label>
              <input id="tile-tray-label" class="form-control" maxlength="12" value="${escapeHtmlAttribute(currentTrayOptions.label || '')}" placeholder="${escapeHtmlAttribute(t('Optional'))}">
              <div class="form-help">${utils.escapeHtml(t('Prefixes menu-bar values on macOS; identifies icons in tooltips and menus on Windows and Linux.'))}</div>
            </div>
            ${
              supportsTrayColor
                ? `<div class="form-group">
              <label for="tile-tray-color">${utils.escapeHtml(t('Tray icon color'))}</label>
              <select id="tile-tray-color" class="form-control">
                ${[
                  ['auto', 'Automatic'],
                  ['blue', 'Blue'],
                  ['cyan', 'Cyan'],
                  ['purple', 'Purple'],
                  ['pink', 'Pink'],
                  ['orange', 'Orange'],
                ]
                  .map(
                    ([value, label]) =>
                      `<option value="${value}"${value === (currentTrayOptions.color || 'auto') ? ' selected' : ''}>${utils.escapeHtml(t(label))}</option>`
                  )
                  .join('')}
              </select>
              <div class="form-help">${utils.escapeHtml(t('Choose a color to tell values apart. Offline and unavailable values always use the warning color.'))}</div>
            </div>`
                : ''
            }
          </div>`
      : '';
    const pinOptionMarkup = (value, label, current) => `
                <option value="${escapeHtmlAttribute(value)}"${value === current ? ' selected' : ''}>${utils.escapeHtml(label)}</option>`;
    const defaultPinTextSizeLabel =
      DESKTOP_PIN_TEXT_SIZE_LABELS.find((option) => option.value === getDesktopPinDefaultTextSize())
        ?.label || 'Normal';
    const pinTextSizeOptionsMarkup = [
      pinOptionMarkup(
        '',
        t('Same as all pins ({{setting}})', { setting: t(defaultPinTextSizeLabel) }),
        currentPinTextSize
      ),
      ...DESKTOP_PIN_TEXT_SIZE_LABELS.map((option) =>
        pinOptionMarkup(option.value, t(option.label), currentPinTextSize)
      ),
    ].join('');
    // Unset in Settings, a pin's name grows with its own text size, so "Same as all pins" would say
    // something it does not do.
    const defaultPinNameSize = getDesktopPinDefaultNameSize();
    const defaultPinNameSizeLabel = defaultPinNameSize
      ? t('Same as all pins ({{setting}})', {
          setting: t(
            DESKTOP_PIN_TEXT_SIZE_LABELS.find((option) => option.value === defaultPinNameSize).label
          ),
        })
      : t('Same as text size');
    const pinNameSizeOptionsMarkup = [
      pinOptionMarkup('', defaultPinNameSizeLabel, currentPinNameSize),
      ...DESKTOP_PIN_TEXT_SIZE_LABELS.map((option) =>
        pinOptionMarkup(option.value, t(option.label), currentPinNameSize)
      ),
    ].join('');
    const pinIconOptionsMarkup = [
      pinOptionMarkup(
        '',
        t('Same as all pins ({{setting}})', {
          setting: areDesktopPinIconsShownByDefault()
            ? translateInContext('Pin icon: Shown', 'Shown')
            : translateInContext('Pin icon: Hidden', 'Hidden'),
        }),
        currentPinIcon
      ),
      pinOptionMarkup('shown', translateInContext('Pin icon: Shown', 'Shown'), currentPinIcon),
      pinOptionMarkup('hidden', translateInContext('Pin icon: Hidden', 'Hidden'), currentPinIcon),
    ].join('');
    const desktopPinControlMarkup = hasDesktopPinControl
      ? `
          <div class="tile-pin-setting">
            <div class="form-group">
              <label for="tile-pin-text-size-select">${utils.escapeHtml(t('Pin text size'))}</label>
              <select id="tile-pin-text-size-select" class="form-control">
                ${pinTextSizeOptionsMarkup}
              </select>
              <div class="form-help">${utils.escapeHtml(t("Enlarges the reading on this tile's desktop pin, and the name unless it has a size of its own."))}</div>
            </div>
            <div class="form-group">
              <label for="tile-pin-name-size-select">${utils.escapeHtml(t('Pin name size'))}</label>
              <select id="tile-pin-name-size-select" class="form-control">
                ${pinNameSizeOptionsMarkup}
              </select>
              <div class="form-help">${utils.escapeHtml(t("The name at the top of this tile's desktop pin."))}</div>
            </div>
            ${
              hasDesktopPinIconControl
                ? `<div class="form-group">
              <label for="tile-pin-icon-select">${utils.escapeHtml(t('Pin icon'))}</label>
              <select id="tile-pin-icon-select" class="form-control">
                ${pinIconOptionsMarkup}
              </select>
              <div class="form-help">${utils.escapeHtml(t('Without the icon, the reading gets its space.'))}</div>
            </div>`
                : ''
            }
          </div>`
      : '';
    const cameraPreviewOptionsMarkup = camera.CAMERA_PREVIEW_REFRESH_OPTIONS.map(
      (option) => `
                <option value="${escapeHtmlAttribute(option.value)}"${option.value === currentCameraPreviewRefresh ? ' selected' : ''}>${utils.escapeHtml(t(option.label))}</option>`
    ).join('');
    const cameraPreviewControlMarkup = hasCameraPreviewControl
      ? `
          <div class="form-group camera-preview-setting">
            <label for="camera-preview-refresh-select">${utils.escapeHtml(t('Camera preview'))}</label>
            <select id="camera-preview-refresh-select" class="form-control">
              <option value="">${utils.escapeHtml(t('Automatic'))}</option>
              ${cameraPreviewOptionsMarkup}
            </select>
            <div class="form-help">${utils.escapeHtml(t("Live mode uses the authenticated camera stream only while the tile and app are visible. Snapshot modes show the camera integration's latest image, which may be cached."))}</div>
          </div>`
      : '';

    const modal = document.createElement('div');
    modal.className = 'modal rename-modal';
    modal.setAttribute('aria-labelledby', 'tile-settings-title');
    modal.innerHTML = `
      <div class="modal-content">
        <div class="modal-header">
          <h2 id="tile-settings-title">${utils.escapeHtml(t('Tile settings'))}</h2>
          <button class="close-btn" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label for="rename-input">${utils.escapeHtml(t('Display name'))}</label>
            <input type="text" id="rename-input" class="form-control" maxlength="64" value="${escapeHtmlAttribute(currentName)}" placeholder="${escapeHtmlAttribute(t('Enter custom name'))}">
          </div>
          ${tileColorControlMarkup}
          ${valueSizeControlMarkup}
          ${chartControlMarkup}
          ${cameraPreviewControlMarkup}
          ${desktopPinControlMarkup}
          ${trayControlMarkup}
        </div>
        <div class="modal-footer">
          <button id="reset-rename-btn" class="btn btn-secondary btn-neutral">${utils.escapeHtml(t('Reset to default'))}</button>
          <button id="cancel-rename-btn" class="btn btn-secondary btn-neutral">${utils.escapeHtml(t('Cancel'))}</button>
          <button id="save-rename-btn" class="btn btn-primary">${utils.escapeHtml(t('Save'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);

    const input = modal.querySelector('#rename-input');
    const valueSizeSelect = modal.querySelector('#tile-value-size-select');
    const cameraPreviewRefreshSelect = modal.querySelector('#camera-preview-refresh-select');
    const chartTypeSelect = modal.querySelector('#tile-chart-type-select');
    const gaugeRangeGroup = modal.querySelector('#tile-gauge-range-group');
    const gaugeMinInput = modal.querySelector('#tile-gauge-min-input');
    const gaugeMaxInput = modal.querySelector('#tile-gauge-max-input');
    const pinTextSizeSelect = modal.querySelector('#tile-pin-text-size-select');
    const pinNameSizeSelect = modal.querySelector('#tile-pin-name-size-select');
    const pinIconSelect = modal.querySelector('#tile-pin-icon-select');
    const trayCheckbox = modal.querySelector('#tile-tray-checkbox');
    const trayOptionsGroup = modal.querySelector('#tile-tray-options');
    const trayLabelInput = modal.querySelector('#tile-tray-label');
    const trayColorSelect = modal.querySelector('#tile-tray-color');
    const tileColorRadios = [...modal.querySelectorAll('input[name="tile-color"]')];
    const tileColorCustomInput = modal.querySelector('#tile-color-custom');
    // The colour the form holds: a swatch's, or the picker's once a colour is picked there.
    let selectedTileColor = currentTileColor;
    const showSelectedTileColor = (color) => {
      selectedTileColor = color;
      let matched = false;
      tileColorRadios.forEach((radio) => {
        radio.checked = radio.value === color;
        if (radio.checked) matched = true;
      });
      if (!tileColorCustomInput) return;
      if (matched) delete tileColorCustomInput.dataset.selected;
      else {
        tileColorCustomInput.dataset.selected = 'true';
        tileColorCustomInput.value = color.toLowerCase();
      }
    };
    tileColorRadios.forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked) showSelectedTileColor(radio.value);
      });
    });
    tileColorCustomInput?.addEventListener('input', () => {
      const color = getTileColorStyle(tileColorCustomInput.value)?.color;
      if (color) showSelectedTileColor(color);
    });
    const syncTrayOptionsVisibility = () => {
      if (trayOptionsGroup) trayOptionsGroup.hidden = !trayCheckbox?.checked;
    };
    trayCheckbox?.addEventListener('change', syncTrayOptionsVisibility);
    const saveBtn = modal.querySelector('#save-rename-btn');
    const resetBtn = modal.querySelector('#reset-rename-btn');
    const cancelBtn = modal.querySelector('#cancel-rename-btn');
    const closeBtn = modal.querySelector('.close-btn');

    const syncGaugeRangeVisibility = () => {
      if (!gaugeRangeGroup) return;
      gaugeRangeGroup.hidden =
        normalizeSensorTileChartType(chartTypeSelect?.value || 'line') !== 'gauge';
    };
    if (chartTypeSelect) {
      chartTypeSelect.addEventListener('change', syncGaugeRangeVisibility);
    }

    const readGaugeRangeInputs = () => ({
      min: normalizeGaugeBound(gaugeMinInput?.value ?? ''),
      max: normalizeGaugeBound(gaugeMaxInput?.value ?? ''),
    });
    const gaugeRangesEqual = (a, b) => a.min === b.min && a.max === b.max;

    const refreshQuickAccessAfterTileSettingsChange = () => {
      renderActiveTab();
      if (isReorganizeMode) {
        const container = document.getElementById('quick-controls');
        if (container) container.classList.add('reorganize-mode');
        addRemoveButtons();
      }
    };

    let tileSettingsMutationInFlight = false;
    let tileSettingsModalClosing = false;
    const closeTileSettingsModal = () => {
      if (tileSettingsModalClosing) return;
      tileSettingsModalClosing = true;
      void dialogs.closeDialog(modal, { remove: true });
    };
    let reenableTileSettings = null;
    const setTileSettingsMutationInFlight = (inFlight) => {
      tileSettingsMutationInFlight = inFlight;
      if (!inFlight) {
        reenableTileSettings?.();
        reenableTileSettings = null;
        return;
      }
      // A save that fails puts the form back for another try, with the keyboard where it was.
      reenableTileSettings = dialogs.disableControlsKeepingFocus([
        input,
        ...tileColorRadios,
        tileColorCustomInput,
        valueSizeSelect,
        cameraPreviewRefreshSelect,
        chartTypeSelect,
        gaugeMinInput,
        gaugeMaxInput,
        pinTextSizeSelect,
        pinNameSizeSelect,
        pinIconSelect,
        trayCheckbox,
        trayLabelInput,
        trayColorSelect,
        saveBtn,
        resetBtn,
        cancelBtn,
        closeBtn,
      ]);
    };
    const reconcileRecoveredTileSettings = (error) => {
      if (!error?.result?.config?.homeAssistant) return;

      refreshQuickAccessAfterTileSettingsChange();
      const authoritativeName = utils.getEntityDisplayName(state.STATES[entityId] || entity);
      const authoritativeValueSize = getQuickAccessTileValueSize(entityId);
      const authoritativeCameraRefresh = getCameraPreviewPreference(entityId);
      const authoritativeChartType = getQuickAccessTileChartType(entityId);
      const authoritativeGaugeRange = getQuickAccessTileGaugeRange(entityId);
      const authoritativeTrayEnabled = isEntityInTray(entityId);
      const authoritativeTileColor = getQuickAccessTileColor(entityId);
      const authoritativePinTextSize = getDesktopPinTextSizeOverride(entityId);
      const authoritativePinNameSize = getDesktopPinNameSizeOverride(entityId);
      const authoritativePinIcon = getDesktopPinIconOverride(entityId);
      const authoritativeTrayOptions = trayEntitySupport.normalizeTrayEntityOptions(
        state.CONFIG.trayEntities?.[entityId]
      );
      const relevantConfigChanged =
        authoritativeName !== currentName ||
        authoritativeValueSize !== currentValueSize ||
        authoritativeCameraRefresh !== currentCameraPreviewRefresh ||
        authoritativeChartType !== currentChartType ||
        !gaugeRangesEqual(authoritativeGaugeRange, currentGaugeRange) ||
        authoritativeTileColor !== currentTileColor ||
        authoritativePinTextSize !== currentPinTextSize ||
        authoritativePinNameSize !== currentPinNameSize ||
        authoritativePinIcon !== currentPinIcon ||
        authoritativeTrayEnabled !== currentTrayEnabled ||
        JSON.stringify(authoritativeTrayOptions) !== JSON.stringify(currentTrayOptions);

      // Preserve the user's retryable form values for an ordinary save failure. If
      // main reports that this tile changed concurrently, show that authoritative
      // state instead of leaving the editor detached from the rendered tile.
      if (relevantConfigChanged) {
        if (input) input.value = authoritativeName;
        if (valueSizeSelect) valueSizeSelect.value = authoritativeValueSize;
        if (cameraPreviewRefreshSelect) {
          cameraPreviewRefreshSelect.value = authoritativeCameraRefresh ?? '';
        }
        if (chartTypeSelect) chartTypeSelect.value = authoritativeChartType;
        if (gaugeMinInput) {
          gaugeMinInput.value =
            authoritativeGaugeRange.min === null ? '' : String(authoritativeGaugeRange.min);
        }
        if (gaugeMaxInput) {
          gaugeMaxInput.value =
            authoritativeGaugeRange.max === null ? '' : String(authoritativeGaugeRange.max);
        }
        showSelectedTileColor(authoritativeTileColor);
        if (pinTextSizeSelect) pinTextSizeSelect.value = authoritativePinTextSize;
        if (pinNameSizeSelect) pinNameSizeSelect.value = authoritativePinNameSize;
        if (pinIconSelect) pinIconSelect.value = authoritativePinIcon;
        if (trayCheckbox) trayCheckbox.checked = authoritativeTrayEnabled;
        if (trayLabelInput) trayLabelInput.value = authoritativeTrayOptions.label || '';
        if (trayColorSelect) trayColorSelect.value = authoritativeTrayOptions.color || 'auto';
        syncTrayOptionsVisibility();
        syncGaugeRangeVisibility();
        currentName = authoritativeName;
        currentValueSize = authoritativeValueSize;
        currentCameraPreviewRefresh = authoritativeCameraRefresh;
        currentChartType = authoritativeChartType;
        currentGaugeRange = authoritativeGaugeRange;
        currentTileColor = authoritativeTileColor;
        currentPinTextSize = authoritativePinTextSize;
        currentPinNameSize = authoritativePinNameSize;
        currentPinIcon = authoritativePinIcon;
        currentTrayEnabled = authoritativeTrayEnabled;
        currentTrayOptions = authoritativeTrayOptions;
      }
    };

    if (saveBtn) {
      saveBtn.onclick = async () => {
        if (tileSettingsMutationInFlight) return;
        const newName = input ? input.value.trim() : '';
        const nextConfig = cloneConfigSnapshot(state.CONFIG);
        let changed = false;
        let renamed = false;

        const friendlyName =
          state.STATES[entityId]?.attributes?.friendly_name || utils.humanizeEntityId(entityId);
        if (nextConfig.customEntityNames?.[entityId] && (!newName || newName === friendlyName)) {
          // Clearing the field, or typing the Home Assistant name back, hands the tile its own name
          // again instead of quietly keeping the custom one.
          delete nextConfig.customEntityNames[entityId];
          changed = true;
        } else if (newName && newName !== currentName) {
          if (!nextConfig.customEntityNames) {
            nextConfig.customEntityNames = {};
          }
          nextConfig.customEntityNames[entityId] = newName;
          changed = true;
          renamed = true;
        }

        if (selectedTileColor !== currentTileColor) {
          setQuickAccessTileColor(entityId, selectedTileColor, nextConfig);
          changed = true;
        }

        const nextPinTextSize = hasDesktopPinControl
          ? DESKTOP_PIN_TEXT_SIZES.find((size) => size === pinTextSizeSelect?.value) || ''
          : currentPinTextSize;
        if (nextPinTextSize !== currentPinTextSize) {
          setDesktopPinTextSizeOverride(entityId, nextPinTextSize, nextConfig);
          changed = true;
        }
        const nextPinNameSize = hasDesktopPinControl
          ? DESKTOP_PIN_TEXT_SIZES.find((size) => size === pinNameSizeSelect?.value) || ''
          : currentPinNameSize;
        if (nextPinNameSize !== currentPinNameSize) {
          setDesktopPinNameSizeOverride(entityId, nextPinNameSize, nextConfig);
          changed = true;
        }
        const nextPinIcon = hasDesktopPinIconControl
          ? ['shown', 'hidden'].find((value) => value === pinIconSelect?.value) || ''
          : currentPinIcon;
        if (nextPinIcon !== currentPinIcon) {
          setDesktopPinIconOverride(entityId, nextPinIcon, nextConfig);
          changed = true;
        }

        const nextValueSize = hasValueSizeControl
          ? normalizeQuickAccessTileValueSize(valueSizeSelect?.value || 'auto')
          : currentValueSize;
        if (hasValueSizeControl && nextValueSize !== currentValueSize) {
          setQuickAccessTileValueSize(entityId, nextValueSize, nextConfig);
          changed = true;
        }

        const nextCameraPreviewRefresh = cameraPreviewRefreshSelect?.value || undefined;
        if (hasCameraPreviewControl && nextCameraPreviewRefresh !== currentCameraPreviewRefresh) {
          setQuickAccessCameraPreviewRefresh(entityId, nextCameraPreviewRefresh, nextConfig);
          changed = true;
        }

        const nextChartType = hasChartControl
          ? normalizeSensorTileChartType(chartTypeSelect?.value || 'line')
          : currentChartType;
        if (hasChartControl && nextChartType !== currentChartType) {
          setQuickAccessTileChartType(entityId, nextChartType, nextConfig);
          changed = true;
        }

        const nextGaugeRange = hasChartControl ? readGaugeRangeInputs() : currentGaugeRange;
        if (
          hasChartControl &&
          nextGaugeRange.min !== null &&
          nextGaugeRange.max !== null &&
          nextGaugeRange.min >= nextGaugeRange.max
        ) {
          dialogs.showToast(t('Gauge minimum must be less than the maximum.'), 'error', 3000);
          return;
        }
        if (hasChartControl && !gaugeRangesEqual(nextGaugeRange, currentGaugeRange)) {
          setQuickAccessTileGaugeRange(entityId, nextGaugeRange, nextConfig);
          changed = true;
        }

        const nextTrayEnabled = hasTrayControl ? !!trayCheckbox?.checked : currentTrayEnabled;
        const nextTrayOptions = trayEntitySupport.normalizeTrayEntityOptions({
          label: trayLabelInput?.value,
          color: trayColorSelect?.value || currentTrayOptions.color,
        });
        const trayChanged =
          hasTrayControl &&
          (nextTrayEnabled !== currentTrayEnabled ||
            (nextTrayEnabled &&
              JSON.stringify(nextTrayOptions) !== JSON.stringify(currentTrayOptions)));
        if (trayChanged) {
          setTrayEntityEnabled(entityId, nextTrayEnabled, nextConfig);
          if (nextTrayEnabled) nextConfig.trayEntities[entityId] = nextTrayOptions;
          changed = true;
        }

        if (!changed) {
          closeTileSettingsModal();
          return;
        }

        setTileSettingsMutationInFlight(true);
        try {
          await persistAuthoritativeConfig({
            customEntityNames: nextConfig.customEntityNames || {},
            quickAccessTileOptions: nextConfig.quickAccessTileOptions || {},
            ...(trayChanged ? { trayEntities: nextConfig.trayEntities || {} } : {}),
          });
          refreshQuickAccessAfterTileSettingsChange();
          const toastMessage = renamed
            ? t('Renamed to “{{name}}”', { name: newName })
            : t('Tile settings saved');
          dialogs.showToast(toastMessage, 'success', 2000);
          closeTileSettingsModal();
        } catch (error) {
          console.error('Failed to save Quick Access tile settings:', error);
          reconcileRecoveredTileSettings(error);
          showConfigPersistenceError(error);
        } finally {
          if (!tileSettingsModalClosing && modal.isConnected) {
            setTileSettingsMutationInFlight(false);
          }
        }
      };
    }

    if (resetBtn) {
      // What a reset would clear, against the config as it is now.
      const buildTileSettingsReset = () => {
        const nextConfig = cloneConfigSnapshot(state.CONFIG);
        let changed = false;

        if (nextConfig.customEntityNames && nextConfig.customEntityNames[entityId]) {
          delete nextConfig.customEntityNames[entityId];
          changed = true;
        }

        const hadValueSizeOverride =
          nextConfig.quickAccessTileOptions?.[entityId]?.valueSize !== undefined;
        if (hadValueSizeOverride) {
          setQuickAccessTileValueSize(entityId, 'auto', nextConfig);
          changed = true;
        }

        const hadCameraPreviewOverride =
          nextConfig.quickAccessTileOptions?.[entityId]?.cameraPreviewRefresh !== undefined;
        if (hadCameraPreviewOverride) {
          setQuickAccessCameraPreviewRefresh(entityId, undefined, nextConfig);
          changed = true;
        }

        const tileOptionsForReset = nextConfig.quickAccessTileOptions?.[entityId];
        if (tileOptionsForReset?.color !== undefined) {
          setQuickAccessTileColor(entityId, '', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.chartType !== undefined) {
          setQuickAccessTileChartType(entityId, 'line', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.pinTextSize !== undefined) {
          setDesktopPinTextSizeOverride(entityId, '', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.pinNameSize !== undefined) {
          setDesktopPinNameSizeOverride(entityId, '', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.pinShowIcon !== undefined) {
          setDesktopPinIconOverride(entityId, '', nextConfig);
          changed = true;
        }
        if (
          tileOptionsForReset?.gaugeMin !== undefined ||
          tileOptionsForReset?.gaugeMax !== undefined
        ) {
          setQuickAccessTileGaugeRange(entityId, { min: null, max: null }, nextConfig);
          changed = true;
        }

        const resetTrayOptions =
          hasTrayControl && currentTrayEnabled && Object.keys(currentTrayOptions).length > 0;
        if (resetTrayOptions) {
          nextConfig.trayEntities[entityId] = {};
          changed = true;
        }
        return { nextConfig, changed, resetTrayOptions };
      };

      resetBtn.onclick = async () => {
        if (tileSettingsMutationInFlight) return;
        if (!buildTileSettingsReset().changed) {
          closeTileSettingsModal();
          return;
        }

        // The reset drops every saved setting of the tile at once, and discards what was typed
        // here and not yet saved, so it asks first.
        const confirmed = await dialogs.showConfirm(
          t('Reset tile settings to defaults'),
          t('Are you sure?'),
          { confirmText: t('Reset'), confirmClass: 'btn-danger' }
        );
        if (confirmed !== true || !modal.isConnected || tileSettingsModalClosing) return;

        // The config may have moved while the question was open.
        const { nextConfig, changed, resetTrayOptions } = buildTileSettingsReset();
        if (!changed) {
          closeTileSettingsModal();
          return;
        }
        setTileSettingsMutationInFlight(true);
        try {
          await persistAuthoritativeConfig({
            customEntityNames: nextConfig.customEntityNames || {},
            quickAccessTileOptions: nextConfig.quickAccessTileOptions || {},
            ...(resetTrayOptions ? { trayEntities: nextConfig.trayEntities } : {}),
          });
          refreshQuickAccessAfterTileSettingsChange();
          dialogs.showToast(t('Reset tile settings to defaults'), 'info', 2000);
          closeTileSettingsModal();
        } catch (error) {
          console.error('Failed to reset Quick Access tile settings:', error);
          reconcileRecoveredTileSettings(error);
          showConfigPersistenceError(error);
        } finally {
          if (!tileSettingsModalClosing && modal.isConnected) {
            setTileSettingsMutationInFlight(false);
          }
        }
      };
    }

    if (cancelBtn) {
      cancelBtn.onclick = () => {
        if (!tileSettingsMutationInFlight) closeTileSettingsModal();
      };
    }

    if (closeBtn) {
      closeBtn.onclick = () => {
        if (!tileSettingsMutationInFlight) closeTileSettingsModal();
      };
    }

    // The name is what people come here to change, so typing starts there with it selected.
    dialogs.openDialog(modal, {
      display: null,
      initialFocus: input,
      dismiss: () => {
        if (!tileSettingsMutationInFlight) closeTileSettingsModal();
      },
      // Enter in a field saves, as Enter does in the other forms.
      onEnter: (event) => {
        if (event.target.matches?.('input')) saveBtn?.click();
      },
    });
  } catch (error) {
    console.error('Error showing rename modal:', error);
  }
}

async function removeFromQuickAccess(entityId) {
  try {
    const pageName = getActiveQuickAccessTab(state.CONFIG)?.name || '';
    // Removing a graph tile deletes the graph itself — leaving it behind would strand config that
    // has no way back into the UI.
    const nextConfig = isComparisonGraphId(entityId)
      ? removeComparisonGraph(state.CONFIG, entityId)
      : removeEntityFromQuickAccessView(
          state.CONFIG,
          entityId,
          getActiveQuickAccessTab(state.CONFIG)?.id
        );
    const result = await setQuickAccessConfig(nextConfig, { render: false });
    if (!result.success) return result;

    // Re-render
    renderQuickControls();
    if (isReorganizeMode) {
      const container = document.getElementById('quick-controls');
      container.classList.add('reorganize-mode');
      addRemoveButtons();
    }

    dialogs.showToast(t('Removed from “{{page}}”', { page: pageName }), 'success', 2000);
    return result;
  } catch (error) {
    console.error('Error removing from quick access:', error);
    showConfigPersistenceError(error);
    return { success: false, error };
  }
}

function saveQuickAccessOrder(movedItem = null) {
  try {
    const container = document.getElementById('quick-controls');
    if (!container) return;

    const items = Array.from(container.querySelectorAll('.control-item'));
    const movedId = movedItem?.dataset?.entityId || null;

    // Remove any leftover sortable ghost/duplicate elements before saving order
    items.forEach((item) => {
      const entityId = item.dataset.entityId;
      if (item.classList.contains('sortable-ghost')) {
        item.remove();
        return;
      }
      if (movedId && entityId === movedId && item !== movedItem) {
        item.remove();
      }
    });

    const seen = new Set();
    const newOrder = [];

    items.forEach((item) => {
      if (!item.isConnected) return;
      const entityId = item.dataset.entityId;
      if (isDevelopmentClimateOverlayEntity(entityId)) return;
      if (!entityId || seen.has(entityId)) {
        if (item.isConnected) item.remove();
        return;
      }
      seen.add(entityId);
      newOrder.push(entityId);
    });

    const activeTab = getActiveQuickAccessTab(ensureQuickAccessConfig());
    const nextConfig = reorderQuickAccessView(state.CONFIG, activeTab?.id, newOrder);
    const nextTab = getActiveQuickAccessTab(nextConfig);
    if (JSON.stringify(nextTab?.entityIds) === JSON.stringify(activeTab?.entityIds)) return;
    quickAccessOrderChanged = true;

    // Save to config
    setQuickAccessConfig(nextConfig, { render: false });
  } catch (error) {
    console.error('Error saving quick access order:', error);
  }
}

// --- Core UI Rendering ---
function renderActiveTab() {
  try {
    renderPrimaryCards();
    renderQuickControls();
    updateWeatherFromHA();
    updateMediaTile();
    refreshVisibleEntityCache();
    if (Object.keys(state.STATES).length === 0) {
      showSetupIfNeeded();
    }
  } catch (error) {
    console.error('[UI] Error rendering active tab:', error);
  }
}

function updateEntityInUI(entity, options = {}) {
  try {
    ensureEntityCacheScope();
    if (!entity) return;
    // An update from Home Assistant settles an on/off change it confirms; one the runner sent
    // itself (skipQueueReconcile) is drawn as it is.
    const renderEntity =
      options.skipQueueReconcile === true ? entity : entityActions.observe(entity);

    // Keep timer tick eligibility current as visible entity attributes change live.
    refreshVisibleTimerEntityFlag();

    // Update weather card if this is a weather entity
    if (renderEntity.entity_id.startsWith('weather.')) {
      updateWeatherFromHA();
    }

    // Update media tile if this is the primary media player
    if (renderEntity.entity_id === state.CONFIG.primaryMediaPlayer) {
      updateMediaTile();
    }

    // A sensor plotted in a graph usually has no tile of its own, so repaint the graph directly.
    refreshComparisonGraphTiles(renderEntity);
    refreshEnergyCards(renderEntity.entity_id);

    const items = document.querySelectorAll(
      `.control-item[data-entity-id="${renderEntity.entity_id}"]`
    );
    items.forEach((item) => {
      const isDesktopPin = item.dataset.desktopPin === 'true';
      if (item.dataset.primaryCard === 'true') {
        const card = item.closest('.primary-entity-card');
        if (card) syncPrimaryCardState(card, renderEntity);
      }
      if (isDesktopPin && updateExistingDesktopPinPanelControl(item, renderEntity)) {
        return;
      }
      const isPrimary = item.dataset.primaryCard === 'true';
      const isQuickAccessTile = !isDesktopPin && !isPrimary && !!item.closest('#quick-controls');
      const updatedMedia = updateExistingMediaPlayerControl(item, renderEntity);
      const nextSignature = updatedMedia ? null : getControlRenderSignature(renderEntity);
      if (
        updatedMedia ||
        (item.dataset.renderSignature === nextSignature &&
          updateExistingQuickAccessControl(item, renderEntity, {
            context: isQuickAccessTile ? 'quick-access' : 'default',
          }))
      ) {
        if (isReorganizeMode && isQuickAccessTile) addButtonsToElement(item);
        return;
      }
      const newControl = isDesktopPin
        ? createDesktopPinControlElement(renderEntity)
        : createControlElement(renderEntity, {
            context: isQuickAccessTile ? 'quick-access' : 'default',
          });
      if (!isDesktopPin) {
        newControl.dataset.renderSignature = nextSignature;
      }
      if (isPrimary) {
        newControl.dataset.primaryCard = 'true';
      }
      // Preserve reorganize-mode classes if active
      if (item.classList.contains('reorganize-mode')) {
        newControl.classList.add('reorganize-mode');
      }
      const focused = document.activeElement;
      const hadFocus = item.contains(focused);
      const focusedControl = hadFocus ? tileControlSelector(focused) : null;
      const wasActive = item.dataset.active === 'true';
      releaseTile(item);
      item.replaceWith(newControl);
      if (isQuickAccessTile && !wasActive && newControl.dataset.active === 'true') {
        pulse(newControl.querySelector('.control-icon'));
      }

      // If in reorganize mode, add buttons to the newly created element
      // Note: SortableJS automatically handles drag behavior for all children
      if (isReorganizeMode && isQuickAccessTile) {
        if (item === pickedUpTile) setPickedUpTile(newControl);
        addButtonsToElement(newControl);
      }
      if (hadFocus) {
        // Editing buttons must exist before restoring their focus. If an action
        // disappeared, focus the tile rather than a different device action.
        const target =
          (focusedControl && newControl.querySelector(focusedControl)) ||
          newControl.querySelector('.tile-reorder-button') ||
          newControl;
        target.tabIndex = 0;
        target.focus();
      }
    });
    syncQuickAccessRovingTabIndex(
      document.activeElement?.closest?.('#quick-controls .control-item')
    );
  } catch (error) {
    console.error('Error updating entity in UI:', error);
  }
}

/**
 * Whether a Quick Access tile is currently doing something — a light that is on, a fan
 * that is running, a player that is playing. Read-only entities (sensors, cameras,
 * calendars) never qualify: there is nothing to be "on".
 * @param {object} entity - The entity behind the tile.
 * @returns {boolean} - True when the tile should read as active.
 */
function isQuickAccessTileActive(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const entityState = typeof entity?.state === 'string' ? entity.state.trim().toLowerCase() : '';
  if (!domain || !entityState || entityState === 'unavailable' || entityState === 'unknown') {
    return false;
  }

  switch (domain) {
    case 'light':
    case 'switch':
    case 'fan':
    case 'input_boolean':
    case 'siren':
    case 'humidifier':
    case 'script': // "on" only while the script is actually running
      return entityState === 'on';
    case 'media_player':
      return entityState === 'playing';
    case 'climate':
    case 'water_heater':
      return entityState !== 'off';
    case 'cover':
    case 'valve':
      return entityState === 'open' || entityState === 'opening';
    case 'vacuum':
      return entityState === 'cleaning' || entityState === 'returning';
    // Security devices are lit when something is not at rest: a lock that is not locked, an alarm
    // that is anything but disarmed. A closed lock and a disarmed alarm are the quiet tiles.
    case 'lock':
      return entityState !== 'locked' && entityState !== 'locking';
    case 'alarm_control_panel':
      return entityState !== 'disarmed';
    default:
      return false;
  }
}

/**
 * A tile that must catch the eye whether or not the accent glow is on: an alarm that went off, a
 * lock that is jammed, a door that is unlocked. A smoke, gas or leak sensor that is on is an alarm
 * too, and a problem or tamper sensor that is on needs a look, as on the Right now page. The look (a wash and an edge in the amber or red
 * status colour, the icon and state line in it, and a badge on the icon) comes from data-attention
 * in the stylesheet.
 * @param {Object} entity - Home Assistant entity state object.
 * @returns {'danger'|'warning'|null}
 */
function getQuickAccessTileAttention(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const entityState = typeof entity?.state === 'string' ? entity.state.trim().toLowerCase() : '';
  if (domain === 'alarm_control_panel') return entityState === 'triggered' ? 'danger' : null;
  if (domain === 'binary_sensor') {
    const group = classifyRightNowEntity(entity);
    if (group === 'alarms') return 'danger';
    return group === 'problems' ? 'warning' : null;
  }
  if (domain === 'lock') {
    return ['unlocked', 'unlocking', 'open', 'opening', 'jammed'].includes(entityState)
      ? 'warning'
      : null;
  }
  return null;
}

/**
 * The dim status line under a Quick Access tile's name, for the tiles whose layout does not
 * already render one (sensors, timers, lights, climate, media, todo and calendar do). Action
 * tiles (scenes, buttons, idle scripts) have no lasting state worth a line, so they get ''.
 * The words come from the shared state formatter, so a tile reads like the palette and the pins.
 * @param {Object} entity - Home Assistant entity state object.
 * @returns {string}
 */
function getQuickAccessTileStateText(entity) {
  const entityState = typeof entity?.state === 'string' ? entity.state.toLowerCase() : '';
  const domain = getEntityDomain(entity?.entity_id);
  if (!domain) return '';
  if (entityState === 'unavailable') return t('Unavailable');
  // Home Assistant reports a scene or button as `unknown` until its first use; that is not a fault.
  if (entityState === 'unknown')
    return describeEntity(entity).click === 'activate' ? '' : t('Unknown');

  switch (domain) {
    case 'scene':
    case 'button':
    case 'input_button':
      return '';
    case 'script':
      return entityState === 'on' ? t('Active') : '';
    default:
      return utils.getEntityDisplayState(entity);
  }
}

// A tile whose click does nothing, and which has no repair to offer, reads as plain status.
function isQuickAccessTileReadOnly(entity, div = null) {
  return describeEntity(entity).click === 'none' && !div?.classList.contains('unavailable-entity');
}

function getAlarmPanelHint(entity) {
  return t('Use the command palette to control {{name}}', {
    name: utils.getEntityDisplayName(entity),
  });
}

// What a media player says in place of a title it does not have. The player's state decides:
// "Ready" for an offline speaker or a TV playing an input with no metadata was wrong twice over.
function getMediaFallbackText(entity, { idleText = t('No media') } = {}) {
  switch (entity?.state) {
    case 'unavailable':
      return t('Unavailable');
    case 'unknown':
      return t('Unknown');
    case 'off':
    case 'idle':
    case 'standby':
      return idleText;
    case 'playing':
      return t('Playing');
    case 'paused':
      return t('Paused');
    default:
      return t('Ready');
  }
}

// The picture a player advertises. media_content_id is not one: it names the track or stream (a
// Spotify URI, a radio address), and fetching it as an image would send Home Assistant's token to
// whatever it points at.
function getMediaArtworkSource(entity) {
  const attributes = entity?.attributes || {};
  return (
    attributes.entity_picture || attributes.entity_picture_local || attributes.media_image_url || ''
  );
}

function getQuickAccessMediaText(entity) {
  const attributes = entity?.attributes || {};
  if (attributes.media_title) {
    return [attributes.media_title, attributes.media_artist || attributes.media_album_name]
      .filter(Boolean)
      .join(' · ');
  }
  return getMediaFallbackText(entity);
}

/**
 * The line under a Quick Access tile's name, as the tile itself shows it, in plain text.
 * @param {Object} entity - Home Assistant entity state object.
 * @returns {string}
 */
function getQuickAccessTileSummaryText(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  if (entity?.state === 'unavailable') return t('Unavailable');
  if (domain === 'timer' || isTimerLikeSensorEntity(entity)) {
    return utils.getTimerDisplay
      ? utils.getTimerDisplay(entity)
      : utils.getEntityDisplayState(entity);
  }
  switch (domain) {
    case 'sensor':
      return getQuickAccessSensorDisplayParts(entity)?.text || utils.getEntityDisplayState(entity);
    case 'light':
    case 'cover':
    case 'fan':
    case 'lock':
      return getDeviceTileStateText(entity);
    case 'climate':
      return utils.getEntityDisplayState(entity);
    case 'media_player':
      return getQuickAccessMediaText(entity);
    case 'todo':
      return getTodoTileCountLabel(entity);
    case 'calendar':
      return getCalendarNextEventSummary(entity);
    default:
      return getQuickAccessTileStateText(entity);
  }
}

// The shell counts down without renderer ticks or Home Assistant state changes.
function getQuickAccessTileCountdown(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  if (domain !== 'timer' && !isTimerLikeSensorEntity(entity)) return null;
  if (utils.getTimerRunState(entity) !== 'running') return null;
  const remaining = utils.getTimerRemainingSeconds(entity);
  if (remaining === null) return null;
  let endsAt = Date.now() + remaining * 1000;
  if (domain === 'timer' && !entity.attributes?.finishes_at) {
    // Remaining describes the duration at the state update, not at publication.
    const updatedAt = Date.parse(entity.last_updated);
    if (Number.isFinite(updatedAt)) endsAt = updatedAt + remaining * 1000;
  }
  return { endsAt, finishedValue: domain === 'sensor' ? t('Finished') : '0:00' };
}

// The tile's icon, and for a glyph the line icon to draw where the bar's font lacks it (see
// cleanTileIcon in src/omarchy-bar.cjs).
function describeTileIconForBar(entity) {
  const icon = getEntityIconDescriptor(entity);
  return icon.kind === 'line' ? icon : { ...icon, fallback: getEntityLineIconName(entity) };
}

/**
 * Describe a Quick Access tile for another surface (the Omarchy bar plugin), so it can draw the
 * same tile: name, icon, status line, active and unavailable states, and what a click does.
 * @param {string} entityId - A Quick Access entity id.
 * @returns {Object|null} - Null for ids that are not entities (comparison graphs).
 */
function describeQuickAccessTile(entityId) {
  if (typeof entityId !== 'string' || isComparisonGraphId(entityId)) return null;
  const resolvedId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  const entity = getEntityForDisplay(state.STATES?.[resolvedId]);
  if (!entity) {
    return {
      id: entityId,
      name: state.CONFIG?.customEntityNames?.[entityId] || utils.humanizeEntityId(entityId),
      state: '',
      value: t('Unavailable'),
      icon: { kind: 'line', name: 'triangle-alert' },
      available: false,
      missing: true,
      active: false,
      action: 'dialog',
      controls: false,
    };
  }
  const description = describeEntity(entity);
  const unavailable = !description.available;
  const countdown = getQuickAccessTileCountdown(entity);
  let action = 'none';
  if (!unavailable) {
    // Unlocking asks first, so the click brings the widget up for the question.
    if (description.click === 'dialog' || description.confirm) action = 'dialog';
    else if (description.click === 'toggle' || description.click === 'activate') {
      action = description.click;
    }
  }
  return {
    id: entityId,
    name: utils.getEntityDisplayName(entity),
    state: typeof entity.state === 'string' ? entity.state : '',
    value: getQuickAccessTileSummaryText(entity),
    ...(countdown ? { countdown } : {}),
    icon: describeTileIconForBar(entity),
    // A scene or button nobody has pressed yet is `unknown` and works fine.
    available: !unavailable && (entity.state !== 'unknown' || description.click === 'activate'),
    missing: false,
    active: isQuickAccessTileActive(entity),
    action,
    controls: !unavailable && description.controls,
    controlState: unavailable ? null : getQuickAccessTileControls(entity),
  };
}

function finiteOrNull(value) {
  const number = Number(value);
  return value !== null && value !== '' && Number.isFinite(number) ? number : null;
}

/**
 * What a tile's controls can adjust, and where each control stands, for a compact controls popup
 * outside the widget (the Omarchy bar). Covers what the widget's own controls dialog offers.
 * @param {Object} entity - Home Assistant entity state object.
 * @returns {Object|null} - Null for domains without controls.
 */
function getQuickAccessTileControls(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const attributes = entity?.attributes || {};
  const capabilities = getEntityCapabilities(entity);
  const on = entity?.state === 'on';
  switch (domain) {
    case 'light': {
      const brightness = finiteOrNull(attributes.brightness);
      let colorTemp = null;
      if (supportsLightColorTemp(attributes)) {
        const range = getLightColorTempRange(attributes);
        colorTemp = {
          kelvin: getInitialLightColorTempKelvin(attributes, range),
          min: range.min,
          max: range.max,
        };
      }
      return {
        kind: 'light',
        on,
        brightness: on ? utils.brightnessToPercent(brightness) : 0,
        canSetBrightness: !!capabilities.canSetBrightness,
        colorTemp,
        colors: supportsLightColor(attributes) ? LIGHT_COLOR_PRESETS.map(({ hex }) => hex) : [],
      };
    }
    case 'fan':
      return {
        kind: 'fan',
        on,
        percentage: on ? finiteOrNull(attributes.percentage) || 0 : 0,
        canSetPercentage: !!capabilities.canSetPercentage,
      };
    case 'cover':
      return {
        kind: 'cover',
        state: entity.state,
        position: finiteOrNull(attributes.current_position),
        canSetPosition: !!capabilities.canSetPosition,
        canOpen: !!capabilities.canOpen,
        canClose: !!capabilities.canClose,
        canStop: !!capabilities.canStop,
      };
    case 'climate': {
      const climate = getClimateControlCapabilities(entity);
      return {
        kind: 'climate',
        mode: entity.state,
        current: climate.currentTemp,
        target: climate.targetTemp,
        targetLow: climate.targetLow,
        targetHigh: climate.targetHigh,
        min: climate.minTemp,
        max: climate.maxTemp,
        step: climate.temperatureStep,
        canSetTemperature: !!climate.canSetTemperature,
        modes: Array.isArray(climate.hvacModes) ? climate.hvacModes.slice(0, 8) : [],
      };
    }
    case 'media_player': {
      const volume = finiteOrNull(attributes.volume_level);
      return {
        kind: 'media',
        playing: entity.state === 'playing',
        title: attributes.media_title || '',
        artist: attributes.media_artist || attributes.media_album_name || '',
        canPlay: !!capabilities.canPlay,
        canPause: !!capabilities.canPause,
        canPrevious: !!capabilities.canPreviousTrack,
        canNext: !!capabilities.canNextTrack,
        volume: volume === null ? null : Math.round(clampRange(volume, 0, 1) * 100),
        canSetVolume: !!capabilities.canSetVolume,
        muted: attributes.is_volume_muted === true,
        canMute: !!capabilities.canMute,
      };
    }
    default:
      return null;
  }
}

/**
 * Apply one control from a tile's controls popup outside the widget: the same service calls,
 * capability checks and debouncing the widget's own controls use. Slider values arrive as they
 * are dragged; the debounce sends the last one.
 * @param {Object} entity - Home Assistant entity state object.
 * @param {string} command - e.g. 'brightness', 'color_temp', 'position', 'volume'.
 * @param {*} value - The command's value; main has already checked its type and range.
 * @returns {boolean} - Whether the command applied to this entity.
 */
function executeQuickAccessControl(entity, command, value) {
  const liveEntity = state.STATES?.[entity?.entity_id] || entity;
  const entityId = liveEntity?.entity_id;
  const controls = entityId ? getQuickAccessTileControls(liveEntity) : null;
  if (!controls || liveEntity.state === 'unavailable') return false;
  const number = Number(value);
  switch (`${controls.kind}:${command}`) {
    case 'light:power':
    case 'fan:power':
      // The popup already shows the first press while the server is catching up.
      if (!!value !== (getEntityForDisplay(liveEntity).state === 'on')) {
        runEntityAction(liveEntity, value ? 'turn_on' : 'turn_off');
      }
      return true;
    case 'light:brightness':
      if (!controls.canSetBrightness || !Number.isFinite(number)) return false;
      runEntityAction(liveEntity, 'brightness', number);
      return true;
    case 'light:color_temp': {
      if (!controls.colorTemp || !Number.isFinite(number)) return false;
      const kelvin = clampRange(Math.round(number), controls.colorTemp.min, controls.colorTemp.max);
      runEntityAction(liveEntity, 'color_temp', kelvin);
      return true;
    }
    case 'light:color': {
      const rgb = controls.colors.length ? hexToRgb(String(value)) : null;
      if (!rgb) return false;
      runEntityAction(liveEntity, 'color', [rgb.r, rgb.g, rgb.b]);
      return true;
    }
    case 'fan:percentage':
      if (!controls.canSetPercentage || !Number.isFinite(number)) return false;
      runEntityAction(liveEntity, 'percentage', clampRange(Math.round(number), 0, 100));
      return true;
    case 'cover:position':
      if (!controls.canSetPosition || !Number.isFinite(number)) return false;
      runEntityAction(liveEntity, 'position', clampRange(Math.round(number), 0, 100));
      return true;
    case 'cover:open':
    case 'cover:close':
    case 'cover:stop': {
      const allowed = { open: controls.canOpen, close: controls.canClose, stop: controls.canStop };
      if (!allowed[command]) return false;
      runEntityAction(liveEntity, command);
      return true;
    }
    case 'climate:temperature':
      if (!controls.canSetTemperature || !Number.isFinite(number)) return false;
      runEntityAction(liveEntity, 'temperature', clampRange(number, controls.min, controls.max));
      return true;
    case 'climate:mode':
      if (!controls.modes.includes(value)) return false;
      runEntityAction(liveEntity, 'hvac_mode', value);
      return true;
    case 'media:play_pause':
      executeEntityPrimaryAction(liveEntity, { source: 'quick-access-controls' });
      return true;
    case 'media:next':
    case 'media:previous':
      if (!(command === 'next' ? controls.canNext : controls.canPrevious)) return false;
      runEntityAction(liveEntity, command === 'next' ? 'next_track' : 'previous_track');
      return true;
    case 'media:volume':
      if (!controls.canSetVolume || !Number.isFinite(number)) return false;
      runEntityAction(liveEntity, 'volume', clampRange(number, 0, 100) / 100);
      return true;
    case 'media:mute':
      if (!controls.canMute) return false;
      runEntityAction(liveEntity, 'mute', !!value);
      return true;
    default:
      return false;
  }
}

/**
 * Set, replace or drop a tile's plain status line in place.
 * @param {HTMLElement} div - The tile.
 * @param {string} text - Status text; '' removes the line.
 */
function setQuickAccessTileStateLine(div, text) {
  const info = div?.querySelector(':scope > .control-info');
  if (!info) return;
  let stateEl = info.querySelector(':scope > .control-state');
  if (!text) {
    stateEl?.remove();
  } else if (!stateEl) {
    stateEl = document.createElement('div');
    stateEl.className = 'control-state';
    info.appendChild(stateEl);
  }
  if (stateEl && text && stateEl.textContent !== text) stateEl.textContent = text;
  // Keep aria-describedby pointing at the readout when the line is added or dropped, including
  // on a tile that first rendered without one.
  linkTileStateReadout(div);
}

function applyQuickAccessTileActiveState(element, entity) {
  if (!element) return;
  const wasActive = element.dataset.active === 'true';
  // An entity Home Assistant reports as unavailable keeps its tile, drawn dimmed.
  if (entity?.state === 'unavailable') element.dataset.unavailable = 'true';
  else delete element.dataset.unavailable;
  const attention = getQuickAccessTileAttention(entity);
  if (attention) element.dataset.attention = attention;
  else delete element.dataset.attention;
  if (isQuickAccessTileActive(entity)) {
    element.dataset.active = 'true';
    // Only a tile already on screen that just turned on; new tiles arrive as they are.
    if (!wasActive && element.isConnected) pulse(element.querySelector('.control-icon'));
    return;
  }
  delete element.dataset.active;
}

function getControlRenderSignature(entity) {
  entity = getEntityForDisplay(entity);
  if (!entity || !entity.entity_id) return '';
  const attrs = entity.attributes || {};
  const domain = getEntityDomain(entity.entity_id);
  const isTimerSensor = isTimerLikeSensorEntity(entity);
  const isTimer = entity.entity_id.startsWith('timer.') || isTimerSensor;
  const sensorDisplay =
    entity.entity_id.startsWith('sensor.') && !isTimerSensor
      ? getQuickAccessSensorDisplayParts(entity)
      : null;
  let contentKind = 'default';
  if (isTimer) {
    contentKind = 'timer';
  } else if (domain === 'sensor') {
    contentKind = sensorDisplay ? 'sensor-numeric' : 'sensor';
  } else if (domain === 'media_player') {
    contentKind = 'media';
  } else if (domain === 'light') {
    contentKind =
      entity.state === 'on' && attrs.brightness
        ? 'light-brightness'
        : entity.state !== 'on'
          ? 'light-off'
          : 'light-empty';
  } else if (domain === 'climate') {
    contentKind = getClimateTemperature(entity) !== null ? 'climate-temp' : 'climate-empty';
  } else if (domain === 'camera') {
    contentKind = `camera-${getQuickAccessCameraPreviewRefresh(entity.entity_id)}`;
  }
  const hasQuickAccessValueSize = isQuickAccessTileValueSizeApplicable(entity);
  return JSON.stringify({
    entityId: entity.entity_id,
    domain,
    contentKind,
    sensorHasUnit: !!sensorDisplay?.unit,
    span: getTileSpan(entity),
    desktopPinned: !!state.CONFIG?.desktopPins?.[entity.entity_id],
    quickAccessValueSize: hasQuickAccessValueSize
      ? getQuickAccessTileValueSize(entity.entity_id)
      : null,
    // Tiles are reused while this is unchanged; a language switch must redraw their labels.
    locale: getLocaleState().activeLocale || '',
  });
}

function getUnavailableControlSignature(entityId) {
  return JSON.stringify({
    entityId: entityId || '',
    desktopPinned: !!state.CONFIG?.desktopPins?.[entityId],
    unavailable: true,
  });
}

function escapeHtmlAttribute(value) {
  return utils.escapeHtmlAttribute(value);
}

function getTodoActiveCount(items = []) {
  if (!Array.isArray(items)) return 0;
  return items.filter((item) => item?.status === 'needs_action').length;
}

function getServiceEntityPayload(response, entityId) {
  if (!response || typeof response !== 'object') return null;
  if (entityId && response[entityId]) return response[entityId];
  const firstValue = Object.values(response)[0];
  return firstValue && typeof firstValue === 'object' ? firstValue : response;
}

function normalizeTodoItems(response, entityId) {
  const entityPayload = getServiceEntityPayload(response, entityId);
  const items = Array.isArray(entityPayload?.items)
    ? entityPayload.items
    : Array.isArray(response?.items)
      ? response.items
      : [];
  return items.filter((item) => item && typeof item === 'object');
}

function normalizeCalendarEvents(response, entityId) {
  const entityPayload = getServiceEntityPayload(response, entityId);
  const events = Array.isArray(entityPayload?.events)
    ? entityPayload.events
    : Array.isArray(response?.events)
      ? response.events
      : [];
  return events.filter((event) => event && typeof event === 'object');
}

function getEventDateValue(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return value.dateTime || value.date_time || value.date || null;
  return null;
}

const timeZoneFormatters = new Map();
// How far a time zone's wall clock is ahead of UTC at an instant, in milliseconds.
function getTimeZoneOffset(instant, timeZone) {
  let formatter = timeZoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    timeZoneFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map(({ type, value }) => [type, Number(value)])
  );
  const wallClock = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  return wallClock - (instant - (((instant % 1000) + 1000) % 1000));
}

// Calendar entities report start_time as Home Assistant's wall-clock time without an offset. Read
// it in Home Assistant's time zone, so a computer set to another zone still shows the right time.
// Times with an offset, and everything before get_config arrives, parse as usual.
function parseHomeAssistantDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  const timeZone = state.TIME_ZONE;
  if (!match || !timeZone) return new Date(value);
  // Seconds are optional ("2026-10-01 09:30"); a missing group must read as 0, not NaN.
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0));
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second);
  try {
    // Twice, so a time next to a daylight-saving change uses the offset in force at that time.
    let instant = wallClock - getTimeZoneOffset(wallClock, timeZone);
    instant = wallClock - getTimeZoneOffset(instant, timeZone);
    return new Date(instant);
  } catch {
    return new Date(value);
  }
}

function parseCalendarDate(value) {
  const dateValue = getEventDateValue(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue || '')) return null;
  const [year, month, day] = dateValue.split('-').map(Number);
  return new Date(year, month - 1, day);
}

// Event times read in hours and minutes, following the clock's 12/24-hour setting.
function formatEventTime(date) {
  return formatClockTime(date);
}

// An event's day for a list, in the words the tiles use: "Today", "Tomorrow", "Thu" within the
// week, else "Oct 12". An all-numeric date ("10/1/2026") has to be worked out by the reader.
function formatEventDate(date) {
  return formatDayLabel(date);
}

function formatDateTimeValue(value, { timeOnly = false } = {}) {
  const dateValue = getEventDateValue(value);
  if (!dateValue) return '--';
  const date = parseHomeAssistantDateTime(dateValue);
  if (Number.isNaN(date.getTime())) return String(dateValue);
  return timeOnly ? formatEventTime(date) : formatDayAndTime(date);
}

// Where a tile's next event falls. Home Assistant's calendar entity reports the next event even
// when it is days away, so a time alone ("10:00 PM") would read as today: any other day gets its
// weekday or date in front ("Tomorrow 10:00 PM", "Thu 10:00 PM", "Oct 12, 10:00 PM").
function formatCalendarTileStart(startTime, { allDay = false, ongoing = false } = {}) {
  const dateValue = getEventDateValue(startTime);
  if (!dateValue) return '';
  const allDayDate = parseCalendarDate(dateValue);
  // Calendar entities report all-day events as a midnight start_time plus all_day: true.
  if (allDay || allDayDate) {
    const day = allDayDate || parseHomeAssistantDateTime(dateValue);
    // An all-day event that is on now says so; on another day its date is what matters.
    if (
      ongoing ||
      Number.isNaN(day.getTime()) ||
      day.toDateString() === new Date().toDateString()
    ) {
      return t('All day');
    }
    return formatDayLabel(day);
  }
  const date = parseHomeAssistantDateTime(dateValue);
  if (Number.isNaN(date.getTime())) return String(dateValue);
  return date.toDateString() === new Date().toDateString()
    ? formatEventTime(date)
    : formatDayAndTime(date);
}

function formatCalendarEventRange(event) {
  const startDate = parseCalendarDate(event?.start || event?.start_time);
  if (startDate) {
    const endDate = parseCalendarDate(event?.end || event?.end_time);
    if (endDate) endDate.setDate(endDate.getDate() - 1);
    const dates =
      endDate && endDate > startDate
        ? `${formatEventDate(startDate)} – ${formatEventDate(endDate)}`
        : formatEventDate(startDate);
    return `${dates} · ${t('All day')}`;
  }
  const startValue = event?.start || event?.start_time;
  const endValue = event?.end || event?.end_time;
  const startAt = parseHomeAssistantDateTime(getEventDateValue(startValue) || NaN);
  const endAt = parseHomeAssistantDateTime(getEventDateValue(endValue) || NaN);
  // An event that ends the same day shows its date once.
  const sameDay =
    !Number.isNaN(startAt.getTime()) &&
    !Number.isNaN(endAt.getTime()) &&
    startAt.toDateString() === endAt.toDateString();
  const start = formatDateTimeValue(startValue);
  const end = formatDateTimeValue(endValue, { timeOnly: sameDay });
  if (!end || end === '--') return start;
  return `${start} – ${end}`;
}

// Sensors that count down (a kitchen timer), not readings; see isTimerLikeSensor.
function isTimerLikeSensorEntity(entity) {
  return utils.isTimerLikeSensor(entity);
}

function isQuickAccessTileValueSizeApplicable(entity) {
  const displayEntity = getEntityForDisplay(entity);
  if (!displayEntity?.entity_id) return false;

  if (displayEntity.entity_id.startsWith('sensor.')) return true;
  if (displayEntity.entity_id.startsWith('timer.')) return true;

  if (displayEntity.entity_id.startsWith('light.')) {
    if (displayEntity.state !== 'on') return true;
    const brightnessValue = Number(displayEntity.attributes?.brightness);
    return Number.isFinite(brightnessValue) && brightnessValue >= 0;
  }

  if (displayEntity.entity_id.startsWith('climate.')) {
    return getClimateTemperature(displayEntity) !== null;
  }

  return false;
}

// Whether Tile Settings offers the chart and gauge options. A sensor is a number sensor while its
// reading is one, and also while it is unknown or unavailable if it says what it measures or has a
// chart or gauge saved: those settings cannot be seen or changed in the one moment it drops out.
function isQuickAccessSensorChartApplicable(entity) {
  const displayEntity = getEntityForDisplay(entity) || entity;
  if (getQuickAccessSensorDisplayParts(displayEntity)) return true;
  if (displayEntity?.state !== 'unavailable' && displayEntity?.state !== 'unknown') return false;
  const attributes = displayEntity.attributes || {};
  const saved = getQuickAccessTileOptions(displayEntity.entity_id);
  return (
    !!attributes.unit_of_measurement ||
    ['measurement', 'total', 'total_increasing'].includes(attributes.state_class) ||
    saved?.chartType !== undefined ||
    saved?.gaugeMin !== undefined ||
    saved?.gaugeMax !== undefined
  );
}

// A sensor whose state is a plain number, so it can have a chart and a gauge. Codes with leading
// zeros ("02134") and forms like "1e3" are text.
function isFiniteNumericSensorState(entity) {
  return parseNumericState(entity?.state) !== null;
}

// The value, unit and text of a numeric sensor, rounded as the user's locale and the sensor's
// precision say; see getSensorReading.
function getQuickAccessSensorDisplayParts(entity) {
  return getSensorReading(entity);
}

function getSensorHistoryCacheEntry(entityId) {
  ensureEntityCacheScope();
  if (!sensorHistoryCache.has(entityId)) {
    sensorHistoryCache.set(entityId, {
      series: [],
      lastFetchAt: 0,
      promise: null,
    });
  }
  return sensorHistoryCache.get(entityId);
}

/**
 * When a reading was taken.
 *
 * `last_changed` moves only when the STATE changes; `last_updated` moves whenever anything about
 * the entity does, attributes included. For a series read out of an attribute — a weather entity's
 * temperature, a climate entity's current_temperature — the temperature can climb all morning while
 * the state ("partlycloudy", "heat") never moves, so `last_changed` is stale and would file every
 * new reading under the hour the sky last changed. Attribute-backed series therefore date their
 * readings by `last_updated`.
 *
 * State-backed series keep preferring `last_changed`: it is when the plotted value itself changed,
 * so an unrelated attribute edit doesn't restamp a reading that never moved.
 *
 * @param {Object} entry - A Home Assistant state object, or a history row.
 * @param {{preferLastUpdated?: boolean}} [options] - True for attribute-backed series.
 * @returns {number} Epoch milliseconds.
 */
function parseSensorHistoryTimestamp(entry, { preferLastUpdated = false } = {}) {
  // Compressed history rows carry `lu` (last_updated) and no `last_changed` at all.
  if (typeof entry?.lu === 'number' && Number.isFinite(entry.lu)) {
    return entry.lu * 1000;
  }

  const rawTimestamp = preferLastUpdated
    ? entry?.last_updated || entry?.last_changed
    : entry?.last_changed || entry?.last_updated;
  if (typeof rawTimestamp === 'number' && Number.isFinite(rawTimestamp)) {
    return rawTimestamp > 100000000000 ? rawTimestamp : rawTimestamp * 1000;
  }

  if (typeof rawTimestamp === 'string') {
    const parsed = Date.parse(rawTimestamp);
    if (Number.isFinite(parsed)) return parsed;
  }

  return Date.now();
}

function normalizeSensorHistoryResponse(
  response,
  entityId,
  { allowBareArray = true, trackGaps = false } = {}
) {
  const result = response?.result ?? response;
  // Home Assistant keys the result by entity id. The bare-array shape is a fallback, and is only
  // safe for a single-entity request — in a batch it would hand every sensor the same series.
  const entries =
    allowBareArray && Array.isArray(result)
      ? result
      : Array.isArray(result?.[entityId])
        ? result[entityId]
        : [];

  // Attribute-backed series (a weather entity's temperature) read the number out of the
  // attributes rather than the state.
  const attribute = getGraphSeriesAttribute(entityId);
  let lastAttributes = null;

  const points = entries
    .map((entry) => {
      let rawValue;
      if (attribute) {
        // History omits unchanged attributes, so carry the last known set forward.
        const attributes = entry?.a ?? entry?.attributes;
        if (attributes) lastAttributes = attributes;
        rawValue = lastAttributes?.[attribute];
      } else {
        rawValue = entry?.s ?? entry?.state;
      }

      // Not Number(): a missing or unavailable reading must stay missing rather than becoming a 0
      // that reads as a real measurement and drags the shared scale with it.
      const value = toFiniteNumber(rawValue);
      if (value === null && !trackGaps) return null;
      return {
        value,
        timestamp: parseSensorHistoryTimestamp(entry, { preferLastUpdated: !!attribute }),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (!trackGaps) return points;
  // End the preceding reading at the first missing sample. Charts still receive
  // only numeric points, while the average can exclude the unobserved interval.
  return points.filter((point, index) => {
    if (point.value !== null) return true;
    const previous = points[index - 1];
    if (previous && previous.value !== null) previous.validUntil = point.timestamp;
    return false;
  });
}

function assertSuccessfulWebSocketResponse(response, fallbackMessage) {
  if (response?.success !== false) return response;
  const message =
    response?.error?.message ||
    response?.error ||
    response?.message ||
    fallbackMessage ||
    'Home Assistant request failed';
  throw new Error(String(message));
}

/**
 * Drops samples older than the 24h window, but KEEPS the newest sample at or before the cutoff.
 *
 * That boundary sample is the entity's state at the start of the window (Home Assistant sends it
 * as the first row). Discarding it meant each line began at its own first *change* instead of at
 * the window edge, so lines started at different x positions and couldn't be compared. A Home
 * Assistant state persists until it changes, so this sample is what the entity read at the start
 * of the window.
 *
 * @param {Array<{value: number, timestamp: number}>} series
 * @param {number} [now]
 * @returns {Array<{value: number, timestamp: number}>} Chronological samples.
 */
function pruneSensorHistorySeries(series, now = Date.now()) {
  const cutoff = now - SENSOR_HISTORY_WINDOW_MS;
  const valid = (Array.isArray(series) ? series : [])
    .filter((point) => point && Number.isFinite(point.value) && Number.isFinite(point.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);

  const inWindow = valid.filter((point) => point.timestamp >= cutoff);
  const boundary = valid.filter((point) => point.timestamp < cutoff).pop();

  // What is kept is only ever drawn small, and a sensor that reports every second records 86,400
  // rows a day.
  return compactHistorySeries(boundary ? [boundary, ...inWindow] : inWindow);
}

/**
 * A history reply, with the readings that came in live while it was on its way.
 *
 * Home Assistant answers as of the moment it was asked, so a reading that arrived over the socket
 * in the meantime is newer than the reply's last row and is not in it. Replacing the series with
 * the reply alone dropped that reading: a sensor with nothing recorded (a reply with no rows) lost
 * the line its tile had just drawn from the live value, depending on which of the two reached the
 * renderer first. Everything older than the reply's last row is the reply's to say.
 *
 * @param {Array<{value: number, timestamp: number}>} fetched - The reply, chronological.
 * @param {Array<{value: number, timestamp: number}>} cached - The series held before it landed.
 * @returns {Array<{value: number, timestamp: number}>}
 */
function mergeLiveSensorReadings(fetched, cached) {
  const newest = fetched.length ? fetched[fetched.length - 1].timestamp : -Infinity;
  return [...fetched, ...cached.filter((point) => point.timestamp > newest)];
}

/**
 * Fetches 24h history for several entities in a SINGLE Home Assistant request, and writes each
 * series into the shared per-entity cache. Entities that were fetched recently, or that already
 * have a request in flight, are served from cache rather than re-requested.
 *
 * @param {string[]} entityIds
 * @returns {Promise<Map<string, Array<{value:number, timestamp:number}>>>}
 */
async function fetchSensorHistoryBatch(entityIds) {
  const generation = ensureEntityCacheScope();
  const ids = [
    ...new Set(
      (Array.isArray(entityIds) ? entityIds : []).filter(
        (entityId) => typeof entityId === 'string' && entityId
      )
    ),
  ];
  if (!ids.length) return new Map();

  const now = Date.now();
  const inFlight = [];
  const stale = [];

  ids.forEach((entityId) => {
    const entry = getSensorHistoryCacheEntry(entityId);
    if (entry.promise) {
      inFlight.push(entry.promise);
      return;
    }
    if (entry.lastFetchAt && now - entry.lastFetchAt < SENSOR_HISTORY_REFRESH_THROTTLE_MS) return;
    stale.push(entityId);
  });

  const collect = () => {
    const seriesByEntity = new Map();
    if (generation !== ensureEntityCacheScope()) return seriesByEntity;
    ids.forEach((entityId) => {
      seriesByEntity.set(entityId, getSensorHistoryCacheEntry(entityId).series);
    });
    return seriesByEntity;
  };

  if (stale.length && typeof websocket.request !== 'function') {
    stale.forEach((entityId) => {
      getSensorHistoryCacheEntry(entityId).lastFetchAt = now;
    });
    stale.length = 0;
  }

  // Tiles render before the socket is open. Firing a request now would only be rejected, so skip it
  // — and deliberately don't stamp the throttle, so the next render retries once connected.
  if (stale.length && typeof websocket.isConnected === 'function' && !websocket.isConnected()) {
    stale.length = 0;
  }

  if (!stale.length) {
    await Promise.all(inFlight);
    return collect();
  }

  const end = new Date(now);
  const start = new Date(now - SENSOR_HISTORY_WINDOW_MS);

  // Attribute-backed series (weather/climate temperatures) need the attributes in the response, so
  // they can't share a request with plain state series, which fetch far less data.
  const stateIds = stale.filter((entityId) => !getGraphSeriesAttribute(entityId));
  const attributeIds = stale.filter((entityId) => getGraphSeriesAttribute(entityId));

  /**
   * Issues one history request for a batch of entities and writes the results into the cache.
   * The returned promise is stored on each entry so concurrent callers share it instead of
   * re-requesting.
   *
   * @param {string[]} batchIds - Entity IDs to fetch in this request.
   * @param {boolean} withAttributes - Whether the response must include attributes.
   * @returns {Promise<void>} Resolves once the cache has been updated.
   */
  const runRequest = (batchIds, withAttributes) => {
    let request;

    const run = async () => {
      try {
        const response = assertSuccessfulWebSocketResponse(
          await websocket.request({
            type: 'history/history_during_period',
            start_time: start.toISOString(),
            end_time: end.toISOString(),
            entity_ids: batchIds,
            minimal_response: !withAttributes,
            no_attributes: !withAttributes,
            // The entity's state at the start of the window, so every line can be drawn from the
            // left edge rather than from its own first change.
            include_start_time_state: true,
            // Home Assistant defaults this to true, which drops rows its per-domain "significant
            // change" rules consider uninteresting. For a weather entity only a CONDITION change is
            // significant, so a temperature drifting 22°->31° under an unchanged sky records nothing
            // — the outside series came back with 4 points a day. Ask for every recorded row.
            significant_changes_only: false,
          }),
          'Home Assistant history request failed'
        );

        if (generation !== ensureEntityCacheScope()) return;
        const completedAt = Date.now();
        batchIds.forEach((entityId) => {
          const entry = getSensorHistoryCacheEntry(entityId);
          entry.series = pruneSensorHistorySeries(
            mergeLiveSensorReadings(
              normalizeSensorHistoryResponse(response, entityId, {
                allowBareArray: batchIds.length === 1,
              }),
              entry.series
            ),
            completedAt
          );
          // Only a SUCCESSFUL fetch starts the refresh throttle. Tiles render before the WebSocket
          // is open, so the first attempt is rejected with "not connected"; stamping that failure
          // would leave the chart empty for the full five minutes.
          entry.lastFetchAt = completedAt;
        });
      } catch (error) {
        // Keep whatever is cached and leave the throttle untouched so the next render retries.
        // The tile shows its "waiting for history" state, so the user still gets feedback.
        console.warn('Sensor history request failed:', error);
      } finally {
        if (generation === ensureEntityCacheScope())
          batchIds.forEach((entityId) => {
            const entry = getSensorHistoryCacheEntry(entityId);
            if (entry.promise === request) entry.promise = null;
          });
      }
    };

    request = run();
    batchIds.forEach((entityId) => {
      getSensorHistoryCacheEntry(entityId).promise = request;
    });

    return request;
  };

  const requests = [];
  if (stateIds.length) requests.push(runRequest(stateIds, false));
  if (attributeIds.length) requests.push(runRequest(attributeIds, true));

  await Promise.all([...requests, ...inFlight]);
  return collect();
}

/**
 * Fetches 24h history for a single entity.
 *
 * @param {string} entityId
 * @returns {Promise<Array<{value: number, timestamp: number}>>} Chronological samples.
 */
async function fetchSensorHistory(entityId) {
  if (!entityId) return [];
  const seriesByEntity = await fetchSensorHistoryBatch([entityId]);
  return seriesByEntity.get(entityId) || [];
}

function appendLiveSensorHistoryValue(entity) {
  if (!entity?.entity_id || !isFiniteNumericSensorState(entity)) return;
  const entry = sensorHistoryCache.get(entity.entity_id);
  if (!entry) return;

  const value = Number(entity.state);
  const timestamp = parseSensorHistoryTimestamp(entity);
  const previous = entry.series[entry.series.length - 1];
  if (previous && previous.timestamp === timestamp && previous.value === value) return;

  entry.series = appendHistoryPoint(
    entry.series,
    { value, timestamp },
    { cutoff: Date.now() - SENSOR_HISTORY_WINDOW_MS }
  );
}

function createSensorSparklineSvg(series, { width, height, className }) {
  const values = Array.isArray(series) ? series.map((point) => point.value) : [];
  // A sensor unchanged for the whole window has one row of history. A reading holds until the next
  // one, so it draws as a flat line across the band, as the detail view does, not as a dot that the
  // stretched viewBox turns into a 6x2px dash.
  const plotted = values.length === 1 ? [values[0], values[0]] : values;
  const points = buildSparklinePoints(plotted, width, height);
  if (!points) return null;

  const svg = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  // The CSS sets the stroke width in screen pixels (non-scaling-stroke), since the box stretches
  // the viewBox unevenly; this width is only the fallback.
  const polyline = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'polyline');
  polyline.setAttribute('points', points);
  polyline.setAttribute('fill', 'none');
  polyline.setAttribute('stroke', 'currentColor');
  polyline.setAttribute('stroke-width', '2');
  polyline.setAttribute('stroke-linecap', 'round');
  polyline.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(polyline);

  return svg;
}

function createSensorGaugeSvg(entity, series, customRange) {
  const range = resolveGaugeRange(entity, {
    series,
    min: customRange?.min ?? null,
    max: customRange?.max ?? null,
  });
  const fraction = clampGaugeFraction(entity.state, range.min, range.max);
  const arc = buildGaugeArc({
    width: SENSOR_TILE_GAUGE_WIDTH,
    height: SENSOR_TILE_GAUGE_HEIGHT,
    fraction,
    strokeWidth: SENSOR_TILE_GAUGE_STROKE_WIDTH,
  });

  const svg = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'svg');
  svg.setAttribute('class', 'control-sensor-gauge-svg');
  svg.setAttribute('viewBox', `0 0 ${SENSOR_TILE_GAUGE_WIDTH} ${SENSOR_TILE_GAUGE_HEIGHT}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMax meet');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('data-gauge-source', range.source);
  svg.setAttribute('data-gauge-min', String(range.min));
  svg.setAttribute('data-gauge-max', String(range.max));
  svg.setAttribute('data-gauge-fraction', fraction.toFixed(3));
  // The arc runs left to right whatever the language, and text-anchor follows the writing
  // direction: in a right-to-left page the bound labels would grow into the arc.
  svg.style.direction = 'ltr';

  const track = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'path');
  track.setAttribute('class', 'control-sensor-gauge-track');
  track.setAttribute('d', arc.trackPath);
  svg.appendChild(track);

  if (arc.valuePath) {
    const value = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'path');
    value.setAttribute('class', 'control-sensor-gauge-value');
    value.setAttribute('d', arc.valuePath);
    svg.appendChild(value);
  }

  const marker = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'circle');
  marker.setAttribute('class', 'control-sensor-gauge-marker');
  marker.setAttribute('cx', String(arc.endX));
  marker.setAttribute('cy', String(arc.endY));
  marker.setAttribute('r', '3');
  svg.appendChild(marker);

  const minLabel = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'text');
  minLabel.setAttribute('class', 'control-sensor-gauge-bound');
  minLabel.setAttribute('x', String(arc.cx - arc.radius - 4));
  minLabel.setAttribute('y', String(arc.cy + 3));
  minLabel.setAttribute('text-anchor', 'end');
  minLabel.textContent = formatGaugeBoundLabel(range.min);
  svg.appendChild(minLabel);

  const maxLabel = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'text');
  maxLabel.setAttribute('class', 'control-sensor-gauge-bound');
  maxLabel.setAttribute('x', String(arc.cx + arc.radius + 4));
  maxLabel.setAttribute('y', String(arc.cy + 3));
  maxLabel.setAttribute('text-anchor', 'start');
  maxLabel.textContent = formatGaugeBoundLabel(range.max);
  svg.appendChild(maxLabel);

  return svg;
}

/**
 * Render (or clear) the chart band of a numeric sensor tile according to its chart type.
 * `series` may be empty: the gauge only needs the live value, the line chart then draws nothing.
 */
function renderSensorTileChart(tile, entity, series = []) {
  const entityId = entity?.entity_id;
  if (!tile || !entityId || tile.dataset.entityId !== entityId) return;
  const info = tile.querySelector('.control-info');
  if (!info) return;

  const chartType = getQuickAccessTileChartType(entityId);
  tile.dataset.chartType = chartType;
  info.querySelector('.control-sensor-sparkline')?.remove();
  info.querySelector('.control-sensor-gauge')?.remove();
  if (chartType === 'none') return;

  if (chartType === 'gauge') {
    const gauge = document.createElement('div');
    gauge.className = 'control-sensor-gauge';
    gauge.appendChild(createSensorGaugeSvg(entity, series, getQuickAccessTileGaugeRange(entityId)));
    info.appendChild(gauge);
    return;
  }

  const svg = createSensorSparklineSvg(series, {
    width: SENSOR_TILE_SPARKLINE_WIDTH,
    height: SENSOR_TILE_SPARKLINE_HEIGHT,
    className: 'control-sensor-sparkline-svg',
  });
  if (!svg) return;

  const sparkline = document.createElement('div');
  sparkline.className = 'control-sensor-sparkline';
  sparkline.appendChild(svg);
  info.appendChild(sparkline);
}

/**
 * Draws a number that is wider than its tile smaller, down to a floor, so it keeps all its digits
 * ('123,456.79' cut to '123,456…' reads as a smaller number than it is). The ellipsis stays as the
 * last resort.
 *
 * @param {HTMLElement} readout - The tile's `.control-sensor-readout`.
 */
function fitSensorTileValue(readout) {
  const value = readout?.querySelector('.control-sensor-value');
  if (!value?.isConnected) return;
  // Measured at the size the stylesheet gives it, with no transition in the way. Under reduced
  // motion every property eases over 0.01ms, so a refit read the previous fitted size as the
  // natural one, decided the number fitted, and left it cut at full size once the size settled.
  value.style.transition = 'none';
  value.style.removeProperty('font-size');
  const fitted = getFittedSensorValueFontSize({
    fontSize: parseFloat(getComputedStyle(value).fontSize),
    naturalWidth: value.scrollWidth,
    availableWidth: value.clientWidth,
  });
  if (fitted !== null) value.style.fontSize = `${fitted}px`;
  // Laid out at its new size before the transition comes back, so it does not ease into it.
  void value.offsetWidth;
  value.style.removeProperty('transition');
  readout.dataset.fitWidth = String(readout.clientWidth);
  readout.dataset.fitSize = readout.closest('.control-item')?.dataset.valueSize || '';
}

// Refits a reading when its tile's width changes (a resize, a different number of columns). The
// height changes with the font size, so only a change of width counts, or fitting would loop.
// Chromium's observer holds what it watches, and a readout holds its whole tile (the chart and
// about a hundred nodes), so a tile that leaves the page has to be let go: where the widget removes
// or replaces a tile (releaseSensorTileValueFit), and as the observer reports any other one leaving.
const sensorValueFitObserver =
  typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        // Fitting changes layout, which an observer must not do while it is being delivered.
        requestAnimationFrame(() => {
          for (const { target } of entries) {
            if (!target.isConnected) sensorValueFitObserver.unobserve(target);
            else if (target.dataset.fitWidth !== String(target.clientWidth)) {
              fitSensorTileValue(target);
            }
          }
        });
      })
    : null;

// Every reading on screen, fitted again: see watchSensorValueFitInputs for when.
function refitSensorTileValues() {
  document.querySelectorAll('.control-sensor-readout').forEach(fitSensorTileValue);
}

if (typeof document !== 'undefined' && document.body && document.defaultView) {
  watchSensorValueFitInputs(document, refitSensorTileValues);
}

/**
 * Refits a tile's reading whenever the tile's width changes; see sensorValueFitObserver.
 * @param {Element} tile
 */
function observeSensorTileValueFit(tile) {
  const readout = tile?.querySelector('.control-sensor-readout');
  if (readout) sensorValueFitObserver?.observe(readout);
}

/**
 * Lets go of everything the page keeps for a tile that is about to be removed or replaced: its
 * camera preview (stream, timers, observer) and the observer that refits its readings. Both hold
 * the whole tile, so a tile that skips this stays in memory after it leaves.
 * @param {Element} tile
 */
function releaseTile(tile) {
  camera.disposeCameraPreview?.(tile);
  releaseSensorTileValueFit(tile);
}

/**
 * Stops refitting the readings of a tile that is about to leave the page; see
 * sensorValueFitObserver.
 * @param {Element} tile
 */
function releaseSensorTileValueFit(tile) {
  if (!sensorValueFitObserver || !tile?.querySelectorAll) return;
  tile
    .querySelectorAll('.control-sensor-readout')
    .forEach((readout) => sensorValueFitObserver.unobserve(readout));
}

function mountSensorTileChart(tile, entity) {
  const generation = ensureEntityCacheScope();
  if (!tile || !entity?.entity_id || !isFiniteNumericSensorState(entity)) return;
  const chartType = getQuickAccessTileChartType(entity.entity_id);
  tile.dataset.chartType = chartType;
  if (chartType === 'none') return;

  const entry = sensorHistoryCache.get(entity.entity_id);
  if (entry?.series?.length || chartType === 'gauge') {
    renderSensorTileChart(tile, entity, entry?.series || []);
  }

  fetchSensorHistory(entity.entity_id).then(() => {
    if (generation !== ensureEntityCacheScope() || !tile.isConnected) return;
    const stateNow = state.STATES?.[entity.entity_id] || entity;
    const latest = isFiniteNumericSensorState(stateNow) ? stateNow : entity;
    // The reading the tile shows joins its line, as it does when the tile is redrawn later: a
    // sensor with nothing recorded draws the same line the first time as it does the second.
    appendLiveSensorHistoryValue(latest);
    renderSensorTileChart(tile, latest, sensorHistoryCache.get(entity.entity_id)?.series || []);
  });
}

function renderSensorDetailSparkline(container, series, timeDomain) {
  container.replaceChildren();
  const stats = summarizeHistory(series);
  container.hidden = !stats;
  if (!stats) return;
  const padding = Math.max((stats.max - stats.min) * 0.05, Math.abs(stats.max) * 0.01, 0.01);
  // A reading holds until the next one, so carry the last value on to "now". A period with a
  // single sample then draws a flat line instead of one dot at the far end.
  const last = series.findLast((point) => Number.isFinite(point.value));
  const drawn =
    Number.isFinite(timeDomain?.end) && last.timestamp < timeDomain.end
      ? [...series, { value: last.value, timestamp: timeDomain.end }]
      : series;
  const points = buildTimeSeriesPoints(drawn, {
    timeDomain,
    valueDomain: { min: stats.min - padding, max: stats.max + padding },
    width: SENSOR_DETAIL_SPARKLINE_WIDTH,
    height: SENSOR_DETAIL_SPARKLINE_HEIGHT,
  });
  const svg = createSvgElement('svg', {
    class: 'sensor-detail-sparkline-svg',
    viewBox: `0 0 ${SENSOR_DETAIL_SPARKLINE_WIDTH} ${SENSOR_DETAIL_SPARKLINE_HEIGHT}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  svg.append(
    createSvgElement('polyline', {
      points,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
    })
  );
  if (series.length === 1) {
    const [cx, cy] = points.split(' ')[0].split(',');
    svg.append(createSvgDot(cx, cy, 'sensor-detail-sparkline-dot'));
  }
  container.append(svg);
}

// ---------------------------------------------------------------------------
// Comparison graph tiles
// ---------------------------------------------------------------------------

/**
 * Looks up a comparison graph in the current config.
 *
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @returns {?{id: string, name: string, span: number, entityIds: string[]}} Null if it no longer exists.
 */
function getComparisonGraphById(graphId) {
  return getComparisonGraph(state.CONFIG || {}, graphId);
}

/**
 * Resolves a graph's configured entities into drawable series. The colour slot comes from the
 * entity's index in the persisted list, so hiding or failing to resolve one series never
 * repaints the others.
 */
function getComparisonGraphSeries(graph) {
  const hours = normalizeComparisonGraphHours(graph?.hours);
  const entityIds = Array.isArray(graph?.entityIds) ? graph.entityIds : [];
  const fallbackTemperatureUnit = state.UNIT_SYSTEM?.temperature || '';

  return entityIds.map((entityId, index) => {
    const entity = state.STATES?.[entityId] || null;
    return {
      entityId,
      entity,
      colorSlot: getSeriesColorSlot(index),
      name: entity ? utils.getEntityDisplayName(entity) : entityId,
      unit: readGraphSeriesUnit(entity, { fallbackTemperatureUnit }),
      value: readGraphSeriesValue(entity),
      series: getGraphRangeSeries(entityId, hours),
    };
  });
}

/**
 * The series a graph draws for one entity over its range. A day or less comes from the shared
 * 24 hour history, cut to the range; a week or a month comes from the statistics cache.
 */
function getGraphRangeSeries(entityId, hours) {
  if (hours > 24) return graphRangeCache.get(`${hours}|${entityId}`)?.series || [];
  const series = sensorHistoryCache.get(entityId)?.series || [];
  return hours === 24 ? series : sliceSeriesToWindow(series, hours * 3600000);
}

/**
 * Fills graphRangeCache for a graph that looks back a week or more. Long-term statistics answer
 * first (hourly for a week, daily beyond); an entity with none (a weather entity, a sensor the
 * recorder does not keep statistics for, a new recorder) is read from the recorder history for the
 * same window instead.
 *
 * @param {string[]} entityIds
 * @param {number} hours - 168 or 720.
 * @returns {Promise<void>}
 */
async function fetchGraphRangeBatch(entityIds, hours) {
  const generation = ensureEntityCacheScope();
  if (typeof websocket.request !== 'function') return;
  if (typeof websocket.isConnected === 'function' && !websocket.isConnected()) return;
  const now = Date.now();
  const stale = [...new Set(entityIds)].filter((entityId) => {
    const entry = graphRangeCache.get(`${hours}|${entityId}`);
    return !entry?.lastFetchAt || now - entry.lastFetchAt >= SENSOR_HISTORY_REFRESH_THROTTLE_MS;
  });
  if (!stale.length) return;

  const start = now - hours * 3600000;
  const store = (entityId, series) => {
    graphRangeCache.set(`${hours}|${entityId}`, {
      series: compactHistorySeries(series),
      lastFetchAt: Date.now(),
    });
  };
  try {
    const rows = await fetchLongTermStatistics(websocket, {
      statisticIds: stale.filter((entityId) => !getGraphSeriesAttribute(entityId)),
      startTime: start,
      endTime: now,
      period: getStatisticsPeriod(hours),
    });
    if (generation !== ensureEntityCacheScope()) return;
    const missing = [];
    stale.forEach((entityId) => {
      const series = statisticsToSeries(rows[entityId]);
      if (series.length) store(entityId, series);
      else missing.push(entityId);
    });
    for (const entityId of missing) {
      const withAttributes = !!getGraphSeriesAttribute(entityId);
      const response = assertSuccessfulWebSocketResponse(
        await websocket.request({
          type: 'history/history_during_period',
          start_time: new Date(start).toISOString(),
          end_time: new Date(now).toISOString(),
          entity_ids: [entityId],
          minimal_response: !withAttributes,
          no_attributes: !withAttributes,
          include_start_time_state: true,
          significant_changes_only: false,
        }),
        'Home Assistant history request failed'
      );
      if (generation !== ensureEntityCacheScope()) return;
      store(entityId, normalizeSensorHistoryResponse(response, entityId));
    }
  } catch (error) {
    // Keep what is cached and leave the throttle alone, so the next render tries again.
    console.warn('Comparison graph range request failed:', error);
  }
}

/**
 * Creates an SVG element with the given attributes.
 *
 * @param {string} name - SVG tag name (e.g. `polyline`).
 * @param {Object<string, (string|number)>} [attributes]
 * @returns {SVGElement}
 */
function createSvgElement(name, attributes = {}) {
  const node = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => {
    node.setAttribute(key, String(value));
  });
  return node;
}

/**
 * A round dot that stays round in an SVG stretched unevenly by preserveAspectRatio="none": a
 * zero-length segment with a round cap, whose width the CSS sets in screen pixels
 * (vector-effect: non-scaling-stroke). A <circle> would be drawn as an ellipse.
 *
 * @param {number|string} cx - Centre x, in viewBox units.
 * @param {number|string} cy - Centre y, in viewBox units.
 * @param {string} className - Class carrying the dot's colour and diameter.
 * @param {Object<string, (string|number)>} [attributes] - Extra attributes (the series stroke).
 * @returns {SVGElement}
 */
function createSvgDot(cx, cy, className, attributes = {}) {
  return createSvgElement('path', {
    class: className,
    d: `M${cx} ${cy}h0`,
    fill: 'none',
    'stroke-linecap': 'round',
    ...attributes,
  });
}

/**
 * Builds the multi-series SVG plot: one polyline per series, all projected onto a shared time axis
 * and a shared value domain.
 *
 * @param {Array<Object>} entries - Resolved series from getComparisonGraphSeries().
 * @returns {?{svg: SVGElement, crosshair: SVGElement, timeDomain: Object, plotWidth: number}}
 *   Null when there is nothing plottable yet.
 */
function buildComparisonGraphPlot(entries, windowMs = SENSOR_HISTORY_WINDOW_MS) {
  const plotWidth = COMPARISON_GRAPH_WIDTH - COMPARISON_GRAPH_INSET * 2;
  const plotHeight = COMPARISON_GRAPH_HEIGHT - COMPARISON_GRAPH_INSET * 2;
  const timeDomain = computeTimeDomain({ now: Date.now(), windowMs });
  if (!timeDomain) return null;

  // Sensors report at different times, so a line's samples rarely reach either edge. Split each
  // series into what was measured and what is merely held, so both edges can be drawn (making the
  // series comparable at the start and at "now") while staying visibly distinct from real data.
  const plotted = entries.map((entry) => ({
    ...entry,
    spans: splitSeriesAtWindow(entry.series, timeDomain),
  }));

  // One value domain per unit. Series in the same unit share a domain, so their real offset shows;
  // a series in a different unit (a humidity beside temperatures) is scaled against its own kind
  // instead of being crushed into a sliver by a domain it has no business sharing. This is what the
  // editor's mixed-unit warning promises the user.
  const domainByEntityId = computeValueDomainsByUnit(
    plotted.map((entry) => ({
      entityId: entry.entityId,
      unit: entry.unit,
      points: [...entry.spans.lead, ...entry.spans.measured, ...entry.spans.trail],
    }))
  );
  if (!domainByEntityId.size) return null;

  const svg = createSvgElement('svg', {
    class: 'comparison-graph-svg',
    viewBox: `0 0 ${COMPARISON_GRAPH_WIDTH} ${COMPARISON_GRAPH_HEIGHT}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const plot = createSvgElement('g', {
    transform: `translate(${COMPARISON_GRAPH_INSET}, ${COMPARISON_GRAPH_INSET})`,
  });

  const crosshair = createSvgElement('line', {
    class: 'comparison-graph-crosshair',
    y1: 0,
    y2: plotHeight,
    x1: 0,
    x2: 0,
    visibility: 'hidden',
  });
  plot.appendChild(crosshair);

  let drew = false;
  plotted.forEach((entry) => {
    // Absent when the series has no plottable points — there is no scale to draw it against.
    const valueDomain = domainByEntityId.get(entry.entityId);
    if (!valueDomain) return;

    const stroke = `var(--chart-series-${entry.colorSlot})`;
    const project = (span) =>
      buildTimeSeriesPoints(span, {
        timeDomain,
        valueDomain,
        width: plotWidth,
        height: plotHeight,
      });

    const drawSpan = (span, { held }) => {
      const points = project(span);
      if (!points) return null;

      const coords = points.split(' ');
      const firstX = Number(coords[0].split(',')[0]);
      const lastX = Number(coords[coords.length - 1].split(',')[0]);
      // A span narrower than a pixel (a sensor that reported seconds ago) would only add a stray
      // dash at the edge. Keep it in the data — for the end dot — but don't draw it.
      const visible = coords.length >= 2 && Math.abs(lastX - firstX) >= 0.5;

      if (visible || !held) drew = true;
      if (!visible) return points;

      plot.appendChild(
        createSvgElement('polyline', {
          class: held
            ? 'comparison-graph-line comparison-graph-line-held'
            : 'comparison-graph-line',
          points,
          fill: 'none',
          stroke,
          'stroke-width': 2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );
      return points;
    };

    // Held spans are dashed: the value is known (a state persists until it changes) but nothing was
    // recorded there, and drawing it like real data would overstate what we know.
    drawSpan(entry.spans.lead, { held: true });
    drawSpan(entry.spans.measured, { held: false });
    const trail = drawSpan(entry.spans.trail, { held: true });

    // End dot at "now", ringed in the surface colour so overlapping sensors stay legible.
    const endPoints = trail || project(entry.spans.measured);
    if (!endPoints) return;
    const [endX, endY] = endPoints.split(' ').at(-1).split(',').map(Number);
    plot.appendChild(createSvgDot(endX, endY, 'comparison-graph-end-ring'));
    plot.appendChild(createSvgDot(endX, endY, 'comparison-graph-end-dot', { stroke }));
  });

  if (!drew) return null;

  svg.appendChild(plot);
  return { svg, crosshair, timeDomain, plotWidth };
}

// One decimal everywhere a graph shows a reading, so the legend and the hover tooltip agree and a
// value just below zero is not "-0".
function formatGraphReading(value, unit) {
  return joinUnit(formatReadingNumber(value, { maximum: 1 }), unit);
}

/**
 * Formats a series' current value for the legend.
 *
 * @param {Object} entry - A resolved series.
 * @returns {string} e.g. `21.4 °C`, or a placeholder when the entity has no numeric value.
 */
function formatComparisonGraphValue(entry) {
  if (entry.value === null || entry.value === undefined) return t('No data');
  return formatGraphReading(entry.value, entry.unit);
}

/**
 * Builds the legend: a colour swatch, name and live value per series.
 *
 * The legend is required, not decorative — several series colours fall below 3:1 contrast on the
 * light surface, so the visible name is what carries identity. Text stays in text tokens; the
 * colour lives in the swatch beside it, never in the text.
 *
 * @param {Array<Object>} entries - Resolved series.
 * @returns {HTMLElement}
 */
function buildComparisonGraphLegend(entries) {
  const legend = document.createElement('div');
  legend.className = 'comparison-graph-legend';

  entries.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'comparison-graph-legend-item';

    const swatch = document.createElement('span');
    swatch.className = 'comparison-graph-swatch';
    swatch.style.background = `var(--chart-series-${entry.colorSlot})`;

    const name = document.createElement('span');
    name.className = 'comparison-graph-legend-name';
    name.textContent = entry.name;

    const value = document.createElement('span');
    value.className = 'comparison-graph-legend-value';
    value.textContent = formatComparisonGraphValue(entry);

    row.appendChild(swatch);
    row.appendChild(name);
    row.appendChild(value);
    legend.appendChild(row);
  });

  return legend;
}

/**
 * Wires the crosshair and tooltip. The crosshair finds the time; the tooltip then lists EVERY
 * series at that time, so the pointer never has to land on a 2px line to read a value.
 *
 * @param {HTMLElement} frame - The positioned container the tooltip is placed in.
 * @param {{svg: SVGElement, crosshair: SVGElement, timeDomain: Object, plotWidth: number}} plot
 * @param {Array<Object>} entries - Resolved series.
 * @param {{clientX: ?number}} pointer - Where the pointer is over the tile, kept across repaints;
 *   null while it is elsewhere.
 * @returns {function({clientX: number}): void} The move handler, to show the readout at a point.
 */
function attachComparisonGraphHover(frame, plot, entries, pointer) {
  const { svg, crosshair, timeDomain, plotWidth } = plot;
  const spansDays = timeDomain.end - timeDomain.start >= 24 * 60 * 60 * 1000;

  const tooltip = document.createElement('div');
  tooltip.className = 'comparison-graph-tooltip';
  tooltip.hidden = true;
  frame.appendChild(tooltip);

  const hide = () => {
    pointer.clientX = null;
    tooltip.hidden = true;
    crosshair.setAttribute('visibility', 'hidden');
  };

  // A series name gives up its tail only as far as it has to: when the tooltip is wider than the
  // room on the roomier side of the pointer, the names (never below a few letters) take the
  // difference, so 'Upstairs bedroom temperature' and 'Upstairs bedroom humidity' still differ
  // wherever there is space to say so.
  const fitNames = (room) => {
    const names = [...tooltip.querySelectorAll('.comparison-graph-tooltip-name')];
    names.forEach((name) => {
      name.style.maxWidth = '';
    });
    const excess = tooltip.offsetWidth - room;
    const widest = Math.max(0, ...names.map((name) => name.offsetWidth));
    if (excess <= 0 || !widest) return;
    const cap = Math.max(COMPARISON_GRAPH_TOOLTIP_NAME_MIN_WIDTH, widest - excess);
    names.forEach((name) => {
      name.style.maxWidth = `${cap}px`;
    });
  };

  // Beside the pointer, on whichever side has room, so the crosshair and the curves being read stay
  // visible. A tooltip taller than the plot (four series or more) ends where the plot does and rises
  // over the header instead of dropping over the legend.
  const placeTooltip = (pointerX) => {
    const frameWidth = frame.clientWidth;
    const frameHeight = frame.clientHeight;
    fitNames(Math.max(pointerX, frameWidth - pointerX) - COMPARISON_GRAPH_TOOLTIP_GAP);
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const gap = COMPARISON_GRAPH_TOOLTIP_GAP;
    let left = pointerX + gap;
    if (left + width > frameWidth) {
      left = pointerX - gap - width;
      // Room on neither side: sit at the edge with more of it left.
      if (left < 0) left = pointerX > frameWidth / 2 ? 0 : frameWidth - width;
    }
    tooltip.style.left = `${Math.max(0, Math.min(left, frameWidth - width))}px`;
    tooltip.style.top = `${Math.min(0, frameHeight - height)}px`;
  };

  const move = (event) => {
    pointer.clientX = event.clientX;
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width) return;

    const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    // The plot sits inside the viewBox's margin, so the pointer's place on the plot is its place in
    // the box less that margin. Without it the crosshair trailed the pointer by up to 14px at the
    // edges and the time was read from the wrong spot.
    const plotX = Math.min(
      plotWidth,
      Math.max(0, ratio * COMPARISON_GRAPH_WIDTH - COMPARISON_GRAPH_INSET)
    );
    const timestamp = timeDomain.start + (timeDomain.end - timeDomain.start) * (plotX / plotWidth);

    crosshair.setAttribute('visibility', 'visible');
    crosshair.setAttribute('x1', String(plotX));
    crosshair.setAttribute('x2', String(plotX));

    // One tooltip lists every series at this time, so the pointer never has to land on a line.
    tooltip.textContent = '';

    const heading = document.createElement('div');
    heading.className = 'comparison-graph-tooltip-time';
    // Hour and minute, with the weekday once the graph reaches back a day or more, so a reading
    // from yesterday does not look like one from today.
    heading.textContent = formatClockDateTime(new Date(timestamp), {
      ...(spansDays ? { weekday: 'short' } : {}),
      ...getClockFaceTimeOptions(),
    });
    tooltip.appendChild(heading);

    entries.forEach((entry) => {
      // Every series is read at the SAME hovered time — the value it held then, which is its latest
      // sample at or before it. Snapping each series to its own nearest sample would list readings
      // taken at different moments under one heading, and could even answer with a reading the
      // entity had not reported yet.
      const sample = findSampleAtOrBefore(entry.series, timestamp);
      if (!sample) return;

      const row = document.createElement('div');
      row.className = 'comparison-graph-tooltip-row';

      const key = document.createElement('span');
      key.className = 'comparison-graph-tooltip-key';
      key.style.background = `var(--chart-series-${entry.colorSlot})`;

      const value = document.createElement('span');
      value.className = 'comparison-graph-tooltip-value';
      // Rounded as the legend rounds, so the same number is not 21.4567 here and 21.5 there.
      value.textContent = formatGraphReading(sample.value, entry.unit);

      const name = document.createElement('span');
      name.className = 'comparison-graph-tooltip-name';
      name.textContent = entry.name;

      row.appendChild(key);
      row.appendChild(value);
      row.appendChild(name);
      tooltip.appendChild(row);
    });

    tooltip.hidden = false;
    placeTooltip(event.clientX - frame.getBoundingClientRect().left);
  };

  frame.addEventListener('pointermove', move);
  frame.addEventListener('pointerleave', hide);
  return move;
}

// Where the pointer is over each graph tile. A repaint builds a new chart under a pointer that has
// not moved, so it fires no event of its own; this is how the readout follows it across.
const comparisonGraphPointers = new WeakMap();

/**
 * Renders (or re-renders) a graph tile's chart and legend.
 *
 * @param {HTMLElement} tile - The `.comparison-graph-tile` element.
 * @param {{id: string, name: string, span: number, entityIds: string[]}} graph
 * @returns {void}
 */
function renderComparisonGraphBody(tile, graph) {
  const body = tile.querySelector('.comparison-graph-body');
  if (!body) return;

  const entries = getComparisonGraphSeries(graph);
  const plot = buildComparisonGraphPlot(
    entries,
    normalizeComparisonGraphHours(graph?.hours) * 3600000
  );

  if (!plot) {
    // Hold whatever is already drawn rather than blanking the chart on a refresh that returned
    // nothing — a skeleton flash on every poll is worse than a slightly stale curve.
    if (body.querySelector('.comparison-graph-frame')) return;
    body.textContent = '';
    const empty = document.createElement('div');
    empty.className = 'comparison-graph-empty';
    empty.textContent = entries.length ? t('Waiting for history...') : t('No sensors selected');
    body.appendChild(empty);
    return;
  }

  let pointer = comparisonGraphPointers.get(tile);
  if (!pointer) {
    pointer = { clientX: null };
    comparisonGraphPointers.set(tile, pointer);
  }
  // Only a chart the pointer is still over gets its readout back. The pointer can go without a
  // pointerleave reaching the chart (the window hidden to the tray, the tile hidden by a page
  // switch, a chart replaced under it), and the readout then stayed at a point it had left.
  if (!body.querySelector('.comparison-graph-frame')?.matches(':hover')) pointer.clientX = null;
  const hoveredX = pointer.clientX;

  body.textContent = '';

  const frame = document.createElement('div');
  frame.className = 'comparison-graph-frame';
  frame.appendChild(plot.svg);
  const showReadoutAt = attachComparisonGraphHover(frame, plot, entries, pointer);

  body.appendChild(frame);
  body.appendChild(buildComparisonGraphLegend(entries));
  // A live reading repaints the chart while someone is reading it. The crosshair and the tooltip
  // are put back under the pointer, with the new values, or they vanished every time one of the
  // graphed sensors reported, which for a busy power sensor is every few seconds.
  if (hoveredX !== null) showReadoutAt({ clientX: hoveredX });
}

/**
 * The tile's reconciliation key. Structural only: a live value change keeps the tile and has
 * refreshComparisonGraphTiles() repaint its chart and legend, which puts the hover readout back
 * under the pointer (see renderComparisonGraphBody).
 *
 * @param {{id: string, name: string, span: number, entityIds: string[]}} graph
 * @returns {string}
 */
function getComparisonGraphSignature(graph) {
  return `graph|${graph.id}|${graph.name}|${graph.span}|${normalizeComparisonGraphHours(graph.hours)}|${(graph.entityIds || []).join(',')}`;
}

function getComparisonGraphRangeLabel(hours) {
  const value = normalizeComparisonGraphHours(hours);
  if (value === 6) return t('6h');
  if (value === 168) return t('7d');
  if (value === 720) return t('30d');
  return t('24h');
}

/**
 * Creates a comparison graph tile for the Quick Access grid.
 *
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @returns {HTMLElement} A `.control-item` carrying `data-entity-id`, as the grid contract requires.
 */
function createComparisonGraphTile(graphId) {
  const graph = getComparisonGraphById(graphId);

  const tile = document.createElement('div');
  tile.className = 'control-item comparison-graph-tile';
  tile.dataset.entityId = graphId;

  const span = normalizeComparisonGraphSpan(graph?.span);
  tile.dataset.span = String(span);
  tile.style.gridColumn = `span ${span}`;

  if (!graph) {
    tile.classList.add('unavailable-entity');
    tile.textContent = t('Graph unavailable');
    return tile;
  }

  tile.dataset.renderSignature = getComparisonGraphSignature(graph);
  // Without a name the tile reads as loose text and a chart; the title names the whole group.
  tile.setAttribute('role', 'group');
  tile.setAttribute('aria-label', graph.name);

  const header = document.createElement('div');
  header.className = 'comparison-graph-header';

  const title = document.createElement('span');
  title.className = 'comparison-graph-title';
  title.textContent = graph.name;

  const range = document.createElement('span');
  range.className = 'comparison-graph-range';
  range.textContent = getComparisonGraphRangeLabel(graph.hours);

  header.appendChild(title);
  header.appendChild(range);
  tile.appendChild(header);

  const body = document.createElement('div');
  body.className = 'comparison-graph-body';
  tile.appendChild(body);

  hydrateComparisonGraphTile(tile, graphId);

  return tile;
}

/**
 * Paints a graph tile from cache, then fetches its history and repaints.
 *
 * Also called when an existing tile is re-used on a re-render: the first fetch happens before the
 * WebSocket is open (so it is rejected), and without a retry here the chart would stay empty until
 * the next structural change.
 *
 * @param {HTMLElement} tile - The `.comparison-graph-tile` element.
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @param {Object} [options]
 * @param {boolean} [options.renderNow=true] - Paint from cache before fetching. Pass false when the
 *   tile is already showing a chart, so a refresh doesn't rebuild the DOM needlessly.
 * @returns {Promise<void>}
 */
async function hydrateComparisonGraphTile(tile, graphId, { renderNow = true } = {}) {
  const graph = getComparisonGraphById(graphId);
  if (!graph) return;

  if (renderNow) renderComparisonGraphBody(tile, graph);

  try {
    const hours = normalizeComparisonGraphHours(graph.hours);
    if (hours > 24) await fetchGraphRangeBatch(graph.entityIds, hours);
    else await fetchSensorHistoryBatch(graph.entityIds);
  } catch (error) {
    console.error('Error loading comparison graph history:', error);
    return;
  }

  if (!tile.isConnected) return;
  const current = getComparisonGraphById(graphId);
  if (current) renderComparisonGraphBody(tile, current);
}

/**
 * Applies each graph's configured width, clamped to the columns the grid actually has. The grid is
 * `repeat(auto-fit, minmax(120px, 1fr))`, so a narrow window may have fewer columns than the graph
 * asks for — and a span wider than the grid would add an implicit column and overflow horizontally.
 */
function applyComparisonGraphSpans(container) {
  const grid = container || document.getElementById('quick-controls');
  if (!grid) return;

  const tiles = grid.querySelectorAll('.comparison-graph-tile');
  if (!tiles.length) return;

  const templateColumns = window.getComputedStyle(grid).gridTemplateColumns || '';
  const columnCount = templateColumns.split(' ').filter(Boolean).length;

  tiles.forEach((tile) => {
    const desired = normalizeComparisonGraphSpan(Number(tile.dataset.span));
    const span = columnCount > 0 ? Math.min(desired, columnCount) : desired;
    tile.style.gridColumn = `span ${span}`;
  });
}

// Resizing the window changes how many columns fit, so the clamp has to be re-applied.
let comparisonGraphResizeTimer = null;
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('resize', () => {
    if (comparisonGraphResizeTimer) clearTimeout(comparisonGraphResizeTimer);
    comparisonGraphResizeTimer = setTimeout(() => {
      comparisonGraphResizeTimer = null;
      applyComparisonGraphSpans();
    }, 150);
  });
}

let comparisonGraphRedrawTimer = null;
// Graphs waiting for the next repaint. Each call only knows the graphs its own entity is in, and
// its reading is already in the history cache, so a graph forgotten here would keep a stale curve
// and legend until one of its own sensors reported again.
const pendingComparisonGraphIds = new Set();

/**
 * Repaints graph tiles in place after a live state change. Changes inside one window coalesce into
 * a single repaint of every graph that changed, and the window is a throttle, not a debounce: a
 * graph whose sensors report faster than the window still repaints once per window instead of
 * waiting for them to go quiet.
 *
 * @param {Object} entity - The Home Assistant entity that just changed.
 * @returns {void}
 */
function refreshComparisonGraphTiles(entity) {
  const entityId = entity?.entity_id;
  if (!entityId) return;

  const graphs = (state.CONFIG?.comparisonGraphs || []).filter(
    (graph) => Array.isArray(graph.entityIds) && graph.entityIds.includes(entityId)
  );
  if (!graphs.length) return;

  // A graphed entity usually has no tile of its own, so the tile update path never appends its
  // live reading to the history cache. Do it here or the curve stops at the last fetch. Reads the
  // value through the series resolver, since a weather entity's state is not its temperature.
  const entry = sensorHistoryCache.get(entityId);
  const value = readGraphSeriesValue(entity);
  if (entry && value !== null) {
    // A weather entity's temperature moves without its state moving, and `last_changed` only
    // tracks the state — so an attribute-backed reading dates itself by `last_updated`, or it
    // would be plotted back at whenever the sky last changed.
    const timestamp = parseSensorHistoryTimestamp(entity, {
      preferLastUpdated: !!getGraphSeriesAttribute(entityId),
    });
    const previous = entry.series[entry.series.length - 1];
    if (!previous || previous.timestamp !== timestamp || previous.value !== value) {
      entry.series = appendHistoryPoint(
        entry.series,
        { value, timestamp },
        { cutoff: Date.now() - SENSOR_HISTORY_WINDOW_MS }
      );
    }
  }

  graphs.forEach((graph) => pendingComparisonGraphIds.add(graph.id));
  if (comparisonGraphRedrawTimer) return;
  comparisonGraphRedrawTimer = setTimeout(() => {
    comparisonGraphRedrawTimer = null;
    const graphIds = [...pendingComparisonGraphIds];
    pendingComparisonGraphIds.clear();
    // Matched on the dataset rather than through a selector: a graph id contains a colon, and
    // building a selector out of it drags in CSS.escape — which this timer callback runs outside
    // of any try/catch, so a host without it takes the whole repaint down with a ReferenceError.
    const tiles = [...document.querySelectorAll('.comparison-graph-tile')];
    graphIds.forEach((graphId) => {
      const tile = tiles.find((node) => node.dataset.entityId === graphId);
      const current = getComparisonGraphById(graphId);
      if (tile && current) renderComparisonGraphBody(tile, current);
    });
  }, COMPARISON_GRAPH_REDRAW_INTERVAL_MS);
}

/**
 * The unit a series is measured in, falling back to the Home Assistant temperature unit for
 * attribute-backed entities that don't declare one.
 *
 * @param {?Object} entity
 * @returns {string} e.g. `°C`, or an empty string when unknown.
 */
function getGraphSeriesUnitFor(entity) {
  return readGraphSeriesUnit(entity, {
    fallbackTemperatureUnit: state.UNIT_SYSTEM?.temperature || '',
  });
}

// A weather integration is usually named something like "Forecast Home", which says nothing about
// the outside temperature it provides — the one series a comparison graph most often wants. These
// aliases make it findable by the words people actually type.
const GRAPH_SEARCH_ALIASES = {
  weather: 'outside outdoor weather forecast temperature',
  climate: 'thermostat climate temperature',
};

/**
 * Extra search terms for an entity, so it can be found by what it measures rather than only by its
 * name.
 *
 * @param {Object} entity
 * @returns {string} Space-separated aliases, or an empty string.
 */
function getGraphSearchAlias(entity) {
  const domain = typeof entity?.entity_id === 'string' ? entity.entity_id.split('.')[0] : '';
  return GRAPH_SEARCH_ALIASES[domain] || '';
}

/**
 * Persists a config that contains comparison graph changes, then re-renders the grid.
 *
 * @param {Object} nextConfig
 * @returns {Promise<Object>}
 */
function persistComparisonGraphConfig(nextConfig) {
  const persistence = setQuickAccessConfig(nextConfig, { render: false });
  renderQuickControls();
  return persistence;
}

/**
 * Creates an empty comparison graph in the active view and opens its editor.
 *
 * @returns {Promise<void>}
 */
async function addComparisonGraphTile() {
  const config = ensureQuickAccessConfig();
  const activeTab = getActiveQuickAccessTab(config);
  const nextConfig = addComparisonGraph(config, {
    name: t('Comparison graph'),
    entityIds: [],
    tabId: activeTab?.id,
  });
  const result = await persistComparisonGraphConfig(nextConfig);
  if (!result.success) return;

  const added = (result.config?.comparisonGraphs || nextConfig.comparisonGraphs || []).at(-1);
  if (added) showComparisonGraphModal(added.id);
}

/**
 * Opens the comparison graph editor: rename, set width, add/remove entities, delete.
 *
 * The picker lists numeric sensors plus attribute-backed entities (weather, climate), shows each
 * one's unit so a mismatched scale is visible before it is added, and enforces the series cap.
 *
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @returns {void}
 */
function showComparisonGraphModal(graphId) {
  const initial = getComparisonGraphById(graphId);
  if (!initial) return;

  // Closing waits for a save that is still going, so a rename that began when the name field lost
  // focus (the click on Done) is finished, not dropped, and the dialog then closes on that click.
  let pendingSave = Promise.resolve();
  const modal = createEntityDetailModal({
    className: 'comparison-graph-modal',
    title: t('Edit comparison graph'),
    beforeClose: () => pendingSave,
  });
  const body = modal.querySelector('.modal-body');
  if (!body) return;
  const removeGraphModal = () => entityDetailModalClosers.get(modal)?.();

  const nameGroup = document.createElement('div');
  nameGroup.className = 'form-group';
  const nameLabel = document.createElement('label');
  nameLabel.textContent = t('Graph name');
  nameLabel.htmlFor = `comparison-graph-name-${graphId}`;
  const nameInput = document.createElement('input');
  nameInput.id = nameLabel.htmlFor;
  nameInput.type = 'text';
  nameInput.className = 'form-control';
  nameInput.maxLength = 40;
  nameInput.value = initial.name;
  nameGroup.appendChild(nameLabel);
  nameGroup.appendChild(nameInput);
  body.appendChild(nameGroup);

  const widthGroup = document.createElement('div');
  widthGroup.className = 'form-group';
  const widthLabel = document.createElement('label');
  widthLabel.textContent = t('Width');
  widthLabel.htmlFor = `comparison-graph-width-${graphId}`;
  const widthSelect = document.createElement('select');
  widthSelect.id = widthLabel.htmlFor;
  widthSelect.className = 'form-control';
  COMPARISON_GRAPH_SPAN_OPTIONS.forEach((option) => {
    const optionEl = document.createElement('option');
    optionEl.value = String(option);
    optionEl.textContent = t('{{count}} tiles wide', { count: formatNumber(option) });
    widthSelect.appendChild(optionEl);
  });
  widthSelect.value = String(normalizeComparisonGraphSpan(initial.span));
  widthGroup.appendChild(widthLabel);
  widthGroup.appendChild(widthSelect);
  body.appendChild(widthGroup);

  const rangeGroup = document.createElement('div');
  rangeGroup.className = 'form-group';
  const rangeLabel = document.createElement('label');
  rangeLabel.textContent = t('Time range');
  rangeLabel.htmlFor = `comparison-graph-range-${graphId}`;
  const rangeSelect = document.createElement('select');
  rangeSelect.id = rangeLabel.htmlFor;
  rangeSelect.className = 'form-control';
  COMPARISON_GRAPH_HOURS_OPTIONS.forEach((option) => {
    const optionEl = document.createElement('option');
    optionEl.value = String(option);
    optionEl.textContent = t(
      { 6: '6 hours', 24: '24 hours', 168: '7 days', 720: '30 days' }[option]
    );
    rangeSelect.appendChild(optionEl);
  });
  rangeSelect.value = String(normalizeComparisonGraphHours(initial.hours));
  rangeGroup.appendChild(rangeLabel);
  rangeGroup.appendChild(rangeSelect);
  body.appendChild(rangeGroup);

  const warning = document.createElement('div');
  warning.className = 'comparison-graph-warning';
  warning.hidden = true;
  body.appendChild(warning);

  const hint = document.createElement('div');
  hint.className = 'form-help comparison-graph-hint';
  body.appendChild(hint);

  // The group spaces the field like the others above it.
  const searchGroup = document.createElement('div');
  searchGroup.className = 'form-group';
  const search = document.createElement('input');
  search.type = 'text';
  search.className = 'form-control';
  search.spellcheck = false;
  search.placeholder = t('Search sensors...');
  search.setAttribute('aria-label', t('Search sensors...'));
  searchGroup.appendChild(search);
  body.appendChild(searchGroup);

  const listGroup = document.createElement('div');
  listGroup.className = 'form-group';
  const list = document.createElement('div');
  list.className = 'entity-selector-list';
  listGroup.appendChild(list);
  body.appendChild(listGroup);

  // The footer sits outside the scrolling body so Done and Delete stay in view.
  const footer = document.createElement('div');
  footer.className = 'modal-footer comparison-graph-modal-footer';
  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'btn btn-danger';
  deleteBtn.textContent = t('Delete graph');
  footer.appendChild(deleteBtn);
  // Changes save as they are made; Done just says so and closes.
  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.className = 'btn btn-primary';
  doneBtn.textContent = t('Done');
  footer.appendChild(doneBtn);
  modal.querySelector('.modal-content')?.appendChild(footer);

  const modalCloseBtn = modal.querySelector('.close-btn');
  doneBtn.addEventListener('click', () => modalCloseBtn?.click());
  // Saves run one at a time, and a click on a row while one is running is ignored. Nothing is
  // disabled meanwhile: disabling the focused control drops the keyboard to <body>, and Done and
  // Close would swallow the click that arrives after the field's own change event.
  let graphMutationInFlight = false;
  const setGraphMutationInFlight = (inFlight) => {
    graphMutationInFlight = inFlight;
    list.setAttribute('aria-busy', String(inFlight));
  };

  // The sensors the graph had when the editor opened lead the list, and stay where they are as
  // sensors are added and removed: re-sorting the selection to the top on every change moved the
  // row that was just clicked away and slid its neighbour under the pointer.
  const openedWith = new Set(initial.entityIds);

  const reconcileEditor = () => {
    const current = getComparisonGraphById(graphId);
    if (!current) {
      removeGraphModal();
      return;
    }
    nameInput.value = current.name;
    widthSelect.value = String(normalizeComparisonGraphSpan(current.span));
    rangeSelect.value = String(normalizeComparisonGraphHours(current.hours));
  };

  const persistEditorConfig = async (nextConfig, { reconcileOnFailure = true } = {}) => {
    if (graphMutationInFlight) {
      return { success: false, ignored: true, isCurrent: false };
    }

    setGraphMutationInFlight(true);
    const run = (async () => {
      try {
        const result = await persistComparisonGraphConfig(nextConfig);
        if (!result.success && result.isCurrent !== false && reconcileOnFailure) {
          reconcileEditor();
        }
        return result;
      } finally {
        if (modal.isConnected) {
          setGraphMutationInFlight(false);
          renderList();
        }
      }
    })();
    pendingSave = run.catch(() => {});
    return run;
  };
  const save = (changes) =>
    persistEditorConfig(updateComparisonGraph(state.CONFIG, graphId, changes));

  const renderUnitState = (graph) => {
    const { groups, hasMismatch } = groupSeriesByUnit(
      graph.entityIds.map((entityId) => ({
        entityId,
        unit: getGraphSeriesUnitFor(state.STATES?.[entityId]),
      }))
    );

    warning.hidden = !hasMismatch;
    if (hasMismatch) {
      const units = formatList(groups.map((group) => group.unit || t('no unit')));
      warning.textContent = t(
        'Mixed units ({{units}}). Each unit is scaled separately, so compare curves within a unit only.',
        { units }
      );
    }

    // "3 of 7" read as a total of seven sensors in the home; the limit is on the graph. At the
    // limit every Add is disabled, and the line says why.
    hint.textContent =
      graph.entityIds.length >= MAX_COMPARISON_GRAPH_SERIES
        ? t('Maximum reached. Remove a sensor to add another.')
        : t('Up to {{max}} sensors. Selected: {{count}}.', {
            count: formatNumber(graph.entityIds.length),
            max: formatNumber(MAX_COMPARISON_GRAPH_SERIES),
          });
  };

  const renderList = () => {
    const graph = getComparisonGraphById(graphId);
    if (!graph) {
      removeGraphModal();
      return;
    }

    renderUnitState(graph);

    const filter = search.value.trim().toLowerCase();
    const selected = new Set(graph.entityIds);
    const atCapacity = graph.entityIds.length >= MAX_COMPARISON_GRAPH_SERIES;

    // Numeric sensors plus attribute-backed entities (weather / climate), so the outside
    // temperature from a weather integration can be graphed alongside room sensors.
    const scored = Object.values(state.STATES || {})
      .filter(isGraphableEntity)
      .map((entity) => {
        if (!filter) return { entity, score: 1 };
        const score =
          utils.getSearchScore(utils.getEntityDisplayName(entity), filter) +
          utils.getSearchScore(entity.entity_id, filter, { fuzzy: false }) +
          utils.getSearchScore(getGraphSearchAlias(entity), filter);
        return { entity, score };
      });
    const candidates = utils.filterSearchMatches(scored).sort((a, b) => {
      const aSelected = openedWith.has(a.entity.entity_id);
      const bSelected = openedWith.has(b.entity.entity_id);
      if (aSelected !== bSelected) return aSelected ? -1 : 1;

      // Surface the weather entity near the top: it is the outside temperature, which is the
      // series a comparison graph most often wants, and its name ("Forecast Home") gives no clue.
      if (!filter) {
        const aWeather = a.entity.entity_id.startsWith('weather.');
        const bWeather = b.entity.entity_id.startsWith('weather.');
        if (aWeather !== bWeather) return aWeather ? -1 : 1;
      }

      if (b.score !== a.score) return b.score - a.score;
      return compareNames(
        utils.getEntityDisplayName(a.entity),
        utils.getEntityDisplayName(b.entity)
      );
    });

    // The list is rebuilt after every add and remove, and the sensor just toggled moves. The
    // keyboard follows it, or goes to the search field when that sensor is no longer listed, and
    // the list stays scrolled where it was.
    const scrollTop = list.scrollTop;
    dialogs.renderKeepingFocus(
      list,
      () => {
        list.textContent = '';
        renderCandidates(candidates);
      },
      { fallback: search }
    );
    list.scrollTop = scrollTop;

    function renderCandidates(rows) {
      if (!rows.length) {
        const empty = document.createElement('div');
        empty.className = 'no-entities-message';
        // A search that found nothing is not a home without numeric sensors.
        empty.textContent = filter
          ? t('No sensors match “{{query}}”', { query: search.value.trim() })
          : t('No numeric sensors found');
        list.appendChild(empty);
        return;
      }
      rows.forEach(({ entity }) => appendCandidate(entity));
    }

    function appendCandidate(entity) {
      const entityId = entity.entity_id;
      const isSelected = selected.has(entityId);
      const unit = getGraphSeriesUnitFor(entity);

      const item = document.createElement('div');
      item.className = isSelected ? 'entity-item selected' : 'entity-item';

      const main = document.createElement('div');
      main.className = 'entity-item-main';

      const icon = document.createElement('span');
      icon.className = 'entity-icon';
      renderEntityIcon(icon, entity);

      const info = document.createElement('div');
      info.className = 'entity-item-info';

      const name = document.createElement('span');
      name.className = 'entity-name';
      name.id = `comparison-graph-sensor-${entityId}`;
      name.textContent = utils.getEntityDisplayName(entity);

      // For attribute-backed entities the entity id alone doesn't say what gets plotted, so name
      // the attribute: a weather entity contributes the outside temperature.
      const meta = document.createElement('span');
      meta.className = 'entity-id';
      const attribute = getGraphSeriesAttribute(entityId);
      meta.textContent = attribute ? t('Outside temperature · {{id}}', { id: entityId }) : entityId;
      if (attribute && !entityId.startsWith('weather.')) {
        meta.textContent = t('Current temperature · {{id}}', { id: entityId });
      }

      info.appendChild(name);
      info.appendChild(meta);
      main.appendChild(icon);
      main.appendChild(info);

      // A sensor in the graph carries the colour of its line, as in the legend.
      if (isSelected) {
        const swatch = document.createElement('span');
        swatch.className = 'comparison-graph-swatch';
        swatch.style.background = `var(--chart-series-${getSeriesColorSlot(graph.entityIds.indexOf(entityId))})`;
        main.appendChild(swatch);
      }

      // The unit gets its own element rather than being appended to the entity id — ids are long
      // enough that the ellipsis would swallow it, and the unit is the thing you need to see
      // *before* adding a sensor to a shared scale.
      const unitBadge = document.createElement('span');
      unitBadge.className = 'comparison-graph-unit';
      unitBadge.textContent = unit || t('no unit');

      const button = document.createElement('button');
      button.type = 'button';
      button.className = `entity-selector-btn ${isSelected ? 'remove' : 'add'}`;
      button.textContent = isSelected ? t('Remove') : t('Add');
      // A column of identical Add or Remove buttons says nothing; the sensor's name does.
      button.setAttribute('aria-describedby', name.id);
      button.dataset.focusKey = `graph-sensor:${entityId}`;
      button.disabled = !isSelected && atCapacity;
      button.addEventListener('click', async () => {
        if (graphMutationInFlight) return;
        const current = getComparisonGraphById(graphId);
        if (!current) return;

        if (isSelected) {
          await save({ entityIds: current.entityIds.filter((id) => id !== entityId) });
        } else {
          const units = new Set(
            current.entityIds.map((id) => getGraphSeriesUnitFor(state.STATES?.[id])).filter(Boolean)
          );
          if (unit && units.size && !units.has(unit)) {
            dialogs.showToast(
              t('{{unit}} does not match the other sensors — it will be scaled on its own.', {
                unit,
              }),
              'warning',
              3500
            );
          }
          await save({ entityIds: [...current.entityIds, entityId] });
        }
      });

      item.appendChild(main);
      item.appendChild(unitBadge);
      item.appendChild(button);
      list.appendChild(item);
    }
  };

  nameInput.addEventListener('change', async () => {
    await save({ name: nameInput.value });
    // A blank name keeps the old one, so show it again instead of leaving the field empty.
    if (modal.isConnected) reconcileEditor();
  });
  widthSelect.addEventListener('change', async () => {
    await save({ span: Number(widthSelect.value) });
  });
  rangeSelect.addEventListener('change', async () => {
    await save({ hours: Number(rangeSelect.value) });
  });
  search.addEventListener('input', renderList);

  deleteBtn.addEventListener('click', async () => {
    if (graphMutationInFlight) return;
    const confirmed = await dialogs.showConfirm(
      t('Delete graph'),
      t('This removes the graph and its tile.'),
      { confirmText: t('Delete'), confirmClass: 'btn-danger' }
    );
    if (!confirmed || graphMutationInFlight) return;
    const result = await persistEditorConfig(removeComparisonGraph(state.CONFIG, graphId), {
      reconcileOnFailure: false,
    });
    if (result.success && modal.isConnected) removeGraphModal();
  });

  renderList();
}

function normalizeQuickAccessTileValueSize(value) {
  if (typeof value !== 'string') return 'auto';
  const normalized = value.trim().toLowerCase();
  return QUICK_ACCESS_TILE_VALUE_SIZE_OPTIONS.has(normalized) ? normalized : 'auto';
}

function getQuickAccessTileOptions(entityId) {
  const options = state.CONFIG?.quickAccessTileOptions?.[entityId];
  return options && typeof options === 'object' && !Array.isArray(options) ? options : {};
}

function getQuickAccessTileValueSize(entityId) {
  return normalizeQuickAccessTileValueSize(getQuickAccessTileOptions(entityId).valueSize);
}

// Non-camera pin windows only need the settings vocabulary.
let camera = cameraOptions;
let cameraPinSocket;
export async function loadCameraPlayback(socket) {
  camera = await import('./camera.js');
  cameraPinSocket = socket;
}

// Automatic keeps Quick Access static and desktop pins live. An explicit 'off' stops both.
function getCameraPreviewPreference(entityId) {
  const saved = getQuickAccessTileOptions(entityId).cameraPreviewRefresh;
  return saved === undefined ? undefined : camera.normalizeCameraPreviewRefresh(saved);
}

function getQuickAccessCameraPreviewRefresh(entityId) {
  return getCameraPreviewPreference(entityId) ?? 'off';
}

function ensureQuickAccessTileOptionsConfig(targetConfig = state.CONFIG) {
  if (
    !targetConfig.quickAccessTileOptions ||
    typeof targetConfig.quickAccessTileOptions !== 'object' ||
    Array.isArray(targetConfig.quickAccessTileOptions)
  ) {
    targetConfig.quickAccessTileOptions = {};
  }
  return targetConfig.quickAccessTileOptions;
}

function setQuickAccessTileValueSize(entityId, valueSize, targetConfig = state.CONFIG) {
  const normalized = normalizeQuickAccessTileValueSize(valueSize);
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);

  if (normalized === 'auto') {
    if (tileOptions[entityId]) {
      delete tileOptions[entityId].valueSize;
      if (Object.keys(tileOptions[entityId]).length === 0) {
        delete tileOptions[entityId];
      }
    }
    return normalized;
  }

  tileOptions[entityId] = {
    ...(tileOptions[entityId] || {}),
    valueSize: normalized,
  };
  return normalized;
}

function setQuickAccessCameraPreviewRefresh(entityId, refreshValue, targetConfig = state.CONFIG) {
  const normalized = camera.normalizeCameraPreviewRefresh(refreshValue);
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);

  if (refreshValue === undefined) {
    if (tileOptions[entityId]) {
      delete tileOptions[entityId].cameraPreviewRefresh;
      if (Object.keys(tileOptions[entityId]).length === 0) {
        delete tileOptions[entityId];
      }
    }
    return normalized;
  }

  tileOptions[entityId] = {
    ...(tileOptions[entityId] || {}),
    cameraPreviewRefresh: normalized,
  };
  return normalized;
}

/**
 * A tile's own colour from Tile settings, as an uppercase hex colour, or '' when it follows the
 * window's accent.
 */
function getQuickAccessTileColor(entityId) {
  const color = getQuickAccessTileOptions(entityId).color;
  if (!color) return '';
  return getTileColorStyle(color)?.color || '';
}

function setQuickAccessTileColor(entityId, color, targetConfig = state.CONFIG) {
  const normalized = color ? getTileColorStyle(color)?.color || '' : '';
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);
  if (!normalized) {
    if (tileOptions[entityId]) {
      delete tileOptions[entityId].color;
      pruneQuickAccessTileOptionEntry(tileOptions, entityId);
    }
    return '';
  }
  tileOptions[entityId] = { ...(tileOptions[entityId] || {}), color: normalized };
  return normalized;
}

/**
 * Dresses a Quick Access tile in its own colour, or takes the colour off. The tile carries the
 * colour's accent values as `--tile-*` properties and the stylesheet hands them to the tile's
 * accent, so its lit wash, icon and controls follow the colour; `data-tile-color-tone` marks a grey
 * or a warm colour, which the stylesheet treats as it treats such an accent.
 */
function applyQuickAccessTileColor(div, entityId, enabled = true) {
  const color = enabled ? getQuickAccessTileOptions(entityId).color : '';
  const style = color ? getTileColorStyle(color) : null;
  if (div.dataset.tileColor) {
    const previous = getTileColorStyle(div.dataset.tileColor);
    Object.keys(previous?.properties || {}).forEach((name) => div.style.removeProperty(name));
  }
  if (!style) {
    delete div.dataset.tileColor;
    delete div.dataset.tileColorTone;
    return;
  }
  Object.entries(style.properties).forEach(([name, value]) => div.style.setProperty(name, value));
  div.dataset.tileColor = style.color;
  div.dataset.tileColorTone = style.tone;
}

// A desktop pin's text size, name size and icon (#264). Settings > Readability sets them for every
// pin (ui.desktopPinTextSize, ui.desktopPinNameSize, ui.desktopPinIcons) and a tile's own settings
// can override them for its pin (pinTextSize, pinNameSize, pinShowIcon in its tile options; left
// out, the pin follows Settings). The text size scales the pin's reading, and its name and the line
// under it unless the name has a size of its own; buttons keep their size so they still fit.
const DESKTOP_PIN_TEXT_SIZES = ['normal', 'large', 'extra-large'];
const DESKTOP_PIN_TEXT_SIZE_LABELS = [
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
  { value: 'extra-large', label: 'Extra large' },
];

// The text size a tile chose for its pin, or '' when the pin follows Settings.
function getDesktopPinTextSizeOverride(entityId) {
  const value = getQuickAccessTileOptions(entityId).pinTextSize;
  return DESKTOP_PIN_TEXT_SIZES.includes(value) ? value : '';
}

function getDesktopPinDefaultTextSize() {
  const value = state.CONFIG?.ui?.desktopPinTextSize;
  return DESKTOP_PIN_TEXT_SIZES.includes(value) ? value : 'normal';
}

function getDesktopPinTextSize(entityId) {
  return getDesktopPinTextSizeOverride(entityId) || getDesktopPinDefaultTextSize();
}

// The name size a tile chose for its pin, or '' when the pin follows Settings.
function getDesktopPinNameSizeOverride(entityId) {
  const value = getQuickAccessTileOptions(entityId).pinNameSize;
  return DESKTOP_PIN_TEXT_SIZES.includes(value) ? value : '';
}

// The name size Settings gives every pin, or '' when names follow each pin's text size ('auto').
function getDesktopPinDefaultNameSize() {
  const value = state.CONFIG?.ui?.desktopPinNameSize;
  return DESKTOP_PIN_TEXT_SIZES.includes(value) ? value : '';
}

// The pin's own name size wins, then the one Settings gives every pin; without either, the name
// grows with the pin's text size, as it did before names had a size of their own.
function getDesktopPinNameSize(entityId) {
  return (
    getDesktopPinNameSizeOverride(entityId) ||
    getDesktopPinDefaultNameSize() ||
    getDesktopPinTextSize(entityId)
  );
}

// 'shown' or 'hidden' when a tile chose for its pin, '' when the pin follows Settings.
function getDesktopPinIconOverride(entityId) {
  const value = getQuickAccessTileOptions(entityId).pinShowIcon;
  if (value === true) return 'shown';
  if (value === false) return 'hidden';
  return '';
}

function areDesktopPinIconsShownByDefault() {
  return state.CONFIG?.ui?.desktopPinIcons !== false;
}

function isDesktopPinIconShown(entityId) {
  const override = getDesktopPinIconOverride(entityId);
  return override ? override === 'shown' : areDesktopPinIconsShownByDefault();
}

function setDesktopPinTextSizeOverride(entityId, textSize, targetConfig = state.CONFIG) {
  const normalized = DESKTOP_PIN_TEXT_SIZES.includes(textSize) ? textSize : '';
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);
  if (!normalized) {
    if (tileOptions[entityId]) {
      delete tileOptions[entityId].pinTextSize;
      pruneQuickAccessTileOptionEntry(tileOptions, entityId);
    }
    return normalized;
  }
  tileOptions[entityId] = { ...(tileOptions[entityId] || {}), pinTextSize: normalized };
  return normalized;
}

function setDesktopPinNameSizeOverride(entityId, nameSize, targetConfig = state.CONFIG) {
  const normalized = DESKTOP_PIN_TEXT_SIZES.includes(nameSize) ? nameSize : '';
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);
  if (!normalized) {
    if (tileOptions[entityId]) {
      delete tileOptions[entityId].pinNameSize;
      pruneQuickAccessTileOptionEntry(tileOptions, entityId);
    }
    return normalized;
  }
  tileOptions[entityId] = { ...(tileOptions[entityId] || {}), pinNameSize: normalized };
  return normalized;
}

function setDesktopPinIconOverride(entityId, override, targetConfig = state.CONFIG) {
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);
  if (override !== 'shown' && override !== 'hidden') {
    if (tileOptions[entityId]) {
      delete tileOptions[entityId].pinShowIcon;
      pruneQuickAccessTileOptionEntry(tileOptions, entityId);
    }
    return '';
  }
  tileOptions[entityId] = {
    ...(tileOptions[entityId] || {}),
    pinShowIcon: override === 'shown',
  };
  return override;
}

// Marks the pin window's shell with its text size, name size and icon choice; the stylesheet does
// the rest.
function applyDesktopPinAppearanceOptions(entityId) {
  const shell = document.getElementById('desktop-pin-app');
  if (!shell) return;
  const textSize = getDesktopPinTextSize(entityId);
  if (textSize === 'normal') delete shell.dataset.pinTextSize;
  else shell.dataset.pinTextSize = textSize;
  const nameSize = getDesktopPinNameSize(entityId);
  if (nameSize === 'normal') delete shell.dataset.pinNameSize;
  else shell.dataset.pinNameSize = nameSize;
  if (isDesktopPinIconShown(entityId)) delete shell.dataset.pinIcon;
  else shell.dataset.pinIcon = 'hidden';
}

function pruneQuickAccessTileOptionEntry(tileOptions, entityId) {
  if (tileOptions[entityId] && Object.keys(tileOptions[entityId]).length === 0) {
    delete tileOptions[entityId];
  }
}

function getQuickAccessTileChartType(entityId) {
  return normalizeSensorTileChartType(getQuickAccessTileOptions(entityId).chartType);
}

function getQuickAccessTileGaugeRange(entityId) {
  const options = getQuickAccessTileOptions(entityId);
  return {
    min: normalizeGaugeBound(options.gaugeMin),
    max: normalizeGaugeBound(options.gaugeMax),
  };
}

function setQuickAccessTileChartType(entityId, chartType, targetConfig = state.CONFIG) {
  const normalized = normalizeSensorTileChartType(chartType);
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);

  if (normalized === 'line') {
    if (tileOptions[entityId]) {
      delete tileOptions[entityId].chartType;
      pruneQuickAccessTileOptionEntry(tileOptions, entityId);
    }
    return normalized;
  }

  tileOptions[entityId] = {
    ...(tileOptions[entityId] || {}),
    chartType: normalized,
  };
  return normalized;
}

function setQuickAccessTileGaugeRange(
  entityId,
  { min = null, max = null } = {},
  targetConfig = state.CONFIG
) {
  const normalizedMin = normalizeGaugeBound(min);
  const normalizedMax = normalizeGaugeBound(max);
  const tileOptions = ensureQuickAccessTileOptionsConfig(targetConfig);
  const next = { ...(tileOptions[entityId] || {}) };

  if (normalizedMin === null) delete next.gaugeMin;
  else next.gaugeMin = normalizedMin;
  if (normalizedMax === null) delete next.gaugeMax;
  else next.gaugeMax = normalizedMax;

  if (Object.keys(next).length) {
    tileOptions[entityId] = next;
  } else {
    delete tileOptions[entityId];
  }
  return { min: normalizedMin, max: normalizedMax };
}

function isEntityInTray(entityId) {
  return trayEntitySupport.isTrayEntity(state.CONFIG, entityId);
}

function setTrayEntityEnabled(entityId, enabled, targetConfig = state.CONFIG) {
  const next = trayEntitySupport.normalizeTrayEntitiesConfig(targetConfig.trayEntities);
  if (enabled) {
    next[entityId] = next[entityId] || {};
  } else {
    delete next[entityId];
  }
  targetConfig.trayEntities = next;
  return !!enabled;
}

function isEntityDesktopPinned(entityId) {
  return !!state.CONFIG?.desktopPins?.[entityId];
}

function getDesktopPinSupportProfile(entityOrEntityId = null) {
  return resolveDesktopPinProfile(entityOrEntityId);
}

function getDesktopPinCapabilitySignature(entity) {
  return JSON.stringify(getEntityCapabilities(entity));
}

function getDesktopPinSupportInfo(entityOrEntityId = null) {
  const profile = getDesktopPinSupportProfile(entityOrEntityId);
  return {
    entityId:
      profile.entityId ||
      (typeof entityOrEntityId === 'string' ? entityOrEntityId : entityOrEntityId?.entity_id || ''),
    supported: !!profile.supported,
    interactive: !!profile.interactive,
    family: profile.family || 'unsupported',
    label: profile.label || '',
    reason: profile.reason || '',
    primaryAction: profile.primaryAction || '',
    secondaryAction: profile.secondaryAction || '',
  };
}

function requestDesktopPinFocusMain(entityId) {
  if (!entityId || !window?.electronAPI?.requestDesktopPinAction) return;
  window.electronAPI.requestDesktopPinAction(entityId, 'focus-main').catch((error) => {
    console.error('Error focusing main widget from desktop pin:', error);
  });
}

// The viewer is a dialog far larger than a pin window, so the main window opens it.
function requestDesktopPinOpenDetails(entityId) {
  if (!entityId || !window?.electronAPI?.requestDesktopPinAction) return;
  window.electronAPI.requestDesktopPinAction(entityId, 'open-details').catch((error) => {
    console.error('Error opening details from desktop pin:', error);
  });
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

// A pin applies the value it is about to send straight to the DOM. The interaction that holds it
// only expires, without re-rendering, so after a rejected command the pin would keep showing the
// value that never took effect until some unrelated update arrived. Drop the optimistic state and
// draw what Home Assistant last reported. Without a pin on the page this does nothing.
// If a second command on the same pin is still in flight, this also drops its optimistic value; the
// state update that command causes, or its own failure, draws the right value a moment later.
function resyncDesktopPinFromState(entityId) {
  if (!entityId) return;
  clearDesktopPinControlInteraction(entityId);
  clearDesktopPinLightInteraction(entityId);
  const entity = state.STATES?.[entityId];
  if (!entity) return;
  try {
    document.querySelectorAll('.desktop-pin-control').forEach((root) => {
      if (root.dataset.entityId === entityId) updateExistingDesktopPinPanelControl(root, entity);
    });
  } catch (error) {
    console.error('Failed to restore desktop pin state after a failed command:', error);
  }
}

function callServiceWithResponse(domain, service, serviceData = {}) {
  if (typeof websocket.callServiceWithResponse === 'function') {
    return websocket.callServiceWithResponse(domain, service, serviceData);
  }
  return websocket.callService(domain, service, serviceData, { returnResponse: true });
}

function clampDesktopPinMetric(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getDesktopPinLayoutProfile(domain = '', size = {}) {
  const width = Number.isFinite(Number(size?.width))
    ? Math.round(Number(size.width))
    : typeof window !== 'undefined'
      ? window.innerWidth || 168
      : 168;
  const height = Number.isFinite(Number(size?.height))
    ? Math.round(Number(size.height))
    : typeof window !== 'undefined'
      ? window.innerHeight || 148
      : 148;
  const normalizedDomain = typeof domain === 'string' ? domain.trim() : '';
  const area = width * height;
  const isMedia = normalizedDomain === 'media_player';

  let layout = 'compact';
  if (width <= 155 || height <= 122) {
    layout = 'micro';
  } else if (
    (width >= 260 && height >= 190 && area >= 260 * 190) ||
    (isMedia && width >= 320 && height >= 156 && area >= 320 * 156)
  ) {
    layout = 'roomy';
  } else if (
    (width >= 195 && height >= 160 && area >= 195 * 160) ||
    (isMedia && width >= 260 && height >= 148 && area >= 260 * 148)
  ) {
    layout = 'balanced';
  }

  return {
    width,
    height,
    area,
    domain: normalizedDomain,
    layout,
    isMicro: layout === 'micro',
    isCompact: layout === 'compact' || layout === 'micro',
    isBalanced: layout === 'balanced',
    isRoomy: layout === 'roomy',
  };
}

function getDesktopPinSceneLayoutProfile(domain = 'scene', size = {}) {
  const layoutProfile = getDesktopPinLayoutProfile(domain, size);
  return {
    ...layoutProfile,
    isNano: false,
  };
}

// Arabic, Indic, Thai and CJK scripts stack marks above and below the line and wrap per character,
// so a name in one needs more line height than the 1.1 that suits Latin letters.
const DESKTOP_PIN_TALL_SCRIPT_PATTERN =
  /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u3000-\u9fff\uac00-\ud7af]/;

function getDesktopPinSceneSizingMetrics(width, height, domain = 'scene', nameText = '') {
  const layoutProfile =
    domain === 'scene'
      ? getDesktopPinSceneLayoutProfile(domain, { width, height })
      : getDesktopPinLayoutProfile(domain, { width, height });
  const safeWidth = Math.max(1, Number(width) || DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.width);
  const safeHeight = Math.max(1, Number(height) || DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.height);
  const vmin = Math.min(safeWidth, safeHeight);
  const metrics = {
    ...layoutProfile,
    bodyGap: clampDesktopPinMetric(safeHeight * 0.014, 2, 6),
    bodyPad: clampDesktopPinMetric(safeWidth * 0.014, 2, 6),
    heroPad: clampDesktopPinMetric(safeWidth * 0.02, 4, 10),
    heroRadius: clampDesktopPinMetric(safeWidth * 0.09, 18, 28),
    emojiSize: clampDesktopPinMetric(vmin * 0.28, 16, 72),
    nameFontSize: clampDesktopPinMetric(Math.min(vmin * 0.075, 14), 10, 24),
    nameLineHeight: 1.15,
    namePadY: clampDesktopPinMetric(safeWidth * 0.01, 1, 4),
    namePadX: clampDesktopPinMetric(safeWidth * 0.04, 2, 14),
  };

  if (layoutProfile.layout === 'micro') {
    metrics.bodyPad = 2;
    metrics.heroPad = 2;
    metrics.emojiSize = clampDesktopPinMetric(vmin * 0.22, 14, 42);
    metrics.nameFontSize = clampDesktopPinMetric(Math.min(vmin * 0.044, 12), 8, 13);
    metrics.nameLineHeight = 1.1;
  } else if (layoutProfile.layout === 'roomy') {
    metrics.nameFontSize = clampDesktopPinMetric(safeWidth * 0.032, 18, 30);
  }
  if (DESKTOP_PIN_TALL_SCRIPT_PATTERN.test(nameText)) {
    metrics.nameLineHeight = 1.35;
  }

  return metrics;
}

function applyDesktopPinSceneSizing(root, width, height, domain = 'scene') {
  if (!root) return null;
  const nameText = root.querySelector('.desktop-pin-scene-name')?.textContent || '';
  const metrics = getDesktopPinSceneSizingMetrics(width, height, domain, nameText);
  root.style.setProperty('--desktop-pin-scene-body-gap', `${metrics.bodyGap}px`);
  root.style.setProperty('--desktop-pin-scene-body-pad', `${metrics.bodyPad}px`);
  root.style.setProperty('--desktop-pin-scene-hero-pad', `${metrics.heroPad}px`);
  root.style.setProperty('--desktop-pin-scene-hero-radius', `${metrics.heroRadius}px`);
  root.style.setProperty('--desktop-pin-scene-emoji-size', `${metrics.emojiSize}px`);
  root.style.setProperty('--desktop-pin-scene-name-font-size', `${metrics.nameFontSize}px`);
  root.style.setProperty('--desktop-pin-scene-name-line-height', String(metrics.nameLineHeight));
  root.style.setProperty('--desktop-pin-scene-name-pad-y', `${metrics.namePadY}px`);
  root.style.setProperty('--desktop-pin-scene-name-pad-x', `${metrics.namePadX}px`);
  return metrics;
}

function getDesktopPinDenseRenderProfile(domain = '') {
  const layoutProfile = getDesktopPinLayoutProfile(domain);
  let denseVariant = 'standard';

  if (layoutProfile.isMicro) {
    denseVariant = 'micro';
  } else if (domain === 'climate' || domain === 'fan' || domain === 'cover') {
    // A fourth mode, speed or verb only fits its row from the balanced layout's 195x160 up. A
    // compact pin a little past the default (180x156, 190x160) brought it back and cut German and
    // French labels to "Kü...", so every compact pin keeps the default pin's three.
    if (layoutProfile.isCompact) {
      denseVariant = 'tight';
    }
  } else if (domain === 'media_player') {
    if (layoutProfile.height <= 152 || layoutProfile.width <= 284) {
      denseVariant = 'tight';
    }
  }

  return {
    ...layoutProfile,
    denseVariant,
    isDenseTight: denseVariant === 'tight',
    isDenseMicro: denseVariant === 'micro',
  };
}

function formatDesktopPinClimateModeLabel(mode) {
  const normalizedMode = typeof mode === 'string' ? mode.trim() : '';
  if (!normalizedMode) return t('Mode');
  const label = DESKTOP_PIN_CLIMATE_MODE_LABELS[normalizedMode];
  return label ? t(label) : normalizedMode.replace(/_/g, ' ');
}

// The climate pin's line under its name: "Heat mode", or the mode alone where room is short.
function formatDesktopPinClimateStatus(mode, compact) {
  const modeLabel = formatDesktopPinClimateModeLabel(mode || 'off');
  return compact ? modeLabel : t('{{mode}} mode', { mode: modeLabel });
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

function getDesktopPinClimateModesToShow(modes, activeMode, maxCount) {
  const availableModes = Array.isArray(modes) ? modes.filter(Boolean) : [];
  if (!availableModes.length) {
    return [];
  }

  const orderedModes = [];
  const seenModes = new Set();
  const pushMode = (mode) => {
    if (!mode || seenModes.has(mode) || !availableModes.includes(mode)) return;
    seenModes.add(mode);
    orderedModes.push(mode);
  };

  pushMode(activeMode);
  DESKTOP_PIN_CLIMATE_MODE_PRIORITY.forEach(pushMode);
  availableModes.forEach(pushMode);

  return orderedModes.slice(0, Math.max(1, maxCount));
}

function getDesktopPinClimateRenderProfile(entity) {
  const layoutProfile = getDesktopPinDenseRenderProfile('climate');
  const climateValue = getDesktopPinClimateValue(entity);
  const maxModes = layoutProfile.isDenseMicro ? 2 : layoutProfile.isDenseTight ? 3 : 4;
  const isSmall = layoutProfile.isDenseTight || layoutProfile.isDenseMicro;
  // A heat/cool range has two sliders where a single target has one, and beside them the body has
  // no room for a Target box: at 200x170 and 280x200 the Current and Target boxes pushed the mode
  // row off the tile. So a range pin shows the room temperature as a line of its own and prints the
  // range in the header beside the name. A pin at the default size or smaller leaves the range to
  // its sliders: printed beside the name there, it cut most names to a few letters.
  const isRange = climateValue.canSetRange;
  const showHeaderKpi = isRange && !isSmall;
  return {
    ...layoutProfile,
    climateValue,
    maxModes,
    showTargetBox: !isRange,
    showHeaderKpi,
    // The line under the name says the mode alone ("Heat/Cool", not "Heat/Cool mode") where it is
    // short of room: in a small pin, and beside a range in the header, where "Modus: Heizen/Kühlen"
    // and "Mode Chaud/Froid" were cut at 200x170.
    compactStatus: isSmall || showHeaderKpi,
    showCurrentStat: !isSmall && !isRange,
    showCompactCurrent: isSmall || isRange,
    showSliderLabels: !isSmall,
    modesToShow: getDesktopPinClimateModesToShow(climateValue.modes, climateValue.mode, maxModes),
  };
}

function getDesktopPinFanRenderProfile() {
  const layoutProfile = getDesktopPinDenseRenderProfile('fan');
  return {
    ...layoutProfile,
    showSliderLabels: !layoutProfile.isDenseTight && !layoutProfile.isDenseMicro,
    presets:
      layoutProfile.isDenseTight || layoutProfile.isDenseMicro
        ? DESKTOP_PIN_FAN_PRESETS_TIGHT
        : DESKTOP_PIN_FAN_PRESETS_FULL,
  };
}

function getDesktopPinCoverRenderProfile() {
  const layoutProfile = getDesktopPinDenseRenderProfile('cover');
  return {
    ...layoutProfile,
    showVisual: !layoutProfile.isDenseTight && !layoutProfile.isDenseMicro,
    // The tight variant has no room for the blind, so a meter with the position takes the spare
    // height, as the fan's does, and the header does not repeat the number.
    showMeter: layoutProfile.isDenseTight,
    showSliderLabels: !layoutProfile.isDenseTight && !layoutProfile.isDenseMicro,
  };
}

function getDesktopPinMediaRenderProfile() {
  const layoutProfile = getDesktopPinDenseRenderProfile('media_player');
  return {
    ...layoutProfile,
    showArtist: !layoutProfile.isDenseTight && !layoutProfile.isDenseMicro,
    statusText: layoutProfile.isDenseTight
      ? { playing: t('Playing'), paused: t('Paused') }
      : { playing: t('Playing now'), paused: t('Paused') },
  };
}

function getDesktopPinControlInteraction(entityId) {
  if (!entityId) return null;
  return desktopPinControlInteractionState.get(entityId) || null;
}

function setDesktopPinControlInteraction(entityId, nextState = {}) {
  if (!entityId) return null;
  const current = desktopPinControlInteractionState.get(entityId) || {};
  const merged = { ...current, ...nextState };
  if (nextState.active && current.releaseTimer) {
    clearTimeout(current.releaseTimer);
    merged.releaseTimer = null;
  }
  desktopPinControlInteractionState.set(entityId, merged);
  return merged;
}

function clearDesktopPinControlInteraction(entityId) {
  const interaction = desktopPinControlInteractionState.get(entityId);
  if (!interaction) return;
  if (interaction.releaseTimer) {
    clearTimeout(interaction.releaseTimer);
  }
  desktopPinControlInteractionState.delete(entityId);
}

function scheduleDesktopPinControlInteractionRelease(entityId, delayMs = 300) {
  if (!entityId) return;
  const current = desktopPinControlInteractionState.get(entityId);
  if (!current) return;
  if (current.releaseTimer) {
    clearTimeout(current.releaseTimer);
  }
  const releaseTimer = setTimeout(() => {
    clearDesktopPinControlInteraction(entityId);
    // The last position report may have arrived under the preview. A stopped
    // cover need not send another event after this timer expires.
    if (getEntityDomain(entityId) === 'cover') {
      const live = state.STATES?.[entityId];
      if (!live || live.state === 'unavailable') return;
      document.querySelectorAll('.desktop-pin-cover-control').forEach((root) => {
        if (root.dataset.entityId === entityId)
          applyDesktopPinCoverVisualState(root, getDesktopPinCoverValue(live));
      });
    }
  }, delayMs);
  desktopPinControlInteractionState.set(entityId, {
    ...current,
    active: false,
    releaseTimer,
  });
}

function stopDesktopPinEvent(event, preventDefault = true) {
  if (!event) return;
  if (preventDefault && typeof event.preventDefault === 'function') {
    event.preventDefault();
  }
  if (typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
}

function bindDesktopPinButton(button, handler, options = {}) {
  if (!button || typeof handler !== 'function') return;
  const pointerEvents = options.pointerEvents || ['pointerdown', 'mousedown'];

  pointerEvents.forEach((eventName) => {
    button.addEventListener(
      eventName,
      (event) => {
        stopDesktopPinEvent(event, true);
      },
      true
    );
  });

  button.addEventListener(
    'click',
    (event) => {
      stopDesktopPinEvent(event, true);
      handler(event);
    },
    true
  );
}

function bindDesktopPinSlider(
  slider,
  { entityId, getImmediateValue, applyVisualValue, queueValue, releaseDelayMs = 320 }
) {
  if (
    !slider ||
    !entityId ||
    typeof getImmediateValue !== 'function' ||
    typeof queueValue !== 'function'
  ) {
    return;
  }

  slider.addEventListener(
    'pointerdown',
    (event) => {
      stopDesktopPinEvent(event, false);
      setDesktopPinControlInteraction(entityId, {
        active: true,
        value: getImmediateValue(slider),
      });
    },
    true
  );

  ['pointerdown', 'mousedown', 'click'].forEach((eventName) => {
    slider.addEventListener(
      eventName,
      (event) => {
        stopDesktopPinEvent(event, false);
      },
      true
    );
  });

  slider.addEventListener('input', (event) => {
    stopDesktopPinEvent(event, false);
    const nextValue = getImmediateValue(event.target);
    setDesktopPinControlInteraction(entityId, {
      active: true,
      value: nextValue,
    });
    if (typeof applyVisualValue === 'function') {
      applyVisualValue(nextValue);
    }
    queueValue(nextValue);
  });

  ['change', 'pointerup', 'pointercancel'].forEach((eventName) => {
    slider.addEventListener(
      eventName,
      () => {
        scheduleDesktopPinControlInteractionRelease(entityId, releaseDelayMs);
      },
      true
    );
  });
}

function getLightBrightnessPercent(entity) {
  if (entity?.state !== 'on') {
    return 0;
  }
  const rawBrightness = Number(entity?.attributes?.brightness);
  if (!Number.isFinite(rawBrightness) || rawBrightness <= 0) {
    return 100;
  }
  return utils.brightnessToPercent(rawBrightness);
}

function getDesktopPinLightLayout() {
  return getDesktopPinLayoutProfile('light').layout;
}

function clearDesktopPinLightInteraction(entityId) {
  const interaction = desktopPinLightInteractionState.get(entityId);
  if (!interaction) return;
  if (interaction.releaseTimer) {
    clearTimeout(interaction.releaseTimer);
  }
  desktopPinLightInteractionState.delete(entityId);
}

function getDesktopPinLightInteraction(entityId) {
  if (!entityId) return null;
  return desktopPinLightInteractionState.get(entityId) || null;
}

function setDesktopPinLightInteraction(entityId, nextState = {}) {
  if (!entityId) return null;
  const current = desktopPinLightInteractionState.get(entityId) || {};
  const merged = { ...current, ...nextState };
  desktopPinLightInteractionState.set(entityId, merged);
  return merged;
}

function scheduleDesktopPinLightInteractionRelease(entityId, delayMs = 260) {
  if (!entityId) return;
  const current = desktopPinLightInteractionState.get(entityId);
  if (!current) return;
  if (current.releaseTimer) {
    clearTimeout(current.releaseTimer);
  }
  const releaseTimer = setTimeout(() => {
    clearDesktopPinLightInteraction(entityId);
  }, delayMs);
  desktopPinLightInteractionState.set(entityId, {
    ...current,
    active: false,
    releaseTimer,
  });
}

// The power button is an icon, so the state it shows is its label and tooltip. It names the state
// rather than the action, which keeps it out of aria-pressed (an "On" button that is pressed would
// be read twice).
function setDesktopPinPowerButtonState(button, isOn) {
  const label = isOn ? t('On') : t('Off');
  button.dataset.active = isOn ? 'true' : 'false';
  button.setAttribute('aria-label', label);
  button.title = label;
}

function applyDesktopPinLightVisualState(root, { isOn, brightnessPct }) {
  if (!root) return;

  const safePct = Math.max(0, Math.min(100, Math.round(Number(brightnessPct) || 0)));
  root.dataset.state = isOn ? 'on' : 'off';
  root.style.setProperty('--desktop-pin-light-level', String(safePct / 100));
  root.style.setProperty(
    '--desktop-pin-light-glow-opacity',
    isOn ? String((0.14 + (safePct / 100) * 0.28).toFixed(3)) : '0.06'
  );

  const meterValue = root.querySelector('.desktop-pin-light-meter-value');
  if (meterValue) {
    meterValue.textContent = formatPercent(safePct);
  }

  const brightnessFill = root.querySelector('.desktop-pin-light-brightness-fill');
  if (brightnessFill) {
    brightnessFill.style.width = `${safePct}%`;
  }

  // The brightness block prints the level, so the line under the name says only whether the lamp
  // is on. A lamp without brightness has no such line: its state fills the body instead.
  root
    .querySelectorAll('.desktop-pin-light-status, .desktop-pin-light-state-value')
    .forEach((element) => {
      element.textContent = isOn ? t('On') : t('Off');
    });

  const powerButton = root.querySelector('.desktop-pin-light-power');
  if (powerButton) setDesktopPinPowerButtonState(powerButton, isOn);

  const presets = root.querySelectorAll('.desktop-pin-light-preset');
  markPresetButtons(presets, safePct, 'brightness', { pin: true });

  const slider = root.querySelector('.desktop-pin-light-slider');
  if (slider && slider.value !== String(safePct)) {
    slider.value = String(safePct);
  }
  // A screen reader says what the slider reads, with its unit, not the bare number.
  slider?.setAttribute('aria-valuetext', formatPercent(safePct));
}

function updateExistingDesktopPinLightControl(root, entity) {
  if (!root || !entity?.entity_id || !root.classList.contains('desktop-pin-light-control')) {
    return false;
  }

  const interaction = getDesktopPinLightInteraction(entity.entity_id);
  const capabilitySignature = getDesktopPinCapabilitySignature(entity);
  if (root.dataset.capabilitySignature !== capabilitySignature) {
    root.replaceWith(createDesktopPinLightControlElement(entity));
    return true;
  }
  const layout = getDesktopPinLightLayout();
  const interactionBrightness = Number(interaction?.brightnessPct);
  const brightnessPct = Number.isFinite(interactionBrightness)
    ? Math.max(0, Math.min(100, Math.round(interactionBrightness)))
    : getLightBrightnessPercent(entity);
  const isOn = interaction?.active ? brightnessPct > 0 : entity.state === 'on' || brightnessPct > 0;

  root.dataset.layout = layout;
  root.dataset.entityId = entity.entity_id;

  const displayName = utils.getEntityDisplayName(entity);
  const name = root.querySelector('.desktop-pin-light-name');
  if (name) {
    name.textContent = displayName;
  }
  root.title = displayName;

  applyDesktopPinLightVisualState(root, { isOn, brightnessPct });
  return true;
}

function createDesktopPinLightControlElement(entity) {
  const div = document.createElement('div');
  const capabilities = getEntityCapabilities(entity);
  const layout = getDesktopPinLightLayout();
  const interaction = getDesktopPinLightInteraction(entity?.entity_id);
  const interactionBrightness = Number(interaction?.brightnessPct);
  const brightnessPct = Number.isFinite(interactionBrightness)
    ? Math.max(0, Math.min(100, Math.round(interactionBrightness)))
    : getLightBrightnessPercent(entity);
  const isOn = interaction?.active
    ? brightnessPct > 0
    : entity?.state === 'on' || brightnessPct > 0;
  const entityName = utils.getEntityDisplayName(entity);
  const displayName = utils.escapeHtml(entityName);

  div.className = 'control-item desktop-pin-control desktop-pin-light-control';
  div.dataset.desktopPin = 'true';
  div.dataset.entityId = entity.entity_id;
  div.dataset.layout = layout;
  div.dataset.canSetBrightness = capabilities.canSetBrightness ? 'true' : 'false';
  div.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);
  // The name wraps to two lines and is then cut, so the tooltip carries the whole of it.
  div.title = entityName;
  div.innerHTML = `
    <div class="desktop-pin-light-shell">
      <div class="desktop-pin-light-topline">
        <div class="desktop-pin-light-glyph">${entityIconMarkup(entity)}</div>
        <div class="desktop-pin-light-meta">
          <div class="desktop-pin-light-name">${displayName}</div>
          ${capabilities.canSetBrightness ? '<div class="desktop-pin-light-status"></div>' : ''}
        </div>
        <button class="desktop-pin-power desktop-pin-light-power" type="button">${lineIconMarkup('power')}</button>
      </div>
      ${
        capabilities.canSetBrightness
          ? `<div class="desktop-pin-light-brightness">
        <div class="desktop-pin-light-brightness-head">
          <div class="desktop-pin-light-brightness-copy">
            <div class="desktop-pin-light-brightness-label">${utils.escapeHtml(t('Brightness'))}</div>
            <div class="desktop-pin-light-meter-value">${formatPercent(brightnessPct)}</div>
          </div>
        </div>
        <div class="desktop-pin-panel-progress desktop-pin-light-brightness-track">
          <div class="desktop-pin-panel-progress-fill desktop-pin-light-brightness-fill"></div>
          <input class="desktop-pin-light-slider" type="range" min="0" max="100" step="1" value="${brightnessPct}" aria-label="${escapeHtmlAttribute(t('Light brightness'))}" />
        </div>
      </div>
      <div class="desktop-pin-light-presets">
        ${DESKTOP_PIN_LIGHT_PRESETS.map(
          (percent) =>
            `<button class="desktop-pin-light-preset" type="button" data-brightness="${percent}" aria-label="${escapeHtmlAttribute(t('{{percent}}% brightness', { percent }))}">${formatPercent(percent)}</button>`
        ).join('')}
      </div>`
          : `<div class="desktop-pin-panel-meter desktop-pin-light-state">
        <div class="desktop-pin-light-state-value"></div>
      </div>`
      }
    </div>
  `;

  applyDesktopPinLightVisualState(div, { isOn, brightnessPct });

  const stopEvent = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const slider = div.querySelector('.desktop-pin-light-slider');
  if (slider) {
    slider.addEventListener(
      'pointerdown',
      (event) => {
        event.stopPropagation();
        setDesktopPinLightInteraction(entity.entity_id, {
          active: true,
          brightnessPct: Number(slider.value),
        });
      },
      true
    );

    ['pointerdown', 'mousedown', 'click'].forEach((eventName) => {
      slider.addEventListener(
        eventName,
        (event) => {
          event.stopPropagation();
        },
        true
      );
    });

    slider.addEventListener('input', (event) => {
      event.stopPropagation();
      const nextPct = Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0)));
      setDesktopPinLightInteraction(entity.entity_id, {
        active: true,
        brightnessPct: nextPct,
      });
      applyDesktopPinLightVisualState(div, { isOn: nextPct > 0, brightnessPct: nextPct });
      runEntityAction(entity, 'brightness', nextPct);
    });

    ['change', 'pointerup', 'pointercancel'].forEach((eventName) => {
      slider.addEventListener(
        eventName,
        () => {
          scheduleDesktopPinLightInteractionRelease(entity.entity_id);
        },
        true
      );
    });
  }

  div.querySelectorAll('.desktop-pin-light-preset').forEach((button) => {
    ['pointerdown', 'mousedown'].forEach((eventName) => {
      button.addEventListener(eventName, stopEvent, true);
    });
    button.addEventListener(
      'click',
      (event) => {
        stopEvent(event);
        const nextPct = Number(button.dataset.brightness || 0);
        setDesktopPinLightInteraction(entity.entity_id, {
          active: false,
          brightnessPct: nextPct,
        });
        scheduleDesktopPinLightInteractionRelease(entity.entity_id);
        applyDesktopPinLightVisualState(div, { isOn: nextPct > 0, brightnessPct: nextPct });
        runEntityAction(entity, 'brightness', nextPct);
      },
      true
    );
  });

  bindDesktopPinButton(div.querySelector('.desktop-pin-light-power'), () => {
    toggleEntity(state.STATES?.[entity.entity_id] || entity);
  });

  div.addEventListener(
    'click',
    (event) => {
      if (typeof event.button === 'number' && event.button !== 0) return;
      if (shouldBlockInteraction(div)) {
        stopDesktopPinEvent(event, true);
        return;
      }

      const target = event.target;
      // A dimming click that lands a few pixels off the track must not switch the light off.
      if (
        target instanceof Element &&
        target.closest('.desktop-pin-light-brightness, .desktop-pin-light-presets')
      ) {
        return;
      }

      stopDesktopPinEvent(event, true);
      toggleEntity(state.STATES?.[entity.entity_id] || entity);
    },
    true
  );

  return div;
}

function createDesktopPinPanelRoot(entity, extraClassNames = [], options = {}) {
  const resolvedEntity = getEntityForDisplay(entity);
  const domain = options.domain || getEntityDomain(resolvedEntity.entity_id);
  const layout = getDesktopPinLayoutProfile(domain).layout;
  const classNames = [
    'control-item',
    'desktop-pin-control',
    'desktop-pin-panel-control',
    ...extraClassNames,
  ]
    .filter(Boolean)
    .join(' ');
  const div = document.createElement('div');
  div.className = classNames;
  div.dataset.desktopPin = 'true';
  div.dataset.entityId = resolvedEntity.entity_id;
  div.dataset.layout = layout;
  div.dataset.domain = domain;
  if (options.state) {
    div.dataset.state = options.state;
  }
  // A small pin cuts a long name with an ellipsis, so the tile's tooltip carries the whole name.
  div.title = options.title || utils.getEntityDisplayName(resolvedEntity);
  return div;
}

// Draws the name in a pin's header and refreshes the tooltip, so a renamed entity is not stale.
function syncDesktopPinPanelName(root, entity) {
  const displayName = utils.getEntityDisplayName(entity);
  const name = root.querySelector('.desktop-pin-panel-name');
  if (name) name.textContent = displayName;
  root.title = displayName;
}

// `keepStatus` keeps an empty status line in the markup, hidden, for a pin whose line comes and goes
// with its state.
function getDesktopPinPanelHeaderMarkup(
  entity,
  { statusText = '', asideMarkup = '', keepStatus = false } = {}
) {
  const displayName = utils.escapeHtml(utils.getEntityDisplayName(entity));
  const safeStatus = utils.escapeHtml(statusText);
  return `
    <div class="desktop-pin-panel-topline">
      <div class="desktop-pin-panel-meta">
        <div class="desktop-pin-panel-name">${displayName}</div>
        ${safeStatus || keepStatus ? `<div class="desktop-pin-panel-status"${safeStatus ? '' : ' hidden'}>${safeStatus}</div>` : ''}
      </div>
      ${asideMarkup || ''}
    </div>
  `;
}

// A button's label sits in its own span, so a long translation is cut with an ellipsis instead of
// running out of the button.
function desktopPinButtonLabelMarkup(text) {
  return `<span class="desktop-pin-panel-button-label">${utils.escapeHtml(text || '')}</span>`;
}

// Sets the label of a button built with desktopPinButtonLabelMarkup.
function setDesktopPinButtonLabel(button, text) {
  const label = button?.querySelector('.desktop-pin-panel-button-label');
  if (label) label.textContent = text;
  else if (button) button.textContent = text;
}

// `pressed` is for buttons that are a switch whose label stays put (a climate mode). A momentary
// command, or a button whose label names its state, is not "pressed" and carries no aria-pressed.
function createDesktopPinButtonMarkup({
  className,
  label,
  ariaLabel = '',
  icon = '',
  active = false,
  action = '',
  title = '',
  pressed,
}) {
  const safeLabel = utils.escapeHtml(label || '');
  const safeAriaLabel = escapeHtmlAttribute(ariaLabel || label || '');
  const safeIcon = utils.escapeHtml(icon || '');
  const safeTitle = escapeHtmlAttribute(title || ariaLabel || label || '');
  const safeAction = escapeHtmlAttribute(action || '');
  return `
    <button
      class="${className}"
      type="button"
      aria-label="${safeAriaLabel}"
      ${title ? `title="${safeTitle}"` : ''}
      ${action ? `data-action="${safeAction}"` : ''}
      data-active="${active ? 'true' : 'false'}"
      ${typeof pressed === 'boolean' ? `aria-pressed="${pressed ? 'true' : 'false'}"` : ''}
    >
      ${safeIcon ? `<span class="desktop-pin-panel-button-icon">${safeIcon}</span>` : ''}
      ${safeLabel ? `<span class="desktop-pin-panel-button-label">${safeLabel}</span>` : ''}
    </button>
  `;
}

function getOptionalFiniteControlNumber(rawValue) {
  if (
    rawValue === null ||
    rawValue === undefined ||
    (typeof rawValue === 'string' && rawValue.trim() === '')
  ) {
    return null;
  }
  const value = Number(rawValue);
  return Number.isFinite(value) ? value : null;
}

function getDesktopPinClimateValue(entity) {
  const capabilities = getEntityCapabilities(entity);
  const currentTemp = getOptionalFiniteControlNumber(entity?.attributes?.current_temperature);
  const targetTemp = getOptionalFiniteControlNumber(entity?.attributes?.temperature);
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const targetValue = getOptionalFiniteControlNumber(interaction?.value);
  const minTemp = getOptionalFiniteControlNumber(entity?.attributes?.min_temp);
  const maxTemp = getOptionalFiniteControlNumber(entity?.attributes?.max_temp);
  return {
    currentTemp,
    targetTemp: targetValue !== null ? targetValue : targetTemp !== null ? targetTemp : null,
    mode: interaction?.mode || entity?.state || 'off',
    unit:
      entity?.attributes?.temperature_unit ||
      entity?.attributes?.unit_of_measurement ||
      state.UNIT_SYSTEM?.temperature ||
      '°',
    canSetRange: capabilities.canSetRange,
    targetLow: getOptionalFiniteControlNumber(entity?.attributes?.target_temp_low),
    targetHigh: getOptionalFiniteControlNumber(entity?.attributes?.target_temp_high),
    minTemp,
    maxTemp,
    targetTempStep:
      Number.isFinite(Number(entity?.attributes?.target_temp_step)) &&
      Number(entity.attributes.target_temp_step) > 0
        ? Number(entity.attributes.target_temp_step)
        : getDefaultTemperatureStep(state.UNIT_SYSTEM?.temperature),
    canSetTemperature: !!capabilities.canSetTemperature,
    modes: capabilities.hvacModes || [],
  };
}

function applyDesktopPinClimateVisualState(root, climateValue) {
  if (!root || !climateValue) return;
  const { currentTemp, targetTemp, mode, unit } = climateValue;
  root.dataset.state = mode || 'off';
  const hasTargetRange =
    Number.isFinite(targetTemp) &&
    Number.isFinite(climateValue.minTemp) &&
    Number.isFinite(climateValue.maxTemp);
  root.style.setProperty(
    '--desktop-pin-progress',
    hasTargetRange
      ? String(
          Math.max(
            0,
            Math.min(
              1,
              (targetTemp - climateValue.minTemp) /
                Math.max(1, climateValue.maxTemp - climateValue.minTemp)
            )
          )
        )
      : '0'
  );

  const target = root.querySelector('.desktop-pin-climate-target-value');
  if (target) target.textContent = formatTemperature(targetTemp, unit);

  const current = root.querySelector('.desktop-pin-climate-current-value');
  if (current) current.textContent = formatTemperature(currentTemp, unit);

  const compactCurrent = root.querySelector('.desktop-pin-climate-inline-copy');
  if (compactCurrent) {
    compactCurrent.textContent =
      currentTemp == null
        ? t('No live room temperature')
        : t('Now {{temperature}}', {
            temperature: isolateLtr(formatTemperature(currentTemp, unit)),
          });
  }

  const headerKpi = root.querySelector('.desktop-pin-climate-kpi');
  if (headerKpi) {
    headerKpi.textContent = formatTemperature(targetTemp ?? currentTemp, unit);
  }

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) {
    status.textContent = formatDesktopPinClimateStatus(mode, root.dataset.compactStatus === 'true');
  }

  const slider = root.querySelector('.desktop-pin-climate-slider');
  if (slider && slider.value !== String(targetTemp)) {
    slider.value = String(targetTemp);
  }
  slider?.setAttribute('aria-valuetext', formatTemperature(targetTemp, unit));

  root.querySelectorAll('.desktop-pin-climate-mode').forEach((button) => {
    // Mode buttons carry their mode in data-action (see createDesktopPinButtonMarkup).
    const isActive = button.dataset.action === mode;
    button.dataset.active = isActive ? 'true' : 'false';
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
  if (climateValue.canSetRange) {
    climateRangeControllers
      .get(root)
      ?.sync({ low: climateValue.targetLow, high: climateValue.targetHigh });
  }
}

function createDesktopPinClimateControlElement(entity) {
  const renderProfile = getDesktopPinClimateRenderProfile(entity);
  const { climateValue } = renderProfile;
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-climate-control'], {
    domain: 'climate',
    state: climateValue.mode,
  });
  const climateStatus = formatDesktopPinClimateStatus(
    climateValue.mode,
    renderProfile.compactStatus
  );
  const currentSummary = utils.escapeHtml(
    climateValue.currentTemp == null
      ? t('No live room temperature')
      : t('Now {{temperature}}', {
          temperature: isolateLtr(formatTemperature(climateValue.currentTemp, climateValue.unit)),
        })
  );
  const currentTempText = utils.escapeHtml(
    formatTemperature(climateValue.currentTemp, climateValue.unit)
  );
  const targetTempText = utils.escapeHtml(
    formatTemperature(climateValue.targetTemp, climateValue.unit)
  );
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.compactStatus = renderProfile.compactStatus ? 'true' : 'false';
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: climateStatus,
        asideMarkup: renderProfile.showHeaderKpi
          ? `<div class="desktop-pin-panel-kpi desktop-pin-climate-kpi">${utils.escapeHtml(
              formatTemperature(
                climateValue.targetTemp ?? climateValue.currentTemp,
                climateValue.unit
              )
            )}</div>`
          : '',
      })}
      <div class="desktop-pin-panel-body">
        ${
          !renderProfile.showTargetBox
            ? ''
            : renderProfile.showCurrentStat
              ? `
          <div class="desktop-pin-climate-summary">
            <div class="desktop-pin-panel-stat">
              <span class="desktop-pin-panel-stat-label">${utils.escapeHtml(t('Current'))}</span>
              <span class="desktop-pin-climate-current-value">${currentTempText}</span>
            </div>
            <div class="desktop-pin-panel-stat desktop-pin-panel-stat-emphasis">
              <span class="desktop-pin-panel-stat-label">${utils.escapeHtml(t('Target'))}</span>
              <span class="desktop-pin-climate-target-value">${targetTempText}</span>
            </div>
          </div>
        `
              : `
          <div class="desktop-pin-panel-stat desktop-pin-panel-stat-emphasis desktop-pin-climate-target-stat">
            <span class="desktop-pin-panel-stat-label">${utils.escapeHtml(t('Target'))}</span>
            <span class="desktop-pin-climate-target-value">${targetTempText}</span>
          </div>
        `
        }
        ${renderProfile.showCompactCurrent ? `<div class="desktop-pin-panel-caption desktop-pin-climate-inline-copy">${currentSummary}</div>` : ''}
        ${
          climateValue.canSetTemperature
            ? `<div class="desktop-pin-panel-slider-row ${renderProfile.showSliderLabels ? '' : 'desktop-pin-panel-slider-row-solo'}">
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(translateInContext('Color temperature: Cool', 'Cool'))}</span>` : ''}
          <input class="desktop-pin-panel-slider desktop-pin-climate-slider" type="range" min="${climateValue.minTemp}" max="${climateValue.maxTemp}" step="${climateValue.targetTempStep}" value="${climateValue.targetTemp}" aria-label="${escapeHtmlAttribute(t('Target temperature'))}" />
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Warm'))}</span>` : ''}
        </div>`
            : ''
        }
        ${climateRangeMarkup(getClimateControlCapabilities(entity), { pin: true })}
        ${
          renderProfile.modesToShow.length
            ? `<div class="desktop-pin-panel-actions desktop-pin-climate-modes">
          ${renderProfile.modesToShow
            .map((mode) =>
              createDesktopPinButtonMarkup({
                className: 'desktop-pin-panel-button desktop-pin-climate-mode',
                label: formatDesktopPinClimateModeLabel(mode),
                ariaLabel: t('Set mode to {{mode}}', {
                  mode: formatDesktopPinClimateModeLabel(mode),
                }),
                action: mode,
                active: mode === climateValue.mode,
                pressed: mode === climateValue.mode,
                title: formatDesktopPinClimateModeLabel(mode),
              })
            )
            .join('')}
        </div>`
            : ''
        }
      </div>
    </div>
  `;

  bindClimateRangeControls(
    root,
    entity,
    getClimateControlCapabilities(entity),
    (range) => {
      const text = `${formatNumber(range.low)}–${formatMeasurement(range.high, climateValue.unit)}`;
      root
        .querySelectorAll('.desktop-pin-climate-target-value, .desktop-pin-climate-kpi')
        .forEach((element) => {
          element.textContent = text;
        });
    },
    climateValue.unit
  );
  applyDesktopPinClimateVisualState(root, climateValue);

  const liveEntity = () => state.STATES?.[entity.entity_id] || entity;
  const slider = root.querySelector('.desktop-pin-climate-slider');
  bindDesktopPinSlider(slider, {
    entityId: entity.entity_id,
    getImmediateValue: (input) =>
      getOptionalFiniteControlNumber(input?.value) ?? climateValue.targetTemp,
    applyVisualValue: (nextValue) => {
      applyDesktopPinClimateVisualState(root, {
        ...getDesktopPinClimateValue(liveEntity()),
        targetTemp: nextValue,
      });
    },
    queueValue: (nextValue) => {
      runEntityAction(entity, 'temperature', nextValue);
    },
  });

  root.querySelectorAll('.desktop-pin-climate-mode').forEach((button) => {
    button.dataset.mode = button.dataset.action;
    bindDesktopPinButton(button, () => {
      const mode = button.dataset.mode || button.textContent.trim();
      climateRangeControllers.get(root)?.cancel();
      setDesktopPinControlInteraction(entity.entity_id, { mode, active: false });
      applyDesktopPinClimateVisualState(root, { ...getDesktopPinClimateValue(liveEntity()), mode });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 700);
      runEntityAction(entity, 'hvac_mode', mode);
    });
  });

  return root;
}

// Three modes share the default pin's row and four a bigger pin's, and in some languages their
// names are too long for it: in French "Chaud/Froid", "Désactivé" and "Chauffe" were each cut
// short at the default size, and in German at 200x170 all four. A row that cannot hold its modes
// offers fewer, down to two, hiding the last one that is not the active mode (nor the one with
// focus). The names are measured where they are drawn, so the row is fitted again each time the
// pin is drawn (a new state), when its font has loaded and when the row's width changes: a pin is
// drawn for its new size before its window has that size, and a pin dragged from 168x148 to
// 280x200 had fitted its four modes into the old 150px row and kept three.
const DESKTOP_PIN_CLIMATE_MIN_FITTED_MODES = 2;

const desktopPinModeRowObserver =
  typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        // Fitting changes layout, which an observer must not do while it is being delivered. Only
        // a new width counts: what the fitting changes is the row's buttons, not its width. A row
        // the pin has drawn again is reported once more as it leaves, and is let go: the observer
        // would keep it otherwise.
        requestAnimationFrame(() => {
          for (const { target } of entries) {
            if (!target.isConnected) {
              desktopPinModeRowObserver.unobserve(target);
            } else if (target.dataset.fitWidth !== String(target.clientWidth)) {
              fitDesktopPinClimateModes(target.closest('.desktop-pin-climate-control'));
            }
          }
        });
      })
    : null;

function fitDesktopPinClimateModes(root) {
  const row = root?.querySelector?.('.desktop-pin-climate-modes');
  if (!row?.isConnected) return;
  desktopPinModeRowObserver?.observe(row);
  const buttons = [...row.querySelectorAll('.desktop-pin-climate-mode')];
  buttons.forEach((button) => {
    button.hidden = false;
  });
  row.dataset.fitWidth = String(row.clientWidth);
  // A window that has not been laid out has nothing to measure.
  if (!row.clientWidth) return;
  const shown = () => buttons.filter((button) => !button.hidden);
  const cut = () =>
    shown().some((button) => {
      const label = button.querySelector('.desktop-pin-panel-button-label');
      return !!label && label.scrollWidth > label.clientWidth;
    });
  for (let index = buttons.length - 1; index >= 0; index -= 1) {
    if (shown().length <= DESKTOP_PIN_CLIMATE_MIN_FITTED_MODES || !cut()) return;
    const button = buttons[index];
    if (button.dataset.active === 'true' || button === document.activeElement) continue;
    button.hidden = true;
  }
}

function fitDesktopPinRows(container) {
  container?.querySelectorAll?.('.desktop-pin-climate-control').forEach(fitDesktopPinClimateModes);
  fitDesktopPinTexts(container);
}

// A reading too wide for its pin shrinks until it fits, where it was cut with an ellipsis (#264): a
// solar pin's "4,285.6 W" at the Large text size with its icon hidden lost its unit. It shrinks no
// further than three quarters of its size at the Normal text size, which keeps it readable; past
// that the ellipsis comes back and the tile's tooltip has the whole reading. A name, and the line
// under it, shrink back towards their Normal size but no smaller: a long name has always been cut,
// and a Normal-sized name that is cut stays as it was. The text and name scales on the pin say how
// big the Normal size is. The timer's countdown and the lamp's presets size themselves, and a media
// pin's title and artist are cut like any long title, so those are left alone.
const DESKTOP_PIN_FITTED_TEXTS = [
  {
    selector: [
      '.desktop-pin-panel-value:not(.desktop-pin-timer-readout)',
      '.desktop-pin-panel-kpi',
      '.desktop-pin-light-meter-value',
      '.desktop-pin-light-state-value',
      '.desktop-pin-climate-target-value',
    ].join(', '),
    scaleProperty: '--desktop-pin-text-scale',
    floor: 0.75,
  },
  {
    selector: [
      '.desktop-pin-panel-name',
      '.desktop-pin-light-name',
      '.desktop-pin-panel-status',
      '.desktop-pin-light-status',
    ].join(', '),
    scaleProperty: '--desktop-pin-name-scale',
    floor: 1,
  },
];
// Below this a reading is hard to read on any screen, whatever its Normal size.
const DESKTOP_PIN_FIT_MIN_FONT_PX = 9;
const DESKTOP_PIN_FIT_STEP = 0.92;
const DESKTOP_PIN_FIT_MAX_STEPS = 12;

// Whether a pin's text is cut: wider than its own box (the ellipsis), more lines than its line
// clamp shows, or running past a box around it (a reading beside its icon pushes past the meter).
function isDesktopPinTextCut(element, root) {
  if (element.scrollWidth > element.clientWidth + 1) return true;
  const style = window.getComputedStyle(element);
  const lineClamp = style.webkitLineClamp || style.getPropertyValue('-webkit-line-clamp');
  if (lineClamp && lineClamp !== 'none' && element.scrollHeight > element.clientHeight + 1) {
    return true;
  }
  const range = document.createRange();
  range.selectNodeContents(element);
  const text = range.getBoundingClientRect?.();
  if (!text?.width) return false;
  // Chromium can replace the unit with an ellipsis even when scrollWidth and clientWidth
  // round to the same pixel. Compare the unrounded text and box widths too (#264).
  if (style.textOverflow === 'ellipsis' && text.width > element.getBoundingClientRect().width) {
    return true;
  }
  for (let box = element.parentElement; box; box = box.parentElement) {
    const bounds = box.getBoundingClientRect();
    if (text.left < bounds.left - 0.5 || text.right > bounds.right + 0.5) return true;
    if (box === root) break;
  }
  return false;
}

function fitDesktopPinText(element, { scaleProperty, floor }, root) {
  // Each size is measured as soon as it is set. The reduced-motion stylesheet gives every element a
  // 0.01ms transition, which would ease even that one, so the size read back would be the old one.
  element.style.transitionProperty = 'none';
  element.style.removeProperty('font-size');
  delete element.dataset.pinTextFitted;
  // Hidden (a micro pin's status line) or not laid out yet: nothing to measure.
  if (!element.isConnected || !element.clientWidth || !isDesktopPinTextCut(element, root)) return;
  const style = window.getComputedStyle(element);
  const size = parseFloat(style.fontSize);
  if (!Number.isFinite(size) || size <= 0) return;
  const scale = parseFloat(style.getPropertyValue(scaleProperty)) || 1;
  const minimum = Math.min(size, Math.max(DESKTOP_PIN_FIT_MIN_FONT_PX, (size / scale) * floor));
  let next = size;
  for (let step = 0; step < DESKTOP_PIN_FIT_MAX_STEPS && next > minimum; step += 1) {
    next = Math.max(minimum, Math.floor(next * DESKTOP_PIN_FIT_STEP * 2) / 2);
    element.style.fontSize = `${next}px`;
    if (!isDesktopPinTextCut(element, root)) break;
  }
  if (next < size) element.dataset.pinTextFitted = 'true';
  else element.style.removeProperty('font-size');
}

function fitDesktopPinTexts(container) {
  if (!container?.querySelectorAll || typeof window === 'undefined') return;
  watchDesktopPinTexts(container);
  container.querySelectorAll('.control-item[data-desktop-pin]').forEach((root) => {
    for (const texts of DESKTOP_PIN_FITTED_TEXTS) {
      root.querySelectorAll(texts.selector).forEach((element) => {
        fitDesktopPinText(element, texts, root);
      });
    }
  });
}

// A pin's text changes between full draws too (a slider being dragged, a countdown), and its window
// takes a new size after the pin is drawn for it, so a pin is fitted again whenever its text or
// its size changes. Fitting only sets font sizes, which neither observer reports.
const desktopPinTextWatchers = new WeakMap();

function watchDesktopPinTexts(container) {
  if (container === document || desktopPinTextWatchers.has(container)) return;
  // A timer, not an animation frame: macOS holds back animation frames in a window other windows
  // cover, and a pin on the desktop often is, so its reading stayed fitted to its old size.
  let timer = 0;
  const refit = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      if (container.isConnected) fitDesktopPinTexts(container);
    }, 0);
  };
  const mutations =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          // Fitting the text straight away keeps a cut reading from being painted once.
          if (records.length) fitDesktopPinTexts(container);
        })
      : null;
  mutations?.observe(container, { childList: true, characterData: true, subtree: true });
  let lastSize = '';
  const sizes =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          const size = `${container.clientWidth}x${container.clientHeight}`;
          if (size === lastSize) return;
          lastSize = size;
          refit();
        })
      : null;
  sizes?.observe(container);
  desktopPinTextWatchers.set(container, { mutations, sizes });
}

// The pin's font swaps in after the first layout, and its names may be wider or narrower in it.
if (typeof document !== 'undefined' && typeof document.fonts?.addEventListener === 'function') {
  document.fonts.addEventListener('loadingdone', () => fitDesktopPinRows(document));
}

function updateExistingDesktopPinClimateControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-climate-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinClimateRenderProfile(entity);
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity)
  ) {
    climateRangeControllers.get(root)?.cancel();
    root.replaceWith(createDesktopPinClimateControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.compactStatus = renderProfile.compactStatus ? 'true' : 'false';
  syncDesktopPinPanelName(root, entity);
  applyDesktopPinClimateVisualState(root, renderProfile.climateValue);
  return true;
}

function getDesktopPinFanValue(entity) {
  const capabilities = getEntityCapabilities(entity);
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const interactionValue = Number(interaction?.value);
  const rawPercent = Number(entity?.attributes?.percentage);
  const percentage = Number.isFinite(interactionValue)
    ? Math.max(0, Math.min(100, Math.round(interactionValue)))
    : Number.isFinite(rawPercent)
      ? Math.max(0, Math.min(100, Math.round(rawPercent)))
      : 0;
  // Some fans remember their last speed while off. Only a live slider preview overrides power.
  const isOn = interaction?.active ? percentage > 0 : entity?.state === 'on';
  return {
    percentage: isOn ? percentage : 0,
    isOn,
    canSetPercentage: !!capabilities.canSetPercentage,
  };
}

// The meter prints the speed, so the line under the name says only whether the fan runs, as the
// lamp pin's does. A fan running at a speed Home Assistant does not report (a preset mode leaves
// the percentage empty) is on at no known level: its meter says On, and no speed chip is marked,
// where it read "0%" and marked Off. The line under the name is empty then, as a switch pin's is,
// or the pin said On twice.
function getDesktopPinFanCopy({ percentage, isOn }, { canSetPercentage, compact }) {
  const level = !isOn ? 0 : canSetPercentage && percentage > 0 ? percentage : null;
  return {
    level,
    meterText: level > 0 ? formatPercent(level) : isOn ? t('On') : t('Off'),
    statusText: level === null ? '' : isOn ? t('On') : compact ? t('Ready') : t('Ready to start'),
  };
}

function applyDesktopPinFanVisualState(root, fanValue) {
  if (!root || !fanValue) return;
  const { percentage, isOn } = fanValue;
  const denseVariant = root.dataset.denseVariant || 'standard';
  const copy = getDesktopPinFanCopy(fanValue, {
    canSetPercentage: root.dataset.canSetPercentage === 'true',
    compact: denseVariant === 'tight' || denseVariant === 'micro',
  });
  root.dataset.state = isOn ? 'on' : 'off';
  root.style.setProperty(
    '--desktop-pin-progress',
    String(Math.max(0, Math.min(1, percentage / 100)))
  );

  const meterKpi = root.querySelector('.desktop-pin-fan-value');
  if (meterKpi) meterKpi.textContent = copy.meterText;

  const spinner = root.querySelector('.desktop-pin-fan-glyph');
  if (spinner) spinner.dataset.active = isOn ? 'true' : 'false';

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) {
    status.textContent = copy.statusText;
    status.hidden = !copy.statusText;
  }

  const slider = root.querySelector('.desktop-pin-fan-slider');
  if (slider && slider.value !== String(percentage)) {
    slider.value = String(percentage);
  }
  slider?.setAttribute('aria-valuetext', formatPercent(percentage));

  const power = root.querySelector('.desktop-pin-fan-power');
  if (power) setDesktopPinPowerButtonState(power, isOn);

  const presets = root.querySelectorAll('.desktop-pin-fan-preset');
  markPresetButtons(presets, copy.level ?? NaN, 'speed', { pin: true });
}

function createDesktopPinFanControlElement(entity) {
  const fanValue = getDesktopPinFanValue(entity);
  const capabilities = getEntityCapabilities(entity);
  const renderProfile = getDesktopPinFanRenderProfile();
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-fan-control'], {
    domain: 'fan',
    state: fanValue.isOn ? 'on' : 'off',
  });
  const copy = getDesktopPinFanCopy(fanValue, {
    canSetPercentage: !!capabilities.canSetPercentage,
    compact: renderProfile.isDenseTight || renderProfile.isDenseMicro,
  });
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.canSetPercentage = capabilities.canSetPercentage ? 'true' : 'false';
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: copy.statusText,
        keepStatus: true,
        asideMarkup: `
          <div class="desktop-pin-panel-aside">
            <button class="desktop-pin-power desktop-pin-fan-power" type="button">${lineIconMarkup('power')}</button>
          </div>
        `,
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-fan-glyph" data-active="${fanValue.isOn ? 'true' : 'false'}">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-kpi desktop-pin-fan-value">${utils.escapeHtml(copy.meterText)}</div>
        </div>
        ${
          capabilities.canSetPercentage
            ? `<div class="desktop-pin-panel-slider-row ${renderProfile.showSliderLabels ? '' : 'desktop-pin-panel-slider-row-solo'}">
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Still'))}</span>` : ''}
          <input class="desktop-pin-panel-slider desktop-pin-fan-slider" type="range" min="0" max="100" step="1" value="${fanValue.percentage}" aria-label="${escapeHtmlAttribute(t('Fan speed'))}" />
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Fast'))}</span>` : ''}
        </div>
        <div class="desktop-pin-panel-actions">
          ${renderProfile.presets
            .map(
              ({ value, label }) => `
            <button class="desktop-pin-panel-button desktop-pin-panel-chip desktop-pin-fan-preset" type="button" data-speed="${value}">${desktopPinButtonLabelMarkup(t(label))}</button>
          `
            )
            .join('')}
        </div>`
            : ''
        }
      </div>
    </div>
  `;

  applyDesktopPinFanVisualState(root, fanValue);

  bindDesktopPinButton(root.querySelector('.desktop-pin-fan-power'), () => {
    runEntityAction(entity, 'toggle');
  });

  bindDesktopPinSlider(root.querySelector('.desktop-pin-fan-slider'), {
    entityId: entity.entity_id,
    getImmediateValue: (input) => Math.max(0, Math.min(100, Math.round(Number(input?.value) || 0))),
    applyVisualValue: (nextValue) => {
      applyDesktopPinFanVisualState(root, { percentage: nextValue, isOn: nextValue > 0 });
    },
    queueValue: (nextValue) => {
      runEntityAction(entity, 'percentage', nextValue);
    },
  });

  root.querySelectorAll('.desktop-pin-fan-preset').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const nextValue = Number(button.dataset.speed || 0);
      setDesktopPinControlInteraction(entity.entity_id, { value: nextValue, active: false });
      applyDesktopPinFanVisualState(root, { percentage: nextValue, isOn: nextValue > 0 });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 280);
      runEntityAction(entity, 'percentage', nextValue);
    });
  });

  return root;
}

function updateExistingDesktopPinFanControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-fan-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinFanRenderProfile();
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity)
  ) {
    root.replaceWith(createDesktopPinFanControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  syncDesktopPinPanelName(root, entity);
  applyDesktopPinFanVisualState(root, getDesktopPinFanValue(entity));
  return true;
}

function getDesktopPinCoverValue(entity) {
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const interactionValue = Number(interaction?.value);
  const rawPosition = Number(entity?.attributes?.current_position);
  const position = Number.isFinite(interactionValue)
    ? Math.max(0, Math.min(100, Math.round(interactionValue)))
    : Number.isFinite(rawPosition)
      ? Math.max(0, Math.min(100, Math.round(rawPosition)))
      : entity?.state === 'open'
        ? 100
        : 0;
  return {
    position,
    state: interaction?.mode || entity?.state || (position > 0 ? 'open' : 'closed'),
  };
}

function applyDesktopPinCoverVisualState(root, coverValue) {
  if (!root || !coverValue) return;
  root.dataset.state = coverValue.state || 'closed';
  root.style.setProperty(
    '--desktop-pin-progress',
    String(Math.max(0, Math.min(1, coverValue.position / 100)))
  );

  const value = root.querySelector('.desktop-pin-cover-position');
  if (value) value.textContent = formatPercent(coverValue.position);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getDesktopPinCoverStatusText(coverValue);

  const slider = root.querySelector('.desktop-pin-cover-slider');
  if (slider && slider.value !== String(coverValue.position)) {
    slider.value = String(coverValue.position);
  }
  slider?.setAttribute('aria-valuetext', formatPercent(coverValue.position));

  const sheet = root.querySelector('.desktop-pin-cover-shade');
  if (sheet) {
    sheet.style.height = `${100 - coverValue.position}%`;
  }
}

// The state word. The position is the number in the header, so the status does not print it again.
function getDesktopPinCoverStatusText(coverValue) {
  return getLocalizedEntityStateLabel(coverValue.state || 'closed');
}

function createDesktopPinCoverControlElement(entity) {
  const coverValue = getDesktopPinCoverValue(entity);
  const capabilities = getEntityCapabilities(entity);
  const availableActions = [
    capabilities.canClose ? { action: 'close_cover', label: t('Close') } : null,
    capabilities.canStop ? { action: 'stop_cover', label: t('Stop') } : null,
    capabilities.canOpen
      ? { action: 'open_cover', label: translateInContext('Action: Open', 'Open') }
      : null,
  ].filter(Boolean);
  const renderProfile = getDesktopPinCoverRenderProfile();
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-cover-control'], {
    domain: 'cover',
    state: coverValue.state,
  });
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.canSetPosition = capabilities.canSetPosition ? 'true' : 'false';
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getDesktopPinCoverStatusText(coverValue),
        // Without a settable position the status already says all there is to say.
        asideMarkup:
          capabilities.canSetPosition && !renderProfile.showMeter
            ? `<div class="desktop-pin-panel-kpi desktop-pin-cover-position">${formatPercent(coverValue.position)}</div>`
            : '',
      })}
      <div class="desktop-pin-panel-body">
        ${
          renderProfile.showMeter && capabilities.canSetPosition
            ? `
          <div class="desktop-pin-panel-meter">
            <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
            <div class="desktop-pin-panel-kpi desktop-pin-cover-position">${formatPercent(coverValue.position)}</div>
          </div>
        `
            : ''
        }
        ${
          renderProfile.showVisual && capabilities.canSetPosition
            ? `
          <div class="desktop-pin-cover-visual">
            <div class="desktop-pin-cover-frame">
              <div class="desktop-pin-cover-shade" style="height: ${100 - coverValue.position}%"></div>
            </div>
          </div>
        `
            : ''
        }
        ${
          capabilities.canSetPosition
            ? `<div class="desktop-pin-panel-slider-row ${renderProfile.showSliderLabels ? '' : 'desktop-pin-panel-slider-row-solo'}">
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Closed'))}</span>` : ''}
          <input class="desktop-pin-panel-slider desktop-pin-cover-slider" type="range" min="0" max="100" step="1" value="${coverValue.position}" aria-label="${escapeHtmlAttribute(t('Cover position'))}" />
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Open'))}</span>` : ''}
        </div>`
            : ''
        }
        ${
          availableActions.length
            ? `<div class="desktop-pin-panel-actions">
          ${availableActions
            .map(
              ({ action, label }) =>
                `<button class="desktop-pin-panel-button desktop-pin-panel-chip desktop-pin-cover-action" type="button" data-action="${action}" title="${escapeHtmlAttribute(label)}" aria-label="${escapeHtmlAttribute(t('{{label}} {{name}}', { label, name: utils.getEntityDisplayName(entity) }))}">${desktopPinButtonLabelMarkup(label)}</button>`
            )
            .join('')}
        </div>`
            : `<div class="desktop-pin-panel-caption">${utils.escapeHtml(t("This cover can't be moved from here."))}</div>`
        }
      </div>
    </div>
  `;

  applyDesktopPinCoverVisualState(root, coverValue);

  bindDesktopPinSlider(root.querySelector('.desktop-pin-cover-slider'), {
    entityId: entity.entity_id,
    getImmediateValue: (input) => Math.max(0, Math.min(100, Math.round(Number(input?.value) || 0))),
    applyVisualValue: (nextValue) => {
      applyDesktopPinCoverVisualState(root, {
        position: nextValue,
        state: nextValue > 0 ? 'open' : 'closed',
      });
    },
    queueValue: (nextValue) => {
      runEntityAction(entity, 'position', nextValue);
    },
  });

  root.querySelectorAll('.desktop-pin-cover-action').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const action = button.dataset.action;
      const optimisticPosition =
        action === 'open_cover'
          ? 100
          : action === 'close_cover'
            ? 0
            : getDesktopPinCoverValue(state.STATES?.[entity.entity_id] || entity).position;
      setDesktopPinControlInteraction(entity.entity_id, {
        value: optimisticPosition,
        mode: action === 'stop_cover' ? 'stopped' : optimisticPosition > 0 ? 'open' : 'closed',
        active: false,
      });
      applyDesktopPinCoverVisualState(root, {
        position: optimisticPosition,
        state: action === 'stop_cover' ? 'stopped' : optimisticPosition > 0 ? 'open' : 'closed',
      });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 700);
      // The buttons carry Home Assistant's names (open_cover); the runner's are open, close, stop.
      runEntityAction(entity, action.replace(/_cover$/, ''));
    });
  });

  return root;
}

function updateExistingDesktopPinCoverControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-cover-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinCoverRenderProfile();
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity)
  ) {
    root.replaceWith(createDesktopPinCoverControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  syncDesktopPinPanelName(root, entity);
  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);
  applyDesktopPinCoverVisualState(root, getDesktopPinCoverValue(entity));
  return true;
}

// States in which a player has something loaded; an idle, off or standby player has not.
const DESKTOP_PIN_MEDIA_ACTIVE_STATES = new Set(['playing', 'paused', 'buffering']);

function getDesktopPinMediaValue(entity) {
  const timeline = getMediaTimeline(entity);
  const state = typeof entity?.state === 'string' ? entity.state : '';
  return {
    title: entity?.attributes?.media_title || '',
    artist: entity?.attributes?.media_artist || entity?.attributes?.media_album_name || '',
    playing: state === 'playing',
    paused: state === 'paused',
    active: DESKTOP_PIN_MEDIA_ACTIVE_STATES.has(state),
    stateLabel: getLocalizedEntityStateLabel(state),
    progress:
      timeline.duration > 0
        ? Math.max(0, Math.min(100, (timeline.currentPosition / timeline.duration) * 100))
        : 0,
  };
}

// What the pin's header says: Playing or Paused, and for any other state (idle, off, standby,
// buffering) that state, since a switched-off player is not paused.
function getDesktopPinMediaStatusText(mediaValue, renderProfile) {
  if (mediaValue.playing) return renderProfile.statusText.playing;
  if (mediaValue.paused) return renderProfile.statusText.paused;
  return mediaValue.stateLabel;
}

// A player with nothing loaded says so; one that is playing without a title or artist leaves the
// line to the status instead of repeating its state.
function getDesktopPinMediaTitleText(mediaValue) {
  if (mediaValue.title) return mediaValue.title;
  return mediaValue.active ? mediaValue.stateLabel : t('Nothing playing');
}

function getDesktopPinMediaArtistText(mediaValue) {
  if (mediaValue.artist) return mediaValue.artist;
  return mediaValue.active ? '' : t('Ready');
}

function applyDesktopPinMediaVisualState(root, mediaValue) {
  if (!root || !mediaValue) return;
  const renderProfile = getDesktopPinMediaRenderProfile();
  root.dataset.state = mediaValue.playing ? 'playing' : 'paused';
  root.style.setProperty(
    '--desktop-pin-progress',
    String(Math.max(0, Math.min(1, mediaValue.progress / 100)))
  );

  const title = root.querySelector('.desktop-pin-media-title');
  if (title) title.textContent = getDesktopPinMediaTitleText(mediaValue);

  const artist = root.querySelector('.desktop-pin-media-artist');
  if (artist) artist.textContent = getDesktopPinMediaArtistText(mediaValue);

  const play = root.querySelector('.desktop-pin-media-play');
  if (play) {
    setDesktopPinButtonLabel(play, mediaValue.playing ? t('Pause') : t('Play'));
    play.dataset.active = mediaValue.playing ? 'true' : 'false';
    play.dataset.action = mediaValue.playing ? 'pause' : 'play';
  }

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getDesktopPinMediaStatusText(mediaValue, renderProfile);

  const bar = root.querySelector('.desktop-pin-panel-progress-fill');
  if (bar) bar.style.width = `${mediaValue.progress}%`;
}

function createDesktopPinMediaControlElement(entity) {
  const mediaValue = getDesktopPinMediaValue(entity);
  const capabilities = getEntityCapabilities(entity);
  const canTogglePlayback = mediaValue.playing ? capabilities.canPause : capabilities.canPlay;
  const mediaActions = [
    capabilities.canPreviousTrack
      ? { action: 'previous_track', label: t('Prev'), className: '' }
      : null,
    canTogglePlayback
      ? {
          action: mediaValue.playing ? 'pause' : 'play',
          label: mediaValue.playing ? t('Pause') : t('Play'),
          className: 'desktop-pin-media-play',
        }
      : null,
    capabilities.canNextTrack ? { action: 'next_track', label: t('Next'), className: '' } : null,
  ].filter(Boolean);
  const renderProfile = getDesktopPinMediaRenderProfile();
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-media-control'], {
    domain: 'media_player',
    state: mediaValue.playing ? 'playing' : 'paused',
  });
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);
  root.dataset.playbackActionAvailable = canTogglePlayback ? 'true' : 'false';

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getDesktopPinMediaStatusText(mediaValue, renderProfile),
        // The status line already says Playing or Paused; a second "Live"/"On" note repeated it.
        asideMarkup: '',
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-media-copy">
          <div class="desktop-pin-media-title">${utils.escapeHtml(getDesktopPinMediaTitleText(mediaValue))}</div>
          ${renderProfile.showArtist ? `<div class="desktop-pin-media-artist">${utils.escapeHtml(getDesktopPinMediaArtistText(mediaValue))}</div>` : ''}
        </div>
        <div class="desktop-pin-panel-progress">
          <div class="desktop-pin-panel-progress-fill" style="width: ${mediaValue.progress}%"></div>
        </div>
        ${
          mediaActions.length
            ? `<div class="desktop-pin-panel-actions">
          ${mediaActions
            .map(
              ({ action, label, className }) =>
                `<button class="desktop-pin-panel-button desktop-pin-panel-chip desktop-pin-media-action ${className}" type="button" data-action="${action}" data-active="${action === 'pause' ? 'true' : 'false'}">${desktopPinButtonLabelMarkup(label)}</button>`
            )
            .join('')}
        </div>`
            : `<div class="desktop-pin-panel-caption">${utils.escapeHtml(t('No playback controls advertised'))}</div>`
        }
      </div>
    </div>
  `;

  root.querySelectorAll('.desktop-pin-media-action').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const action = button.dataset.action;
      callMediaPlayerService(entity.entity_id, action);
    });
  });

  return root;
}

function updateExistingDesktopPinMediaControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-media-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinMediaRenderProfile();
  const capabilities = getEntityCapabilities(entity);
  const canTogglePlayback =
    entity.state === 'playing' ? capabilities.canPause : capabilities.canPlay;
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity) ||
    root.dataset.playbackActionAvailable !== (canTogglePlayback ? 'true' : 'false')
  ) {
    root.replaceWith(createDesktopPinMediaControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  syncDesktopPinPanelName(root, entity);
  applyDesktopPinMediaVisualState(root, getDesktopPinMediaValue(entity));
  return true;
}

// Chinese, Japanese and Korean characters (and full-width forms) are set one em wide, where Latin
// text averages about 0.6em. A name of them has no spaces to break at; the line count breaks a token
// wider than the line anywhere, which is where such text may break.
const WIDE_CHARACTER_PATTERN =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;

function estimateDesktopPinSceneTokenWidth(token, fontSize) {
  if (!token) return fontSize * 0.35;
  let width = 0;
  for (const char of token) {
    if (char === ' ') {
      width += fontSize * 0.34;
    } else if (WIDE_CHARACTER_PATTERN.test(char)) {
      width += fontSize;
    } else if ('ilI1|'.includes(char)) {
      width += fontSize * 0.34;
    } else if ('mwMW@#%&'.includes(char)) {
      width += fontSize * 0.92;
    } else if ('-_.,:;/\\'.includes(char)) {
      width += fontSize * 0.42;
    } else {
      width += fontSize * 0.62;
    }
  }
  return width;
}

function estimateDesktopPinSceneLineCount(text, availableWidth, fontSize) {
  const safeWidth = Math.max(1, Number(availableWidth) || 1);
  const normalizedText = typeof text === 'string' ? text.trim() : '';
  if (!normalizedText) return 1;

  const words = normalizedText.split(/\s+/).filter(Boolean);
  if (!words.length) return 1;

  let lines = 1;
  let currentLineWidth = 0;
  const spaceWidth = estimateDesktopPinSceneTokenWidth(' ', fontSize);

  words.forEach((word) => {
    const wordWidth = estimateDesktopPinSceneTokenWidth(word, fontSize);
    if (wordWidth > safeWidth) {
      const estimatedChunks = Math.max(1, Math.ceil(wordWidth / safeWidth));
      lines += estimatedChunks - 1;
      currentLineWidth = wordWidth / estimatedChunks;
      return;
    }

    const nextWidth = currentLineWidth <= 0 ? wordWidth : currentLineWidth + spaceWidth + wordWidth;
    if (nextWidth > safeWidth) {
      lines += 1;
      currentLineWidth = wordWidth;
    } else {
      currentLineWidth = nextWidth;
    }
  });

  return Math.max(1, lines);
}

function estimateDesktopPinSceneRequiredHeight(width, height, text, domain = 'scene') {
  const metrics = getDesktopPinSceneSizingMetrics(width, height, domain, text);
  const labelWidth = Math.max(1, width - metrics.bodyPad * 2 - metrics.namePadX * 2);
  const lineCount = estimateDesktopPinSceneLineCount(text, labelWidth, metrics.nameFontSize);
  const nameHeight =
    lineCount * metrics.nameFontSize * metrics.nameLineHeight + metrics.namePadY * 2;
  const heroHeight = metrics.heroPad * 2 + metrics.emojiSize;
  return Math.ceil(metrics.bodyPad * 2 + metrics.bodyGap + nameHeight + heroHeight);
}

function doesDesktopPinSceneCandidateFit(root, width, height, domain = 'scene') {
  const nameText = root?.querySelector('.desktop-pin-scene-name')?.textContent || '';
  if (!root?.isConnected || !document?.body) {
    return height >= estimateDesktopPinSceneRequiredHeight(width, height, nameText, domain);
  }

  const measurementRoot = root.cloneNode(true);
  measurementRoot.style.position = 'fixed';
  measurementRoot.style.left = '-10000px';
  measurementRoot.style.top = '0';
  measurementRoot.style.visibility = 'hidden';
  measurementRoot.style.pointerEvents = 'none';
  measurementRoot.style.width = `${width}px`;
  measurementRoot.style.height = `${height}px`;
  measurementRoot.style.minWidth = `${width}px`;
  measurementRoot.style.minHeight = `${height}px`;
  measurementRoot.style.maxWidth = `${width}px`;
  measurementRoot.style.maxHeight = `${height}px`;
  measurementRoot.dataset.layout = (
    domain === 'scene'
      ? getDesktopPinSceneLayoutProfile(domain, { width, height })
      : getDesktopPinLayoutProfile(domain, { width, height })
  ).layout;
  applyDesktopPinSceneSizing(measurementRoot, width, height, domain);
  document.body.appendChild(measurementRoot);

  const measurementBody = measurementRoot.querySelector('.desktop-pin-scene-body');
  const name = measurementRoot.querySelector('.desktop-pin-scene-name');
  const canUseDomMetrics = measurementRoot.clientHeight > 0 && measurementRoot.clientWidth > 0;
  const fitsDom = canUseDomMetrics
    ? measurementRoot.scrollHeight <= measurementRoot.clientHeight + 1 &&
      measurementRoot.scrollWidth <= measurementRoot.clientWidth + 1 &&
      (!measurementBody || measurementBody.scrollHeight <= measurementBody.clientHeight + 1) &&
      (!name || name.scrollWidth <= name.clientWidth + 1)
    : false;
  measurementRoot.remove();

  if (canUseDomMetrics) {
    return fitsDom;
  }

  return height >= estimateDesktopPinSceneRequiredHeight(width, height, nameText, domain);
}

function measureDesktopPinSceneMinBounds(root, entity) {
  const entityId = entity?.entity_id || '';
  if (!root || !entityId || getEntityDomain(entityId) !== 'scene') {
    return null;
  }

  const baseWidth = DESKTOP_PIN_SCENE_BASE_MIN_BOUNDS.width;
  const baseHeight = DESKTOP_PIN_SCENE_BASE_MIN_BOUNDS.height;
  const maxWidth = DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.width;
  const maxHeight = 480;

  if (doesDesktopPinSceneCandidateFit(root, baseWidth, baseHeight, 'scene')) {
    return { width: baseWidth, height: baseHeight };
  }

  if (doesDesktopPinSceneCandidateFit(root, maxWidth, baseHeight, 'scene')) {
    let low = baseWidth;
    let high = maxWidth;
    let best = maxWidth;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (doesDesktopPinSceneCandidateFit(root, mid, baseHeight, 'scene')) {
        best = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    return { width: best, height: baseHeight };
  }

  let low = baseHeight;
  let high = Math.max(baseHeight, DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.height);
  while (high < maxHeight && !doesDesktopPinSceneCandidateFit(root, maxWidth, high, 'scene')) {
    high = Math.min(maxHeight, high + 24);
  }

  let bestHeight = high;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (doesDesktopPinSceneCandidateFit(root, maxWidth, mid, 'scene')) {
      bestHeight = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  return {
    width: maxWidth,
    height: Math.max(baseHeight, bestHeight),
  };
}

function scheduleDesktopPinSceneMinBoundsSync(root, entity) {
  const entityId = entity?.entity_id || '';
  if (!root || !entityId || getEntityDomain(entityId) !== 'scene') return;
  if (root.dataset.desktopPin !== 'true') return;
  if (!window?.electronAPI?.syncDesktopPinContentMinBounds) return;

  const nextSignature = JSON.stringify({
    name: utils.getEntityDisplayName(entity),
    width: window.innerWidth || DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.width,
    height: window.innerHeight || DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.height,
    theme: state.CONFIG?.ui?.theme || 'auto',
    accent: state.CONFIG?.ui?.accent || 'original',
    background: state.CONFIG?.ui?.background || 'original',
    scale: state.CONFIG?.ui?.scale || 1,
  });
  const current = desktopPinSceneMinSyncState.get(entityId) || {};
  if (current.signature === nextSignature && current.pending) {
    return;
  }
  if (current.signature === nextSignature && current.lastSyncedBounds) {
    return;
  }
  if (current.rafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(current.rafId);
  }
  if (current.timeoutId) {
    clearTimeout(current.timeoutId);
  }

  const runSync = async () => {
    const latest = desktopPinSceneMinSyncState.get(entityId) || {};
    if (!root.isConnected || !root.closest('#desktop-pin-content')) {
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        rafId: null,
        timeoutId: null,
      });
      return;
    }

    const minBounds = measureDesktopPinSceneMinBounds(root, entity);
    if (!minBounds) {
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        rafId: null,
        timeoutId: null,
      });
      return;
    }

    try {
      // DOM measurements are CSS pixels, which is the 100% size main scales pin windows from.
      const result = await window.electronAPI.syncDesktopPinContentMinBounds(entityId, {
        width: Math.ceil(minBounds.width),
        height: Math.ceil(minBounds.height),
      });
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        signature: nextSignature,
        rafId: null,
        timeoutId: null,
        lastSyncedBounds: result?.success ? minBounds : latest.lastSyncedBounds,
      });
    } catch (error) {
      console.error('Error syncing scene desktop pin minimum bounds:', error);
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        signature: nextSignature,
        rafId: null,
        timeoutId: null,
      });
    }
  };

  let rafId = null;
  let timeoutId = null;
  const scheduleFrame = () => {
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        const secondRafId = requestAnimationFrame(() => {
          runSync();
        });
        const latest = desktopPinSceneMinSyncState.get(entityId) || {};
        desktopPinSceneMinSyncState.set(entityId, {
          ...latest,
          rafId: secondRafId,
          timeoutId: null,
        });
      });
      return;
    }
    timeoutId = setTimeout(() => {
      runSync();
    }, 0);
  };

  desktopPinSceneMinSyncState.set(entityId, {
    ...current,
    pending: true,
    signature: nextSignature,
    rafId,
    timeoutId,
  });
  scheduleFrame();
  const latest = desktopPinSceneMinSyncState.get(entityId) || {};
  desktopPinSceneMinSyncState.set(entityId, {
    ...latest,
    pending: true,
    signature: nextSignature,
    rafId,
    timeoutId,
  });
}

function createDesktopPinSceneControlElement(entity) {
  const domain = getEntityDomain(entity.entity_id);
  const layoutProfile =
    domain === 'scene'
      ? getDesktopPinSceneLayoutProfile(domain)
      : getDesktopPinLayoutProfile(domain);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-scene-control'], {
    domain,
    state: entity.state,
  });
  root.dataset.layout = layoutProfile.layout;
  // The whole tile is the button, so it is reachable and runnable from the keyboard too.
  root.setAttribute('role', 'button');
  root.tabIndex = 0;
  root.setAttribute('aria-label', utils.getEntityDisplayName(entity));

  root.innerHTML = `
    <div class="desktop-pin-scene-shell">
      <div class="desktop-pin-scene-body">
        <div class="desktop-pin-scene-hero">
          <div class="desktop-pin-scene-emoji">${entityIconMarkup(entity)}</div>
        </div>
        <div class="desktop-pin-scene-name">${utils.escapeHtml(utils.getEntityDisplayName(entity))}</div>
      </div>
    </div>
  `;
  applyDesktopPinSceneSizing(root, layoutProfile.width, layoutProfile.height, domain);

  root.addEventListener(
    'click',
    (event) => {
      stopDesktopPinEvent(event, true);
      toggleEntity(state.STATES?.[entity.entity_id] || entity);
    },
    true
  );
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    // A tile being arranged only moves; pointer-events: none does not stop the keyboard.
    if (document.body.classList.contains('desktop-pin-edit-mode')) return;
    stopDesktopPinEvent(event, true);
    // One press, one action, however long the key is held.
    if (event.repeat) return;
    toggleEntity(state.STATES?.[entity.entity_id] || entity);
  });

  scheduleDesktopPinSceneMinBoundsSync(root, entity);

  return root;
}

function syncDesktopPinPanelRootState(root, entity, { domain, title = '' } = {}) {
  if (!root || !entity?.entity_id) return;

  const resolvedDomain = domain || getEntityDomain(entity.entity_id);
  const layout =
    resolvedDomain === 'scene'
      ? getDesktopPinSceneLayoutProfile(resolvedDomain).layout
      : getDesktopPinLayoutProfile(resolvedDomain).layout;

  root.dataset.entityId = entity.entity_id;
  root.dataset.domain = resolvedDomain;
  root.dataset.layout = layout;

  if (typeof entity.state === 'string' && entity.state.trim()) {
    root.dataset.state = entity.state;
  } else {
    delete root.dataset.state;
  }

  root.title = title || utils.getEntityDisplayName(entity);
}

function updateExistingDesktopPinSceneControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-scene-control') || !entity?.entity_id) {
    return false;
  }

  const domain = getEntityDomain(entity.entity_id);
  const layoutProfile =
    domain === 'scene'
      ? getDesktopPinSceneLayoutProfile(domain)
      : getDesktopPinLayoutProfile(domain);
  syncDesktopPinPanelRootState(root, entity, {
    domain,
  });

  const emoji = root.querySelector('.desktop-pin-scene-emoji');
  if (emoji) renderEntityIcon(emoji, entity);

  // The sizing reads the name, so it follows the name's update.
  const name = root.querySelector('.desktop-pin-scene-name');
  if (name) name.textContent = utils.getEntityDisplayName(entity);
  root.setAttribute('aria-label', utils.getEntityDisplayName(entity));
  applyDesktopPinSceneSizing(root, layoutProfile.width, layoutProfile.height, domain);

  scheduleDesktopPinSceneMinBoundsSync(root, entity);

  return true;
}

// The verb a scene, script or lock pin's button shows. A switch's button is the power icon instead.
function getDesktopPinToggleVerb(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  if (domain === 'lock') return entity.state === 'locked' ? t('Unlock') : t('Lock');
  return t('Run');
}

// Whether a toggle pin's power button is lit. A valve reports open and closed, and a water heater
// its operation mode (eco, electric, performance...) or off, so "on" alone left both dark for ever.
function isDesktopPinToggleOn(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const entityState = entity?.state;
  if (domain === 'lock') return entityState === 'locked';
  if (domain === 'valve') return entityState === 'open' || entityState === 'opening';
  if (domain === 'water_heater') {
    return !!entityState && !['off', 'unavailable', 'unknown'].includes(entityState);
  }
  return entityState === 'on';
}

// A lock's button names the action it takes ("Unlock"), so its label says which lock. Other toggles
// show their state as the label, which is the whole of their name.
function getDesktopPinToggleActionAriaLabel(entity) {
  if (getEntityDomain(entity?.entity_id) !== 'lock') return '';
  const name = utils.getEntityDisplayName(entity);
  return entity.state === 'locked' ? t('Unlock {{name}}', { name }) : t('Lock {{name}}', { name });
}

// A pinned lock sits on the desktop, easy to hit by accident, and a pin window is too small for the
// confirmation dialog a tile asks. Unlocking from one takes two presses: the first turns its button
// into "Confirm" for a few seconds, and the second within them unlocks.
const pinUnlockConfirmation = createPressConfirmation({
  ask(button) {
    const label = button.querySelector('.desktop-pin-panel-button-label')?.textContent ?? '';
    const ariaLabel = button.getAttribute('aria-label') || '';
    setDesktopPinButtonLabel(button, t('Confirm'));
    if (ariaLabel) button.setAttribute('aria-label', `${t('Confirm')}: ${ariaLabel}`);
    return () => {
      setDesktopPinButtonLabel(button, label);
      if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
    };
  },
});

function createDesktopPinToggleEntityControlElement(entity) {
  const domain = getEntityDomain(entity.entity_id);
  const isSceneLike = domain === 'scene' || domain === 'script';
  const isLock = domain === 'lock';
  const isOn = isDesktopPinToggleOn(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-toggle-control'], {
    domain,
    state: entity.state,
  });
  const icon = entityIconMarkup(entity);
  const isSwitch = !isSceneLike && !isLock;
  const toggleActionAriaLabel = getDesktopPinToggleActionAriaLabel(entity);

  // The meter says the state in large type, so the header carries only the name.
  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: isSceneLike ? t('Tap to trigger') : '',
        // The button below already names the action, so only scenes get a header note.
        asideMarkup: isSceneLike
          ? `<div class="desktop-pin-panel-kpi">${utils.escapeHtml(t('Ready'))}</div>`
          : '',
      })}
      <div class="desktop-pin-panel-body desktop-pin-toggle-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${icon}</div>
          <div class="desktop-pin-panel-kpi">${utils.escapeHtml(isSceneLike ? t('Run') : utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions">
          <button class="desktop-pin-panel-button desktop-pin-toggle-action" type="button" data-active="false"${toggleActionAriaLabel ? ` aria-label="${escapeHtmlAttribute(toggleActionAriaLabel)}"` : ''}>${
            isSwitch
              ? `<span class="desktop-pin-panel-button-icon">${lineIconMarkup('power')}</span>`
              : desktopPinButtonLabelMarkup(getDesktopPinToggleVerb(entity))
          }</button>
        </div>
      </div>
    </div>
  `;

  const action = root.querySelector('.desktop-pin-toggle-action');
  // A switch's button is the power icon, lit while the switch is on, as the light and fan pins'
  // is. A lock's names what it does and is never drawn as the selected one: "Unlock" lit up while
  // the door was locked read as if it were unlocked.
  if (isSwitch) setDesktopPinPowerButtonState(action, isOn);
  if (isLock) action.addEventListener('keydown', preventRepeatedEnter);
  bindDesktopPinButton(action, () => {
    const live = state.STATES?.[entity.entity_id] || entity;
    if (isLock && live.state === 'locked' && !pinUnlockConfirmation.confirm(action)) return;
    // A water heater has no toggle of its own: it is switched on or off by name.
    if (domain === 'water_heater') {
      void runEntityAction(live, isDesktopPinToggleOn(live) ? 'turn_off' : 'turn_on');
      return;
    }
    toggleEntity(live);
  });

  return root;
}

function updateExistingDesktopPinToggleEntityControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-toggle-control') || !entity?.entity_id) {
    return false;
  }

  const domain = getEntityDomain(entity.entity_id);
  const isSceneLike = domain === 'scene' || domain === 'script';
  const isLock = domain === 'lock';
  const isOn = isDesktopPinToggleOn(entity);
  const isSwitch = !isSceneLike && !isLock;
  const displayState = utils.getEntityDisplayState(entity);

  syncDesktopPinPanelRootState(root, entity, {
    domain,
  });

  syncDesktopPinPanelName(root, entity);

  const headerKpi = root.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi');
  const meterKpi = root.querySelector('.desktop-pin-panel-meter .desktop-pin-panel-kpi');
  if (headerKpi) headerKpi.textContent = t('Ready');
  if (meterKpi) meterKpi.textContent = isSceneLike ? t('Run') : displayState;

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const action = root.querySelector('.desktop-pin-toggle-action');
  if (action && isSwitch) {
    setDesktopPinPowerButtonState(action, isOn);
  } else if (action) {
    // Something changed the lock while its button asked to be confirmed: the question is stale.
    if (!(isLock && isOn)) pinUnlockConfirmation.cancel(action);
    // A button that is asking keeps asking until it is answered or times out.
    if (!pinUnlockConfirmation.isAsking(action)) {
      setDesktopPinButtonLabel(action, getDesktopPinToggleVerb(entity));
      const ariaLabel = getDesktopPinToggleActionAriaLabel(entity);
      if (ariaLabel) action.setAttribute('aria-label', ariaLabel);
    }
  }

  return true;
}

function cameraPinMode(entityId) {
  return getCameraPreviewPreference(entityId) ?? 'live';
}

function createDesktopPinCameraControlElement(entity) {
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-camera-control'], {
    domain: 'camera',
    state: entity.state,
  });
  const mode = cameraPinMode(entity.entity_id);
  root.dataset.cameraPreviewRefresh = mode;
  root.classList.toggle('camera-preview-tile', mode !== 'off');
  root.innerHTML = `
    <div class="camera-tile-visual" aria-hidden="true">
      ${
        mode === 'off'
          ? `<div class="camera-tile-fallback">${entityIconMarkup(entity)}</div>`
          : `
        <video class="camera-tile-preview-video" muted autoplay playsinline></video>
        <img class="camera-tile-preview-image" alt="" decoding="async">
        <img class="camera-tile-preview-image" alt="" decoding="async">`
      }
    </div>
    <div class="desktop-pin-camera-bar">
      <span class="desktop-pin-panel-name"></span>
      <span class="camera-tile-preview-status" role="status"></span>
      <div class="desktop-pin-camera-actions">
        <button class="desktop-pin-camera-mute" type="button" hidden></button>
        ${mode !== 'off' ? `<button class="desktop-pin-camera-reconnect" type="button" aria-label="${escapeHtmlAttribute(t('Reconnect camera'))}" title="${escapeHtmlAttribute(t('Reconnect camera'))}">${lineIconMarkup('refresh-cw')}</button>` : ''}
        <button class="desktop-pin-camera-open" type="button" aria-label="${escapeHtmlAttribute(t('Expand'))}" title="${escapeHtmlAttribute(t('Expand'))}">${lineIconMarkup('external-link')}</button>
      </div>
    </div>
  `;
  syncDesktopPinPanelName(root, entity);
  bindDesktopPinButton(root.querySelector('.desktop-pin-camera-open'), () => {
    requestDesktopPinOpenDetails(entity.entity_id);
  });
  bindDesktopPinButton(root.querySelector('.desktop-pin-camera-reconnect'), () => {
    camera.refreshCameraPreview(entity.entity_id, { force: true });
  });
  return root;
}

function mountDesktopPinCamera(root, entity) {
  const mode = root.dataset.cameraPreviewRefresh;
  if (mode !== 'off') camera.mountCameraPreview?.(root, entity.entity_id, mode, cameraPinSocket);
}

function updateExistingDesktopPinCameraControl(root, entity) {
  if (root.dataset.cameraPreviewRefresh !== cameraPinMode(entity.entity_id)) return false;
  syncDesktopPinPanelRootState(root, entity, { domain: 'camera' });
  syncDesktopPinPanelName(root, entity);
  mountDesktopPinCamera(root, entity);
  return true;
}

// What a sensor measures, by Home Assistant's device class. The caption "Sensor" under a sensor
// pin's name says nothing, so the common classes say what the reading is; any other keeps the
// domain name. "Humidity" is the same word everywhere it is used; the others have their own keys
// because "Power", "Current" and "Motion" mean something else in some languages ("On/Off",
// "present", "movement detected").
const DESKTOP_PIN_DEVICE_CLASS_LABELS = Object.freeze({
  temperature: 'Device class: Temperature',
  humidity: 'Humidity',
  power: 'Device class: Power',
  energy: 'Device class: Energy',
  battery: 'Device class: Battery',
  pressure: 'Device class: Pressure',
  illuminance: 'Device class: Illuminance',
  voltage: 'Device class: Voltage',
  current: 'Device class: Current',
  door: 'Device class: Door',
  window: 'Device class: Window',
  motion: 'Device class: Motion',
  occupancy: 'Device class: Occupancy',
});

function getDesktopPinSensorKicker(entity) {
  const key = DESKTOP_PIN_DEVICE_CLASS_LABELS[entity?.attributes?.device_class];
  if (!key) return utils.getEntityTypeDescription(entity);
  return translateInContext(key, key.replace('Device class: ', ''));
}

// The reading a sensor pin shows. Quick Access tiles round a numeric sensor to its precision, so
// the pin does too: unrounded template and Riemann sensors send a dozen decimals.
function getDesktopPinSensorValueText(entity) {
  return getQuickAccessSensorDisplayParts(entity)?.text ?? utils.getEntityDisplayState(entity);
}

function createDesktopPinSensorControlElement(entity) {
  const isBinary = entity.entity_id.startsWith('binary_sensor.');
  const value = getDesktopPinSensorValueText(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-sensor-control'], {
    domain: isBinary ? 'binary_sensor' : 'sensor',
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getDesktopPinSensorKicker(entity),
        asideMarkup: '',
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value" title="${escapeHtmlAttribute(value)}">${utils.escapeHtml(value)}</div>
        </div>
      </div>
    </div>
  `;

  return root;
}

function updateExistingDesktopPinSensorControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-sensor-control') || !entity?.entity_id) {
    return false;
  }

  const isBinary = entity.entity_id.startsWith('binary_sensor.');
  syncDesktopPinPanelRootState(root, entity, {
    domain: isBinary ? 'binary_sensor' : 'sensor',
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getDesktopPinSensorKicker(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) {
    const valueText = getDesktopPinSensorValueText(entity);
    value.textContent = valueText;
    value.title = valueText;
  }

  return true;
}

function getDesktopPinTimerStatusLabel(entity) {
  if (utils.getTimerStatusLabel) return t(utils.getTimerStatusLabel(entity));
  const rawState = typeof entity?.state === 'string' ? entity.state.trim() : '';
  return rawState ? rawState.charAt(0).toUpperCase() + rawState.slice(1) : t('Idle');
}

// Compares against the English status and its translation, so the check holds whether or not the
// shared timer helper already translates its label.
function isDesktopPinTimerStatus(entity, status) {
  const label = getDesktopPinTimerStatusLabel(entity);
  return label === status || label === t(status);
}

function getDesktopPinTimerTileTitle(entity) {
  return t('{{name}} · Timer', { name: utils.getEntityDisplayName(entity) });
}

// The badge carries the run state, so the readout is always a plain countdown — no
// pause glyph or status word competing with the digits.
function getDesktopPinTimerDisplay(entity) {
  const remainingSeconds = getDesktopPinTimerRemainingSeconds(entity);
  if (remainingSeconds == null) {
    return isDesktopPinTimerStatus(entity, 'Finished') ? '0:00' : '—';
  }
  return utils.formatDuration(remainingSeconds * 1000);
}

function getDesktopPinTimerRemainingFraction(entity) {
  return utils.getTimerRemainingFraction ? utils.getTimerRemainingFraction(entity) : null;
}

function getDesktopPinTimerRemainingSeconds(entity) {
  return utils.getTimerRemainingSeconds ? utils.getTimerRemainingSeconds(entity) : null;
}

const DESKTOP_PIN_TIMER_URGENT_SECONDS = 60;

// The countdown is sized to fill the tile, so a longer readout has to step down a size
// to keep fitting: "0:22" gets the full treatment, "1:02:45" does not.
function getDesktopPinTimerReadoutScale(display) {
  const length = String(display || '').length;
  if (length <= 4) return 1;
  if (length === 5) return 0.86;
  if (length === 6) return 0.72;
  return 0.6;
}

function getDesktopPinTimerEndsAtLabel(entity) {
  const remainingSeconds = getDesktopPinTimerRemainingSeconds(entity);
  if (remainingSeconds == null || remainingSeconds <= 0) return '';

  const endsAt = new Date(Date.now() + remainingSeconds * 1000);
  return t('Ends {{time}}', { time: formatClockTime(endsAt) });
}

function applyDesktopPinTimerVisualState(root, entity) {
  if (!root) return;

  const display = getDesktopPinTimerDisplay(entity);
  const remainingSeconds = getDesktopPinTimerRemainingSeconds(entity);
  const isRunning = isDesktopPinTimerStatus(entity, 'Running');

  const readout = root.querySelector('.desktop-pin-timer-readout');
  if (readout) {
    readout.textContent = display;
    readout.style.setProperty(
      '--desktop-pin-timer-readout-scale',
      String(getDesktopPinTimerReadoutScale(display))
    );
  }

  // Running timers are self-evident from the moving digits, so the badge is kept for the
  // states that are not — paused, finished, idle.
  const badge = root.querySelector('.desktop-pin-timer-badge');
  if (badge) {
    badge.textContent = t(getDesktopPinTimerStatusLabel(entity));
    badge.classList.toggle('hidden', isRunning);
  }

  const pulse = root.querySelector('.desktop-pin-timer-pulse');
  if (pulse) pulse.classList.toggle('hidden', !isRunning);

  const endsAt = root.querySelector('.desktop-pin-timer-endsat');
  if (endsAt) {
    const endsAtLabel = isRunning ? getDesktopPinTimerEndsAtLabel(entity) : '';
    endsAt.textContent = endsAtLabel;
    endsAt.classList.toggle('hidden', !endsAtLabel);
  }

  root.dataset.urgent =
    isRunning && remainingSeconds != null && remainingSeconds <= DESKTOP_PIN_TIMER_URGENT_SECONDS
      ? 'true'
      : 'false';

  // Only timers that report a total duration can show how far along they are.
  const remainingFraction = getDesktopPinTimerRemainingFraction(entity);
  const progressFill = root.querySelector('.desktop-pin-timer-progress-fill');
  if (progressFill) {
    progressFill.style.width = `${((remainingFraction ?? 0) * 100).toFixed(1)}%`;
  }
  const progress = root.querySelector('.desktop-pin-timer-progress');
  if (progress) progress.classList.toggle('hidden', remainingFraction == null);
}

function createDesktopPinTimerControlElement(entity) {
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-timer-control'], {
    domain: 'timer',
    state: entity.state,
    title: getDesktopPinTimerTileTitle(entity),
  });

  root.innerHTML = `
    <div class="desktop-pin-timer-shell">
      <div class="desktop-pin-timer-header">
        <span class="desktop-pin-timer-pulse hidden" aria-hidden="true"></span>
        <div class="desktop-pin-panel-name desktop-pin-timer-name">${utils.escapeHtml(utils.getEntityDisplayName(entity))}</div>
      </div>
      <div class="desktop-pin-timer-hero">
        <div class="desktop-pin-panel-value desktop-pin-timer-readout" role="timer" aria-live="off"></div>
        <div class="desktop-pin-timer-endsat hidden"></div>
        <div class="desktop-pin-timer-badge hidden"></div>
      </div>
    </div>
    <div class="desktop-pin-timer-progress hidden">
      <div class="desktop-pin-timer-progress-fill" style="width: 0%"></div>
    </div>
  `;

  applyDesktopPinTimerVisualState(root, entity);

  return root;
}

function updateExistingDesktopPinTimerControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-timer-control') || !entity?.entity_id) {
    return false;
  }

  syncDesktopPinPanelRootState(root, entity, {
    domain: 'timer',
    title: getDesktopPinTimerTileTitle(entity),
  });

  const name = root.querySelector('.desktop-pin-timer-name');
  if (name) name.textContent = utils.getEntityDisplayName(entity);

  applyDesktopPinTimerVisualState(root, entity);

  return true;
}

function getDesktopPinActionCtaLabel(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  if (domain === 'automation') return t('Trigger');
  if (describeEntity(entity).service === 'press') return t('Press');
  return t('Run');
}

function getDesktopPinActionAriaLabel(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const name = utils.getEntityDisplayName(entity);
  if (domain === 'automation') return t('Trigger {{name}}', { name });
  if (describeEntity(entity).service === 'press') return t('Press {{name}}', { name });
  return t('Run {{name}}', { name });
}

function createDesktopPinActionControlElement(entity) {
  const ctaLabel = getDesktopPinActionCtaLabel(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-action-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  // The meter shows the entity's state (whether an automation is switched on), not the verb the
  // button below already shows. A header "Ready" said the same whether it was on or off.
  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-action-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-action-primary',
            label: ctaLabel,
            ariaLabel: getDesktopPinActionAriaLabel(entity),
            active: false,
          })}
        </div>
      </div>
    </div>
  `;

  bindDesktopPinButton(root.querySelector('.desktop-pin-action-primary'), () => {
    triggerActivationFeedback(entity.entity_id);
    runEntityAction(entity, 'trigger');
  });

  return root;
}

function updateExistingDesktopPinActionControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-action-control') || !entity?.entity_id) {
    return false;
  }

  const ctaLabel = getDesktopPinActionCtaLabel(entity);
  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = utils.getEntityDisplayState(entity);

  const button = root.querySelector('.desktop-pin-action-primary');
  const buttonLabel = button?.querySelector('.desktop-pin-panel-button-label');
  if (buttonLabel) buttonLabel.textContent = ctaLabel;

  return true;
}

function getDesktopPinNumericSpec(entity) {
  const attrs = entity?.attributes || {};
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const rawMin = Number(attrs.min);
  const rawMax = Number(attrs.max);
  const rawStep = Number(attrs.step);
  const hasBounds = Number.isFinite(rawMin) && Number.isFinite(rawMax) && rawMax > rawMin;
  const fallbackStep = hasBounds ? Math.max((rawMax - rawMin) / 20, 1) : 1;
  const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : fallbackStep;
  const liveValue = Number(entity?.state);
  const interactionValue = Number(interaction?.value);
  let value = Number.isFinite(interactionValue) ? interactionValue : liveValue;

  if (!Number.isFinite(value)) {
    value = hasBounds ? rawMin : 0;
  }
  if (hasBounds) {
    value = Math.max(rawMin, Math.min(rawMax, value));
  }

  return {
    min: rawMin,
    max: rawMax,
    step,
    value,
    hasBounds,
    unit: attrs.unit_of_measurement || '',
  };
}

function formatDesktopPinNumericValue(value, entity, options = {}) {
  const spec = options.spec || getDesktopPinNumericSpec(entity);
  const safeValue = Number(value);
  if (!Number.isFinite(safeValue)) {
    return utils.getEntityDisplayState(entity);
  }

  return formatNumberEntityValue(safeValue, entity, { step: spec.step });
}

function createDesktopPinNumericControlElement(entity) {
  const spec = getDesktopPinNumericSpec(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-numeric-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  const meterMarkup = `
    <div class="desktop-pin-panel-meter">
      <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
      <div class="desktop-pin-panel-value">${utils.escapeHtml(formatDesktopPinNumericValue(spec.value, entity, { spec }))}</div>
    </div>
  `;
  const controlsMarkup = spec.hasBounds
    ? `
      <div class="desktop-pin-panel-slider-row">
        <span class="desktop-pin-panel-slider-label">${utils.escapeHtml(formatDesktopPinNumericValue(spec.min, entity, { spec }))}</span>
      <input class="desktop-pin-panel-slider desktop-pin-numeric-slider" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${spec.value}" aria-label="${escapeHtmlAttribute(t('{{name}} value', { name: utils.getEntityDisplayName(entity) }))}" />
        <span class="desktop-pin-panel-slider-label">${utils.escapeHtml(formatDesktopPinNumericValue(spec.max, entity, { spec }))}</span>
      </div>
    `
    : `
      <div class="desktop-pin-panel-actions desktop-pin-numeric-actions">
        ${createDesktopPinButtonMarkup({
          className: 'desktop-pin-panel-button desktop-pin-numeric-step',
          label: '\u2212',
          ariaLabel: t('Decrease {{name}}', { name: utils.getEntityDisplayName(entity) }),
          action: 'decrease',
        })}
        ${createDesktopPinButtonMarkup({
          className: 'desktop-pin-panel-button desktop-pin-numeric-step',
          label: '+',
          ariaLabel: t('Increase {{name}}', { name: utils.getEntityDisplayName(entity) }),
          action: 'increase',
        })}
      </div>
    `;

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        ${meterMarkup}
        ${controlsMarkup}
      </div>
    </div>
  `;

  const slider = root.querySelector('.desktop-pin-numeric-slider');
  if (slider) {
    slider.setAttribute(
      'aria-valuetext',
      formatDesktopPinNumericValue(spec.value, entity, { spec })
    );
    bindDesktopPinSlider(slider, {
      entityId: entity.entity_id,
      getImmediateValue: (target) => Number(target?.value),
      applyVisualValue: (nextValue) => {
        const formatted = formatDesktopPinNumericValue(nextValue, entity, { spec });
        const value = root.querySelector('.desktop-pin-panel-value');
        if (value) value.textContent = formatted;
        slider.setAttribute('aria-valuetext', formatted);
      },
      queueValue: (nextValue) => runEntityAction(entity, 'set_value', nextValue),
      releaseDelayMs: 360,
    });
  }

  root.querySelectorAll('.desktop-pin-numeric-step').forEach((button) => {
    bindDesktopPinButton(button, () => {
      // The control outlives the entity it was built from, so step from the value it shows now
      // (a step still settling counts) rather than the one it had when it was created.
      const liveEntity = state.STATES?.[entity.entity_id] || entity;
      const liveSpec = getDesktopPinNumericSpec(liveEntity);
      const delta = button.dataset.action === 'decrease' ? -liveSpec.step : liveSpec.step;
      const nextValue = liveSpec.value + delta;
      setDesktopPinControlInteraction(entity.entity_id, { value: nextValue, active: false });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 360);
      runEntityAction(liveEntity, 'set_value', nextValue);
      updateExistingDesktopPinNumericControl(root, {
        ...liveEntity,
        state: String(nextValue),
      });
    });
  });

  return root;
}

function updateExistingDesktopPinNumericControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-numeric-control') || !entity?.entity_id) {
    return false;
  }

  const spec = getDesktopPinNumericSpec(entity);
  const hasSlider = !!root.querySelector('.desktop-pin-numeric-slider');
  if (hasSlider !== spec.hasBounds) {
    root.replaceWith(createDesktopPinNumericControlElement(entity));
    return true;
  }
  const formattedValue = formatDesktopPinNumericValue(spec.value, entity, { spec });
  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = formattedValue;

  const slider = root.querySelector('.desktop-pin-numeric-slider');
  if (slider) {
    slider.min = String(spec.min);
    slider.max = String(spec.max);
    slider.step = String(spec.step);
    slider.value = String(spec.value);
    slider.setAttribute('aria-valuetext', formattedValue);
  }

  return true;
}

function getDesktopPinEnumOptions(entity) {
  return Array.isArray(entity?.attributes?.options)
    ? entity.attributes.options.filter((option) => typeof option === 'string' && option.trim())
    : [];
}

function getDesktopPinEnumState(entity) {
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const selectedOption =
    typeof interaction?.option === 'string' ? interaction.option : entity?.state;
  const options = getDesktopPinEnumOptions(entity);
  const currentIndex = Math.max(0, options.indexOf(selectedOption));
  return {
    options,
    currentOption: options[currentIndex] || selectedOption || '',
    currentIndex,
  };
}

function queueDesktopPinEnumSelection(entity, direction) {
  const entityId = entity?.entity_id;
  if (!entityId) return;
  // The control is reused across updates, so the entity it was built from goes stale.
  const enumState = getDesktopPinEnumState(state.STATES?.[entityId] || entity);
  if (!enumState.options.length) return;

  const directionOffset = direction === 'previous' ? -1 : 1;
  const nextIndex = Math.max(
    0,
    Math.min(enumState.options.length - 1, enumState.currentIndex + directionOffset)
  );
  const nextOption = enumState.options[nextIndex];
  if (!nextOption || nextOption === enumState.currentOption) return;

  setDesktopPinControlInteraction(entityId, { option: nextOption, active: false });
  scheduleDesktopPinControlInteractionRelease(entityId, 520);

  runEntityAction(entity, direction === 'previous' ? 'previous_option' : 'next_option', nextOption);
}

function createDesktopPinEnumControlElement(entity) {
  const enumState = getDesktopPinEnumState(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-enum-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(enumState.currentOption || t('Unknown'))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-enum-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-enum-step',
            label: t('Prev'),
            ariaLabel: t('Previous option for {{name}}', {
              name: utils.getEntityDisplayName(entity),
            }),
            action: 'previous',
          })}
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-enum-step',
            label: t('Next'),
            ariaLabel: t('Next option for {{name}}', { name: utils.getEntityDisplayName(entity) }),
            action: 'next',
          })}
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll('.desktop-pin-enum-step').forEach((button) => {
    bindDesktopPinButton(button, () => {
      queueDesktopPinEnumSelection(entity, button.dataset.action);
      const liveEntity = state.STATES?.[entity.entity_id] || entity;
      updateExistingDesktopPinEnumControl(root, {
        ...liveEntity,
        state: getDesktopPinControlInteraction(entity.entity_id)?.option || liveEntity.state,
      });
    });
  });

  return root;
}

function updateExistingDesktopPinEnumControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-enum-control') || !entity?.entity_id) {
    return false;
  }

  const enumState = getDesktopPinEnumState(entity);
  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = enumState.currentOption || t('Unknown');

  return true;
}

function createDesktopPinPresenceControlElement(entity) {
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-presence-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-presence-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-presence-focus',
            label: t('Open widget'),
            ariaLabel: t('Focus main widget for {{name}}', {
              name: utils.getEntityDisplayName(entity),
            }),
          })}
        </div>
      </div>
    </div>
  `;

  bindDesktopPinButton(root.querySelector('.desktop-pin-presence-focus'), () => {
    requestDesktopPinFocusMain(entity.entity_id);
  });

  return root;
}

function updateExistingDesktopPinPresenceControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-presence-control') || !entity?.entity_id) {
    return false;
  }

  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  const displayState = utils.getEntityDisplayState(entity);
  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = displayState;

  return true;
}

function getDesktopPinWeatherStats(entity) {
  const attrs = entity?.attributes || {};
  const stats = [];
  if (attrs.humidity != null) {
    stats.push(t('{{percent}}% humidity', { percent: formatNumber(attrs.humidity) }));
  }
  if (attrs.wind_speed != null) {
    const unit = attrs.wind_speed_unit || state.UNIT_SYSTEM?.wind_speed || '';
    stats.push(formatMeasurement(attrs.wind_speed, unit));
  }
  if (attrs.pressure != null && stats.length < 2) {
    const unit = attrs.pressure_unit || state.UNIT_SYSTEM?.pressure || '';
    stats.push(formatMeasurement(attrs.pressure, unit));
  }
  return stats.slice(0, 2);
}

// A stat is cut with an ellipsis when its translation is long ("81 % Luftfeuchtigkeit"), so its
// title carries all of it.
function getDesktopPinWeatherStatMarkup(stat) {
  const text = utils.escapeHtml(stat);
  return `<div class="desktop-pin-panel-stat" title="${escapeHtmlAttribute(stat)}"><div class="desktop-pin-panel-stat-label">${text}</div></div>`;
}

// The glyph is the current condition, as the weather card draws it, unless the user or Home
// Assistant gave the entity an icon of its own: the weather domain's own icon is a sun behind a
// cloud, which was wrong on a cloudy day and at night.
function renderDesktopPinWeatherGlyph(glyph, entity) {
  if (!glyph) return;
  [...glyph.classList]
    .filter((name) => name.startsWith('weather-icon'))
    .forEach((name) => glyph.classList.remove(name));
  if (getEntityIconDescriptor(entity).kind !== 'line') {
    delete glyph.dataset.weatherCondition;
    renderEntityIcon(glyph, entity);
    return;
  }
  const condition = normalizeWeatherCondition(entity?.state);
  // The card's classes carry the colours for each condition.
  glyph.classList.add('weather-icon', `weather-icon-${condition}`);
  // renderEntityIcon skips a redraw when its key is unchanged, and the condition replaced its icon.
  delete glyph.dataset.iconKey;
  delete glyph.dataset.iconKind;
  if (glyph.dataset.weatherCondition !== condition || !glyph.firstElementChild) {
    renderWeatherIcon(glyph, condition, { size: 20 });
  }
}

function createDesktopPinWeatherControlElement(entity) {
  const stats = getDesktopPinWeatherStats(entity);
  const temperature = entity?.attributes?.temperature;
  const temperatureUnit =
    entity?.attributes?.temperature_unit || state.UNIT_SYSTEM?.temperature || '';
  const temperatureValue =
    temperature != null
      ? formatTemperature(temperature, temperatureUnit)
      : utils.getEntityDisplayState(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-weather-control'], {
    domain: 'weather',
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getWeatherConditionLabel(entity.state),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph"></div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(temperatureValue)}</div>
        </div>
        <div class="desktop-pin-weather-stats">
          ${stats.map(getDesktopPinWeatherStatMarkup).join('')}
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-weather-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-weather-focus',
            label: t('Open widget'),
            ariaLabel: t('Focus main widget for {{name}}', {
              name: utils.getEntityDisplayName(entity),
            }),
          })}
        </div>
      </div>
    </div>
  `;

  renderDesktopPinWeatherGlyph(root.querySelector('.desktop-pin-panel-glyph'), entity);

  bindDesktopPinButton(root.querySelector('.desktop-pin-weather-focus'), () => {
    requestDesktopPinFocusMain(entity.entity_id);
  });

  return root;
}

function updateExistingDesktopPinWeatherControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-weather-control') || !entity?.entity_id) {
    return false;
  }

  const stats = getDesktopPinWeatherStats(entity);
  const temperature = entity?.attributes?.temperature;
  const temperatureUnit =
    entity?.attributes?.temperature_unit || state.UNIT_SYSTEM?.temperature || '';
  const temperatureValue =
    temperature != null
      ? formatTemperature(temperature, temperatureUnit)
      : utils.getEntityDisplayState(entity);

  syncDesktopPinPanelRootState(root, entity, {
    domain: 'weather',
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getWeatherConditionLabel(entity.state);

  renderDesktopPinWeatherGlyph(root.querySelector('.desktop-pin-panel-glyph'), entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = temperatureValue;

  const statsContainer = root.querySelector('.desktop-pin-weather-stats');
  if (statsContainer) {
    statsContainer.innerHTML = stats.map(getDesktopPinWeatherStatMarkup).join('');
  }

  return true;
}

function getDesktopPinVacuumActionConfig(entity) {
  const stateValue = typeof entity?.state === 'string' ? entity.state.trim().toLowerCase() : '';
  const hasPause = hasEntityService(entity, 'pause');
  const hasReturn = hasEntityService(entity, 'return_to_base');
  // A vacuum written before START and STOP existed is switched on and off instead.
  const startService = ['start', 'turn_on'].find((service) => hasEntityService(entity, service));
  const stopService = ['stop', 'turn_off'].find((service) => hasEntityService(entity, service));

  const name = utils.getEntityDisplayName(entity);
  const makeServiceAction = (label, ariaLabel, serviceName) => ({
    label,
    ariaLabel,
    type: 'service',
    serviceName,
  });
  const focusAction = {
    label: t('Open widget'),
    ariaLabel: t('Focus main widget for {{name}}', { name }),
    type: 'focus-main',
  };
  const returnAction = hasReturn
    ? makeServiceAction(t('Return'), t('Return {{name}}', { name }), 'return_to_base')
    : focusAction;
  const stopAction = stopService
    ? makeServiceAction(t('Stop'), t('Stop {{name}}', { name }), stopService)
    : focusAction;

  // A vacuum that can only be switched on and off reports "on" while it works.
  if (stateValue === 'cleaning' || stateValue === 'on') {
    return {
      primary: hasPause
        ? makeServiceAction(t('Pause'), t('Pause {{name}}', { name }), 'pause')
        : stopAction,
      secondary: returnAction,
    };
  }

  if (stateValue === 'paused') {
    return {
      primary: startService
        ? makeServiceAction(t('Resume'), t('Resume {{name}}', { name }), startService)
        : focusAction,
      secondary: returnAction,
    };
  }

  if (stateValue === 'returning') {
    return { primary: stopAction, secondary: returnAction };
  }

  return {
    primary: startService
      ? makeServiceAction(t('Start'), t('Start {{name}}', { name }), startService)
      : focusAction,
    secondary: null,
  };
}

// The action config carries translated labels and aria-labels (see getDesktopPinVacuumActionConfig).
function getDesktopPinVacuumActionButtonsMarkup(actionConfig) {
  return `
    ${createDesktopPinButtonMarkup({
      className: 'desktop-pin-panel-button desktop-pin-vacuum-action',
      label: actionConfig.primary.label,
      ariaLabel: actionConfig.primary.ariaLabel,
      action: 'primary',
    })}
    ${
      actionConfig.secondary
        ? createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-vacuum-action',
            label: actionConfig.secondary.label,
            ariaLabel: actionConfig.secondary.ariaLabel,
            action: 'secondary',
          })
        : ''
    }
  `;
}

function runDesktopPinVacuumAction(entity, actionConfig) {
  if (!entity?.entity_id || !actionConfig) return;
  if (actionConfig.type === 'focus-main') {
    requestDesktopPinFocusMain(entity.entity_id);
    return;
  }
  runEntityAction(entity, actionConfig.serviceName);
}

function createDesktopPinVacuumControlElement(entity) {
  const actionConfig = getDesktopPinVacuumActionConfig(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-vacuum-control'], {
    domain: 'vacuum',
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-vacuum-actions">
          ${getDesktopPinVacuumActionButtonsMarkup(actionConfig)}
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll('.desktop-pin-vacuum-action').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const config =
        button.dataset.action === 'secondary' ? actionConfig.secondary : actionConfig.primary;
      runDesktopPinVacuumAction(entity, config);
    });
  });

  return root;
}

function updateExistingDesktopPinVacuumControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-vacuum-control') || !entity?.entity_id) {
    return false;
  }

  const actionConfig = getDesktopPinVacuumActionConfig(entity);
  syncDesktopPinPanelRootState(root, entity, {
    domain: 'vacuum',
  });

  const displayState = utils.getEntityDisplayState(entity);
  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = displayState;

  const actions = root.querySelector('.desktop-pin-vacuum-actions');
  if (actions) {
    actions.innerHTML = getDesktopPinVacuumActionButtonsMarkup(actionConfig);
    actions.querySelectorAll('.desktop-pin-vacuum-action').forEach((button) => {
      bindDesktopPinButton(button, () => {
        const config =
          button.dataset.action === 'secondary' ? actionConfig.secondary : actionConfig.primary;
        runDesktopPinVacuumAction(entity, config);
      });
    });
  }

  return true;
}

function updateExistingDesktopPinFallbackControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-fallback-control') || !entity?.entity_id) {
    return false;
  }

  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  const displayState = utils.getEntityDisplayState(entity);

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const kpi = root.querySelector('.desktop-pin-panel-kpi');
  if (kpi) kpi.textContent = displayState;

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = displayState;

  return true;
}

function updateExistingDesktopPinPanelControl(root, entity) {
  if (!root || !entity?.entity_id) return false;
  if (root.classList.contains('desktop-pin-light-control'))
    return updateExistingDesktopPinLightControl(root, entity);
  if (root.classList.contains('desktop-pin-climate-control'))
    return updateExistingDesktopPinClimateControl(root, entity);
  if (root.classList.contains('desktop-pin-fan-control'))
    return updateExistingDesktopPinFanControl(root, entity);
  if (root.classList.contains('desktop-pin-cover-control'))
    return updateExistingDesktopPinCoverControl(root, entity);
  if (root.classList.contains('desktop-pin-media-control'))
    return updateExistingDesktopPinMediaControl(root, entity);
  if (root.classList.contains('desktop-pin-scene-control'))
    return updateExistingDesktopPinSceneControl(root, entity);
  if (root.classList.contains('desktop-pin-toggle-control'))
    return updateExistingDesktopPinToggleEntityControl(root, entity);
  if (root.classList.contains('desktop-pin-action-control'))
    return updateExistingDesktopPinActionControl(root, entity);
  if (root.classList.contains('desktop-pin-numeric-control'))
    return updateExistingDesktopPinNumericControl(root, entity);
  if (root.classList.contains('desktop-pin-enum-control'))
    return updateExistingDesktopPinEnumControl(root, entity);
  if (root.classList.contains('desktop-pin-presence-control'))
    return updateExistingDesktopPinPresenceControl(root, entity);
  if (root.classList.contains('desktop-pin-weather-control'))
    return updateExistingDesktopPinWeatherControl(root, entity);
  if (root.classList.contains('desktop-pin-vacuum-control'))
    return updateExistingDesktopPinVacuumControl(root, entity);
  if (root.classList.contains('desktop-pin-camera-control'))
    return updateExistingDesktopPinCameraControl(root, entity);
  if (root.classList.contains('desktop-pin-sensor-control'))
    return updateExistingDesktopPinSensorControl(root, entity);
  if (root.classList.contains('desktop-pin-timer-control'))
    return updateExistingDesktopPinTimerControl(root, entity);
  if (root.classList.contains('desktop-pin-fallback-control'))
    return updateExistingDesktopPinFallbackControl(root, entity);
  return false;
}

// The support module's reasons are English sentences built around the domain name, so the
// message is phrased here where it can be translated.
function getDesktopPinUnsupportedMessage(entityId) {
  const domain = getEntityDomain(entityId);
  return domain
    ? t('The “{{domain}}” domain does not have a desktop-pin profile yet.', { domain })
    : t('Desktop pin not supported yet');
}

function syncQuickAccessControlButton(control, entityId) {
  if (!control || !entityId) return;
  // A graph is not an entity, so it can't be pinned to the desktop as one.
  if (isComparisonGraphId(entityId)) return;

  let button = control.querySelector('.desktop-pin-quick-toggle');
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'desktop-pin-quick-toggle';
    button.dataset.desktopPinQuickToggle = entityId;
    button.setAttribute('draggable', 'false');

    ['pointerdown', 'mousedown', 'dblclick', 'contextmenu'].forEach((eventName) => {
      button.addEventListener(
        eventName,
        (event) => {
          event.preventDefault();
          event.stopPropagation();
        },
        true
      );
    });

    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      await toggleDesktopPinFromQuickAccess(entityId);
    });

    // First in tab order, as it is on screen (the pin sits at the tile's start).
    control.insertBefore(button, control.querySelector('.rename-btn'));
  }

  const isPinned = isEntityDesktopPinned(entityId);
  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  const supportProfile = getDesktopPinSupportProfile(state.STATES?.[resolvedEntityId] || entityId);
  control.dataset.desktopPinned = isPinned ? 'true' : 'false';
  control.dataset.desktopPinSupported = supportProfile.supported ? 'true' : 'false';
  button.dataset.active = isPinned ? 'true' : 'false';
  button.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
  button.disabled = !isPinned && !supportProfile.supported;
  button.setAttribute('aria-disabled', !isPinned && !supportProfile.supported ? 'true' : 'false');
  button.title = isPinned
    ? t('Unpin from desktop')
    : supportProfile.supported
      ? t('Pin to desktop')
      : getDesktopPinUnsupportedMessage(resolvedEntityId);
  // An icon rather than a word: "Pinned" in German or French ran under the edit buttons. The
  // name stays the same whatever the state; aria-pressed says whether it is pinned.
  button.setAttribute(
    'aria-label',
    t('Pin {{name}} to desktop', { name: getQuickAccessTileLabel(control) })
  );
  const iconName = isPinned || supportProfile.supported ? 'pin' : 'pin-off';
  if (button.dataset.icon !== iconName) {
    button.innerHTML = lineIconMarkup(iconName);
    button.dataset.icon = iconName;
  }
}

function focusQuickAccessPinToggle(entityId) {
  const button = Array.from(
    document.querySelectorAll('#quick-controls .desktop-pin-quick-toggle')
  ).find((candidate) => candidate.dataset.desktopPinQuickToggle === entityId);
  const tile = button?.closest('.control-item');
  if (tile) focusQuickAccessTile(tile, button.disabled ? undefined : button);
}

// "Pinned", and where the pin went when that is not beside the widget, where the person is
// looking: the top-right of a wide screen, or wherever the desktop put it. The new pin wears a
// ring meanwhile (renderer.js), which outlasts the longest of these.
function showDesktopPinnedToast(placement) {
  if (placement === 'top-right') {
    dialogs.showToast(t('Pinned to the top-right of your screen'), 'success', 3200);
  } else if (placement === 'desktop') {
    dialogs.showToast(
      t('Pinned. Your desktop environment chose the place: look for the highlighted tile.'),
      'success',
      4200
    );
  } else {
    dialogs.showToast(t('Pinned to desktop'), 'success', 1800);
  }
}

async function toggleDesktopPinFromQuickAccess(entityId) {
  if (!entityId) return { success: false, error: 'Missing entity ID' };

  const isPinned = isEntityDesktopPinned(entityId);
  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  const supportInfo = getDesktopPinSupportInfo(state.STATES?.[resolvedEntityId] || entityId);
  // Rebuilding the tiles detaches the focused Pin button; a keyboard user keeps their place.
  const hadFocus =
    document.activeElement?.dataset?.desktopPinQuickToggle === entityId &&
    !!document.activeElement.closest('#quick-controls');
  if (!isPinned && !supportInfo.supported) {
    dialogs.showToast(getDesktopPinUnsupportedMessage(resolvedEntityId), 'error', 2600);
    return { success: false, error: supportInfo.reason || 'Desktop pin not supported yet' };
  }
  try {
    const nextDesktopPins = { ...(state.CONFIG?.desktopPins || {}) };

    if (isPinned) {
      const result = await window.electronAPI.unpinEntityFromDesktop(entityId);
      if (!result?.success) {
        throw new Error(result?.error || 'Could not remove desktop pin');
      }
      delete nextDesktopPins[entityId];
      state.setConfig({
        ...state.CONFIG,
        desktopPins: nextDesktopPins,
      });
      renderQuickControls();
      if (isReorganizeMode) {
        const container = document.getElementById('quick-controls');
        if (container) container.classList.add('reorganize-mode');
        addRemoveButtons();
      }
      if (hadFocus) focusQuickAccessPinToggle(entityId);
      dialogs.showToast(t('Removed desktop pin'), 'info', 1800);
      return { success: true, pinned: false, result };
    }

    const result = await window.electronAPI.pinEntityToDesktop(entityId, supportInfo);
    if (!result?.success) {
      throw new Error(result?.error || 'Could not pin tile to desktop');
    }

    nextDesktopPins[entityId] = result?.pinBounds || nextDesktopPins[entityId] || {};
    state.setConfig({
      ...state.CONFIG,
      desktopPins: nextDesktopPins,
    });

    renderQuickControls();
    if (isReorganizeMode) {
      const container = document.getElementById('quick-controls');
      if (container) container.classList.add('reorganize-mode');
      addRemoveButtons();
    }
    if (hadFocus) focusQuickAccessPinToggle(entityId);

    showDesktopPinnedToast(result.placement);
    return { success: true, pinned: true, result };
  } catch (error) {
    console.error('Error toggling desktop pin from quick access:', error);
    dialogs.showToast(
      isPinned ? t('Could not remove desktop pin') : t('Could not pin tile to desktop'),
      'error',
      2600
    );
    return { success: false, error };
  }
}

function updateExistingMediaPlayerControl(item, entity) {
  if (!item || !entity || !entity.entity_id || !entity.entity_id.startsWith('media_player.'))
    return false;
  if (item.dataset.desktopPin === 'true') return false;
  if (!item.classList.contains('media-player-entity')) return false;
  if (!item.querySelector('.control-icon') || !item.querySelector('.control-info')) return false;

  item.dataset.entityId = entity.entity_id;
  applyQuickAccessTileActiveState(item, entity);
  item.title = t('Click to play/pause, hold for controls');
  setupMediaPlayerControls(item, entity);
  syncQuickAdjust(item);
  return true;
}

function getCachedTodoItems(entityId) {
  ensureEntityCacheScope();
  const cached = todoItemsCacheByEntity.get(entityId);
  return Array.isArray(cached?.items) ? cached.items : null;
}

function getTodoTileCountLabel(entity) {
  const stateCount = toFiniteNumber(entity?.state);
  if (stateCount !== null && stateCount >= 0) return formatTodoActiveCount(stateCount);
  if (!isEntityAvailable(entity)) return t('Unavailable');
  const cachedItems = getCachedTodoItems(entity?.entity_id);
  if (cachedItems) return formatTodoActiveCount(getTodoActiveCount(cachedItems));

  return t('-- active');
}

function formatTodoActiveCount(count) {
  return count === 1 ? t('1 active') : t('{{count}} active', { count: formatNumber(count) });
}

function updateTodoTileCount(entityId) {
  const items = document.querySelectorAll(
    `.control-item.todo-entity[data-entity-id="${entityId}"]`
  );
  items.forEach((item) => {
    const entity = state.STATES?.[entityId];
    const countEl = item.querySelector('.todo-active-count');
    if (countEl && entity) countEl.textContent = getTodoTileCountLabel(entity);
    if (entity && !shouldBlockInteraction(item)) {
      item.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    }
  });
}

function fetchTodoItems(entityId, { force = false } = {}) {
  const generation = ensureEntityCacheScope();
  if (!entityId || typeof callServiceWithResponse !== 'function') return Promise.resolve([]);
  const started = deviceSession();
  const now = Date.now();
  const cached = todoItemsCacheByEntity.get(entityId);
  if (!hasLiveState(entityId)) return Promise.resolve(cached?.items || []);
  if (!force && cached?.items && now - cached.fetchedAt < TODO_ITEMS_CACHE_TTL_MS) {
    return Promise.resolve(cached.items);
  }
  if (
    !force &&
    cached &&
    now - (cached.lastRequestedAt || cached.fetchedAt || 0) < TODO_ITEMS_REFRESH_THROTTLE_MS
  ) {
    return Promise.resolve(cached.items || []);
  }
  if (todoItemsPendingByEntity.has(entityId)) {
    const pendingRequest = todoItemsPendingByEntity.get(entityId);
    if (!force) return pendingRequest;
    // A mutation can complete while an older get_items request is still in flight. Let that
    // request settle, then issue a genuinely fresh read instead of caching its pre-mutation data.
    return pendingRequest
      .catch(() => {})
      .then(() =>
        started === deviceSession() && generation === ensureEntityCacheScope()
          ? fetchTodoItems(entityId, { force: true })
          : []
      );
  }

  todoItemsCacheByEntity.set(entityId, {
    ...(cached || {}),
    lastRequestedAt: now,
  });

  const request = callServiceWithResponse('todo', 'get_items', { entity_id: entityId })
    .then((response) => {
      if (started !== deviceSession() || generation !== ensureEntityCacheScope()) return [];
      const items = normalizeTodoItems(response, entityId);
      todoItemsCacheByEntity.set(entityId, {
        items,
        fetchedAt: Date.now(),
        lastRequestedAt: Date.now(),
      });
      updateTodoTileCount(entityId);
      return items;
    })
    .catch((error) => {
      console.warn('Unable to fetch todo items:', error);
      throw error;
    })
    .finally(() => {
      if (
        generation === ensureEntityCacheScope() &&
        todoItemsPendingByEntity.get(entityId) === request
      ) {
        todoItemsPendingByEntity.delete(entityId);
      }
    });

  todoItemsPendingByEntity.set(entityId, request);
  return request;
}

function renderTodoTileStateMarkup(entity) {
  return `<div class="control-state todo-active-count">${utils.escapeHtml(getTodoTileCountLabel(entity))}</div>`;
}

// The event's title and where it falls, apart, so the tile can cut a long title short and keep
// the day and time whole.
function getCalendarNextEventParts(entity) {
  const title = entity?.attributes?.message || t('No upcoming event');
  const start = formatCalendarTileStart(
    entity?.attributes?.start_time || entity?.attributes?.start,
    { allDay: entity?.attributes?.all_day === true, ongoing: entity?.state === 'on' }
  );
  return { title, start };
}

function getCalendarNextEventSummary(entity) {
  const { title, start } = getCalendarNextEventParts(entity);
  return start ? `${title} · ${start}` : title;
}

// "Dentist · Tomorrow 8:22 AM" in pieces. A narrow tile cuts a long title short with an ellipsis and
// moves the day and time to a second line before it would cut them, so the AM/PM never goes missing.
function getCalendarNextEventMarkup(entity) {
  const { title, start } = getCalendarNextEventParts(entity);
  const name = `<span class="calendar-next-event-title">${utils.escapeHtml(title)}</span>`;
  if (!start) return name;
  return (
    `<span class="calendar-next-event-lead">${name}<span class="calendar-next-event-sep"> · </span></span>` +
    `<span class="calendar-next-event-when">${utils.escapeHtml(start)}</span>`
  );
}

function renderCalendarTileStateMarkup(entity) {
  return `<div class="control-state calendar-next-event">${getCalendarNextEventMarkup(entity)}</div>`;
}

// --- Quick Controls ---
function prefetchQuickAccessSensorHistory(entityIds) {
  const chartIds = entityIds.filter((entityId) => {
    if (isComparisonGraphId(entityId)) return false;
    const entity = state.STATES[utils.resolveEntityId(entityId, state.STATES) || entityId];
    return (
      !!entity &&
      isFiniteNumericSensorState(entity) &&
      getQuickAccessTileChartType(entity.entity_id) !== 'none'
    );
  });
  if (chartIds.length) {
    fetchSensorHistoryBatch(chartIds).catch(() => {
      /* Each tile reports its own failure when it reads the cache. */
    });
  }
}

// The page the grid last showed, so a page switch can slide the tiles in from the side of the
// tab that was picked, and whether the one-time entrance has played.
let lastRenderedQuickAccessPage = null;
let quickAccessEntrancePlayed = false;

function playQuickAccessPageMotion(container, config) {
  // Pages slide in from the side they sit on along the strip, the Right now page at its place.
  const pageId = isRightNowPageShowing(config) ? RIGHT_NOW_PAGE_ID : config.activeTabId;
  const index = getQuickAccessPageStripIds(config).indexOf(pageId);
  const previous = lastRenderedQuickAccessPage;
  lastRenderedQuickAccessPage = { id: pageId, index };
  if (isReorganizeMode || !container.children.length) return;

  if (previous && previous.id !== pageId) {
    animateEnter(container.children, { direction: index >= previous.index ? 1 : -1 });
    return;
  }
  // The first time real tiles appear, let them rise in once.
  if (!quickAccessEntrancePlayed && Object.keys(state.STATES || {}).length > 0) {
    quickAccessEntrancePlayed = true;
    animateEnter(container.children, { direction: 0 });
  }
}

function renderQuickControls() {
  try {
    ensureEntityCacheScope();
    const container = document.getElementById('quick-controls');
    if (!container) {
      console.error('[UI] Quick controls container not found');
      return;
    }

    const config = ensureQuickAccessConfig();
    renderQuickAccessTabs(config);

    const showingRightNow = isRightNowPageShowing(config);
    // The Right now page changes under the person as things switch on and off, so its tiles come
    // and go gently: measured before anything moves (the summary above can change height too).
    const layoutBefore =
      showingRightNow && lastRenderedQuickAccessPage?.id === RIGHT_NOW_PAGE_ID
        ? captureLayout(container)
        : null;
    const favorites = showingRightNow ? getRightNowEntityIds() : getActiveQuickAccessEntityIds();
    syncRightNowSummary(container, showingRightNow);
    syncDynamicPageBanner(
      container,
      getActiveQuickAccessTab(config),
      showingRightNow,
      favorites.length
    );
    // One recorder request for every chart on the page. The per-tile fetches issued while the
    // tiles mount then join this in-flight request instead of each sending their own.
    prefetchQuickAccessSensorHistory(favorites);
    // A reconnect can replace either end of a keyboard move. Focus can be on the
    // destination, even while a different tile is picked up.
    const focusedTile =
      isReorganizeMode && lastRenderedQuickAccessPage?.id === config.activeTabId
        ? document.activeElement?.closest('#quick-controls .control-item')
        : null;
    const focusedControl = focusedTile && tileControlSelector(document.activeElement);
    const desiredNodes = [];
    const existingNodesById = new Map();
    container.querySelectorAll('.control-item[data-entity-id]').forEach((node) => {
      if (!node || !node.dataset?.entityId || isLeaving(node)) return;
      if (!existingNodesById.has(node.dataset.entityId)) {
        existingNodesById.set(node.dataset.entityId, node);
      }
    });

    // Iterate through ALL favorited entity IDs (not just those in STATES)
    // This ensures unavailable entities are still shown with an error state
    favorites.forEach((entityId) => {
      // Comparison graphs are tiles backed by config, not by an entity, so they must be handled
      // before the STATES lookup — otherwise they resolve to nothing and render as unavailable.
      if (isComparisonGraphId(entityId)) {
        const graph = getComparisonGraphById(entityId);
        const existingGraphNode = existingNodesById.get(entityId);
        const graphSignature = graph ? getComparisonGraphSignature(graph) : 'graph|missing';

        if (existingGraphNode && existingGraphNode.dataset.renderSignature === graphSignature) {
          // Re-attempt the history fetch (throttled) — the first one may have run before the
          // WebSocket was connected.
          hydrateComparisonGraphTile(existingGraphNode, entityId, { renderNow: false });
          desiredNodes.push(existingGraphNode);
          existingNodesById.delete(entityId);
          return;
        }

        desiredNodes.push(createComparisonGraphTile(entityId));
        return;
      }

      const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
      const entity = state.STATES[resolvedEntityId];
      emitUiDebug('quick_access.render_tile', {
        requestedEntityId: entityId,
        resolvedEntityId,
        entityFound: !!entity,
        state: entity?.state || null,
        domain: resolvedEntityId.includes('.') ? resolvedEntityId.split('.')[0] : null,
      });

      const renderedEntityId = entity ? resolvedEntityId : entityId;
      const existingNode = existingNodesById.get(renderedEntityId);
      const nextSignature = entity
        ? getControlRenderSignature(entity)
        : getUnavailableControlSignature(entityId);

      if (
        existingNode &&
        existingNode.dataset.renderSignature === nextSignature &&
        (entity
          ? updateExistingQuickAccessControl(existingNode, entity, { context: 'quick-access' })
          : updateExistingUnavailableControl(existingNode, entityId))
      ) {
        desiredNodes.push(existingNode);
        existingNodesById.delete(renderedEntityId);
        return;
      }

      if (entity) {
        // Entity exists in STATES - render normally
        const control = createControlElement(entity, { context: 'quick-access' });
        control.dataset.renderSignature = nextSignature;
        desiredNodes.push(control);
      } else {
        // Entity does not exist in STATES - render unavailable state
        const control = createUnavailableElement(entityId);
        control.dataset.renderSignature = nextSignature;
        desiredNodes.push(control);
      }
    });

    desiredNodes.forEach((node, index) => {
      const currentAtIndex = container.children[index];
      if (currentAtIndex !== node) {
        container.insertBefore(node, currentAtIndex || null);
      }
    });

    const kept = new Set(desiredNodes);
    Array.from(container.children).forEach((removed) => {
      // A tile still fading out of the Right now page takes itself away when it is done, unless
      // the page is left before then.
      if (kept.has(removed) || (isLeaving(removed) && showingRightNow)) return;
      // Released while it is still on the page: Chromium keeps a loaded <img> that had its source
      // cleared after it was detached, and with it the whole tile (about a hundred nodes) for every
      // page switch.
      releaseTile(removed);
      container.removeChild(removed);
    });
    camera.pruneCameraPreviews?.();

    if (isReorganizeMode) {
      if (lastRenderedQuickAccessPage?.id !== config.activeTabId) setPickedUpTile(null);
      else if (pickedUpTile && !pickedUpTile.isConnected) {
        // Pinning or changing a tile's options can replace it without changing the page.
        setPickedUpTile(
          desiredNodes.find((node) => node.dataset.entityId === pickedUpTile.dataset.entityId) ||
            null
        );
      }
      container.classList.add('reorganize-mode');
      addRemoveButtons();
      if (focusedTile && document.activeElement === document.body) {
        const tile = desiredNodes.find(
          (node) => node.dataset.entityId === focusedTile.dataset.entityId
        );
        if (tile) {
          const control = focusedControl && tile.querySelector(focusedControl);
          focusQuickAccessTile(tile, control && !control.disabled ? control : undefined);
        }
      }
    }
    // After insertion, so the grid's real column count is known.
    applyComparisonGraphSpans(container);
    animateLayoutChange(container, layoutBefore);
    playQuickAccessPageMotion(container, config);
    setupQuickAccessGridKeyboardNavigation();
    syncQuickAccessRovingTabIndex();
    refreshVisibleEntityCache();
  } catch (error) {
    console.error('[UI] Error rendering quick controls:', error, error.stack);
  }
}

function createDesktopPinControlElement(entity) {
  try {
    const resolvedEntity = getEntityForDisplay(entity);
    if (!resolvedEntity?.entity_id) {
      return document.createElement('div');
    }
    const supportProfile = getDesktopPinSupportProfile(resolvedEntity);

    switch (supportProfile.family) {
      case 'light':
        return createDesktopPinLightControlElement(resolvedEntity);
      case 'climate':
        return createDesktopPinClimateControlElement(resolvedEntity);
      case 'fan':
        return createDesktopPinFanControlElement(resolvedEntity);
      case 'cover':
        return createDesktopPinCoverControlElement(resolvedEntity);
      case 'media':
        return createDesktopPinMediaControlElement(resolvedEntity);
      case 'camera':
        return createDesktopPinCameraControlElement(resolvedEntity);
      case 'timer':
        return createDesktopPinTimerControlElement(resolvedEntity);
      case 'sensor':
        return createDesktopPinSensorControlElement(resolvedEntity);
      case 'scene':
        return createDesktopPinSceneControlElement(resolvedEntity);
      case 'toggle':
        return createDesktopPinToggleEntityControlElement(resolvedEntity);
      case 'action':
        return createDesktopPinActionControlElement(resolvedEntity);
      case 'numeric':
        return createDesktopPinNumericControlElement(resolvedEntity);
      case 'enum':
        return createDesktopPinEnumControlElement(resolvedEntity);
      case 'presence':
        return createDesktopPinPresenceControlElement(resolvedEntity);
      case 'weather':
        return createDesktopPinWeatherControlElement(resolvedEntity);
      case 'vacuum':
        return createDesktopPinVacuumControlElement(resolvedEntity);
      default:
        return document.createElement('div');
    }
  } catch (error) {
    console.error('Error creating desktop pin control element:', error);
    return document.createElement('div');
  }
}

function isDesktopPinUnavailableState(entity) {
  const normalizedState =
    typeof entity?.state === 'string' ? entity.state.trim().toLowerCase() : '';
  if (normalizedState === 'unavailable') {
    return true;
  }

  if (normalizedState !== 'unknown') {
    return false;
  }

  const domain = getEntityDomain(entity?.entity_id);
  const supportProfile = getDesktopPinSupportProfile(entity || '');
  return (
    domain !== 'scene' &&
    domain !== 'script' &&
    supportProfile.family !== 'action' &&
    supportProfile.family !== 'presence'
  );
}

function getDesktopPinFallbackDescriptor(
  entityId,
  entity,
  {
    hasSnapshot = false,
    waitingMessage = t('Waiting for live Home Assistant data...'),
    connectionIssue = '',
  } = {}
) {
  const customName = entityId ? state.CONFIG?.customEntityNames?.[entityId] : '';
  const fallbackName =
    customName ||
    (entityId && entityId.includes('.') ? entityId.split('.')[1].replace(/_/g, ' ') : '') ||
    t('Pinned tile');
  const label = entity ? utils.getEntityDisplayName(entity) : fallbackName;
  const normalizedConnectionIssue =
    typeof connectionIssue === 'string' ? connectionIssue.trim() : '';
  const supportProfile = getDesktopPinSupportProfile(entity || entityId);

  if (!entityId) {
    return {
      state: 'no-entity',
      label: t('Pinned tile'),
      kicker: t('Pin setup'),
      title: t('No entity selected'),
      detail: t('Choose an entity in the main widget and pin it again.'),
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (normalizedConnectionIssue) {
    return {
      state: 'disconnected',
      label,
      kicker: t('Connection issue'),
      title: t('Home Assistant unavailable'),
      detail: normalizedConnectionIssue,
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (!supportProfile.supported) {
    return {
      state: 'unsupported',
      label,
      kicker: t('Unsupported'),
      title: t('Desktop pin not supported yet'),
      // The shared support profile's reason is English-only; with an entity ID the only one it
      // gives is the missing domain profile, so the fallback words that one itself.
      detail: t('The “{{domain}}” domain does not have a desktop-pin profile yet.', {
        domain: supportProfile.domain || 'unknown',
      }),
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (!entity) {
    if (hasSnapshot) {
      return {
        state: 'missing',
        label,
        kicker: t('Missing entity'),
        title: t('Pinned entity not found'),
        detail: t(
          'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
        ),
        showFocusMain: true,
        canOpen: false,
      };
    }

    return {
      state: 'waiting',
      label,
      kicker: t('Connecting'),
      title: t('Waiting for first live update'),
      detail: waitingMessage,
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (isDesktopPinUnavailableState(entity)) {
    return {
      state: 'unavailable',
      label,
      kicker: t('Unavailable'),
      // The kicker already says "Unavailable"; the name and one plain sentence fit a small pin.
      title: label,
      detail: t("Home Assistant can't reach it right now."),
      showFocusMain: true,
      canOpen: false,
    };
  }

  return null;
}

function syncDesktopPinFallbackActions({ showFocusMain = false } = {}) {
  const focusBtn = document.getElementById('desktop-pin-focus-btn');
  if (focusBtn) {
    focusBtn.disabled = !showFocusMain;
    focusBtn.setAttribute('aria-disabled', showFocusMain ? 'false' : 'true');
  }

  const focusActions = document.getElementById('desktop-pin-empty-actions');
  if (focusActions) {
    focusActions.classList.toggle('hidden', !showFocusMain);
  }
}

function renderDesktopPinFallbackSurface(emptyState, fallback) {
  if (!emptyState || !fallback) return;
  emptyState.dataset.state = fallback.state;

  const kicker = emptyState.querySelector('#desktop-pin-empty-kicker');
  const title = emptyState.querySelector('#desktop-pin-empty-title');
  const copy = emptyState.querySelector('#desktop-pin-empty-copy');

  if (kicker) kicker.textContent = fallback.kicker;
  if (title) title.textContent = fallback.title;
  if (copy) {
    copy.textContent = fallback.detail;
    // Small pins clamp the detail to a few lines; hovering still shows all of it.
    copy.title = fallback.detail;
  }

  emptyState.classList.remove('hidden');
}

function renderDesktopPinTileInto({
  containerId,
  emptyStateId,
  labelId,
  entityId,
  entity,
  interactive = true,
  emptyMessage = t('Waiting for live Home Assistant data...'),
  hasSnapshot = false,
  connectionIssue = '',
}) {
  const container = document.getElementById(containerId);
  const emptyState = document.getElementById(emptyStateId);
  const label = labelId ? document.getElementById(labelId) : null;
  if (!container || !emptyState) return;

  const setContentVisibility = (isHidden) => {
    container.classList.toggle('hidden', isHidden);
    if (isHidden) {
      container.setAttribute('aria-hidden', 'true');
      return;
    }
    container.removeAttribute('aria-hidden');
  };

  const fallback = getDesktopPinFallbackDescriptor(entityId, entity, {
    hasSnapshot,
    waitingMessage: emptyMessage,
    connectionIssue,
  });

  const existingControl = entity?.entity_id
    ? container.querySelector(`.control-item[data-entity-id="${entity.entity_id}"]`)
    : null;

  if (label) {
    if (fallback?.label) {
      label.textContent = fallback.label;
    } else {
      const liveEntity = entity || state.STATES?.[entityId];
      label.textContent = liveEntity
        ? utils.getEntityDisplayName(liveEntity)
        : entityId || t('Pinned tile');
    }
  }

  const previousCamera = container.querySelector('.desktop-pin-camera-control');
  if (fallback) {
    if (previousCamera) camera.disposeCameraPreview?.(previousCamera);
    container.innerHTML = '';
    setContentVisibility(true);
    renderDesktopPinFallbackSurface(emptyState, fallback);
    syncDesktopPinFallbackActions({
      showFocusMain: fallback.showFocusMain && interactive,
    });
    return;
  }

  setContentVisibility(false);
  emptyState.classList.add('hidden');
  delete emptyState.dataset.state;
  syncDesktopPinFallbackActions({
    showFocusMain: false,
  });
  const localeKey = getDesktopPinLocaleKey();
  if (
    existingControl &&
    existingControl.dataset.localeKey === localeKey &&
    updateExistingDesktopPinPanelControl(existingControl, entity)
  ) {
    fitDesktopPinRows(container);
    return;
  }
  if (previousCamera) camera.disposeCameraPreview?.(previousCamera);
  container.innerHTML = '';
  const control = createDesktopPinControlElement(entity);
  control.dataset.localeKey = localeKey;
  if (interactive) {
    control.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      Promise.resolve(
        window?.electronAPI?.requestDesktopPinAction?.(entity.entity_id, 'show-context-menu')
      ).catch((error) => {
        console.error('Error opening desktop pin menu:', error);
      });
    });
  } else {
    control.style.pointerEvents = 'none';
  }
  container.appendChild(control);
  if (interactive && control.classList.contains('desktop-pin-camera-control')) {
    mountDesktopPinCamera(control, entity);
  }
  fitDesktopPinRows(container);
}

let desktopPinLocaleMessages = null;
let desktopPinLocaleKey = '';

// Pins update in place, which keeps static labels; a different catalog must rebuild the tile.
function getDesktopPinLocaleKey() {
  const { activeLocale, messages } = getLocaleState();
  if (messages !== desktopPinLocaleMessages) {
    desktopPinLocaleMessages = messages;
    desktopPinLocaleKey = `${activeLocale}|${Object.keys(messages || {}).length}`;
  }
  return desktopPinLocaleKey;
}

function renderDesktopStrip(strip, options) {
  const container = document.getElementById('desktop-pin-content');
  if (!container) return;
  document.getElementById('desktop-pin-empty')?.classList.add('hidden');
  container.classList.remove('hidden');
  container.removeAttribute('aria-hidden');
  container.dataset.strip = strip.orientation;
  // Keep buttons in place across live readings so a press or keyboard focus survives a refresh.
  dialogs.renderKeepingFocus(container, () => {
    const buttons = new Map(
      Array.from(container.children, (child) => [child.dataset.entityId, child])
    );
    strip.entityIds.forEach((id, index) => {
      let button = buttons.get(id);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'strip-tile';
        button.dataset.entityId = id;
        button.dataset.focusKey = id;
        button.innerHTML =
          '<span class="strip-icon" aria-hidden="true"></span><span class="strip-name"></span><strong></strong>';
        button.addEventListener('click', () => {
          if (button.getAttribute('aria-disabled') === 'true' || container.hasAttribute('inert'))
            return;
          window.electronAPI
            .requestDesktopPinAction(id, 'strip-primary')
            .catch((error) => console.error('Desktop strip action failed', error));
        });
      }
      buttons.delete(id);
      if (container.children[index] !== button)
        container.insertBefore(button, container.children[index] || null);
      const entity = state.STATES?.[id];
      const fallback = getDesktopPinFallbackDescriptor(id, entity, options);
      const name = fallback?.label || utils.getEntityDisplayName(entity);
      const timer = !fallback && desktopPinSupport.isTimerLikeEntity(entity);
      button.toggleAttribute('data-strip-timer', timer);
      const reading = fallback
        ? fallback.kicker
        : timer
          ? getDesktopPinTimerDisplay(entity)
          : utils.getEntityDisplayState(entity);
      button.dataset.pinTextSize = getDesktopPinTextSize(id);
      button.dataset.pinNameSize = getDesktopPinNameSize(id);
      button.dataset.status = fallback?.state || entity.state;
      button.setAttribute('aria-disabled', String(!!fallback));
      button.title = [name, reading, fallback?.detail].filter(Boolean).join(' — ');
      button.querySelector('.strip-name').textContent = name;
      button.querySelector('strong').textContent = reading;
      const icon = button.querySelector('.strip-icon');
      icon.hidden = !entity || !isDesktopPinIconShown(id);
      if (!icon.hidden) renderEntityIcon(icon, entity);
    });
    buttons.forEach((button) => button.remove());
  });
}

function renderDesktopPinnedTile(entityId, entity = null, options = {}) {
  applyDesktopPinAppearanceOptions(entityId);
  renderDesktopPinTileInto({
    containerId: 'desktop-pin-content',
    emptyStateId: 'desktop-pin-empty',
    labelId: null,
    entityId,
    entity,
    interactive: true,
    hasSnapshot: !!options?.hasSnapshot,
    connectionIssue: options?.connectionIssue || '',
  });
}

function getRenderedDesktopPinTile() {
  const container = document.getElementById('desktop-pin-content');
  if (!container || container.classList.contains('hidden')) return null;
  return container.querySelector('.control-item[data-entity-id]');
}

/**
 * Tick cadence for a desktop pin window. Timers and playing media are drawn from the
 * clock rather than from entity updates, so they need a local tick to stay live.
 */
function getDesktopPinTickTargets(entityId = '') {
  const tile = getRenderedDesktopPinTile();
  const resolvedEntityId = tile?.dataset?.entityId || entityId;
  const entity = resolvedEntityId ? state.STATES?.[resolvedEntityId] : null;

  const hasTimer =
    (!!entity && !!tile?.classList.contains('desktop-pin-timer-control')) ||
    !!document.querySelector('[data-strip-timer]');
  const mediaEntity =
    entity && tile?.classList.contains('desktop-pin-media-control') && entity.state === 'playing'
      ? entity
      : null;

  return {
    timeVisible: false,
    hasVisibleTimers: hasTimer,
    mediaEntity,
    hasLiveDisplays: hasTimer || !!mediaEntity,
  };
}

/**
 * Repaints the clock-derived parts of a pinned tile without rebuilding it, so
 * countdowns and media progress keep moving between entity updates.
 */
function updateDesktopPinLiveDisplays() {
  try {
    document.querySelectorAll('[data-strip-timer]').forEach((button) => {
      const timer = state.STATES?.[button.dataset.entityId];
      if (timer) button.querySelector('strong').textContent = getDesktopPinTimerDisplay(timer);
    });
    const tile = getRenderedDesktopPinTile();
    if (!tile) return;

    const entity = state.STATES?.[tile.dataset.entityId];
    if (!entity) return;

    if (tile.classList.contains('desktop-pin-timer-control')) {
      updateExistingDesktopPinTimerControl(tile, entity);
      return;
    }

    if (tile.classList.contains('desktop-pin-media-control')) {
      applyDesktopPinMediaVisualState(tile, getDesktopPinMediaValue(entity));
    }
  } catch (error) {
    console.error('Error updating desktop pin live displays:', error);
  }
}

function handleDesktopPinActionRequest({ entityId, action, payload = {}, requestId = null } = {}) {
  const sendResponse = (response) => respondToDesktopPinActionRequest(requestId, response);

  try {
    const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
    if (action === 'snooze-alert') {
      if (!resolvedEntityId) {
        sendResponse({ success: false, error: { message: t('Entity is not available') } });
        return;
      }
      alertSnooze.snooze(resolvedEntityId, payload?.durationMs);
      const targetEntity = state.STATES?.[resolvedEntityId];
      const name = targetEntity ? utils.getEntityDisplayName(targetEntity) : resolvedEntityId;
      dialogs.showToast(t('Snoozed alerts for {{name}} for 1 hour', { name }), 'info', 3000);
      sendResponse({ success: true });
      return;
    }
    const entity = state.STATES?.[resolvedEntityId];
    if (!entity) {
      sendResponse({
        success: false,
        error: { message: t('Entity is not available') },
      });
      return;
    }
    const supportProfile = getDesktopPinSupportProfile(entity);

    switch (action) {
      case 'strip-primary':
        if (!hasLiveState(resolvedEntityId) || !describeEntity(entity).available) break;
        if (describeEntity(entity).click === 'none') openEntityActivityTimeline(entity);
        else executeEntityPrimaryAction(entity, { source: 'desktop-strip' });
        break;
      case 'strip-controls':
        if (!openEntityControls(entity)) openEntityActivityTimeline(entity);
        break;
      case 'service-call': {
        const domain =
          typeof payload?.domain === 'string' && payload.domain.trim()
            ? payload.domain.trim()
            : getEntityDomain(entity.entity_id);
        const serviceName = typeof payload?.service === 'string' ? payload.service.trim() : '';
        const serviceData =
          payload?.serviceData && typeof payload.serviceData === 'object'
            ? payload.serviceData
            : {};

        if (!domain || !serviceName) {
          sendResponse({
            success: false,
            error: { message: t('Invalid service call request') },
          });
          return;
        }

        websocket
          .callService(domain, serviceName, {
            ...serviceData,
            entity_id: resolvedEntityId,
          })
          .then((result) => {
            sendResponse(normalizeDesktopPinActionResult(result));
          })
          .catch((error) => {
            handleServiceError(error, utils.getEntityDisplayName(entity));
            sendResponse({
              success: false,
              error: serializeDesktopPinActionError(error, `${domain}.${serviceName} failed`),
            });
          });
        return;
      }
      case 'entity-action': {
        // A pop-up alert card's button (src/alert-popup-windows.cjs). Only the main process asks
        // this, with an action the card was given when it opened; a pin's own requests cannot.
        const entityAction = typeof payload?.action === 'string' ? payload.action : '';
        runEntityAction(entity, entityAction).then((outcome) => {
          if (outcome.ok) {
            sendResponse({ success: true });
            return;
          }
          sendResponse({
            success: false,
            error: outcome.sent
              ? serializeDesktopPinActionError(outcome.error, `${entityAction} failed`)
              : { message: t('Entity is not available') },
          });
        });
        return;
      }
      case 'toggle':
        toggleEntity(entity);
        break;
      case 'trigger':
        if (supportProfile.family === 'action') runEntityAction(entity, 'trigger');
        break;
      case 'set-value':
        if (supportProfile.family === 'numeric') {
          runEntityAction(entity, 'set_value', Number(payload?.value));
        }
        break;
      case 'previous-option':
        if (supportProfile.family === 'enum') {
          queueDesktopPinEnumSelection(entity, 'previous');
        }
        break;
      case 'next-option':
        if (supportProfile.family === 'enum') {
          queueDesktopPinEnumSelection(entity, 'next');
        }
        break;
      case 'vacuum-primary':
        if (supportProfile.family === 'vacuum') {
          runDesktopPinVacuumAction(entity, getDesktopPinVacuumActionConfig(entity).primary);
        }
        break;
      case 'vacuum-secondary':
        if (supportProfile.family === 'vacuum') {
          runDesktopPinVacuumAction(entity, getDesktopPinVacuumActionConfig(entity).secondary);
        }
        break;
      case 'open-details':
        if (supportProfile.family === 'camera') {
          camera.openCamera(resolvedEntityId);
        } else if (supportProfile.family === 'sensor') {
          showSensorDetails(entity);
        } else if (supportProfile.family === 'light') {
          showBrightnessSlider(entity);
        } else if (supportProfile.family === 'climate') {
          showClimateControls(entity);
        } else if (supportProfile.family === 'fan') {
          showFanControls(entity);
        } else if (supportProfile.family === 'cover') {
          showCoverControls(entity);
        } else if (supportProfile.family === 'media') {
          showMediaDetail(entity);
        }
        break;
      case 'focus-main':
        // Focusing is handled by the main process before this event reaches the renderer.
        break;
      default:
        break;
    }
    sendResponse({ success: true });
  } catch (error) {
    console.error('Error handling desktop pin action request:', error);
    sendResponse({
      success: false,
      error: serializeDesktopPinActionError(error),
    });
  }
}

function createControlElement(entity, options = {}) {
  try {
    const renderContext = options.context || 'default';
    const isQuickAccessContext = renderContext === 'quick-access';

    entity = getEntityForDisplay(entity);
    if (!entity) {
      return document.createElement('div');
    }

    const div = document.createElement('div');
    div.className = 'control-item';
    div.dataset.entityId = entity.entity_id;
    applyQuickAccessTileActiveState(div, entity);
    applyQuickAccessTileAccessibility(div, entity);
    if (!isQuickAccessContext) {
      div.tabIndex = 0;
      div.addEventListener('keydown', (event) => {
        if (
          (event.target !== div && !event.target.classList.contains('tile-primary-button')) ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey
        )
          return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        // One press, one action, however long the key is held.
        if (event.repeat || shouldBlockInteraction(div)) return;
        const liveEntity = state.STATES?.[entity.entity_id] || entity;
        if (event.shiftKey) openEntityControls(liveEntity);
        else executeEntityPrimaryAction(liveEntity, { source: 'primary-card-keyboard' });
      });
    }
    if (isQuickAccessContext && isQuickAccessTileValueSizeApplicable(entity)) {
      div.dataset.valueSize = getQuickAccessTileValueSize(entity.entity_id);
    }
    if (isQuickAccessContext) applyQuickAccessTileColor(div, entity.entity_id);
    div.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (div.dataset.desktopPin === 'true') {
        Promise.resolve(
          window?.electronAPI?.requestDesktopPinAction?.(entity.entity_id, 'show-context-menu')
        ).catch((error) => {
          console.error('Error opening desktop pin menu:', error);
        });
        return;
      }
      const supportInfo = getDesktopPinSupportInfo(entity);
      const rightNowContext = isRightNowPageShowing()
        ? { onRightNowPage: true, isAlarm: classifyRightNowEntity(entity) === 'alarms' }
        : {};
      const liveEntity = state.STATES?.[entity.entity_id] || entity;
      const rawEditId = liveEntity?.attributes?.id;
      const haEditId =
        typeof rawEditId === 'string'
          ? rawEditId.trim()
          : typeof rawEditId === 'number' && Number.isFinite(rawEditId)
            ? String(rawEditId)
            : '';
      const deepLinkContext = haEditId ? { haEditId } : {};
      Promise.resolve(
        getRendererHost().showEntityContextMenu?.(
          entity.entity_id,
          {
            ...supportInfo,
            ...rightNowContext,
            ...deepLinkContext,
            ...(isQuickAccessContext ? { stripCandidates: getActiveQuickAccessEntityIds() } : {}),
          },
          getTileMovePages(div)
        )
      ).catch((error) => {
        console.error('Error opening entity tile menu:', error);
      });
    });
    emitUiDebug('quick_access.create_control', {
      entityId: entity.entity_id,
      state: entity.state,
      domain: entity.entity_id.split('.')[0],
      attributes: {
        brightness: entity?.attributes?.brightness ?? null,
        percentage: entity?.attributes?.percentage ?? null,
      },
    });

    // Per-entity column span (default 2 for media, 1 otherwise)
    const span = getTileSpan(entity);
    div.dataset.span = String(span);
    try {
      div.style.gridColumn = `span ${span}`;
    } catch {
      /* no-op */
    }

    // Check if sensor is a timer (has finishes_at, end_time, finish_time, or duration attribute)
    // Google Kitchen Timer and other timer sensors might use different attribute names or have timestamp as state
    const isTimerSensor = isTimerLikeSensorEntity(entity);
    const isTimer = entity.entity_id.startsWith('timer.') || isTimerSensor;
    const domain = getEntityDomain(entity.entity_id);
    const { click } = describeEntity(entity);
    const cameraPreviewRefresh =
      isQuickAccessContext && domain === 'camera'
        ? getQuickAccessCameraPreviewRefresh(entity.entity_id)
        : 'off';
    const hasCameraPreview = cameraPreviewRefresh !== 'off';
    const hasLiveCameraPreview = cameraPreviewRefresh === 'live';

    // Handle different entity types (matching main branch)
    if (domain === 'camera') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, {
            source: 'quick-access-click',
            sourceElement: div,
          });
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (domain === 'sensor' && !isTimerSensor) {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('{{name}}: {{state}}', {
        name: utils.getEntityDisplayName(entity),
        state: utils.getEntityDisplayState(entity),
      });
    } else if (isTimer) {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (entity.entity_id.startsWith('light.')) {
      setupLightControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for brightness control'));
    } else if (entity.entity_id.startsWith('climate.')) {
      setupClimateControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for temperature control'));
    } else if (entity.entity_id.startsWith('fan.')) {
      setupFanControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for speed control'));
    } else if (entity.entity_id.startsWith('cover.')) {
      setupCoverControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for position control'));
    } else if (entity.entity_id.startsWith('media_player.')) {
      div.title = t('Click to play/pause, hold for controls');
    } else if (domain === 'todo') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(state.STATES?.[entity.entity_id] || entity, {
            source: 'quick-access-click',
          });
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
      void fetchTodoItems(entity.entity_id).catch(() => {});
    } else if (domain === 'calendar') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(state.STATES?.[entity.entity_id] || entity, {
            source: 'quick-access-click',
          });
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (
      entity.entity_id.startsWith('button.') ||
      entity.entity_id.startsWith('input_button.')
    ) {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('Click to press {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (click === 'dialog') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div)) openEntityControls(entity);
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (click === 'hint') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          dialogs.showToast(
            getAlarmPanelHint(state.STATES?.[entity.entity_id] || entity),
            'info',
            4000
          );
      };
      div.title = getAlarmPanelHint(entity);
    } else if (click === 'toggle' || click === 'activate') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (TIMELINE_CLICK_DOMAINS.has(domain)) {
      div.dataset.timelineClickable = 'true';
      div.onclick = () => {
        if (!shouldBlockInteraction(div)) {
          openEntityActivityTimeline(state.STATES?.[entity.entity_id] || entity);
        }
      };
      div.title = t('Click to view activity for {{name}}', {
        name: utils.getEntityDisplayName(entity),
      });
    } else {
      div.title = t('{{name}}: {{state}}', {
        name: utils.getEntityDisplayName(entity),
        state: utils.getEntityDisplayState(entity),
      });
    }

    const name = utils.escapeHtml(utils.getEntityDisplayName(entity));
    // Not `state`: that is the shared state module, which the click handlers above read.
    const stateLabel = utils.escapeHtml(utils.getEntityDisplayState(entity));

    let stateDisplay = '';
    if (domain === 'sensor' && !isTimerSensor) {
      const sensorDisplay = isQuickAccessContext ? getQuickAccessSensorDisplayParts(entity) : null;

      if (sensorDisplay) {
        div.classList.add('sensor-entity', 'sensor-numeric-entity');
        div.title = t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(entity),
          state: sensorDisplay.text,
        });
        const sensorLabel = escapeHtmlAttribute(sensorDisplay.text);
        stateDisplay = `
        <div class="control-state control-sensor-readout" aria-label="${sensorLabel}">
          <span class="control-sensor-value" dir="auto">${utils.escapeHtml(sensorDisplay.value)}</span>
          ${sensorDisplay.unit ? `<span class="control-sensor-unit">${utils.escapeHtml(sensorDisplay.unit)}</span>` : ''}
        </div>
      `;
      } else {
        div.classList.add('sensor-entity');
        stateDisplay = `<div class="control-state">${stateLabel}</div>`;
      }
    } else if (isTimer) {
      const timerDisplay = utils.escapeHtml(
        utils.getTimerDisplay ? utils.getTimerDisplay(entity) : stateLabel
      );
      stateDisplay = `<div class="control-state timer-countdown">${timerDisplay}</div>`;
    } else if (['light', 'cover', 'fan', 'lock'].includes(domain)) {
      stateDisplay = `<div class="control-state">${utils.escapeHtml(getDeviceTileStateText(entity))}</div>`;
    } else if (entity.entity_id.startsWith('climate.')) {
      stateDisplay = `<div class="control-state">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>`;
    } else if (entity.entity_id.startsWith('media_player.')) {
      // Media player state will be handled in setupMediaPlayerControls
      stateDisplay = '';
    } else if (domain === 'todo') {
      div.classList.add('todo-entity');
      stateDisplay = renderTodoTileStateMarkup(entity);
    } else if (domain === 'calendar') {
      div.classList.add('calendar-entity');
      stateDisplay = renderCalendarTileStateMarkup(entity);
    } else if (!hasCameraPreview) {
      const stateText = getQuickAccessTileStateText(entity);
      if (stateText) {
        stateDisplay = `<div class="control-state">${utils.escapeHtml(stateText)}</div>`;
      }
    }

    // Special layout for timer entities
    if (isTimer) {
      div.innerHTML = `
        <div class="control-icon timer-icon"></div>
        <div class="control-info timer-layout">
          <div class="control-name">${name}</div>
          ${stateDisplay}
        </div>
      `;
      div.classList.add('timer-entity');
      div.setAttribute('data-state', entity.state);
    } else if (entity.entity_id.startsWith('media_player.')) {
      // Media player layout will be handled in setupMediaPlayerControls
      div.innerHTML = `
        <div class="control-icon"></div>
        <div class="control-info">
          <div class="control-name">${name}</div>
          ${stateDisplay}
        </div>
      `;
      div.classList.add('media-player-entity');
    } else if (hasCameraPreview) {
      div.innerHTML = `
        <div class="camera-tile-visual" aria-hidden="true">
          <video class="camera-tile-preview-video" muted autoplay playsinline></video>
          <img class="camera-tile-preview-image" data-camera-buffer-active="true" data-camera-buffer-loaded="false" alt="" decoding="async">
          <img class="camera-tile-preview-image" data-camera-buffer-active="false" data-camera-buffer-loaded="false" alt="" decoding="async">
          <div class="camera-tile-fallback">
            <div class="control-icon"></div>
          </div>
          <div class="camera-tile-scrim"></div>
        </div>
        <div class="camera-tile-preview-badge" aria-hidden="true">
          <span class="camera-tile-preview-dot"></span>
          <span class="camera-tile-preview-badge-label">${utils.escapeHtml(hasLiveCameraPreview ? t('Live') : t('Snapshot'))}</span>
        </div>
        <div class="camera-tile-copy">
          <div class="control-name">${name}</div>
          <div class="control-state camera-tile-preview-status">${utils.escapeHtml(t(hasLiveCameraPreview ? 'Starting live stream...' : 'Loading snapshot...'))}</div>
        </div>
      `;
      div.classList.add('camera-entity', 'camera-preview-tile');
      div.dataset.cameraPreviewRefresh = cameraPreviewRefresh;
    } else {
      div.innerHTML = `
        <div class="control-icon"></div>
        <div class="control-info">
          <div class="control-name">${name}</div>
          ${stateDisplay}
        </div>
      `;
    }

    div.querySelectorAll('.control-icon').forEach((iconEl) => renderEntityIcon(iconEl, entity));

    if (['light', 'climate', 'fan', 'cover', 'media_player'].includes(domain)) {
      // Sibling native buttons expose both actions without nesting a button inside role=button.
      const primary = document.createElement('button');
      primary.type = 'button';
      primary.className = 'tile-primary-button';
      primary.tabIndex = isQuickAccessContext ? -1 : 0;
      div.appendChild(primary);
      const details = document.createElement('button');
      details.type = 'button';
      details.className = 'tile-details-button';
      details.title = t('Controls');
      details.appendChild(createLineIcon('sliders-horizontal'));
      details.setAttribute(
        'aria-label',
        t('Controls for {{name}}', { name: utils.getEntityDisplayName(entity) })
      );
      // A details click must never start the tile's hold timer or primary action.
      [
        'pointerdown',
        'pointerup',
        'mousedown',
        'mouseup',
        'touchstart',
        'touchend',
        'keydown',
        'keyup',
      ].forEach((type) => {
        details.addEventListener(type, (event) => event.stopPropagation());
      });
      details.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!shouldBlockInteraction(div)) openEntityControls(entity);
      });
      div.appendChild(details);
      if (isQuickAccessContext) {
        bindQuickAdjust(div, {
          blocked: () => isReorganizeMode,
          run: runEntityAction,
          flush: entityActions.flush,
          view: getEntityForDisplay,
        });
      }
      applyQuickAccessTileAccessibility(div, entity);
    }

    // Setup special controls after HTML is set
    if (entity.entity_id.startsWith('media_player.')) {
      setupMediaPlayerControls(div, entity);
      // Auto-fit removed - long lines end in a CSS ellipsis and carry the full text as a tooltip
    }
    if (isQuickAccessContext && div.classList.contains('sensor-numeric-entity')) {
      mountSensorTileChart(div, entity);
      observeSensorTileValueFit(div);
    }
    if (hasCameraPreview) {
      camera.mountCameraPreview(div, entity.entity_id, cameraPreviewRefresh);
    }

    applyQuickAccessTileAccessibility(div, entity);

    if (!isQuickAccessContext && !div.querySelector('.tile-primary-button')) div.tabIndex = 0;

    return div;
  } catch (error) {
    console.error('Error creating control element:', error);
    return document.createElement('div');
  }
}

/**
 * Create an unavailable entity element for favorited entities that no longer exist
 * @param {string} entityId - The entity ID that is unavailable
 * @returns {HTMLElement} - The unavailable entity element
 */
function createUnavailableElement(entityId) {
  try {
    const div = document.createElement('div');
    div.className = 'control-item unavailable-entity';
    div.dataset.entityId = entityId;
    div.dataset.span = '1';
    div.style.gridColumn = 'span 1';

    // Get custom name if available, otherwise use entity ID
    const customName = state.CONFIG.customEntityNames?.[entityId];
    const objectId = entityId.includes('.') ? entityId.split('.')[1] : entityId;
    const displayName = customName || objectId.replace(/_/g, ' ');
    applyQuickAccessTileAccessibility(div, {
      entity_id: entityId,
      attributes: { friendly_name: displayName },
    });

    div.innerHTML = `
      <div class="control-icon unavailable-icon" data-icon-kind="line">${lineIconMarkup('triangle-alert')}</div>
      <div class="control-info">
        <div class="control-name">${utils.escapeHtml(displayName)}</div>
        <div class="control-state unavailable-state"></div>
      </div>
    `;

    applyUnavailableRepairAffordance(div, entityId, displayName);
    div.addEventListener('click', () => {
      if (isReorganizeMode || !canRepairUnavailableEntities()) return;
      openEntityRepairModal(entityId);
    });
    emitUiDebug('quick_access.create_unavailable', { entityId });

    return div;
  } catch (error) {
    console.error('Error creating unavailable element:', error);
    return document.createElement('div');
  }
}

// A tile that opens controls has an instruction for its tooltip. The name leads it, so a name the
// tile cuts short (it stops at two lines) can still be read in full. The instruction goes through
// the existing '{{name}}: {{state}}' string as its `state`, on purpose: it is already translated in
// every language pack, so a new string would leave each pack to catch up. Keep the placeholder
// names, which the packs spell out.
function getControlTileTitle(entity, hint) {
  return t('{{name}}: {{state}}', { name: utils.getEntityDisplayName(entity), state: hint });
}

function applyQuickAccessTileAccessibility(div, entity) {
  if (!div || !entity?.entity_id) return;
  const readOnly = isQuickAccessTileReadOnly(entity, div);
  // The stylesheet keeps a tile that does nothing from looking pressable (no pointer, no hover
  // lift, no press shrink).
  if (readOnly) div.dataset.readonly = 'true';
  else delete div.dataset.readonly;
  applyQuickAccessDeviceActions(div, utils.getEntityDisplayName(entity));
}

// The same actions on first draw and after Done, using the name and state on the tile now.
function applyQuickAccessDeviceActions(div, name) {
  const primary = div.querySelector('.tile-primary-button');
  const readOnly = div.dataset.readonly === 'true';
  div.setAttribute('role', primary || readOnly ? 'group' : 'button');
  div.setAttribute('aria-label', name);
  if (primary) {
    div.removeAttribute('tabindex');
    div.removeAttribute('aria-keyshortcuts');
    primary.setAttribute('aria-label', name);
    primary.setAttribute('aria-keyshortcuts', 'Enter Space Shift+Enter');
    div
      .querySelector('.tile-details-button')
      ?.setAttribute('aria-label', t('Controls for {{name}}', { name }));
  } else {
    div.setAttribute('tabindex', '-1');
    // Only tiles with a Controls button advertise Shift+Enter.
    if (readOnly) div.removeAttribute('aria-keyshortcuts');
    else div.setAttribute('aria-keyshortcuts', 'Enter Space');
  }
  linkTileStateReadout(div);
}

function linkTileStateReadout(div) {
  // A missing tile's accessible name already says whether it can be repaired. After Done,
  // don't also announce its visible repair prompt as a device state.
  const readout = div.querySelector('.control-state:not(.unavailable-state)');
  const described = div.querySelector('.tile-primary-button') || div;
  if (!readout) {
    described.removeAttribute('aria-describedby');
    return;
  }
  if (!tileStateReadoutIds.has(div)) {
    tileStateReadoutCount += 1;
    tileStateReadoutIds.set(div, `tile-state-${tileStateReadoutCount}`);
  }
  readout.id = tileStateReadoutIds.get(div);
  described.setAttribute('aria-describedby', readout.id);
}

function updateExistingUnavailableControl(div, entityId) {
  if (!div || !div.classList.contains('unavailable-entity')) return false;
  const customName = state.CONFIG.customEntityNames?.[entityId];
  const objectId = entityId.includes('.') ? entityId.split('.')[1] : entityId;
  const displayName = customName || objectId.replace(/_/g, ' ');
  div.dataset.entityId = entityId;
  const name = div.querySelector('.control-name');
  if (name) name.textContent = displayName;
  applyUnavailableRepairAffordance(div, entityId, displayName);
  return true;
}

/**
 * Whether an unavailable tile can offer the repair picker.
 *
 * The picker lists replacements out of `state.STATES`, so it is only useful once Home Assistant
 * has actually delivered its entities. While the connection is down (or has not completed its
 * first `get_states` yet) every favorite renders as unavailable, and advertising "Click to repair"
 * on all of them would only open a dialog saying there is nothing to pick.
 *
 * @returns {boolean}
 */
function canRepairUnavailableEntities() {
  return Object.keys(state.STATES || {}).length > 0;
}

/**
 * Apply the unavailable tile's label, tooltip, and accessible name, gated on whether repair is
 * currently possible. Shared by the create and reuse paths so a tile rendered while disconnected
 * picks up the repair affordance as soon as entities arrive.
 *
 * @param {HTMLElement} div - The unavailable tile element.
 * @param {string} entityId - The unavailable entity ID.
 * @param {string} displayName - The name shown on the tile.
 */
function applyUnavailableRepairAffordance(div, entityId, displayName) {
  const repairable = canRepairUnavailableEntities();
  div.classList.toggle('repairable', repairable);
  const unavailableState = div.querySelector('.unavailable-state');
  if (unavailableState) {
    unavailableState.textContent = repairable ? t('Click to repair') : t('Unavailable');
  }
  div.setAttribute(
    'aria-label',
    repairable
      ? t('{{name}} is unavailable. Click to choose its replacement.', { name: displayName })
      : t('{{name}} is unavailable.', { name: displayName })
  );
  div.title = repairable
    ? t('Entity {{entityId}} is unavailable. Click to repair it.', { entityId })
    : t(
        'Entity {{entityId}} is unavailable. It may have been deleted or renamed in Home Assistant.',
        {
          entityId,
        }
      );
}

// Says a list has nothing to show, to screen readers as well as on screen. The words go into a
// live region that has been in the page since the list was first drawn: one inserted together with
// its text is announced unreliably, and a search would insert a new one each time it found
// nothing. The drawn copy is hidden from them so nothing is read twice. An empty message clears it.
function setEntityListEmpty(list, message = '') {
  let region = list.parentElement.querySelector(':scope > .entity-selector-status');
  if (!region) {
    region = document.createElement('div');
    region.className = 'entity-selector-status sr-only';
    region.setAttribute('role', 'status');
    list.after(region);
  }
  // The same words again (another letter typed, still nothing found) are not said again.
  if (region.textContent !== message) region.textContent = message;
  if (!message) return;
  const empty = document.createElement('p');
  empty.className = 'entity-selector-empty';
  empty.setAttribute('aria-hidden', 'true');
  empty.textContent = message;
  list.appendChild(empty);
}

/**
 * Offer to repair an entity that is gone from Home Assistant, from somewhere other than its tile
 * (the Omarchy bar's panel). Nothing to repair against until Home Assistant has delivered its
 * entities, the same condition the tile itself waits for.
 */
function openUnavailableEntityRepair(entityId) {
  if (!canRepairUnavailableEntities()) return;
  openEntityRepairModal(entityId);
}

// Rows the repair picker draws, and how long it waits after typing before it searches. The same
// numbers as Manage Quick Access, which pages 50 at a time and waits 150 ms.
const REPAIR_PICKER_MAX_ROWS = 50;
const REPAIR_PICKER_SEARCH_DELAY_MS = 150;

function openEntityRepairModal(staleEntityId) {
  if (typeof staleEntityId !== 'string' || !staleEntityId.trim()) return;

  // Teardown rather than a user-facing dismissal: the dialog is rebuilt from scratch on every
  // open, so a leftover instance detaches immediately instead of animating out alongside (and
  // under the same id as) its replacement.
  document.getElementById('entity-repair-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'entity-repair-modal';
  modal.className = 'modal';
  modal.setAttribute('aria-labelledby', 'entity-repair-title');

  const content = document.createElement('div');
  content.className = 'modal-content';
  const header = document.createElement('div');
  header.className = 'modal-header';
  const title = document.createElement('h2');
  title.id = 'entity-repair-title';
  title.textContent = t('Repair unavailable entity');
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'close-btn';
  closeButton.setAttribute('aria-label', t('Close'));
  closeButton.textContent = '×';
  header.append(title, closeButton);

  const body = document.createElement('div');
  body.className = 'modal-body';
  const explanation = document.createElement('p');
  explanation.className = 'modal-lead';
  explanation.textContent = t(
    'Choose the entity that replaces {{entityId}}. Favorites, pages, pins, hotkeys, alerts, graphs, and saved display settings will all be updated.',
    { entityId: staleEntityId }
  );
  const searchGroup = document.createElement('div');
  searchGroup.className = 'form-group';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'form-control';
  search.spellcheck = false;
  search.placeholder = t('Search replacement entities...');
  search.setAttribute('aria-label', t('Search replacement entities'));
  searchGroup.appendChild(search);
  const list = document.createElement('div');
  list.className = 'entity-selector-list';
  body.append(explanation, searchGroup, list);
  content.append(header, body);
  modal.appendChild(content);
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);

  let repairInFlight = false;
  const close = () => {
    if (repairInFlight) return;
    void dialogs.closeDialog(modal, { remove: true });
  };

  const persistReplacement = async (replacementEntityId) => {
    repairInFlight = true;
    const reenable = dialogs.disableControlsKeepingFocus(modal.querySelectorAll('button, input'));
    try {
      await persistAuthoritativeEntityIdReplacement(staleEntityId, replacementEntityId);
      renderActiveTab();
      renderPrimaryCards();
      updateWeatherFromHA();
      updateMediaTile();
      dialogs.showToast(
        t('Replaced {{oldEntityId}} with {{newEntityId}}', {
          oldEntityId: staleEntityId,
          newEntityId: replacementEntityId,
        }),
        'success',
        4000
      );
      repairInFlight = false;
      close();
    } catch (error) {
      repairInFlight = false;
      reenable();
      showConfigPersistenceError(error);
    }
  };

  // Every entity in the home can be a replacement, and the dialog used to build a row for each one on
  // every keystroke, sorting by a name it worked out afresh at each comparison. The names are worked
  // out once, the list shows the first rows, and a search runs once typing pauses.
  const staleDomain = staleEntityId.split('.')[0];
  const replacements = Object.values(state.STATES || {})
    .filter((entity) => entity?.entity_id && entity.entity_id !== staleEntityId)
    .map((entity) => {
      const name = utils.getEntityDisplayName(entity);
      return {
        entity,
        name,
        sameDomain: entity.entity_id.startsWith(`${staleDomain}.`),
      };
    })
    .sort((left, right) => {
      if (left.sameDomain !== right.sameDomain) return left.sameDomain ? -1 : 1;
      return compareNames(left.name, right.name);
    });

  const renderCandidates = () => {
    const query = search.value.trim();
    const matches = query
      ? filterEntityRows(
          replacements,
          query,
          (candidate) => candidate.name,
          (candidate) => candidate.entity.entity_id
        )
      : replacements;

    list.replaceChildren();
    setEntityListEmpty(list, matches.length ? '' : t('No matching replacement entities found.'));
    if (!matches.length) return;

    matches.slice(0, REPAIR_PICKER_MAX_ROWS).forEach(({ entity, name: displayName }) => {
      const item = document.createElement('div');
      item.className = 'entity-item';
      const main = document.createElement('div');
      main.className = 'entity-item-main';
      const info = document.createElement('div');
      info.className = 'entity-item-info';
      const name = document.createElement('span');
      name.className = 'entity-name';
      name.textContent = displayName;
      const id = document.createElement('span');
      id.className = 'entity-id';
      id.textContent = entity.entity_id;
      info.append(name, id);
      main.appendChild(info);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'entity-selector-btn add';
      button.dataset.entityId = entity.entity_id;
      button.textContent = t('Use');
      // A column of identical "Use" buttons says nothing; the entity's name does.
      button.setAttribute(
        'aria-label',
        t('Use {{name}}', { name: utils.getEntityDisplayName(entity) })
      );
      button.addEventListener('click', () => {
        void persistReplacement(entity.entity_id);
      });
      item.append(main, button);
      list.appendChild(item);
    });

    if (matches.length > REPAIR_PICKER_MAX_ROWS) {
      const more = document.createElement('p');
      more.className = 'entity-selector-empty';
      more.setAttribute('role', 'status');
      more.textContent = t(
        'Showing the first {{shown}} of {{count}} entities. Type to narrow them.',
        {
          shown: formatNumber(REPAIR_PICKER_MAX_ROWS),
          count: formatNumber(matches.length),
        }
      );
      list.appendChild(more);
    }
  };

  let searchTimer = null;
  closeButton.addEventListener('click', close);
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderCandidates, REPAIR_PICKER_SEARCH_DELAY_MS);
  });
  renderCandidates();
  // The search is the first thing to do here; without it focus would start on the close button.
  dialogs.openDialog(modal, {
    display: null,
    initialFocus: search,
    describedBy: explanation,
    dismiss: close,
  });
}

function updateExistingQuickAccessControl(div, entity, options = {}) {
  const renderContext = options.context || 'default';
  const isQuickAccessContext = renderContext === 'quick-access';
  const displayEntity = getEntityForDisplay(entity);
  if (!div || !displayEntity?.entity_id || div.dataset.desktopPin === 'true') return false;

  applyQuickAccessTileActiveState(div, displayEntity);
  applyQuickAccessTileColor(div, displayEntity.entity_id, isQuickAccessContext);

  if (displayEntity.entity_id.startsWith('media_player.')) {
    return updateExistingMediaPlayerControl(div, displayEntity);
  }

  const span = getTileSpan(displayEntity);
  div.dataset.entityId = displayEntity.entity_id;
  div.dataset.span = String(span);
  div.style.gridColumn = `span ${span}`;
  if (isQuickAccessContext && isQuickAccessTileValueSizeApplicable(displayEntity)) {
    div.dataset.valueSize = getQuickAccessTileValueSize(displayEntity.entity_id);
  } else {
    delete div.dataset.valueSize;
  }
  if (isQuickAccessContext) {
    applyQuickAccessTileAccessibility(div, displayEntity);
    syncQuickAdjust(div);
  }

  const isTimerSensor = isTimerLikeSensorEntity(displayEntity);
  const isTimer = displayEntity.entity_id.startsWith('timer.') || isTimerSensor;
  const domain = getEntityDomain(displayEntity.entity_id);
  const icon = div.querySelector('.control-icon');
  if (icon) renderEntityIcon(icon, displayEntity);

  const name = div.querySelector('.control-name');
  if (name) name.textContent = utils.getEntityDisplayName(displayEntity);

  const stateEl = div.querySelector('.control-state');
  if (domain === 'sensor' && !isTimerSensor) {
    const sensorDisplay = isQuickAccessContext
      ? getQuickAccessSensorDisplayParts(displayEntity)
      : null;
    div.classList.add('sensor-entity');
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        showSensorDetails(state.STATES?.[displayEntity.entity_id] || displayEntity);
    };
    div.title = sensorDisplay
      ? t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(displayEntity),
          state: sensorDisplay.text,
        })
      : t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(displayEntity),
          state: utils.getEntityDisplayState(displayEntity),
        });
    if (sensorDisplay) {
      div.classList.add('sensor-numeric-entity');
      if (stateEl) stateEl.setAttribute('aria-label', sensorDisplay.text);
      const value = div.querySelector('.control-sensor-value');
      const unit = div.querySelector('.control-sensor-unit');
      const readout = div.querySelector('.control-sensor-readout');
      // A reading that did not change keeps its fit: measuring it again costs a layout.
      const needsFit =
        value?.textContent !== sensorDisplay.value ||
        (unit && unit.textContent !== sensorDisplay.unit) ||
        readout?.dataset.fitSize !== (div.dataset.valueSize || '');
      if (value) value.textContent = sensorDisplay.value;
      if (unit) unit.textContent = sensorDisplay.unit;
      if (needsFit) fitSensorTileValue(readout);
      appendLiveSensorHistoryValue(displayEntity);
      const cachedHistory = sensorHistoryCache.get(displayEntity.entity_id);
      renderSensorTileChart(div, displayEntity, cachedHistory?.series || []);
    } else if (stateEl) {
      div.classList.remove('sensor-numeric-entity');
      delete div.dataset.chartType;
      div.querySelector('.control-sensor-sparkline')?.remove();
      div.querySelector('.control-sensor-gauge')?.remove();
      stateEl.textContent = utils.getEntityDisplayState(displayEntity);
    }
    return true;
  }

  if (isTimer) {
    div.classList.add('timer-entity');
    div.dataset.state = displayEntity.state;
    div.title = t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (stateEl)
      stateEl.textContent = utils.getTimerDisplay
        ? utils.getTimerDisplay(displayEntity)
        : utils.getEntityDisplayState(displayEntity);
    return true;
  }

  if (['light', 'cover', 'fan', 'lock'].includes(domain)) {
    // A tile without a state line is redrawn with one.
    if (!stateEl) return false;
    stateEl.textContent = getDeviceTileStateText(displayEntity);
  }

  if (displayEntity.entity_id.startsWith('light.')) {
    div.title = getControlTileTitle(
      displayEntity,
      t('Click to toggle, hold for brightness control')
    );
    return true;
  }

  if (displayEntity.entity_id.startsWith('climate.')) {
    div.title = getControlTileTitle(
      displayEntity,
      t('Click to toggle, hold for temperature control')
    );
    if (stateEl) stateEl.textContent = utils.getEntityDisplayState(displayEntity);
    return true;
  }

  if (displayEntity.entity_id.startsWith('fan.')) {
    div.title = getControlTileTitle(displayEntity, t('Click to toggle, hold for speed control'));
    return true;
  }

  if (displayEntity.entity_id.startsWith('cover.')) {
    div.title = getControlTileTitle(displayEntity, t('Click to toggle, hold for position control'));
    return true;
  }

  if (displayEntity.entity_id.startsWith('camera.')) {
    const cameraPreviewRefresh = isQuickAccessContext
      ? getQuickAccessCameraPreviewRefresh(displayEntity.entity_id)
      : 'off';
    const expectsPreview = cameraPreviewRefresh !== 'off';
    if (expectsPreview !== div.classList.contains('camera-preview-tile')) return false;
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        executeEntityPrimaryAction(displayEntity, {
          source: 'quick-access-click',
          sourceElement: div,
        });
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (expectsPreview) {
      camera.mountCameraPreview(div, displayEntity.entity_id, cameraPreviewRefresh);
    } else {
      setQuickAccessTileStateLine(div, getQuickAccessTileStateText(displayEntity));
    }
    return true;
  }

  if (domain === 'todo') {
    div.classList.add('todo-entity');
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        executeEntityPrimaryAction(state.STATES?.[displayEntity.entity_id] || displayEntity, {
          source: 'quick-access-click',
        });
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (stateEl) stateEl.textContent = getTodoTileCountLabel(displayEntity);
    void fetchTodoItems(displayEntity.entity_id).catch(() => {});
    return true;
  }

  if (domain === 'calendar') {
    div.classList.add('calendar-entity');
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        executeEntityPrimaryAction(state.STATES?.[displayEntity.entity_id] || displayEntity, {
          source: 'quick-access-click',
        });
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (stateEl) stateEl.innerHTML = getCalendarNextEventMarkup(displayEntity);
    return true;
  }

  setQuickAccessTileStateLine(div, getQuickAccessTileStateText(displayEntity));
  const liveEntity = () => state.STATES?.[displayEntity.entity_id] || displayEntity;
  const { click } = describeEntity(displayEntity);
  if (click === 'dialog') {
    div.onclick = () => {
      if (!shouldBlockInteraction(div)) openEntityControls(liveEntity());
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    return true;
  }
  if (click === 'hint') {
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        dialogs.showToast(getAlarmPanelHint(liveEntity()), 'info', 4000);
    };
    div.title = getAlarmPanelHint(displayEntity);
    return true;
  }
  if (click !== 'toggle' && click !== 'activate') {
    if (TIMELINE_CLICK_DOMAINS.has(domain)) {
      div.dataset.timelineClickable = 'true';
      div.onclick = () => {
        if (!shouldBlockInteraction(div)) openEntityActivityTimeline(liveEntity());
      };
      div.title = t('Click to view activity for {{name}}', {
        name: utils.getEntityDisplayName(displayEntity),
      });
      return true;
    }
    delete div.dataset.timelineClickable;
    div.onclick = null;
    div.title = t('{{name}}: {{state}}', {
      name: utils.getEntityDisplayName(displayEntity),
      state: utils.getEntityDisplayState(displayEntity),
    });
    return true;
  }
  delete div.dataset.timelineClickable;
  div.onclick = () => {
    if (!shouldBlockInteraction(div))
      executeEntityPrimaryAction(liveEntity(), { source: 'quick-access-click' });
  };
  div.title =
    displayEntity.entity_id.startsWith('button.') ||
    displayEntity.entity_id.startsWith('input_button.')
      ? t('Click to press {{name}}', { name: utils.getEntityDisplayName(displayEntity) })
      : t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
  return true;
}

// A reading that dropped out for a moment (unknown, unavailable) is still a number sensor: its
// unit or state class says so, and its history is what the person opening it wants to see.
function hasSensorHistory(entity) {
  if (isFiniteNumericSensorState(entity)) return true;
  if (entity?.state !== 'unavailable' && entity?.state !== 'unknown') return false;
  const attributes = entity.attributes || {};
  return (
    !!attributes.unit_of_measurement ||
    ['measurement', 'total', 'total_increasing'].includes(attributes.state_class)
  );
}

function showSensorDetails(entity) {
  try {
    if (entity?.entity_id && hasSensorHistory(entity)) {
      const display = getQuickAccessSensorDisplayParts(entity);
      let unsubscribe = () => {};
      let announceTimerToClear = () => {};
      const modal = createEntityDetailModal({
        className: 'sensor-detail-modal',
        title: utils.getEntityDisplayName(entity),
        entity,
        onClose: () => {
          unsubscribe();
          announceTimerToClear();
        },
      });
      const body = modal.querySelector('.modal-body');
      if (!body) return;

      const summary = document.createElement('div');
      summary.className = 'sensor-detail-summary';

      const icon = document.createElement('div');
      icon.className = 'sensor-detail-icon';
      renderEntityIcon(icon, entity);

      const readout = document.createElement('div');
      readout.className = 'sensor-detail-readout';

      const value = document.createElement('span');
      value.className = 'sensor-detail-value';
      value.textContent = display?.value || utils.getEntityDisplayState(entity);
      readout.appendChild(value);

      if (display?.unit) {
        const unit = document.createElement('span');
        unit.className = 'sensor-detail-unit';
        unit.textContent = display.unit;
        readout.appendChild(unit);
      }

      summary.appendChild(icon);
      summary.appendChild(readout);
      body.appendChild(summary);

      // Once Home Assistant removes the entity, show it as unavailable, not the opening reading.
      let removed = false;
      // A sensor that reports every second would have a screen reader reading all day, so what is
      // spoken is a line apart from the readout, and it changes at most once in a few seconds.
      const announcer = document.createElement('div');
      announcer.className = 'sr-only';
      announcer.setAttribute('role', 'status');
      summary.appendChild(announcer);
      let announcedAt = 0;
      let announceTimer = null;
      let pendingAnnouncement = '';
      const announceReading = (text) => {
        pendingAnnouncement = text;
        if (announceTimer) return;
        const wait = Math.max(0, announcedAt + SENSOR_ANNOUNCE_INTERVAL_MS - Date.now());
        announceTimer = setTimeout(() => {
          announceTimer = null;
          announcedAt = Date.now();
          announcer.textContent = pendingAnnouncement;
        }, wait);
      };
      const refreshSummary = () => {
        const current = removed
          ? { ...entity, state: 'unavailable' }
          : state.STATES?.[entity.entity_id] || entity;
        const parts = isEntityAvailable(current) ? getQuickAccessSensorDisplayParts(current) : null;
        const text = parts?.text || utils.getEntityDisplayState(current);
        announceReading(text);
        value.textContent = parts?.value ?? text;
        let unit = readout.querySelector('.sensor-detail-unit');
        if (parts?.unit) {
          if (!unit) {
            unit = document.createElement('span');
            unit.className = 'sensor-detail-unit';
            readout.appendChild(unit);
          }
          unit.textContent = parts.unit;
        } else unit?.remove();
        renderEntityIcon(icon, current);
        modal.querySelector('h2').textContent = utils.getEntityDisplayName(current);
        showUnavailableDialogState(modal, current);
      };
      announceTimerToClear = () => clearTimeout(announceTimer);
      unsubscribe = followDeviceDialog(modal, entity, (next) => {
        removed = !next;
        refreshSummary();
      });
      refreshSummary();

      mountSensorHistoryDetail({
        body,
        modal,
        entity,
        websocket,
        normalize: normalizeSensorHistoryResponse,
        render: renderSensorDetailSparkline,
      });
      return;
    }

    dialogs.showToast(
      t('{{name}}: {{state}}', {
        name: utils.getEntityDisplayName(entity),
        state: utils.getEntityDisplayState(entity),
      }),
      'info',
      3000
    );
  } catch (error) {
    console.error('Error showing sensor details:', error);
  }
}

// Pop-ups whose controls act on a device with one keypress (a cover, a light, a fan) or whose
// sliders hold off live updates while focused start on their heading, so a stray key cannot move a
// garage door and the first update from Home Assistant still lands. Tab reaches the first control.
function startOnHeading(modal, focusSelector = null) {
  return () => {
    const requested = focusSelector && modal.querySelector(focusSelector);
    if (requested) return requested;
    const heading = modal.querySelector('.modal-header h1, .modal-header h2, .modal-header h3');
    if (heading) heading.tabIndex = -1;
    return heading;
  };
}

// Opens one of the entity pop-ups through the shared dialog helper. The pop-up's heading names it,
// and focus starts on its first control rather than on the header's Close button; content added
// after this call can name a better first stop with `data-initial-focus`.
function activateAccessibleDialogModal(
  modal,
  { titleIdPrefix = 'dialog-title', dismiss, initialFocus, replaces = null, entityId = '' } = {}
) {
  if (!modal) return;
  // openEntityControls finds the open dialog for an entity by this tag, so a dialog that is rebuilt
  // in place (it gains a control) must carry it too, or asking for the entity again would open a
  // second dialog beside the rebuilt one.
  if (entityId) modal.dataset.dialogEntityId = entityId;
  dialogModalIdCounter += 1;
  const titleElement = modal.querySelector('h1, h2, h3');
  if (titleElement && !titleElement.id) {
    titleElement.id = `${titleIdPrefix}-${dialogModalIdCounter}`;
  }
  dialogs.openDialog(modal, {
    display: null,
    labelledBy: titleElement || undefined,
    initialFocus,
    dismiss,
    replaces,
  });
  // A dialog rebuilt in place (the entity gained a control) opens where the old one was scrolled.
  const scrolled = replaces?.querySelector('.modal-body')?.scrollTop;
  const body = modal.querySelector('.modal-body');
  if (scrolled && body) body.scrollTop = scrolled;
}

// Connection loss and a new snapshot matter even when the device's state string is unchanged.
// Keep those changes with the dialog's existing live updates and stop both subscriptions together.
function followDeviceDialog(
  modal,
  entity,
  refresh,
  { cancelPending, services = false, isMember } = {}
) {
  const id = entity.entity_id;
  const heading = startOnHeading(modal);
  const updateConnection = () => {
    if (!hasLiveState(id)) {
      cancelPending?.();
      // A disabled slider drops focus to the page. Put it somewhere safe before disabling it,
      // without taking it from a palette or another dialog that may be above this one.
      const active = document.activeElement;
      if (
        modal.contains(active) &&
        active.closest('.modal-body, .modal-footer') &&
        !active.closest('.btn-neutral, [data-unavailable-keep], a')
      ) {
        heading()?.focus({ preventScroll: true });
      }
    }
    showDeviceConnection(modal, id, heading);
  };
  updateConnection();
  const stopConnection = subscribeDeviceConnection((change) => {
    if (change.entityId && change.entityId !== id && !isMember?.(change.entityId)) return;
    if (change.services && !services) return;
    if (!modal.isConnected || modal.classList.contains('modal-closing')) return;
    updateConnection();
    refresh?.(state.STATES?.[id], { connectionChanged: true });
  });
  const stopEntity =
    refresh &&
    state.subscribeEntity(id, (next) => {
      if (!next || next.state === 'unavailable') cancelPending?.();
      refresh(next);
    });
  return () => {
    stopConnection();
    stopEntity?.();
  };
}

/**
 * An entity Home Assistant reports as unavailable keeps its pop-up (so its name and last values
 * stay readable) but says so up front and disables the controls, instead of showing "Off" and
 * sliders that would only fail. Dialogs that follow live state call this again after each update,
 * so the note and disabled controls also clear when the entity comes back.
 */
function showUnavailableDialogState(modal, entity) {
  if (!modal) return;
  const unavailable = entity?.state === 'unavailable';
  const offline = !hasLiveState(entity?.entity_id);
  if (!unavailable) {
    modal.classList.remove('entity-unavailable');
    modal.querySelector('.dialog-unavailable-note')?.remove();
  }
  if (!unavailable && !offline) {
    // Only re-enable what this disabled; controls a device can't use stay disabled.
    modal.querySelectorAll('[data-unavailable-disabled]').forEach((control) => {
      control.disabled = false;
      delete control.dataset.unavailableDisabled;
    });
    return;
  }
  const body = modal.querySelector('.modal-body');
  if (!body) return;
  if (unavailable && !modal.classList.contains('entity-unavailable')) {
    modal.classList.add('entity-unavailable');
    const note = document.createElement('div');
    note.className = 'dialog-unavailable-note';
    note.setAttribute('role', 'status');
    note.innerHTML = `
    <span class="dialog-unavailable-note-icon" aria-hidden="true">${lineIconMarkup('wifi-off')}</span>
    <span class="dialog-unavailable-note-text">
      <strong>${utils.escapeHtml(t('{{name}} is unavailable.', { name: utils.getEntityDisplayName(entity) }))}</strong>
      <span>${utils.escapeHtml(t("Home Assistant can't reach it right now. Try again once it's back."))}</span>
    </span>`;
    body.prepend(note);
  }
  // A sensor's history and the dialog's way out stay usable. Keep the last reported readout
  // visible during an outage, including when it was an on/off device without a slider.
  const controls = [
    ...modal.querySelectorAll(
      '.modal-body :is(input, button, select, textarea), .modal-footer button'
    ),
  ].filter(
    (control) => !control.disabled && !control.closest('[data-unavailable-keep], .btn-neutral')
  );
  controls.forEach((control) => {
    control.dataset.unavailableDisabled = 'true';
  });
  dialogs.disableControlsKeepingFocus(controls);
  if (!unavailable) return;
  modal
    .querySelectorAll('#brightness-value-large, #fan-speed-value, #cover-position-value')
    .forEach((value) => {
      value.textContent = t('Unavailable');
    });
}

// What a dialog shows for an entity Home Assistant has dropped: the snapshot it opened with,
// marked unavailable, so the dialog dims and disables its controls (showUnavailableDialogState)
// instead of keeping live-looking ones that would only fail.
function getDialogEntity(nextEntity, openedEntity) {
  if (nextEntity) return nextEntity;
  return {
    ...openedEntity,
    state: 'unavailable',
    attributes: {
      friendly_name: openedEntity.attributes?.friendly_name,
      supported_features: openedEntity.attributes?.supported_features,
    },
  };
}

// A selector that finds the control that has focus again in a dialog built to replace this one.
function getDialogFocusSelector(modal) {
  const focused = modal.contains(document.activeElement) ? document.activeElement : null;
  if (!focused) return null;
  if (focused.id) return `#${focused.id}`;
  const group = focused.closest?.('[data-chip-group]')?.dataset.chipGroup;
  for (const attribute of ['data-preset', 'data-speed', 'data-action', 'data-color', 'data-mode']) {
    const value = focused.getAttribute(attribute);
    if (value === null) continue;
    const selector = `[${attribute}="${value.replace(/["\\]/g, '\\$&')}"]`;
    return group ? `[data-chip-group="${group}"] ${selector}` : selector;
  }
  return null;
}

// A pending edit holds off live updates only on its own connection. A late answer must not
// hold back fresh readings or finish a newer edit that is using the same control.
function trackDeviceCommands() {
  let session = deviceSession();
  let count = 0;
  return {
    get pending() {
      return session === deviceSession() && count > 0;
    },
    begin() {
      const started = deviceSession();
      if (session !== started) {
        session = started;
        count = 0;
      }
      count += 1;
      return () => {
        if (started !== deviceSession()) return false;
        count -= 1;
        return true;
      };
    },
  };
}

// Whether a slider's thumb is held. A live update must not move the thumb from under the pointer,
// but focus is the wrong test: a range input keeps focus after a drag, so the value the device
// settled on was never shown. `onRelease` is where the dialog catches up once the pointer lets go.
function trackSliderGrip(slider, onRelease) {
  let held = null;
  if (!slider) return () => false;
  slider.addEventListener('pointerdown', () => {
    held = deviceSession();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach((type) =>
    slider.addEventListener(type, () => {
      held = null;
      onRelease?.();
    })
  );
  return () => held === deviceSession();
}

// `beforeClose` lets a dialog with work in flight finish it before the user's close takes effect
// (the comparison graph editor saves as it goes). Closing programmatically skips the wait.
function createEntityDetailModal({
  className,
  title,
  entity = null,
  onClose = null,
  beforeClose = null,
}) {
  ensureEntityCacheScope();
  const modal = document.createElement('div');
  modal.className = `modal ${className}`;
  modal.innerHTML = `
    <div class="modal-content entity-detail-modal-content">
      <div class="modal-header">
        <h2></h2>
        <button class="close-btn" type="button" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
      </div>
      <div class="modal-body"></div>
    </div>
  `;
  const titleEl = modal.querySelector('h2');
  if (titleEl) titleEl.textContent = title;

  let closing = false;
  const closeModal = () => {
    if (closing) return;
    closing = true;
    entityDetailClosers.delete(closeModal);
    onClose?.();
    void dialogs.closeDialog(modal, { remove: true });
  };
  entityDetailClosers.add(closeModal);
  entityDetailModalClosers.set(modal, closeModal);
  const requestClose = async () => {
    if (closing) return;
    if (beforeClose) await beforeClose();
    closeModal();
  };
  const closeBtn = modal.querySelector('.close-btn');
  if (closeBtn) closeBtn.onclick = requestClose;
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);
  if (entity) attachOpenInHomeAssistantHeaderButton(modal, entity);
  activateAccessibleDialogModal(modal, {
    titleIdPrefix: 'entity-detail-title',
    dismiss: requestClose,
  });
  return modal;
}

// An input_select's options are the user's own words ("Movie night"), so they are shown as written.
// One that is also a state Home Assistant names ("home", "not_home") takes that name in the user's
// language, as the readout does.
function getHelperOptionLabel(option) {
  const key = String(option).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(utils.HA_STATE_NAMES || {}, key)
    ? utils.getLocalizedStateName(option)
    : option;
}

function showHelperControls(entity) {
  let unsubscribe = null;
  let closed = false;
  const commands = trackDeviceCommands();
  const modal = createEntityDetailModal({
    className: 'helper-controls-modal',
    title: utils.getEntityDisplayName(entity),
    entity,
    onClose: () => {
      closed = true;
      unsubscribe?.();
    },
  });
  const body = modal.querySelector('.modal-body');
  const domain = getEntityDomain(entity.entity_id);
  const live = () => state.STATES?.[entity.entity_id];
  const form = document.createElement('form');
  const readout = document.createElement('p');
  readout.className = 'modal-lead helper-controls-readout';
  readout.setAttribute('role', 'status');
  body.append(readout, form);
  let input = null;
  let timeInput = null;
  let rangeHint = null;
  const fieldKind = getHelperFieldKind(entity);
  if (domain !== 'vacuum') {
    const group = document.createElement('div');
    group.className = 'form-group';
    input = document.createElement(fieldKind === 'select' ? 'select' : 'input');
    input.id = `helper-controls-${entity.entity_id}`;
    input.className = 'form-control';
    // The dialog's title is the entity's name already, so the field is named without repeating it
    // above itself.
    input.setAttribute('aria-label', utils.getEntityDisplayName(entity));
    if (input.tagName === 'INPUT') {
      input.type =
        fieldKind === 'text'
          ? 'text'
          : fieldKind === 'datetime'
            ? 'date'
            : fieldKind === 'number'
              ? 'number'
              : fieldKind;
    }
    if (fieldKind === 'text') input.autocomplete = 'off';
    group.append(input);
    if (fieldKind === 'datetime') {
      // One field each for the date and the time, side by side.
      timeInput = document.createElement('input');
      timeInput.type = 'time';
      timeInput.id = `${input.id}-time`;
      timeInput.className = 'form-control';
      timeInput.setAttribute(
        'aria-label',
        t('{{name}} time', { name: utils.getEntityDisplayName(entity) })
      );
      input.setAttribute(
        'aria-label',
        t('{{name}} date', { name: utils.getEntityDisplayName(entity) })
      );
      group.classList.add('helper-datetime-group');
      group.append(timeInput);
    }
    if (fieldKind === 'number' || fieldKind === 'text') {
      rangeHint = document.createElement('div');
      rangeHint.className = 'form-help';
      rangeHint.id = `${input.id}-range`;
      rangeHint.hidden = true;
      input.setAttribute('aria-describedby', rangeHint.id);
      group.append(rangeHint);
    }
    form.append(group);
  }
  // The actions sit in a footer, like the other dialogs', which is also where a toast docks.
  const actions = document.createElement('div');
  actions.className = 'modal-footer entity-detail-actions';
  modal.querySelector('.modal-content')?.append(actions);
  const refresh = () => {
    const current = live();
    const available = isEntityAvailable(current);
    const writable = available && hasLiveState(entity.entity_id) && hasLiveServices();
    readout.textContent = available
      ? utils.getEntityDisplayState(current)
      : t('Entity is unavailable');
    // A number with a unit says it with the unit, which the field cannot: the shared state
    // formatter gives the value its step's decimals and its unit.
    const unit = current?.attributes?.unit_of_measurement;
    if (input) {
      input.disabled = !writable || commands.pending;
      if (timeInput) timeInput.disabled = !writable || commands.pending;
      if (input.tagName === 'SELECT') {
        const options = current?.attributes?.options || [];
        const selected = document.activeElement === input ? input.value : current?.state;
        input.replaceChildren(
          ...options.map((value) => new Option(getHelperOptionLabel(value), value))
        );
        input.value = options.includes(selected) ? selected : current?.state || '';
      } else if (fieldKind === 'text') {
        const attributes = current?.attributes || {};
        // A password-mode text is typed hidden, like the alarm code.
        input.type = attributes.mode === 'password' ? 'password' : 'text';
        for (const [attr, property] of [
          ['min', 'minlength'],
          ['max', 'maxlength'],
        ]) {
          const length = Number(attributes[attr]);
          if (
            attributes[attr] != null &&
            Number.isInteger(length) &&
            length >= 0 &&
            (attr === 'min' || length > 0)
          )
            input.setAttribute(property, String(length));
          else input.removeAttribute(property);
        }
        if (typeof attributes.pattern === 'string' && attributes.pattern)
          input.setAttribute('pattern', attributes.pattern);
        else input.removeAttribute('pattern');
        if (document.activeElement !== input)
          input.value = ['unknown', 'unavailable'].includes(current?.state)
            ? ''
            : (current?.state ?? '');
        const min = Number(attributes.min);
        const max = Number(attributes.max);
        const hasBounds =
          attributes.min != null &&
          attributes.max != null &&
          Number.isFinite(min) &&
          Number.isFinite(max) &&
          max > 0;
        rangeHint.hidden = !hasBounds;
        rangeHint.textContent = hasBounds
          ? t('{{min}} to {{max}} characters', { min: formatNumber(min), max: formatNumber(max) })
          : '';
      } else if (fieldKind !== 'number') {
        // A date, a time, or both: each field shows its part of what the entity holds.
        const parts = getHelperDateTimeParts(current);
        if (document.activeElement !== input)
          input.value = fieldKind === 'time' ? parts.time : parts.date;
        if (timeInput && document.activeElement !== timeInput) timeInput.value = parts.time;
        if (fieldKind === 'time' || timeInput) {
          // Seconds are shown when the entity holds them.
          const target = timeInput || input;
          target.step = /^\d{2}:\d{2}:\d{2}$/.test(parts.time) ? '1' : '60';
        }
      } else {
        for (const attr of ['min', 'max', 'step']) {
          const value = current?.attributes?.[attr];
          if (value != null) input.setAttribute(attr, String(value));
          else input.removeAttribute(attr);
        }
        if (!input.hasAttribute('step')) input.step = 'any';
        if (document.activeElement !== input)
          input.value = Number.isFinite(Number(current?.state)) ? current.state : '';
        // What a number may be, so "Invalid value" is never the first the person hears of it.
        const min = Number(current?.attributes?.min);
        const max = Number(current?.attributes?.max);
        const hasRange =
          current?.attributes?.min != null &&
          current?.attributes?.max != null &&
          Number.isFinite(min) &&
          Number.isFinite(max);
        rangeHint.hidden = !hasRange;
        rangeHint.textContent = hasRange
          ? t('Range {{min}} to {{max}}, step {{step}}', {
              min: formatNumber(min),
              max: formatNumber(max),
              step: formatNumber(Number(current.attributes.step) || 1),
            })
          : '';
      }
    }
    const supported = getHelperActions(current || entity, state.SERVICES);
    if (input && !supported.length) {
      input.disabled = true;
      if (timeInput) timeInput.disabled = true;
    }
    const focusedService = actions.contains(document.activeElement)
      ? document.activeElement.dataset.service
      : null;
    actions.replaceChildren();
    supported.forEach((action, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      // The first action is the dialog's main one; a vacuum's others sit beside it, quieter.
      button.className = index === 0 ? 'btn btn-primary' : 'btn btn-secondary';
      button.dataset.service = action.service;
      button.textContent = t(action.label);
      button.disabled = !writable || commands.pending;
      button.onclick = () => void run(action.service);
      actions.append(button);
    });
    if (focusedService && !commands.pending)
      actions.querySelector(`[data-service="${focusedService}"]`)?.focus();
    if (!supported.length && available) readout.textContent = t('No controls available');
    // The field says the value already, so the readout is spoken (it is a status region) but not
    // drawn a second time: unless it adds the unit, or something the field cannot say.
    readout.classList.toggle(
      'sr-only',
      !!input && available && supported.length > 0 && !(input.tagName === 'INPUT' && unit)
    );
  };
  const run = async (service) => {
    const current = live();
    if (
      closed ||
      commands.pending ||
      !hasLiveState(entity.entity_id) ||
      !hasLiveServices() ||
      !isEntityAvailable(current) ||
      !getHelperActions(current, state.SERVICES).some((action) => action.service === service)
    )
      return;
    const value = timeInput ? { date: input.value, time: timeInput.value } : input?.value;
    const data = getHelperServiceData(current, value);
    const invalidField = [input, timeInput].find((field) => field && !field.checkValidity());
    if (!data || invalidField) {
      // The field says why (too high, not a step it allows), where a toast could only say no.
      (invalidField || input)?.focus();
      if (invalidField) invalidField.reportValidity();
      else dialogs.showToast(t('Invalid value'), 'error');
      return;
    }
    const started = deviceSession();
    const finish = commands.begin();
    const focusedInput = document.activeElement === input;
    const focusedAction = actions.contains(document.activeElement)
      ? document.activeElement.dataset.service
      : null;
    refresh();
    try {
      await websocket.callService(domain, service, data);
      if (!closed && started === deviceSession()) dialogs.showToast(t('Command sent'), 'success');
    } catch (error) {
      // Names the cause Home Assistant gave, where there is one, and stays up long enough to read.
      if (!closed) handleServiceError(error, utils.getEntityDisplayName(entity), started);
    } finally {
      if (finish() && !closed) {
        refresh();
        if (focusedInput && !input.disabled) input.focus();
        else if (focusedAction)
          actions.querySelector(`[data-service="${focusedAction}"]:not(:disabled)`)?.focus();
      }
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const action = getHelperActions(live() || entity, state.SERVICES)[0];
    if (action) void run(action.service);
  };
  unsubscribe = followDeviceDialog(
    modal,
    entity,
    () => {
      if (!closed) refresh();
    },
    { services: true }
  );
  refresh();
}

// The form a script with fields opens: one input per field, and Run calls the script with them.
function showScriptFieldsForm(entity, fields) {
  const objectId = entity.entity_id.split('.')[1];
  let closed = false;
  const commands = trackDeviceCommands();
  let unsubscribe;
  const modal = createEntityDetailModal({
    className: 'script-fields-modal',
    title: utils.getEntityDisplayName(entity),
    onClose: () => {
      closed = true;
      unsubscribe?.();
    },
  });
  const form = document.createElement('form');
  form.noValidate = true;
  const controls = new Map();
  const errorEls = new Map();
  fields.forEach((field, index) => {
    const group = document.createElement('div');
    group.className = 'form-group';
    const id = `script-field-${index}`;
    const labelText = field.label + (field.unit ? ` (${field.unit})` : '');
    let control;
    if (field.type === 'boolean') {
      group.classList.add('script-field-boolean');
      control = document.createElement('input');
      control.type = 'checkbox';
      control.checked = getFieldInitialValue(field) === true;
    } else if (field.type === 'select') {
      control = document.createElement('select');
      control.className = 'form-control';
      // An optional select starts on no choice; a required one must be picked.
      control.append(new Option('', ''));
      field.options.forEach(({ value, label }) => control.append(new Option(label, value)));
      control.value = getFieldInitialValue(field);
    } else if (field.type === 'number') {
      control = document.createElement('input');
      control.type = 'number';
      control.className = 'form-control';
      control.step = field.step !== null ? String(field.step) : 'any';
      if (field.min !== null) control.min = String(field.min);
      if (field.max !== null) control.max = String(field.max);
      control.value = getFieldInitialValue(field);
    } else {
      control = document.createElement(field.multiline ? 'textarea' : 'input');
      if (!field.multiline) control.type = field.secret ? 'password' : 'text';
      control.className = 'form-control';
      control.autocomplete = 'off';
      control.value = getFieldInitialValue(field);
    }
    control.id = id;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = field.required ? `${labelText} *` : labelText;
    const hint = document.createElement('div');
    hint.className = 'form-help';
    hint.id = `${id}-help`;
    hint.textContent = field.description;
    hint.hidden = !field.description;
    const error = document.createElement('div');
    error.className = 'form-error';
    error.id = `${id}-error`;
    error.setAttribute('role', 'alert');
    error.hidden = true;
    control.setAttribute('aria-describedby', `${hint.id} ${error.id}`);
    if (field.required) control.setAttribute('aria-required', 'true');
    if (field.type === 'boolean') group.append(control, label, hint, error);
    else group.append(label, control, hint, error);
    controls.set(field.key, control);
    errorEls.set(field.key, { error, control });
    form.append(group);
  });
  const actions = document.createElement('div');
  actions.className = 'entity-detail-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-secondary btn-neutral';
  cancel.textContent = t('Cancel');
  cancel.addEventListener('click', () => modal.querySelector('.close-btn').click());
  const run = document.createElement('button');
  run.type = 'submit';
  run.className = 'btn btn-primary';
  run.textContent = t('Run');
  actions.append(cancel, run);
  form.append(actions);
  modal.querySelector('.modal-body').append(form);
  const refresh = () => {
    const live = state.STATES?.[entity.entity_id];
    const enabled =
      hasLiveState(entity.entity_id) &&
      hasLiveServices() &&
      isEntityAvailable(live) &&
      JSON.stringify(getScriptFields(state.SERVICES, entity.entity_id)) === JSON.stringify(fields);
    run.disabled = commands.pending || !enabled;
    for (const control of controls.values()) control.disabled = !enabled;
  };
  unsubscribe = followDeviceDialog(modal, entity, refresh, { services: true });
  refresh();
  const errorText = (field, reason) => {
    if (reason === 'required') return t('This field is required');
    if (reason === 'min') return t('Must be at least {{min}}', { min: formatNumber(field.min) });
    if (reason === 'max') return t('Must be at most {{max}}', { max: formatNumber(field.max) });
    return t('Invalid value');
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (commands.pending || closed || run.disabled) return;
    const values = {};
    fields.forEach((field) => {
      const control = controls.get(field.key);
      values[field.key] = field.type === 'boolean' ? control.checked : control.value;
    });
    const { data, errors } = buildScriptFieldData(fields, values);
    let firstInvalid = null;
    fields.forEach((field) => {
      const { error, control } = errorEls.get(field.key);
      const reason = errors[field.key];
      error.hidden = !reason;
      error.textContent = reason ? errorText(field, reason) : '';
      control.setAttribute('aria-invalid', reason ? 'true' : 'false');
      if (reason && !firstInvalid) firstInvalid = control;
    });
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }
    const started = deviceSession();
    const finish = commands.begin();
    run.disabled = true;
    try {
      // A script is also a service named for it, which takes its fields as they are.
      await websocket.callService('script', objectId, data);
      if (started !== deviceSession()) return;
      triggerActivationFeedback(entity.entity_id);
      dialogs.showToast(t('Command sent'), 'success');
      if (!closed) modal.querySelector('.close-btn').click();
    } catch (error) {
      if (!closed) handleServiceError(error, utils.getEntityDisplayName(entity), started);
    } finally {
      if (finish() && !closed) refresh();
    }
  };
  controls.values().next().value?.focus();
}

/**
 * Ask for an alarm panel's code in a small dialog; resolves with the code, or null when dismissed.
 * @param {Object} entity - The alarm panel.
 * @param {Object} [options]
 * @param {string} [options.title] - What the dialog is for ("Disarm Home alarm"); the panel's name by default.
 * @param {string} [options.submitLabel] - The submit button's word ("Disarm"); "Apply" by default.
 */
function requestAlarmCode(entity, { title, submitLabel } = {}) {
  return new Promise((resolve) => {
    if (!hasLiveState(entity.entity_id)) return resolve(null);
    let code = null;
    let input = null;
    let unsubscribe;
    const modal = createEntityDetailModal({
      className: 'alarm-code-modal',
      title: title || utils.getEntityDisplayName(entity),
      onClose: () => {
        unsubscribe?.();
        if (input) input.value = '';
        resolve(code);
      },
    });
    const form = document.createElement('form');
    const group = document.createElement('div');
    group.className = 'form-group';
    const label = document.createElement('label');
    label.textContent = t('Alarm code');
    label.htmlFor = 'alarm-code-input';
    input = document.createElement('input');
    input.id = label.htmlFor;
    input.className = 'form-control';
    input.type = 'password';
    input.required = true;
    input.maxLength = 128;
    input.autocomplete = 'off';
    if (entity.attributes?.code_format === 'number') {
      input.inputMode = 'numeric';
      input.pattern = '[0-9]+';
    }
    group.append(label, input);
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'btn btn-primary';
    submit.textContent = submitLabel || t('Apply');
    // A way out that says so, beside the one that does the thing; the dialog's X is the same close.
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-secondary btn-neutral';
    cancel.textContent = t('Cancel');
    cancel.addEventListener('click', () => modal.querySelector('.close-btn').click());
    const actions = document.createElement('div');
    actions.className = 'entity-detail-actions';
    actions.append(cancel, submit);
    form.append(group, actions);
    modal.querySelector('.modal-body').append(form);
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!input.checkValidity()) {
        input.reportValidity();
        return;
      }
      code = input.value;
      modal.querySelector('.close-btn').click();
    };
    // The focus trap installs after this and would otherwise start on the close button.
    input.dataset.initialFocus = '';
    // A code is for this attempt only. A fresh connection needs a fresh command.
    unsubscribe = subscribeDeviceConnection(() => {
      if (!hasLiveState(entity.entity_id)) modal.querySelector('.close-btn').click();
    });
  });
}

const ALARM_ACTION_LABELS = Object.freeze({
  alarm_arm_home: 'Arm home',
  alarm_arm_away: 'Arm away',
  alarm_arm_night: 'Arm night',
  alarm_arm_vacation: 'Arm vacation',
  alarm_arm_custom_bypass: 'Arm with bypass',
  alarm_disarm: 'Disarm',
});

function alarmCommandNeedsCode(entity, command) {
  if (!entity?.attributes?.code_format) return false;
  if (command === 'alarm_disarm') return true;
  return entity.attributes.code_arm_required !== false;
}

/**
 * Interactive control modal for an `alarm_control_panel` entity: displays live status, an inline
 * code input when required by the panel, and the panel's supported arm/disarm actions.
 */
function showAlarmPanelControls(entity) {
  let unsubscribe = null;
  let codeInput = null;
  const modal = createEntityDetailModal({
    className: 'alarm-panel-modal',
    title: utils.getEntityDisplayName(entity),
    entity,
    onClose: () => {
      unsubscribe?.();
      if (codeInput) codeInput.value = '';
    },
  });
  attachEntityTimelineHeaderButton(modal, entity);
  const body = modal.querySelector('.modal-body');
  const statusEl = document.createElement('p');
  statusEl.className = 'alarm-panel-status';
  const codeGroup = document.createElement('div');
  codeGroup.className = 'form-group';
  const codeLabel = document.createElement('label');
  codeLabel.htmlFor = 'alarm-panel-code-input';
  codeLabel.textContent = t('Alarm code');
  codeInput = document.createElement('input');
  codeInput.id = codeLabel.htmlFor;
  codeInput.className = 'form-control';
  codeInput.type = 'password';
  codeInput.maxLength = 128;
  codeInput.autocomplete = 'off';
  codeGroup.append(codeLabel, codeInput);

  const actionsEl = document.createElement('div');
  actionsEl.className = 'alarm-panel-actions';
  body.append(statusEl, codeGroup, actionsEl);

  const renderPanel = (current) => {
    const live = getDialogEntity(current, entity);
    const desc = describeEntity(live, { services: state.SERVICES || {} });
    const writable = desc.available && hasLiveState(live.entity_id) && hasLiveServices();
    codeInput.disabled = !writable;
    if (!writable) codeInput.value = '';
    statusEl.textContent = `${t('Status')}: ${utils.getEntityDisplayState(live)}`;
    const hasCodeFormat = !!live.attributes?.code_format;
    codeGroup.hidden = !hasCodeFormat;
    if (live.attributes?.code_format === 'number') {
      codeInput.inputMode = 'numeric';
      codeInput.pattern = '[0-9]+';
    } else {
      codeInput.removeAttribute('inputMode');
      codeInput.removeAttribute('pattern');
    }

    actionsEl.replaceChildren();
    if (!desc.available) {
      const note = document.createElement('span');
      note.className = 'control-capability-note';
      note.textContent = t('Unavailable');
      actionsEl.append(note);
      return;
    }

    desc.commands.forEach((command) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.disabled = !writable;
      btn.className = command === 'alarm_disarm' ? 'btn btn-primary' : 'btn btn-secondary';
      btn.textContent = t(ALARM_ACTION_LABELS[command] || command);
      btn.addEventListener('click', async () => {
        const latest = state.STATES?.[entity.entity_id] || live;
        const needsCode = alarmCommandNeedsCode(latest, command);
        const enteredCode = codeInput.value;
        if (needsCode) {
          codeInput.required = true;
          if (!enteredCode || !codeInput.checkValidity()) {
            codeInput.reportValidity();
            codeInput.focus();
            return;
          }
        } else {
          codeInput.required = false;
        }
        btn.disabled = true;
        try {
          const outcome = await runEntityAction(
            latest,
            command,
            needsCode ? enteredCode : undefined
          );
          codeInput.value = '';
          if (outcome?.ok) modal.querySelector('.close-btn')?.click();
        } finally {
          if (btn.isConnected) btn.disabled = !hasLiveState(entity.entity_id) || !hasLiveServices();
        }
      });
      actionsEl.append(btn);
    });
  };

  renderPanel(state.STATES?.[entity.entity_id] || entity);
  unsubscribe = followDeviceDialog(modal, entity, renderPanel, { services: true });
}

// Callers that can tell the entity was deleted pass `getEntity`, so a late response or a click
// never falls back to the opening snapshot.
const liveTodoEntity = (entity) => state.STATES?.[entity.entity_id] || entity;

// Ticking or adding an item changes the list's count in Home Assistant, which the dialog hears as a
// state change and would answer with a second read of a list it is already re-reading. The number
// of changes the person has started and not yet seen the list for is kept per list.
const todoLocalChanges = new WeakMap();

function startTodoLocalChange(container) {
  todoLocalChanges.set(container, (todoLocalChanges.get(container) || 0) + 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    todoLocalChanges.set(container, Math.max(0, (todoLocalChanges.get(container) || 1) - 1));
  };
}

const hasTodoLocalChange = (container) => (todoLocalChanges.get(container) || 0) > 0;

function renderTodoItemsInto(container, entity, items, getEntity = () => liveTodoEntity(entity)) {
  if (!container) return;
  container.innerHTML = '';

  const list = document.createElement('div');
  list.className = 'todo-items-list';

  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'entity-detail-empty';
    empty.textContent = t('No active items');
    list.appendChild(empty);
  } else {
    items.forEach((item) => {
      const row = document.createElement('label');
      row.className = 'todo-item-row';
      row.dataset.status = item.status || 'needs_action';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = item.status === 'completed';
      checkbox.disabled = !item.uid || !getTodoCapabilities(entity).canUpdate;
      if (item.uid) checkbox.dataset.uid = item.uid;

      const summary = document.createElement('span');
      summary.className = 'todo-item-summary';
      summary.textContent = item.summary || t('Untitled item');

      checkbox.addEventListener('change', async () => {
        const current = getEntity();
        if (!getTodoCapabilities(current).canUpdate) {
          checkbox.checked = item.status === 'completed';
          return;
        }
        checkbox.disabled = true;
        checkbox.dataset.pending = 'true';
        const started = deviceSession();
        const endLocalChange = startTodoLocalChange(container);
        try {
          await websocket.callService('todo', 'update_item', {
            entity_id: entity.entity_id,
            item: item.uid,
            status: checkbox.checked ? 'completed' : 'needs_action',
          });
          if (started !== deviceSession()) return;
          await loadTodoItemsInto(container, entity, { focusUid: item.uid, getEntity });
        } catch (error) {
          handleServiceError(error, utils.getEntityDisplayName(entity), started);
          if (started !== deviceSession()) return;
          checkbox.checked = !checkbox.checked;
          delete checkbox.dataset.pending;
          checkbox.disabled = !getTodoCapabilities(getEntity()).canUpdate;
          checkbox.focus();
        } finally {
          endLocalChange();
        }
      });

      row.appendChild(checkbox);
      row.appendChild(summary);
      list.appendChild(row);
    });
  }

  container.appendChild(list);
}

// A status line in a detail dialog's list area (Loading..., Unavailable), set like the empty list.
function showDetailMessage(container, text) {
  const message = document.createElement('div');
  message.className = 'entity-detail-empty';
  message.textContent = text;
  container.replaceChildren(message);
}

// Reloading replaces the list, so the checkbox or Retry button that started it is gone and focus
// falls to <body>. `focusUid` (an item uid, or true for the first control) puts it back.
//
// "Loading..." is for a list that has nothing in it yet. One that already shows items keeps them
// (dimmed) until the new ones are ready: replacing the list with a line of text made the dialog
// collapse and re-centre on every tick, and lost the scroll position of a long list.
async function loadTodoItemsInto(
  container,
  entity,
  { focusUid = null, getEntity = () => liveTodoEntity(entity) } = {}
) {
  const started = deviceSession();
  if (!hasLiveState(entity.entity_id)) {
    const items = todoItemsCacheByEntity.get(entity.entity_id)?.items;
    if (items) renderTodoItemsInto(container, getEntity(), items, getEntity);
    else showDetailMessage(container, t('Not connected to Home Assistant'));
    return;
  }
  const scroller = container.closest('.modal-body') || container;
  const scrollTop = scroller.scrollTop;
  const hadItems = container.querySelector('.todo-items-list') !== null;
  if (hadItems) container.dataset.refreshing = 'true';
  else showDetailMessage(container, t('Loading...'));
  try {
    const items = await fetchTodoItems(entity.entity_id, { force: true });
    if (
      started !== deviceSession() ||
      !container.isConnected ||
      container.closest('.modal-closing')
    )
      return;
    renderTodoItemsInto(container, getEntity(), items, getEntity);
    scroller.scrollTop = scrollTop;
  } catch {
    if (
      started !== deviceSession() ||
      !container.isConnected ||
      container.closest('.modal-closing')
    )
      return;
    const message = document.createElement('p');
    message.className = 'entity-detail-error';
    message.setAttribute('role', 'alert');
    message.textContent = t('Unable to load items');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn-secondary';
    retry.textContent = t('Retry');
    retry.onclick = () => {
      void loadTodoItemsInto(container, entity, { focusUid: true, getEntity });
    };
    container.replaceChildren(message, retry);
  } finally {
    if (started === deviceSession()) delete container.dataset.refreshing;
  }
  if (!focusUid || !container.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body && !container.contains(active)) return;
  const controls = Array.from(container.querySelectorAll('input, button')).filter(
    (control) => !control.disabled
  );
  const target =
    controls.find((control) => control.dataset.uid === focusUid) ||
    controls[0] ||
    container.closest('.modal')?.querySelector('.todo-add-form input');
  target?.focus();
}

function showTodoDetails(entity) {
  try {
    if (!entity?.entity_id) return;
    let unsubscribe = () => {};
    const modal = createEntityDetailModal({
      className: 'todo-modal',
      title: utils.getEntityDisplayName(entity),
      entity,
      onClose: () => unsubscribe(),
    });
    const body = modal.querySelector('.modal-body');
    if (!body) return;

    const addForm = document.createElement('form');
    addForm.className = 'todo-add-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control';
    input.placeholder = t('Add item');
    input.setAttribute('aria-label', t('Add item'));
    const addButton = document.createElement('button');
    addButton.type = 'submit';
    addButton.className = 'btn btn-primary';
    addButton.textContent = t('Add');
    addForm.appendChild(input);
    addForm.appendChild(addButton);

    const listContainer = document.createElement('div');
    listContainer.className = 'todo-detail-list-container';
    showDetailMessage(listContainer, t('Loading...'));

    const commands = trackDeviceCommands();
    const readOnly = document.createElement('p');
    readOnly.className = 'control-capability-note';
    readOnly.textContent = t('This list is read-only.');
    let lastState = entity.state;
    // Once Home Assistant removes the entity, the opening snapshot must not keep writes enabled.
    let removed = false;
    const liveTodo = () =>
      removed ? { ...entity, state: 'unavailable' } : state.STATES?.[entity.entity_id] || entity;
    const refreshTodo = ({ connectionChanged = false } = {}) => {
      const current = liveTodo();
      showUnavailableDialogState(modal, current);
      const capabilities = getTodoCapabilities(current);
      if (!hasLiveState(current.entity_id)) delete listContainer.dataset.refreshing;
      input.disabled = commands.pending || !capabilities.canAdd;
      addButton.disabled = commands.pending || !capabilities.canAdd;
      readOnly.hidden =
        !hasLiveState(current.entity_id) ||
        !isEntityAvailable(current) ||
        capabilities.canAdd ||
        capabilities.canUpdate;
      // Equal counts on either side of a disconnect do not mean the same items are still there.
      if (connectionChanged || current.state !== lastState) {
        lastState = current.state;
        // The person's own change reads the list again itself, once the service call is done.
        if (
          hasLiveState(current.entity_id) &&
          isEntityAvailable(current) &&
          (connectionChanged || !hasTodoLocalChange(listContainer))
        ) {
          void loadTodoItemsInto(listContainer, current, { getEntity: liveTodo });
        }
      }
      listContainer.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
        checkbox.disabled =
          !!listContainer.dataset.refreshing ||
          !!checkbox.dataset.pending ||
          !checkbox.dataset.uid ||
          !capabilities.canUpdate;
      });
    };

    addForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (commands.pending || !getTodoCapabilities(liveTodo()).canAdd) return;
      const summary = input.value.trim();
      if (!summary) return;
      const started = deviceSession();
      const finish = commands.begin();
      const endLocalChange = startTodoLocalChange(listContainer);
      refreshTodo();
      try {
        await websocket.callService('todo', 'add_item', {
          entity_id: entity.entity_id,
          item: summary,
        });
        if (started !== deviceSession()) return;
        input.value = '';
        await loadTodoItemsInto(listContainer, entity, { getEntity: liveTodo });
      } catch (error) {
        handleServiceError(error, utils.getEntityDisplayName(entity), started);
      } finally {
        endLocalChange();
        if (finish()) {
          refreshTodo();
          if (input.isConnected && !input.disabled) input.focus();
        }
      }
    });

    body.appendChild(addForm);
    body.appendChild(readOnly);
    body.appendChild(listContainer);
    unsubscribe = followDeviceDialog(modal, entity, (next, options) => {
      removed = !next;
      refreshTodo(options);
    });
    refreshTodo();
    if (isEntityAvailable(entity)) {
      void loadTodoItemsInto(listContainer, entity, { getEntity: liveTodo });
    } else showDetailMessage(listContainer, t('Unavailable'));
  } catch (error) {
    console.error('Error showing todo details:', error);
  }
}

// Line breaks that HTML event descriptions (Google Calendar's among them) mark with tags.
const CALENDAR_DESCRIPTION_BREAK_TAGS = /<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr)>/gi;

/**
 * An event description as plain text. Some calendars send HTML, which the dialog would otherwise
 * show tag by tag. Tags become the line breaks they stood for and entities are decoded; the text
 * is parsed into an inert document, so nothing in it runs or loads.
 * @param {string} description - The event's description as Home Assistant reports it.
 * @returns {string}
 */
function getCalendarDescriptionText(description) {
  if (typeof description !== 'string') return '';
  if (!/<[a-z!/][^>]*>|&[#a-z0-9]+;/i.test(description)) return description.trim();
  const marked = description.replace(CALENDAR_DESCRIPTION_BREAK_TAGS, (tag) => `${tag}\n`);
  const { body } = new DOMParser().parseFromString(marked, 'text/html');
  // Code, not words, even though textContent would include it.
  body.querySelectorAll('script, style, template').forEach((element) => element.remove());
  const text = body.textContent || '';
  return text
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderCalendarEventsInto(container, events) {
  if (!container) return;
  container.innerHTML = '';

  if (!events.length) {
    container.removeAttribute('role');
    const empty = document.createElement('div');
    empty.className = 'entity-detail-empty';
    empty.textContent = t('No upcoming events');
    container.appendChild(empty);
    return;
  }

  // The agenda is a list, so a screen reader can count it and step through it.
  container.setAttribute('role', 'list');
  events.forEach((event) => {
    const item = document.createElement('div');
    item.className = 'calendar-event-row';
    item.setAttribute('role', 'listitem');

    const summary = document.createElement('div');
    summary.className = 'calendar-event-summary';
    summary.textContent = event.summary || event.message || t('Untitled event');

    const time = document.createElement('div');
    time.className = 'calendar-event-time';
    time.textContent = formatCalendarEventRange(event);

    item.appendChild(summary);
    item.appendChild(time);

    // Where it is, which Home Assistant sends and the row used to drop.
    const locationText = typeof event.location === 'string' ? event.location.trim() : '';
    if (locationText) {
      const location = document.createElement('div');
      location.className = 'calendar-event-location';
      location.appendChild(createLineIcon('map-pin'));
      const locationName = document.createElement('span');
      locationName.textContent = locationText;
      location.appendChild(locationName);
      item.appendChild(location);
    }

    const descriptionText = getCalendarDescriptionText(event.description);
    if (descriptionText) {
      const description = document.createElement('div');
      description.className = 'calendar-event-description';
      description.textContent = descriptionText;
      item.appendChild(description);
    }

    container.appendChild(item);
  });
}

function showCalendarDetails(entity) {
  try {
    if (!entity?.entity_id) return;
    let unsubscribe;
    const modal = createEntityDetailModal({
      className: 'calendar-modal',
      title: utils.getEntityDisplayName(entity),
      entity,
      onClose: () => unsubscribe?.(),
    });
    const body = modal.querySelector('.modal-body');
    if (!body) return;

    // The list is not a live region, so a refresh does not read the whole agenda out again; this
    // line says what happened instead.
    const loadStatus = document.createElement('div');
    loadStatus.className = 'sr-only';
    loadStatus.setAttribute('role', 'status');
    const listContainer = document.createElement('div');
    listContainer.className = 'calendar-events-list';
    const toolbar = document.createElement('div');
    toolbar.className = 'calendar-toolbar';
    const range = document.createElement('p');
    range.className = 'modal-lead';
    range.textContent = t('Upcoming events for the next 7 days');
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'btn btn-secondary btn-sm';
    refresh.textContent = t('Refresh');
    toolbar.append(range, refresh);
    body.append(toolbar, listContainer, loadStatus);
    const loading = trackDeviceCommands();
    refresh.onclick = async () => {
      if (loading.pending || !hasLiveState(entity.entity_id)) return;
      const started = deviceSession();
      const finish = loading.begin();
      refresh.setAttribute('aria-busy', 'true');
      loadStatus.textContent = t('Loading...');
      listContainer.removeAttribute('role');
      showDetailMessage(listContainer, t('Loading...'));
      const start = new Date();
      const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
      try {
        const response = await callServiceWithResponse('calendar', 'get_events', {
          entity_id: entity.entity_id,
          start_date_time: start.toISOString(),
          end_date_time: end.toISOString(),
        });
        if (
          started !== deviceSession() ||
          !modal.isConnected ||
          modal.classList.contains('modal-closing')
        )
          return;
        const events = normalizeCalendarEvents(response, entity.entity_id);
        renderCalendarEventsInto(listContainer, events);
        loadStatus.textContent = events.length
          ? t('Upcoming events for the next 7 days')
          : t('No upcoming events');
        refresh.textContent = t('Refresh');
      } catch {
        if (
          started !== deviceSession() ||
          !modal.isConnected ||
          modal.classList.contains('modal-closing')
        )
          return;
        listContainer.removeAttribute('role');
        showDetailMessage(listContainer, t('Unable to load events'));
        loadStatus.textContent = t('Unable to load events');
        refresh.textContent = t('Retry');
      } finally {
        if (finish()) refresh.removeAttribute('aria-busy');
      }
    };
    // Keep the agenda readable during an outage. An empty calendar and one we could not
    // request are different, and the state string alone says nothing about upcoming events.
    const syncCalendar = () => {
      refresh.disabled = !hasLiveState(entity.entity_id);
      if (!refresh.disabled) {
        void refresh.onclick();
      } else {
        if (!listContainer.children.length || refresh.hasAttribute('aria-busy')) {
          loadStatus.textContent = t('Not connected to Home Assistant');
          showDetailMessage(listContainer, loadStatus.textContent);
        }
        refresh.removeAttribute('aria-busy');
      }
    };
    unsubscribe = followDeviceDialog(modal, entity, (_, options) => {
      if (options?.connectionChanged) syncCalendar();
    });
    syncCalendar();
  } catch (error) {
    console.error('Error showing calendar details:', error);
  }
}

function resolveSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function getUpdateProgressPercent(attributes) {
  if (
    typeof attributes?.update_percentage === 'number' &&
    Number.isFinite(attributes.update_percentage)
  ) {
    return Math.max(0, Math.min(100, Math.round(attributes.update_percentage)));
  }
  if (typeof attributes?.in_progress === 'number' && Number.isFinite(attributes.in_progress)) {
    return Math.max(0, Math.min(100, Math.round(attributes.in_progress)));
  }
  return null;
}

/**
 * Detail and control dialog for a Home Assistant `update.*` entity: shows installed and latest
 * versions, plain-text release summary, validated release notes link, live installation progress,
 * and Install (confirmed) / Skip actions.
 */
function showUpdateDetails(entity) {
  if (!entity?.entity_id) return;
  let unsubscribe = null;
  let closed = false;
  const commands = trackDeviceCommands();
  const modal = createEntityDetailModal({
    className: 'update-detail-modal',
    title: utils.getEntityDisplayName(entity),
    onClose: () => {
      closed = true;
      unsubscribe?.();
    },
  });
  modal.dataset.dialogEntityId = entity.entity_id;

  const body = modal.querySelector('.modal-body');
  const subtitle = document.createElement('p');
  subtitle.className = 'update-detail-subtitle hidden';

  const versions = document.createElement('div');
  versions.className = 'update-detail-versions';

  const progressSection = document.createElement('div');
  progressSection.className = 'update-detail-progress hidden';
  const progressLabel = document.createElement('div');
  progressLabel.className = 'update-progress-label';
  progressLabel.setAttribute('role', 'status');
  const progressTrack = document.createElement('div');
  progressTrack.className = 'update-progress-track';
  progressTrack.setAttribute('role', 'progressbar');
  progressTrack.setAttribute('aria-valuemin', '0');
  progressTrack.setAttribute('aria-valuemax', '100');
  const progressFill = document.createElement('div');
  progressFill.className = 'update-progress-fill';
  progressTrack.appendChild(progressFill);
  progressSection.append(progressLabel, progressTrack);

  const summary = document.createElement('div');
  summary.className = 'update-detail-summary hidden';

  const releaseNotesWrap = document.createElement('div');
  releaseNotesWrap.className = 'update-detail-release-notes hidden';
  const releaseNotesLink = document.createElement('a');
  releaseNotesLink.className = 'update-release-notes-link';
  releaseNotesLink.target = '_blank';
  releaseNotesLink.rel = 'noopener noreferrer';
  releaseNotesLink.textContent = t('Release notes');
  releaseNotesWrap.appendChild(releaseNotesLink);

  const backupWrap = document.createElement('label');
  backupWrap.className = 'update-detail-backup hidden';
  const backupCheckbox = document.createElement('input');
  backupCheckbox.type = 'checkbox';
  backupCheckbox.className = 'update-backup-checkbox';
  const backupLabel = document.createElement('span');
  backupLabel.textContent = t('Create backup before installing');
  backupWrap.append(backupCheckbox, backupLabel);

  body.append(subtitle, versions, progressSection, summary, releaseNotesWrap, backupWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-footer update-detail-actions';
  const skipButton = document.createElement('button');
  skipButton.type = 'button';
  skipButton.className = 'btn btn-secondary update-action-skip';
  skipButton.dataset.updateAction = 'skip';
  skipButton.textContent = t('Skip');

  const installButton = document.createElement('button');
  installButton.type = 'button';
  installButton.className = 'btn btn-primary update-action-install';
  installButton.dataset.updateAction = 'install';
  installButton.textContent = t('Install');

  actions.append(skipButton, installButton);
  modal.querySelector('.modal-content')?.append(actions);

  const live = () => getDialogEntity(state.STATES?.[entity.entity_id], entity);

  let currentReleaseUrl = null;
  releaseNotesLink.addEventListener('click', (event) => {
    event.preventDefault();
    if (!currentReleaseUrl) return;
    window.electronAPI?.openExternal?.(currentReleaseUrl)?.catch?.((error) => {
      console.error('Error opening release notes:', error);
    });
  });

  const refresh = () => {
    const current = live();
    const attrs = current.attributes || {};
    const description = describeEntity(current);
    const available = current.state !== 'unavailable';
    showUnavailableDialogState(modal, current);
    const isPending = current.state === 'on';
    const inProgress = Boolean(attrs.in_progress);
    const installedVersion =
      typeof attrs.installed_version === 'string' ? attrs.installed_version.trim() : '';
    const latestVersion =
      typeof attrs.latest_version === 'string' ? attrs.latest_version.trim() : '';
    const skippedVersion =
      typeof attrs.skipped_version === 'string' ? attrs.skipped_version.trim() : '';
    const isSkipped = Boolean(skippedVersion && latestVersion && skippedVersion === latestVersion);

    const displayName = utils.getEntityDisplayName(current);
    const titleEl = modal.querySelector('.modal-header h2');
    if (titleEl) titleEl.textContent = displayName;

    const entityTitle = typeof attrs.title === 'string' ? attrs.title.trim() : '';
    const showSubtitle = Boolean(entityTitle && entityTitle !== displayName);
    subtitle.textContent = showSubtitle ? entityTitle : '';
    subtitle.classList.toggle('hidden', !showSubtitle);

    versions.replaceChildren();
    if (installedVersion) {
      const installedBadge = document.createElement('span');
      installedBadge.className = 'update-version-badge update-version-installed';
      installedBadge.textContent = installedVersion;
      versions.appendChild(installedBadge);
    }
    if (latestVersion && latestVersion !== installedVersion) {
      if (installedVersion) {
        const arrow = document.createElement('span');
        arrow.className = 'update-version-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '→';
        versions.appendChild(arrow);
      }
      const latestBadge = document.createElement('span');
      latestBadge.className = 'update-version-badge update-version-latest';
      latestBadge.textContent = latestVersion;
      versions.appendChild(latestBadge);
    } else if (!isPending && available) {
      const statusBadge = document.createElement('span');
      statusBadge.className = 'update-version-status';
      statusBadge.textContent = t('Up to date');
      versions.appendChild(statusBadge);
    }
    if (isSkipped) {
      const skippedBadge = document.createElement('span');
      skippedBadge.className = 'update-version-status';
      skippedBadge.textContent = t('Skipped');
      versions.appendChild(skippedBadge);
    }

    progressSection.classList.toggle('hidden', !inProgress);
    if (inProgress) {
      const percent = getUpdateProgressPercent(attrs);
      if (percent !== null) {
        progressLabel.textContent = t('Installing ({{percent}})', {
          percent: formatPercent(percent),
        });
        progressTrack.setAttribute('aria-valuenow', String(percent));
        progressFill.classList.remove('is-indeterminate');
        progressFill.style.width = `${percent}%`;
      } else {
        progressLabel.textContent = t('Installing update...');
        progressTrack.removeAttribute('aria-valuenow');
        progressFill.classList.add('is-indeterminate');
        progressFill.style.width = '';
      }
    }

    const releaseSummary =
      typeof attrs.release_summary === 'string' ? attrs.release_summary.trim() : '';
    summary.textContent = releaseSummary;
    summary.classList.toggle('hidden', !releaseSummary);

    currentReleaseUrl = resolveSafeExternalUrl(attrs.release_url);
    if (currentReleaseUrl) {
      releaseNotesLink.href = currentReleaseUrl;
      releaseNotesWrap.classList.remove('hidden');
    } else {
      releaseNotesLink.removeAttribute('href');
      releaseNotesWrap.classList.add('hidden');
    }

    const canInstall = available && isPending && description.capabilities.canInstall && !inProgress;
    const canSkip = available && isPending && !isSkipped && !inProgress;
    backupWrap.classList.toggle('hidden', !(canInstall && description.capabilities.canBackup));
    const offline = !hasLiveState(entity.entity_id);
    backupCheckbox.disabled = offline || commands.pending || !canInstall;

    skipButton.classList.toggle('hidden', !canSkip);
    skipButton.disabled = offline || commands.pending || !canSkip;
    installButton.classList.toggle('hidden', !canInstall);
    installButton.disabled = offline || commands.pending || !canInstall;
    actions.classList.toggle('hidden', !canSkip && !canInstall);
  };

  const sendUpdateAction = async (current, action, data) => {
    const started = deviceSession();
    const finish = commands.begin();
    const restoreControls = dialogs.disableControlsKeepingFocus([
      skipButton,
      installButton,
      backupCheckbox,
    ]);
    try {
      const result = await runEntityAction(current, action, data);
      if (!result.ok || closed || started !== deviceSession()) return;
      if (action === 'skip') dialogs.showToast(t('Update skipped'), 'info', 3000);
      else dialogs.showToast(t('Update started'), 'success', 3000);
    } finally {
      if (finish()) {
        restoreControls();
        if (!closed) refresh();
      }
    }
  };

  skipButton.addEventListener('click', () => {
    const current = live();
    if (closed || skipButton.disabled || current.state !== 'on') return;
    void sendUpdateAction(current, 'skip');
  });

  installButton.addEventListener('click', async () => {
    const current = live();
    if (closed || installButton.disabled || current.state !== 'on') return;
    const displayName = utils.getEntityDisplayName(current);
    const latestVersion =
      typeof current.attributes?.latest_version === 'string'
        ? current.attributes.latest_version.trim()
        : '';
    const confirmMessage = latestVersion
      ? t('Install {{name}} ({{version}})?', { name: displayName, version: latestVersion })
      : t('Install the pending update for {{name}}?', { name: displayName });
    const confirmed = await confirmDeviceAction(current, t('Install update?'), confirmMessage, {
      confirmText: t('Install'),
    });
    if (!confirmed || closed) return;

    const latest = live();
    if (latest.state !== 'on') {
      refresh();
      return;
    }
    const installOptions =
      !backupWrap.classList.contains('hidden') && backupCheckbox.checked ? { backup: true } : {};
    await sendUpdateAction(latest, 'install', installOptions);
  });

  unsubscribe = followDeviceDialog(modal, entity, () => {
    if (!closed) refresh();
  });
  refresh();
}

function setupPressAndHoldToggle(div, entity, onLongPress) {
  try {
    const liveEntity = () => state.STATES?.[entity.entity_id] || entity;
    // The press in progress on this tile.
    const press = {
      // Whether the press being released started on this tile. A mouse has no implicit capture,
      // so a press on another tile, the grid gap or a page tab released over this one reaches it
      // as a pointerup too; a native button does not click then, and neither does a tile.
      started: false,
      // The long-press timer while it runs, and whether it fired.
      timer: null,
      longPressed: false,
      // The release ran the action, so the click that follows must not run it again.
      shortPressHandled: false,
    };

    const startPress = (e) => {
      if (e && typeof e.button === 'number' && e.button !== 0) return;
      const blocked = shouldBlockInteraction(div);
      emitUiDebug('quick_access.pointer_down', {
        entityId: entity.entity_id,
        pointerType: e?.pointerType || 'unknown',
        button: typeof e?.button === 'number' ? e.button : null,
        blocked,
        reorganizeMode: isReorganizeMode,
      });
      if (blocked) {
        return;
      }
      press.started = true;
      press.longPressed = false;
      press.shortPressHandled = false;
      if (press.timer) {
        clearTimeout(press.timer);
        activePressTimers.delete(press.timer);
      }
      press.timer = setTimeout(() => {
        press.longPressed = true;
        activePressTimers.delete(press.timer);
        press.timer = null;
        emitUiDebug('quick_access.long_press', {
          entityId: entity.entity_id,
          domain: entity.entity_id.split('.')[0],
          state: liveEntity().state,
        });
        onLongPress(liveEntity());
      }, 500);
      activePressTimers.add(press.timer);
    };

    const cancelPress = () => {
      emitUiDebug('quick_access.pointer_cancel', {
        entityId: entity.entity_id,
        hadActiveTimer: !!press.timer,
      });
      press.started = false;
      if (press.timer) {
        clearTimeout(press.timer);
        activePressTimers.delete(press.timer);
        press.timer = null;
      }
    };

    const endPress = (e) => {
      if (e && typeof e.button === 'number' && e.button !== 0) return;
      // Read before cancelPress clears them.
      const { started, longPressed: wasLongPress } = press;
      cancelPress();
      if (!started) return;
      const blocked = shouldBlockInteraction(div);
      emitUiDebug('quick_access.pointer_up', {
        entityId: entity.entity_id,
        pointerType: e?.pointerType || 'unknown',
        blocked,
        wasLongPress,
        reorganizeMode: isReorganizeMode,
      });

      // Let click alone run a touch tap. Chromium can deliver it after the
      // shortPressHandled timer has cleared, toggling the tile a second time.
      if (blocked || wasLongPress || e.pointerType === 'touch') {
        return;
      }

      press.shortPressHandled = true;
      emitUiDebug('quick_access.short_press_toggle', {
        entityId: entity.entity_id,
        domain: entity.entity_id.split('.')[0],
        state: liveEntity().state,
      });
      executeEntityPrimaryAction(liveEntity(), { source: 'quick-access-short-press' });
      setTimeout(() => {
        press.shortPressHandled = false;
      }, 0);
    };

    div.addEventListener('pointerdown', startPress);
    div.addEventListener('pointerup', endPress);
    div.addEventListener('pointercancel', cancelPress);
    div.addEventListener('pointerleave', cancelPress);
    div.addEventListener('click', (e) => {
      const blocked = shouldBlockInteraction(div);
      emitUiDebug('quick_access.click', {
        entityId: entity.entity_id,
        blocked,
        shortPressHandled: press.shortPressHandled,
        longPressTriggered: press.longPressed,
        reorganizeMode: isReorganizeMode,
      });
      if (press.shortPressHandled || blocked || press.longPressed) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      emitUiDebug('quick_access.click_toggle', {
        entityId: entity.entity_id,
        domain: entity.entity_id.split('.')[0],
        state: liveEntity().state,
      });
      executeEntityPrimaryAction(liveEntity(), { source: 'quick-access-click' });
    });
  } catch (error) {
    console.error('Error setting up press/hold controls:', error);
    emitUiDebug('quick_access.setup_press_hold_error', {
      entityId: entity?.entity_id || null,
      error: error?.message || String(error),
    });
  }
}

function setupLightControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showBrightnessSlider(liveEntity));
  } catch (error) {
    console.error('Error setting up light controls:', error);
  }
}

function setupClimateControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showClimateControls(liveEntity));
  } catch (error) {
    console.error('Error setting up climate controls:', error);
  }
}

function setupFanControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showFanControls(liveEntity));
  } catch (error) {
    console.error('Error setting up fan controls:', error);
  }
}

function setupCoverControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showCoverControls(liveEntity));
  } catch (error) {
    console.error('Error setting up cover controls:', error);
  }
}

function setupMediaPlayerControls(div, entity) {
  try {
    if (!div || !entity) return;

    // Get media info
    const mediaTitle = entity.attributes?.media_title || '';
    const mediaArtist = entity.attributes?.media_artist || '';
    const mediaAlbum = entity.attributes?.media_album_name || '';
    const isPlaying = entity.state === 'playing';
    const isOff = entity.state === 'off' || entity.state === 'idle';
    // A line that does not fit is cut with an ellipsis, so the full text is its tooltip.
    const mediaLine = (className, text) =>
      `<div class="${className}" title="${escapeHtmlAttribute(text)}">${utils.escapeHtml(text)}</div>`;

    // Create media info display
    let mediaInfo = '';
    if (mediaTitle) {
      // Show title and artist on separate lines, album only if there's space
      mediaInfo = `<div class="media-info">
        ${mediaLine('media-title', mediaTitle)}
        ${mediaArtist ? mediaLine('media-artist', mediaArtist) : ''}
        ${mediaAlbum && !mediaArtist ? mediaLine('media-album', mediaAlbum) : ''}
      </div>`;
    } else {
      mediaInfo = `<div class="media-info"><div class="media-title">${utils.escapeHtml(getMediaFallbackText(entity))}</div></div>`;
    }

    // Update the control info section (no inline controls; whole tile toggles)
    const controlInfo = div.querySelector('.control-info');
    if (controlInfo) {
      const nextInfoMarkup = `
        <div class="control-name">${utils.escapeHtml(utils.getEntityDisplayName(entity))}</div>
        ${mediaInfo}
      `;
      if (controlInfo.innerHTML !== nextInfoMarkup) {
        controlInfo.innerHTML = nextInfoMarkup;
      }
    }

    // Update album art in the icon - show when media info is present
    const controlIcon = div.querySelector('.control-icon');
    if (controlIcon) {
      // Save the original icon on first setup
      if (!controlIcon.dataset.defaultIcon) {
        controlIcon.dataset.defaultIcon = controlIcon.innerHTML;
      }

      const artworkUrl = getMediaArtworkSource(entity);

      // Show artwork when media info is present (playing or paused with media loaded)
      // Only hide when idle/off, unavailable or no media info available
      const hasMediaInfo = mediaTitle && !isOff && entity.state !== 'unavailable';
      const normalizedArtworkTarget = normalizeMediaArtworkTarget(artworkUrl);
      if (hasMediaInfo && normalizedArtworkTarget) {
        // Keep HA-relative paths relative. The main-process protocol uses that boundary to decide
        // whether the Home Assistant bearer token should be attached.
        const urlToEncode = normalizedArtworkTarget;

        // Encode URL in base64 for the ha:// protocol
        const encodedUrl = utils.base64Encode(urlToEncode);
        const retryKey = encodedUrl;

        // Add cache buster for better updates (rounded to 30 seconds to allow caching)
        const now = Date.now();
        pruneExpiredArtworkRetryEntries(now);
        const cacheBuster = Math.floor(now / 30000);
        const proxyUrl = getRendererHost().resolveMediaUrl({
          kind: 'media_artwork',
          url: urlToEncode,
          cacheKey: cacheBuster,
        });
        const retryAt = failedMediaArtworkRetryAtByUrl.get(retryKey) || 0;
        const skipForRecentFailure = retryAt > now;

        // The proxy URL carries a 30 s cache bucket, so it changes without the picture doing so.
        // The picture is the same while its target is, and replacing it would blank it.
        const existingImg = controlIcon.querySelector('.media-player-artwork');
        const existingTarget = existingImg ? existingImg.dataset.artworkTarget : null;
        if (
          !skipForRecentFailure &&
          (existingTarget !== urlToEncode || !controlIcon.classList.contains('has-artwork'))
        ) {
          // Replace icon with album art image only when the source changed.
          const img = document.createElement('img');
          img.src = proxyUrl;
          img.dataset.artworkTarget = urlToEncode;
          img.alt = t('Album art');
          img.className = 'media-player-artwork';
          img.onload = function () {
            failedMediaArtworkRetryAtByUrl.delete(retryKey);
          };
          img.onerror = function () {
            // Restore original icon on error
            failedMediaArtworkRetryAtByUrl.set(retryKey, Date.now() + MEDIA_ARTWORK_RETRY_DELAY_MS);
            const icon = this.parentElement;
            if (icon && icon.dataset.defaultIcon) {
              icon.innerHTML = icon.dataset.defaultIcon;
              icon.classList.remove('has-artwork');
            }
          };
          controlIcon.innerHTML = '';
          controlIcon.appendChild(img);
          controlIcon.classList.add('has-artwork');
        } else if (
          skipForRecentFailure &&
          controlIcon.classList.contains('has-artwork') &&
          existingTarget !== urlToEncode &&
          controlIcon.dataset.defaultIcon
        ) {
          // Avoid rapid fallback/restore churn while an artwork URL is failing repeatedly.
          controlIcon.innerHTML = controlIcon.dataset.defaultIcon;
          controlIcon.classList.remove('has-artwork');
        }
      } else {
        // No media info or no artwork - show original icon
        if (controlIcon.classList.contains('has-artwork') && controlIcon.dataset.defaultIcon) {
          controlIcon.innerHTML = controlIcon.dataset.defaultIcon;
          controlIcon.classList.remove('has-artwork');
        }
      }
    }

    // Only set up event listeners once
    if (!div.dataset.mediaControlsSetup) {
      div.dataset.mediaControlsSetup = 'true';

      // Make entire tile a play/pause toggle with long-press for details
      let pressTimer = null;
      let longPressTriggered = false;

      const startPress = (_e) => {
        if (shouldBlockInteraction(div)) return;
        longPressTriggered = false;
        if (pressTimer) {
          clearTimeout(pressTimer);
          activePressTimers.delete(pressTimer);
        }
        pressTimer = setTimeout(() => {
          longPressTriggered = true;
          activePressTimers.delete(pressTimer);
          const currentEntity = state.STATES[entity.entity_id];
          if (currentEntity) showMediaDetail(currentEntity);
        }, 500);
        activePressTimers.add(pressTimer);
      };

      const cancelPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          activePressTimers.delete(pressTimer);
        }
      };

      div.addEventListener('mousedown', startPress);
      div.addEventListener('mouseup', cancelPress);
      div.addEventListener('mouseleave', cancelPress);

      div.addEventListener('click', (e) => {
        if (shouldBlockInteraction(div) || longPressTriggered) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const currentEntity = state.STATES[entity.entity_id];
        if (!currentEntity) return;
        executeEntityPrimaryAction(currentEntity, { source: 'quick-access-click' });
      });
    }

    // Update data attributes for styling (always update these)
    div.setAttribute('data-state', entity.state);
    div.setAttribute('data-media-playing', isPlaying ? 'true' : 'false');
  } catch (error) {
    console.error('Error setting up media player controls:', error);
  }
}

// Return desired grid span for an entity (configurable per entity)
function getTileSpan(entity) {
  try {
    const id = entity.entity_id;
    const spanCfg = state.CONFIG.tileSpans && state.CONFIG.tileSpans[id];
    if (Number.isInteger(spanCfg) && spanCfg > 0) return spanCfg;
    // Media players use 2-column span for better information display with centered layout
    return id.startsWith('media_player.') ? 2 : 1;
  } catch {
    return entity.entity_id.startsWith('media_player.') ? 2 : 1;
  }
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

function getMediaTimeline(entity) {
  const duration = parseMediaSeconds(entity?.attributes?.media_duration) ?? 0;
  const basePosition = parseMediaSeconds(entity?.attributes?.media_position) ?? 0;

  const updatedAtRaw = entity?.attributes?.media_position_updated_at;
  const updatedAtValue = updatedAtRaw ? new Date(updatedAtRaw).getTime() : 0;
  const updatedAt = Number.isFinite(updatedAtValue) ? updatedAtValue : 0;

  let currentPosition = basePosition;
  if (entity?.state === 'playing' && updatedAt > 0 && hasLiveState(entity.entity_id)) {
    const elapsedSinceUpdate = Math.max(0, (Date.now() - updatedAt) / 1000);
    currentPosition = basePosition + elapsedSinceUpdate;
  }

  if (duration > 0) {
    currentPosition = Math.min(currentPosition, duration);
  }

  return {
    duration,
    currentPosition: Math.max(0, currentPosition),
  };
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

function clampRange(value, min, max) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return min;
  return Math.max(min, Math.min(max, numericValue));
}

function getMediaSeekTarget(entity, deltaSeconds) {
  if (!hasMediaSeekData(entity)) return null;

  const delta = Number(deltaSeconds);
  if (!Number.isFinite(delta)) return null;

  const { duration, currentPosition } = getMediaTimeline(entity);
  const maxPosition = duration > 0 ? duration : Number.POSITIVE_INFINITY;
  const nextPosition = Math.max(0, Math.min(maxPosition, currentPosition + delta));

  return Math.round(nextPosition);
}

function rgbToHex(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return '#FFFFFF';
  const channels = rgb
    .slice(0, 3)
    .map((channel) => clampRange(Math.round(Number(channel) || 0), 0, 255));
  return `#${channels
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

function getLightColorTempRange(attributes = {}) {
  const minKelvinValue = Number(attributes.min_color_temp_kelvin);
  const maxKelvinValue = Number(attributes.max_color_temp_kelvin);
  if (
    Number.isFinite(minKelvinValue) &&
    Number.isFinite(maxKelvinValue) &&
    minKelvinValue > 0 &&
    maxKelvinValue > 0
  ) {
    return {
      min: Math.min(minKelvinValue, maxKelvinValue),
      max: Math.max(minKelvinValue, maxKelvinValue),
    };
  }

  const minFromMireds = miredsToKelvin(attributes.max_mireds);
  const maxFromMireds = miredsToKelvin(attributes.min_mireds);
  if (minFromMireds && maxFromMireds) {
    return {
      min: Math.min(minFromMireds, maxFromMireds),
      max: Math.max(minFromMireds, maxFromMireds),
    };
  }

  return { min: 2000, max: 6500 };
}

// The light's colour temperature, or null when it reports none: a light in RGB mode has no colour
// temperature, and the middle of the range is not one.
function getInitialLightColorTempKelvin(attributes = {}, range) {
  const kelvinValue = Number(attributes.color_temp_kelvin);
  if (Number.isFinite(kelvinValue) && kelvinValue > 0) {
    return clampRange(Math.round(kelvinValue), range.min, range.max);
  }

  const kelvinFromMireds = miredsToKelvin(attributes.color_temp);
  if (kelvinFromMireds) {
    return clampRange(kelvinFromMireds, range.min, range.max);
  }

  return null;
}

function getSupportedLightColorModes(attributes = {}) {
  return Array.isArray(attributes.supported_color_modes)
    ? attributes.supported_color_modes.map((mode) => String(mode))
    : [];
}

function supportsLightColor(attributes = {}) {
  return getSupportedLightColorModes(attributes).some((mode) => LIGHT_COLOR_MODES.has(mode));
}

function supportsLightColorTemp(attributes = {}) {
  return getSupportedLightColorModes(attributes).includes('color_temp');
}

// Which controls the media dialog renders. Lost capabilities only disable a rendered control;
// gained ones and changed choices need the dialog rebuilt.
function getMediaDetailControls(entity) {
  const capabilities = getEntityCapabilities(entity);
  return [
    capabilities.canPreviousTrack,
    capabilities.canNextTrack,
    capabilities.canPlay || capabilities.canPause,
    canSeekMedia(entity),
    capabilities.canSetVolume,
    capabilities.canMute,
    capabilities.canSelectSource && JSON.stringify(capabilities.sourceList),
    capabilities.canSelectSoundMode && JSON.stringify(capabilities.soundModeList),
    capabilities.canGroup,
    capabilities.canShuffle,
    capabilities.canRepeat,
  ];
}

function canJoinSpeakerGroup(player) {
  if (getEntityDomain(player?.entity_id) !== 'media_player') return false;
  const { available, capabilities } = describeEntity(player);
  return available && capabilities.canGroup;
}

function getGroupablePlayers(entityId) {
  return Object.values(state.STATES || {})
    .filter((candidate) => candidate?.entity_id !== entityId && canJoinSpeakerGroup(candidate))
    .sort((a, b) =>
      utils.getEntityDisplayName(a).localeCompare(utils.getEntityDisplayName(b), undefined, {
        sensitivity: 'base',
      })
    );
}

// "+10s" and "−10s" (a real minus), in the active language: the seek buttons say how far they
// jump. The unit comes from Intl, so it needs no string of its own. Arabic wraps the sign in
// direction marks that would put it behind the number, and the transport row keeps its signs in
// front, so the marks go.
function formatSeekStep(seconds) {
  return formatNumber(seconds, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'narrow',
    signDisplay: 'always',
  })
    .replace(/[\u061C\u200E\u200F]/g, '')
    .replace('-', '\u2212');
}

// `replaces` and `focusSelector` rebuild a dialog the user is looking at (the player gained a
// control): the new one takes the old one's place and opener, and focus returns to the same control.
function showMediaDetail(entity, { replaces = null, focusSelector = null } = {}) {
  try {
    ensureEntityCacheScope();
    const renderedControls = getMediaDetailControls(entity);
    const name = utils.escapeHtml(utils.getEntityDisplayName(entity));
    const rawMediaTitle = entity.attributes?.media_title || '';
    const rawMediaArtist = entity.attributes?.media_artist || '';
    const mediaTitle = utils.escapeHtml(rawMediaTitle);
    const mediaArtist = utils.escapeHtml(rawMediaArtist);
    const initialTimeline = getMediaTimeline(entity);
    const mediaCapabilities = getEntityCapabilities(entity);
    const supportsSeek = canSeekMedia(entity);
    const supportsAnyPlaybackToggle = mediaCapabilities.canPlay || mediaCapabilities.canPause;
    const mediaAttributes = entity.attributes || {};
    const supportsVolumeSet = !!mediaCapabilities.canSetVolume;
    const supportsVolumeMute = !!mediaCapabilities.canMute;
    const initialVolume = clampRange(
      Math.round(Number(mediaAttributes.volume_level ?? 0) * 100),
      0,
      100
    );
    const initialMuted = mediaAttributes.is_volume_muted === true;
    const volumeControlsMarkup =
      supportsVolumeSet || supportsVolumeMute
        ? `
          <div class="media-volume-controls">
            ${
              supportsVolumeSet
                ? `
              <div class="media-volume-row">
                <label class="media-volume-label" for="media-volume-slider">${utils.escapeHtml(t('Volume'))}</label>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value="${initialVolume}"
                  id="media-volume-slider"
                  class="media-volume-slider"
                  aria-label="${escapeHtmlAttribute(t('Volume'))}"
                  aria-valuetext="${escapeHtmlAttribute(formatPercent(initialVolume))}"
                />
                <span class="media-volume-value" id="media-volume-value">${formatPercent(initialVolume)}</span>
              </div>
            `
                : ''
            }
            ${
              supportsVolumeMute
                ? `
              <button
                class="media-mute-toggle ${initialMuted ? 'active' : ''}"
                id="media-mute-toggle"
                type="button"
                aria-pressed="${initialMuted ? 'true' : 'false'}"
              >${utils.escapeHtml(t('Mute'))}</button>
            `
                : ''
            }
          </div>
        `
        : '';

    const sourceList = Array.isArray(mediaCapabilities.sourceList)
      ? mediaCapabilities.sourceList
      : [];
    const currentSource = typeof mediaAttributes.source === 'string' ? mediaAttributes.source : '';
    const sourceControlMarkup = mediaCapabilities.canSelectSource
      ? `
          <div class="media-source-control">
            <label class="media-volume-label" for="media-source-select">${utils.escapeHtml(t('Source'))}</label>
            <select id="media-source-select" class="form-control">
              <option value="" disabled hidden ${sourceList.includes(currentSource) ? '' : 'selected'}>${utils.escapeHtml(currentSource || '—')}</option>
              ${sourceList
                .map(
                  (source) =>
                    `<option value="${escapeHtmlAttribute(source)}" ${source === currentSource ? 'selected' : ''}>${utils.escapeHtml(source)}</option>`
                )
                .join('')}
            </select>
          </div>
        `
      : '';
    const soundModes = mediaCapabilities.canSelectSoundMode ? mediaCapabilities.soundModeList : [];
    const currentSoundMode =
      typeof mediaAttributes.sound_mode === 'string' ? mediaAttributes.sound_mode : '';
    const soundModeControlMarkup = soundModes.length
      ? `
          <div class="media-source-control">
            <label class="media-volume-label" for="media-sound-mode-select">${utils.escapeHtml(t('Sound mode'))}</label>
            <select id="media-sound-mode-select" class="form-control">
              <option value="" disabled hidden ${soundModes.includes(currentSoundMode) ? '' : 'selected'}>${utils.escapeHtml(currentSoundMode || '—')}</option>
              ${soundModes
                .map(
                  (mode) =>
                    `<option value="${escapeHtmlAttribute(mode)}" ${mode === currentSoundMode ? 'selected' : ''}>${utils.escapeHtml(mode)}</option>`
                )
                .join('')}
            </select>
          </div>
        `
      : '';
    const groupMembers = mediaCapabilities.groupMembers || [];
    const groupControlMarkup = mediaCapabilities.canGroup
      ? `
          <fieldset class="media-group-control">
            <legend class="media-volume-label">${utils.escapeHtml(t('Speaker group'))}</legend>
            <div class="media-group-list"></div>
            <p class="control-capability-note">${utils.escapeHtml(t('No other speakers can be grouped with this one.'))}</p>
            <div class="media-group-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="media-group-join">${utils.escapeHtml(t('Group speakers'))}</button>
              <button type="button" class="btn btn-secondary btn-sm" id="media-group-unjoin" ${groupMembers.length > 1 ? '' : 'disabled'}>${utils.escapeHtml(t('Leave group'))}</button>
            </div>
          </fieldset>
        `
      : '';
    const initialShuffle = mediaAttributes.shuffle === true;
    const initialRepeat = ['off', 'all', 'one'].includes(mediaAttributes.repeat)
      ? mediaAttributes.repeat
      : 'off';
    const playbackModesMarkup =
      mediaCapabilities.canShuffle || mediaCapabilities.canRepeat
        ? `
          <div class="media-playback-modes">
            ${
              mediaCapabilities.canShuffle
                ? `<button type="button" class="btn btn-secondary btn-sm media-mode-btn ${initialShuffle ? 'active' : ''}" id="media-shuffle-btn" aria-pressed="${initialShuffle ? 'true' : 'false'}">${utils.escapeHtml(t('Shuffle'))}</button>`
                : ''
            }
            ${
              mediaCapabilities.canRepeat
                ? `<button type="button" class="btn btn-secondary btn-sm media-mode-btn ${initialRepeat !== 'off' ? 'active' : ''}" id="media-repeat-btn" data-repeat="${escapeHtmlAttribute(initialRepeat)}">${utils.escapeHtml(t('Repeat'))}: ${utils.escapeHtml(t(initialRepeat === 'one' ? 'One' : initialRepeat === 'all' ? 'All' : 'Off'))}</button>`
                : ''
            }
          </div>
        `
        : '';

    const fmt = (s) => utils.formatDuration(Math.max(0, Math.floor(s)) * 1000);

    const modal = document.createElement('div');
    modal.className = 'modal media-modal';
    modal.innerHTML = `
      <div class="modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="media-close" type="button" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="media-detail-info">
            <div class="media-detail-artwork" hidden></div>
            <div class="media-detail-text">
              <div class="media-detail-title" title="${escapeHtmlAttribute(rawMediaTitle)}">${mediaTitle || '—'}</div>
              <div class="media-detail-artist" title="${escapeHtmlAttribute(rawMediaArtist)}" ${mediaArtist ? '' : 'hidden'}>${mediaArtist}</div>
              <div class="media-detail-caption"></div>
            </div>
          </div>
          <div class="media-progress">
            <div class="media-time-row">
              <span id="media-current">${fmt(initialTimeline.currentPosition)}</span>
              <span id="media-total">${initialTimeline.duration ? fmt(initialTimeline.duration) : '--:--'}</span>
            </div>
            <div class="media-progress-track" role="progressbar" aria-labelledby="media-progress-label" aria-valuemin="0" aria-valuemax="100">
              <div class="media-progress-fill" id="media-progress-fill" style="width: 0%"></div>
            </div>
            <span class="sr-only" id="media-progress-label">${utils.escapeHtml(t('Position'))}</span>
          </div>
          ${volumeControlsMarkup}
          <div class="media-detail-controls">
            ${mediaCapabilities.canPreviousTrack ? `<button class="btn media-detail-prev-btn" data-action="previous_track" title="${escapeHtmlAttribute(t('Previous'))}" aria-label="${escapeHtmlAttribute(t('Previous track'))}"></button>` : ''}
            ${supportsSeek ? `<button class="btn media-detail-seek-btn" data-action="seek_relative" data-seek-delta="-10" title="${escapeHtmlAttribute(t('Rewind 10 seconds'))}" aria-label="${escapeHtmlAttribute(t('Rewind 10 seconds'))}">${formatSeekStep(-10)}</button>` : ''}
            ${supportsAnyPlaybackToggle ? `<button class="btn play-pause-btn media-detail-play-btn" data-action="play_pause" title="${escapeHtmlAttribute(t('Play/Pause'))}" aria-label="${escapeHtmlAttribute(t('Play or pause'))}"></button>` : ''}
            ${supportsSeek ? `<button class="btn media-detail-seek-btn" data-action="seek_relative" data-seek-delta="10" title="${escapeHtmlAttribute(t('Forward 10 seconds'))}" aria-label="${escapeHtmlAttribute(t('Forward 10 seconds'))}">${formatSeekStep(10)}</button>` : ''}
            ${mediaCapabilities.canNextTrack ? `<button class="btn media-detail-next-btn" data-action="next_track" title="${escapeHtmlAttribute(t('Next'))}" aria-label="${escapeHtmlAttribute(t('Next track'))}"></button>` : ''}
            ${
              !mediaCapabilities.canPreviousTrack &&
              !supportsSeek &&
              !supportsAnyPlaybackToggle &&
              !mediaCapabilities.canNextTrack
                ? `<span class="control-capability-note">${utils.escapeHtml(t("This player can't be controlled from here."))}</span>`
                : ''
            }
          </div>
          ${playbackModesMarkup}
          ${sourceControlMarkup}
          ${soundModeControlMarkup}
          ${groupControlMarkup}
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="media-close-footer">${utils.escapeHtml(t('Close'))}</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, entity);
    attachOpenInHomeAssistantHeaderButton(modal, entity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'media-detail-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: entity.entity_id,
    });

    // Set SVG icons for media controls
    // setIconContent already imported at top
    const prevBtn = modal.querySelector('.media-detail-prev-btn');
    const playBtn = modal.querySelector('.media-detail-play-btn');
    const nextBtn = modal.querySelector('.media-detail-next-btn');

    if (prevBtn) setIconContent(prevBtn, 'skipPrevious', { size: 20 });
    if (nextBtn) setIconContent(nextBtn, 'skipNext', { size: 20 });
    if (playBtn) {
      const isPlaying = entity.state === 'playing';
      setIconContent(playBtn, isPlaying ? 'pause' : 'play', { size: 24 });
      playBtn.dataset.playbackIcon = isPlaying ? 'pause' : 'play';
      if (isPlaying) playBtn.classList.add('playing');
    }

    const closeBtns = modal.querySelectorAll('#media-close, #media-close-footer');
    const progressFill = modal.querySelector('#media-progress-fill');
    const curEl = modal.querySelector('#media-current');
    const totalEl = modal.querySelector('#media-total');
    const progressTrack = modal.querySelector('.media-progress-track');
    const volumeSlider = modal.querySelector('#media-volume-slider');
    const volumeValue = modal.querySelector('#media-volume-value');
    const muteToggle = modal.querySelector('#media-mute-toggle');

    // Once Home Assistant removes the player, the opening snapshot must not keep its metadata or
    // controls alive.
    let removed = false;
    const liveMedia = () =>
      removed
        ? {
            ...entity,
            state: 'unavailable',
            attributes: {
              friendly_name: entity.attributes?.friendly_name,
              supported_features: entity.attributes?.supported_features,
            },
          }
        : state.STATES[entity.entity_id] || entity;

    const getLiveTimeline = () => getMediaTimeline(liveMedia());

    // Focus stays on a slider after a drag, so it cannot be the test for "being adjusted": the
    // volume the player settled on would never show.
    const isVolumeHeld = trackSliderGrip(volumeSlider, () => updateVolumeControls());
    // A volume edit is under way from the first input until the player has answered the command it
    // sent: the arrow keys never hold the slider, and a drag lets go before the runner sends the
    // last value. A live update in that time would put the old volume back under the user's hand.
    const volumeCommands = trackDeviceCommands();
    let missedVolumeUpdate = false;
    const isVolumeBeingSet = () => isVolumeHeld() || volumeCommands.pending;
    const updateVolumeControls = () => {
      const currentEntity = liveMedia();
      const attrs = currentEntity.attributes || {};
      missedVolumeUpdate = isVolumeBeingSet();
      if (volumeSlider && volumeValue && !missedVolumeUpdate) {
        // An off player reports no volume; show that instead of a made-up 0%.
        if (attrs.volume_level == null || !Number.isFinite(Number(attrs.volume_level))) {
          volumeValue.textContent = '—';
        } else {
          const volume = clampRange(Math.round(Number(attrs.volume_level) * 100), 0, 100);
          volumeSlider.value = String(volume);
          const volumeText = formatPercent(volume);
          volumeValue.textContent = volumeText;
          volumeSlider.setAttribute('aria-valuetext', volumeText);
        }
      }
      if (muteToggle) {
        const isMuted = attrs.is_volume_muted === true;
        muteToggle.classList.toggle('active', isMuted);
        muteToggle.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
      }
    };

    let tick;
    const updateProgress = () => {
      const timeline = getLiveTimeline();
      curEl.textContent = fmt(timeline.currentPosition);
      if (totalEl) totalEl.textContent = timeline.duration ? fmt(timeline.duration) : '--:--';
      if (progressFill) {
        const pct =
          timeline.duration > 0
            ? Math.max(0, Math.min(100, (timeline.currentPosition / timeline.duration) * 100))
            : 0;
        progressFill.style.width = pct + '%';
        progressTrack?.setAttribute('aria-valuenow', String(Math.round(pct)));
      }
    };
    const syncProgressTimer = () => {
      clearInterval(tick);
      tick = null;
      if (!document.hidden && hasLiveState(entity.entity_id) && liveMedia().state === 'playing') {
        tick = setInterval(updateProgress, 1000);
      }
    };

    // Wire up controls
    const updatePlayPauseBtn = () => {
      const currentEntity = liveMedia();
      const isCurrentlyPlaying = currentEntity.state === 'playing';
      const canTogglePlayback = canPerformMediaAction(
        currentEntity,
        isCurrentlyPlaying ? 'pause' : 'play'
      );
      const pp = modal.querySelector('.play-pause-btn');
      if (pp) {
        // setIconContent already imported at top
        const iconName = isCurrentlyPlaying ? 'pause' : 'play';
        if (pp.dataset.playbackIcon !== iconName) {
          setIconContent(pp, iconName, { size: 24 });
          pp.dataset.playbackIcon = iconName;
        }
        pp.classList.toggle('playing', isCurrentlyPlaying);
        pp.disabled = !canTogglePlayback;
        pp.setAttribute('aria-disabled', canTogglePlayback ? 'false' : 'true');
      }
      return { canTogglePlayback, isCurrentlyPlaying };
    };

    modal.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn');
      if (!btn || btn.disabled) return;
      const action = btn.dataset.action;
      if (action === 'previous_track' || action === 'next_track') {
        callMediaPlayerService(entity.entity_id, action);
      } else if (action === 'seek_relative') {
        callMediaPlayerService(entity.entity_id, 'seek_relative', {
          deltaSeconds: Number(btn.dataset.seekDelta),
        });
      } else if (action === 'play_pause') {
        const { canTogglePlayback, isCurrentlyPlaying } = updatePlayPauseBtn();
        if (!canTogglePlayback) return;
        callMediaPlayerService(entity.entity_id, isCurrentlyPlaying ? 'pause' : 'play');
        // Optimistically update UI
        setTimeout(() => updatePlayPauseBtn(), 100);
      }
    });

    if (volumeSlider) {
      volumeSlider.addEventListener('input', (e) => {
        if (!canPerformMediaAction(liveMedia(), 'volume_set')) return;
        const value = clampRange(Math.round(Number(e.target.value)), 0, 100);
        const volumeText = formatPercent(value);
        if (volumeValue) volumeValue.textContent = volumeText;
        volumeSlider.setAttribute('aria-valuetext', volumeText);
        const finish = volumeCommands.begin();
        runEntityAction(liveMedia(), 'volume', value / 100).then((outcome) => {
          if (!finish()) return;
          // A later value of the same drag took this one's place and will answer for it.
          if (outcome.superseded) return;
          // What the player reported meanwhile is shown now. A command that failed or was never
          // sent, because the player stopped accepting it, leaves the slider where the user put
          // it, so it goes back to the volume the player still has.
          if (modal.isConnected && (missedVolumeUpdate || !outcome.ok || !outcome.sent)) {
            updateVolumeControls();
          }
        });
      });
    }

    if (muteToggle) {
      muteToggle.addEventListener('click', () => {
        if (!canPerformMediaAction(liveMedia(), 'volume_mute')) return;
        const nextMuted = muteToggle.getAttribute('aria-pressed') !== 'true';
        muteToggle.classList.toggle('active', nextMuted);
        muteToggle.setAttribute('aria-pressed', nextMuted ? 'true' : 'false');
        callMediaPlayerService(entity.entity_id, 'volume_mute', {
          isVolumeMuted: nextMuted,
        });
      });
    }

    const sourceSelect = modal.querySelector('#media-source-select');
    if (sourceSelect) {
      sourceSelect.addEventListener('change', () => {
        const nextSource = sourceSelect.value;
        if (!nextSource) return;
        void runEntityAction(liveMedia(), 'select_source', nextSource);
      });
    }

    const soundModeSelect = modal.querySelector('#media-sound-mode-select');
    if (soundModeSelect) {
      soundModeSelect.addEventListener('change', () => {
        if (soundModeSelect.value)
          void runEntityAction(liveMedia(), 'select_sound_mode', soundModeSelect.value);
      });
    }

    const groupList = modal.querySelector('.media-group-list');
    const groupBoxes = new Map();
    const groupJoinBtn = modal.querySelector('#media-group-join');
    const groupUnjoinBtn = modal.querySelector('#media-group-unjoin');
    const checkedGroupIds = () =>
      [...groupList.querySelectorAll('input:checked:not(:disabled)')].map(
        (box) => box.dataset.entityId
      );
    groupList?.addEventListener('change', () => {
      groupJoinBtn.disabled = checkedGroupIds().length === 0;
    });
    // Keep the group and its pending choices in place as speakers come and go. A full
    // dialog replacement would briefly drop focus, allowing a second report to reset them.
    const syncSpeakers = () => {
      if (!groupList) return;
      const players = getGroupablePlayers(entity.entity_id);
      const ids = new Set(players.map((player) => player.entity_id));
      for (const [id, box] of groupBoxes) {
        if (ids.has(id)) continue;
        box.parentElement.remove();
        groupBoxes.delete(id);
      }
      const members = getEntityCapabilities(liveMedia()).groupMembers || [];
      players.forEach((player, index) => {
        const id = player.entity_id;
        let box = groupBoxes.get(id);
        if (!box) {
          const label = document.createElement('label');
          label.className = 'media-group-option';
          box = document.createElement('input');
          box.type = 'checkbox';
          box.dataset.entityId = id;
          box.checked = members.includes(id);
          label.append(box, document.createElement('span'));
          groupBoxes.set(id, box);
        }
        box.id = `media-group-member-${index}`;
        box.nextElementSibling.textContent = utils.getEntityDisplayName(player);
        const row = box.parentElement;
        if (groupList.children[index] !== row)
          groupList.insertBefore(row, groupList.children[index] || null);
      });
      groupList.classList.toggle('hidden', !players.length);
      groupList.nextElementSibling.hidden = players.length > 0;
      groupJoinBtn.hidden = !players.length;
    };
    if (groupJoinBtn) {
      groupJoinBtn.addEventListener('click', () => {
        void runEntityAction(liveMedia(), 'join', checkedGroupIds()).then((outcome) => {
          if (outcome.ok && outcome.sent) dialogs.showToast(t('Command sent'), 'success');
        });
      });
    }
    if (groupUnjoinBtn) {
      groupUnjoinBtn.addEventListener('click', () => {
        void runEntityAction(liveMedia(), 'unjoin').then((outcome) => {
          if (outcome.ok && outcome.sent) dialogs.showToast(t('Command sent'), 'success');
        });
      });
    }

    const shuffleBtn = modal.querySelector('#media-shuffle-btn');
    if (shuffleBtn) {
      shuffleBtn.addEventListener('click', () => {
        const nextShuffle = shuffleBtn.getAttribute('aria-pressed') !== 'true';
        shuffleBtn.classList.toggle('active', nextShuffle);
        shuffleBtn.setAttribute('aria-pressed', nextShuffle ? 'true' : 'false');
        void runEntityAction(liveMedia(), 'shuffle', nextShuffle);
      });
    }

    const repeatBtn = modal.querySelector('#media-repeat-btn');
    const formatRepeatLabel = (mode) =>
      `${t('Repeat')}: ${t(mode === 'one' ? 'One' : mode === 'all' ? 'All' : 'Off')}`;
    if (repeatBtn) {
      repeatBtn.addEventListener('click', () => {
        const current = repeatBtn.dataset.repeat || 'off';
        const nextRepeat = current === 'off' ? 'all' : current === 'all' ? 'one' : 'off';
        repeatBtn.dataset.repeat = nextRepeat;
        repeatBtn.classList.toggle('active', nextRepeat !== 'off');
        repeatBtn.textContent = formatRepeatLabel(nextRepeat);
        void runEntityAction(liveMedia(), 'repeat', nextRepeat);
      });
    }

    const artworkBox = modal.querySelector('.media-detail-artwork');
    const captionEl = modal.querySelector('.media-detail-caption');
    // The picture follows the player's artwork target, so a state change that leaves it alone
    // does not redraw it.
    const renderArtwork = (currentEntity) => {
      const target =
        currentEntity.state === 'unavailable'
          ? null
          : normalizeMediaArtworkTarget(getMediaArtworkSource(currentEntity));
      if ((artworkBox.dataset.artworkTarget || '') === (target || '')) return;
      artworkBox.dataset.artworkTarget = target || '';
      artworkBox.replaceChildren();
      artworkBox.hidden = !target;
      if (!target) return;
      const img = document.createElement('img');
      img.alt = t('Album art');
      img.src = buildMediaArtworkProxyUrl(target);
      img.onerror = () => {
        // A picture replaced while it loaded fails into a box that holds the newer one, which
        // would be cleared and, its target being the one on record, never drawn again.
        if (img.parentNode !== artworkBox) return;
        artworkBox.replaceChildren();
        artworkBox.hidden = true;
      };
      artworkBox.appendChild(img);
    };

    const renderMedia = () => {
      const currentEntity = liveMedia();
      const attrs = currentEntity.attributes || {};
      const titleText = attrs.media_title || '—';
      const titleEl = modal.querySelector('.media-detail-title');
      titleEl.textContent = titleText;
      titleEl.title = attrs.media_title || '';
      const artist = modal.querySelector('.media-detail-artist');
      artist.textContent = attrs.media_artist || '';
      artist.title = attrs.media_artist || '';
      artist.hidden = !attrs.media_artist;
      // Where it is playing: the state, then the app or input the player names.
      captionEl.textContent = [
        utils.getEntityDisplayState(currentEntity),
        attrs.app_name || attrs.source,
      ]
        .filter(Boolean)
        .join(' · ');
      renderArtwork(currentEntity);
      showUnavailableDialogState(modal, currentEntity);
      for (const control of modal.querySelectorAll('[data-action]')) {
        const action =
          control.dataset.action === 'play_pause'
            ? currentEntity.state === 'playing'
              ? 'pause'
              : 'play'
            : control.dataset.action;
        control.disabled = !canPerformMediaAction(currentEntity, action);
        control.setAttribute('aria-disabled', String(control.disabled));
      }
      if (volumeSlider) volumeSlider.disabled = !canPerformMediaAction(currentEntity, 'volume_set');
      if (muteToggle) muteToggle.disabled = !canPerformMediaAction(currentEntity, 'volume_mute');
      const liveCaps = describeEntity(currentEntity).capabilities;
      const isUnavailable =
        currentEntity.state === 'unavailable' || !hasLiveState(entity.entity_id);
      if (sourceSelect) {
        sourceSelect.disabled = isUnavailable || !liveCaps.canSelectSource;
        // A source the list does not name (or none at all) shows as itself, not as the first entry.
        const currentSource = typeof attrs.source === 'string' ? attrs.source : '';
        const listed = [...sourceSelect.options].some(
          (option) => option.value && option.value === currentSource
        );
        if (!listed) sourceSelect.options[0].textContent = currentSource || '—';
        if (document.activeElement !== sourceSelect)
          sourceSelect.value = listed ? currentSource : '';
      }
      if (soundModeSelect) {
        soundModeSelect.disabled = isUnavailable || !liveCaps.canSelectSoundMode;
        const currentMode = typeof attrs.sound_mode === 'string' ? attrs.sound_mode : '';
        const listed = [...soundModeSelect.options].some(
          (option) => option.value && option.value === currentMode
        );
        if (!listed) soundModeSelect.options[0].textContent = currentMode || '—';
        if (document.activeElement !== soundModeSelect)
          soundModeSelect.value = listed ? currentMode : '';
      }
      if (groupJoinBtn || groupUnjoinBtn) {
        const members = liveCaps.groupMembers || [];
        const canGroupNow = !isUnavailable && liveCaps.canGroup;
        groupBoxes.forEach((box) => {
          const member = state.STATES?.[box.dataset.entityId];
          box.disabled =
            !canGroupNow ||
            !hasLiveState(box.dataset.entityId) ||
            !isEntityAvailable(member) ||
            !getEntityCapabilities(member).canGroup;
          // What the group is now, unless the person is in the middle of choosing.
          if (!modal.querySelector('.media-group-control').contains(document.activeElement))
            box.checked = members.includes(box.dataset.entityId);
        });
        if (groupJoinBtn) groupJoinBtn.disabled = !canGroupNow || checkedGroupIds().length === 0;
        if (groupUnjoinBtn) groupUnjoinBtn.disabled = !canGroupNow || members.length < 2;
      }
      if (shuffleBtn) {
        const isShuffled = attrs.shuffle === true;
        shuffleBtn.disabled = isUnavailable || !liveCaps.canShuffle;
        shuffleBtn.classList.toggle('active', isShuffled);
        shuffleBtn.setAttribute('aria-pressed', isShuffled ? 'true' : 'false');
      }
      if (repeatBtn) {
        const currentRepeat = ['one', 'all'].includes(attrs.repeat) ? attrs.repeat : 'off';
        repeatBtn.disabled = isUnavailable || !liveCaps.canRepeat;
        repeatBtn.dataset.repeat = currentRepeat;
        repeatBtn.classList.toggle('active', currentRepeat !== 'off');
        repeatBtn.textContent = formatRepeatLabel(currentRepeat);
      }
      updatePlayPauseBtn();
      updateVolumeControls();
      updateProgress();
    };
    let unsubscribe = () => {};
    const onVisibilityChange = () => {
      if (document.hidden) {
        clearInterval(tick);
        tick = null;
      } else {
        refreshMedia();
      }
    };
    const stopUpdates = () => {
      clearInterval(tick);
      tick = null;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
    // Updates are pushed by entity state changes; progress only ticks while playing and visible.
    const refreshMedia = ({ connectionChanged = false } = {}) => {
      if (!modal.isConnected) {
        stopUpdates();
        return;
      }
      const currentEntity = liveMedia();
      if (
        getMediaDetailControls(currentEntity).some(
          (supported, index) => supported && supported !== renderedControls[index]
        )
      ) {
        // Controls are only rendered for the capabilities the player had at open, so rebuild
        // the dialog in place when it gains one, keeping focus on the same control.
        const focused = modal.contains(document.activeElement) ? document.activeElement : null;
        const focusSelector = focused?.id
          ? `#${focused.id}`
          : focused?.dataset?.action
            ? `[data-action="${focused.dataset.action}"]${focused.dataset.seekDelta ? `[data-seek-delta="${focused.dataset.seekDelta}"]` : ''}`
            : null;
        isClosing = true;
        entityDetailClosers.delete(closeModal);
        stopUpdates();
        showMediaDetail(currentEntity, { replaces: modal, focusSelector });
        modal.remove();
        return;
      }
      if (document.hidden && !connectionChanged) return;
      if (connectionChanged && hasLiveState(entity.entity_id)) syncSpeakers();
      renderMedia();
      syncProgressTimer();
    };
    const stopFollowingPlayer = followDeviceDialog(
      modal,
      entity,
      (next, options) => {
        removed = !next;
        refreshMedia(options);
      },
      { services: true, isMember: (id) => groupBoxes.has(id) }
    );
    // A speaker missing or unavailable in the snapshot has no checkbox to follow yet.
    // Recheck the list only when a player's eligibility changes.
    const stopFollowingSpeakers = mediaCapabilities.canGroup
      ? state.subscribeStates(
          (states, id) => {
            if (!id || id === entity.entity_id || !id.startsWith('media_player.')) return;
            if (groupBoxes.has(id) !== canJoinSpeakerGroup(states[id])) {
              refreshMedia({ connectionChanged: true });
            }
          },
          { live: true }
        )
      : null;
    unsubscribe = () => {
      stopFollowingPlayer();
      stopFollowingSpeakers?.();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Close handlers
    let isClosing = false;
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      stopUpdates();
      void dialogs.closeDialog(modal, { remove: true });
    };
    entityDetailClosers.add(closeModal);
    closeBtns.forEach((b) => b && (b.onclick = closeModal));

    // Init
    syncSpeakers();
    renderMedia();
    syncProgressTimer();

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);
  } catch (error) {
    console.error('Error showing media details:', error);
  }
}

function updateMediaEntityPosition(entityId, seekPosition) {
  const currentEntity = state.STATES?.[entityId];
  if (!currentEntity || !Number.isFinite(seekPosition)) return;

  const updatedEntity = {
    ...currentEntity,
    attributes: {
      ...(currentEntity.attributes || {}),
      media_position: seekPosition,
      media_position_updated_at: new Date().toISOString(),
    },
  };

  state.setEntityState(updatedEntity);

  if (state.CONFIG?.primaryMediaPlayer === entityId) {
    updateMediaSeekBar(updatedEntity);
  }
}

// The media controls' actions, as the runner names them.
const MEDIA_PLAYER_ACTIONS = {
  play: 'play',
  pause: 'pause',
  next_track: 'next_track',
  previous_track: 'previous_track',
  volume_set: 'volume',
  volume_mute: 'mute',
};

// Resolves to Home Assistant's response, null when the command failed, or undefined when none was
// sent because the player does not take it.
function callMediaPlayerService(entityId, action, options = {}) {
  try {
    const generation = ensureEntityCacheScope();
    const started = deviceSession();
    const entity = state.STATES[entityId];
    if (!canPerformMediaAction(entity, action)) return;
    let command;
    if (action === 'seek_relative') {
      const seekPosition = getMediaSeekTarget(entity, options.deltaSeconds);
      if (seekPosition == null) return;
      command = runEntityAction(entity, 'seek', seekPosition).then((outcome) => {
        if (
          outcome.ok &&
          outcome.sent &&
          started === deviceSession() &&
          generation === ensureEntityCacheScope()
        ) {
          updateMediaEntityPosition(entityId, seekPosition);
        }
        return outcome;
      });
    } else if (MEDIA_PLAYER_ACTIONS[action]) {
      const value =
        action === 'volume_set'
          ? clampRange(Number(options.volumeLevel), 0, 1)
          : action === 'volume_mute'
            ? !!options.isVolumeMuted
            : undefined;
      command = runEntityAction(entity, MEDIA_PLAYER_ACTIONS[action], value);
    } else {
      console.warn('Unknown media player action:', action);
      return;
    }
    return command.then((outcome) => {
      if (!outcome.sent) return undefined;
      return outcome.ok ? outcome.result : null;
    });
  } catch (error) {
    console.error('Error calling media player service:', error);
    dialogs.showToast(t('Failed to control media player'), 'error', 3000);
    return undefined;
  }
}

// The question is about the device as it was when asked. Cancel it when that session ends,
// including when a confirmation click and a disconnect occur on the same turn.
async function confirmDeviceAction(entity, title, message, options) {
  if (!hasLiveState(entity.entity_id)) return false;
  const started = deviceSession();
  const unsubscribe = subscribeDeviceConnection(() => {
    if (!hasLiveState(entity.entity_id)) document.getElementById('confirm-cancel-btn')?.click();
  });
  try {
    const confirmed = await dialogs.showConfirm(title, message, options);
    return confirmed === true && started === deviceSession();
  } finally {
    unsubscribe();
  }
}

// Unlocking a door is the one toggle that cannot be taken back by pressing it again, so a click on
// a tile asks first, and so does an Unlock hotkey (executeHotkeyAction). Locking stays one click.
async function confirmThenUnlock(entity) {
  const name = utils.getEntityDisplayName(entity);
  const confirmed = await confirmDeviceAction(
    entity,
    t('Unlock {{name}}', { name }),
    t('Are you sure?'),
    {
      confirmText: t('Unlock'),
      confirmClass: 'btn-primary',
    }
  );
  if (!confirmed) return;
  // The lock may have changed while the question was open.
  const live = state.STATES?.[entity.entity_id];
  if (live?.state === 'locked') toggleEntity(live);
}

// What a click on the entity's tile runs, when it runs something rather than open a dialog.
function toggleEntity(entity, { confirmUnlock = false } = {}) {
  try {
    entity = state.STATES?.[entity?.entity_id] || entity;
    const description = describeEntity(entity);
    if (!description.available) return;
    // A script that asks for fields is filled in first; one that asks for none runs on this click.
    if (getEntityDomain(entity.entity_id) === 'script') {
      // The new state can arrive before the service that declares the script's inputs.
      if (hasLiveState(entity.entity_id) && !hasLiveServices()) return;
      const fields = getScriptFields(state.SERVICES, entity.entity_id);
      if (fields) {
        showScriptFieldsForm(entity, fields);
        return;
      }
    }
    // A tap while offline can still show the last reading, but can never queue a toggle.
    if (!hasLiveState(entity.entity_id)) {
      if (description.controls) openEntityControls(entity);
      return;
    }
    if (description.confirm && confirmUnlock) {
      void confirmThenUnlock(entity);
      return;
    }
    const activates = description.click === 'activate';
    // Add activation animation for scenes, scripts and buttons
    if (activates) triggerActivationFeedback(entity.entity_id);
    return runEntityAction(entity, 'toggle').then((outcome) => {
      // A scene, script or button changes nothing a tile shows, and its pulse is motion that
      // reduced-motion settings drop, so a screen reader is told it ran.
      if (activates && outcome.ok && outcome.sent && outcome.result?.success !== false) {
        announceQuickAccessChange(
          t('Activated {{name}}', { name: utils.getEntityDisplayName(entity) })
        );
      }
      return outcome;
    });
  } catch (error) {
    console.error('Error toggling entity:', error);
    emitUiDebug('entity.toggle_exception', {
      entityId: entity?.entity_id || null,
      error: error?.message || String(error),
    });
    dialogs.showToast(t('Failed to toggle entity'), 'error', 3000);
  }
}

function executeEntityPrimaryAction(entity, options = {}) {
  try {
    const liveEntity = state.STATES?.[entity?.entity_id] || entity;
    if (!liveEntity?.entity_id) return;

    const domain = getEntityDomain(liveEntity.entity_id);

    emitUiDebug('entity.primary_action', {
      entityId: liveEntity.entity_id,
      domain,
      source: options.source || 'unknown',
      state: liveEntity.state,
    });

    if (describeEntity(liveEntity).click === 'dialog') {
      if (domain === 'camera') {
        camera.openCamera(liveEntity.entity_id, { sourceTile: options.sourceElement });
      } else if (domain === 'sensor') {
        // A timer-like sensor opens its details too; its controls dialog would not.
        showSensorDetails(liveEntity);
      } else {
        openEntityControlsDialog(liveEntity);
      }
      return;
    }

    toggleEntity(liveEntity, { confirmUnlock: true });
  } catch (error) {
    console.error('Error executing entity primary action:', error);
    dialogs.showToast(t('Failed to toggle entity'), 'error', 3000);
  }
}

// Open the richest detail/control modal for an entity — the same modal a Quick
// Access tile shows on long-press. Returns false for domains without one
// (switches, locks, scenes, scripts, etc.) and never runs the primary action,
// so Shift+Enter and the Controls button cannot unlock or toggle anything.
function openEntityControls(entity) {
  try {
    const liveEntity = state.STATES?.[entity?.entity_id] || entity;
    if (!liveEntity?.entity_id) return false;

    // The palette stays reachable over a dialog, so the same entity can be asked for twice. Two
    // dialogs would share element ids (labels, sliders) and run two timers; bring the open one
    // forward instead.
    const alreadyOpen = findOpenEntityDialog(liveEntity.entity_id);
    if (alreadyOpen) {
      const heading = alreadyOpen.querySelector(
        '.modal-header h1, .modal-header h2, .modal-header h3'
      );
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
      return true;
    }
    const openBefore = new Set(document.querySelectorAll('.modal'));
    const opened = openEntityControlsDialog(liveEntity);
    if (opened) {
      const modal = [...document.querySelectorAll('.modal')].find((node) => !openBefore.has(node));
      if (modal) modal.dataset.dialogEntityId = liveEntity.entity_id;
    }
    return opened;
  } catch (error) {
    console.error('Error opening entity controls:', error);
    return false;
  }
}

const TIMELINE_CLICK_DOMAINS = new Set(['binary_sensor', 'person', 'device_tracker', 'sun']);

function findOpenEntityTimelineDialog(entityId) {
  return [...document.querySelectorAll('.modal[data-timeline-entity-id]')].find(
    (modal) =>
      modal.dataset.timelineEntityId === entityId &&
      modal.isConnected &&
      !modal.classList.contains('modal-closing')
  );
}

function attachEntityTimelineHeaderButton(modal, entity) {
  const header = modal?.querySelector?.('.modal-header');
  const closeBtn = header?.querySelector?.('.close-btn');
  if (!header || !closeBtn || !entity?.entity_id) return;
  if (header.querySelector('.modal-header-activity-btn')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'modal-header-activity-btn';
  btn.title = t('View activity history');
  const icon = document.createElement('span');
  icon.className = 'modal-header-activity-icon';
  icon.setAttribute('aria-hidden', 'true');
  setLineIconContent(icon, 'activity');
  const label = document.createElement('span');
  label.className = 'modal-header-activity-label';
  label.textContent = t('Activity');
  btn.append(icon, label);
  btn.addEventListener('click', () => {
    openEntityActivityTimeline(state.STATES?.[entity.entity_id] || entity);
  });
  // The close button may sit in a wrapper inside the header, so insert beside it, wherever it is.
  closeBtn.parentNode.insertBefore(btn, closeBtn);
}

function openEntityActivityTimeline(entityOrId) {
  try {
    const entityId =
      typeof entityOrId === 'string'
        ? entityOrId
        : entityOrId && typeof entityOrId === 'object'
          ? entityOrId.entity_id
          : '';
    if (!entityId) return false;
    const liveEntity =
      state.STATES?.[entityId] ||
      (typeof entityOrId === 'object' && entityOrId
        ? entityOrId
        : { entity_id: entityId, state: 'unavailable', attributes: {} });

    const alreadyOpen = findOpenEntityTimelineDialog(entityId);
    if (alreadyOpen) {
      const heading = alreadyOpen.querySelector(
        '.modal-header h1, .modal-header h2, .modal-header h3'
      );
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
      return true;
    }

    ensureEntityCacheScope();
    let closeTimeline = () => {};
    let unsubscribe;
    const { modal, close } = openEntityTimelineModal({
      entity: liveEntity,
      websocket,
      subscribeEntity: state.subscribeEntity,
      getEntity: (id) => state.STATES?.[id],
      onClose: () => {
        unsubscribe?.();
        entityDetailClosers.delete(closeTimeline);
      },
    });
    closeTimeline = close;
    unsubscribe = followDeviceDialog(modal, liveEntity);
    entityDetailClosers.add(closeTimeline);
    entityDetailModalClosers.set(modal, closeTimeline);
    return true;
  } catch (error) {
    console.error('Error opening entity activity timeline:', error);
    return false;
  }
}

function findOpenEntityDialog(entityId) {
  return [...document.querySelectorAll('.modal[data-dialog-entity-id]')].find(
    (modal) =>
      modal.dataset.dialogEntityId === entityId &&
      modal.isConnected &&
      !modal.classList.contains('modal-closing')
  );
}

function openEntityControlsDialog(liveEntity) {
  try {
    const domain = getEntityDomain(liveEntity.entity_id);
    const isTimer = domain === 'timer' || isTimerLikeSensorEntity(liveEntity);

    switch (domain) {
      case 'alarm_control_panel':
        showAlarmPanelControls(liveEntity);
        return true;
      case 'camera':
        camera.openCamera(liveEntity.entity_id);
        return true;
      case 'light':
        showBrightnessSlider(liveEntity);
        return true;
      case 'climate':
        showClimateControls(liveEntity);
        return true;
      case 'fan':
        showFanControls(liveEntity);
        return true;
      case 'cover':
        showCoverControls(liveEntity);
        return true;
      case 'media_player':
        showMediaDetail(liveEntity);
        return true;
      case 'todo':
        showTodoDetails(liveEntity);
        return true;
      case 'calendar':
        showCalendarDetails(liveEntity);
        return true;
      case 'sensor':
        if (isTimer) return false;
        showSensorDetails(liveEntity);
        return true;
      case 'number':
      case 'input_number':
      case 'select':
      case 'input_select':
      case 'text':
      case 'input_text':
      case 'date':
      case 'time':
      case 'input_datetime':
      case 'vacuum':
        showHelperControls(liveEntity);
        return true;
      case 'update':
        showUpdateDetails(liveEntity);
        return true;
      default:
        return false;
    }
  } catch (error) {
    console.error('Error opening entity controls:', error);
    return false;
  }
}

// The command palette opens an entity's controls when it has any. A result with none, for a kind of
// device the palette has explicit commands for (turn on, run, lock), says what the entity is now
// and changes nothing: the command acts, so a stray Enter never switches a machine unseen. The
// palette decides that by the kind of device (hasCommand), not by the commands it lists at that
// moment: it lists none for a switch whose state is unknown, nor before Home Assistant has sent
// its services, and Enter must not switch those either. Locks and alarm panels get neither, since
// the palette offers named commands for those. A device the palette has no command for (a button,
// a timer) still runs its own action, as it always has: the result is the only way to reach it
// from there. The palette itself has already kept out of here the rows with nothing to open or
// run (command-palette.js hasEntityAction).
function openEntityDetailModal(entity, options = {}) {
  try {
    if (openEntityControls(entity)) return;
    const liveEntity = state.STATES?.[entity?.entity_id] || entity;
    if (['lock', 'alarm_control_panel'].includes(getEntityDomain(liveEntity?.entity_id))) return;
    if (!liveEntity?.entity_id) return;
    if (options.source === 'command-palette' && options.hasCommand) {
      dialogs.showToast(
        t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(liveEntity),
          state: utils.getEntityDisplayState(liveEntity),
        }),
        'info',
        3000
      );
      return;
    }
    executeEntityPrimaryAction(liveEntity, options);
  } catch (error) {
    console.error('Error opening entity detail modal:', error);
  }
}

function triggerActivationFeedback(entityId) {
  try {
    const tile = document.querySelector(`[data-entity-id="${entityId}"]`);
    if (tile) {
      tile.classList.add('activating');
      setTimeout(() => {
        tile.classList.remove('activating');
      }, 600);
    }
  } catch (error) {
    console.error('Error triggering activation feedback:', error);
  }
}

function executeHotkeyAction(entity, action) {
  try {
    entity = state.STATES?.[entity?.entity_id] || entity;
    if (!hasLiveState(entity?.entity_id) || !isEntityAvailable(entity)) return;
    // An action the domain does not offer (a toggle saved on a lock by an older version) runs as
    // the domain's first, which Settings shows for it.
    action = entityHotkeys.resolveEntityHotkeyAction(entity.entity_id, action);
    if (action === 'toggle') {
      toggleEntity(entity);
    } else if (action === 'unlock') {
      // It asks first, as a click on the tile does. The chord can be pressed while the widget is
      // hidden, where nobody would see the question, so the widget comes up to ask it.
      if (describeEntity(entity).confirm) {
        window.electronAPI?.showWindow?.()?.catch?.((error) => {
          console.warn('Could not bring the widget up to ask about unlocking:', error);
        });
        void confirmThenUnlock(entity);
      }
    } else {
      runEntityAction(entity, action);
    }
  } catch (error) {
    console.error(
      `Error executing hotkey action '${action}' for entity ${entity.entity_id}:`,
      error
    );
    dialogs.showToast(t('Failed to execute hotkey action'), 'error', 3000);
  }
}

// --- Weather ---
// A reading Home Assistant did not send is missing, not zero: an offline integration clears the
// attributes, and some never report humidity or wind.
function readWeatherNumber(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function updateWeatherFromHA() {
  try {
    const selectedWeatherEntityId = resolveSelectedWeatherEntityId();
    const weatherEntity = selectedWeatherEntityId ? state.STATES?.[selectedWeatherEntityId] : null;
    if (!weatherEntity) {
      syncOpenWeatherForecastDialog();
      return;
    }

    const tempEl = document.getElementById('weather-temp');
    const conditionEl = document.getElementById('weather-condition');
    const humidityEl = document.getElementById('weather-humidity');
    const windEl = document.getElementById('weather-wind');
    const iconEl = document.getElementById('weather-icon');

    // Use Home Assistant's global unit system (from config)
    const tempUnit = state.UNIT_SYSTEM?.temperature || '°C';

    const temperature = readWeatherNumber(weatherEntity.attributes.temperature);
    const humidity = readWeatherNumber(weatherEntity.attributes.humidity);

    // Handle wind speed: trust entity's unit if provided, otherwise use HA system units
    let windSpeed = readWeatherNumber(weatherEntity.attributes.wind_speed);
    let windUnit;

    // Check if weather entity specifies its own wind_speed_unit (OpenWeatherMap and others do)
    const entityWindUnit = weatherEntity.attributes.wind_speed_unit;

    if (windSpeed === null) {
      windUnit = '';
    } else if (entityWindUnit) {
      // Entity provides its own unit - use it as-is
      windSpeed = Math.round(windSpeed);
      windUnit = entityWindUnit;
    } else {
      // Fall back to HA global unit system
      const haWindUnit = state.UNIT_SYSTEM?.wind_speed || 'm/s';
      const normalizedWindUnit = String(haWindUnit).trim().toLowerCase();

      if (normalizedWindUnit === 'm/s' || normalizedWindUnit === 'mps') {
        windSpeed = Math.round(windSpeed * 3.6);
        windUnit = 'km/h';
      } else {
        // Home Assistant already reports the value in its configured unit. Preserve km/h, mph,
        // knots, ft/s, and future units instead of treating every non-mph value as m/s.
        windSpeed = Math.round(windSpeed);
        windUnit = haWindUnit;
      }
    }

    if (tempEl) {
      tempEl.textContent =
        temperature === null ? '--°' : formatMeasurement(Math.round(temperature), tempUnit);
    }
    if (conditionEl) conditionEl.textContent = getWeatherConditionLabel(weatherEntity.state);
    if (humidityEl) {
      humidityEl.textContent = humidity === null ? '--' : formatPercent(humidity);
    }
    if (windEl) {
      windEl.textContent = windSpeed === null ? '--' : formatMeasurement(windSpeed, windUnit);
    }

    // Render a deterministic SVG for every Home Assistant weather condition.
    if (iconEl) {
      const normalizedCondition = normalizeWeatherCondition(weatherEntity.state);
      renderWeatherIcon(iconEl, normalizedCondition);
      iconEl.className = `weather-icon weather-icon-svg weather-icon-${normalizedCondition}`;
    }

    updateWeatherEffects();
    syncOpenWeatherForecastDialog();
  } catch (error) {
    console.error('Error updating weather:', error);
  }
}

const wiredWeatherForecastModals = new WeakSet();
const weatherForecastDialogState = {
  open: false,
  entityId: null,
  activeTab: 'hourly',
  userSelectedTab: false,
  dispose: null,
  onOpenPicker: null,
  hourly: { status: 'loading', entries: [], source: 'none', error: null },
  daily: { status: 'loading', entries: [], source: 'none', error: null },
};

function createPrecipDropletIcon() {
  const span = document.createElement('span');
  span.className = 'weather-forecast-precip-icon';
  span.setAttribute('aria-hidden', 'true');
  setLineIconContent(span, 'droplet');
  return span;
}

function stopWeatherForecastSubscription() {
  const dispose = weatherForecastDialogState.dispose;
  weatherForecastDialogState.dispose = null;
  if (typeof dispose === 'function') {
    dispose();
  }
}

function setActiveWeatherForecastTab(tab, { userInitiated = false } = {}) {
  const nextTab = tab === 'daily' ? 'daily' : 'hourly';
  weatherForecastDialogState.activeTab = nextTab;
  if (userInitiated) {
    weatherForecastDialogState.userSelectedTab = true;
  }

  const hourlyTab = document.getElementById('weather-forecast-tab-hourly');
  const dailyTab = document.getElementById('weather-forecast-tab-daily');
  const hourlyPanel = document.getElementById('weather-forecast-panel-hourly');
  const dailyPanel = document.getElementById('weather-forecast-panel-daily');

  const isHourly = nextTab === 'hourly';
  if (hourlyTab) {
    hourlyTab.classList.toggle('active', isHourly);
    hourlyTab.setAttribute('aria-selected', isHourly ? 'true' : 'false');
  }
  if (dailyTab) {
    dailyTab.classList.toggle('active', !isHourly);
    dailyTab.setAttribute('aria-selected', !isHourly ? 'true' : 'false');
  }
  const tabs = [hourlyTab, dailyTab].filter(Boolean);
  if (tabs.length) {
    syncRovingTabIndex(tabs, isHourly ? hourlyTab : dailyTab);
  }
  if (hourlyPanel) {
    hourlyPanel.classList.toggle('hidden', !isHourly);
    hourlyPanel.hidden = !isHourly;
  }
  if (dailyPanel) {
    dailyPanel.classList.toggle('hidden', isHourly);
    dailyPanel.hidden = isHourly;
  }
}

function updateWeatherForecastCurrentSummary(entity) {
  const entityNameEl = document.getElementById('weather-forecast-entity-name');
  const iconEl = document.getElementById('weather-forecast-current-icon');
  const tempEl = document.getElementById('weather-forecast-current-temp');
  const conditionEl = document.getElementById('weather-forecast-current-condition');
  const humidityEl = document.getElementById('weather-forecast-current-humidity');
  const windEl = document.getElementById('weather-forecast-current-wind');

  if (!entity) {
    if (entityNameEl) {
      entityNameEl.textContent = '';
      entityNameEl.hidden = true;
    }
    if (iconEl) {
      renderWeatherIcon(iconEl, 'unknown', { size: 48 });
      iconEl.className =
        'weather-icon weather-forecast-current-icon weather-icon-svg weather-icon-unknown';
    }
    if (tempEl) tempEl.textContent = '--°';
    if (conditionEl) conditionEl.textContent = '--';
    if (humidityEl) humidityEl.textContent = '--';
    if (windEl) windEl.textContent = '--';
    return;
  }

  const units = resolveWeatherUnits(entity, state.UNIT_SYSTEM);
  const temperature = readWeatherNumber(entity.attributes?.temperature);
  const humidity = readWeatherNumber(entity.attributes?.humidity);
  const normalizedCondition = normalizeWeatherCondition(entity.state);

  if (entityNameEl) {
    entityNameEl.textContent = utils.getEntityDisplayName(entity);
    entityNameEl.hidden = false;
  }
  if (iconEl) {
    renderWeatherIcon(iconEl, normalizedCondition, { size: 48 });
    iconEl.className = `weather-icon weather-forecast-current-icon weather-icon-svg weather-icon-${normalizedCondition}`;
  }
  if (tempEl) {
    tempEl.textContent =
      temperature === null ? '--°' : formatForecastTemperature(temperature, units.temperature);
  }
  if (conditionEl) {
    conditionEl.textContent = getWeatherConditionLabel(entity.state);
  }
  if (humidityEl) {
    humidityEl.textContent = humidity === null ? '--' : formatPercent(humidity);
  }
  if (windEl) {
    windEl.textContent = formatForecastWindSpeed(
      entity.attributes?.wind_speed,
      entity,
      state.UNIT_SYSTEM
    );
  }
}

function buildForecastStatusElement(message, { loading = false, showRetry = false } = {}) {
  const wrapper = document.createElement('div');
  wrapper.className = 'weather-forecast-state';
  if (loading) wrapper.setAttribute('role', 'status');

  if (loading) {
    const spinner = document.createElement('span');
    spinner.className = 'weather-forecast-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    wrapper.appendChild(spinner);
  }

  const text = document.createElement('p');
  text.className = 'weather-forecast-state-text';
  text.textContent = message;
  wrapper.appendChild(text);

  if (showRetry) {
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-secondary btn-sm weather-forecast-retry-btn';
    retryBtn.dataset.focusKey = 'weather-forecast-retry';
    retryBtn.textContent = t('Retry');
    retryBtn.addEventListener('click', () => {
      startWeatherForecastSubscription(weatherForecastDialogState.entityId);
    });
    wrapper.appendChild(retryBtn);
  }

  return wrapper;
}

function buildForecastPrecipNode(entry, precipUnit) {
  const probText =
    entry.precipitationProbability !== null && entry.precipitationProbability > 0
      ? formatForecastPrecipitationProbability(entry.precipitationProbability)
      : '';
  const amountText =
    !probText && entry.precipitation !== null && entry.precipitation > 0
      ? formatForecastPrecipitation(entry.precipitation, precipUnit)
      : '';
  const valueText = probText || amountText;
  if (!valueText) return null;

  const badge = document.createElement('span');
  badge.className = 'weather-forecast-precip';
  badge.appendChild(createPrecipDropletIcon());
  const value = document.createElement('span');
  value.className = 'weather-forecast-precip-value';
  value.textContent = valueText;
  badge.appendChild(value);
  return badge;
}

function renderWeatherForecastPanel(type) {
  const panelEl = document.getElementById(
    type === 'hourly' ? 'weather-forecast-panel-hourly' : 'weather-forecast-panel-daily'
  );
  if (!panelEl) return;

  const entityId = weatherForecastDialogState.entityId;
  const entity = entityId ? state.STATES?.[entityId] : null;
  const slot = weatherForecastDialogState[type];

  dialogs.renderKeepingFocus(panelEl, () => {
    if (!entity) {
      panelEl.replaceChildren(
        buildForecastStatusElement(
          t('No weather entity available. Choose a weather source to view forecasts.')
        )
      );
      return;
    }

    if (slot.status === 'loading') {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('Loading forecast...'), { loading: true })
      );
      return;
    }

    if (slot.status === 'offline') {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('Connect to Home Assistant to view weather forecasts.'), {
          showRetry: true,
        })
      );
      return;
    }

    if (slot.status === 'unsupported') {
      panelEl.replaceChildren(
        buildForecastStatusElement(
          type === 'hourly'
            ? t('Hourly forecast is not available for this weather source.')
            : t('Daily forecast is not available for this weather source.')
        )
      );
      return;
    }

    if (slot.status === 'error') {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('Could not load weather forecast.'), { showRetry: true })
      );
      return;
    }

    if (slot.status !== 'ready' || !slot.entries.length) {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('No forecast data available for this weather source.'))
      );
      return;
    }

    const units = resolveWeatherUnits(entity, state.UNIT_SYSTEM);

    if (type === 'hourly') {
      const list = document.createElement('div');
      list.className = 'weather-forecast-hourly-list';
      list.setAttribute('role', 'list');

      slot.entries.forEach((entry) => {
        const item = document.createElement('div');
        item.className = 'weather-forecast-hourly-item';
        item.setAttribute('role', 'listitem');
        if (entry.conditionLabel && entry.conditionLabel !== '--') {
          item.title = entry.conditionLabel;
        }

        const timeEl = document.createElement('span');
        timeEl.className = 'weather-forecast-hourly-time';
        timeEl.textContent = formatHourlyTimeLabel(entry.datetime);

        const iconWrap = document.createElement('span');
        iconWrap.className = `weather-icon weather-icon-svg weather-icon-${entry.normalizedCondition} weather-forecast-entry-icon`;
        iconWrap.setAttribute('aria-hidden', 'true');
        iconWrap.appendChild(createWeatherIcon(entry.normalizedCondition, { size: 28 }));

        const tempEl = document.createElement('span');
        tempEl.className = 'weather-forecast-hourly-temp';
        tempEl.textContent = formatForecastTemperature(entry.temperature, units.temperature);

        item.append(timeEl, iconWrap, tempEl);

        const precipNode = buildForecastPrecipNode(entry, units.precipitation);
        if (precipNode) {
          item.appendChild(precipNode);
        }

        list.appendChild(item);
      });

      panelEl.replaceChildren(list);
      return;
    }

    const list = document.createElement('div');
    list.className = 'weather-forecast-daily-list';
    list.setAttribute('role', 'list');

    const bounds = computeDailyTemperatureBounds(slot.entries);
    const totalSpan = bounds ? bounds.max - bounds.min : 0;

    slot.entries.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'weather-forecast-daily-row';
      row.setAttribute('role', 'listitem');

      const dayEl = document.createElement('span');
      dayEl.className = 'weather-forecast-daily-day';
      dayEl.textContent = formatDailyDateLabel(entry.datetime);

      const condWrap = document.createElement('span');
      condWrap.className = 'weather-forecast-daily-condition';
      const iconWrap = document.createElement('span');
      iconWrap.className = `weather-icon weather-icon-svg weather-icon-${entry.normalizedCondition} weather-forecast-entry-icon`;
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.appendChild(createWeatherIcon(entry.normalizedCondition, { size: 24 }));
      const condLabel = document.createElement('span');
      condLabel.className = 'weather-forecast-daily-condition-label';
      condLabel.textContent = entry.conditionLabel;
      condWrap.append(iconWrap, condLabel);

      const precipSlot = document.createElement('span');
      precipSlot.className = 'weather-forecast-daily-precip';
      const precipNode = buildForecastPrecipNode(entry, units.precipitation);
      if (precipNode) precipSlot.appendChild(precipNode);

      const tempsWrap = document.createElement('span');
      tempsWrap.className = 'weather-forecast-daily-temps';

      if (entry.templow !== null && entry.temperature !== null) {
        const lowValue = Math.min(entry.templow, entry.temperature);
        const highValue = Math.max(entry.templow, entry.temperature);

        const lowEl = document.createElement('span');
        lowEl.className = 'weather-forecast-daily-low';
        lowEl.textContent = formatForecastTemperature(lowValue, units.temperature);

        const track = document.createElement('span');
        track.className = 'weather-forecast-temp-track';
        track.setAttribute('aria-hidden', 'true');
        const fill = document.createElement('span');
        fill.className = 'weather-forecast-temp-fill';
        if (bounds && totalSpan > 0) {
          const startPct = Math.max(0, Math.min(100, ((lowValue - bounds.min) / totalSpan) * 100));
          const widthPct = Math.max(
            12,
            Math.min(100 - startPct, ((highValue - lowValue) / totalSpan) * 100)
          );
          fill.style.insetInlineStart = `${startPct.toFixed(1)}%`;
          fill.style.width = `${widthPct.toFixed(1)}%`;
        } else {
          fill.style.insetInlineStart = '0%';
          fill.style.width = '100%';
        }
        track.appendChild(fill);

        const highEl = document.createElement('span');
        highEl.className = 'weather-forecast-daily-high';
        highEl.textContent = formatForecastTemperature(highValue, units.temperature);

        tempsWrap.append(lowEl, track, highEl);
      } else {
        const singleTemp = document.createElement('span');
        singleTemp.className = 'weather-forecast-daily-high';
        singleTemp.textContent = formatForecastTemperature(
          entry.temperature ?? entry.templow,
          units.temperature
        );
        tempsWrap.appendChild(singleTemp);
      }

      row.append(dayEl, condWrap, precipSlot, tempsWrap);
      list.appendChild(row);
    });

    panelEl.replaceChildren(list);
  });
}

function maybeAutoSwitchWeatherForecastTab() {
  if (weatherForecastDialogState.userSelectedTab) return;
  const active = weatherForecastDialogState.activeTab;
  const other = active === 'hourly' ? 'daily' : 'hourly';
  const activeStatus = weatherForecastDialogState[active].status;
  const otherStatus = weatherForecastDialogState[other].status;
  const activeUnavailable =
    activeStatus === 'unsupported' || activeStatus === 'empty' || activeStatus === 'error';
  if (activeUnavailable && otherStatus === 'ready') {
    setActiveWeatherForecastTab(other, { userInitiated: false });
  }
}

function startWeatherForecastSubscription(entityId) {
  stopWeatherForecastSubscription();
  weatherForecastDialogState.entityId = entityId || null;
  const entity = entityId ? state.STATES?.[entityId] : null;

  updateWeatherForecastCurrentSummary(entity);

  if (!entityId || !entity) {
    weatherForecastDialogState.hourly = {
      status: 'empty',
      entries: [],
      source: 'none',
      error: null,
    };
    weatherForecastDialogState.daily = {
      status: 'empty',
      entries: [],
      source: 'none',
      error: null,
    };
    renderWeatherForecastPanel('hourly');
    renderWeatherForecastPanel('daily');
    return;
  }

  weatherForecastDialogState.hourly = {
    status: 'loading',
    entries: [],
    source: 'none',
    error: null,
  };
  weatherForecastDialogState.daily = {
    status: 'loading',
    entries: [],
    source: 'none',
    error: null,
  };
  renderWeatherForecastPanel('hourly');
  renderWeatherForecastPanel('daily');

  weatherForecastDialogState.dispose = subscribeWeatherForecasts(entityId, {
    websocket,
    entity,
    onUpdate: (update) => {
      if (!weatherForecastDialogState.open || weatherForecastDialogState.entityId !== entityId) {
        return;
      }
      if (update.type === 'hourly' || update.type === 'daily') {
        weatherForecastDialogState[update.type] = {
          status: update.status,
          entries: update.entries || [],
          source: update.source || 'none',
          error: update.error || null,
        };
        renderWeatherForecastPanel(update.type);
        maybeAutoSwitchWeatherForecastTab();
      }
    },
  });
}

function syncOpenWeatherForecastDialog() {
  if (!weatherForecastDialogState.open) return;
  const nextEntityId = resolveSelectedWeatherEntityId();
  if (nextEntityId !== weatherForecastDialogState.entityId) {
    weatherForecastDialogState.userSelectedTab = false;
    startWeatherForecastSubscription(nextEntityId);
    return;
  }
  const entity = nextEntityId ? state.STATES?.[nextEntityId] : null;
  updateWeatherForecastCurrentSummary(entity);
}

function ensureWeatherForecastControlsWired(modal) {
  if (!modal || wiredWeatherForecastModals.has(modal)) return;
  wiredWeatherForecastModals.add(modal);

  const closeHeaderBtn = document.getElementById('close-weather-forecast');
  if (closeHeaderBtn) {
    closeHeaderBtn.addEventListener('click', () => closeWeatherForecastDialog());
  }
  const closeFooterBtn = document.getElementById('weather-forecast-close-footer');
  if (closeFooterBtn) {
    closeFooterBtn.addEventListener('click', () => closeWeatherForecastDialog());
  }
  const changeSourceBtn = document.getElementById('weather-forecast-change-source');
  if (changeSourceBtn) {
    changeSourceBtn.addEventListener('click', () => {
      if (typeof weatherForecastDialogState.onOpenPicker === 'function') {
        weatherForecastDialogState.onOpenPicker();
        return;
      }
      const configModal = document.getElementById('weather-config-modal');
      if (!configModal) return;
      populateWeatherEntitiesList();
      dialogs.openDialog(configModal);
    });
  }

  const tabsEl = document.getElementById('weather-forecast-tabs');
  if (tabsEl) {
    bindTabListKeyboard(tabsEl, '[role="tab"]', { orientation: 'horizontal' });
    tabsEl.addEventListener('click', (event) => {
      const tabBtn = event.target?.closest?.('[role="tab"]');
      if (!tabBtn) return;
      const tabName = tabBtn.dataset.forecastTab;
      if (tabName === 'hourly' || tabName === 'daily') {
        setActiveWeatherForecastTab(tabName, { userInitiated: true });
      }
    });
  }
}

function closeWeatherForecastDialog() {
  stopWeatherForecastSubscription();
  weatherForecastDialogState.open = false;
  weatherForecastDialogState.entityId = null;
  const modal = document.getElementById('weather-forecast-modal');
  if (modal) {
    void dialogs.closeDialog(modal);
  }
}

function openWeatherForecastDialog({ onOpenPicker = null } = {}) {
  const modal = document.getElementById('weather-forecast-modal');
  if (!modal) return;
  ensureWeatherForecastControlsWired(modal);
  weatherForecastDialogState.open = true;
  weatherForecastDialogState.onOpenPicker = onOpenPicker;
  weatherForecastDialogState.userSelectedTab = false;
  setActiveWeatherForecastTab('hourly', { userInitiated: false });

  const entityId = resolveSelectedWeatherEntityId();
  startWeatherForecastSubscription(entityId);

  dialogs.openDialog(modal, {
    dismiss: () => closeWeatherForecastDialog(),
  });
}

function getWeatherEffectForState(condition) {
  if (!condition) return null;
  const cond = condition.toLowerCase();
  if (cond.includes('storm') || cond.includes('thunder') || cond.includes('lightning')) {
    return 'stormy';
  } else if (cond.includes('snow') || cond.includes('hail') || cond.includes('sleet')) {
    // Before rain: 'snowy-rainy' is snow with rain in it.
    return 'snowy';
  } else if (cond.includes('rain') || cond.includes('drizzle') || cond.includes('pouring')) {
    return 'rainy';
  } else if (
    cond.includes('cloud') ||
    cond.includes('fog') ||
    cond.includes('mist') ||
    cond.includes('haze') ||
    cond.includes('wind') ||
    cond.includes('dust') ||
    cond.includes('sand') ||
    cond.includes('smoke') ||
    cond.includes('ash') ||
    cond.includes('squall') ||
    cond.includes('exceptional')
  ) {
    return 'cloudy';
  } else if (cond.includes('night')) {
    // The sun scene is a day sky. A clear night, an offline entity and a state the widget does not
    // know (below) have no effect rather than a warm glow.
    return null;
  } else if (cond.includes('sun') || cond.includes('clear') || cond.includes('stable')) {
    return 'sunny';
  }
  return null;
}

function updateWeatherEffects(previewEnabled, previewOverride) {
  if (!window.weatherEffects) return;

  const uiConfig = state.CONFIG?.ui || {};

  // The effects live behind the glass; the solid panel Windows without acrylic gets would hide them.
  const enabled =
    state.CONFIG?.frostedGlass &&
    uiUtils.isFrostedGlassAvailable(state.CONFIG) &&
    (previewEnabled !== undefined ? !!previewEnabled : !!uiConfig.weatherEffectsEnabled);
  const override =
    previewOverride !== undefined ? previewOverride : uiConfig.weatherOverride || 'auto';

  if (!enabled) {
    window.weatherEffects.setEffect(null);
    return;
  }

  if (override !== 'auto') {
    window.weatherEffects.setEffect(override);
    return;
  }

  // Get current HA weather state
  const selectedWeatherEntityId = resolveSelectedWeatherEntityId();
  const weatherEntity = selectedWeatherEntityId ? state.STATES?.[selectedWeatherEntityId] : null;
  if (!weatherEntity) {
    window.weatherEffects.setEffect(null);
    return;
  }

  const condition = weatherEntity.state;
  const effect = getWeatherEffectForState(condition);
  window.weatherEffects.setEffect(effect);
}

function populateWeatherEntitiesList() {
  try {
    const list = document.getElementById('weather-entities-list');
    const currentNameEl = document.getElementById('current-weather-name');
    if (!list) return;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', t('Weather entities'));

    // Clear returns the card to the first available entity, so it has nothing to do until one has
    // been picked. aria-disabled keeps it focusable, like the other buttons that wait.
    document
      .getElementById('clear-weather')
      ?.setAttribute('aria-disabled', state.CONFIG.selectedWeatherEntity ? 'false' : 'true');

    const weatherEntities = Object.values(state.STATES || {})
      .filter((e) => e.entity_id.startsWith('weather.'))
      .sort((a, b) => compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b)));

    // Rebuilding the list after a pick would otherwise drop focus to <body>, out of the dialog.
    const focusedEntityId = list.contains(document.activeElement)
      ? document.activeElement.closest('.entity-item')?.dataset.weatherEntityId
      : null;
    list.innerHTML = '';

    if (weatherEntities.length === 0) {
      // Connected, an empty list is Home Assistant's: it has no weather integration. Only before
      // that is the connection what to check.
      list.innerHTML = `<div class="no-entities-message">${utils.escapeHtml(
        websocket.isConnected()
          ? t(
              'Home Assistant has no weather entities. Add a weather integration, then reopen this list.'
            )
          : t("No weather entities available. Make sure you're connected to Home Assistant.")
      )}</div>`;
      if (currentNameEl) {
        currentNameEl.textContent = t('None available');
        currentNameEl.dataset.state = 'none';
      }
      return;
    }

    const selectedEntityId = state.CONFIG.selectedWeatherEntity;

    // Update current weather name display. A chosen entity is named and nothing more: its row in
    // the list above already carries the "Selected" badge, and the label says it is the current one.
    if (currentNameEl) {
      if (selectedEntityId && state.STATES[selectedEntityId]) {
        currentNameEl.textContent = utils.getEntityDisplayName(state.STATES[selectedEntityId]);
        currentNameEl.dataset.state = 'selected';
      } else {
        // Find the actual fallback entity being used (alphabetically first)
        const fallbackEntity = Object.values(state.STATES)
          .filter((e) => e.entity_id.startsWith('weather.'))
          .sort((a, b) =>
            compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b))
          )[0];

        if (fallbackEntity) {
          currentNameEl.textContent = t('{{name}} (auto-detected)', {
            name: utils.getEntityDisplayName(fallbackEntity),
          });
          currentNameEl.dataset.state = 'auto';
        } else {
          currentNameEl.textContent = t('None available');
          currentNameEl.dataset.state = 'none';
        }
      }
    }

    weatherEntities.forEach((entity) => {
      const entityId = entity.entity_id;
      const isSelected = entityId === selectedEntityId;

      const item = document.createElement('div');
      item.className = 'entity-item' + (isSelected ? ' selected' : '');
      item.setAttribute('role', 'option');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      item.dataset.weatherEntityId = entityId;

      const displayName = utils.getEntityDisplayName(entity);

      item.innerHTML = `
        <div class="entity-item-main">
          <span class="entity-icon" aria-hidden="true">${entityIconMarkup(entity)}</span>
          <div class="entity-item-info">
            <span class="entity-name">${utils.escapeHtml(displayName)}</span>
            <span class="entity-id">${utils.escapeHtml(entityId)}</span>
          </div>
        </div>
        ${isSelected ? `<span class="selected-badge">${utils.escapeHtml(t('✓ Selected'))}</span>` : ''}
      `;
      // Show each entity's current condition, like the weather card, unless it has its own icon.
      if (!state.CONFIG?.customEntityIcons?.[entityId] && !entity.attributes?.icon) {
        const iconEl = item.querySelector('.entity-icon');
        const condition = normalizeWeatherCondition(entity.state);
        // The card's classes carry the colours for each condition.
        iconEl.classList.add('weather-icon', 'weather-icon-svg', `weather-icon-${condition}`);
        renderWeatherIcon(iconEl, condition, { size: 24 });
      }

      // Add click handler to select this entity
      item.onclick = () => {
        selectWeatherEntity(entityId);
      };
      item.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectWeatherEntity(entityId);
          return;
        }
        // A listbox is one Tab stop; the arrows, Home and End move between its options.
        const options = [...list.querySelectorAll('[role="option"]')];
        const next =
          options[
            getNextTabIndex(options.indexOf(item), options.length, event.key, {
              orientation: 'vertical',
            })
          ];
        if (!next || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        syncRovingTabIndex(options, next);
        next.focus();
      });

      item.style.cursor = 'pointer';

      list.appendChild(item);
      if (entityId === focusedEntityId) item.focus();
    });
    const options = [...list.querySelectorAll('[role="option"]')];
    syncRovingTabIndex(
      options,
      options.find((option) => option === document.activeElement) ||
        options.find((option) => option.dataset.weatherEntityId === selectedEntityId)
    );
  } catch (error) {
    console.error('Error populating weather entities list:', error);
  }
}

async function selectWeatherEntity(entityId) {
  try {
    await persistAuthoritativeConfig({
      selectedWeatherEntity: entityId,
    });
    refreshVisibleEntityCache();

    // Refresh weather display
    updateWeatherFromHA();

    // Refresh the list to update selection highlight
    populateWeatherEntitiesList();

    // Show success toast
    const entity = state.STATES[entityId];
    if (entity) {
      dialogs.showToast(
        t('Weather entity set to {{name}}', { name: utils.getEntityDisplayName(entity) }),
        'success',
        2000
      );
    }
  } catch (error) {
    console.error('Error selecting weather entity:', error);
    if (error?.result?.config?.homeAssistant) {
      refreshVisibleEntityCache();
      updateWeatherFromHA();
      populateWeatherEntitiesList();
    }
    dialogs.showToast(t('Failed to save weather entity selection'), 'error', 3000);
  }
}

function normalizeMediaArtworkTarget(artworkUrl) {
  const normalized = typeof artworkUrl === 'string' ? artworkUrl.trim() : '';
  if (!normalized) return null;
  if (/^https?:\/\//i.test(normalized)) return normalized;
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function buildMediaArtworkProxyUrl(artworkUrl) {
  if (!artworkUrl || typeof artworkUrl !== 'string') return null;
  const urlToEncode = normalizeMediaArtworkTarget(artworkUrl);
  if (!urlToEncode) return null;

  const cacheBuster = Math.floor(Date.now() / 30000);
  return getRendererHost().resolveMediaUrl({
    kind: 'media_artwork',
    url: urlToEncode,
    cacheKey: cacheBuster,
  });
}

const mediaTilePlaceholderMarkup = () =>
  `<div class="media-tile-artwork-placeholder">${lineIconMarkup('music')}</div>`;

// The primary card's picture: drawn when the player's artwork target changes, and again once a
// picture that failed has waited out its retry delay. It follows the picture's target, not its
// proxy URL: that carries a 30 s cache bucket, and the next volume change after each bucket would
// redraw the same picture. Cheap when nothing is due, so it runs on every update.
function renderMediaTileArtwork(artworkTarget) {
  const artworkContainer = document.getElementById('media-tile-artwork');
  if (!artworkContainer) return;
  const retryKey = artworkTarget ? utils.base64Encode(artworkTarget) : '';
  const now = Date.now();
  pruneExpiredArtworkRetryEntries(now);
  // The picture this card already shows for the same target stays. The retry marker below is
  // shared with the player's Quick Access tile, whose own request can fail while this one loaded,
  // and a marker of its making only holds back new requests.
  if (
    artworkTarget &&
    artworkContainer.querySelector('img') &&
    lastMediaTileArtworkSrc === artworkTarget
  ) {
    return;
  }
  // A picture that failed is not asked for again at every state change.
  if (artworkTarget && (failedMediaArtworkRetryAtByUrl.get(retryKey) || 0) <= now) {
    const img = document.createElement('img');
    img.src = buildMediaArtworkProxyUrl(artworkTarget);
    img.alt = t('Album art');
    img.onload = () => failedMediaArtworkRetryAtByUrl.delete(retryKey);
    img.onerror = () => {
      failedMediaArtworkRetryAtByUrl.set(retryKey, Date.now() + MEDIA_ARTWORK_RETRY_DELAY_MS);
      // A picture that was replaced while it loaded fails into a card that shows another one.
      if (img.parentElement !== artworkContainer) return;
      artworkContainer.innerHTML = mediaTilePlaceholderMarkup();
      lastMediaTileArtworkSrc = '';
    };
    artworkContainer.innerHTML = '';
    artworkContainer.appendChild(img);
    lastMediaTileArtworkSrc = artworkTarget;
  } else if (lastMediaTileArtworkSrc !== '') {
    artworkContainer.innerHTML = mediaTilePlaceholderMarkup();
    lastMediaTileArtworkSrc = '';
  }
}

// --- Media Player Tile ---
function updateMediaTile() {
  try {
    const tile = document.getElementById('media-tile');
    if (!tile) return;

    // Check if a primary media player is configured
    const primaryPlayer = state.CONFIG.primaryMediaPlayer;
    if (!primaryPlayer) {
      tile.style.display = 'none';
      isMediaTileVisible = false;
      lastMediaTileRenderSignature = '';
      lastMediaTileArtworkSrc = '';
      refreshVisibleEntityCache();
      return;
    }

    // Get the media player entity
    const entity = state.STATES[primaryPlayer];
    if (!entity) {
      tile.style.display = 'none';
      isMediaTileVisible = false;
      lastMediaTileRenderSignature = '';
      lastMediaTileArtworkSrc = '';
      refreshVisibleEntityCache();
      return;
    }

    // Show the tile
    tile.style.display = 'grid';
    isMediaTileVisible = true;
    const actions = {
      'media-tile-play': entity.state === 'playing' ? 'pause' : 'play',
      'media-tile-prev': 'previous_track',
      'media-tile-next': 'next_track',
    };
    for (const [id, action] of Object.entries(actions)) {
      const control = document.getElementById(id);
      if (control) {
        control.disabled = !canPerformMediaAction(entity, action);
        control.setAttribute('aria-disabled', String(control.disabled));
      }
    }

    // An offline player has no picture to show, whatever it last advertised.
    const artworkTarget =
      entity.state === 'unavailable'
        ? null
        : normalizeMediaArtworkTarget(getMediaArtworkSource(entity));

    // Update media info
    const titleEl = document.getElementById('media-tile-title');
    const artistEl = document.getElementById('media-tile-artist');
    const mediaTitle =
      entity.attributes?.media_title ||
      getMediaFallbackText(entity, { idleText: t('No media playing') });
    const mediaArtist = entity.attributes?.media_artist || '';
    const isPlaying = entity.state === 'playing';
    // The words and the play button are redrawn only when one of them changes; the volume and the
    // position change far more often and must not touch them.
    const nextSignature = JSON.stringify({
      entityId: entity.entity_id,
      state: entity.state || '',
      title: mediaTitle,
      artist: mediaArtist,
    });

    if (nextSignature !== lastMediaTileRenderSignature) {
      lastMediaTileRenderSignature = nextSignature;

      if (titleEl && titleEl.textContent !== mediaTitle) titleEl.textContent = mediaTitle;
      if (artistEl && artistEl.textContent !== mediaArtist) artistEl.textContent = mediaArtist;

      // Update play/pause button
      const playBtn = document.getElementById('media-tile-play');
      if (playBtn) {
        setIconContent(playBtn, isPlaying ? 'pause' : 'play', { size: 30 });
        playBtn.classList.toggle('playing', isPlaying);
      }
    }

    // The picture is kept up outside the signature gate: a picture that failed to load is asked for
    // again once its retry delay has passed, on whichever update comes next, even when nothing
    // else about the player changed in between.
    renderMediaTileArtwork(artworkTarget);

    // Keep seek bar updates separate from metadata/artwork render signature.
    updateMediaSeekBar(entity);
    bindPrimaryMediaCardControls(tile, entity);
    refreshVisibleEntityCache();
  } catch (error) {
    console.error('Error updating media tile:', error);
  }
}

// The artwork and the title open the player's dialog, where volume, mute and seeking live; the
// card itself only has previous, play and next. The title is a button for the keyboard, named for
// the player it opens.
function bindPrimaryMediaCardControls(tile, entity) {
  const name = utils.getEntityDisplayName(entity);
  const label = t('Controls for {{name}}', { name });
  const artwork = tile.querySelector('.media-tile-artwork');
  const info = tile.querySelector('.media-tile-info');
  if (info) {
    info.setAttribute('role', 'button');
    info.tabIndex = 0;
    // The button is named by the title and artist it shows; an aria-label would replace them with
    // the player's name. What it does is its description.
    let hint = info.querySelector('.media-tile-controls-hint');
    if (!hint) {
      hint = document.createElement('span');
      hint.className = 'sr-only media-tile-controls-hint';
      hint.id = 'media-tile-controls-hint';
      info.appendChild(hint);
    }
    hint.textContent = label;
    info.setAttribute('aria-describedby', hint.id);
  }
  if (artwork) artwork.title = label;
  if (tile.dataset.opensControls === 'true') return;
  tile.dataset.opensControls = 'true';
  const open = () => {
    const player = state.STATES?.[state.CONFIG?.primaryMediaPlayer];
    if (player) openEntityControls(player);
  };
  artwork?.addEventListener('click', open);
  info?.addEventListener('click', open);
  info?.addEventListener('keydown', (event) => {
    if ((event.key !== 'Enter' && event.key !== ' ') || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    open();
  });
}

function updateMediaSeekBar(entity) {
  try {
    if (!entity) return;

    const seek = document.querySelector('#media-tile .media-tile-seek');
    const seekFill = document.getElementById('media-tile-seek-fill');
    const timeCurrent = document.getElementById('media-tile-time-current');
    const timeTotal = document.getElementById('media-tile-time-total');
    const { duration, currentPosition } = getMediaTimeline(entity);

    // A radio stream, an idle player or a TV input has no length to measure against, and an empty
    // "0:00 ▬ 0:00" row says nothing, so the stylesheet hides it. A film or a podcast that runs
    // past an hour has h:mm:ss times, which take the row a seek bar needs beside the title.
    if (seek) {
      seek.dataset.empty = duration > 0 ? 'false' : 'true';
      seek.dataset.longTimes = duration >= 3600 ? 'true' : 'false';
    }

    const format = (seconds) => utils.formatDuration(Math.max(0, Math.floor(seconds)) * 1000);
    if (timeCurrent) timeCurrent.textContent = format(currentPosition);
    if (timeTotal) timeTotal.textContent = duration > 0 ? format(duration) : '--:--';

    if (seekFill) {
      const percentage =
        duration > 0 ? Math.max(0, Math.min(100, (currentPosition / duration) * 100)) : 0;
      seekFill.style.width = `${percentage}%`;
    }
  } catch (error) {
    console.error('Error updating seek bar:', error);
  }
}

function callMediaTileService(action) {
  try {
    const primaryPlayer = state.CONFIG.primaryMediaPlayer;
    if (!primaryPlayer) return;

    const mapped = { previous: 'previous_track', next: 'next_track', play: 'play', pause: 'pause' };
    if (mapped[action]) return callMediaPlayerService(primaryPlayer, mapped[action]);
  } catch (error) {
    console.error('Error calling media tile service:', error);
    dialogs.showToast(t('Failed to control media player'), 'error', 3000);
  }
}

// --- Misc UI ---
function showSetupIfNeeded() {
  try {
    const container = document.getElementById('quick-controls');
    if (!container) return;
    // An OAuth setup without a token is configured but waiting on its authorization; the
    // main window's connection panel explains that, so it never gets setup instructions.
    const needsSetup =
      !state.CONFIG ||
      !state.CONFIG.homeAssistant ||
      (state.CONFIG.homeAssistant.token === 'YOUR_LONG_LIVED_ACCESS_TOKEN' &&
        state.CONFIG.homeAssistant.authMethod !== 'oauth');
    // The connection panel owns connection progress. An empty state map can be followed by
    // individual updates, which need the saved tiles in the grid to replace them in place.
    if (!needsSetup) return;
    const detail = t(
      'Connect your Home Assistant server to start building a compact control panel for your desktop.'
    );
    container.innerHTML = `
      <div class="status-message" role="status">
        <span class="status-message-icon" aria-hidden="true">${lineIconMarkup('settings')}</span>
        <h3 class="status-message-title">${utils.escapeHtml(t('Set up your connection'))}</h3>
        <p class="status-message-detail">${utils.escapeHtml(detail)}</p>
        <button type="button" class="btn btn-secondary status-message-action">${utils.escapeHtml(t('Open Settings'))}</button>
      </div>`;
    container
      .querySelector('.status-message-action')
      ?.addEventListener('click', () => document.getElementById('settings-btn')?.click());
  } catch (error) {
    console.error('Error showing setup prompt:', error);
  }
}

function updateTimeDisplay() {
  try {
    const now = new Date();
    const timeEl = document.getElementById('current-time');
    const dateEl = document.getElementById('current-date');

    // A 12-hour clock reads "7:31 AM" like every other time label; a 24-hour one keeps "07:31".
    // The text changes once a minute, and writing the same text again still replaces the node.
    const time = formatClockTime(now, getClockFaceTimeOptions());
    const date = formatDate(now, getClockDateOptions());
    if (timeEl && timeEl.textContent !== time) timeEl.textContent = time;
    if (dateEl && dateEl.textContent !== date) dateEl.textContent = date;
  } catch (error) {
    console.error('Error updating time display:', error);
  }
}

function handleCameraModalClosed(event) {
  try {
    const entityId = event?.detail?.entityId;
    if (!entityId) return;
    const entity = state.STATES[entityId];
    if (entity) {
      updateEntityInUI(entity);
      camera.refreshCameraPreview(entityId, { force: true });
    }
  } catch (error) {
    console.error('Error refreshing camera tile after modal close:', error);
  }
}

document.addEventListener('camera-modal-closed', handleCameraModalClosed);

// Relative date labels depend on the local calendar day even when the HA state is unchanged.
// Visit mounted controls, including primary cards and desktop pins, instead of fetching states
// or rebuilding the dashboard. The existing update paths preserve focus and control identity.
function updateDateDisplays() {
  const entityIds = new Set(
    Array.from(
      document.querySelectorAll('.control-item[data-entity-id]'),
      (tile) => tile.dataset.entityId
    )
  );
  for (const entityId of entityIds) {
    const entity = state.STATES?.[entityId];
    const domain = getEntityDomain(entityId);
    if (!['sensor', 'date', 'datetime', 'input_datetime'].includes(domain)) continue;
    if (!/^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(entity?.state || '')) continue;
    if (utils.isTimerLikeSensor(entity)) continue;
    updateEntityInUI(entity);
  }
}

function updateTimerDisplays() {
  try {
    if (!hasVisibleTimerEntities) return;

    // Find all timer entities AND sensor entities with timer attributes in Quick Access
    const timerElements = document.querySelectorAll('.control-item.timer-entity');

    timerElements.forEach((timerEl) => {
      const entityId = timerEl.dataset.entityId;
      const entity = state.STATES[entityId];

      if (!entity) return;

      // Handle timer.* entities
      if (entityId.startsWith('timer.')) {
        if (entity.state !== 'active') return;

        // Calculate remaining time
        const finishesAt = entity.attributes?.finishes_at;
        if (!finishesAt) return;

        const endTime = new Date(finishesAt).getTime();
        const now = Date.now();
        const remaining = Math.max(0, Math.floor((endTime - now) / 1000));

        // Format as mm:ss or hh:mm:ss
        const hours = Math.floor(remaining / 3600);
        const minutes = Math.floor((remaining % 3600) / 60);
        const seconds = remaining % 60;

        let display;
        if (hours > 0) {
          display = `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        } else {
          display = `${minutes}:${String(seconds).padStart(2, '0')}`;
        }

        // Update the countdown display
        const countdownEl = timerEl.querySelector('.timer-countdown');
        if (countdownEl && countdownEl.textContent !== display) {
          countdownEl.textContent = display;
        }
      }
      // Handle sensor.* entities that are timers (like Google Kitchen Timer)
      else if (entityId.startsWith('sensor.')) {
        // Check for various timer end time attributes
        let finishesAt =
          entity.attributes?.finishes_at ||
          entity.attributes?.end_time ||
          entity.attributes?.finish_time;

        // If no attribute, check if state is a timestamp (Google Kitchen Timer uses state as timestamp)
        if (
          !finishesAt &&
          entity.state &&
          entity.state !== 'unavailable' &&
          entity.state !== 'unknown'
        ) {
          // Only treat as timestamp if it looks like a full ISO 8601 date-time string with time component
          // Require time component (YYYY-MM-DDTHH:mm or YYYY-MM-DD HH:mm) to avoid matching date-only sensors
          // This prevents matching calendar/date sensors showing "2025-12-25" and other date-only values
          const iso8601Pattern = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/;
          const looksLikeTimestamp = iso8601Pattern.test(entity.state);
          if (looksLikeTimestamp) {
            const stateTime = new Date(entity.state).getTime();
            if (!isNaN(stateTime)) {
              finishesAt = entity.state;
            }
          }
        }

        if (!finishesAt) return;

        // Check if timer is active (finishes_at is in the future)
        const endTime = new Date(finishesAt).getTime();
        const now = Date.now();

        if (endTime <= now) {
          // Timer finished
          const countdownEl = timerEl.querySelector('.timer-countdown');
          if (countdownEl) {
            countdownEl.textContent = t('Finished');
          }
          return;
        }

        const remaining = Math.max(0, Math.floor((endTime - now) / 1000));

        // Format as mm:ss or hh:mm:ss
        const hours = Math.floor(remaining / 3600);
        const minutes = Math.floor((remaining % 3600) / 60);
        const seconds = remaining % 60;

        let display;
        if (hours > 0) {
          display = `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        } else {
          display = `${minutes}:${String(seconds).padStart(2, '0')}`;
        }

        // Update the countdown display
        const countdownEl = timerEl.querySelector('.timer-countdown');
        if (countdownEl && countdownEl.textContent !== display) {
          countdownEl.textContent = display;
        }
      }
    });
  } catch {
    // Silent fail - timers will just show static state from entity updates
  }
}

// Marks the preset chip that matches the level now shown (25%, 50%..., Low, Medium...), so a row of
// presets shows where the slider is and a screen reader hears which one is on. A dialog's chips
// take the .active look; a pin's are drawn from data-active, like its other selected buttons.
function markPresetButtons(buttons, level, dataName, { pin = false } = {}) {
  const shown = Math.round(Number(level));
  buttons.forEach((button) => {
    const selected = Number(button.dataset[dataName]) === shown;
    if (pin) button.dataset.active = selected ? 'true' : 'false';
    else button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
}

// Follow every light the group declares, including ones missing from a partial snapshot.
function getLightGroupMemberIds(light) {
  const members = light.attributes?.entity_id;
  return Array.isArray(members)
    ? [
        ...new Set(
          members.filter(
            (id) =>
              typeof id === 'string' && id !== light.entity_id && getEntityDomain(id) === 'light'
          )
        ),
      ]
    : [];
}

function showBrightnessSlider(light, { replaces = null, focusSelector = null } = {}) {
  try {
    const name = utils.escapeHtml(utils.getEntityDisplayName(light));
    const currentBrightness =
      light.state === 'on' ? utils.brightnessToPercent(light.attributes.brightness) : 0;
    const canSetBrightness = getEntityCapabilities(light).canSetBrightness;
    // What the controls were built from; a different set (the light came back from unavailable,
    // an integration reported its colour modes late) rebuilds the dialog.
    const getLightSignature = (entity) => {
      const capabilities = getEntityCapabilities(entity);
      const attributes = entity.attributes || {};
      return JSON.stringify([
        capabilities.canSetBrightness,
        supportsLightColorTemp(attributes) && getLightColorTempRange(attributes),
        supportsLightColor(attributes),
        capabilities.canSetEffect && attributes.effect_list,
        getLightGroupMemberIds(entity),
      ]);
    };
    const openedSignature = getLightSignature(light);
    const lightAttributes = light.attributes || {};
    const showColorTempControl = supportsLightColorTemp(lightAttributes);
    const showColorControl = supportsLightColor(lightAttributes);
    const colorTempRange = getLightColorTempRange(lightAttributes);
    // A light in RGB mode has no colour temperature; the slider says so instead of showing the
    // range's middle as if it were a reading.
    const reportedColorTemp = getInitialLightColorTempKelvin(lightAttributes, colorTempRange);
    const midpointColorTemp = Math.round((colorTempRange.min + colorTempRange.max) / 2);
    const currentColorTemp = reportedColorTemp ?? midpointColorTemp;
    const currentColorHex = rgbToHex(lightAttributes.rgb_color);
    const colorTempMarkup = showColorTempControl
      ? `
            <div class="brightness-color-temp">
              <div class="brightness-control-heading">
                <span>${utils.escapeHtml(t('Color temperature'))}</span>
                <span id="light-color-temp-value">${reportedColorTemp === null ? '—' : formatKelvin(reportedColorTemp)}</span>
              </div>
              <input
                type="range"
                min="${colorTempRange.min}"
                max="${colorTempRange.max}"
                step="50"
                value="${currentColorTemp}"
                id="light-color-temp-slider"
                class="light-color-temp-slider${reportedColorTemp === null ? ' is-unset' : ''}"
                aria-label="${escapeHtmlAttribute(t('Color temperature'))}"
                ${reportedColorTemp === null ? '' : `aria-valuetext="${escapeHtmlAttribute(formatKelvin(reportedColorTemp))}"`}
              />
              <div class="brightness-slider-labels">
                <span>${utils.escapeHtml(translateInContext('Color temperature: Warm', 'Warm'))}</span>
                <span>${utils.escapeHtml(translateInContext('Color temperature: Cool', 'Cool'))}</span>
              </div>
            </div>
        `
      : '';
    const colorControlMarkup = showColorControl
      ? `
            <div class="brightness-color-picker">
              <div class="brightness-control-heading">
                <span>${utils.escapeHtml(t('Color'))}</span>
              </div>
              <div class="brightness-color-row">
                <input
                  type="color"
                  value="${escapeHtmlAttribute(currentColorHex)}"
                  id="light-color-picker"
                  class="light-color-picker"
                  aria-label="${escapeHtmlAttribute(t('Light color'))}"
                />
                <div class="light-color-swatches">
                  ${LIGHT_COLOR_PRESETS.map(
                    ({ hex, name }) => `
                    <button
                      class="light-color-swatch"
                      type="button"
                      data-color="${escapeHtmlAttribute(hex)}"
                      style="--swatch-color: ${escapeHtmlAttribute(hex)}"
                      title="${escapeHtmlAttribute(t(name))}"
                      aria-label="${escapeHtmlAttribute(t('Set light color {{color}}', { color: t(name) }))}"
                      aria-pressed="${hex.toLowerCase() === currentColorHex.toLowerCase() ? 'true' : 'false'}"
                    ></button>
                  `
                  ).join('')}
                </div>
              </div>
            </div>
        `
      : '';

    const effectList = Array.isArray(lightAttributes.effect_list)
      ? lightAttributes.effect_list.filter((item) => typeof item === 'string' && item.trim())
      : [];
    const currentEffect = typeof lightAttributes.effect === 'string' ? lightAttributes.effect : '';
    // The light's own list says how to end an effect ("None", "off", "Solid"), so no entry is added
    // for that. The empty one only shows while no effect of the list is running, and is not offered.
    const effectControlMarkup = describeEntity(light).capabilities.canSetEffect
      ? `
            <div class="light-effect-control">
              <div class="brightness-control-heading">
                <label for="light-effect-select">${utils.escapeHtml(t('Effect'))}</label>
              </div>
              <select id="light-effect-select" class="form-control">
                <option value="" disabled hidden ${effectList.includes(currentEffect) ? '' : 'selected'}>${utils.escapeHtml(t('None'))}</option>
                ${effectList
                  .map(
                    (effect) =>
                      `<option value="${escapeHtmlAttribute(effect)}" ${effect === currentEffect ? 'selected' : ''}>${utils.escapeHtml(effect)}</option>`
                  )
                  .join('')}
              </select>
            </div>
        `
      : '';

    const groupMemberIds = getLightGroupMemberIds(light);
    const groupMembersMarkup = groupMemberIds.length
      ? `
            <details class="light-group-members" id="light-group-members">
              <summary></summary>
              <ul class="light-group-list">
                ${groupMemberIds
                  .map(
                    (id, index) => `
                <li class="light-group-member" data-entity-id="${escapeHtmlAttribute(id)}">
                  <span class="light-group-name" id="light-group-name-${index}"></span>
                  <input type="range" min="0" max="100" class="brightness-slider light-group-slider" aria-labelledby="light-group-name-${index}" hidden />
                  <button type="button" class="btn btn-secondary btn-sm light-group-toggle" aria-labelledby="light-group-name-${index}"></button>
                </li>`
                  )
                  .join('')}
              </ul>
            </details>
        `
      : '';

    const modal = document.createElement('div');
    modal.className = 'modal brightness-modal';
    modal.innerHTML = `
      <div class="modal-content brightness-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="brightness-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="brightness-content">
            <div class="brightness-icon-wrapper">
              <div class="brightness-icon" id="brightness-icon">${lineIconMarkup('lightbulb')}</div>
            </div>
            <div class="brightness-value-large" id="brightness-value-large">${canSetBrightness ? formatPercent(currentBrightness) : utils.escapeHtml(t(light.state === 'on' ? 'On' : 'Off'))}</div>
            <div class="brightness-label">${utils.escapeHtml(t(canSetBrightness ? 'Brightness' : 'State'))}</div>
            ${
              canSetBrightness
                ? `<div class="brightness-slider-wrapper">
              <input 
                type="range" 
                min="0" 
                max="100" 
                value="${currentBrightness}" 
                id="brightness-slider" 
                class="brightness-slider" 
                aria-label="${escapeHtmlAttribute(t('Brightness'))}" 
                aria-valuetext="${escapeHtmlAttribute(formatPercent(currentBrightness))}"
              />
            </div>
            <div class="brightness-presets">
              ${[25, 50, 75, 100]
                .map(
                  (preset) =>
                    `<button class="brightness-preset-btn" data-preset="${preset}">${utils.escapeHtml(formatPercent(preset))}</button>`
                )
                .join('')}
            </div>
            `
                : ''
            }
            ${colorTempMarkup}
            ${colorControlMarkup}
            ${effectControlMarkup}
            ${groupMembersMarkup}
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="brightness-cancel">${utils.escapeHtml(t('Close'))}</button>
          <button class="btn btn-primary" id="turn-off-btn">${utils.escapeHtml(t('Turn off'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, light);
    attachOpenInHomeAssistantHeaderButton(modal, light);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'brightness-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: light.entity_id,
    });

    const slider = modal.querySelector('#brightness-slider');
    const valueLarge = modal.querySelector('#brightness-value-large');
    const icon = modal.querySelector('#brightness-icon');
    const closeBtn = modal.querySelector('#brightness-close');
    const cancelBtn = modal.querySelector('#brightness-cancel');
    const turnOffBtn = modal.querySelector('#turn-off-btn');
    const presetButtons = modal.querySelectorAll('.brightness-preset-btn');
    const colorTempSlider = modal.querySelector('#light-color-temp-slider');
    const colorTempValue = modal.querySelector('#light-color-temp-value');
    const colorPicker = modal.querySelector('#light-color-picker');
    const colorSwatches = modal.querySelectorAll('.light-color-swatch');
    const effectSelect = modal.querySelector('#light-effect-select');
    const memberList = modal.querySelector('.light-group-list');
    const memberRows = [...modal.querySelectorAll('.light-group-member')];
    // Draws each member as Home Assistant last reported it, leaving a slider alone while it is held.
    const renderGroupMembers = () => {
      if (!memberList) return;
      let count = 0;
      memberRows.forEach((row) => {
        const member = state.STATES?.[row.dataset.entityId];
        const nameEl = row.querySelector('.light-group-name');
        const memberSlider = row.querySelector('.light-group-slider');
        const toggle = row.querySelector('.light-group-toggle');
        if (!member) {
          row.remove();
          return;
        }
        if (!row.parentElement) memberList.insertBefore(row, memberList.children[count] || null);
        count += 1;
        const description = describeEntity(member);
        const isOn = member.state === 'on';
        nameEl.textContent = utils.getEntityDisplayName(member);
        toggle.textContent = isOn ? t('On') : t('Off');
        toggle.setAttribute('aria-pressed', String(isOn));
        const enabled =
          description.available &&
          hasLiveState(member.entity_id) &&
          hasLiveState(light.entity_id) &&
          !modal.classList.contains('entity-unavailable');
        toggle.disabled = !enabled;
        memberSlider.hidden = !description.capabilities.canSetBrightness;
        memberSlider.disabled = !enabled || memberSlider.hidden;
        if (document.activeElement !== memberSlider) {
          const percent = isOn ? utils.brightnessToPercent(member.attributes?.brightness) : 0;
          memberSlider.value = String(percent);
          memberSlider.setAttribute('aria-valuetext', formatPercent(percent));
        }
      });
      memberList.parentElement.hidden = count === 0;
      memberList.previousElementSibling.textContent = t('Group members ({{count}})', { count });
    };
    memberRows.forEach((row) => {
      const id = row.dataset.entityId;
      row.querySelector('.light-group-toggle').addEventListener('click', () => {
        const member = state.STATES?.[id];
        if (member) void runEntityAction(member, 'toggle');
      });
      const memberSlider = row.querySelector('.light-group-slider');
      memberSlider.addEventListener('input', () => {
        const member = state.STATES?.[id];
        memberSlider.setAttribute('aria-valuetext', formatPercent(Number(memberSlider.value)));
        if (member && !memberSlider.disabled)
          void runEntityAction(member, 'brightness', Number(memberSlider.value));
      });
    });
    renderGroupMembers();
    // The big number is also what a screen reader says for the slider: "80%", not "80".
    const setReadout = (text) => {
      if (valueLarge) valueLarge.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const showColorTemp = (kelvin) => {
      if (colorTempValue) colorTempValue.textContent = kelvin === null ? '—' : formatKelvin(kelvin);
      if (kelvin === null) colorTempSlider?.removeAttribute('aria-valuetext');
      else colorTempSlider?.setAttribute('aria-valuetext', formatKelvin(kelvin));
    };
    const catchUp = () => syncFromEntity(state.STATES?.[light.entity_id]);
    const isSliderHeld = trackSliderGrip(slider, catchUp);
    const isColorTempHeld = trackSliderGrip(colorTempSlider, catchUp);

    // Track current light state
    let lightIsOn = light.state === 'on';
    let confirmedLightIsOn = lightIsOn;
    let confirmedBrightness = currentBrightness;
    // Null while the light reports none: nothing to roll back to or to write back.
    let confirmedColorTemp = reportedColorTemp;
    let confirmedColorHex = currentColorHex;
    // Shown optimistically by Turn On, which lets the light restore its own last brightness.
    let lastOnBrightness = currentBrightness;
    let brightnessDebounceTimer = null;
    let colorTempDebounceTimer = null;
    let colorDebounceTimer = null;
    let lightCommandRevision = 0;
    const lightCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const cancelPendingLightCommands = () => {
      brightnessDebounceTimer?.cancel();
      colorTempDebounceTimer?.cancel();
      colorDebounceTimer?.cancel();
      brightnessDebounceTimer = colorTempDebounceTimer = colorDebounceTimer = null;
      lightCommandRevision += 1;
    };
    const callLightService = (service, data, rollback) => {
      const revision = ++lightCommandRevision;
      const finish = lightCommands.begin();
      return callServiceWithUiRollback(light, 'light', service, data, () => {
        if (revision === lightCommandRevision) rollback?.();
      }).then((result) => {
        if (!finish()) return result;
        // Apply a state Home Assistant pushed while this command was pending, after its handler.
        if (missedLiveUpdate) setTimeout(() => syncFromEntity(state.STATES?.[light.entity_id]));
        return { ...result, ok: result.ok && revision === lightCommandRevision };
      });
    };
    const hasPendingLightCommand = () =>
      !!(brightnessDebounceTimer || colorTempDebounceTimer || colorDebounceTimer) ||
      lightCommands.pending;

    // Update turn off/on button text
    const updateTurnButton = () => {
      if (!canSetBrightness && valueLarge) valueLarge.textContent = lightIsOn ? t('On') : t('Off');
      if (turnOffBtn) {
        turnOffBtn.textContent = lightIsOn ? t('Turn off') : t('Turn on');
      }
    };
    updateTurnButton();
    // After updateTurnButton, which would otherwise write "Off" over "Unavailable".
    showUnavailableDialogState(modal, light);

    // Close handlers
    let isClosing = false;
    let unsubscribe = () => {};
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      unsubscribe();
      brightnessDebounceTimer?.cancel();
      colorTempDebounceTimer?.cancel();
      colorDebounceTimer?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Update icon and accent based on brightness
    // One bulb whose glow follows the level (see .brightness-icon in styles.css); off swaps in
    // the struck-through bulb.
    const updateIconAndAccent = (value) => {
      markPresetButtons(presetButtons, value, 'preset');
      if (!icon) return;
      const iconName = value === 0 ? 'lightbulb-off' : 'lightbulb';
      if (icon.firstElementChild?.dataset.icon !== iconName) setLineIconContent(icon, iconName);
      if (value === 0) icon.className = 'brightness-icon brightness-off';
      else if (value <= 25) icon.className = 'brightness-icon brightness-low';
      else if (value <= 50) icon.className = 'brightness-icon brightness-mid';
      else if (value <= 75) icon.className = 'brightness-icon brightness-high';
      else icon.className = 'brightness-icon brightness-max';
    };

    // Slider behavior with debounce
    if (slider) {
      const applyValue = (value) => {
        setReadout(formatPercent(value));
        updateIconAndAccent(value);
        if (value > 0) lastOnBrightness = value;
        brightnessDebounceTimer?.cancel();
        brightnessDebounceTimer = queueControlChange(slider, 120, () => {
          brightnessDebounceTimer = null;
          const brightness = Math.round((value / 100) * 255);
          const nextIsOn = brightness > 0;
          const service = nextIsOn ? 'turn_on' : 'turn_off';
          const serviceData = nextIsOn
            ? { entity_id: light.entity_id, brightness }
            : { entity_id: light.entity_id };
          callLightService(service, serviceData, () => {
            lightIsOn = confirmedLightIsOn;
            slider.value = String(confirmedBrightness);
            setReadout(formatPercent(confirmedBrightness));
            updateIconAndAccent(confirmedBrightness);
            updateTurnButton();
          }).then(({ ok }) => {
            if (!ok) return;
            confirmedBrightness = value;
            confirmedLightIsOn = nextIsOn;
            lightIsOn = nextIsOn;
            updateTurnButton();
          });
        });
      };
      slider.addEventListener('input', (e) => {
        const value = parseInt(e.target.value, 10) || 0;
        applyValue(value);
      });
      // Initialize icon/accent
      updateIconAndAccent(currentBrightness);
    }

    // Presets
    presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = parseInt(btn.getAttribute('data-preset'), 10) || 0;
        const sliderEl = modal.querySelector('#brightness-slider');
        if (sliderEl) {
          sliderEl.value = String(preset);
          sliderEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    });

    if (colorTempSlider) {
      colorTempSlider.addEventListener('input', (e) => {
        const kelvin = clampRange(
          Math.round(Number(e.target.value)),
          colorTempRange.min,
          colorTempRange.max
        );
        showColorTemp(kelvin);
        colorTempSlider.classList.remove('is-unset');
        colorTempDebounceTimer?.cancel();
        colorTempDebounceTimer = queueControlChange(colorTempSlider, 150, () => {
          colorTempDebounceTimer = null;
          lightIsOn = true;
          updateTurnButton();
          callLightService(
            'turn_on',
            {
              entity_id: light.entity_id,
              color_temp_kelvin: kelvin,
            },
            () => {
              lightIsOn = confirmedLightIsOn;
              colorTempSlider.value = String(confirmedColorTemp ?? midpointColorTemp);
              showColorTemp(confirmedColorTemp);
              colorTempSlider.classList.toggle('is-unset', confirmedColorTemp === null);
              updateTurnButton();
            }
          ).then(({ ok }) => {
            if (!ok) return;
            confirmedColorTemp = kelvin;
            confirmedLightIsOn = true;
          });
        });
      });
    }

    const applyColor = (hexColor) => {
      const rgb = hexToRgb(hexColor);
      if (!rgb) return;
      if (colorPicker) colorPicker.value = rgbToHex([rgb.r, rgb.g, rgb.b]);
      colorDebounceTimer?.cancel();
      colorDebounceTimer = queueControlChange(colorPicker, 150, () => {
        colorDebounceTimer = null;
        lightIsOn = true;
        updateTurnButton();
        callLightService(
          'turn_on',
          {
            entity_id: light.entity_id,
            rgb_color: [rgb.r, rgb.g, rgb.b],
          },
          () => {
            lightIsOn = confirmedLightIsOn;
            if (colorPicker) colorPicker.value = confirmedColorHex;
            markSwatches(confirmedColorHex);
            updateTurnButton();
          }
        ).then(({ ok }) => {
          if (!ok) return;
          confirmedColorHex = rgbToHex([rgb.r, rgb.g, rgb.b]);
          confirmedLightIsOn = true;
        });
      });
    };

    if (colorPicker) {
      colorPicker.addEventListener('input', (e) => {
        applyColor(e.target.value);
        markSwatches(e.target.value);
      });
    }

    // The swatch that matches the colour now chosen is marked, so a row of colours shows where it is.
    const markSwatches = (hexColor) => {
      colorSwatches.forEach((btn) => {
        const selected = btn.dataset.color.toLowerCase() === String(hexColor).toLowerCase();
        btn.classList.toggle('active', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
    };
    markSwatches(currentColorHex);

    colorSwatches.forEach((btn) => {
      btn.addEventListener('click', () => {
        applyColor(btn.getAttribute('data-color'));
        markSwatches(btn.dataset.color);
      });
    });

    // Turn off/on button
    if (turnOffBtn) {
      turnOffBtn.onclick = () => {
        cancelPendingLightCommands();
        const previousLightIsOn = confirmedLightIsOn;
        const previousBrightness = confirmedBrightness;
        if (lightIsOn) {
          lightIsOn = false;
          if (slider) slider.value = '0';
          setReadout(formatPercent(0));
          updateIconAndAccent(0);
          callLightService('turn_off', { entity_id: light.entity_id }, () => {
            lightIsOn = previousLightIsOn;
            if (slider) slider.value = String(previousBrightness);
            setReadout(formatPercent(previousBrightness));
            updateIconAndAccent(previousBrightness);
            updateTurnButton();
          }).then(({ ok }) => {
            if (!ok) return;
            confirmedLightIsOn = false;
            confirmedBrightness = 0;
          });
        } else {
          // Like Home Assistant's own toggle, send no brightness so the light restores its
          // last level; show the last level seen here until the live state confirms it.
          lightIsOn = true;
          const targetValue = lastOnBrightness > 0 ? lastOnBrightness : 100;
          if (slider) slider.value = String(targetValue);
          setReadout(formatPercent(targetValue));
          updateIconAndAccent(targetValue);
          callLightService('turn_on', { entity_id: light.entity_id }, () => {
            lightIsOn = previousLightIsOn;
            if (slider) slider.value = String(previousBrightness);
            setReadout(formatPercent(previousBrightness));
            updateIconAndAccent(previousBrightness);
            updateTurnButton();
          }).then(({ ok }) => {
            if (!ok) return;
            confirmedLightIsOn = true;
            confirmedBrightness = targetValue;
          });
        }
        updateTurnButton();
      };
    }

    // Follow Home Assistant while open (e.g. an external turn-off), but never under a pending
    // command or a focused control.
    const syncFromEntity = (latest, { connectionChanged = false } = {}) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, light);
      if (nextEntity.state !== 'unavailable' && getLightSignature(nextEntity) !== openedSignature) {
        // The controls were decided when the dialog opened, so rebuild it in place, keeping focus.
        isClosing = true;
        cancelPendingLightCommands();
        entityDetailClosers.delete(closeModal);
        unsubscribe();
        showBrightnessSlider(nextEntity, {
          replaces: modal,
          focusSelector: getDialogFocusSelector(modal),
        });
        modal.remove();
        return;
      }
      syncLightControls(nextEntity, connectionChanged);
      // After the values and turn button, which would otherwise write over "Unavailable".
      showUnavailableDialogState(modal, nextEntity);
      renderGroupMembers();
    };
    const syncLightControls = (nextEntity, connectionChanged) => {
      // Only a state pushed while a command is in flight can reflect it; replay that one later.
      missedLiveUpdate = lightCommands.pending;
      if (hasPendingLightCommand()) return;
      const attributes = nextEntity.attributes || {};
      const isOn = nextEntity.state === 'on';
      const brightness = isOn ? utils.brightnessToPercent(attributes.brightness) : 0;
      lightIsOn = confirmedLightIsOn = isOn;
      confirmedBrightness = brightness;
      if (brightness > 0) lastOnBrightness = brightness;
      if (slider && !isSliderHeld()) {
        slider.value = String(brightness);
        setReadout(formatPercent(brightness));
        updateIconAndAccent(brightness);
      }
      // A light that reports no colour temperature (off, in RGB mode, or a reading that is not a
      // positive number) leaves the slider as it is, so it does not flip to unset each time the
      // light is switched off.
      const liveColorTemp = getInitialLightColorTempKelvin(attributes, colorTempRange);
      if (colorTempSlider && !isColorTempHeld() && (liveColorTemp !== null || connectionChanged)) {
        confirmedColorTemp = liveColorTemp;
        colorTempSlider.value = String(liveColorTemp ?? midpointColorTemp);
        showColorTemp(liveColorTemp);
        colorTempSlider.classList.toggle('is-unset', liveColorTemp === null);
      }
      if (
        colorPicker &&
        document.activeElement !== colorPicker &&
        (attributes.rgb_color || connectionChanged)
      ) {
        confirmedColorHex = rgbToHex(attributes.rgb_color);
        colorPicker.value = confirmedColorHex;
        markSwatches(confirmedColorHex);
      }
      if (effectSelect && document.activeElement !== effectSelect) {
        const liveEffect = typeof attributes.effect === 'string' ? attributes.effect : '';
        effectSelect.value = effectList.includes(liveEffect) ? liveEffect : '';
      }
      updateTurnButton();
    };
    if (effectSelect) {
      effectSelect.addEventListener('change', () => {
        const nextEffect = effectSelect.value;
        if (!nextEffect) return;
        lightIsOn = true;
        updateTurnButton();
        void callLightService('turn_on', { entity_id: light.entity_id, effect: nextEffect }).then(
          ({ ok }) => {
            if (ok) confirmedLightIsOn = true;
          }
        );
      });
    }
    const stopFollowingLight = followDeviceDialog(modal, light, syncFromEntity, {
      cancelPending: cancelPendingLightCommands,
      isMember: (id) => groupMemberIds.includes(id),
    });
    const stopFollowingMembers = groupMemberIds.map((id) =>
      state.subscribeEntity(id, () => {
        if (modal.isConnected && !isClosing) renderGroupMembers();
      })
    );
    unsubscribe = () => {
      stopFollowingLight();
      stopFollowingMembers.forEach((stop) => stop());
    };
    // The colour picker's own popup keeps focus while it is open, and is skipped until it closes.
    colorPicker?.addEventListener('blur', catchUp);

    // Close on backdrop click only when clicking the overlay
  } catch (error) {
    console.error('Error showing brightness slider:', error);
  }
}

const climateRangeControllers = new WeakMap();

function climateRangeMarkup(capabilities, { pin = false, unit = '' } = {}) {
  if (!capabilities.canSetRange) return '';
  // Both bounds share the entity's full scale so their thumbs sit where the values are.
  const scaleLabels = pin
    ? ''
    : `<span class="climate-slider-labels" aria-hidden="true">
        <span>${formatMeasurement(capabilities.minTemp, unit)}</span>
        <span>${formatMeasurement(capabilities.maxTemp, unit)}</span>
      </span>`;
  const rows = ['low', 'high']
    .map((bound) => {
      const low = bound === 'low';
      const label = low ? t('Heating target') : t('Cooling target');
      // A pin names each bound by its mode, as its mode buttons do: the HVAC action names it used
      // ("Heating", "Cooling") are states in the packs ("Calentando", "制热中") and ran long
      // ("Refroidissement").
      const visibleLabel = pin ? formatDesktopPinClimateModeLabel(low ? 'heat' : 'cool') : label;
      return `<label class="${pin ? 'desktop-pin-panel-slider-row' : 'climate-slider-wrapper'}">
      <span class="${pin ? 'desktop-pin-panel-slider-label' : 'climate-temp-label'}">${utils.escapeHtml(visibleLabel)}</span>
      <input type="range" class="${pin ? 'desktop-pin-panel-slider' : 'climate-slider'}" data-climate-range="${bound}"
        min="${capabilities.minTemp}" max="${capabilities.maxTemp}"
        step="${capabilities.temperatureStep}" value="${low ? capabilities.targetLow : capabilities.targetHigh}"
        aria-label="${utils.escapeHtml(label)}" />
      ${scaleLabels}
    </label>`;
    })
    .join('');
  // On a pin the two rows share one label column, so both tracks start and end where the other's
  // do: sized row by row, the cooling track began 33px later than the heating one in French and
  // was about 40% shorter, though both run over the same scale.
  return pin ? `<div class="desktop-pin-climate-range">${rows}</div>` : rows;
}

// A slider emits input during the drag and change when the value is committed.
// Send that last value immediately so closing the dialog cannot discard it.
function queueControlChange(input, delay, send) {
  if (input?.disabled) return null;
  const started = deviceSession();
  const cancel = () => {
    clearTimeout(timeout);
    input?.removeEventListener('change', commit);
  };
  const commit = () => {
    cancel();
    if (started === deviceSession() && !input?.disabled) void send();
  };
  const timeout = setTimeout(commit, delay);
  input?.addEventListener('change', commit);
  return { cancel };
}

function bindClimateRangeControls(root, entity, capabilities, onChange, unit = '') {
  const low = root.querySelector('[data-climate-range="low"]');
  const high = root.querySelector('[data-climate-range="high"]');
  if (!low || !high) return null;
  let confirmed = { low: capabilities.targetLow, high: capabilities.targetHigh };
  let revision = 0;
  let timer;
  let pending = false;
  const edited = new Set();
  // A service response can precede the device report. Protect each changed
  // bound against stale reports until it is echoed, with a bounded grace period.
  const awaitingEcho = new Map();
  const serviceData = () => {
    for (const input of edited) {
      awaitingEcho.set(input, { value: Number(input.value), until: Date.now() + 8000 });
    }
    edited.clear();
    return {
      entity_id: entity.entity_id,
      target_temp_low: displayedRange.low,
      target_temp_high: displayedRange.high,
    };
  };
  let displayedRange = confirmed;
  let draggedInput = null;
  // A screen reader says each target with its unit ("20 °C"), as it does for the single target.
  const describe = (range) => {
    low.setAttribute('aria-valuetext', formatTemperature(range.low, unit));
    high.setAttribute('aria-valuetext', formatTemperature(range.high, unit));
  };
  const apply = (range) => {
    displayedRange = range;
    low.value = String(range.low);
    high.value = String(range.high);
    describe(range);
    onChange(range);
  };
  // A thumb the user is dragging or has focused keeps its value when Home Assistant reports a
  // change; it catches up once released or left.
  const isHeld = (input) => input === draggedInput || document.activeElement === input;
  const applyAroundHeld = (range) => {
    apply({
      low: isHeld(low) ? Number(low.value) : range.low,
      high: isHeld(high) ? Number(high.value) : range.high,
    });
  };
  const controller = {
    sync(range) {
      for (const [input, sent] of awaitingEcho) {
        if (Date.now() >= sent.until || (input === low ? range.low : range.high) === sent.value)
          awaitingEcho.delete(input);
      }
      if (
        (edited.size || awaitingEcho.size) &&
        Number.isFinite(range.low) &&
        Number.isFinite(range.high)
      ) {
        // Rebase the untouched bound on changes from another controller.
        confirmed = range;
        const next = {
          low: edited.has(low) ? displayedRange.low : (awaitingEcho.get(low)?.value ?? range.low),
          high: edited.has(high)
            ? displayedRange.high
            : (awaitingEcho.get(high)?.value ?? range.high),
        };
        if (next.low > next.high) {
          controller.cancel();
          apply(range);
        } else {
          // The queued call holds this same draft until it is sent.
          Object.assign(displayedRange, next);
          apply(displayedRange);
        }
      } else if (pending) onChange(displayedRange);
      else {
        confirmed = range;
        applyAroundHeld(range);
      }
    },
    cancel() {
      timer?.cancel();
      revision += 1;
      pending = false;
      draggedInput = null;
      edited.clear();
      awaitingEcho.clear();
    },
  };
  [low, high].forEach((input) => {
    const release = () => {
      if (draggedInput === input) draggedInput = null;
      if (!pending && !awaitingEcho.size) applyAroundHeld(confirmed);
    };
    input.addEventListener('pointerdown', () => {
      draggedInput = input;
    });
    input.addEventListener('pointerup', release);
    input.addEventListener('pointercancel', release);
    input.addEventListener('blur', release);
    input.addEventListener('input', (event) => {
      event.stopPropagation();
      // The bounds cannot cross: the dragged thumb stops at the other one.
      if (Number(low.value) > Number(high.value)) {
        if (input === low) low.value = high.value;
        else high.value = low.value;
      }
      const range = { low: Number(low.value), high: Number(high.value) };
      if (!Number.isFinite(range.low) || !Number.isFinite(range.high) || range.low > range.high)
        return;
      const requestRevision = ++revision;
      edited.add(input);
      pending = true;
      apply(range);
      timer?.cancel();
      timer = queueControlChange(input, 300, async () => {
        const { ok } = await callServiceWithUiRollback(
          entity,
          'climate',
          'set_temperature',
          serviceData(),
          () => {
            if (requestRevision === revision) {
              awaitingEcho.clear();
              apply(confirmed);
            }
          }
        );
        if (requestRevision !== revision) return;
        pending = false;
        if (ok) confirmed = range;
      });
    });
  });
  climateRangeControllers.set(root, controller);
  apply(confirmed);
  return controller;
}

// `replaces` and `focusSelector` rebuild a dialog the user is looking at (a heat/cool mode swaps the
// slider for a range): the new one takes the old one's place and opener, focus stays on the same
// control, and the entrance is not replayed.
function showClimateControls(climateEntity, { replaces = null, focusSelector = null } = {}) {
  try {
    const attributes = climateEntity?.attributes || {};
    const capabilities = getClimateControlCapabilities(climateEntity);
    const name = utils.escapeHtml(utils.getEntityDisplayName(climateEntity));
    const currentTemp = capabilities.currentTemp;
    const targetTemp = capabilities.targetTemp;
    const currentMode = String(climateEntity.state || 'off');
    const minTemp = capabilities.minTemp;
    const maxTemp = capabilities.maxTemp;
    const rawTempUnit =
      attributes.temperature_unit ||
      attributes.unit_of_measurement ||
      state.UNIT_SYSTEM?.temperature ||
      '°C';
    const tempUnit = utils.escapeHtml(rawTempUnit);
    const hasCurrentHumidity =
      attributes.current_humidity !== undefined && attributes.current_humidity !== null;
    const currentHumidity = hasCurrentHumidity
      ? utils.escapeHtml(formatPercent(attributes.current_humidity))
      : '';
    const availableModes = capabilities.hvacModes;
    const availableFanModes = capabilities.fanModes;
    const availablePresetModes = capabilities.presetModes;
    const currentFanMode = String(attributes.fan_mode || '');
    const currentPresetMode = String(attributes.preset_mode || '');
    const availableSwingModes = capabilities.canSetSwingMode ? capabilities.swingModes : [];
    const currentSwingMode = String(attributes.swing_mode || '');
    const targetHumidity = capabilities.canSetHumidity ? capabilities.targetHumidity : null;
    const hasControls =
      capabilities.canSetTemperature ||
      capabilities.canSetRange ||
      capabilities.canSetHumidity ||
      availableSwingModes.length > 0 ||
      availableModes.length > 0 ||
      availableFanModes.length > 0 ||
      availablePresetModes.length > 0;

    const modal = document.createElement('div');
    modal.className = 'modal climate-modal';
    modal.innerHTML = `
      <div class="modal-content climate-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="climate-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="climate-content">
            <div class="climate-temp-display${capabilities.canSetRange ? ' is-range' : ''}">
              <div class="climate-current-temp">
                <div class="climate-temp-label">${utils.escapeHtml(t('Current'))}</div>
                <div class="climate-temp-value">${currentTemp === null ? '—' : formatMeasurement(currentTemp, tempUnit)}</div>
              </div>
              <div class="climate-target-temp">
                <div class="climate-temp-label">${utils.escapeHtml(t('Target'))}</div>
                <div class="climate-temp-value-large" id="climate-target-value">${targetTemp === null ? '—' : formatMeasurement(targetTemp, tempUnit)}</div>
              </div>
            </div>
            ${
              hasCurrentHumidity
                ? `
              <div class="climate-extra-stats">
                <div class="climate-stat">
                  <div class="climate-temp-label">${utils.escapeHtml(t('Humidity'))}</div>
                  <div class="climate-temp-value" id="climate-humidity-value">${currentHumidity}</div>
                </div>
              </div>
            `
                : ''
            }

            ${
              capabilities.canSetTemperature
                ? `<div class="climate-slider-wrapper">
              <input
                type="range"
                min="${minTemp}"
                max="${maxTemp}"
                step="${capabilities.temperatureStep}"
                value="${targetTemp}"
                id="climate-slider"
                class="climate-slider"
                aria-label="${escapeHtmlAttribute(t('Target temperature'))}"
                aria-valuetext="${escapeHtmlAttribute(formatMeasurement(targetTemp, rawTempUnit))}"
              />
              <div class="climate-slider-labels">
                <span>${formatMeasurement(minTemp, tempUnit)}</span>
                <span>${formatMeasurement(maxTemp, tempUnit)}</span>
              </div>
            </div>`
                : ''
            }

            ${climateRangeMarkup(capabilities, { unit: tempUnit })}
            ${
              targetHumidity !== null
                ? `<div class="climate-slider-wrapper climate-humidity-target">
              <div class="climate-modes-label" id="climate-humidity-target-label">${utils.escapeHtml(t('Target humidity'))} <span id="climate-humidity-target-value">${utils.escapeHtml(formatPercent(targetHumidity))}</span></div>
              <input
                type="range"
                min="${capabilities.minHumidity}"
                max="${capabilities.maxHumidity}"
                step="1"
                value="${targetHumidity}"
                id="climate-humidity-slider"
                class="climate-slider"
                aria-labelledby="climate-humidity-target-label"
                aria-valuetext="${escapeHtmlAttribute(formatPercent(targetHumidity))}"
              />
              <div class="climate-slider-labels">
                <span>${utils.escapeHtml(formatPercent(capabilities.minHumidity))}</span>
                <span>${utils.escapeHtml(formatPercent(capabilities.maxHumidity))}</span>
              </div>
            </div>`
                : ''
            }
            ${
              availableModes.length
                ? `<div class="climate-modes">
              <div class="climate-modes-label" id="climate-mode-label">${utils.escapeHtml(t('Mode'))}</div>
              <div class="climate-mode-buttons" id="climate-mode-buttons" role="group" aria-labelledby="climate-mode-label" data-chip-group="mode"></div>
            </div>`
                : ''
            }
            ${
              availableFanModes.length
                ? `
              <div class="climate-modes">
                <div class="climate-modes-label" id="climate-fan-label">${utils.escapeHtml(t('Fan'))}</div>
                <div class="climate-option-buttons" id="climate-fan-buttons" role="group" aria-labelledby="climate-fan-label" data-chip-group="fan"></div>
              </div>
            `
                : ''
            }
            ${
              availablePresetModes.length
                ? `
              <div class="climate-modes">
                <div class="climate-modes-label" id="climate-preset-label">${utils.escapeHtml(t('Preset'))}</div>
                <div class="climate-option-buttons" id="climate-preset-buttons" role="group" aria-labelledby="climate-preset-label" data-chip-group="preset"></div>
              </div>
            `
                : ''
            }
            ${
              availableSwingModes.length
                ? `
              <div class="climate-modes">
                <div class="climate-modes-label" id="climate-swing-label">${utils.escapeHtml(t('Swing'))}</div>
                <div class="climate-option-buttons" id="climate-swing-buttons" role="group" aria-labelledby="climate-swing-label" data-chip-group="swing"></div>
              </div>
            `
                : ''
            }
            ${
              // An unavailable entity advertises nothing; saying so under "is unavailable" contradicts it.
              hasControls || climateEntity.state === 'unavailable'
                ? ''
                : `<p class="climate-controls-unavailable control-capability-note">${utils.escapeHtml(t('This climate entity does not advertise controls that Home Assistant can safely change.'))}</p>`
            }
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="climate-cancel">${utils.escapeHtml(t('Close'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, climateEntity);
    attachOpenInHomeAssistantHeaderButton(modal, climateEntity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'climate-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: climateEntity.entity_id,
    });

    const slider = modal.querySelector('#climate-slider');
    const targetValue = modal.querySelector('#climate-target-value');
    const humidityValue = modal.querySelector('#climate-humidity-value');
    // The big target is also what a screen reader says for the slider: "22 °C", not "22".
    const setTargetReadout = (value) => {
      const text = formatMeasurement(value, rawTempUnit);
      if (targetValue) targetValue.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const isSliderHeld = trackSliderGrip(slider, () =>
      syncFromEntity(state.STATES?.[climateEntity.entity_id])
    );
    const currentTempValue = modal.querySelector('.climate-current-temp .climate-temp-value');
    const rangeController = bindClimateRangeControls(
      modal,
      climateEntity,
      capabilities,
      (range) => {
        targetValue.textContent = `${formatNumber(range.low)}–${formatMeasurement(range.high, tempUnit)}`;
      },
      tempUnit
    );
    const closeBtn = modal.querySelector('#climate-close');
    const cancelBtn = modal.querySelector('#climate-cancel');
    const modeButtonsContainer = modal.querySelector('#climate-mode-buttons');
    const fanButtonsContainer = modal.querySelector('#climate-fan-buttons');
    const presetButtonsContainer = modal.querySelector('#climate-preset-buttons');
    const swingButtonsContainer = modal.querySelector('#climate-swing-buttons');
    const humiditySlider = modal.querySelector('#climate-humidity-slider');
    const humidityTargetValue = modal.querySelector('#climate-humidity-target-value');
    const setHumidityReadout = (value) => {
      const text = formatPercent(value);
      if (humidityTargetValue) humidityTargetValue.textContent = text;
      humiditySlider?.setAttribute('aria-valuetext', text);
    };
    const isHumiditySliderHeld = trackSliderGrip(humiditySlider, () =>
      syncFromEntity(state.STATES?.[climateEntity.entity_id])
    );

    // Line icon names for the HVAC modes.
    function getModeIcon(mode) {
      const icons = {
        off: 'power',
        heat: 'flame',
        cool: 'snowflake',
        auto: 'refresh-cw',
        heat_cool: 'thermometer-sun',
        fan_only: 'fan',
        dry: 'droplet',
      };
      return icons[mode] || 'settings';
    }

    function formatModeLabel(mode) {
      const normalizedMode = String(mode ?? '').trim();
      if (!normalizedMode) return t('Mode');
      const knownLabel = CLIMATE_OPTION_LABELS[normalizedMode.toLowerCase()];
      if (knownLabel) return t(knownLabel);
      return titleCase(normalizedMode.replace(/[_-]+/g, ' '));
    }

    // A combined mode ("Heizen/Kühlen", "Chaud/Froid") is one word to the line breaker, and in a
    // narrow window it ran past both edges of its chip. A break after each slash lets it wrap the
    // way "Nur Ventilator" does; <wbr> leaves the text and the accessible name as they were.
    function setChipLabel(element, label) {
      label.split('/').forEach((part, index, parts) => {
        if (index > 0) element.append(document.createElement('wbr'));
        element.append(index < parts.length - 1 ? `${part}/` : part);
      });
    }

    if (modeButtonsContainer) {
      availableModes.forEach((mode) => {
        const modeValue = String(mode ?? '');
        const modeLabel = formatModeLabel(modeValue);
        const button = document.createElement('button');
        button.className = `climate-mode-btn ${modeValue === currentMode ? 'active' : ''}`.trim();
        button.dataset.mode = modeValue;
        button.title = modeLabel;
        button.setAttribute('aria-pressed', String(modeValue === currentMode));

        const icon = document.createElement('span');
        icon.className = 'climate-mode-icon';
        icon.appendChild(createLineIcon(getModeIcon(modeValue)));
        button.appendChild(icon);

        const label = document.createElement('span');
        label.className = 'climate-mode-label';
        setChipLabel(label, modeLabel);
        button.appendChild(label);

        modeButtonsContainer.appendChild(button);
      });
    }
    const modeButtons = modal.querySelectorAll('.climate-mode-btn');

    function createClimateOptionButtons(container, modes, currentValue, className) {
      if (!container) return;
      modes.forEach((mode) => {
        const modeValue = String(mode ?? '');
        const modeLabel = formatModeLabel(modeValue);
        const button = document.createElement('button');
        button.className = `${className} ${modeValue === currentValue ? 'active' : ''}`.trim();
        button.dataset.mode = modeValue;
        button.title = modeLabel;
        button.setAttribute('aria-pressed', String(modeValue === currentValue));
        setChipLabel(button, modeLabel);
        container.appendChild(button);
      });
    }

    createClimateOptionButtons(
      fanButtonsContainer,
      availableFanModes,
      currentFanMode,
      'climate-fan-mode-btn'
    );
    createClimateOptionButtons(
      presetButtonsContainer,
      availablePresetModes,
      currentPresetMode,
      'climate-preset-mode-btn'
    );
    createClimateOptionButtons(
      swingButtonsContainer,
      availableSwingModes,
      currentSwingMode,
      'climate-swing-mode-btn'
    );
    const swingModeButtons = modal.querySelectorAll('.climate-swing-mode-btn');
    const fanModeButtons = modal.querySelectorAll('.climate-fan-mode-btn');
    const presetModeButtons = modal.querySelectorAll('.climate-preset-mode-btn');
    // After the mode, fan-mode and preset buttons exist, so they are disabled too.
    showUnavailableDialogState(modal, climateEntity);
    // The readings and the mode that is on are what the dialog is opened for. Five modes take two
    // rows, and in the default window the second row (a heat pump's Heat/Cool and Fan only) began
    // under the fold, so the body scrolls just far enough to show it. Where that would scroll the
    // readings out of view too (a narrow window, larger text), the dialog opens at its top as
    // before. A dialog rebuilt in place keeps the scroll of the one it replaces.
    const activeMode = replaces ? null : modeButtonsContainer?.querySelector('.active');
    if (activeMode?.scrollIntoView) {
      const body = modal.querySelector('.modal-body');
      activeMode.scrollIntoView({ block: 'nearest' });
      const readings = modal.querySelector('.climate-temp-display')?.getBoundingClientRect();
      if (body && readings && readings.top < body.getBoundingClientRect().top) body.scrollTop = 0;
    }
    let confirmedTargetTemp = targetTemp;
    let confirmedMode = currentMode;
    let confirmedFanMode = currentFanMode;
    let confirmedPresetMode = currentPresetMode;
    let confirmedSwingMode = currentSwingMode;
    let confirmedHumidity = targetHumidity;
    let humidityDebounceTimer = null;
    let temperatureDebounceTimer = null;
    const temperatureCommands = trackDeviceCommands();
    const optionCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const setActiveClimateOption = (buttons, value) => {
      buttons.forEach((button) => {
        const isActive = button.getAttribute('data-mode') === value;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
      });
    };

    // Close handlers
    let isClosing = false;
    let unsubscribe = () => {};
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      unsubscribe();
      temperatureDebounceTimer?.cancel();
      humidityDebounceTimer?.cancel();
      rangeController?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    const controlSignature = (value, humidity) =>
      JSON.stringify([
        value.hvacModes,
        value.fanModes,
        value.presetModes,
        value.canSetHumidity,
        value.minHumidity,
        value.maxHumidity,
        value.canSetSwingMode ? value.swingModes : [],
        value.canSetTemperature,
        value.canSetRange,
        value.minTemp,
        value.maxTemp,
        value.temperatureStep,
        humidity != null,
      ]);
    // Follows Home Assistant through the entity's subscription, which also hears that it was
    // deleted and what a reconnect found, not only the changes a state event brings.
    const syncFromEntity = (latest, { connectionChanged = false } = {}) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, climateEntity);
      const next = getClimateControlCapabilities(nextEntity);
      const nextHumidity = nextEntity.attributes?.current_humidity;
      if (
        nextEntity.state !== 'unavailable' &&
        controlSignature(next, nextHumidity) !==
          controlSignature(capabilities, attributes.current_humidity)
      ) {
        const focused = modal.contains(document.activeElement) ? document.activeElement : null;
        // Mode, fan and preset chips share `data-mode`, so the group says which chip it was.
        const group = focused?.closest?.('[data-chip-group]')?.dataset.chipGroup;
        const nextFocusSelector = focused?.id
          ? `#${focused.id}`
          : focused?.dataset?.mode !== undefined && group
            ? `[data-chip-group="${group}"] [data-mode="${focused.dataset.mode}"]`
            : null;
        isClosing = true;
        temperatureDebounceTimer?.cancel();
        humidityDebounceTimer?.cancel();
        rangeController?.cancel();
        unsubscribe();
        entityDetailClosers.delete(closeModal);
        showClimateControls(nextEntity, { replaces: modal, focusSelector: nextFocusSelector });
        modal.remove();
      } else {
        if (connectionChanged) {
          confirmedMode = nextEntity.state;
          confirmedFanMode = String(nextEntity.attributes?.fan_mode || '');
          confirmedPresetMode = String(nextEntity.attributes?.preset_mode || '');
          confirmedSwingMode = String(nextEntity.attributes?.swing_mode || '');
        }
        rangeController?.sync({ low: next.targetLow, high: next.targetHigh });
        setActiveClimateOption(modeButtons, nextEntity.state);
        if (!optionCommands.pending) {
          setActiveClimateOption(fanModeButtons, String(nextEntity.attributes?.fan_mode || ''));
          setActiveClimateOption(swingModeButtons, String(nextEntity.attributes?.swing_mode || ''));
          if (humiditySlider && next.targetHumidity !== null && !humidityDebounceTimer) {
            confirmedHumidity = next.targetHumidity;
            if (!isHumiditySliderHeld()) {
              humiditySlider.value = String(next.targetHumidity);
              setHumidityReadout(next.targetHumidity);
            }
          }
          setActiveClimateOption(
            presetModeButtons,
            String(nextEntity.attributes?.preset_mode || '')
          );
        }
        if (currentTempValue) {
          currentTempValue.textContent =
            next.currentTemp === null ? '—' : formatMeasurement(next.currentTemp, tempUnit);
        }
        if (humidityValue && nextHumidity != null) {
          humidityValue.textContent = formatPercent(nextHumidity);
        }
        missedLiveUpdate = temperatureCommands.pending;
        if (slider && next.targetTemp !== null && !missedLiveUpdate && !temperatureDebounceTimer) {
          confirmedTargetTemp = next.targetTemp;
          if (!isSliderHeld()) {
            slider.value = String(next.targetTemp);
            setTargetReadout(next.targetTemp);
          }
        }
        showUnavailableDialogState(modal, nextEntity);
      }
    };
    unsubscribe = followDeviceDialog(modal, climateEntity, syncFromEntity, {
      cancelPending: () => {
        temperatureDebounceTimer?.cancel();
        humidityDebounceTimer?.cancel();
        temperatureDebounceTimer = humidityDebounceTimer = null;
        rangeController?.cancel();
      },
    });
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Temperature slider behavior with debounce
    if (slider) {
      slider.addEventListener('input', (e) => {
        const value = parseFloat(e.target.value);
        setTargetReadout(value);

        temperatureDebounceTimer?.cancel();
        temperatureDebounceTimer = queueControlChange(slider, 300, () => {
          temperatureDebounceTimer = null;
          const finish = temperatureCommands.begin();
          callServiceWithUiRollback(
            climateEntity,
            'climate',
            'set_temperature',
            {
              entity_id: climateEntity.entity_id,
              temperature: value,
            },
            () => {
              slider.value = String(confirmedTargetTemp);
              setTargetReadout(confirmedTargetTemp);
            }
          ).then(({ ok }) => {
            if (!finish()) return;
            if (ok) confirmedTargetTemp = value;
            // Apply a state Home Assistant pushed while this change was pending.
            if (missedLiveUpdate) syncFromEntity(state.STATES?.[climateEntity.entity_id]);
          });
        });
      });
    }

    if (humiditySlider) {
      humiditySlider.addEventListener('input', (e) => {
        const value = parseInt(e.target.value, 10);
        setHumidityReadout(value);
        humidityDebounceTimer?.cancel();
        humidityDebounceTimer = queueControlChange(humiditySlider, 300, () => {
          humidityDebounceTimer = null;
          const finish = optionCommands.begin();
          callServiceWithUiRollback(
            climateEntity,
            'climate',
            'set_humidity',
            { entity_id: climateEntity.entity_id, humidity: value },
            () => {
              humiditySlider.value = String(confirmedHumidity);
              setHumidityReadout(confirmedHumidity);
            }
          ).then(({ ok }) => {
            if (!finish()) return;
            if (ok) confirmedHumidity = value;
          });
        });
      });
    }

    swingModeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        setActiveClimateOption(swingModeButtons, mode);
        const finish = optionCommands.begin();
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_swing_mode',
          { entity_id: climateEntity.entity_id, swing_mode: mode },
          () => setActiveClimateOption(swingModeButtons, confirmedSwingMode)
        ).then(({ ok }) => {
          if (!finish()) return;
          if (ok) confirmedSwingMode = mode;
        });
      });
    });

    // Mode button handlers
    modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        temperatureDebounceTimer?.cancel();
        temperatureDebounceTimer = null;
        rangeController?.cancel();

        // Update UI immediately
        setActiveClimateOption(modeButtons, mode);

        // Call service
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_hvac_mode',
          {
            entity_id: climateEntity.entity_id,
            hvac_mode: mode,
          },
          () => setActiveClimateOption(modeButtons, confirmedMode)
        ).then(({ ok }) => {
          if (ok) confirmedMode = mode;
        });
      });
    });

    fanModeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        setActiveClimateOption(fanModeButtons, mode);
        const finish = optionCommands.begin();
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_fan_mode',
          {
            entity_id: climateEntity.entity_id,
            fan_mode: mode,
          },
          () => setActiveClimateOption(fanModeButtons, confirmedFanMode)
        ).then(({ ok }) => {
          if (!finish()) return;
          if (ok) confirmedFanMode = mode;
        });
      });
    });

    presetModeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        setActiveClimateOption(presetModeButtons, mode);
        const finish = optionCommands.begin();
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_preset_mode',
          {
            entity_id: climateEntity.entity_id,
            preset_mode: mode,
          },
          () => setActiveClimateOption(presetModeButtons, confirmedPresetMode)
        ).then(({ ok }) => {
          if (!finish()) return;
          if (ok) confirmedPresetMode = mode;
        });
      });
    });

    // Close on backdrop click
  } catch (error) {
    console.error('Error showing climate controls:', error);
  }
}

// The speeds a fan really has. Home Assistant reports a fan's percentage_step (33.3 for three
// speeds), and a slider that moves in whole percents offers values between them that the fan rounds
// to something else, so the slider counts the fan's own speeds when it has few. Percent for a fan
// whose step is a percent or less.
function getFanSpeedSteps(attributes = {}) {
  const step = Number(attributes.percentage_step);
  if (!Number.isFinite(step) || step <= 1 || step > 100) return null;
  return { step, count: Math.round(100 / step) };
}

function showFanControls(fanEntity, { replaces = null, focusSelector = null } = {}) {
  try {
    const capabilities = getEntityCapabilities(fanEntity);
    const name = utils.escapeHtml(utils.getEntityDisplayName(fanEntity));
    const speedSteps = getFanSpeedSteps(fanEntity.attributes);
    // The slider's own unit: the fan's speeds, or percent. Everything else speaks percent.
    const speedToPercent = (position) =>
      speedSteps ? Math.min(100, Math.round(position * speedSteps.step)) : position;
    const percentToSpeed = (percent) =>
      speedSteps ? Math.min(speedSteps.count, Math.round(percent / speedSteps.step)) : percent;
    const sliderMax = speedSteps ? speedSteps.count : 100;
    const currentSpeedValue = Number(fanEntity.attributes.percentage);
    const currentSpeed = Number.isFinite(currentSpeedValue)
      ? Math.max(0, Math.min(100, Math.round(currentSpeedValue)))
      : 0;
    const isOn = fanEntity.state === 'on';
    // Presets on the fan's own speeds: a third, two thirds and all of them.
    const presetPercents = speedSteps
      ? [
          ...new Set(
            [
              Math.ceil(speedSteps.count / 3),
              Math.ceil((speedSteps.count * 2) / 3),
              speedSteps.count,
            ].map(speedToPercent)
          ),
        ]
      : [33, 66, 100];
    const presetLabels =
      presetPercents.length === 3
        ? [t('Low'), t('Medium'), t('High')]
        : presetPercents.length === 2
          ? [t('Low'), t('High')]
          : [t('High')];
    // What the controls were built from; a different set (the fan came back from unavailable, an
    // integration reported its speeds late) rebuilds the dialog.
    const getFanSignature = (entity) =>
      JSON.stringify([
        getEntityCapabilities(entity).canSetPercentage,
        getFanSpeedSteps(entity.attributes)?.count ?? null,
      ]);
    const openedSignature = getFanSignature(fanEntity);

    const modal = document.createElement('div');
    modal.className = 'modal fan-modal';
    modal.innerHTML = `
      <div class="modal-content fan-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="fan-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="fan-content">
            <div class="fan-icon-wrapper">
              <div class="fan-icon ${isOn ? 'spinning' : ''}" id="fan-icon">${lineIconMarkup('fan')}</div>
            </div>
            <div class="fan-speed-value" id="fan-speed-value">${capabilities.canSetPercentage ? formatPercent(currentSpeed) : utils.escapeHtml(getLocalizedEntityStateLabel(fanEntity.state))}</div>
            <div class="fan-speed-label">${utils.escapeHtml(capabilities.canSetPercentage ? t('Fan speed') : t('State'))}</div>

            ${
              capabilities.canSetPercentage
                ? `<div class="fan-slider-wrapper">
              <input
                type="range"
                min="0"
                max="${sliderMax}"
                step="1"
                value="${percentToSpeed(currentSpeed)}"
                id="fan-slider"
                class="fan-slider"
                aria-label="${escapeHtmlAttribute(t('Fan speed'))}"
                aria-valuetext="${escapeHtmlAttribute(formatPercent(currentSpeed))}"
              />
            </div>

            <div class="fan-presets">
              <button class="fan-preset-btn" data-speed="0">${utils.escapeHtml(t('Off'))}</button>
              ${presetPercents
                .map(
                  (percent, index) =>
                    `<button class="fan-preset-btn" data-speed="${percent}">${utils.escapeHtml(presetLabels[index])}</button>`
                )
                .join('')}
            </div>`
                : `<p class="control-capability-note">${utils.escapeHtml(t('This fan only turns on and off.'))}</p>`
            }
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="fan-cancel">${utils.escapeHtml(t('Close'))}</button>
          ${
            capabilities.canSetPercentage
              ? ''
              : `<button class="btn btn-primary" id="fan-power">${utils.escapeHtml(isOn ? t('Turn off') : t('Turn on'))}</button>`
          }
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, fanEntity);
    attachOpenInHomeAssistantHeaderButton(modal, fanEntity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'fan-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: fanEntity.entity_id,
    });
    showUnavailableDialogState(modal, fanEntity);

    const slider = modal.querySelector('#fan-slider');
    const speedValue = modal.querySelector('#fan-speed-value');
    const fanIcon = modal.querySelector('#fan-icon');
    const closeBtn = modal.querySelector('#fan-close');
    const cancelBtn = modal.querySelector('#fan-cancel');
    const presetButtons = modal.querySelectorAll('.fan-preset-btn');
    // The number beside the slider is also what a screen reader says for it: "67%", not "2".
    const setSpeedReadout = (percent) => {
      const text = formatPercent(percent);
      if (speedValue) speedValue.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const isSliderHeld = trackSliderGrip(slider, () =>
      syncFromEntity(state.STATES?.[fanEntity.entity_id])
    );
    let confirmedSpeed = currentSpeed;
    let speedDebounceTimer = null;
    let fanCommandRevision = 0;
    const fanCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const callFanService = (service, data, rollback) => {
      const revision = ++fanCommandRevision;
      const finish = fanCommands.begin();
      return callServiceWithUiRollback(fanEntity, 'fan', service, data, () => {
        if (revision === fanCommandRevision) rollback?.();
      }).then((result) => {
        if (!finish()) return result;
        // Apply a state Home Assistant pushed while this command was pending, after its handler.
        if (missedLiveUpdate) setTimeout(() => syncFromEntity(state.STATES?.[fanEntity.entity_id]));
        return { ...result, ok: result.ok && revision === fanCommandRevision };
      });
    };

    // Close handlers
    let isClosing = false;
    let unsubscribe = () => {};
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      unsubscribe();
      speedDebounceTimer?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;
    const powerBtn = modal.querySelector('#fan-power');
    if (powerBtn) {
      powerBtn.onclick = () => {
        toggleEntity(state.STATES?.[fanEntity.entity_id] || fanEntity);
        closeModal();
      };
    }

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Update icon based on speed
    const updateIcon = (speed) => {
      if (slider) markPresetButtons(presetButtons, speed, 'speed');
      if (!fanIcon) return;
      if (speed > 0) {
        fanIcon.classList.add('spinning');
      } else {
        fanIcon.classList.remove('spinning');
      }
    };

    if (slider) markPresetButtons(presetButtons, currentSpeed, 'speed');

    // Slider behavior with debounce
    if (slider) {
      slider.addEventListener('input', (e) => {
        const speed = speedToPercent(parseInt(e.target.value, 10));
        setSpeedReadout(speed);
        updateIcon(speed);

        speedDebounceTimer?.cancel();
        speedDebounceTimer = queueControlChange(slider, 200, () => {
          speedDebounceTimer = null;
          const service = speed > 0 ? 'set_percentage' : 'turn_off';
          const serviceData =
            speed > 0
              ? { entity_id: fanEntity.entity_id, percentage: speed }
              : { entity_id: fanEntity.entity_id };
          callFanService(service, serviceData, () => {
            slider.value = String(percentToSpeed(confirmedSpeed));
            setSpeedReadout(confirmedSpeed);
            updateIcon(confirmedSpeed);
          }).then(({ ok }) => {
            if (ok) confirmedSpeed = speed;
          });
        });
      });
    }

    // Follow Home Assistant while open, but never under a pending command or a held slider.
    const syncFromEntity = (latest) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, fanEntity);
      if (nextEntity.state !== 'unavailable' && getFanSignature(nextEntity) !== openedSignature) {
        // The controls were decided when the dialog opened, so rebuild it in place, keeping focus.
        isClosing = true;
        speedDebounceTimer?.cancel();
        entityDetailClosers.delete(closeModal);
        unsubscribe();
        showFanControls(nextEntity, {
          replaces: modal,
          focusSelector: getDialogFocusSelector(modal),
        });
        modal.remove();
        return;
      }
      syncFanControls(nextEntity);
      // After the values, which would otherwise write over "Unavailable".
      showUnavailableDialogState(modal, nextEntity);
    };
    const syncFanControls = (nextEntity) => {
      if (powerBtn) {
        powerBtn.textContent = nextEntity.state === 'on' ? t('Turn off') : t('Turn on');
      }
      missedLiveUpdate = fanCommands.pending;
      if (missedLiveUpdate || speedDebounceTimer) return;
      const percentage = Number(nextEntity.attributes?.percentage);
      const speed =
        nextEntity.state === 'on' && Number.isFinite(percentage)
          ? Math.max(0, Math.min(100, Math.round(percentage)))
          : 0;
      if (!slider) {
        if (speedValue) speedValue.textContent = getLocalizedEntityStateLabel(nextEntity.state);
        updateIcon(nextEntity.state === 'on' ? 1 : 0);
        return;
      }
      confirmedSpeed = speed;
      if (isSliderHeld()) return;
      slider.value = String(percentToSpeed(speed));
      setSpeedReadout(speed);
      updateIcon(speed);
    };
    unsubscribe = followDeviceDialog(modal, fanEntity, syncFromEntity, {
      cancelPending: () => {
        speedDebounceTimer?.cancel();
        speedDebounceTimer = null;
        fanCommandRevision += 1;
      },
    });
    // Preset buttons
    presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const speed = parseInt(btn.getAttribute('data-speed'), 10);
        if (slider) {
          slider.value = String(percentToSpeed(speed));
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    });

    // Close on backdrop click
  } catch (error) {
    console.error('Error showing fan controls:', error);
  }
}

// How open a cover looks in its picture, 0 (shut) to 100 (open). A cover with no position (a garage
// door, a simple shutter) is drawn from its state, so it does not sit shut while the label says Open.
function coverVisualPercent(entity) {
  const raw = entity?.attributes?.current_position;
  const position = Number(raw);
  if (raw != null && Number.isFinite(position))
    return Math.max(0, Math.min(100, Math.round(position)));
  switch (entity?.state) {
    case 'open':
      return 100;
    case 'opening':
    case 'closing':
      return 50;
    default:
      return 0;
  }
}

function showCoverControls(coverEntity, { replaces = null, focusSelector = null } = {}) {
  try {
    const capabilities = getEntityCapabilities(coverEntity);
    // Close here moves the cover, so the footer's way out of the dialog says Done: a second Close
    // under it could not be told from the one that lowers the garage door.
    const availableActions = [
      capabilities.canClose
        ? { action: 'close_cover', icon: lineIconMarkup('chevron-down'), label: t('Close') }
        : null,
      capabilities.canStop
        ? { action: 'stop_cover', icon: lineIconMarkup('square'), label: t('Stop') }
        : null,
      capabilities.canOpen
        ? {
            action: 'open_cover',
            icon: lineIconMarkup('chevron-up'),
            label: translateInContext('Action: Open', 'Open'),
          }
        : null,
    ].filter(Boolean);
    const name = utils.escapeHtml(utils.getEntityDisplayName(coverEntity));
    const currentPositionValue = Number(coverEntity.attributes.current_position);
    const currentPosition = Number.isFinite(currentPositionValue)
      ? Math.max(0, Math.min(100, Math.round(currentPositionValue)))
      : 0;
    const visualPercent = coverVisualPercent(coverEntity);
    // What the controls were built from; a different set (the cover came back from unavailable, an
    // integration gained a position) rebuilds the dialog.
    const getCoverSignature = (entity) => {
      const next = getEntityCapabilities(entity);
      return JSON.stringify([
        next.canSetPosition,
        next.canOpen,
        next.canClose,
        next.canStop,
        next.canSetTiltPosition,
        next.canOpenTilt,
        next.canCloseTilt,
        next.canStopTilt,
      ]);
    };
    const openedSignature = getCoverSignature(coverEntity);
    const tiltActions = [
      capabilities.canCloseTilt
        ? {
            action: 'close_cover_tilt',
            icon: lineIconMarkup('chevron-down'),
            label: t('Close tilt'),
          }
        : null,
      capabilities.canStopTilt
        ? { action: 'stop_cover_tilt', icon: lineIconMarkup('square'), label: t('Stop tilt') }
        : null,
      capabilities.canOpenTilt
        ? { action: 'open_cover_tilt', icon: lineIconMarkup('chevron-up'), label: t('Open tilt') }
        : null,
    ].filter(Boolean);
    const hasTilt = capabilities.canSetTiltPosition || tiltActions.length > 0;
    const currentTiltValue = Number(coverEntity.attributes.current_tilt_position);
    const currentTilt = Number.isFinite(currentTiltValue)
      ? Math.max(0, Math.min(100, Math.round(currentTiltValue)))
      : 0;

    const modal = document.createElement('div');
    modal.className = 'modal cover-modal';
    modal.innerHTML = `
      <div class="modal-content cover-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="cover-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="cover-content">
            <div class="cover-visual">
              <div class="cover-icon-container">
                <div class="cover-icon" id="cover-icon">${entityIconMarkup(coverEntity)}</div>
                <div class="cover-overlay" id="cover-overlay" style="height: ${100 - visualPercent}%"></div>
              </div>
            </div>
            <div class="cover-position-value" id="cover-position-value">${capabilities.canSetPosition ? formatPercent(currentPosition) : utils.escapeHtml(getLocalizedEntityStateLabel(coverEntity.state))}</div>
            <div class="cover-position-label">${utils.escapeHtml(capabilities.canSetPosition ? t('Position') : t('State'))}</div>

            ${
              capabilities.canSetPosition
                ? `<div class="cover-slider-wrapper">
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value="${currentPosition}"
                id="cover-slider"
                class="cover-slider"
                aria-label="${escapeHtmlAttribute(t('Cover position'))}"
                aria-valuetext="${escapeHtmlAttribute(formatPercent(currentPosition))}"
              />
              <div class="cover-slider-labels">
                <span>${utils.escapeHtml(t('Closed'))}</span>
                <span>${utils.escapeHtml(t('Open'))}</span>
              </div>
            </div>`
                : ''
            }

            ${
              availableActions.length
                ? `<div class="cover-actions">
              ${availableActions
                .map(
                  ({ action, icon, label }) => `
                <button class="cover-action-btn" type="button" data-action="${action}" aria-label="${escapeHtmlAttribute(t('{{label}} {{name}}', { label, name: utils.getEntityDisplayName(coverEntity) }))}">
                  <span class="cover-action-icon">${icon}</span>
                  <span class="cover-action-label">${utils.escapeHtml(label)}</span>
                </button>`
                )
                .join('')}
            </div>`
                : hasTilt
                  ? ''
                  : `<p class="control-capability-note">${utils.escapeHtml(t("This cover can't be moved from here."))}</p>`
            }
            ${
              hasTilt
                ? `<div class="cover-tilt">
              <div class="cover-position-label" id="cover-tilt-label">${utils.escapeHtml(t('Tilt'))}${capabilities.canSetTiltPosition ? ` <span id="cover-tilt-value">${formatPercent(currentTilt)}</span>` : ''}</div>
              ${
                capabilities.canSetTiltPosition
                  ? `<div class="cover-slider-wrapper">
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value="${currentTilt}"
                  id="cover-tilt-slider"
                  class="cover-slider"
                  aria-label="${escapeHtmlAttribute(t('Cover tilt'))}"
                  aria-valuetext="${escapeHtmlAttribute(formatPercent(currentTilt))}"
                />
              </div>`
                  : ''
              }
              ${
                tiltActions.length
                  ? `<div class="cover-actions cover-tilt-actions">
                ${tiltActions
                  .map(
                    ({ action, icon, label }) => `
                  <button class="cover-action-btn" type="button" data-action="${action}" aria-label="${escapeHtmlAttribute(t('{{label}} {{name}}', { label, name: utils.getEntityDisplayName(coverEntity) }))}">
                    <span class="cover-action-icon">${icon}</span>
                    <span class="cover-action-label">${utils.escapeHtml(label)}</span>
                  </button>`
                  )
                  .join('')}
              </div>`
                  : ''
              }
            </div>`
                : ''
            }
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="cover-cancel">${utils.escapeHtml(t('Done'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, coverEntity);
    attachOpenInHomeAssistantHeaderButton(modal, coverEntity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'cover-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: coverEntity.entity_id,
    });
    showUnavailableDialogState(modal, coverEntity);

    const slider = modal.querySelector('#cover-slider');
    const positionValue = modal.querySelector('#cover-position-value');
    // The number is also what a screen reader says for the slider: "67%", not "67".
    const setPositionReadout = (percent) => {
      const text = formatPercent(percent);
      if (positionValue) positionValue.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const coverOverlay = modal.querySelector('#cover-overlay');
    const closeBtn = modal.querySelector('#cover-close');
    const cancelBtn = modal.querySelector('#cover-cancel');
    const actionButtons = modal.querySelectorAll(
      '.cover-actions:not(.cover-tilt-actions) .cover-action-btn'
    );
    const tiltButtons = modal.querySelectorAll('.cover-tilt-actions .cover-action-btn');
    const tiltSlider = modal.querySelector('#cover-tilt-slider');
    const tiltValue = modal.querySelector('#cover-tilt-value');
    const setTiltReadout = (percent) => {
      const text = formatPercent(percent);
      if (tiltValue) tiltValue.textContent = text;
      tiltSlider?.setAttribute('aria-valuetext', text);
    };
    let confirmedTilt = currentTilt;
    let tiltDebounceTimer = null;
    const isTiltSliderHeld = trackSliderGrip(tiltSlider, () =>
      syncFromEntity(state.STATES?.[coverEntity.entity_id])
    );
    let confirmedPosition = currentPosition;
    let positionDebounceTimer = null;
    let coverCommandRevision = 0;
    const coverCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const isSliderHeld = trackSliderGrip(slider, () =>
      syncFromEntity(state.STATES?.[coverEntity.entity_id])
    );
    const callCoverService = (service, data, rollback) => {
      const revision = ++coverCommandRevision;
      const finish = coverCommands.begin();
      return callServiceWithUiRollback(coverEntity, 'cover', service, data, () => {
        if (revision === coverCommandRevision) rollback?.();
      }).then((result) => {
        if (!finish()) return result;
        // Apply a state Home Assistant pushed while this command was pending, after its handler.
        if (missedLiveUpdate) {
          setTimeout(() => syncFromEntity(state.STATES?.[coverEntity.entity_id]));
        }
        return { ...result, ok: result.ok && revision === coverCommandRevision };
      });
    };

    // Close handlers
    let isClosing = false;
    let unsubscribe = () => {};
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      unsubscribe();
      positionDebounceTimer?.cancel();
      tiltDebounceTimer?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Update visual overlay based on position
    const updateVisual = (position) => {
      if (coverOverlay) {
        coverOverlay.style.height = `${100 - position}%`;
      }
    };

    // Slider behavior with debounce
    if (slider) {
      slider.addEventListener('input', (e) => {
        const position = parseInt(e.target.value, 10);
        setPositionReadout(position);
        updateVisual(position);

        positionDebounceTimer?.cancel();
        positionDebounceTimer = queueControlChange(slider, 300, () => {
          positionDebounceTimer = null;
          callCoverService(
            'set_cover_position',
            {
              entity_id: coverEntity.entity_id,
              position: position,
            },
            () => {
              slider.value = String(confirmedPosition);
              setPositionReadout(confirmedPosition);
              updateVisual(confirmedPosition);
            }
          ).then(({ ok }) => {
            if (ok) confirmedPosition = position;
          });
        });
      });
    }

    if (tiltSlider) {
      tiltSlider.addEventListener('input', (e) => {
        const tilt = parseInt(e.target.value, 10);
        setTiltReadout(tilt);
        tiltDebounceTimer?.cancel();
        tiltDebounceTimer = queueControlChange(tiltSlider, 300, () => {
          tiltDebounceTimer = null;
          callCoverService(
            'set_cover_tilt_position',
            { entity_id: coverEntity.entity_id, tilt_position: tilt },
            () => {
              tiltSlider.value = String(confirmedTilt);
              setTiltReadout(confirmedTilt);
            }
          ).then(({ ok }) => {
            if (ok) confirmedTilt = tilt;
          });
        });
      });
    }

    tiltButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        tiltDebounceTimer?.cancel();
        tiltDebounceTimer = null;
        const action = btn.getAttribute('data-action');
        const previousTilt = confirmedTilt;
        // Open and close tilt run to the ends, so the slider goes there at once.
        const target =
          action === 'open_cover_tilt' ? 100 : action === 'close_cover_tilt' ? 0 : null;
        if (target !== null && tiltSlider) {
          tiltSlider.value = String(target);
          setTiltReadout(target);
        }
        callCoverService(action, { entity_id: coverEntity.entity_id }, () => {
          if (tiltSlider) {
            tiltSlider.value = String(previousTilt);
            setTiltReadout(previousTilt);
          }
        }).then(({ ok }) => {
          if (ok && target !== null) confirmedTilt = target;
        });
      });
    });

    // Action buttons
    actionButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        positionDebounceTimer?.cancel();
        positionDebounceTimer = null;
        const action = btn.getAttribute('data-action');
        const previousPosition = confirmedPosition;

        // Visual feedback
        const previousVisual = coverOverlay
          ? 100 - (parseFloat(coverOverlay.style.height) || 0)
          : previousPosition;
        if (action === 'open_cover' || action === 'close_cover') {
          const target = action === 'open_cover' ? 100 : 0;
          if (slider) {
            slider.value = String(target);
            setPositionReadout(target);
          }
          updateVisual(target);
        }
        callCoverService(action, { entity_id: coverEntity.entity_id }, () => {
          if (slider) {
            slider.value = String(previousPosition);
            setPositionReadout(previousPosition);
          }
          updateVisual(slider ? previousPosition : previousVisual);
        }).then(({ ok }) => {
          if (!ok) return;
          if (action === 'open_cover') confirmedPosition = 100;
          if (action === 'close_cover') confirmedPosition = 0;
        });
      });
    });

    // Follow Home Assistant while open (e.g. where Stop left the cover), but never under a
    // pending command or a focused slider.
    const syncFromEntity = (latest) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, coverEntity);
      if (nextEntity.state !== 'unavailable' && getCoverSignature(nextEntity) !== openedSignature) {
        // The controls were decided when the dialog opened, so rebuild it in place, keeping focus.
        isClosing = true;
        positionDebounceTimer?.cancel();
        tiltDebounceTimer?.cancel();
        entityDetailClosers.delete(closeModal);
        unsubscribe();
        showCoverControls(nextEntity, {
          replaces: modal,
          focusSelector: getDialogFocusSelector(modal),
        });
        modal.remove();
        return;
      }
      syncCoverControls(nextEntity);
      // After the values, which would otherwise write over "Unavailable".
      showUnavailableDialogState(modal, nextEntity);
    };
    const syncTiltControls = (nextEntity) => {
      const tilt = Number(nextEntity.attributes?.current_tilt_position);
      if (!tiltSlider || nextEntity.attributes?.current_tilt_position == null) return;
      if (!Number.isFinite(tilt) || tiltDebounceTimer) return;
      confirmedTilt = Math.max(0, Math.min(100, Math.round(tilt)));
      if (isTiltSliderHeld()) return;
      tiltSlider.value = String(confirmedTilt);
      setTiltReadout(confirmedTilt);
    };
    const syncCoverControls = (nextEntity) => {
      missedLiveUpdate = coverCommands.pending;
      if (missedLiveUpdate || positionDebounceTimer) return;
      syncTiltControls(nextEntity);
      if (!slider) {
        if (positionValue)
          positionValue.textContent = getLocalizedEntityStateLabel(nextEntity.state);
        // The picture follows the state too: an open garage door is not drawn shut.
        updateVisual(coverVisualPercent(nextEntity));
        return;
      }
      const position = Number(nextEntity.attributes?.current_position);
      if (nextEntity.attributes?.current_position == null || !Number.isFinite(position)) return;
      confirmedPosition = Math.max(0, Math.min(100, Math.round(position)));
      if (isSliderHeld()) return;
      slider.value = String(confirmedPosition);
      setPositionReadout(confirmedPosition);
      updateVisual(confirmedPosition);
    };
    unsubscribe = followDeviceDialog(modal, coverEntity, syncFromEntity, {
      cancelPending: () => {
        positionDebounceTimer?.cancel();
        tiltDebounceTimer?.cancel();
        positionDebounceTimer = tiltDebounceTimer = null;
        coverCommandRevision += 1;
      },
    });
    // Close on backdrop click
  } catch (error) {
    console.error('Error showing cover controls:', error);
  }
}

// Opening the dialog starts a fresh search; a rebuild after Add or Remove keeps the search, and
// focus on the same row's button.
function populateQuickControlsList({ resetSearch = true } = {}) {
  try {
    const list = document.getElementById('quick-controls-list');
    const searchInput = document.getElementById('quick-controls-search');
    const targetHint = document.getElementById('quick-controls-target-hint');
    if (!list) return;
    const pageSize = 50;
    if (resetSearch) list.dataset.page = '0';
    let page = Number(list.dataset.page) || 0;
    let searchTimer = null;
    let pager = document.getElementById('quick-controls-pagination');
    if (!pager) {
      pager = document.createElement('div');
      pager.id = 'quick-controls-pagination';
      pager.className = 'entity-selector-pagination';
      list.after(pager);
    }
    const previous = document.createElement('button');
    previous.type = 'button';
    previous.className = 'btn btn-secondary btn-sm';
    previous.textContent = t('Previous');
    const count = document.createElement('span');
    count.className = 'entity-selector-pagination-status';
    count.setAttribute('role', 'status');
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'btn btn-secondary btn-sm';
    next.textContent = t('Next');
    pager.replaceChildren(previous, count, next);

    const renderList = () => {
      const filter = searchInput ? searchInput.value.toLowerCase() : '';
      const config = ensureQuickAccessConfig();
      const activeTab = getActiveQuickAccessTab(config);

      if (targetHint) {
        targetHint.textContent = t('Adding to: {{name}}', { name: activeTab?.name || '' });
      }

      // Score and filter entities
      const scored = Object.values(state.STATES)
        .filter((e) => !e.entity_id.startsWith('sun.') && !e.entity_id.startsWith('zone.'))
        .map((entity) => {
          if (!filter) {
            return { entity, score: 1 };
          }
          // Search both display name and entity ID
          const nameScore = utils.getSearchScore(utils.getEntityDisplayName(entity), filter);
          const idScore = utils.getSearchScore(entity.entity_id, filter, { fuzzy: false });
          return { entity, score: nameScore + idScore };
        });
      const scoredEntities = utils.filterSearchMatches(scored).sort((a, b) => {
        // Sort by score first, then alphabetically
        if (b.score !== a.score) {
          return b.score - a.score;
        }
        return compareNames(
          utils.getEntityDisplayName(a.entity),
          utils.getEntityDisplayName(b.entity)
        );
      });

      const pages = Math.max(1, Math.ceil(scoredEntities.length / pageSize));
      page = Math.min(page, pages - 1);
      list.dataset.page = String(page);
      const pageNumbers = { page: formatNumber(page + 1), pages: formatNumber(pages) };
      count.textContent =
        scoredEntities.length === 1
          ? t('Page {{page}} of {{pages}} · 1 entity', pageNumbers)
          : t('Page {{page}} of {{pages}} · {{count}} entities', {
              ...pageNumbers,
              count: formatNumber(scoredEntities.length),
            });
      previous.setAttribute('aria-disabled', String(page === 0));
      next.setAttribute('aria-disabled', String(page >= pages - 1));
      previous.onclick = () => {
        if (page > 0) {
          page -= 1;
          renderList();
        }
      };
      next.onclick = () => {
        if (page < pages - 1) {
          page += 1;
          renderList();
        }
      };
      pager.hidden = scoredEntities.length <= pageSize;
      list.innerHTML = '';
      setEntityListEmpty(list, scoredEntities.length ? '' : t('No matching entities'));
      if (!scoredEntities.length) return;

      scoredEntities.slice(page * pageSize, (page + 1) * pageSize).forEach(({ entity }) => {
        const item = document.createElement('div');
        item.className = 'entity-item';

        const isOverlayDemo = isDevelopmentClimateOverlayEntity(entity.entity_id);
        const isInActiveView = isOverlayDemo || activeTab?.entityIds.includes(entity.entity_id);

        const main = document.createElement('div');
        main.className = 'entity-item-main';

        const icon = document.createElement('span');
        icon.className = 'entity-icon';
        renderEntityIcon(icon, entity);

        const info = document.createElement('div');
        info.className = 'entity-item-info';

        const name = document.createElement('span');
        name.className = 'entity-name';
        name.textContent = utils.getEntityDisplayName(entity);

        const id = document.createElement('span');
        id.className = 'entity-id';
        id.title = entity.entity_id;
        id.textContent = entity.entity_id;

        info.appendChild(name);
        info.appendChild(id);
        main.appendChild(icon);
        main.appendChild(info);

        item.classList.toggle('is-added', !!isInActiveView && !isOverlayDemo);

        const actions = document.createElement('div');
        actions.className = 'entity-item-actions quick-access-entity-actions';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = `entity-selector-btn ${isInActiveView ? 'remove' : 'add'}`;
        button.dataset.entityId = entity.entity_id;
        button.textContent = isOverlayDemo
          ? t('Development demo')
          : isInActiveView
            ? t('Remove')
            : t('Add');
        // Fifty rows of "Add" and "Remove" tell a screen reader nothing without the entity's name.
        const rowName = utils.getEntityDisplayName(entity);
        if (!isOverlayDemo) {
          button.setAttribute(
            'aria-label',
            isInActiveView
              ? t('Remove {{name}}', { name: rowName })
              : t('Add {{name}}', { name: rowName })
          );
        }
        button.disabled = isOverlayDemo;
        button.onclick = isOverlayDemo ? null : () => toggleQuickAccess(entity.entity_id);

        actions.appendChild(button);

        item.appendChild(main);
        item.appendChild(actions);

        list.appendChild(item);
      });
    };

    if (searchInput && resetSearch) searchInput.value = '';
    const focusedEntityId = list.contains(document.activeElement)
      ? document.activeElement.dataset.entityId
      : null;
    renderList();
    if (focusedEntityId) {
      const button = [...list.querySelectorAll('.entity-selector-btn')].find(
        (candidate) => candidate.dataset.entityId === focusedEntityId
      );
      (button || searchInput)?.focus();
    }

    // Set up search with proper scoring
    if (searchInput) {
      searchInput.oninput = () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          page = 0;
          renderList();
        }, 150);
      };
      // Note: Focus is managed by trapFocus() in renderer.js when modal opens
    }
  } catch (error) {
    console.error('Error populating quick controls list:', error);
  }
}

function toggleQuickAccess(entityId) {
  try {
    if (isDevelopmentClimateOverlayEntity(entityId)) return;
    const config = ensureQuickAccessConfig();
    const activeTab = getActiveQuickAccessTab(config);
    // Page-scoped: a duplicated page shares entities with its original, so ticking or unticking
    // here must not touch any other page.
    const nextConfig = activeTab?.entityIds.includes(entityId)
      ? removeEntityFromQuickAccessView(config, entityId, activeTab.id)
      : addEntityToQuickAccessView(config, entityId, activeTab?.id);
    setQuickAccessConfig(nextConfig);
  } catch (error) {
    console.error('Error toggling quick access:', error);
  }
}

// Disabling the check button while a check runs drops keyboard focus to <body>, and enabling it
// again does not bring it back; disableControlsKeepingFocus does, as the entity switches in
// Settings do.
let checkUpdatesFocusGuard = null;
let unsubscribeUpdateState = null;

// Settings shows the update state that src/update-status.js keeps; this draws it.
function renderUpdateStatus() {
  const description = describeUpdateState(getUpdateState());

  const statusEl = document.getElementById('update-status');
  if (statusEl) statusEl.dataset.state = description.tone;
  // Written only when it changed: the line is a live region, and a download reports its progress
  // several times a second, so rewriting the same words would have a screen reader read them out
  // again each time.
  const statusText = document.getElementById('update-status-text');
  if (statusText && statusText.textContent !== description.text) {
    statusText.textContent = description.text;
  }

  // The button's label lives in a span that the update state sets, so a language change and a
  // different kind of update both reach it.
  const installBtn = document.getElementById('install-update-btn');
  const installLabel = document.getElementById('install-update-text');
  if (installLabel && description.installLabel) installLabel.textContent = description.installLabel;
  if (installBtn) installBtn.classList.toggle('hidden', !description.installLabel);

  const progress = document.getElementById('update-progress');
  if (progress) {
    progress.classList.toggle('hidden', description.progress === null);
    const percent = description.progress ?? 0;
    progress.setAttribute('aria-valuenow', String(percent));
    const fill = document.getElementById('progress-fill');
    if (fill) fill.style.width = `${percent}%`;
    const percentText = document.getElementById('progress-text');
    if (percentText) percentText.textContent = formatPercent(percent);
  }

  const checkBtn = document.getElementById('check-updates-btn');
  if (checkBtn) {
    if (description.busy) {
      if (checkUpdatesFocusGuard?.button !== checkBtn) {
        checkUpdatesFocusGuard = {
          button: checkBtn,
          reenable: dialogs.disableControlsKeepingFocus([checkBtn]),
        };
      }
    } else {
      if (checkUpdatesFocusGuard?.button === checkBtn) checkUpdatesFocusGuard.reenable();
      checkUpdatesFocusGuard = null;
      checkBtn.disabled = false;
    }
  }
}

// Re-renders the Settings update status line in the current language.
function relocalizeUpdateStatus() {
  renderUpdateStatus();
}

function initUpdateUI() {
  try {
    // Use version injected by Vite at build time
    const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

    // Set current version
    const currentVersionEl = document.getElementById('current-version');
    if (currentVersionEl) {
      currentVersionEl.textContent = version;
    }

    // The check button's label is owned here (the id is on the i18n guardrail's dynamic list); the
    // install button's depends on the update, so renderUpdateStatus sets it.
    const checkUpdatesLabel = document.getElementById('check-updates-text');
    if (checkUpdatesLabel) checkUpdatesLabel.textContent = t('Check for updates');

    // A pointer to what changed, for someone who has just been moved to a new version. Only a real
    // release has a page; a development build has none.
    const whatsNewBtn = document.getElementById('whats-new-btn');
    if (whatsNewBtn) {
      const hasReleasePage = /^\d+\.\d+\.\d+/.test(version);
      whatsNewBtn.classList.toggle('hidden', !hasReleasePage);
      whatsNewBtn.onclick = () => {
        window.electronAPI.openExternal(releasePageUrl(version));
      };
    }

    const checkUpdatesBtn = document.getElementById('check-updates-btn');
    if (checkUpdatesBtn) {
      checkUpdatesBtn.onclick = async () => {
        applyUpdateEvent({ status: 'checking' });

        try {
          // The channel is asked for as the switch beside the button shows it: Save has not run
          // yet, and a check that ignored the switch said "up to date" when a beta existed.
          const betaSwitch = document.getElementById('allow-prerelease-updates');
          const result = await window.electronAPI.checkForUpdates(
            betaSwitch ? { allowPrerelease: betaSwitch.checked } : undefined
          );
          // A self-updating build only says that the check began; the updater's own events carry
          // what it found, and the state has already taken them. Every other kind of build answers
          // with the outcome itself.
          if (result && result.status !== 'checking') applyUpdateEvent(result);
        } catch (error) {
          console.error('Error checking for updates:', error);
          applyUpdateEvent({ status: 'check-failed' });
        }
      };
    }

    const installUpdateBtn = document.getElementById('install-update-btn');
    if (installUpdateBtn) {
      installUpdateBtn.onclick = async () => {
        const { downloadUrl } = getUpdateState();
        if (downloadUrl) {
          window.electronAPI.openExternal(downloadUrl);
          return;
        }
        // Installing closes the app, so an answer only comes back when it did not work.
        try {
          const result = await window.electronAPI.quitAndInstall();
          if (result?.success === false) {
            applyUpdateEvent({
              status: 'install-failed',
              error: result.error || t('Unknown error'),
            });
          }
        } catch (error) {
          console.error('Error installing the update:', error);
          applyUpdateEvent({
            status: 'install-failed',
            error: error?.message || t('Unknown error'),
          });
        }
      };
    }

    // Settings is built again on every open; the state it draws is not, so it only has to follow it.
    if (typeof unsubscribeUpdateState === 'function') unsubscribeUpdateState();
    unsubscribeUpdateState = subscribeToUpdateState(renderUpdateStatus);
    renderUpdateStatus();
  } catch (error) {
    console.error('Error initializing update UI:', error);
  }
}

// ESC key handler for reorganize mode
function handleEscapeKey(e) {
  if (e.key !== 'Escape' || !isReorganizeMode) return;
  // Escape belongs to whatever is on top of the dashboard: a key a control or dialog already used,
  // an open dialog (the dialog helper closes it and stops the key, but a dialog opened any other
  // way would still reach here), or an inline rename in the page tabs.
  if (e.defaultPrevented || dialogs.hasOpenDialog()) return;
  if (document.querySelector('#quick-access-tabs .qa-tab-rename-input')) return;
  e.preventDefault();
  e.stopPropagation();
  // Holding the key that canceled the move must not also finish Reorganize.
  if (e.repeat) return;
  if (pickedUpTile?.isConnected) cancelQuickAccessMove();
  else toggleReorganizeMode();
}

function addEscapeKeyListener() {
  document.addEventListener('keydown', handleEscapeKey);
}

function removeEscapeKeyListener() {
  document.removeEventListener('keydown', handleEscapeKey);
}

export {
  moveQuickAccessTileToPage,
  requestAlarmCode,
  closeAllEntityDetailDialogs,
  ensureEntityCacheScope,
  showAddPageModal,
  showEditPageSourceModal,
  convertDynamicPageToManual,
  getActiveQuickAccessEntityIds,
  renderQuickControls,
  restoreDashboard,
  renderActiveTab,
  updateEntityInUI,
  getQuickAccessTileChartType,
  getQuickAccessTileGaugeRange,
  setQuickAccessTileChartType,
  setQuickAccessTileGaugeRange,
  isEntityInTray,
  updateWeatherFromHA,
  updateWeatherEffects,
  openWeatherForecastDialog,
  closeWeatherForecastDialog,
  populateWeatherEntitiesList,
  selectWeatherEntity,
  initUpdateUI,
  relocalizeUpdateStatus,
  updateTimeDisplay,
  updateTimerDisplays,
  updateDateDisplays,
  renderPrimaryCards,
  toggleReorganizeMode,
  enterReorganizeMode,
  exitReorganizeMode,
  openTileSettings,
  populateQuickControlsList,
  addComparisonGraphTile,
  isEntityVisible,
  getTickTargets,
  refreshVisibleEntityCache,
  executeHotkeyAction,
  executeEntityPrimaryAction,
  openEntityControls,
  openEntityActivityTimeline,
  openUnavailableEntityRepair,
  describeQuickAccessTile,
  getCalendarDescriptionText,
  getQuickAccessTileControls,
  executeQuickAccessControl,
  openEntityDetailModal,
  runEntityAction,
  describeServiceErrorMessage,
  isConnectionServiceError,
  getWeatherEffectForState,
  handleDesktopPinActionRequest,
  showDesktopPinnedToast,
  renderDesktopPinnedTile,
  renderDesktopStrip,
  fitDesktopPinTexts,
  getDesktopPinTickTargets,
  updateDesktopPinLiveDisplays,
  updateMediaTile,
  updateMediaSeekBar,
  callMediaTileService,
  callMediaPlayerService,
  getMediaSeekTarget,
  getTodoActiveCount,
  applyPageRules,
  switchQuickAccessPage,
  isRightNowPageShowing,
  refreshRightNowPage,
  invalidateRightNowRegistry,
  leaveRightNowPage,
  hideEntityFromRightNow,
  openEntityInHomeAssistant,
  openHomeAssistantDashboard,
};
