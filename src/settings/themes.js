/** Manage theme choices, custom colour drafts and desktop palette previews. */
import { applyDesktopAppearance } from '../desktop-appearance.js';
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import {
  applyTheme,
  applyAccentTheme,
  applyAccentThemeFromColor,
  applyBackgroundTheme,
  applyBackgroundThemeFromColor,
  getAccentThemes,
  getBackgroundWindowColor,
  setCustomThemes,
  suspendSeasonalColors,
  applyWindowEffects,
} from '../ui-utils.js';
import { showToast, showConfirm } from '../dialogs.js';
import { getNextTabIndex, getTextDirection, syncRovingTabIndex } from '../tab-navigation.js';
import { syncSlidingIndicator } from '../motion.js';
import { isolateLtr, t } from '../i18n.js';
import { syncPersonalizationSectionHeight } from './sections.js';
import { getPreviewValuesFromInputs, getAppearanceFromInputs } from './inputs.js';
import { markSettingsTouched } from './session.js';

const COLOR_TARGETS = {
  accent: 'accent',
  background: 'background',
};

const themesDraft = {
  previewAccent: null,
  pendingAccent: null,
  previewBackground: null,
  pendingBackground: null,
  pendingThemeMode: null,
  activeColorTarget: COLOR_TARGETS.accent,
  pendingCustomColors: [],
  activeCustomManagementThemeId: null,
  hasDraftColorPreview: false,
};

// Theme mode picked in Settings but not saved yet (null = unchanged).

const THEME_MODES = ['auto', 'dark', 'light'];

let themeTooltip = null;

let themeTooltipScrollBound = false;

let isSyncingCustomColorEditor = false;

let lastValidCustomColorHex = '#64B5F6';

let isCustomEditorActive = false;

// The name last written into the custom colour's rename field; a field that still holds it has not
// been edited.
let shownCustomColorName = '';

const CUSTOM_THEME_ID_PREFIX = 'custom-';

const CUSTOM_EDITOR_SCOPE_SELECTOR = [
  '#custom-color-picker',
  '#custom-color-r',
  '#custom-color-g',
  '#custom-color-b',
  '#custom-color-hex',
  '#custom-color-name-input',
  '#save-custom-color-btn',
  '#rename-custom-color-btn',
  '#remove-custom-color-btn',
].join(', ');

function normalizeHexColor(hex) {
  if (!hex || typeof hex !== 'string') return null;
  const normalized = hex.trim().replace('#', '');
  if (![3, 6].includes(normalized.length)) return null;
  if (!/^[0-9a-fA-F]+$/.test(normalized)) return null;
  const sixDigit =
    normalized.length === 3
      ? normalized
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : normalized;
  return `#${sixDigit.toUpperCase()}`;
}

// While the user types, only a complete 6-digit value counts. normalizeHexColor() also expands
// 3-digit shorthand, which would rewrite "#1E8" to "#11EE88" before the rest of "#1E88E5" is typed.
function normalizeFullHexColor(hex) {
  if (typeof hex !== 'string' || !/^#?[0-9a-f]{6}$/i.test(hex.trim())) return null;
  return normalizeHexColor(hex);
}

function hexToRgb(hex) {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  const value = normalized.slice(1);
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  };
}

function clampRgbChannel(value) {
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(255, Math.round(value)));
}

function rgbToHex(r, g, b) {
  const channels = [r, g, b].map((value) => clampRgbChannel(value));
  if (channels.some((channel) => channel === null)) return null;
  const [safeR, safeG, safeB] = channels;
  return `#${safeR.toString(16).padStart(2, '0')}${safeG.toString(16).padStart(2, '0')}${safeB.toString(16).padStart(2, '0')}`.toUpperCase();
}

