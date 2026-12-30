/** Public device and dashboard rendering API. Wire callbacks only after all controllers have loaded. */
import { bindCallbacks } from './ui/callbacks.js';
import { exitReorganizeMode, addRemoveButtons } from './ui/reorganize.js';
import {
  renderQuickControls,
  renderActiveTab,
  updateEntityInUI,
  resyncDesktopPinFromState,
} from './ui/dashboard.js';
import { switchQuickAccessPage } from './ui/pages.js';
import { refreshVisibleEntityCache, renderPrimaryCards } from './ui/primary-cards.js';
import {
  convertDynamicPageToManual,
  showEditPageSourceModal,
  showAddPageModal,
} from './ui/page-editor.js';
import { openEntityControls } from './ui/actions.js';
import { populateQuickControlsList } from './ui/entity-picker.js';

export {
  closeAllEntityDetailDialogs,
  ensureEntityCacheScope,
  runEntityAction,
  describeServiceErrorMessage,
  isConnectionServiceError,
} from './ui/entities.js';
export {
  moveQuickAccessTileToPage,
  toggleReorganizeMode,
  enterReorganizeMode,
  exitReorganizeMode,
  openTileSettings,
  showDesktopPinnedToast,
} from './ui/reorganize.js';
export { updateMediaTile, callMediaTileService } from './ui/media-card.js';
export {
  getQuickAccessTileChartType,
  getQuickAccessTileGaugeRange,
  setQuickAccessTileChartType,
  setQuickAccessTileGaugeRange,
  isEntityInTray,
} from './ui/tile-options.js';
export { getTodoActiveCount } from './ui/tasks.js';
export { renderQuickControls, renderActiveTab, updateEntityInUI } from './ui/dashboard.js';
export {
  getActiveQuickAccessEntityIds,
  applyPageRules,
  switchQuickAccessPage,
} from './ui/pages.js';
export {
  updateTimeDisplay,
  renderPrimaryCards,
  isEntityVisible,
  getTickTargets,
  refreshVisibleEntityCache,
} from './ui/primary-cards.js';
export {
  describeQuickAccessTile,
  getQuickAccessTileControls,
  executeQuickAccessControl,
} from './ui/tile-status.js';
export {
  isRightNowPageShowing,
  refreshRightNowPage,
  invalidateRightNowRegistry,
  leaveRightNowPage,
  hideEntityFromRightNow,
} from './ui/right-now.js';
export {
  showAddPageModal,
  showEditPageSourceModal,
  convertDynamicPageToManual,
  restoreDashboard,
} from './ui/page-editor.js';
export {
  updateWeatherFromHA,
  updateWeatherEffects,
  openWeatherForecastDialog,
  closeWeatherForecastDialog,
  populateWeatherEntitiesList,
  selectWeatherEntity,
  getWeatherEffectForState,
} from './ui/weather.js';
export { updateMediaSeekBar, getMediaSeekTarget } from './ui/media-time.js';
export { addComparisonGraphTile } from './ui/graph-editor.js';
export { loadCameraPlayback } from './ui/camera-playback.js';
export { fitDesktopPinTexts } from './ui/pin-fit.js';
export {
  handleDesktopPinActionRequest,
  renderDesktopPinnedTile,
  renderDesktopStrip,
  getDesktopPinTickTargets,
  updateDesktopPinLiveDisplays,
} from './ui/desktop-pins.js';
export { openUnavailableEntityRepair } from './ui/repairs.js';
export { requestAlarmCode } from './ui/helper-dialogs.js';
export { getCalendarDescriptionText } from './ui/task-details.js';
export { callMediaPlayerService } from './ui/media-details.js';
export {
  executeHotkeyAction,
  executeEntityPrimaryAction,
  openEntityControls,
  openEntityDetailModal,
} from './ui/actions.js';
export { openEntityActivityTimeline } from './ui/timeline.js';
export { updateTimerDisplays, updateDateDisplays } from './ui/clock.js';
export { populateQuickControlsList } from './ui/entity-picker.js';
export { initUpdateUI, relocalizeUpdateStatus } from './ui/updates.js';
export { openEntityInHomeAssistant, openHomeAssistantDashboard } from './ha-open-link.js';

bindCallbacks({
  switchQuickAccessPage,
  exitReorganizeMode,
  renderQuickControls,
  convertDynamicPageToManual,
  showEditPageSourceModal,
  showAddPageModal,
  refreshVisibleEntityCache,
  renderPrimaryCards,
  renderActiveTab,
  addRemoveButtons,
  updateEntityInUI,
  resyncDesktopPinFromState,
  populateQuickControlsList,
  openEntityControls,
});
