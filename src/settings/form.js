/** Coordinate Settings open, save and cancel with the latest synced configuration. */
import { createPageRuleEditor } from '../page-rule-editor.js';
import { renderServerSettings } from '../server-controls.js';
import { bindSupportDevelopmentUi } from '../support-development.js';
import { applyDesktopAppearance } from '../desktop-appearance.js';
import { initializeSettingsSearch } from '../settings-search.js';
import { renderLocalDiscovery } from '../local-discovery.js';
import { initializeSettingsFiles } from '../settings-files-ui.js';
import { createWindowDisplaySettings, configureDockControl } from '../window-display-settings.js';
import { clearFieldErrors, showFieldError } from '../field-errors.js';
import { linkSettingsHelpText } from '../settings-help-links.js';
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import settingsFields from '@hadw/renderer/settings-fields.cjs';
import websocket from '../websocket.js';
import {
  applyTheme,
  applyAccentTheme,
  applyBackgroundTheme,
  setCustomThemes,
  applyUiPreferences,
  suspendSeasonalColors,
  applyWindowEffects,
} from '../ui-utils.js';
import {
  openDialog,
  closeDialog,
  disableControlsKeepingFocus,
  showToast,
  showConfirm,
} from '../dialogs.js';
import { cleanupHotkeyEventListeners } from '../hotkeys.js';
import { syncSlidingIndicator } from '../motion.js';
import { PRIMARY_CARD_DEFAULTS } from '../primary-cards.js';
import { formatNumber, getLocaleState, t } from '../i18n.js';
import { isPlaceholderOrEmptyToken, normalizeBaseUrl } from '../connection.js';
import {
  windowEffectsDraft,
  updateOpacityReadout,
  cancelPreviewWindowEffects,
  previewAlwaysOnTop,
  savedWindowEffects,
  restorePreviewWindowEffects,
} from './window-effects.js';
import {
  themesDraft,
  COLOR_TARGETS,
  isCustomEditorActive,
  getSavedCustomColors,
  setPendingCustomColorList,
  getCustomColorsForSave,
  setCustomEditorActive,
  initCustomColorEditor,
  handlePendingCustomEditorChangesBeforeSave,
  getCurrentAccentTheme,
  getCurrentBackgroundTheme,
  selectAccentTheme,
  selectBackgroundTheme,
  updateThemeOptionsLabel,
  updateThemeSummary,
  hideThemeTooltip,
  renderColorThemeOptions,
  normalizeThemeMode,
  updateThemeModeControl,
  restoreSavedThemeMode,
  initThemeModeControl,
  updateColorsFollowState,
  restoreFollowOmarchyPreview,
  initColorTargetSelect,
} from './themes.js';
import {
  cardsDraft,
  getPendingPrimaryCards,
  updatePrimaryCardSummary,
  primaryCardSearchTimer,
  renderPrimaryCardsEntityList,
  getPendingEnergyCard,
  setPendingPrimaryCards,
  initPrimaryCardsUI,
  draftRightNowHiddenEntities,
  renderRightNowHiddenEntitiesSettings,
} from './cards.js';
import {
  iconsDraft,
  customEntityIconSearchTimer,
  getSavedCustomEntityIcons,
  setPendingCustomEntityIcons,
  getPendingCustomEntityIconsForSave,
  updateCustomEntityIconSummary,
  closeCustomEntityIconPicker,
  renderCustomEntityIconsList,
  initCustomEntityIconsUI,
} from './icons.js';
import { sessionDraft, isSettingsModalOpen, markSettingsTouched } from './session.js';
import {
  profileSyncStatusCache,
  PROFILE_SYNC_MIN_PASSPHRASE_LENGTH,
  normalizeProfileSyncScope,
  deriveProfileSyncFolderPath,
  buildProfileSyncFilePathFromFolder,
  ensureProfileSyncConfig,
  updateProfileSyncStatusUi,
  refreshProfileSyncStatusUi,
  readProfileSyncScopeFromForm,
  setProfileSyncFolderField,
  applyProfileSyncConfigToForm,
  applyConfigFromProfileSync,
  renderProfileSyncBackups,
  refreshProfileSyncBackups,
  bindProfileSyncSettingsUi,
  showProfileSyncFieldError,
  showProfileSyncAttention,
} from './profile-sync.js';
import {
  hydratedPersonalizationSections,
  syncSegmentedIndicators,
  initColorThemeSectionToggle,
  refreshPersonalizationSectionHeights,
} from './sections.js';
import {
  syncFrostedGlassAvailability,
  syncWeatherEffectsAvailability,
  syncLayerModeSwitchReasons,
  syncPinNameAlignDefault,
  syncSeasonalControls,
  labelUiScaleOptions,
  bindAppearanceSettingsUi,
} from './appearance.js';
import {
  getAvailableWeatherEntities,
  populateWeatherEntitySelect,
  syncRowSelectTitle,
  syncRowSelectTitles,
  renderHideOnBlurText,
  populateMediaPlayerSelect,
} from './general.js';
import { ensureCustomEntityIconChoicesLoaded } from './icon-search.js';
import {
  inputsDraft,
  opacityToSliderValue,
  sliderValueToOpacity,
  readSettingControls,
  getAppearanceFromInputs,
} from './inputs.js';
import { bindThemePalettes } from './palettes.js';
import {
  validateHomeAssistantUrl,
  setSettingsConnectionTestStatus,
  setSettingsConnectionTestBusy,
  getLiveConnectionState,
  updateHomeAssistantAuthUi,
  bindHomeAssistantOAuthUi,
  bindConnectionTestUi,
  refreshSecureStorageNotice,
} from './connection.js';
import {
  CLOUD_SYNC_PROVIDER,
  cloudSyncDraft,
  updateProfileSyncProviderRows,
  refreshCloudSyncAccount,
} from './cloud-sync.js';
import {
  updateLanguageSummaryText,
  syncLanguageSelectOptions,
  renderLanguagePackList,
  refreshLanguagePackListInBackground,
  bindLanguageSettingsUi,
} from './language.js';
import { renderAlertsListInline, relabelAlertAdvancedOptions } from './alerts.js';
import {
  isCapturingPopupHotkey,
  renderFrostedGlassHelp,
  relocalizePopupHotkeyText,
  initializePopupHotkey,
  stopCapturingPopupHotkey,
  refreshDesktopIntegration,
} from './hotkeys.js';

// The Start at login state shown when Settings opened, so Save only writes a real change.
let loadedStartAtLogin = null;

function refreshRestoredDashboardSettings() {
  const modal = document.getElementById('settings-modal');
  if (!modal || modal.classList.contains('hidden') || modal.style.display === 'none') return;
  resetPageRuleEditor();
  setPendingCustomEntityIcons(getSavedCustomEntityIcons());
  iconsDraft.customEntityIconPickerQueryByEntityId = {};
  iconsDraft.lastCustomEntityIconAction = null;
  if (hydratedPersonalizationSections.has('custom-entity-icons-section')) {
    renderCustomEntityIconsList();
  } else {
    updateCustomEntityIconSummary();
  }
}

/**
 * Takes in a config that changed outside the form (a sync pull, a restored backup, an
 * import) while Settings is open. The form, the pending colours and the window-effect
 * preview all describe the old config, so Cancel would put the old look back and Save
 * would write the stale values over the new ones. Reopening rebuilds them from the new
 * config, at the cost of any edits not yet saved, which the return value reports.
 *
 * @returns {Promise<boolean>} whether unsaved edits were discarded
 */
async function reopenSettingsWithConfig(nextConfig) {
  const discardedEdits = sessionDraft.settingsTouchedKeys.size > 0;
  const hooks = sessionDraft.settingsUiHooks;
  // Closing restores the window effects Settings opened with; after this change those are
  // the new ones, which the main process has already applied natively.
  if (windowEffectsDraft.previewState)
    windowEffectsDraft.previewState = savedWindowEffects(nextConfig);
  closeSettings();
  applyConfigFromProfileSync(nextConfig);
  hooks?.renderActiveTab?.();
  await openSettings(hooks);
  return discardedEdits;
}

let pageRuleEditor;

function resetPageRuleEditor() {
  pageRuleEditor?.dispose();
  pageRuleEditor = createPageRuleEditor(
    document.getElementById('page-rule-editor'),
    state.CONFIG,
    state.STATES,
    () => markSettingsTouched('pageRules')
  );
}

function renderUpdateButtonLabels() {
  // The check button's label lives in a span the update UI owns, so it is translated here rather
  // than with data-i18n. The install button's depends on the update (Install, Download, Download
  // Portable) and is drawn with the status line. One spelling for both: the ui module and this one
  // used different cases, and the label changed case after a language change.
  const checkUpdatesText = document.getElementById('check-updates-text');
  if (checkUpdatesText) checkUpdatesText.textContent = t('Check for updates');
}

