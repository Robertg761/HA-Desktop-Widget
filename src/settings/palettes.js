/** Preview preset and imported palettes and share the current theme as a code. */
import themeCode from '../theme-code.cjs';
import { themePresets } from '../theme-presets.js';
import { applyTheme, getAccentThemes, setCustomThemes, copyTextToClipboard } from '../ui-utils.js';
import { showToast } from '../dialogs.js';
import { t } from '../i18n.js';
import {
  windowEffectsDraft,
  updateOpacityReadout,
  previewWindowEffectsNow,
} from './window-effects.js';
import {
  themesDraft,
  COLOR_TARGETS,
  normalizeHexColor,
  normalizeCustomColorList,
  setCustomEditorActive,
  getCustomColorHexFromEditor,
  getPendingTheme,
  selectAccentTheme,
  selectBackgroundTheme,
  renderColorThemeOptions,
  getSavedThemeMode,
  isFollowingDesktopPalette,
  updateThemeModeControl,
} from './themes.js';
import { syncWeatherEffectsAvailability } from './appearance.js';
import { inputsDraft, opacityToSliderValue, getPreviewValuesFromInputs } from './inputs.js';
import { markSettingsTouched } from './session.js';

function previewPalette(palette) {
  if (!windowEffectsDraft.previewState || isFollowingDesktopPalette()) return;
  const slider = document.getElementById('opacity-slider');
  const glass = document.getElementById('frosted-glass');
  themesDraft.pendingCustomColors = themesDraft.pendingCustomColors.filter(
    (entry) => !entry.paletteDraft
  );
  setCustomThemes(themesDraft.pendingCustomColors);
  const resolveColor = (color, background = false) => {
    if (color === 'original') return 'original';
    const existing = getAccentThemes().find(
      (entry) =>
        (!background || entry.id !== 'original') && normalizeHexColor(entry.color) === color
    );
    if (existing) return existing.id;
    const [entry] = normalizeCustomColorList([{ color }]);
    themesDraft.pendingCustomColors.push({ ...entry, paletteDraft: true });
    setCustomThemes(themesDraft.pendingCustomColors);
    return entry.id;
  };

  const accent = resolveColor(palette.accentColor);
  const background = resolveColor(palette.backgroundColor, true);
  markSettingsTouched('ui.theme', 'ui.accent', 'ui.background', 'opacity');
  themesDraft.pendingThemeMode = palette.theme;
  applyTheme(themesDraft.pendingThemeMode);
  setCustomEditorActive(false);
  selectAccentTheme(accent);
  selectBackgroundTheme(background);
  inputsDraft.paletteOpacity = palette.opacity;
  slider.value = opacityToSliderValue(inputsDraft.paletteOpacity);
  updateOpacityReadout();
  if (!glass.disabled) {
    glass.checked = palette.frostedGlass;
    markSettingsTouched('frostedGlass');
  }
  syncWeatherEffectsAvailability();
  updateThemeModeControl();
  renderColorThemeOptions();
  previewWindowEffectsNow();
}

function bindThemePalettes() {
  const list = document.getElementById('theme-palettes');
  if (!list) return;
  list.replaceChildren();
  for (const palette of themePresets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary btn-sm';
    const swatch = document.createElement('span');
    swatch.style.backgroundColor = palette.backgroundColor;
    swatch.style.color = palette.accentColor;
    button.append(swatch, palette.name);
    button.onclick = () => previewPalette(palette);
    list.append(button);
  }

  document.getElementById('copy-theme-code').onclick = async () => {
    const themes = getAccentThemes();
    const color = (target) => {
      if (themesDraft.hasDraftColorPreview && themesDraft.activeColorTarget === target)
        return getCustomColorHexFromEditor();
      const id = getPendingTheme(target);
      if (target === COLOR_TARGETS.background && id === 'original') return 'original';
      return normalizeHexColor(themes.find((entry) => entry.id === id)?.color);
    };
    const code = themeCode.encodeThemeCode({
      ...getPreviewValuesFromInputs(),
      theme: themesDraft.pendingThemeMode || getSavedThemeMode(),
      accentColor: color(COLOR_TARGETS.accent),
      backgroundColor: color(COLOR_TARGETS.background),
    });
    if (code && (await copyTextToClipboard(code))) showToast(t('Theme code copied'), 'success');
    else showToast(t('Could not copy the theme code.'), 'warning');
  };
  document.getElementById('paste-theme-code').onclick = async () => {
    const session = windowEffectsDraft.previewState;
    let palette;
    try {
      palette = await window.electronAPI.readThemeCode();
    } catch {
      showToast(t('Could not read the clipboard.'), 'warning');
      return;
    }
    if (!session || session !== windowEffectsDraft.previewState || isFollowingDesktopPalette())
      return;
    if (!palette) {
      showToast(t('Copy a valid theme code first.'), 'warning');
      return;
    }
    previewPalette(palette);
    showToast(t('Theme preview applied. Save to keep it.'), 'success');
  };
}

export { bindThemePalettes };
