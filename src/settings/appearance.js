/** Preview readability preferences, holiday decorations and window appearance. */
import { bindIntegrationGuidance } from './integration-guidance.js';
import state from '../state.js';
import settingsFields from '@hadw/renderer/settings-fields.cjs';
import { applyUiPreferences, suspendSeasonalColors, isFrostedGlassAvailable } from '../ui-utils.js';
import { showToast } from '../dialogs.js';
import { prefersReducedMotion } from '../motion.js';
import { formatDate, getFormatLocale, t } from '../i18n.js';
import { formatClockDateTime, formatPercent, getClockFaceTimeOptions } from '../format.js';
import {
  findActiveHoliday,
  findNextHoliday,
  getEnabledHolidayIds,
  getHolidayById,
  getUpcomingHolidayRange,
  isSeasonalEnabled,
  normalizeSeasonalSettings,
} from '../seasonal-calendar.js';
import { getFrostedGlassUnavailableMessage, getWeatherEffectsGlassWarning } from './general.js';
import { updateThemeModeControl } from './themes.js';
import { getAppearanceFromInputs, getDefaultPinNameAlign, inputsDraft } from './inputs.js';

// Windows before 11 22H2 cannot blur behind the window, so the widget draws the solid panel and
// the switch shows off and locked. Saving leaves a locked switch alone, so the saved choice comes
// back into effect if the machine is upgraded.
function syncFrostedGlassAvailability() {
  const frostedGlass = document.getElementById('frosted-glass');
  if (!frostedGlass) return;
  const unavailable = !isFrostedGlassAvailable(state.CONFIG);
  frostedGlass.disabled = unavailable;
  frostedGlass.title = unavailable ? getFrostedGlassUnavailableMessage() : '';
  if (unavailable) frostedGlass.checked = false;
  const warning = document.getElementById('frosted-glass-warning');
  if (warning) {
    warning.classList.toggle('hidden', !unavailable);
    warning.textContent = getFrostedGlassUnavailableMessage();
  }
}

function syncWeatherEffectsAvailability(options = {}) {
  const { showWarning = false } = options;
  const frostedGlass = document.getElementById('frosted-glass');
  const weatherEffectsEnabled = document.getElementById('weather-effects-enabled');
  const weatherOverrideGroup = document.getElementById('weather-override-group');
  const warning = document.getElementById('weather-effects-warning');
  if (!weatherEffectsEnabled) return true;

  const frostedGlassEnabled = !!frostedGlass?.checked;
  // Where the glass cannot be drawn at all the switch reads off (the saved choice is left alone, as
  // Save skips a locked switch). Where the person only turned the glass off, it keeps its position.
  if (!isFrostedGlassAvailable(state.CONFIG)) weatherEffectsEnabled.checked = false;
  const effectsOn = !!weatherEffectsEnabled.checked;
  // Locked, not cleared: turning Frosted glass off used to untick this switch, so turning the glass
  // back on found the person's choice gone.
  weatherEffectsEnabled.disabled = !frostedGlassEnabled;
  weatherEffectsEnabled.setAttribute('aria-disabled', String(!frostedGlassEnabled));
  weatherEffectsEnabled.title = frostedGlassEnabled ? '' : getWeatherEffectsGlassWarning(effectsOn);

  if (weatherOverrideGroup) {
    weatherOverrideGroup.style.display = frostedGlassEnabled && effectsOn ? '' : 'none';
  }

  if (warning) {
    warning.classList.toggle('hidden', frostedGlassEnabled);
    warning.textContent = getWeatherEffectsGlassWarning(effectsOn);
  }

  if (!frostedGlassEnabled && showWarning && effectsOn) {
    showToast(getWeatherEffectsGlassWarning(true), 'warning', 3500);
  }

  return frostedGlassEnabled;
}

// Desktop layer mode keeps the widget behind normal windows, so it has no use for being on top or
// for hiding when it loses focus, and Settings turns both switches off. A disabled switch ignores
// clicks but still shows its title on hover, which is where it says why.
function syncLayerModeSwitchReasons() {
  const reason = t('Desktop layer mode keeps the widget behind normal windows.');
  for (const id of ['always-on-top', 'hide-on-blur']) {
    const input = document.getElementById(id);
    if (input) input.title = input.disabled ? reason : '';
  }
  // A disabled switch takes no pointer events, so its title is never shown. Always on top has no
  // help text of its own, so the reason is written under it while the switch cannot be used.
  const help = document.getElementById('always-on-top-help');
  const alwaysOnTop = document.getElementById('always-on-top');
  if (help && alwaysOnTop) {
    help.hidden = !alwaysOnTop.disabled;
    help.textContent = alwaysOnTop.disabled ? reason : '';
  }
}