function getSettingsLocaleSignature() {
  const { activeLocale, usingEnglishFallback, messages } = getLocaleState();
  return `${activeLocale}|${!!usingEnglishFallback}|${Object.keys(messages || {}).length}`;
}

// A pairing in progress shows its own status line; leave it until the attempt finishes.
function updateHomeAssistantAuthStatusText() {
  const connectButton = document.getElementById('connect-ha-oauth-btn');
  if (connectButton?.getAttribute('aria-busy') === 'true') return;
  updateHomeAssistantAuthUi();
}

let settingsLocaleSignature = '';

let settingsLocaleObserver = null;

/**
 * Re-render the Settings text that JavaScript writes (status lines, summaries, pickers, labels)
 * after the interface language changes while Settings is open. translateDocument() only covers
 * data-i18n markup. Pending edits, selections and the custom color draft are left untouched.
 */
function relocalizeOpenSettings({ force = false } = {}) {
  if (!isSettingsModalOpen()) return;
  const signature = getSettingsLocaleSignature();
  if (!force && signature === settingsLocaleSignature) return;
  settingsLocaleSignature = signature;
  try {
    windowDisplaySettings?.relocalize();
    updateHomeAssistantAuthStatusText();
    const weatherSelect = document.getElementById('weather-entity-select');
    const pendingWeather = weatherSelect?.value;
    populateWeatherEntitySelect();
    if (
      weatherSelect &&
      Array.from(weatherSelect.options).some((option) => option.value === pendingWeather)
    ) {
      weatherSelect.value = pendingWeather;
    }
    syncLayerModeSwitchReasons();
    syncLanguageSelectOptions();
    renderLanguagePackList();
    updateLanguageSummaryText();
    labelUiScaleOptions();
    syncPinNameAlignDefault();
    updateOpacityReadout();
    if (profileSyncStatusCache) updateProfileSyncStatusUi(profileSyncStatusCache);
    renderProfileSyncBackups();
    renderUpdateButtonLabels();
    sessionDraft.settingsUiHooks?.relocalizeUpdateStatus?.();
    syncFrostedGlassAvailability();
    syncWeatherEffectsAvailability();
    // The holiday dates and the status line under them are written in the language too.
    syncSeasonalControls(getAppearanceFromInputs());
    if (themesDraft.hasDraftColorPreview || isCustomEditorActive) {
      // Rebuilding the swatches would reset the custom color draft; relabel only.
      updateThemeOptionsLabel();
      updateThemeSummary();
    } else {
      renderColorThemeOptions();
    }
    updatePrimaryCardSummary();
    if (hydratedPersonalizationSections.has('primary-cards-section')) {
      renderPrimaryCardsEntityList();
    }
    if (hydratedPersonalizationSections.has('custom-entity-icons-section')) {
      renderCustomEntityIconsList({ keepPicker: true });
    } else {
      updateCustomEntityIconSummary();
    }
    // Rebuilt rather than relabelled: the player Home Assistant is not reporting right now is an
    // option too, with the entity id in its label. A choice made but not saved yet stays, even
    // when that player has gone since it was chosen.
    populateMediaPlayerSelect(document.getElementById('primary-media-player')?.value);
    if (document.getElementById('entity-alerts-enabled')?.checked) renderAlertsListInline();
    relabelAlertAdvancedOptions();
    relocalizePopupHotkeyText();
    syncRowSelectTitles(document.getElementById('settings-modal'));
    void refreshDesktopIntegration().catch((error) => {
      log.error('Failed to refresh desktop integration text:', error);
    });
  } catch (error) {
    log.error('Failed to relocalize settings:', error);
  }
}

// setLocaleBootstrap() stamps <html lang> on every locale refresh, including the one that
// follows a language change in Settings, so watching it keeps the open dialog in one language.
function observeSettingsLocale() {
  if (settingsLocaleObserver || typeof MutationObserver !== 'function') return;
  settingsLocaleObserver = new MutationObserver(() => relocalizeOpenSettings());
  settingsLocaleObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang', 'dir'],
  });
}

/**
 * Open and initialize the settings modal, populate controls from persisted config, initialize theme and preview state, and trap focus.
 *
 * Populates Home Assistant fields, window and visual-effect controls, start-on-login, hotkeys, alerts, media player selection, and color theme previews; initializes related UI components, renders theme options, and shows the modal.
 *
 * @param {Object} [uiHooks] - Optional UI hook callbacks provided by the renderer.
 * @param {Function} [uiHooks.exitReorganizeMode] - Called to exit any active reorganize mode before opening settings.
 * @param {Function} [uiHooks.showToast] - Called to display transient messages (signature: (message, type, durationMs) => void).
 * @param {Function} [uiHooks.initUpdateUI] - Called after DOM fields are populated so the renderer can perform any additional UI initialization.
 * @param {Function} [uiHooks.relocalizeUpdateStatus] - Called after a language change to re-render the update status line.
 * @param {Function} [uiHooks.renderActiveTab] - Called after save to fully re-render the active UI tab when available.
 * @param {Function} [uiHooks.updateMediaTile] - Fallback hook called after save to refresh media tile state.
 * @param {Function} [uiHooks.renderPrimaryCards] - Fallback hook called after save to refresh primary cards.
 * @param {Function} [uiHooks.onClosed] - Called when Settings closes, saved or not: some settings (a hotkey, start at login) are in force as soon as they are set, and re-render nothing.
 */
// Settings profile sync can change on another computer while this form is open.
const PROFILE_SYNCED_SETTINGS = Object.values(settingsFields.SYNC_SECTION_FIELDS)
  .flat()
  .filter((key) => key !== 'ui');

// The config the open form was filled from.
let settingsFormBaseConfig = null;

let removeLocalDiscovery;

let windowDisplaySettings = null;

function refreshWindowDisplaySettings() {
  if (isSettingsModalOpen()) void windowDisplaySettings?.load();
}

const SETTINGS_CONTROL_KEYS = [
  ...settingsFields.SETTING_CONTROLS.map(({ id, path }) => [`#${id}`, [path]]),
  ['#always-on-top', ['alwaysOnTop']],
  ['#hide-on-blur', ['hideOnBlur']],
  ['#opacity-slider', ['opacity']],
  ['#frosted-glass', ['frostedGlass']],
  ['#weather-entity-select', ['selectedWeatherEntity']],
  ['#entity-alerts-enabled', ['entityAlerts']],
  ['#weather-effects-enabled', ['ui.weatherEffectsEnabled']],
  ['#weather-override-select', ['ui.weatherOverride']],
  ['#language-select', ['ui.language']],
  ['#readable-preset', ['ui.highContrast', 'ui.opaquePanels']],
  ['#pin-name-align-select', ['ui.desktopPinNameAlign']],
  ['#seasonal-settings', ['ui.seasonal']],
  ['#ui-scale-select', ['ui.scale']],
  ['#follow-omarchy', ['ui.followOmarchy']],
  ['#time-format', ['ui.timeFormat', 'ui.use24HourClock']],
  ['#date-format', ['ui.dateFormat']],
];

function trackSettingsControlInteraction(event) {
  const target = event.target;
  if (!target || typeof target.closest !== 'function') return;
  SETTINGS_CONTROL_KEYS.forEach(([selector, keys]) => {
    if (target.closest(selector)) markSettingsTouched(...keys);
  });
}

function cloneConfigValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * A control the user left alone still holds the value the form opened with.
 * Saving that value would quietly undo a change profile sync brought in from
 * another computer meanwhile, so those settings keep the latest value instead.
 * Settings the user touched keep the form's value, even one equal to the base.
 */
function keepNewerSyncedSettings(nextConfig, formBase, latest, touched = new Set()) {
  if (!formBase || !latest) return nextConfig;
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const keepLatest = (target, base, current, key, touchedKey = key) => {
    if (touched.has(touchedKey)) return;
    if (same(target[key], base[key]) && !same(base[key], current[key])) {
      if (current[key] === undefined) delete target[key];
      else target[key] = cloneConfigValue(current[key]);
    }
  };
  PROFILE_SYNCED_SETTINGS.forEach((key) => keepLatest(nextConfig, formBase, latest, key));
  const nextUi = nextConfig.ui || {};
  const baseUi = formBase.ui || {};
  const latestUi = latest.ui || {};
  new Set([...Object.keys(nextUi), ...Object.keys(baseUi), ...Object.keys(latestUi)]).forEach(
    (key) => keepLatest(nextUi, baseUi, latestUi, key, `ui.${key}`)
  );
  nextConfig.ui = nextUi;
  return nextConfig;
}

