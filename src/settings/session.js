/** Track the active dialog hooks and fields explicitly touched since opening. */

const sessionDraft = {
  settingsUiHooks: null,
  settingsTouchedKeys: new Set(),
};

function isSettingsModalOpen() {
  const modal = document.getElementById('settings-modal');
  return !!modal && !modal.classList.contains('hidden') && modal.style.display !== 'none';
}

// Synced settings the user has changed since the form opened ('key' or
// 'ui.key'). An explicit choice wins even when it equals the value the form
// opened with. Native controls are tracked through their input and change
// events (SETTINGS_CONTROL_KEYS); button-style pickers mark themselves where
// they change their pending value, so merely opening a picker counts as nothing.

function markSettingsTouched(...keys) {
  keys.forEach((key) => sessionDraft.settingsTouchedKeys.add(key));
}

export { sessionDraft, isSettingsModalOpen, markSettingsTouched };