function buildCustomColorId(seed = '') {
  const cleanedSeed = String(seed || 'color')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toLowerCase();
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${CUSTOM_THEME_ID_PREFIX}${cleanedSeed || 'color'}-${suffix}`;
}

// The default name versions 3.11 to 4.0 stored with a saved colour, in each language they shipped
// (English before 3.11). Colours saved since are stored without a name, so the list never grows;
// it is written out because the packs of the other languages are not loaded, or not installed.
const STORED_DEFAULT_CUSTOM_COLOR_NAMES = [
  'Custom {{color}}',
  'Eigene Farbe {{color}}',
  '{{color}} personalizado',
  '{{color}} personnalisée',
  '{{color}} مخصص',
  'कस्टम {{color}}',
  '自定义 {{color}}',
];

// A saved colour nobody named is stored without a name and shown as "Custom #AB34CD" in the language
// of the day (see localizeTheme in ui-utils). Before, that default was stored in whatever language
// the app was in when the colour was saved, and stayed in it; such a name, in any language, is read
// as no name and leaves the next save without one.
function isDefaultCustomColorName(name, color) {
  const text = typeof name === 'string' ? name.trim() : '';
  return (
    !text ||
    text === t('Custom {{color}}', { color }) ||
    STORED_DEFAULT_CUSTOM_COLOR_NAMES.some(
      (template) => text === template.replace('{{color}}', color)
    )
  );
}

// The rename field shows a name the way the summary line does, with its hex code isolated (see
// getThemeDisplayName); what it holds is read back without those marks. The field allows one more
// character for each mark it shows (fitCustomColorNameLimit), and a name typed or pasted into that
// room after the marks are gone keeps the extra characters, since lowering maxlength does not cut a
// value; the name is held to its own limit here, counted as maxlength counts.
function readCustomColorNameField(input) {
  const name = (input?.value || '').replace(/[\u2066-\u2069]/g, '').trim();
  const limit = Number(input?.dataset?.nameMaxLength);
  if (!Number.isFinite(limit) || limit < 0 || name.length <= limit) return name;
  let kept = '';
  for (const character of name) {
    if (kept.length + character.length > limit) break;
    kept += character;
  }
  return kept.trim();
}

// The marks around a hex code are never saved, but maxlength counts them, so in Arabic a name with
// a hex code stopped taking letters two short of the limit. The field allows one more character for
// each mark it holds. The name's own limit is the maxlength in index.html, noted on the field before
// the first change so that the markup stays the one place it is written.
function fitCustomColorNameLimit(input) {
  input.dataset.nameMaxLength ||= String(input.maxLength);
  const limit = Number(input.dataset.nameMaxLength);
  // A field without a maxlength (-1) takes a name of any length, marks or not.
  if (limit < 0) return;
  const marks = (input.value.match(/[\u2066-\u2069]/g) || []).length;
  input.maxLength = limit + marks;
}

function showCustomColorName(input, theme) {
  input.value = theme ? getThemeDisplayName(theme) : '';
  fitCustomColorNameLimit(input);
  shownCustomColorName = readCustomColorNameField(input);
}

function normalizeCustomColorList(customColors) {
  if (!Array.isArray(customColors)) return [];

  const seenIds = new Set();
  const seenColors = new Set();

  return customColors.reduce((acc, entry, index) => {
    if (!entry || typeof entry !== 'object') return acc;
    const color = normalizeHexColor(entry.color);
    if (!color || seenColors.has(color)) return acc;

    const providedId = typeof entry.id === 'string' ? entry.id.trim() : '';
    let id = providedId || buildCustomColorId(color.slice(1));
    while (!id || seenIds.has(id)) {
      id = buildCustomColorId(`${color.slice(1)}${index}`);
    }

    const createdAt =
      typeof entry.createdAt === 'string' && entry.createdAt.trim()
        ? entry.createdAt
        : new Date().toISOString();
    const updatedAt =
      typeof entry.updatedAt === 'string' && entry.updatedAt.trim() ? entry.updatedAt : createdAt;
    const name = isDefaultCustomColorName(entry.name, color) ? '' : entry.name.trim();

    seenIds.add(id);
    seenColors.add(color);
    acc.push({
      id,
      name,
      color,
      createdAt,
      updatedAt,
    });
    return acc;
  }, []);
}

function getSavedCustomColors() {
  return normalizeCustomColorList(state.CONFIG?.ui?.customColors);
}

function setPendingCustomColorList(customColors) {
  themesDraft.pendingCustomColors = normalizeCustomColorList(customColors);
  setCustomThemes(themesDraft.pendingCustomColors);
}

function getCustomColorsForSave(includePalette = false) {
  return themesDraft.pendingCustomColors
    .filter(
      ({ id, paletteDraft }) =>
        !paletteDraft ||
        (includePalette &&
          (id === themesDraft.pendingAccent || id === themesDraft.pendingBackground))
    )
    .map((color) => ({
      id: color.id,
      name: color.name,
      color: color.color,
      createdAt: color.createdAt,
      updatedAt: color.updatedAt,
    }));
}

function persistCustomColorsImmediately() {
  if (!state.CONFIG) return;

  const customColors = getCustomColorsForSave();
  // The colors stay in place if they cannot be saved: Save and close tries again.
  configStore
    .update(
      { ui: { ...state.CONFIG.ui, customColors } },
      { optimistic: true, rollbackOnFailure: false }
    )
    .catch((error) => {
      log.error('Failed to persist custom colors:', error);
      showToast(
        t('Could not save custom colors. Press Save and close in Settings to try again.'),
        'warning',
        3000
      );
    });
}

// Built-in theme names are English keys in ui-utils; custom color names are the user's own text.
// A hex code in one ("Custom #AB34CD", the name a color is shown with until it is renamed) is
// isolated for display, since in an Arabic sentence its '#' would otherwise land beside the wrong
// end of it. The stored name never holds the marks: the rename field drops them when it is read.
function getThemeDisplayName(theme) {
  if (!theme) return '';
  if (!theme.isCustom) return t(theme.name || '');
  return (theme.name || '').replace(/#[0-9a-f]{6}\b/gi, (hex) => isolateLtr(hex));
}

function getThemeById(themeId) {
  if (!themeId) return null;
  return getAccentThemes().find((theme) => theme.id === themeId) || null;
}

function getCustomColorEditorElements() {
  return {
    picker: document.getElementById('custom-color-picker'),
    rInput: document.getElementById('custom-color-r'),
    gInput: document.getElementById('custom-color-g'),
    bInput: document.getElementById('custom-color-b'),
    hexInput: document.getElementById('custom-color-hex'),
    hexError: document.getElementById('custom-color-hex-error'),
    saveBtn: document.getElementById('save-custom-color-btn'),
    managementRow: document.getElementById('custom-theme-management'),
    nameInput: document.getElementById('custom-color-name-input'),
    renameBtn: document.getElementById('rename-custom-color-btn'),
    removeBtn: document.getElementById('remove-custom-color-btn'),
  };
}

function isElementInsideCustomEditor(element) {
  if (!element || typeof element !== 'object') return false;
  if (typeof element.matches === 'function' && element.matches(CUSTOM_EDITOR_SCOPE_SELECTOR))
    return true;
  return !!element.closest?.(CUSTOM_EDITOR_SCOPE_SELECTOR);
}

// Whether a custom colour field is being used. Re-labelling Settings while it is must not rebuild the
// swatches under a draft. Save stays available throughout: it asks what to do with an unsaved colour
// (handlePendingCustomEditorChangesBeforeSave), and a Save that went disabled the moment a field took
// focus swallowed a quick first click, since the field's blur re-enabled it only after the press.
function setCustomEditorActive(isActive) {
  isCustomEditorActive = isActive;
}

function setCustomColorHexInvalid(invalid) {
  const { hexInput, hexError } = getCustomColorEditorElements();
  if (hexInput) {
    if (invalid) {
      hexInput.setAttribute('aria-invalid', 'true');
    } else {
      hexInput.removeAttribute('aria-invalid');
    }
  }
  hexError?.classList.toggle('hidden', !invalid);
}

/**
 * Write one colour into every editor field.
 * @param {string} hex - The colour to show.
 * @param {Object} [options] - Write behaviour.
 * @param {HTMLInputElement|null} [options.skipField] - A field the user is typing in; rewriting it
 *   would replace their half-typed text with the normalized colour.
 */
function setCustomColorEditorValues(hex, { skipField = null } = {}) {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return;
  const rgb = hexToRgb(normalized);
  if (!rgb) return;

  const { picker, rInput, gInput, bInput, hexInput } = getCustomColorEditorElements();
  const write = (input, value) => {
    if (input && input !== skipField) input.value = value;
  };
  isSyncingCustomColorEditor = true;
  write(picker, normalized.toLowerCase());
  write(rInput, `${rgb.r}`);
  write(gInput, `${rgb.g}`);
  write(bInput, `${rgb.b}`);
  write(hexInput, normalized);
  isSyncingCustomColorEditor = false;
  if (hexInput && hexInput !== skipField) setCustomColorHexInvalid(false);
  lastValidCustomColorHex = normalized;
}

function getCustomColorHexFromChannels() {
  const { rInput, gInput, bInput } = getCustomColorEditorElements();
  const parseChannel = (input) => {
    if (!input) return null;
    const raw = (input.value || '').trim();
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) return null;
    return clampRgbChannel(parsed);
  };

  const r = parseChannel(rInput);
  const g = parseChannel(gInput);
  const b = parseChannel(bInput);
  if (r === null || g === null || b === null) return null;
  return rgbToHex(r, g, b);
}

function getCustomColorHexFromEditor() {
  const { hexInput } = getCustomColorEditorElements();
  return normalizeHexColor(hexInput?.value) || getCustomColorHexFromChannels();
}

function applyCustomColorPreview(hex) {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return;
  themesDraft.hasDraftColorPreview = true;

  if (themesDraft.activeColorTarget === COLOR_TARGETS.background) {
    applyBackgroundThemeFromColor(normalized);
  } else {
    applyAccentThemeFromColor(normalized);
  }
}

function getSelectedThemeForActiveTarget() {
  return getThemeById(getPendingTheme(themesDraft.activeColorTarget));
}

function updateCustomThemeManagementUI(theme = null) {
  const selectedTheme = theme || getSelectedThemeForActiveTarget();
  const isCustomTheme =
    !!selectedTheme?.isCustom &&
    !themesDraft.pendingCustomColors.some(
      (entry) => entry.id === selectedTheme.id && entry.paletteDraft
    );
  const { managementRow, nameInput, renameBtn, removeBtn } = getCustomColorEditorElements();

  if (managementRow) {
    managementRow.classList.toggle('hidden', !isCustomTheme);
  }
  if (renameBtn) renameBtn.disabled = !isCustomTheme;
  if (removeBtn) removeBtn.disabled = !isCustomTheme;

  if (!isCustomTheme) {
    themesDraft.activeCustomManagementThemeId = null;
    if (nameInput) showCustomColorName(nameInput, null);
    return;
  }

  // An untouched name follows the colour and the language, so a default name shown before a language
  // change is not left behind to be compared with, or saved as, the new one. A name the user typed
  // stays until they pick another colour, even after the field loses focus: the swatches are drawn
  // again for a theme mode or a language, and Save still has to ask about it.
  if (nameInput) {
    const isUntouched = readCustomColorNameField(nameInput) === shownCustomColorName;
    if (themesDraft.activeCustomManagementThemeId !== selectedTheme.id || isUntouched) {
      showCustomColorName(nameInput, selectedTheme);
    }
  }
  themesDraft.activeCustomManagementThemeId = selectedTheme.id;
}

function syncCustomColorEditorFromSelectedTheme() {
  const selectedTheme = getSelectedThemeForActiveTarget();
  const selectedHex = normalizeHexColor(selectedTheme?.color);
  if (selectedHex) {
    setCustomColorEditorValues(selectedHex);
  } else {
    setCustomColorEditorValues(lastValidCustomColorHex);
  }
  updateCustomThemeManagementUI(selectedTheme);
}

function selectThemeForActiveTarget(themeId) {
  if (themesDraft.activeColorTarget === COLOR_TARGETS.background) {
    selectBackgroundTheme(themeId, { preview: true });
  } else {
    selectAccentTheme(themeId, { preview: true });
  }
}

function saveCustomColorFromEditor() {
  const { hexInput } = getCustomColorEditorElements();
  // The channel boxes only ever hold the last valid colour, so they must not stand in for a hex
  // value the user typed wrongly; they are the fallback only when the hex field is empty.
  const typedHex = (hexInput?.value || '').trim();
  const color = typedHex ? normalizeHexColor(typedHex) : getCustomColorHexFromChannels();
  if (!color) {
    setCustomColorHexInvalid(true);
    hexInput?.focus();
    showToast(t('Enter a valid color before saving.'), 'warning', 2500);
    return false;
  }

  const existing = themesDraft.pendingCustomColors.find((entry) => entry.color === color);
  if (existing && !existing.paletteDraft) {
    selectThemeForActiveTarget(existing.id);
    renderColorThemeOptions();
    showToast(t('Color already saved. Selected existing custom color.'), 'info', 2200);
    return true;
  }

  // Saving a palette swatch explicitly keeps its ID and promotes only that color.
  const [customColor] = normalizeCustomColorList([{ id: existing?.id, color }]);
  if (existing)
    themesDraft.pendingCustomColors[themesDraft.pendingCustomColors.indexOf(existing)] =
      customColor;
  else themesDraft.pendingCustomColors.push(customColor);
  markSettingsTouched('ui.customColors');
  setCustomThemes(themesDraft.pendingCustomColors);
  persistCustomColorsImmediately();
  selectThemeForActiveTarget(customColor.id);
  renderColorThemeOptions();
  showToast(t('Custom color saved.'), 'success', 2000);
  return true;
}

function renameSelectedCustomColor() {
  const selectedTheme = getSelectedThemeForActiveTarget();
  if (!selectedTheme?.isCustom) return;

  const { nameInput } = getCustomColorEditorElements();
  if (!nameInput) return;

  const nextName = readCustomColorNameField(nameInput);
  if (!nextName) {
    showCustomColorName(nameInput, selectedTheme);
    return;
  }

  markSettingsTouched('ui.customColors');
  themesDraft.pendingCustomColors = themesDraft.pendingCustomColors.map((entry) => {
    if (entry.id !== selectedTheme.id) return entry;
    return {
      ...entry,
      // The default name typed back stays the default, in whatever language comes next.
      name: isDefaultCustomColorName(nextName, entry.color) ? '' : nextName,
      updatedAt: new Date().toISOString(),
    };
  });

  setCustomThemes(themesDraft.pendingCustomColors);
  persistCustomColorsImmediately();
  // The field now holds the saved name, so the swatches drawn next may show it in the language of
  // the day.
  shownCustomColorName = nextName;
  renderColorThemeOptions();
  showToast(t('Custom color renamed.'), 'success', 1800);
}

async function removeSelectedCustomColor() {
  const selectedTheme = getSelectedThemeForActiveTarget();
  if (!selectedTheme?.isCustom) return;

  // Removing saves at once (Cancel in Settings cannot bring the colour back), and the accent or
  // background using it falls back to the default, so a stray click should not do it.
  const confirmed = await showConfirm(
    t('Remove custom color'),
    t('Remove “{{name}}” from your custom colors?', { name: getThemeDisplayName(selectedTheme) }),
    { confirmText: t('Remove'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;

  themesDraft.pendingCustomColors = themesDraft.pendingCustomColors.filter(
    (entry) => entry.id !== selectedTheme.id
  );
  markSettingsTouched('ui.customColors');
  setCustomThemes(themesDraft.pendingCustomColors);
  persistCustomColorsImmediately();

  if (themesDraft.pendingAccent === selectedTheme.id) {
    themesDraft.pendingAccent = resolveThemeId(null);
    applyAccentTheme(themesDraft.pendingAccent);
  }
  if (themesDraft.pendingBackground === selectedTheme.id) {
    themesDraft.pendingBackground = resolveThemeId(null, { preferSlate: true });
    applyBackgroundTheme(themesDraft.pendingBackground);
  }

  renderColorThemeOptions();
  showToast(t('Custom color removed.'), 'success', 1800);
}

function initCustomColorEditor() {
  const { picker, rInput, gInput, bInput, hexInput, saveBtn, nameInput, renameBtn, removeBtn } =
    getCustomColorEditorElements();
  const customEditorControls = [
    picker,
    rInput,
    gInput,
    bInput,
    hexInput,
    nameInput,
    saveBtn,
    renameBtn,
    removeBtn,
  ].filter(Boolean);

  const scheduleUnlockIfOutsideEditor = () => {
    setTimeout(() => {
      if (!isElementInsideCustomEditor(document.activeElement)) {
        setCustomEditorActive(false);
      }
    }, 0);
  };

  customEditorControls.forEach((control) => {
    if (control.dataset.saveLockBound === 'true') return;
    control.addEventListener('focus', () => setCustomEditorActive(true));
    control.addEventListener('blur', scheduleUnlockIfOutsideEditor);
    control.dataset.saveLockBound = 'true';
  });

  if (picker) {
    picker.oninput = () => {
      if (isSyncingCustomColorEditor) return;
      setCustomEditorActive(true);
      const normalized = normalizeHexColor(picker.value);
      if (!normalized) return;
      setCustomColorEditorValues(normalized);
      applyCustomColorPreview(normalized);
    };
  }

  // `event` is absent when blur re-applies the clamped value, so every field is rewritten then.
  const handleRgbInput = (event) => {
    if (isSyncingCustomColorEditor) return;
    setCustomEditorActive(true);
    const color = getCustomColorHexFromChannels();
    if (!color) return;
    setCustomColorEditorValues(color, { skipField: event?.target });
    applyCustomColorPreview(color);
  };

  [rInput, gInput, bInput].forEach((input) => {
    if (!input) return;
    input.oninput = handleRgbInput;
    input.onblur = () => {
      const parsed = Number.parseInt(input.value, 10);
      if (Number.isNaN(parsed)) {
        setCustomColorEditorValues(lastValidCustomColorHex);
        return;
      }
      input.value = `${clampRgbChannel(parsed)}`;
      handleRgbInput();
    };
  });

  if (hexInput) {
    hexInput.oninput = () => {
      if (isSyncingCustomColorEditor) return;
      setCustomColorHexInvalid(false);
      const normalized = normalizeFullHexColor(hexInput.value);
      if (!normalized) return;
      setCustomColorEditorValues(normalized, { skipField: hexInput });
      applyCustomColorPreview(normalized);
    };
    hexInput.onblur = () => {
      if (!hexInput.value.trim()) {
        setCustomColorEditorValues(lastValidCustomColorHex);
        return;
      }
      const normalized = normalizeHexColor(hexInput.value);
      if (!normalized) {
        // Keep what was typed and flag it: reverting here would hide the typo, and Save would then
        // quietly store the previous colour.
        setCustomColorHexInvalid(true);
        return;
      }
      // A shorthand value ("#1E8") was not previewed while typing, so expanding it is the change.
      if (normalized !== lastValidCustomColorHex) applyCustomColorPreview(normalized);
      setCustomColorEditorValues(normalized);
    };
  }

  [rInput, gInput, bInput, hexInput].forEach((input) => {
    if (!input) return;
    input.onkeydown = (event) => {
      // An Enter that commits an IME composition belongs to the IME, not to Save.
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (saveCustomColorFromEditor()) setCustomEditorActive(false);
    };
  });

  if (saveBtn) {
    saveBtn.onclick = () => {
      if (saveCustomColorFromEditor()) setCustomEditorActive(false);
    };
  }

  if (renameBtn) {
    renameBtn.onclick = () => {
      renameSelectedCustomColor();
      setCustomEditorActive(false);
    };
  }

  if (nameInput) {
    nameInput.oninput = () => {
      fitCustomColorNameLimit(nameInput);
      setCustomEditorActive(true);
    };
    nameInput.onkeydown = (event) => {
      // The Enter that commits an input method's candidate is not a request to save the name.
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      renameSelectedCustomColor();
      setCustomEditorActive(false);
    };
  }

  if (removeBtn) {
    removeBtn.onclick = async () => {
      await removeSelectedCustomColor();
      setCustomEditorActive(false);
    };
  }

  setCustomEditorActive(false);
  syncCustomColorEditorFromSelectedTheme();
}

function hasPendingCustomNameEdit() {
  const selectedTheme = getSelectedThemeForActiveTarget();
  if (!selectedTheme?.isCustom) return false;

  const { nameInput } = getCustomColorEditorElements();
  if (!nameInput) return false;

  const pendingName = readCustomColorNameField(nameInput);
  const currentName = (selectedTheme.name || '').trim();
  return !!pendingName && pendingName !== currentName;
}

async function handlePendingCustomEditorChangesBeforeSave() {
  const hasPendingColorDraft = themesDraft.hasDraftColorPreview;
  const hasNameDraft = hasPendingCustomNameEdit();
  if (!hasPendingColorDraft && !hasNameDraft) return true;

  // Three ways out. Escape, a click outside and the Cancel button all mean "go back", the way they
  // do in every dialog: the draft survives and Settings stays open, instead of the draft being thrown
  // away and the whole form saved and closed behind the user's back.
  const choice = await showConfirm(
    t('Unsaved custom color changes'),
    t('You have unsaved custom color edits. Save them before applying settings?'),
    {
      confirmText: t('Save and continue'),
      alternateText: t('Discard color edits'),
      cancelText: t('Keep editing'),
      confirmClass: 'btn-primary',
      confirmFirst: true,
    }
  );

  if (choice === false) return false;
  if (choice === 'alternate') return true;

  if (hasPendingColorDraft) {
    const saved = saveCustomColorFromEditor();
    if (!saved) return false;
  }

  if (hasPendingCustomNameEdit()) {
    renameSelectedCustomColor();
  }

  return true;
}

/**
 * Resolve a valid accent theme id from a candidate, with optional preference for the 'slate' theme.
 *
 * If the provided `themeId` is a known theme id it is returned. If `themeId` is `'sky'`, it maps to
 * the `'original'` theme when available. When `preferSlate` is true the function prefers `'slate'`,
 * then `'original'`, then the first available theme; otherwise it prefers `'original'` then the
 * first available theme. Always falls back to `'original'` if no themes are available.
 * @param {string|undefined|null} themeId - Candidate theme id to validate or resolve.
 * @param {{preferSlate?: boolean}=} options - Resolution options.
 * @param {boolean} [options.preferSlate=false] - When true prefer the `slate` theme over `original`.
 * @return {string} The resolved valid theme id.
 */
function resolveThemeId(themeId, { preferSlate = false } = {}) {
  const themes = getAccentThemes();
  const validIds = new Set(themes.map((theme) => theme.id));
  if (themeId && validIds.has(themeId)) return themeId;
  if (themeId === 'sky') {
    const original = themes.find((theme) => theme.id === 'original')?.id;
    if (original) return original;
  }
  if (preferSlate) {
    return (
      themes.find((theme) => theme.id === 'slate')?.id ||
      themes.find((theme) => theme.id === 'original')?.id ||
      themes[0]?.id ||
      'original'
    );
  }
  return themes.find((theme) => theme.id === 'original')?.id || themes[0]?.id || 'original';
}

/**
 * Get the current accent theme id from the configuration or a resolved default.
 * @returns {string} The configured accent theme id, or the resolved fallback theme id.
 */
function getCurrentAccentTheme() {
  const fallback = resolveThemeId(null);
  return state.CONFIG?.ui?.accent || fallback;
}

/**
 * Determine the current background theme ID, falling back to a preferred default.
 * @returns {string} The background theme id from configuration, or a resolved default if not set.
 */
function getCurrentBackgroundTheme() {
  const fallback = resolveThemeId(null, { preferSlate: true });
  return state.CONFIG?.ui?.background || fallback;
}

/**
 * Get the currently pending theme id for the specified color target, or the active theme id if none is pending.
 * @param {string} target - Color target, either COLOR_TARGETS.accent or COLOR_TARGETS.background.
 * @returns {string} The pending theme id for the target, or the current theme id if no pending selection exists.
 */
function getPendingTheme(target) {
  if (target === COLOR_TARGETS.background) {
    return themesDraft.pendingBackground || getCurrentBackgroundTheme();
  }
  return themesDraft.pendingAccent || getCurrentAccentTheme();
}

/**
 * Selects an accent theme as the pending choice and updates the UI accordingly.
 *
 * Sets the pending accent theme to the resolved theme for `accentKey`, optionally applies it as a live preview, and refreshes theme selection visuals and the summary text.
 *
 * @param {string} accentKey - Identifier or key of the accent theme to select.
 * @param {{preview?: boolean}} [options] - Selection options.
 * @param {boolean} [options.preview=true] - If `true`, apply the selected accent immediately as a live preview.
 */
function selectAccentTheme(accentKey, { preview = true } = {}) {
  const resolvedAccent = resolveThemeId(accentKey);
  // Picking the accent already chosen is not an edit, and must not pin it over a sync.
  if (preview && resolvedAccent !== getPendingTheme(COLOR_TARGETS.accent)) {
    markSettingsTouched('ui.accent');
  }
  themesDraft.pendingAccent = resolvedAccent;
  themesDraft.hasDraftColorPreview = false;
  if (preview) {
    // Show the pick even while a holiday's colours are on.
    suspendSeasonalColors(true);
    applyAccentTheme(resolvedAccent);
  }
  if (themesDraft.activeColorTarget === COLOR_TARGETS.accent) {
    updateThemeSelectionUI();
    syncCustomColorEditorFromSelectedTheme();
  }
  updateThemeSummary();
}

/**
 * Selects a background color theme and updates the pending state and UI.
 *
 * Sets the pending background theme, optionally applies it as a live preview, and refreshes
 * the theme selection UI and summary text.
 *
 * @param {string} backgroundKey - The identifier of the background theme to select.
 * @param {Object} [options] - Optional settings.
 * @param {boolean} [options.preview=true] - If true, apply the selected background as a live preview.
 */
function selectBackgroundTheme(backgroundKey, { preview = true } = {}) {
  const resolvedBackground = resolveThemeId(backgroundKey, { preferSlate: true });
  if (preview && resolvedBackground !== getPendingTheme(COLOR_TARGETS.background)) {
    markSettingsTouched('ui.background');
  }
  themesDraft.pendingBackground = resolvedBackground;
  themesDraft.hasDraftColorPreview = false;
  if (preview) {
    suspendSeasonalColors(true);
    applyBackgroundTheme(resolvedBackground);
  }
  if (themesDraft.activeColorTarget === COLOR_TARGETS.background) {
    updateThemeSelectionUI();
    syncCustomColorEditorFromSelectedTheme();
  }
  updateThemeSummary();
}

/**
 * Update the visual selection and ARIA state of theme option buttons to match the pending theme for the active color target.
 *
 * Finds elements with the `color-theme-option` class and toggles their `selected` class and `aria-checked` attribute based on the currently pending theme.
 */
function updateThemeSelectionUI() {
  const selectedTheme = getPendingTheme(themesDraft.activeColorTarget);
  const options = document.querySelectorAll('.color-theme-option');
  options.forEach((option) => {
    const isSelected = option.dataset.theme === selectedTheme;
    option.classList.toggle('selected', isSelected);
    option.setAttribute('aria-checked', isSelected ? 'true' : 'false');
  });
  // One Tab stop for the group: the chosen swatch, or the first when the choice is not listed.
  syncRovingTabIndex(
    options,
    [...options].find((option) => option.dataset.theme === selectedTheme)
  );
}

function updateColorTargetUI() {
  const select = document.getElementById('color-target-select');
  if (select) select.value = themesDraft.activeColorTarget;

  document.querySelectorAll('.color-target-option').forEach((option) => {
    const isActive = option.dataset.colorTarget === themesDraft.activeColorTarget;
    option.classList.toggle('active', isActive);
    option.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });
}

/**
 * Update the theme options label to indicate whether Accent or Background colors are active.
 *
 * Sets the element with id "theme-options-label" to "Color Options (Accent)" or
 * "Color Options (Background)" based on the current active color target. Does nothing if the label element is not present.
 */
function updateThemeOptionsLabel() {
  const label = document.getElementById('theme-options-label');
  if (!label) return;
  label.textContent =
    themesDraft.activeColorTarget === COLOR_TARGETS.background
      ? t('Background colors')
      : t('Accent colors');
}

/**
 * Update the visible summary text to show the current accent and background theme names.
 *
 * Looks up the pending accent and background theme ids, uses their display names when available,
 * and sets the textContent of the element with id "theme-current-selection". If a theme id
 * cannot be resolved, the name "Custom" is used as a fallback.
 */
function updateThemeSummary() {
  const summary = document.getElementById('theme-current-selection');
  if (!summary) return;
  const themes = getAccentThemes();
  const accentTheme = themes.find((theme) => theme.id === getPendingTheme(COLOR_TARGETS.accent));
  const backgroundTheme = themes.find(
    (theme) => theme.id === getPendingTheme(COLOR_TARGETS.background)
  );
  summary.textContent = t('Accent: {{accent}} • Background: {{background}}', {
    accent: accentTheme ? getThemeDisplayName(accentTheme) : t('Custom'),
    background: backgroundTheme ? getThemeDisplayName(backgroundTheme) : t('Custom'),
  });
}

/**
 * Set which color target (accent or background) is active for the theme options UI.
 * @param {string} target - Desired color target; expected values are `"accent"` or `"background"`. Any other value selects `"accent"`.
 */
function setActiveColorTarget(target) {
  themesDraft.activeColorTarget =
    target === COLOR_TARGETS.background ? COLOR_TARGETS.background : COLOR_TARGETS.accent;
  themesDraft.hasDraftColorPreview = false;
  updateColorTargetUI();
  renderColorThemeOptions();
}

/**
 * Create and initialize the theme tooltip flyout and return its DOM element.
 *
 * If the tooltip already exists this returns the existing element. When first created,
 * the tooltip is appended to document.body and a scroll listener is bound to the
 * settings modal body to hide the tooltip on scroll.
 *
 * @returns {HTMLElement} The tooltip DOM element used for theme previews.
 */
function ensureThemeTooltip() {
  if (themeTooltip) return themeTooltip;
  const tooltip = document.createElement('div');
  tooltip.id = 'theme-tooltip-flyout';
  tooltip.className = 'theme-tooltip-flyout';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.innerHTML = `
    <span class="theme-tooltip-name"></span>
    <span class="theme-tooltip-note"></span>
  `;
  document.body.appendChild(tooltip);
  themeTooltip = tooltip;

  if (!themeTooltipScrollBound) {
    const modalBody = document.querySelector('#settings-modal .modal-body');
    if (modalBody) {
      modalBody.addEventListener('scroll', hideThemeTooltip, { passive: true });
      themeTooltipScrollBound = true;
    }
  }

  return tooltip;
}

/**
 * Position the theme tooltip relative to a target element.
 *
 * The tooltip sits under the whole swatch grid (above it when the window has no room below), not
 * beside the one swatch: centred over a swatch it hid the swatches being compared, and over the
 * first column it spilled across the icon rail. It stays inside the settings page, the arrow keeps
 * pointing at the swatch, and the chosen placement is recorded in `dataset.placement`.
 * @param {Element} target - The DOM element to anchor the tooltip to.
 */
function positionThemeTooltip(target) {
  if (!themeTooltip || !target) return;
  const rect = target.getBoundingClientRect();
  const grid = (target.closest('.accent-theme-grid') || target).getBoundingClientRect();
  const page = (
    document.querySelector('#settings-modal .modal-body') || document.body
  ).getBoundingClientRect();
  const tooltipRect = themeTooltip.getBoundingClientRect();
  const padding = 12;
  const below = grid.bottom + 12;
  const placeAbove = below + tooltipRect.height > window.innerHeight - padding;
  const top = placeAbove ? grid.top - tooltipRect.height - 12 : below;
  const minLeft = Math.max(padding, page.left + padding);
  const maxLeft = Math.min(window.innerWidth, page.right) - tooltipRect.width - padding;
  const centred = rect.left + rect.width / 2 - tooltipRect.width / 2;
  const left = Math.max(minLeft, Math.min(centred, maxLeft));
  const arrowX = rect.left + rect.width / 2 - left;
  themeTooltip.style.top = `${top}px`;
  themeTooltip.style.left = `${left}px`;
  themeTooltip.style.setProperty(
    '--tooltip-arrow-x',
    `${Math.max(16, Math.min(arrowX, tooltipRect.width - 16))}px`
  );
  themeTooltip.dataset.placement = placeAbove ? 'top' : 'bottom';
}

/**
 * Display the theme tooltip populated with the given title and note.
 *
 * If a target element is provided, the tooltip will copy its `--swatch` and
 * `--swatch-rgb` CSS custom properties when present and will be positioned
 * relative to the target.
 *
 * @param {HTMLElement|null} target - Element the tooltip should reference/anchor to, or `null` to show without swatch/anchor.
 * @param {string} name - Title text to display in the tooltip.
 * @param {string} note - Supplemental note text to display in the tooltip.
 */
function showThemeTooltip(target, name, note) {
  const tooltip = ensureThemeTooltip();
  const nameEl = tooltip.querySelector('.theme-tooltip-name');
  const noteEl = tooltip.querySelector('.theme-tooltip-note');
  if (nameEl) nameEl.textContent = name;
  if (noteEl) noteEl.textContent = note;
  if (target) {
    const computed = window.getComputedStyle(target);
    const swatch = computed.getPropertyValue('--swatch').trim();
    const swatchRgb = computed.getPropertyValue('--swatch-rgb').trim();
    if (swatch) {
      tooltip.style.setProperty('--swatch', swatch);
    }
    if (swatchRgb) {
      tooltip.style.setProperty('--swatch-rgb', swatchRgb);
    }
  }
  tooltip.classList.add('visible');
  tooltip.setAttribute('aria-hidden', 'false');
  positionThemeTooltip(target);
}

/**
 * Hide the theme tooltip and update its accessibility state.
 *
 * If a tooltip exists, it will be hidden from view and marked with `aria-hidden="true"` for assistive technologies.
 */
function hideThemeTooltip() {
  if (!themeTooltip) return;
  themeTooltip.classList.remove('visible');
  themeTooltip.setAttribute('aria-hidden', 'true');
}

/**
 * Apply the pending background theme if present, otherwise apply the currently selected background theme.
 */
function refreshBackgroundTheme() {
  applyBackgroundTheme(themesDraft.pendingBackground || getCurrentBackgroundTheme());
}

/**
 * Render interactive color theme option buttons for the currently active color target.
 *
 * Clears and populates the #theme-options container with a button for each available theme.
 * Each option includes a visual swatch, appropriate ARIA attributes, and event listeners to:
 * - apply the theme as a pending preview when clicked,
 * - show and position a tooltip on hover/focus/mousemove,
 * - hide the tooltip on blur/leave.
 *
 * Does nothing if the theme options container is not present in the DOM. Updates the theme
 * options label and the summary text after rendering.
 */
function renderColorThemeOptions() {
  const container = document.getElementById('theme-options');
  if (!container) return;

  container.innerHTML = '';
  const themes = getAccentThemes();
  const selectedTheme = getPendingTheme(themesDraft.activeColorTarget);

  themes.forEach((theme) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'theme-option color-theme-option';
    option.dataset.theme = theme.id;
    option.dataset.customTheme = theme.isCustom ? 'true' : 'false';
    const isOriginalTheme = theme.id === 'original';
    const isBackgroundTarget = themesDraft.activeColorTarget === COLOR_TARGETS.background;
    const tooltipName = getThemeDisplayName(theme);
    const tooltipDescription = isOriginalTheme
      ? isBackgroundTarget
        ? t('Original base (no tint)')
        : t('Original accent blue')
      : theme.isCustom
        ? t('Saved custom color')
        : theme.description
          ? t(theme.description)
          : t('Theme color');
    option.setAttribute('role', 'radio');
    option.setAttribute('aria-label', `${tooltipName}. ${tooltipDescription}`);
    option.setAttribute('aria-checked', theme.id === selectedTheme ? 'true' : 'false');
    if (theme.id === selectedTheme) {
      option.classList.add('selected');
    }

    if (isBackgroundTarget) {
      // A background swatch is the window the choice gives (the colour mixed in lightly, in the
      // theme that is showing), with the choice itself as a dot, so the picker does not promise
      // a full-strength colour. The untinted base has no dot, and is the window colour itself.
      const windowColor =
        getBackgroundWindowColor(isOriginalTheme ? null : theme.color) ??
        getBackgroundWindowColor();
      const windowRgb = hexToRgb(windowColor);
      option.dataset.backgroundSwatch = isOriginalTheme ? 'base' : 'tinted';
      option.style.setProperty('--swatch-window', windowColor);
      option.style.setProperty(
        '--swatch',
        isOriginalTheme ? windowColor : theme.color || windowColor
      );
      if (isOriginalTheme && windowRgb) {
        option.style.setProperty('--swatch-rgb', `${windowRgb.r}, ${windowRgb.g}, ${windowRgb.b}`);
      } else if (theme.rgb) {
        option.style.setProperty('--swatch-rgb', theme.rgb);
      }
    } else {
      if (theme.color) {
        option.style.setProperty('--swatch', theme.color);
      }
      if (theme.rgb) {
        option.style.setProperty('--swatch-rgb', theme.rgb);
      }
    }

    const swatch = document.createElement('span');
    swatch.className = 'accent-theme-swatch';
    option.appendChild(swatch);

    option.addEventListener('click', () => {
      if (themesDraft.activeColorTarget === COLOR_TARGETS.background) {
        selectBackgroundTheme(theme.id, { preview: true });
      } else {
        selectAccentTheme(theme.id, { preview: true });
      }
    });
    // A radio group answers the arrow keys, Home and End by choosing and focusing the neighbour; the
    // pair of arrows for each direction means the grid works whichever way the eye reads it.
    option.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const swatches = [...container.querySelectorAll('.color-theme-option')];
      const next =
        swatches[
          getNextTabIndex(swatches.indexOf(option), swatches.length, event.key, {
            direction: getTextDirection(container),
            orientation: 'both',
          })
        ];
      if (!next) return;
      event.preventDefault();
      next.focus({ preventScroll: true });
      next.click();
    });
    option.addEventListener('mouseenter', () => {
      showThemeTooltip(option, tooltipName, tooltipDescription);
    });
    option.addEventListener('mouseleave', hideThemeTooltip);
    option.addEventListener('focus', () => {
      showThemeTooltip(option, tooltipName, tooltipDescription);
    });
    option.addEventListener('blur', hideThemeTooltip);
    option.addEventListener('mousemove', () => {
      positionThemeTooltip(option);
    });

    container.appendChild(option);
  });

  updateThemeSelectionUI();
  updateThemeOptionsLabel();
  updateThemeSummary();
  syncCustomColorEditorFromSelectedTheme();
  syncPersonalizationSectionHeight(document.getElementById('color-themes-section'));
}

function normalizeThemeMode(mode) {
  return THEME_MODES.includes(mode) ? mode : 'auto';
}

function getSavedThemeMode() {
  return normalizeThemeMode(state.CONFIG?.ui?.theme);
}

function isFollowingDesktopPalette() {
  const followOmarchy = document.getElementById('follow-omarchy');
  return !!followOmarchy && !followOmarchy.disabled && followOmarchy.checked;
}

function updateThemeModeControl(ui = getAppearanceFromInputs()) {
  const control = document.getElementById('theme-mode-control');
  if (!control) return;
  // High contrast forces Dark even over a followed desktop palette. Keep the underlying choice
  // in pendingThemeMode/config so disabling the override restores it instead of saving Dark.
  const highContrast = !!ui.highContrast;
  const followingPalette = isFollowingDesktopPalette();
  const locked = highContrast || followingPalette;
  const paletteMode = state.CONFIG?.desktopAppearance?.mode;
  const mode = highContrast
    ? 'dark'
    : followingPalette && THEME_MODES.includes(paletteMode)
      ? paletteMode
      : themesDraft.pendingThemeMode || getSavedThemeMode();
  const note = document.getElementById('theme-mode-contrast-note');
  if (note) note.hidden = !highContrast;
  if (highContrast) control.setAttribute('aria-describedby', 'theme-mode-contrast-note');
  else control.removeAttribute('aria-describedby');
  control.classList.toggle('is-disabled', locked);
  control.querySelectorAll('[data-theme-mode]').forEach((option) => {
    const selected = option.dataset.themeMode === mode;
    option.classList.toggle('active', selected);
    option.setAttribute('aria-checked', selected ? 'true' : 'false');
    option.tabIndex = selected ? 0 : -1;
    option.disabled = locked;
  });
  syncSlidingIndicator(control, control.querySelector('.segmented-option.active'));
}

/**
 * Preview a theme mode live. Accent, background and glass tints are derived per mode, so they
 * are re-applied too; nothing is saved until Save.
 * @param {string} mode - 'auto', 'dark' or 'light'.
 */
function previewThemeMode(mode) {
  if (isFollowingDesktopPalette() || getAppearanceFromInputs().highContrast) return;
  const nextMode = normalizeThemeMode(mode);
  if (nextMode !== (themesDraft.pendingThemeMode || getSavedThemeMode()))
    markSettingsTouched('ui.theme');
  themesDraft.pendingThemeMode = nextMode;
  applyTheme(themesDraft.pendingThemeMode);
  applyAccentTheme(themesDraft.pendingAccent || getCurrentAccentTheme());
  refreshBackgroundTheme();
  const values = getPreviewValuesFromInputs();
  applyWindowEffects(values || state.CONFIG || {});
  updateThemeModeControl();
  // The background swatches are drawn in the theme that is showing.
  if (themesDraft.activeColorTarget === COLOR_TARGETS.background) renderColorThemeOptions();
}

function restoreSavedThemeMode() {
  if (!themesDraft.pendingThemeMode) return;
  const changed = themesDraft.pendingThemeMode !== getSavedThemeMode();
  themesDraft.pendingThemeMode = null;
  if (!changed) return;
  applyTheme(getSavedThemeMode());
  applyAccentTheme(state.CONFIG?.ui?.accent || getCurrentAccentTheme());
  applyBackgroundTheme(state.CONFIG?.ui?.background || getCurrentBackgroundTheme());
  applyDesktopAppearance(state.CONFIG || {});
  applyWindowEffects(state.CONFIG || {});
  if (themesDraft.activeColorTarget === COLOR_TARGETS.background) renderColorThemeOptions();
}

function initThemeModeControl() {
  const control = document.getElementById('theme-mode-control');
  if (!control) return;
  themesDraft.pendingThemeMode = null;
  const options = [...control.querySelectorAll('[data-theme-mode]')];
  options.forEach((option, index) => {
    option.onclick = () => previewThemeMode(option.dataset.themeMode);
    option.onkeydown = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      // The segments run right to left in Arabic, so the arrow that points at a neighbour has to
      // move there; getNextTabIndex swaps the pair in right-to-left text.
      const next =
        options[
          getNextTabIndex(index, options.length, event.key, {
            direction: getTextDirection(control),
            orientation: 'both',
          })
        ];
      if (!next) return;
      event.preventDefault();
      previewThemeMode(next.dataset.themeMode);
      next.focus();
    };
  });
  const followOmarchy = document.getElementById('follow-omarchy');
  if (followOmarchy && !followOmarchy.dataset.themeModeBound) {
    followOmarchy.dataset.themeModeBound = 'true';
    followOmarchy.addEventListener('change', previewFollowOmarchy);
  }
  updateThemeModeControl();
  updateColorsFollowState();
}

// Set once the Follow Omarchy switch has been used, so closing Settings puts the saved look back.
let followOmarchyPreviewed = false;

/**
 * While the Omarchy palette is followed it decides the accent, the background and the mode, and
 * Save would only have them overwritten again. The colour controls show that instead of looking
 * live: dimmed, out of the tab order, with a note.
 */
function updateColorsFollowState() {
  const group = document.getElementById('colors-group');
  if (!group) return;
  const following = isFollowingDesktopPalette();
  group.classList.toggle('is-following-palette', following);
  const body = group.querySelector('.settings-group-body');
  if (body) body.inert = following;
  const note = document.getElementById('colors-follow-note');
  if (note) note.hidden = !following;
}

/**
 * Show the Follow Omarchy switch's effect at once, like every other appearance control: the
 * palette when it is turned on, your own mode, accent and background when it is turned off.
 * Nothing is saved until Save, and closing Settings puts the saved look back.
 */
function previewFollowOmarchy() {
  updateThemeModeControl();
  updateColorsFollowState();
  followOmarchyPreviewed = true;
  const following = isFollowingDesktopPalette();
  const config = { ...state.CONFIG, ui: { ...state.CONFIG?.ui, followOmarchy: following } };
  if (!following) {
    applyTheme(themesDraft.pendingThemeMode || getSavedThemeMode());
    applyAccentTheme(themesDraft.pendingAccent || getCurrentAccentTheme());
    refreshBackgroundTheme();
  }
  applyDesktopAppearance(config);
  applyWindowEffects(getPreviewValuesFromInputs() || config);
}

function restoreFollowOmarchyPreview() {
  if (!followOmarchyPreviewed) return;
  followOmarchyPreviewed = false;
  applyTheme(getSavedThemeMode());
  applyAccentTheme(state.CONFIG?.ui?.accent || getCurrentAccentTheme());
  applyBackgroundTheme(state.CONFIG?.ui?.background || getCurrentBackgroundTheme());
  applyDesktopAppearance(state.CONFIG || {});
  applyWindowEffects(state.CONFIG || {});
}

/**
 * Initialize the "color-target-select" dropdown and bind its change handler to update the active color target.
 *
 * Sets the select's value to the current activeColorTarget and calls setActiveColorTarget when the user changes selection.
 */
function initColorTargetSelect() {
  const select = document.getElementById('color-target-select');
  if (select) {
    select.value = themesDraft.activeColorTarget;
    select.onchange = (e) => {
      setActiveColorTarget(e.target.value);
    };
  }

  document.querySelectorAll('.color-target-option').forEach((option) => {
    option.onclick = () => {
      setActiveColorTarget(option.dataset.colorTarget);
    };
    option.onkeydown = (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const nextTarget =
        themesDraft.activeColorTarget === COLOR_TARGETS.accent
          ? COLOR_TARGETS.background
          : COLOR_TARGETS.accent;
      setActiveColorTarget(nextTarget);
      document.querySelector(`.color-target-option[data-color-target="${nextTarget}"]`)?.focus();
    };
  });

  updateColorTargetUI();
}

export {
  themesDraft,
  COLOR_TARGETS,
  isCustomEditorActive,
  normalizeHexColor,
  normalizeCustomColorList,
  getSavedCustomColors,
  setPendingCustomColorList,
  getCustomColorsForSave,
  setCustomEditorActive,
  getCustomColorHexFromEditor,
  applyCustomColorPreview,
  initCustomColorEditor,
  handlePendingCustomEditorChangesBeforeSave,
  getCurrentAccentTheme,
  getCurrentBackgroundTheme,
  getPendingTheme,
  selectAccentTheme,
  selectBackgroundTheme,
  updateThemeOptionsLabel,
  updateThemeSummary,
  hideThemeTooltip,
  refreshBackgroundTheme,
  renderColorThemeOptions,
  normalizeThemeMode,
  getSavedThemeMode,
  isFollowingDesktopPalette,
  updateThemeModeControl,
  restoreSavedThemeMode,
  initThemeModeControl,
  updateColorsFollowState,
  restoreFollowOmarchyPreview,
  initColorTargetSelect,
};
