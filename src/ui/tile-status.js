/** Describe tile state, capabilities and available Quick Access commands. */
import state from '../state.js';
import * as utils from '../utils.js';
import { hexToRgb } from '../color-math.js';
import { getLocaleState, t } from '../i18n.js';
import { getClimateTemperature } from '../format.js';
import { getEntityIconDescriptor, getEntityLineIconName } from '../entity-icons.js';
import { pulse } from '../motion.js';
import { classifyRightNowEntity } from '../right-now.js';
import { isComparisonGraphId } from '../comparison-graphs.js';
import {
  getClimateControlCapabilities,
  describeEntity,
  getEntityDomain,
  runEntityAction,
  getEntityCapabilities,
  getEntityForDisplay,
  getDeviceTileStateText,
} from './entities.js';
import {
  LIGHT_COLOR_PRESETS,
  getLightColorTempRange,
  getInitialLightColorTempKelvin,
  supportsLightColor,
  supportsLightColorTemp,
} from './light-values.js';
import { getMediaFallbackText, clampRange } from './media-time.js';
import {
  isTimerLikeSensorEntity,
  isQuickAccessTileValueSizeApplicable,
  getQuickAccessSensorDisplayParts,
} from './sensors.js';
import { getQuickAccessTileValueSize, getQuickAccessCameraPreviewRefresh } from './tile-options.js';
import { getTodoTileCountLabel, getCalendarNextEventSummary } from './tasks.js';
import { executeEntityPrimaryAction } from './actions.js';

// One entity can render as a primary card, a Quick Access tile and a pin at once, so readout IDs
// belong to the tile element rather than the entity.
const tileStateReadoutIds = new WeakMap();

let tileStateReadoutCount = 0;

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

export {
  getQuickAccessTileStateText,
  isQuickAccessTileReadOnly,
  getAlarmPanelHint,
  describeQuickAccessTile,
  getQuickAccessTileControls,
  executeQuickAccessControl,
  setQuickAccessTileStateLine,
  applyQuickAccessTileActiveState,
  getControlRenderSignature,
  getUnavailableControlSignature,
  linkTileStateReadout,
  getTileSpan,
};
