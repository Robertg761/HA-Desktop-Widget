/** Build shared pin panels and choose control layouts for available space. */
import state from '../state.js';
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { HVAC_MODE_NAMES } from '../format.js';
import {
  getDefaultTemperatureStep,
  getEntityDomain,
  getEntityCapabilities,
  getEntityForDisplay,
  escapeHtmlAttribute,
  getDesktopPinControlInteraction,
} from './entities.js';

const DESKTOP_PIN_SCENE_DEFAULT_BOUNDS = { width: 168, height: 148 };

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

export {
  DESKTOP_PIN_SCENE_DEFAULT_BOUNDS,
  DESKTOP_PIN_LIGHT_PRESETS,
  getDesktopPinLayoutProfile,
  getDesktopPinSceneLayoutProfile,
  getDesktopPinSceneSizingMetrics,
  applyDesktopPinSceneSizing,
  formatDesktopPinClimateModeLabel,
  formatDesktopPinClimateStatus,
  getDesktopPinClimateRenderProfile,
  getDesktopPinFanRenderProfile,
  getDesktopPinCoverRenderProfile,
  getDesktopPinMediaRenderProfile,
  createDesktopPinPanelRoot,
  syncDesktopPinPanelName,
  getDesktopPinPanelHeaderMarkup,
  desktopPinButtonLabelMarkup,
  setDesktopPinButtonLabel,
  createDesktopPinButtonMarkup,
  getOptionalFiniteControlNumber,
  getDesktopPinClimateValue,
  syncDesktopPinPanelRootState,
};