// The plain switches and lists the settings field registry binds to a setting: each shows what
// the setting reads as, and saving stores it back by the registry's rules (a value it does not
// offer saves the default; one a new config leaves unset stays unset until it is changed).
function fillSettingControls(config) {
  settingsFields.SETTING_CONTROLS.forEach(({ path, id, preview }) => {
    const control = document.getElementById(id);
    if (!control) return;
    const value = settingsFields.settingValue(config, path);
    if (control.type === 'checkbox') control.checked = !!value;
    else control.value = value === undefined ? '' : String(value);
    if (preview) control.onchange = previewAppearance;
  });
}

// An untouched picker with no saved side shows the side of the language Settings is in now.
function syncPinNameAlignDefault() {
  const select = document.getElementById('pin-name-align-select');
  if (select && !inputsDraft.pinNameAlignTouched && !state.CONFIG?.ui?.desktopPinNameAlign) {
    select.value = getDefaultPinNameAlign();
  }
}

function formatSeasonalDate(date) {
  return formatDate(date, { month: 'short', day: 'numeric' });
}

// "Dec 1 – 26" rather than "Dec 1 – Dec 26", in the order the language writes ranges. A range over
// New Year stays "Dec 27 – Jan 2": the date formatter would add both years to it, which no other
// holiday row has.
function formatSeasonalRange(range) {
  try {
    const formatter = new Intl.DateTimeFormat(getFormatLocale(), {
      month: 'short',
      day: 'numeric',
    });
    if (
      typeof formatter.formatRange === 'function' &&
      range.start.getFullYear() === range.end.getFullYear()
    ) {
      return formatter.formatRange(range.start, range.end);
    }
  } catch {
    // Fall through to two separate dates.
  }
  return `${formatSeasonalDate(range.start)} – ${formatSeasonalDate(range.end)}`;
}

/**
 * Bring the seasonal switch, its sub-options and the status line in line with a `ui` preview.
 * @param {object} ui
 */
function syncSeasonalControls(ui) {
  const enabledInput = document.getElementById('seasonal-enabled');
  if (!enabledInput) return;
  const settings = normalizeSeasonalSettings(ui.seasonal);
  const enabled = isSeasonalEnabled(settings, {
    reducedMotion: prefersReducedMotion(),
    highContrast: !!ui.highContrast,
  });
  if (!inputsDraft.seasonalEnabledTouched && settings.enabled === null)
    enabledInput.checked = enabled;
  document
    .querySelectorAll('#seasonal-settings .seasonal-option')
    .forEach((element) => element.classList.toggle('is-disabled', !enabled));
  document
    .querySelectorAll(
      '#seasonal-settings .seasonal-option input, #seasonal-settings .seasonal-option select'
    )
    .forEach((control) => {
      control.disabled = !enabled;
    });

  const now = new Date();
  document.querySelectorAll('#seasonal-settings [data-holiday-dates]').forEach((element) => {
    const range = getUpcomingHolidayRange(element.dataset.holidayDates, now);
    element.textContent = range ? formatSeasonalRange(range) : '';
  });

  const status = document.getElementById('seasonal-status');
  if (!status) return;
  let message = '';
  if (enabled && settings.show !== 'auto') {
    message = t('Showing {{holiday}} until {{time}}.', {
      holiday: t(getHolidayById(settings.show).name),
      time: formatClockDateTime(new Date(settings.showUntil), {
        weekday: 'short',
        ...getClockFaceTimeOptions(),
      }),
    });
  } else if (enabled) {
    const enabledIds = getEnabledHolidayIds(settings);
    const active = findActiveHoliday(now, enabledIds);
    const next = active ? null : findNextHoliday(now, enabledIds);
    if (active && window.seasonalEffects?.isHeld?.()) {
      // Held for a newcomer (see holdsSeasonalTheme in renderer.js): say why nothing shows.
      message = t('{{holiday}} will show once setup is finished and a page has its first tile.', {
        holiday: t(active.holiday.name),
      });
    } else if (active) {
      message = t('{{holiday}} is on until {{date}}.', {
        holiday: t(active.holiday.name),
        date: formatSeasonalDate(active.end),
      });
    } else if (next) {
      message = t('Nothing right now. {{holiday}} starts {{date}}.', {
        holiday: t(next.holiday.name),
        date: formatSeasonalDate(next.start),
      });
    } else {
      message = t('No holidays are picked.');
    }
  }
  // A live region: rewriting the same words would make some screen readers announce them again
  // for every unrelated appearance change.
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle('hidden', !message);
}

