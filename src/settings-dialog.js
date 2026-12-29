import content from './settings-content.html?raw';
import * as settings from './settings.js';
import * as hotkeys from './hotkeys.js';
import * as alerts from './alerts.js';
import * as dialogs from './dialogs.js';
import * as uiUtils from './ui-utils.js';
import state from './state.js';
import configStore from './config-store.js';
import log from './logger.js';
import { t, isolateLtr, translateDocument } from './i18n.js';
import { applyCloseButtonIcons } from './icons.js';
import { bindDashboardSettings } from './dashboard-tools.js';
import { animateEnter, syncSlidingIndicator } from './motion.js';
import {
  bindTabListKeyboard,
  bindTabListOrientation,
  bindTabTooltips,
  syncRovingTabIndex,
} from './tab-navigation.js';

// Disabling a toggle while main applies it drops keyboard focus to the page. Put it back unless
// the user has moved on meanwhile.
function reenableSettingsToggle(toggle, hadFocus) {
  toggle.disabled = false;
  if (hadFocus && (!document.activeElement || document.activeElement === document.body)) {
    toggle.focus();
  }
}

export function mountSettings(applyPlatformKeyNames) {
  const modal = document.getElementById('settings-modal');
  if (modal && !modal.firstElementChild) {
    modal.innerHTML = content;
    applyPlatformKeyNames();
    translateDocument(modal);
    applyCloseButtonIcons(modal);
    bindDashboardSettings();
  }
  wireSettings();
  return settings;
}

