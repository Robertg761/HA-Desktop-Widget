'use strict';

const commandPermissions = Object.freeze({
  lock_screen: 'allowLockScreen',
  sleep_computer: 'allowSleepComputer',
  media_play_pause: 'allowMediaPlayPause',
  media_mute: 'allowMediaMute',
});

/**
 * @param {import('../types/ha').WidgetConfig['ui'] | null} ui
 * @returns {string[]}
 */
function optionalCapabilities(ui) {
  const capabilities = [];
  if (ui?.reportPcSystemMetrics === true) capabilities.push('system_metrics');
  if (ui?.reportPcActiveApp === true) capabilities.push('active_app');
  for (const [action, key] of Object.entries(commandPermissions)) {
    if (ui?.[key] === true) capabilities.push(action);
  }
  return capabilities;
}

module.exports = { commandPermissions, optionalCapabilities };