async function openSettings(uiHooks) {
  try {
    sessionDraft.settingsUiHooks = uiHooks || null;
    settingsFormBaseConfig = cloneConfigValue(state.CONFIG || {});
    sessionDraft.settingsTouchedKeys = new Set();
    cardsDraft.pendingEnergyCard = null;
    settingsLocaleSignature = getSettingsLocaleSignature();
    observeSettingsLocale();
    hydratedPersonalizationSections.clear();

    // Exit reorganize mode if active to prevent state conflicts
    if (uiHooks && uiHooks.exitReorganizeMode) {
      uiHooks.exitReorganizeMode();
    }

    const modal = document.getElementById('settings-modal');
    if (!modal) return;
    if (!modal.dataset.touchTracking) {
      modal.dataset.touchTracking = 'true';
      modal.addEventListener('dashboard-restored', refreshRestoredDashboardSettings);
      ['input', 'change'].forEach((type) =>
        modal.addEventListener(type, trackSettingsControlInteraction, true)
      );
      modal.addEventListener('change', (event) => syncRowSelectTitle(event.target));
      modal.addEventListener('pointerover', (event) => syncRowSelectTitle(event.target));
    }

    // An error from an earlier Save would otherwise greet the next visit.
    clearFieldErrors(modal);
    // The markup is static, so its help lines are tied to their controls once.
    if (!modal.dataset.helpLinked) {
      linkSettingsHelpText(modal);
      modal.dataset.helpLinked = 'true';
    }

    // Populate fields
    renderServerSettings();
    const haUrl = document.getElementById('ha-url');
    const haFallbackUrl = document.getElementById('ha-fallback-url');
    const haToken = document.getElementById('ha-token');
    const alwaysOnTop = document.getElementById('always-on-top');
    const hideOnBlur = document.getElementById('hide-on-blur');
    const opacitySlider = document.getElementById('opacity-slider');
    const frostedGlass = document.getElementById('frosted-glass');
    const allowPrereleaseUpdates = document.getElementById('allow-prerelease-updates');
    const anonymousUsagePing = document.getElementById('anonymous-usage-ping');
    if (haUrl) haUrl.value = state.CONFIG.homeAssistant.url || '';
    if (haFallbackUrl) haFallbackUrl.value = state.CONFIG.homeAssistant.fallbackUrl || '';
    if (haToken) {
      const tokenValue = state.CONFIG.homeAssistant.token || '';
      // Don't display default token - show empty field instead to prompt user to enter real token.
      // A token that has to be entered again is explained in the status line above the field.
      haToken.value = tokenValue === 'YOUR_LONG_LIVED_ACCESS_TOKEN' ? '' : tokenValue;
    }
    void refreshSecureStorageNotice();
    bindHomeAssistantOAuthUi();
    removeLocalDiscovery?.();
    removeLocalDiscovery = renderLocalDiscovery(haUrl, {
      id: 'ha-discovery',
      actionRow: document.getElementById('ha-connection-heading'),
    });
    updateHomeAssistantAuthUi();
    bindConnectionTestUi();
    setSettingsConnectionTestStatus('', '');
    setSettingsConnectionTestBusy(false);
    populateWeatherEntitySelect();
    windowDisplaySettings = createWindowDisplaySettings({
      document,
      getDisplays: () => window.electronAPI.getWindowDisplays(),
      t,
      layerMode: !!state.CONFIG.desktopCapabilities?.layerMode,
    });
    void windowDisplaySettings.load();
    configureDockControl(document, state.CONFIG.desktopCapabilities);
    if (alwaysOnTop) {
      previewAlwaysOnTop(null);
      alwaysOnTop.checked =
        !state.CONFIG.desktopCapabilities?.layerMode && state.CONFIG.alwaysOnTop !== false;
      alwaysOnTop.disabled = !!state.CONFIG.desktopCapabilities?.layerMode;
      alwaysOnTop.onchange = () => {
        if (!alwaysOnTop.disabled) previewAlwaysOnTop(alwaysOnTop.checked);
      };
    }
    if (hideOnBlur) {
      hideOnBlur.checked =
        !state.CONFIG.desktopCapabilities?.layerMode && state.CONFIG.hideOnBlur === true;
      hideOnBlur.disabled = !!state.CONFIG.desktopCapabilities?.layerMode;
    }
    renderHideOnBlurText();
    syncLayerModeSwitchReasons();
    const followOmarchy = document.getElementById('follow-omarchy');
    if (followOmarchy) {
      followOmarchy.checked = !!state.CONFIG.ui?.followOmarchy;
      followOmarchy.disabled = !state.CONFIG.desktopAppearance;
      // Like the Hyprland panel, the option only appears where Omarchy is detected.
      document
        .getElementById('follow-omarchy-group')
        ?.classList.toggle('hidden', followOmarchy.disabled);
      updateThemeModeControl();
      updateColorsFollowState();
    }
    if (frostedGlass) frostedGlass.checked = !!state.CONFIG.frostedGlass;
    renderFrostedGlassHelp();
    syncFrostedGlassAvailability();
    if (allowPrereleaseUpdates) {
      allowPrereleaseUpdates.checked = state.CONFIG.updates?.allowPrerelease === true;
    }
    if (anonymousUsagePing) {
      anonymousUsagePing.checked = state.CONFIG.updates?.anonymousUsagePing === true;
    }

    // Initialize "Start at login" checkbox
    const startWithWindows = document.getElementById('start-with-windows');
    if (startWithWindows) {
      try {
        const loginSettings = await window.electronAPI.getLoginItemSettings();
        startWithWindows.checked = loginSettings.openAtLogin || false;
        startWithWindows.disabled = loginSettings.supported === false;
      } catch (error) {
        log.error('Failed to get login item settings:', error);
        startWithWindows.checked = false;
      }
      loadedStartAtLogin = startWithWindows.checked;
    }

    bindLanguageSettingsUi();
    bindAppearanceSettingsUi();
    syncLanguageSelectOptions();
    resetPageRuleEditor();
    renderRightNowHiddenEntitiesSettings();
    renderLanguagePackList();
    updateLanguageSummaryText();
    // Main keeps the catalogue for five minutes, so opening Settings asks for that copy; forcing a
    // fresh download on every open cost a request each time and showed "Unable to load language
    // packs" when offline. Downloading or removing a pack still asks for a fresh one.
    refreshLanguagePackListInBackground(false);

    applyProfileSyncConfigToForm();
    bindProfileSyncSettingsUi();
    initializeSettingsFiles({
      onImported: async (nextConfig) => {
        await reopenSettingsWithConfig(nextConfig);
      },
      hasUnsavedChanges: () => sessionDraft.settingsTouchedKeys.size > 0,
    });
    bindSupportDevelopmentUi();
    await refreshProfileSyncStatusUi({ syncFormState: true });
    updateProfileSyncProviderRows();
    void refreshProfileSyncBackups();
    void refreshCloudSyncAccount();

    inputsDraft.paletteOpacity = null;
    const storedOpacity = Math.max(0.5, Math.min(1, state.CONFIG.opacity || 0.95));
    const sliderScale = opacityToSliderValue(storedOpacity);
    if (opacitySlider) opacitySlider.value = sliderScale;
    updateOpacityReadout();

    const weatherEffectsEnabled = document.getElementById('weather-effects-enabled');
    const weatherOverrideSelect = document.getElementById('weather-override-select');

    // The saved choice, whether or not Frosted glass is on: with it off the switch shows the choice
    // held back, and syncWeatherEffectsAvailability below shows or hides the override beneath it.
    if (weatherEffectsEnabled) {
      weatherEffectsEnabled.checked = !!state.CONFIG.ui?.weatherEffectsEnabled;
    }
    if (weatherOverrideSelect) {
      weatherOverrideSelect.value = state.CONFIG.ui?.weatherOverride || 'auto';
    }

    windowEffectsDraft.previewState = savedWindowEffects(state.CONFIG);
    syncWeatherEffectsAvailability();
    themesDraft.hasDraftColorPreview = false;

    setPendingCustomColorList(state.CONFIG.ui?.customColors || []);
    // Settings opens on the saved name, whatever the rename field held before.
    themesDraft.activeCustomManagementThemeId = null;

    const currentAccent = getCurrentAccentTheme();
    themesDraft.previewAccent = currentAccent;
    themesDraft.pendingAccent = currentAccent;
    selectAccentTheme(currentAccent, { preview: false });
    const currentBackground = getCurrentBackgroundTheme();
    themesDraft.previewBackground = currentBackground;
    themesDraft.pendingBackground = currentBackground;
    selectBackgroundTheme(currentBackground, { preview: false });
    themesDraft.activeColorTarget = COLOR_TARGETS.accent;
    renderColorThemeOptions();
    initColorTargetSelect();
    initThemeModeControl();
    bindThemePalettes();
    setCustomEditorActive(false);
    initCustomColorEditor();
    initColorThemeSectionToggle();

    const globalHotkeysEnabled = document.getElementById('global-hotkeys-enabled');
    if (globalHotkeysEnabled) {
      globalHotkeysEnabled.checked = !!(
        state.CONFIG.globalHotkeys && state.CONFIG.globalHotkeys.enabled
      );
      const hotkeysSection = document.getElementById('hotkeys-section');
      if (hotkeysSection) {
        hotkeysSection.style.display = globalHotkeysEnabled.checked ? 'block' : 'none';
      }
    }

    // On unless it was turned off: a config from before the switch has no value for it.
    const persistentNotificationToasts = document.getElementById('persistent-notification-toasts');
    if (persistentNotificationToasts) {
      persistentNotificationToasts.checked =
        state.CONFIG.entityAlerts?.persistentNotifications !== false;
    }

    const entityAlertsEnabled = document.getElementById('entity-alerts-enabled');
    if (entityAlertsEnabled) {
      entityAlertsEnabled.checked = !!(
        state.CONFIG.entityAlerts && state.CONFIG.entityAlerts.enabled
      );
      const alertsSection = document.getElementById('alerts-section');
      if (alertsSection) {
        alertsSection.style.display = entityAlertsEnabled.checked ? 'block' : 'none';
      }
      // Render inline alerts list if alerts are enabled
      if (entityAlertsEnabled.checked) {
        renderAlertsListInline();
      }
    }

    renderUpdateButtonLabels();

    // Call UI hooks passed from renderer.js
    if (uiHooks) {
      uiHooks.initUpdateUI();
    }

    // Populate media player dropdown after UI hooks (when states are loaded)
    populateMediaPlayerSelect();
    initPrimaryCardsUI();
    const primarySection = document.getElementById('primary-cards-section');
    const primaryCardsList = document.getElementById('primary-cards-list');
    if (primaryCardsList) primaryCardsList.innerHTML = '';
    const shouldRenderPrimaryCardsList = !primarySection?.classList.contains('collapsed');
    const primarySearch = document.getElementById('primary-cards-search');
    if (primarySearch) primarySearch.value = '';
    const timeFormat = document.getElementById('time-format');
    if (timeFormat) {
      const savedTimeFormat = state.CONFIG?.ui?.timeFormat;
      // Mirrors the main-process migration: only an explicit 24-hour preference maps to a
      // fixed format, everything else follows the locale.
      timeFormat.value = ['system', '12-hour', '24-hour'].includes(savedTimeFormat)
        ? savedTimeFormat
        : state.CONFIG?.ui?.use24HourClock === true
          ? '24-hour'
          : 'system';
    }
    const dateFormat = document.getElementById('date-format');
    if (dateFormat) {
      // "System default" wrote exactly what "Numeric date" does, so it is no longer offered and a
      // setting saved with it reads as Numeric date.
      const savedDateFormat =
        state.CONFIG?.ui?.dateFormat === 'system' ? 'numeric' : state.CONFIG?.ui?.dateFormat;
      dateFormat.value = ['weekday-short', 'long', 'numeric'].includes(savedDateFormat)
        ? savedDateFormat
        : 'weekday-short';
    }
    setPendingPrimaryCards(state.CONFIG?.primaryCards || PRIMARY_CARD_DEFAULTS, {
      renderList: shouldRenderPrimaryCardsList,
    });

    const customIconsSection = document.getElementById('custom-entity-icons-section');
    const customIconsList = document.getElementById('custom-entity-icons-list');
    closeCustomEntityIconPicker();
    if (customIconsList) customIconsList.innerHTML = '';
    const shouldRenderCustomIconsList = !customIconsSection?.classList.contains('collapsed');
    setPendingCustomEntityIcons(getSavedCustomEntityIcons());
    iconsDraft.customEntityIconPickerQueryByEntityId = {};
    iconsDraft.lastCustomEntityIconAction = null;
    iconsDraft.customEntityIconPage = 0;
    clearTimeout(customEntityIconSearchTimer);
    initCustomEntityIconsUI();
    const customIconSearch = document.getElementById('custom-entity-icons-search');
    if (customIconSearch) customIconSearch.value = '';
    if (shouldRenderCustomIconsList) {
      // The emoji catalog is a chunk that loads on demand. If it fails to load, the list is drawn
      // without it and Settings still opens: this used to end in the outer catch, which only logged,
      // and the dialog never appeared.
      try {
        await ensureCustomEntityIconChoicesLoaded();
      } catch (error) {
        log.warn('Could not load the emoji catalog for the custom icon list:', error);
      }
      renderCustomEntityIconsList();
      hydratedPersonalizationSections.add('custom-entity-icons-section');
    } else {
      updateCustomEntityIconSummary();
    }

    // Initialize popup hotkey UI
    initializePopupHotkey();

    // Focus starts on the page the user is on, not on the header's Close button, where a stray Enter
    // or Space would discard every unsaved edit. Only Escape and the buttons close Settings: a
    // click that misses a control must not throw away a form this large. The one exception is a
    // token to fix, rejected or no longer readable: the field is open on screen, so the cursor goes
    // there.
    const liveConnection = getLiveConnectionState();
    const tokenRejected =
      state.CONFIG.homeAssistant?.authMethod !== 'oauth' &&
      (liveConnection.status === 'auth-failed' || !!liveConnection.needsToken);
    syncRowSelectTitles(modal);
    openDialog(modal, {
      initialFocus: () => {
        const token = document.getElementById('ha-token');
        if (
          tokenRejected &&
          token &&
          !token.disabled &&
          !token.closest('.tab-content:not(.active)')
        ) {
          return token;
        }
        return (
          modal.querySelector('.tab-link.active') || document.getElementById('settings-search')
        );
      },
      dismiss: () => closeSettings(),
      dismissOnBackdrop: false,
    });
    initializeSettingsSearch(modal);
    requestAnimationFrame(() => {
      refreshPersonalizationSectionHeights();
      const tabList = modal.querySelector('.modal-tabs');
      syncSlidingIndicator(tabList, tabList?.querySelector('.tab-link.active') || null);
      syncSegmentedIndicators(modal.querySelector('.tab-content.active'));
      requestAnimationFrame(() => {
        refreshPersonalizationSectionHeights();
      });
    });
  } catch (error) {
    log.error('Error opening settings:', error);
  }
}

