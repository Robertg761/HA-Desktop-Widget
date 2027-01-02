/** Read appearance fields, slider values and optional overrides into a draft. */
import state from '../state.js';
import settingsFields from '@hadw/renderer/settings-fields.cjs';
import { SHOW_DURATION_MS, normalizeSeasonalSettings } from '../seasonal-calendar.js';

// Palette colors use the same IDs as saved custom colors. Keep new ones local to
// this preview, including when the editor immediately persists an unrelated edit.
const inputsDraft = {
  paletteOpacity: null,
  // Keep the default alignment language-dependent until the user picks a side.
  pinNameAlignTouched: false,
  seasonalEnabledTouched: false,
};

/**
 * Map a stored window opacity (0.5-1.0) to the Window Opacity slider position (1-100).
 * @param {number} opacity - Stored opacity.
 * @returns {number} Slider position.
 */
function opacityToSliderValue(opacity) {
  const storedOpacity = Math.max(0.5, Math.min(1, opacity || 0.95));
  return Math.round(1 + (storedOpacity - 0.5) * 198);
}

/**
 * Map a Window Opacity slider position (1-100) back to an opacity (0.5-1.0).
 *
 * The slider has 100 steps, so most stored opacities (the 0.95 default included) sit between two
 * of them. While the slider still shows the position the stored value loaded at, the stored value
 * is kept, so saving without touching the slider does not nudge it.
 * @param {number} sliderValue - Slider position.
 * @param {number} [storedOpacity] - Current stored opacity.
 * @returns {number} Opacity to preview or save.
 */
function sliderValueToOpacity(sliderValue, storedOpacity) {
  if (
    storedOpacity >= 0.5 &&
    storedOpacity <= 1 &&
    sliderValue === opacityToSliderValue(storedOpacity)
  ) {
    return storedOpacity;
  }
  return 0.5 + ((sliderValue - 1) * 0.5) / 99;
}

/**
 * Read preview controls from the DOM and derive window effect values.
 *
 * Reads the #opacity-slider and #frosted-glass inputs; if either is missing, returns `null`.
 * Maps the slider (1–100, default 90) to an opacity value in the range 0.5–1.0 and reads the frosted glass checkbox state.
 * @returns {{opacity: number, frostedGlass: boolean} | null} An object with `opacity` (0.5–1.0) and `frostedGlass` boolean, or `null` if required inputs are not present.
 */
function getPreviewValuesFromInputs() {
  const opacitySlider = document.getElementById('opacity-slider');
  const frostedGlass = document.getElementById('frosted-glass');
  if (!opacitySlider || !frostedGlass) return null;

  const sliderValue = parseInt(opacitySlider.value, 10) || 90;
  const opacity = sliderValueToOpacity(
    sliderValue,
    inputsDraft.paletteOpacity ?? state.CONFIG?.opacity
  );
  const frostedGlassEnabled = !!frostedGlass.checked;

  const weatherEffectsEnabled = document.getElementById('weather-effects-enabled');
  const weatherEffectsEnabledVal = weatherEffectsEnabled
    ? frostedGlassEnabled && !!weatherEffectsEnabled.checked
    : false;

  const weatherOverrideSelect = document.getElementById('weather-override-select');
  const weatherOverrideVal = weatherOverrideSelect ? weatherOverrideSelect.value : 'auto';

  return {
    opacity,
    frostedGlass: frostedGlassEnabled,
    weatherEffectsEnabled: weatherEffectsEnabledVal,
    weatherOverride: weatherOverrideVal,
    desktopCapabilities: state.CONFIG?.desktopCapabilities,
  };
}

/** Read bound controls, including pending edits on switches temporarily overridden by another setting. */
function readSettingControls(config) {
  settingsFields.SETTING_CONTROLS.forEach(({ path, id }) => {
    const control = document.getElementById(id);
    if (!control || (control.disabled && !control.hasAttribute('data-preserve-disabled-value')))
      return;
    settingsFields.storeSetting(
      config,
      path,
      control.type === 'checkbox' ? !!control.checked : control.value
    );
  });
  return config;
}

/**
 * Read the text size, contrast, density and tile glow controls, and every other plain ui control
 * the settings field registry binds, on top of `ui`.
 *
 * These preview live like the window effects and persist only on Save. The readable preset
 * stands for both contrast flags, so they are left alone unless the preset was toggled.
 */
function getAppearanceFromInputs(ui = state.CONFIG?.ui || {}) {
  const scale = document.getElementById('ui-scale-select');
  const preset = document.getElementById('readable-preset');
  const next = readSettingControls({ ui: { ...ui } }).ui;
  if (scale) next.scale = Number(scale.value) || 1;
  if (preset && preset.checked !== (!!ui.highContrast && !!ui.opaquePanels)) {
    next.highContrast = preset.checked;
    next.opaquePanels = preset.checked;
  }
  const pinNameAlign = readPinNameAlignInput(ui);
  if (pinNameAlign) next.desktopPinNameAlign = pinNameAlign;
  const seasonal = readSeasonalInputs(ui.seasonal);
  if (seasonal) next.seasonal = seasonal;
  return next;
}

// Where pin names sit when none is chosen: where the language's text starts.
function getDefaultPinNameAlign() {
  return document.documentElement.dir === 'rtl' ? 'right' : 'left';
}

/**
 * The pin name side picked in Settings, or null to leave it unset. An untouched picker leaves an
 * unset choice unset, so the names keep following the language.
 */
function readPinNameAlignInput(ui) {
  const select = document.getElementById('pin-name-align-select');
  if (!select?.value) return null;
  if (!ui.desktopPinNameAlign && !inputsDraft.pinNameAlignTouched) return null;
  return select.value;
}

// Set once the user flips the seasonal switch, so an untouched switch keeps following reduced
// motion and high contrast instead of being saved as a fixed choice.

/**
 * Read the Seasonal Themes controls on top of the saved `ui.seasonal`.
 * @returns {object|null} The next `ui.seasonal`, or null when the controls are missing.
 */
function readSeasonalInputs(saved) {
  const enabled = document.getElementById('seasonal-enabled');
  if (!enabled) return null;
  const previous = normalizeSeasonalSettings(saved);
  const next = { colors: previous.colors, holidays: {}, show: previous.show };
  if (inputsDraft.seasonalEnabledTouched || typeof previous.enabled === 'boolean') {
    next.enabled = !!enabled.checked;
  }
  const colors = document.getElementById('seasonal-colors');
  if (colors) next.colors = !!colors.checked;
  const show = document.getElementById('seasonal-show');
  if (show) next.show = show.value || 'auto';
  // A picked holiday is a preview that lasts a day from when it was picked; keeping the same pick
  // keeps its end time.
  if (next.show !== 'auto') {
    next.showUntil =
      next.show === previous.show ? previous.showUntil : Date.now() + SHOW_DURATION_MS;
  }
  document.querySelectorAll('#seasonal-settings input[data-holiday]').forEach((input) => {
    if (!input.checked) next.holidays[input.dataset.holiday] = false;
  });
  const normalized = normalizeSeasonalSettings(next);
  if (normalized.enabled === null) delete normalized.enabled;
  return normalized;
}

export {
  inputsDraft,
  opacityToSliderValue,
  sliderValueToOpacity,
  getPreviewValuesFromInputs,
  readSettingControls,
  getAppearanceFromInputs,
  getDefaultPinNameAlign,
};
