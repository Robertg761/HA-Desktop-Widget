/** Public Settings dialog API. Wire callbacks only after all controllers have loaded. */
import { bindCallbacks } from './settings/callbacks.js';
import { renderPrimaryCardsEntityList } from './settings/cards.js';
import { renderCustomEntityIconsList } from './settings/icons.js';
import { reopenSettingsWithConfig, relocalizeOpenSettings } from './settings/form.js';
import { updateProfileSyncStatusUi } from './settings/profile-sync.js';

export { waitForLanguagePackRefresh } from './settings/language.js';
export {
  updateOpacityReadout,
  previewWindowEffects,
  reapplySettingsPreviews,
} from './settings/window-effects.js';
export {
  revealUpdateStatus,
  refreshRestoredDashboardSettings,
  openSettings,
  closeSettings,
  saveSettings,
  revealHomeAssistantToken,
  refreshWindowDisplaySettings,
} from './settings/form.js';
export { handleProfileSyncStatusUpdate } from './settings/profile-sync.js';
export {
  syncSegmentedIndicators,
  refreshPersonalizationSectionHeights,
} from './settings/sections.js';
export { syncWeatherEffectsAvailability } from './settings/appearance.js';
export { refreshHomeAssistantAuthStatus } from './settings/connection.js';
export {
  renderAlertsListInline,
  openAlertEntityPicker,
  closeAlertEntityPicker,
  openAlertConfigModal,
  closeAlertConfigModal,
  saveAlert,
  testAlert,
} from './settings/alerts.js';
export {
  refreshDesktopBlur,
  refreshDesktopIntegrationIfHotkeysChanged,
  initializePopupHotkey,
} from './settings/hotkeys.js';
export { openSupportDevelopment } from './support-development.js';
export { profileSyncNeedsAttention } from './profile-sync-attention.js';

bindCallbacks({
  renderPrimaryCardsEntityList,
  renderCustomEntityIconsList,
  updateProfileSyncStatusUi,
  reopenSettingsWithConfig,
  relocalizeOpenSettings,
});