/**
 * Close the settings modal and revert any in-progress previews and UI changes.
 *
 * Restores window effect previews and theme previews that were active while the settings modal was open, clears pending preview state, hides the theme tooltip, removes hotkey listeners, and hides/releases the settings modal's focus trap.
 */
function closeSettings() {
  previewAlwaysOnTop(null);
  removeLocalDiscovery?.();
  removeLocalDiscovery = null;
  clearTimeout(primaryCardSearchTimer);
  clearTimeout(customEntityIconSearchTimer);
  cardsDraft.primaryCardPage = 0;
  iconsDraft.customEntityIconPage = 0;
  try {
    // A recording left armed would swallow the next key pressed anywhere in the widget, and register
    // a combination such as Ctrl+K as the global popup hotkey.
    if (isCapturingPopupHotkey) stopCapturingPopupHotkey();
    setCustomEditorActive(false);
    // Holiday colours come back with the saved or restored colours below.
    suspendSeasonalColors(false);
    cancelPreviewWindowEffects();
    if (windowEffectsDraft.previewState) {
      restorePreviewWindowEffects();
      applyUiPreferences(state.CONFIG?.ui || {});
      windowEffectsDraft.previewState = null;
    }
    if (themesDraft.hasDraftColorPreview) {
      if (themesDraft.previewAccent) applyAccentTheme(themesDraft.previewAccent);
      if (themesDraft.previewBackground) applyBackgroundTheme(themesDraft.previewBackground);
    }
    if (
      themesDraft.previewAccent &&
      themesDraft.pendingAccent &&
      themesDraft.previewAccent !== themesDraft.pendingAccent
    ) {
      applyAccentTheme(themesDraft.previewAccent);
    }
    themesDraft.previewAccent = null;
    themesDraft.pendingAccent = null;
    if (
      themesDraft.previewBackground &&
      themesDraft.pendingBackground &&
      themesDraft.previewBackground !== themesDraft.pendingBackground
    ) {
      applyBackgroundTheme(themesDraft.previewBackground);
    }
    themesDraft.previewBackground = null;
    themesDraft.pendingBackground = null;
    restoreSavedThemeMode();
    restoreFollowOmarchyPreview();
    cardsDraft.pendingPrimaryCards = null;
    cardsDraft.pendingEnergyCard = null;
    iconsDraft.pendingCustomEntityIcons = {};
    closeCustomEntityIconPicker();
    iconsDraft.customEntityIconPickerQueryByEntityId = {};
    iconsDraft.lastCustomEntityIconAction = null;
    themesDraft.pendingCustomColors = [];
    themesDraft.activeCustomManagementThemeId = null;
    themesDraft.hasDraftColorPreview = false;
    setCustomThemes(getSavedCustomColors());
    hideThemeTooltip();

    // Clean up hotkey event listeners to prevent memory leaks
    cleanupHotkeyEventListeners();

    const modal = document.getElementById('settings-modal');
    if (modal) {
      void closeDialog(modal);
    }
  } catch (error) {
    log.error('Error closing settings:', error);
  }
  try {
    sessionDraft.settingsUiHooks?.onClosed?.();
  } catch (error) {
    log.error('Error after closing settings:', error);
  }
}