/**
 * Dim the rows the Readable preset replaces (the colours, the glass, the window opacity and the
 * holiday colours) while it is on. They stay editable, since they take effect again once it is off.
 * @param {object} ui - The appearance settings being shown.
 */
function syncReadablePresetOverrides(ui) {
  // The switch reads as on only when both flags are, so the dimming follows the same rule; a
  // config with just one of them does not claim that the preset replaced anything.
  const overridden = !!ui.highContrast && !!ui.opaquePanels;
  document.querySelectorAll('[data-readable-overrides]').forEach((element) => {
    element.classList.toggle('is-overridden', overridden);
  });
}

function previewAppearance() {
  const ui = getAppearanceFromInputs();
  syncSeasonalControls(ui);
  syncReadablePresetOverrides(ui);
  applyUiPreferences(ui);
  updateThemeModeControl(ui);
}

function bindSeasonalSettingsUi(ui) {
  const settings = normalizeSeasonalSettings(ui.seasonal);
  inputsDraft.seasonalEnabledTouched = false;
  const enabled = document.getElementById('seasonal-enabled');
  const colors = document.getElementById('seasonal-colors');
  const show = document.getElementById('seasonal-show');
  if (!enabled) return;
  enabled.checked = isSeasonalEnabled(settings, {
    reducedMotion: prefersReducedMotion(),
    highContrast: !!ui.highContrast,
  });
  // Touching a seasonal control shows the holiday's colours again after a colour pick hid them.
  const previewSeasonal = () => {
    suspendSeasonalColors(false);
    previewAppearance();
  };
  enabled.onchange = () => {
    inputsDraft.seasonalEnabledTouched = true;
    previewSeasonal();
  };
  if (colors) {
    colors.checked = settings.colors;
    colors.onchange = previewSeasonal;
  }
  if (show) {
    show.value = settings.show;
    show.onchange = previewSeasonal;
  }
  document.querySelectorAll('#seasonal-settings input[data-holiday]').forEach((input) => {
    input.checked = settings.holidays[input.dataset.holiday] !== false;
    input.onchange = previewSeasonal;
  });
  syncSeasonalControls(ui);
}

// The Text and control size choices are written as the Window opacity readout beside them is, in
// the language's own percent format ("115 %" in German), not as the markup's fixed "115%".
function labelUiScaleOptions() {
  document.querySelectorAll('#ui-scale-select option').forEach((option) => {
    const scale = Number(option.value);
    if (Number.isFinite(scale)) option.textContent = formatPercent(Math.round(scale * 100));
  });
}

function bindAppearanceSettingsUi() {
  const ui = state.CONFIG?.ui || {};
  labelUiScaleOptions();
  const scale = document.getElementById('ui-scale-select');
  const preset = document.getElementById('readable-preset');
  if (scale) scale.value = String(ui.scale || 1);
  if (preset) preset.checked = !!ui.highContrast && !!ui.opaquePanels;
  fillSettingControls(state.CONFIG || {});
  bindIntegrationGuidance();
  const pinNameAlign = document.getElementById('pin-name-align-select');
  inputsDraft.pinNameAlignTouched = false;
  if (pinNameAlign) {
    // A value the picker does not offer leaves it blank, which shows the language's side instead.
    pinNameAlign.value = ui.desktopPinNameAlign || '';
    if (!pinNameAlign.value) pinNameAlign.value = getDefaultPinNameAlign();
  }
  for (const control of [scale, preset].filter(Boolean)) {
    control.onchange = previewAppearance;
  }
  if (pinNameAlign) {
    pinNameAlign.onchange = () => {
      inputsDraft.pinNameAlignTouched = true;
      previewAppearance();
    };
  }
  syncReadablePresetOverrides(ui);
  updateThemeModeControl(ui);
  bindSeasonalSettingsUi(ui);
}

export {
  syncFrostedGlassAvailability,
  syncWeatherEffectsAvailability,
  syncLayerModeSwitchReasons,
  syncPinNameAlignDefault,
  syncSeasonalControls,
  labelUiScaleOptions,
  bindAppearanceSettingsUi,
};
