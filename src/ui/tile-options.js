/** Read and update saved tile overrides and desktop pin preferences. */
import state from '../state.js';
import { getTileColorStyle } from '../color-math.js';
import { normalizeGaugeBound, normalizeSensorTileChartType } from '../sensor-gauge.js';
import trayEntitySupport from '../tray-entities.cjs';
import { resolveDesktopPinProfile, getEntityCapabilities } from './entities.js';
import { camera } from './camera-playback.js';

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

export {
  QUICK_ACCESS_TILE_VALUE_SIZE_LABELS,
  normalizeQuickAccessTileValueSize,
  getQuickAccessTileOptions,
  getQuickAccessTileValueSize,
  getCameraPreviewPreference,
  getQuickAccessCameraPreviewRefresh,
  setQuickAccessTileValueSize,
  setQuickAccessCameraPreviewRefresh,
  getQuickAccessTileColor,
  setQuickAccessTileColor,
  applyQuickAccessTileColor,
  DESKTOP_PIN_TEXT_SIZES,
  DESKTOP_PIN_TEXT_SIZE_LABELS,
  getDesktopPinTextSizeOverride,
  getDesktopPinDefaultTextSize,
  getDesktopPinTextSize,
  getDesktopPinNameSizeOverride,
  getDesktopPinDefaultNameSize,
  getDesktopPinNameSize,
  getDesktopPinIconOverride,
  areDesktopPinIconsShownByDefault,
  isDesktopPinIconShown,
  setDesktopPinTextSizeOverride,
  setDesktopPinNameSizeOverride,
  setDesktopPinIconOverride,
  applyDesktopPinAppearanceOptions,
  getQuickAccessTileChartType,
  getQuickAccessTileGaugeRange,
  setQuickAccessTileChartType,
  setQuickAccessTileGaugeRange,
  isEntityInTray,
  setTrayEntityEnabled,
  isEntityDesktopPinned,
  getDesktopPinSupportProfile,
  getDesktopPinCapabilitySignature,
  getDesktopPinSupportInfo,
};