// A second Save while one is running (a double click, or Enter held down) would write the config
// twice and raise every restart and sync prompt twice. Only the first call does the work.
let settingsSaveInFlight = false;

async function saveSettings() {
  if (settingsSaveInFlight) return;
  settingsSaveInFlight = true;
  const saveButton = document.getElementById('save-settings');
  saveButton?.setAttribute('aria-busy', 'true');
  const reenableSaveButton = disableControlsKeepingFocus([saveButton]);
  try {
    await persistSettings();
  } finally {
    settingsSaveInFlight = false;
    saveButton?.removeAttribute('aria-busy');
    reenableSaveButton();
  }
}

/**
 * Persist current settings from the settings UI, apply them to the app, and update related subsystems.
 *
 * Reads and validates form fields (including Home Assistant URL and token), persists the resulting configuration,
 * applies UI and window-effect changes (opacity, themes, frosted glass, always-on-top), updates platform-specific
 * settings (Start at login, global hotkeys, entity alerts, primary media player), refreshes the media tile,
 * and reconnects to Home Assistant only if connection settings changed. May prompt the user to restart the app when
 * toggling Always on Top. Errors are logged and reported via toasts where validation fails.
 */
async function persistSettings() {
  let configPersisted = false;
  let syncFileCopiedThisSave = false;
  try {
    const currentConfig = state.CONFIG || {};
    const nextConfig = JSON.parse(JSON.stringify(currentConfig));
    if (pageRuleEditor && !pageRuleEditor.save(nextConfig)) {
      document.getElementById('settings-tab-dashboard')?.click();
      document.getElementById('page-rule-editor')?.scrollIntoView?.({ block: 'nearest' });
      showToast(
        t(
          'Check the page rules in Dashboard. Choose a page and either an entity and state or a time range with at least one day.'
        ),
        'error'
      );
      return;
    }
    nextConfig.homeAssistant = { ...(nextConfig.homeAssistant || {}) };
    const previousDock = currentConfig.ui?.dockEdge || 'none';
    const prevAlwaysOnTop = currentConfig.alwaysOnTop;
    const prevOpacity = typeof currentConfig.opacity === 'number' ? currentConfig.opacity : 1;
    const prevProfileSync = { ...(currentConfig.profileSync || {}) };
    // A choice put off earlier is not this save's business unless the save touches sync.
    const choiceWasWaiting = !!profileSyncStatusCache?.needsResolution;

    // Store previous HA connection settings to detect if reconnect is needed
    const prevHaUrl = currentConfig.homeAssistant?.url;
    const prevHaFallbackUrl = currentConfig.homeAssistant?.fallbackUrl || '';
    const prevHaToken = currentConfig.homeAssistant?.token;

    const haUrl = document.getElementById('ha-url');
    const haFallbackUrl = document.getElementById('ha-fallback-url');
    const haToken = document.getElementById('ha-token');
    const alwaysOnTop = document.getElementById('always-on-top');
    const hideOnBlur = document.getElementById('hide-on-blur');
    const opacitySlider = document.getElementById('opacity-slider');
    const frostedGlass = document.getElementById('frosted-glass');
    const allowPrereleaseUpdates = document.getElementById('allow-prerelease-updates');
    const anonymousUsagePing = document.getElementById('anonymous-usage-ping');
    const languageSelect = document.getElementById('language-select');
    const weatherEntitySelect = document.getElementById('weather-entity-select');
    const globalHotkeysEnabled = document.getElementById('global-hotkeys-enabled');
    const entityAlertsEnabled = document.getElementById('entity-alerts-enabled');
    const profileSyncEnabled = document.getElementById('profile-sync-enabled');
    const profileSyncProvider = document.getElementById('profile-sync-provider');
    const profileSyncFolderPath = document.getElementById('profile-sync-folder-path');
    const profileSyncInterval = document.getElementById('profile-sync-interval');
    const profileSyncEncryptionEnabled = document.getElementById('profile-sync-encryption-enabled');
    const profileSyncPassphrase = document.getElementById('profile-sync-passphrase');
    const profileSyncRememberPassphrase = document.getElementById(
      'profile-sync-remember-passphrase'
    );

    const canProceedWithSave = await handlePendingCustomEditorChangesBeforeSave();
    if (!canProceedWithSave) return;

    const usesOAuth = currentConfig.homeAssistant?.authMethod === 'oauth';
    // A new installation can save window preferences before setup. Keep checking the primary
    // address when someone clears a saved URL or enters a token or fallback without a server.
    const needsServerAddress =
      prevHaUrl ||
      haUrl?.value.trim() ||
      haFallbackUrl?.value.trim() ||
      !isPlaceholderOrEmptyToken(prevHaToken) ||
      haToken?.value.trim();
    // OAuth connection fields are main-process-owned and changed only through
    // Connect/Disconnect. Saving unrelated settings must not echo access tokens.
    if (usesOAuth) {
      nextConfig.homeAssistant = { ...currentConfig.homeAssistant };
      // The address of an authorized setup is changed by authorizing again, not by Save. Saving
      // would drop the edit and close Settings as if it had been kept.
      const typedUrl = haUrl ? validateHomeAssistantUrl(haUrl.value) : null;
      const savedUrl = normalizeBaseUrl(currentConfig.homeAssistant?.url || '');
      if (typedUrl && savedUrl && !typedUrl.valid) {
        showFieldError(haUrl, typedUrl.error);
        return;
      }
      if (typedUrl && savedUrl && typedUrl.url !== savedUrl) {
        showFieldError(
          haUrl,
          t(
            'Saving does not switch servers. Select Reconnect with Home Assistant to use this address, or restore the saved one.'
          )
        );
        return;
      }
    } else if (haUrl && needsServerAddress) {
      const validation = validateHomeAssistantUrl(haUrl.value);
      if (!validation.valid) {
        // Settings has many pages, and this is rarely the one Save was pressed from.
        showFieldError(haUrl, validation.error);
        return;
      }
      nextConfig.homeAssistant.url = validation.url;
      haUrl.value = validation.url;
    }

    if (haFallbackUrl) {
      const rawFallback = haFallbackUrl.value.trim();
      if (!rawFallback) {
        nextConfig.homeAssistant.fallbackUrl = '';
      } else {
        const fallbackValidation = validateHomeAssistantUrl(rawFallback);
        if (!fallbackValidation.valid) {
          showFieldError(haFallbackUrl, fallbackValidation.error);
          return;
        }
        const primaryUrl = normalizeBaseUrl(nextConfig.homeAssistant.url || '');
        if (primaryUrl && fallbackValidation.url === primaryUrl) {
          showFieldError(
            haFallbackUrl,
            t('Fallback URL must be different from the primary Home Assistant URL.')
          );
          return;
        }
        nextConfig.homeAssistant.fallbackUrl = fallbackValidation.url;
        haFallbackUrl.value = fallbackValidation.url;
      }
    }

    if (haToken && !usesOAuth && needsServerAddress) {
      const nextToken = haToken.value.trim();
      const currentToken = currentConfig.homeAssistant?.token || '';
      const shouldPreservePlaceholderToken =
        !nextToken && currentToken === 'YOUR_LONG_LIVED_ACCESS_TOKEN';

      if (!shouldPreservePlaceholderToken) {
        nextConfig.homeAssistant.token = nextToken;
        nextConfig.homeAssistant.authMethod = 'token';
      }

      // Clear tokenResetReason only after the user enters a replacement token.
      if (nextToken && nextConfig.tokenResetReason) {
        delete nextConfig.tokenResetReason;
      }
    }
    if (weatherEntitySelect) {
      const selectedOption = weatherEntitySelect.selectedOptions[0];
      const selectedWeatherEntity = weatherEntitySelect.value;
      const selectedIsStillUnavailable =
        selectedOption?.dataset?.savedUnavailable === 'true' &&
        selectedWeatherEntity === currentConfig.selectedWeatherEntity;

      if (selectedIsStillUnavailable) {
        // Preserve an existing unavailable selection so it automatically resumes when HA restores it.
        nextConfig.selectedWeatherEntity = selectedWeatherEntity;
      } else if (
        getAvailableWeatherEntities().some((entity) => entity.entity_id === selectedWeatherEntity)
      ) {
        nextConfig.selectedWeatherEntity = selectedWeatherEntity;
      } else {
        // Empty, stale, or malformed selections return to the long-standing automatic behaviour.
        nextConfig.selectedWeatherEntity = null;
      }
    }
    if (alwaysOnTop && !alwaysOnTop.disabled) nextConfig.alwaysOnTop = alwaysOnTop.checked;
    const windowDisplayChoice = windowDisplaySettings?.choice();
    if (windowDisplayChoice !== undefined) nextConfig.windowDisplayChoice = windowDisplayChoice;
    if (hideOnBlur && !hideOnBlur.disabled) nextConfig.hideOnBlur = hideOnBlur.checked;
    if (frostedGlass && !frostedGlass.disabled) nextConfig.frostedGlass = frostedGlass.checked;
    delete nextConfig.frostedGlassStrength;
    delete nextConfig.frostedGlassTint;

    const weatherEffectsEnabled = document.getElementById('weather-effects-enabled');
    const weatherOverrideSelect = document.getElementById('weather-override-select');
    nextConfig.ui = nextConfig.ui || {};
    const followOmarchy = document.getElementById('follow-omarchy');
    if (followOmarchy && !followOmarchy.disabled)
      nextConfig.ui.followOmarchy = followOmarchy.checked;
    // A locked Frosted glass switch means the weather switch is locked with it, not turned off. With
    // the glass merely switched off, the effects are paused and the choice is kept for its return.
    if (!frostedGlass?.disabled) {
      nextConfig.ui.weatherEffectsEnabled = weatherEffectsEnabled
        ? !!weatherEffectsEnabled.checked
        : false;
    }
    nextConfig.ui.weatherOverride = weatherOverrideSelect ? weatherOverrideSelect.value : 'auto';
    nextConfig.ui.language = languageSelect?.value || nextConfig.ui.language || 'auto';
    // Bound controls outside ui are read here; the ui ones are read with the rest of the look.
    readSettingControls(nextConfig);
    nextConfig.ui = getAppearanceFromInputs(nextConfig.ui);
    nextConfig.updates = nextConfig.updates || {};
    if (allowPrereleaseUpdates) {
      nextConfig.updates.allowPrerelease = !!allowPrereleaseUpdates.checked;
    }
    if (anonymousUsagePing) {
      nextConfig.updates.anonymousUsagePing = !!anonymousUsagePing.checked;
    }
    nextConfig.ui.theme = themesDraft.pendingThemeMode || normalizeThemeMode(nextConfig.ui.theme);
    nextConfig.ui.accent = themesDraft.pendingAccent || getCurrentAccentTheme();
    nextConfig.ui.background = themesDraft.pendingBackground || getCurrentBackgroundTheme();
    nextConfig.ui.customColors = getCustomColorsForSave(true);
    if (
      themesDraft.pendingCustomColors.some(
        ({ paletteDraft, id }) =>
          paletteDraft && (id === themesDraft.pendingAccent || id === themesDraft.pendingBackground)
      )
    ) {
      markSettingsTouched('ui.customColors');
    }
    const timeFormat = document.getElementById('time-format');
    nextConfig.ui.timeFormat = ['system', '12-hour', '24-hour'].includes(timeFormat?.value)
      ? timeFormat.value
      : 'system';
    const dateFormat = document.getElementById('date-format');
    nextConfig.ui.dateFormat = ['system', 'weekday-short', 'long', 'numeric'].includes(
      dateFormat?.value
    )
      ? dateFormat.value
      : 'weekday-short';
    nextConfig.ui.use24HourClock = nextConfig.ui.timeFormat === '24-hour';

    // Apply "Start at login" only after the complete config has validated and persisted.
    const startWithWindows = document.getElementById('start-with-windows');

    if (opacitySlider) {
      const sliderValue = parseInt(opacitySlider.value) || 90;
      nextConfig.opacity = sliderValueToOpacity(
        sliderValue,
        inputsDraft.paletteOpacity ?? currentConfig.opacity
      );
    }

    nextConfig.globalHotkeys = nextConfig.globalHotkeys || { enabled: false, hotkeys: {} };
    if (globalHotkeysEnabled) nextConfig.globalHotkeys.enabled = globalHotkeysEnabled.checked;

    nextConfig.entityAlerts = nextConfig.entityAlerts || { enabled: false, alerts: {} };
    if (entityAlertsEnabled) nextConfig.entityAlerts.enabled = entityAlertsEnabled.checked;

    // Leave the key out of a config that never had it while nothing is hidden, so a save that
    // touched nothing on the Right now page does not add an empty list.
    if (
      Array.isArray(draftRightNowHiddenEntities) &&
      (draftRightNowHiddenEntities.length > 0 ||
        Array.isArray(currentConfig.rightNowHiddenEntities))
    ) {
      nextConfig.rightNowHiddenEntities = [...draftRightNowHiddenEntities];
    }

    // Save the primary media player straight from its select
    nextConfig.primaryMediaPlayer = document.getElementById('primary-media-player')?.value || null;

    nextConfig.primaryCards = getPendingPrimaryCards();
    // Only written once a sensor was chosen, so a config that never used the Energy card is left
    // without the key.
    if (sessionDraft.settingsTouchedKeys.has('energyCard'))
      nextConfig.energyCard = getPendingEnergyCard();
    nextConfig.customEntityIcons = getPendingCustomEntityIconsForSave();

    const nextProfileSync = ensureProfileSyncConfig(nextConfig);
    nextProfileSync.enabled = !!profileSyncEnabled?.checked;
    nextProfileSync.provider = profileSyncProvider?.value || 'cloudFile';
    // Cloud Sync has no folder; the folder-sync path is kept for switching back.
    const usesCloudSync = nextProfileSync.provider === CLOUD_SYNC_PROVIDER;
    const syncFolderPath = (profileSyncFolderPath?.value || '').trim();
    nextProfileSync.cloudFilePath = usesCloudSync
      ? prevProfileSync.cloudFilePath || ''
      : buildProfileSyncFilePathFromFolder(syncFolderPath);
    nextProfileSync.syncScope = readProfileSyncScopeFromForm();
    const parsedIntervalMinutes = Number.parseInt(profileSyncInterval?.value || '', 10);
    nextProfileSync.intervalMinutes =
      Number.isFinite(parsedIntervalMinutes) && parsedIntervalMinutes > 0
        ? parsedIntervalMinutes
        : 5;
    nextProfileSync.encryptionEnabled = !!profileSyncEncryptionEnabled?.checked;
    nextProfileSync.rememberPassphrase =
      nextProfileSync.encryptionEnabled && !!profileSyncRememberPassphrase?.checked;
    nextProfileSync.passphraseEncrypted = false;

    // Only turning sync on needs a folder. Sync that was already on without one keeps working
    // against its private file (the folder warning says so), so an unrelated save must not
    // be refused for it. Leaving Cloud Sync for folder sync counts as turning folder sync on.
    if (
      nextProfileSync.enabled &&
      (prevProfileSync.enabled !== true || prevProfileSync.provider === CLOUD_SYNC_PROVIDER) &&
      !usesCloudSync &&
      !nextProfileSync.cloudFilePath
    ) {
      showProfileSyncFieldError(
        profileSyncFolderPath,
        t('Choose a sync folder before enabling profile sync.')
      );
      return;
    }

    // Checked here, before anything is saved or copied: main would refuse a short passphrase
    // only after the rest of the save was persisted, leaving encrypted sync half enabled.
    const typedPassphrase = (profileSyncPassphrase?.value || '').trim();
    if (
      nextProfileSync.enabled &&
      nextProfileSync.encryptionEnabled &&
      typedPassphrase &&
      typedPassphrase.length < PROFILE_SYNC_MIN_PASSPHRASE_LENGTH
    ) {
      showProfileSyncFieldError(
        profileSyncPassphrase,
        t('Passphrase must be at least {{count}} characters long', {
          count: formatNumber(PROFILE_SYNC_MIN_PASSPHRASE_LENGTH),
        })
      );
      return;
    }
    const passphraseConfirm = document.getElementById('profile-sync-passphrase-confirm');
    const confirmShown =
      !!passphraseConfirm &&
      !document
        .getElementById('profile-sync-passphrase-confirm-group')
        ?.classList.contains('hidden');
    if (
      nextProfileSync.enabled &&
      nextProfileSync.encryptionEnabled &&
      typedPassphrase &&
      confirmShown &&
      passphraseConfirm.value.trim() !== typedPassphrase
    ) {
      showProfileSyncFieldError(passphraseConfirm, t('The passphrases do not match.'));
      return;
    }
    if (nextProfileSync.enabled && usesCloudSync && !cloudSyncDraft.cloudSyncInfo?.signedIn) {
      showToast(t('Sign in to Cloud Sync to start syncing.'), 'warning', 3200);
    }

    const previousSyncFilePath = (prevProfileSync.cloudFilePath || '').trim();
    const nextSyncFilePath = (nextProfileSync.cloudFilePath || '').trim();
    // A first enable is not a move: before sync has run there is no file to carry along, and
    // main reports no folder while the private default one is in use.
    const syncPathChanged =
      !usesCloudSync &&
      nextProfileSync.enabled &&
      prevProfileSync.enabled === true &&
      !!previousSyncFilePath &&
      !!nextSyncFilePath &&
      previousSyncFilePath !== nextSyncFilePath;
    if (syncPathChanged) {
      const previousFolder = deriveProfileSyncFolderPath(previousSyncFilePath);
      const nextFolder = deriveProfileSyncFolderPath(nextSyncFilePath);
      const copyAndSwitch = await showConfirm(
        t('Sync folder changed'),
        t('Copy the existing sync data file from {{from}} into {{to}} and switch sync there?', {
          from: previousFolder,
          to: nextFolder,
        }),
        {
          confirmText: t('Copy & switch'),
          cancelText: t('Keep current'),
          confirmClass: 'btn-primary',
        }
      );

      const revertToPreviousSyncPath = () => {
        nextProfileSync.cloudFilePath = previousSyncFilePath;
        setProfileSyncFolderField(previousFolder);
      };
      const keepCurrentSyncFolder = () => {
        revertToPreviousSyncPath();
        showToast(
          t('Kept the current sync folder: {{folder}}', { folder: previousFolder }),
          'info',
          2600
        );
      };

      let usedExistingFile = false;
      if (!copyAndSwitch) {
        keepCurrentSyncFolder();
      } else if (!window.electronAPI?.copyProfileSyncFile) {
        revertToPreviousSyncPath();
        showToast(
          t('Copy is unavailable on this build. Kept current sync folder.'),
          'warning',
          3200
        );
      } else {
        const copyResult = await window.electronAPI.copyProfileSyncFile(
          previousSyncFilePath,
          nextSyncFilePath
        );
        if (copyResult?.status === 'destination_exists') {
          // Whatever is there is probably another computer's file, so it is never replaced
          // with a copy. Switching to it compares the two sides' settings first, and the
          // choice panel offers This computer (with the replaced settings backed up).
          usedExistingFile = await showConfirm(
            t('Sync file already exists'),
            t(
              '{{folder}} already has a sync file, probably from another computer. Switch to it? Settings that differ are compared first, and you choose which to keep before anything is replaced.',
              { folder: nextFolder }
            ),
            {
              confirmText: t('Use that file'),
              cancelText: t('Keep current'),
              confirmClass: 'btn-primary',
            }
          );
          if (!usedExistingFile) keepCurrentSyncFolder();
        }

        if (nextProfileSync.cloudFilePath !== previousSyncFilePath && !usedExistingFile) {
          if (copyResult?.status === 'source_missing') {
            showToast(t('No existing sync file found. Switched to the new folder.'), 'info', 3200);
          } else if (!copyResult?.ok) {
            revertToPreviousSyncPath();
            showToast(
              copyResult?.error || t('Failed to copy sync file. Kept current sync folder.'),
              'error',
              3400
            );
          } else if (copyResult?.copied) {
            syncFileCopiedThisSave = true;
            showToast(t('Copied sync file and switched folders.'), 'success', 2200);
          }
        }
      }
    }

    const hasSavedPassphrase = !!profileSyncStatusCache?.passphraseStored;
    const encryptionSettingChanged =
      nextProfileSync.encryptionEnabled !== !!prevProfileSync.encryptionEnabled;
    const pendingEncryptionChangeCancelled =
      typeof prevProfileSync.encryptionChangePending === 'boolean' &&
      nextProfileSync.encryptionEnabled === !!prevProfileSync.encryptionEnabled;
    const disablingEncryption =
      nextProfileSync.enabled &&
      !!prevProfileSync.encryptionEnabled &&
      !nextProfileSync.encryptionEnabled;
    const removingRememberedPassphrase =
      nextProfileSync.enabled &&
      nextProfileSync.encryptionEnabled &&
      !nextProfileSync.rememberPassphrase &&
      !!prevProfileSync.rememberPassphrase;
    let passphraseUpdatedThisSave = false;
    let profileSyncCredentialOperationFailed = false;

    // The file's own mode decides whether the current passphrase is needed: when another computer
    // already turned encryption off, there is nothing to unlock.
    if (
      disablingEncryption &&
      !typedPassphrase &&
      !hasSavedPassphrase &&
      profileSyncStatusCache?.remoteEncrypted !== false
    ) {
      showProfileSyncFieldError(
        profileSyncPassphrase,
        t('Enter the current remote passphrase before disabling encrypted sync.')
      );
      return;
    }

    if (nextProfileSync.enabled && nextProfileSync.encryptionEnabled) {
      const canReuseSavedPassphrase = hasSavedPassphrase && !removingRememberedPassphrase;
      if (!typedPassphrase && !canReuseSavedPassphrase) {
        showProfileSyncFieldError(
          profileSyncPassphrase,
          t(
            'Enter a passphrase or use an existing saved passphrase before enabling encrypted sync.'
          )
        );
        return;
      }

      if (typedPassphrase) {
        // Validate that this build can persist a passphrase before we touch config,
        // but defer the actual keychain write until after the config is safely
        // persisted so a failed save can never overwrite a previously stored secret.
        if (!window.electronAPI?.setProfileSyncPassphrase) {
          showToast(t('This build cannot save a sync passphrase.'), 'error', 3400);
          return;
        }
        // Predicted metadata: rememberPassphrase is already the requested value; a
        // freshly typed passphrase has not yet been encrypted at rest.
        nextProfileSync.passphraseEncrypted = false;
      } else {
        nextProfileSync.passphraseEncrypted = !!profileSyncStatusCache?.passphraseEncrypted;
      }
    }

    keepNewerSyncedSettings(
      nextConfig,
      settingsFormBaseConfig,
      state.CONFIG,
      sessionDraft.settingsTouchedKeys
    );
    // Tells main which values are deliberate, so its stale-echo guard keeps them.
    nextConfig.profileSyncTouchedKeys = [...sessionDraft.settingsTouchedKeys];
    // Read before the touched keys are cleared below: the icons toast is about this save's edits,
    // not about whether any custom icon exists.
    const customIconsEdited = sessionDraft.settingsTouchedKeys.has('customEntityIcons');
    await configStore.update(nextConfig);
    configPersisted = true;
    settingsFormBaseConfig = cloneConfigValue(state.CONFIG || {});
    sessionDraft.settingsTouchedKeys = new Set();
    setCustomThemes(state.CONFIG.ui?.customColors || []);

    // Store the sync passphrase only now that the config is safely persisted. If this
    // fails, the settings are still saved and the previously stored secret is untouched.
    if (
      nextProfileSync.enabled &&
      (typedPassphrase || encryptionSettingChanged || pendingEncryptionChangeCancelled)
    ) {
      let passphraseResult = null;
      try {
        passphraseResult = await window.electronAPI.setProfileSyncPassphrase(
          typedPassphrase,
          !!nextProfileSync.rememberPassphrase,
          !!nextProfileSync.encryptionEnabled
        );
        if (!passphraseResult?.success) {
          throw new Error(passphraseResult?.error || t('Failed to save sync passphrase.'));
        }
        if (passphraseResult.warning) {
          showToast(passphraseResult.warning, 'warning', 5000);
        }
        if (passphraseResult.config) {
          configStore.adopt(passphraseResult.config);
        }
        passphraseUpdatedThisSave = true;

        const resolvedRemembered =
          typeof passphraseResult.remembered === 'boolean'
            ? passphraseResult.remembered
            : !!nextProfileSync.rememberPassphrase;
        const resolvedEncrypted = !!passphraseResult.encrypted;
        nextProfileSync.rememberPassphrase = resolvedRemembered;
        nextProfileSync.passphraseEncrypted = resolvedEncrypted;

        const persistedProfileSync = state.CONFIG.profileSync || {};
        if (
          resolvedRemembered !== persistedProfileSync.rememberPassphrase ||
          resolvedEncrypted !== persistedProfileSync.passphraseEncrypted
        ) {
          try {
            await configStore.update((config) => {
              config.profileSync = {
                ...config.profileSync,
                rememberPassphrase: resolvedRemembered,
                passphraseEncrypted: resolvedEncrypted,
              };
            });
          } catch (correctiveError) {
            log.error('Failed to persist updated passphrase metadata:', correctiveError);
          }
        }
      } catch (passphraseError) {
        profileSyncCredentialOperationFailed = true;
        if (passphraseResult?.config) {
          configStore.adopt(passphraseResult.config);
        }
        if (passphraseResult?.status) {
          updateProfileSyncStatusUi(passphraseResult.status);
        }
        log.error('Failed to store sync passphrase after saving settings:', passphraseError);
        const failureReason =
          passphraseResult?.error ||
          passphraseError?.message ||
          t('Settings were saved, but the sync passphrase could not be stored.');
        // A refusal can run to two sentences, which the usual few seconds are too short to read.
        showToast(failureReason, 'warning', failureReason.length > 100 ? 10000 : 5000);
      }
    }

    // Only a changed, supported checkbox touches the OS; isolated profiles report it unsupported.
    if (
      startWithWindows &&
      !startWithWindows.disabled &&
      startWithWindows.checked !== loadedStartAtLogin
    ) {
      try {
        const result = await window.electronAPI.setLoginItemSettings(startWithWindows.checked);
        if (!result.success) {
          log.error('Failed to set login item settings:', result.error);
          showToast(t('Failed to update Start at login setting'), 'warning', 3000);
        }
      } catch (error) {
        log.error('Failed to set login item settings:', error);
      }
    }

    if (customIconsEdited) {
      showToast(t('Custom icons saved. They show on your pages right away.'), 'success', 2600);
    }

    const shouldClearSavedPassphrase =
      !!window.electronAPI?.clearProfileSyncPassphrase &&
      !profileSyncCredentialOperationFailed &&
      !state.CONFIG.profileSync?.remoteRewritePending &&
      typeof state.CONFIG.profileSync?.encryptionChangePending !== 'boolean' &&
      (!nextProfileSync.encryptionEnabled ||
        (nextProfileSync.encryptionEnabled &&
          !nextProfileSync.rememberPassphrase &&
          prevProfileSync.rememberPassphrase &&
          !passphraseUpdatedThisSave));
    if (shouldClearSavedPassphrase) {
      try {
        await window.electronAPI.clearProfileSyncPassphrase();
      } catch (error) {
        log.error('Settings saved, but the sync passphrase could not be cleared:', error);
        const warningMessage = t('Error: {{error}}', {
          error: error?.message || t('Unknown error'),
        });
        showToast(warningMessage, 'warning', 5000);
      }
    }

    await refreshProfileSyncStatusUi({ syncFormState: true });
    // A sync that waits on the person (a first-sync choice, a passphrase that was refused)
    // would otherwise be known only to someone who reopens Advanced, so Settings stays there.
    const syncChangedBySave =
      nextProfileSync.enabled &&
      (prevProfileSync.enabled !== true ||
        // Read after the folder question: a switch the person declined is not a change.
        (nextProfileSync.cloudFilePath || '').trim() !== previousSyncFilePath ||
        encryptionSettingChanged ||
        !!typedPassphrase ||
        JSON.stringify(normalizeProfileSyncScope(prevProfileSync.syncScope)) !==
          JSON.stringify(normalizeProfileSyncScope(nextProfileSync.syncScope)));
    const keepSettingsOpenForSync =
      profileSyncCredentialOperationFailed ||
      (!!profileSyncStatusCache?.needsResolution && (!choiceWasWaiting || syncChangedBySave));

    // Apply opacity immediately
    if (opacitySlider) {
      await window.electronAPI.setOpacity(state.CONFIG.opacity);
    }

    const platform = window?.electronAPI?.platform || 'web';
    const nextOpacity = typeof state.CONFIG.opacity === 'number' ? state.CONFIG.opacity : 1;
    // Where the windows are transparent whatever the opacity (Wayland), 100% needs no restart.
    const opacityNeedsRestart =
      platform === 'linux' &&
      !state.CONFIG.desktopCapabilities?.alwaysTransparentWindows &&
      ((prevOpacity === 1 && nextOpacity < 1) || (prevOpacity < 1 && nextOpacity === 1));

    // The themed dialog, not the browser's: that one has no title, says OK and Cancel in the system
    // language (Cancel reads as "do not save", not "later"), and under the Linux layer shell it can
    // open behind the widget while the page waits on it.
    const askToRestart = (message) =>
      showConfirm(t('Restart required'), message, {
        confirmText: t('Restart now'),
        cancelText: t('Later'),
        confirmClass: 'btn-primary',
      });

    if (
      state.CONFIG.desktopCapabilities?.layerMode &&
      previousDock !== (state.CONFIG.ui?.dockEdge || 'none')
    ) {
      if (await askToRestart(t('Changing the dock edge requires a restart. Restart now?'))) {
        await window.electronAPI.restartApp();
        return;
      }
    } else if (opacityNeedsRestart) {
      const restartForOpacity = await askToRestart(
        t(
          'Changing opacity between 100% and transparent on Linux requires an app restart. Restart now?'
        )
      );
      await window.electronAPI
        .focusWindow()
        .catch((err) => log.error('Failed to refocus window:', err));
      if (restartForOpacity) {
        await window.electronAPI.restartApp();
        return;
      }
    }

    if (prevAlwaysOnTop !== state.CONFIG.alwaysOnTop) {
      const res = await window.electronAPI.setAlwaysOnTop(state.CONFIG.alwaysOnTop);
      const windowState = await window.electronAPI.getWindowState();
      if (!res?.applied || windowState?.alwaysOnTop !== state.CONFIG.alwaysOnTop) {
        const restartForAlwaysOnTop = await askToRestart(
          t('Changing “Always on top” may require a restart. Restart now?')
        );
        // Force window to regain focus after the dialog, whatever was chosen (Windows focus bug
        // workaround)
        await window.electronAPI
          .focusWindow()
          .catch((err) => log.error('Failed to refocus window:', err));
        if (restartForAlwaysOnTop) {
          await window.electronAPI.restartApp();
          return;
        }
      }
    }

    windowEffectsDraft.previewState = null;
    themesDraft.previewAccent = null;
    themesDraft.pendingAccent = null;
    themesDraft.previewBackground = null;
    themesDraft.pendingBackground = null;
    themesDraft.hasDraftColorPreview = false;
    setCustomEditorActive(false);
    closeSettings();
    applyTheme(state.CONFIG.ui?.theme || 'auto');
    applyAccentTheme(state.CONFIG.ui?.accent || getCurrentAccentTheme());
    applyBackgroundTheme(state.CONFIG.ui?.background || getCurrentBackgroundTheme());
    applyUiPreferences(state.CONFIG.ui || {});
    applyDesktopAppearance(state.CONFIG);
    applyWindowEffects(state.CONFIG || {});

    // Update UI to reflect the newly saved settings selection.
    if (sessionDraft.settingsUiHooks?.renderActiveTab) {
      sessionDraft.settingsUiHooks.renderActiveTab();
    } else {
      sessionDraft.settingsUiHooks?.updateMediaTile?.();
      sessionDraft.settingsUiHooks?.renderPrimaryCards?.();
    }

    // Only reconnect WebSocket if HA connection settings actually changed
    const nextHaFallbackUrl = state.CONFIG.homeAssistant.fallbackUrl || '';
    const haSettingsChanged =
      prevHaUrl !== state.CONFIG.homeAssistant.url ||
      prevHaToken !== state.CONFIG.homeAssistant.token ||
      prevHaFallbackUrl !== nextHaFallbackUrl;

    if (haSettingsChanged) {
      websocket.resetEndpointPreference?.();
      websocket.connect();
    }

    if (keepSettingsOpenForSync) {
      await openSettings(sessionDraft.settingsUiHooks);
      showProfileSyncAttention();
    }
  } catch (error) {
    log.error('Failed to save config:', error);
    let failureMessage;
    if (configPersisted) {
      failureMessage = t(
        'Settings were saved, but one or more changes could not be applied immediately.'
      );
    } else if (syncFileCopiedThisSave) {
      failureMessage = t(
        'Settings could not be saved. No configuration changes were applied, but the sync file was already copied to the new folder.'
      );
    } else {
      failureMessage = t('Settings could not be saved. No configuration changes were applied.');
    }
    showToast(failureMessage, 'error', 4000);
  }
}

/** Shows General with the access token field open and focused: where a lost token is entered. */
function revealHomeAssistantToken() {
  document.querySelector('.modal-tabs .tab-link[data-tab="general"]')?.click();
  const legacySettings = document.getElementById('legacy-ha-token-settings');
  if (legacySettings) legacySettings.open = true;
  const token = document.getElementById('ha-token');
  if (!token || token.disabled) return;
  // From the top of the Home Assistant group, so the line saying why is in view above the field.
  (token.closest('.settings-group') || token).scrollIntoView?.({ block: 'start' });
  token.focus({ preventScroll: true });
}

/** Shows the Advanced page with the update status in view: where a tray check reports. */
function revealUpdateStatus() {
  document.querySelector('.modal-tabs .tab-link[data-tab="advanced"]')?.click();
  document.getElementById('update-status')?.scrollIntoView?.({ block: 'center' });
}

export {
  refreshRestoredDashboardSettings,
  reopenSettingsWithConfig,
  relocalizeOpenSettings,
  refreshWindowDisplaySettings,
  openSettings,
  closeSettings,
  saveSettings,
  revealHomeAssistantToken,
  revealUpdateStatus,
};
