/** Preview and restore opacity, glass and always-on-top preferences. */
import state from '../state.js';
import log from '../logger.js';
import {
  applyTheme,
  applyAccentTheme,
  setCustomThemes,
  applyUiPreferences,
  applyWindowEffects,
} from '../ui-utils.js';
import { formatPercent } from '../format.js';
import {
  themesDraft,
  getCustomColorHexFromEditor,
  applyCustomColorPreview,
  getCurrentAccentTheme,
  refreshBackgroundTheme,
  isFollowingDesktopPalette,
  updateThemeModeControl,
} from './themes.js';
import { sessionDraft } from './session.js';
import {
  inputsDraft,
  sliderValueToOpacity,
  getPreviewValuesFromInputs,
  getAppearanceFromInputs,
} from './inputs.js';

const windowEffectsDraft = {
  previewState: null,
};

let hasAlwaysOnTopPreview = false;

let previewRaf = null;

/**
 * Write the Window opacity readout beside the slider: the opacity its position stands for, as a
 * percentage. The slider runs 1 to 100 over opacities of 50 to 100%, so its raw position is not
 * a figure anyone can read as a percentage.
 */
function updateOpacityReadout() {
  const slider = document.getElementById('opacity-slider');
  const readout = document.getElementById('opacity-value');
  if (!slider || !readout) return;
  const opacity = sliderValueToOpacity(
    parseInt(slider.value, 10) || 90,
    inputsDraft.paletteOpacity ?? state.CONFIG?.opacity
  );
  const text = formatPercent(Math.round(opacity * 100));
  readout.textContent = text;
  // The thumb's position (1 to 100) is not the opacity; a screen reader announces the percentage.
  slider.setAttribute('aria-valuetext', text);
}

/**
 * Apply the current preview window effect settings from the UI and request a native preview.
 *
 * Reads preview controls, re-applies the background preview, applies the window effects in-page, and, if present, asks the Electron API to show a native preview. Errors during application or the native preview request are logged to the console.
 */
function previewWindowEffectsNow() {
  try {
    const values = getPreviewValuesFromInputs();
    if (!values) return;

    refreshBackgroundTheme();
    applyWindowEffects(values);

    if (window?.electronAPI?.previewWindowEffects) {
      window.electronAPI
        .previewWindowEffects({
          opacity: values.opacity,
          frostedGlass: values.frostedGlass,
        })
        .catch((err) => {
          log.error('Failed to preview window effects:', err);
        });
    }

    if (sessionDraft.settingsUiHooks?.updateWeatherEffects) {
      sessionDraft.settingsUiHooks.updateWeatherEffects(
        values.weatherEffectsEnabled,
        values.weatherOverride
      );
    }
  } catch (error) {
    log.error('Error applying preview window effects:', error);
  }
}

/**
 * Schedule an update to the window preview effects, coalescing multiple calls into a single animation frame.
 *
 * If `requestAnimationFrame` is not available, performs the update immediately. Additional calls while an update is already scheduled have no effect.
 */
function previewWindowEffects() {
  if (previewRaf) return;
  if (typeof requestAnimationFrame !== 'function') {
    previewWindowEffectsNow();
    return;
  }
  previewRaf = requestAnimationFrame(() => {
    previewRaf = null;
    previewWindowEffectsNow();
  });
}

/**
 * Cancel any pending window-effects preview and clear its scheduled handle.
 *
 * This stops a previously scheduled animation-frame preview (if any) and resets the internal RAF handle.
 */
function cancelPreviewWindowEffects() {
  if (!previewRaf || typeof cancelAnimationFrame !== 'function') return;
  cancelAnimationFrame(previewRaf);
  previewRaf = null;
}

// Preview the switch immediately, independently of the opacity slider's animation frame.
// Passing null releases the preview without overwriting a newer saved preference.
function previewAlwaysOnTop(value) {
  if (value === null && !hasAlwaysOnTopPreview) return;
  hasAlwaysOnTopPreview = value !== null;
  window.electronAPI
    ?.previewWindowEffects?.({ alwaysOnTop: value })
    .catch((error) => log.warn('Failed to preview always on top:', error));
}

/**
 * Restore the window's visual effects from the saved preview state.
 *
 * If no preview state is available this function is a no-op. When a preview
 * exists it cancels any pending preview updates, re-applies the current
 * background theme, applies the saved window effect values (opacity and
 * frosted-glass) and requests the native/Electron layer to apply the same
 * preview. Errors are logged to the console.
 */
/** The window effects a config saves, which closing Settings restores. */
function savedWindowEffects(config) {
  return {
    opacity: Math.max(0.5, Math.min(1, config?.opacity || 0.95)),
    frostedGlass: !!config?.frostedGlass,
    weatherEffectsEnabled: !!config?.frostedGlass && !!config?.ui?.weatherEffectsEnabled,
    weatherOverride: config?.ui?.weatherOverride || 'auto',
    desktopCapabilities: config?.desktopCapabilities,
  };
}

function restorePreviewWindowEffects() {
  if (!windowEffectsDraft.previewState) return;

  try {
    cancelPreviewWindowEffects();
    refreshBackgroundTheme();
    applyWindowEffects(windowEffectsDraft.previewState);
    if (window?.electronAPI?.previewWindowEffects) {
      window.electronAPI
        .previewWindowEffects({
          opacity: windowEffectsDraft.previewState.opacity,
          frostedGlass: windowEffectsDraft.previewState.frostedGlass,
        })
        .catch((err) => {
          log.error('Failed to restore preview window effects:', err);
        });
    }

    if (sessionDraft.settingsUiHooks?.updateWeatherEffects) {
      sessionDraft.settingsUiHooks.updateWeatherEffects(
        windowEffectsDraft.previewState.weatherEffectsEnabled,
        windowEffectsDraft.previewState.weatherOverride
      );
    }
  } catch (error) {
    log.error('Error restoring preview window effects:', error);
  }
}

/**
 * Re-apply the unsaved Settings previews after a config echo reset the window to the saved
 * appearance (for example when a collapsed section is remembered). No-op while Settings is closed.
 */
function reapplySettingsPreviews() {
  if (!windowEffectsDraft.previewState) return;
  setCustomThemes(themesDraft.pendingCustomColors);
  const ui = getAppearanceFromInputs();
  applyUiPreferences(ui);
  updateThemeModeControl(ui);
  // The echo put the saved mode back, while the Mode control still shows the pick. A followed
  // palette decides the mode itself (and was just applied), so it keeps its say.
  if (themesDraft.pendingThemeMode && !isFollowingDesktopPalette())
    applyTheme(themesDraft.pendingThemeMode);
  applyAccentTheme(themesDraft.pendingAccent || getCurrentAccentTheme());
  // Also re-applies the pending background.
  previewWindowEffectsNow();
  if (themesDraft.hasDraftColorPreview) applyCustomColorPreview(getCustomColorHexFromEditor());
}

export {
  windowEffectsDraft,
  updateOpacityReadout,
  previewWindowEffectsNow,
  previewWindowEffects,
  cancelPreviewWindowEffects,
  previewAlwaysOnTop,
  savedWindowEffects,
  restorePreviewWindowEffects,
  reapplySettingsPreviews,
};