function wireSettings() {
  const closeSettingsBtn = document.getElementById('close-settings');
  if (closeSettingsBtn) closeSettingsBtn.onclick = settings.closeSettings;

  const cancelSettingsBtn = document.getElementById('cancel-settings');
  if (cancelSettingsBtn) cancelSettingsBtn.onclick = settings.closeSettings;

  const saveSettingsBtn = document.getElementById('save-settings');
  if (saveSettingsBtn) saveSettingsBtn.onclick = settings.saveSettings;

  const viewLogsBtn = document.getElementById('view-logs-btn');
  if (viewLogsBtn) {
    viewLogsBtn.onclick = async () => {
      try {
        const result = await window.electronAPI.openLogs();
        if (result.success) {
          log.info('Log file opened successfully');
          // The file manager opens somewhere else on the screen, or behind the widget; this says
          // that something happened, and where the file is.
          dialogs.showToast(
            t('Showing the log file: {{path}}', { path: isolateLtr(result.path) }),
            'info',
            5000
          );
        } else {
          log.error('Failed to open log file:', result.error);
          // No file manager answered (a bare window manager), so hand over the path instead.
          const copied = result.path ? await uiUtils.copyTextToClipboard(result.path) : false;
          dialogs.showToast(
            copied
              ? t('No file manager opened. The path of the log file was copied: {{path}}', {
                  path: isolateLtr(result.path),
                })
              : t('Failed to open log file: {{error}}', { error: result.error }),
            'error',
            8000
          );
        }
      } catch (error) {
        log.error('Error opening log file:', error);
        dialogs.showToast(
          t('Error opening log file: {{error}}', { error: error.message }),
          'error'
        );
      }
    };
  }

  // Opacity slider handler with real-time preview
  // Scale: 1-100 where 1 = 50% opacity, 100 = 100% opacity
  const opacitySlider = document.getElementById('opacity-slider');
  if (opacitySlider && document.getElementById('opacity-value')) {
    opacitySlider.addEventListener('input', () => {
      // The readout shows the opacity the position stands for (0.5-1.0), as a percentage.
      settings.updateOpacityReadout?.();
      // Apply preview without persisting
      if (settings.previewWindowEffects) {
        settings.previewWindowEffects();
      }
    });
  }

  const frostedGlassToggle = document.getElementById('frosted-glass');
  if (frostedGlassToggle) {
    frostedGlassToggle.addEventListener('change', () => {
      if (settings.syncWeatherEffectsAvailability) {
        settings.syncWeatherEffectsAvailability({ showWarning: true });
      }
      if (settings.previewWindowEffects) {
        settings.previewWindowEffects();
      }
      void settings.refreshDesktopBlur?.();
    });
  }

  const weatherEffectsToggle = document.getElementById('weather-effects-enabled');
  const weatherOverrideSelect = document.getElementById('weather-override-select');
  const weatherOverrideGroup = document.getElementById('weather-override-group');
  if (weatherEffectsToggle) {
    weatherEffectsToggle.addEventListener('change', () => {
      const canEnableWeatherEffects = settings.syncWeatherEffectsAvailability
        ? settings.syncWeatherEffectsAvailability({ showWarning: true })
        : true;
      if (weatherOverrideGroup) {
        weatherOverrideGroup.style.display =
          canEnableWeatherEffects && weatherEffectsToggle.checked ? '' : 'none';
      }
      if (settings.previewWindowEffects) {
        settings.previewWindowEffects();
      }
    });
  }

  if (weatherOverrideSelect) {
    weatherOverrideSelect.addEventListener('change', () => {
      if (settings.previewWindowEffects) {
        settings.previewWindowEffects();
      }
    });
  }

  // Wire up alerts management
  const closeAlertEntityPickerBtn = document.getElementById('close-alert-entity-picker');
  if (closeAlertEntityPickerBtn) {
    closeAlertEntityPickerBtn.onclick = settings.closeAlertEntityPicker;
  }

  const closeAlertConfigBtn = document.getElementById('close-alert-config');
  if (closeAlertConfigBtn) {
    closeAlertConfigBtn.onclick = settings.closeAlertConfigModal;
  }

  const saveAlertBtn = document.getElementById('save-alert');
  if (saveAlertBtn) {
    saveAlertBtn.onclick = settings.saveAlert;
  }

  const testAlertBtn = document.getElementById('test-alert');
  if (testAlertBtn) {
    testAlertBtn.onclick = settings.testAlert;
  }

  const cancelAlertBtn = document.getElementById('cancel-alert');
  if (cancelAlertBtn) {
    cancelAlertBtn.onclick = settings.closeAlertConfigModal;
  }

  const globalHotkeysEnabled = document.getElementById('global-hotkeys-enabled');
  if (globalHotkeysEnabled) {
    globalHotkeysEnabled.onchange = async (e) => {
      const requestedEnabled = !!e.target.checked;
      const previousEnabled = !!state.CONFIG.globalHotkeys?.enabled;
      const hotkeysSection = document.getElementById('hotkeys-section');
      const hadFocus = document.activeElement === e.target;
      e.target.disabled = true;
      try {
        const success = await hotkeys.toggleHotkeys(requestedEnabled);
        const appliedEnabled = success ? requestedEnabled : previousEnabled;
        e.target.checked = appliedEnabled;
        if (hotkeysSection) {
          hotkeysSection.style.display = appliedEnabled ? 'block' : 'none';
        }
      } finally {
        reenableSettingsToggle(e.target, hadFocus);
      }
    };
  }

  const entityAlertsEnabled = document.getElementById('entity-alerts-enabled');
  if (entityAlertsEnabled) {
    entityAlertsEnabled.onchange = async (e) => {
      const requestedEnabled = !!e.target.checked;
      const previousEnabled = !!state.CONFIG.entityAlerts?.enabled;
      const alertsSection = document.getElementById('alerts-section');
      const hadFocus = document.activeElement === e.target;
      e.target.disabled = true;
      try {
        const success = await alerts.toggleAlerts(requestedEnabled);
        const appliedEnabled = success ? requestedEnabled : previousEnabled;
        e.target.checked = appliedEnabled;
        if (alertsSection) {
          alertsSection.style.display = appliedEnabled ? 'block' : 'none';
        }
        if (appliedEnabled) {
          settings.renderAlertsListInline();
        }
      } finally {
        reenableSettingsToggle(e.target, hadFocus);
      }
    };
  }

  // Home Assistant's own notifications on the desktop; its own switch, which entity alerts being
  // off does not turn off. Applies at once, like the entity alerts switch beside it.
  const persistentNotificationToasts = document.getElementById('persistent-notification-toasts');
  if (persistentNotificationToasts) {
    persistentNotificationToasts.onchange = async (e) => {
      const requested = !!e.target.checked;
      const previous = state.CONFIG.entityAlerts?.persistentNotifications !== false;
      const hadFocus = document.activeElement === e.target;
      e.target.disabled = true;
      try {
        const result = await window.electronAPI.setPersistentNotificationToasts(requested);
        if (result?.success) {
          // Main saved it; the config here says so too.
          void configStore.update(
            (config) => {
              config.entityAlerts = {
                ...(config.entityAlerts || { enabled: false, alerts: {} }),
                persistentNotifications: requested,
              };
            },
            { persist: false }
          );
        } else {
          e.target.checked = previous;
          dialogs.showToast(result?.error || t('Error toggling alerts'), 'error', 3000);
        }
      } catch (error) {
        log.error('Failed to save the Home Assistant notifications setting:', error);
        e.target.checked = previous;
        dialogs.showToast(t('Error toggling alerts'), 'error', 2000);
      } finally {
        reenableSettingsToggle(e.target, hadFocus);
      }
    };
  }

  document.querySelectorAll('.modal-tabs .tab-link').forEach((button) => {
    button.addEventListener('click', () => {
      const tab = button.dataset.tab;
      document.querySelectorAll('.modal-tabs .tab-link').forEach((btn) => {
        btn.classList.remove('active');
        btn.setAttribute('aria-selected', 'false');
      });
      button.classList.add('active');
      button.setAttribute('aria-selected', 'true');
      syncRovingTabIndex(button.closest('.modal-tabs').querySelectorAll('.tab-link'), button);
      document
        .querySelectorAll('.modal-body .tab-content')
        .forEach((content) => content.classList.remove('active'));
      const activeContent = document.getElementById(`${tab}-tab`);
      activeContent.classList.add('active');
      // Each page opens at its top rather than at the previous page's scroll position.
      const settingsBody = button.closest('.modal-content')?.querySelector('.modal-body');
      if (settingsBody) settingsBody.scrollTop = 0;
      syncSlidingIndicator(button.closest('.modal-tabs'), button);
      animateEnter(activeContent.children, { direction: 0, maxStagger: 5 });
      settings.syncSegmentedIndicators(activeContent);
      if (tab === 'personalization' || tab === 'dashboard') {
        requestAnimationFrame(() => {
          settings.refreshPersonalizationSectionHeights();
        });
      }
      if (tab === 'hotkeys') {
        hotkeys.renderHotkeysTab();
      }
    });
  });

  // The rail is a column, and a row in a narrow window: either pair of arrows moves along it,
  // and it says which it is.
  document.querySelectorAll('.modal-tabs').forEach((tabList) => {
    bindTabListKeyboard(tabList, '.tab-link', { orientation: 'both' });
    bindTabListOrientation(tabList);
    bindTabTooltips(tabList, '.tab-link');
  });

  const hotkeySearch = document.getElementById('hotkey-entity-search');
  if (hotkeySearch) {
    hotkeySearch.addEventListener('input', hotkeys.scheduleHotkeysTabRender);
  }

  const hotkeysList = document.getElementById('hotkeys-list');
  if (hotkeysList) {
    hotkeysList.addEventListener('keydown', (event) => {
      if (event.target.classList.contains('hotkey-input') && ['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        event.target.click();
      }
    });
    hotkeysList.addEventListener('click', async (e) => {
      const target = e.target;
      if (target.classList.contains('hotkey-input')) {
        // The same recorder as the tile menu's Add Hotkey, so both say the same things about a
        // clash, a hotkey saved while the switch is off, and the action picked in this row.
        const actionSelect = target.parentElement.querySelector('.hotkey-action-select');
        await hotkeys.assignHotkeyToEntity(target.dataset.entityId, {
          action: actionSelect?.value,
        });
      } else if (target.closest('.btn-clear-hotkey')) {
        // The click lands on the icon inside the button as often as on the button.
        const controls = target.closest('.hotkey-input-container');
        const entityId = controls?.querySelector('.hotkey-input')?.dataset.entityId;
        if (!entityId) return;
        if (await hotkeys.clearEntityHotkey(entityId)) {
          // The list was rebuilt under the Clear button, which is hidden now there is nothing to
          // clear; the row's own field is where the keyboard goes on.
          hotkeysList
            .querySelector(`.hotkey-input[data-focus-key="hotkey-input:${entityId}"]`)
            ?.focus();
        }
      }
    });
  }
}
