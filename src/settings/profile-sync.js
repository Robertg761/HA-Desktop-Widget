/** Configure synchronization, encryption, backup restoration and status messages. */
import { applyDesktopAppearance } from '../desktop-appearance.js';
import { clearFieldError, showFieldError } from '../field-errors.js';
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import {
  applyTheme,
  applyAccentTheme,
  applyBackgroundTheme,
  applyUiPreferences,
  applyWindowEffects,
} from '../ui-utils.js';
import { showToast, showConfirm } from '../dialogs.js';
import { formatNumber, t } from '../i18n.js';
import { formatClockDateTime, formatList } from '../format.js';
import { reopenSettingsWithConfig } from './callbacks.js';
import {
  CLOUD_SYNC_PRIVACY_URL,
  CLOUD_SYNC_TERMS_URL,
  cloudSyncDraft,
  isCloudSyncSelected,
  syncCloudSyncProviderOption,
  renderCloudSyncAccount,
  updateProfileSyncProviderRows,
  refreshCloudSyncAccount,
  signOutOtherCloudSyncDevices,
  signInToCloudSync,
  signOutOfCloudSync,
  openCloudSyncBilling,
  deleteCloudSyncAccount,
} from './cloud-sync.js';

let profileSyncStatusCache = null;

let profileSyncErrorObserver = null;

const PROFILE_SYNC_DEFAULT_FILE_NAME = 'ha-widget-profile-sync.json';

// Main enforces the same minimum (PROFILE_SYNC_MIN_PASSPHRASE_LENGTH in main.js); checking it
// here keeps a short passphrase from ever reaching a half-saved state.
const PROFILE_SYNC_MIN_PASSPHRASE_LENGTH = 8;

const PROFILE_SYNC_HELP_URL = 'https://github.com/Robertg761/HA-Desktop-Widget#profile-sync';

const PROFILE_SYNC_SCOPE_PRESETS = new Set(['all', 'visual', 'quick_access', 'custom']);

const PROFILE_SYNC_SCOPE_SECTION_KEYS = [
  'quickAccessLayout',
  'visualPersonalization',
  'automationAlerts',
  'connectionMediaPreferences',
];

const PROFILE_SYNC_SCOPE_SECTION_INPUT_IDS = {
  quickAccessLayout: 'profile-sync-scope-quick-access-layout',
  visualPersonalization: 'profile-sync-scope-visual-personalization',
  automationAlerts: 'profile-sync-scope-automation-alerts',
  connectionMediaPreferences: 'profile-sync-scope-connection-media-preferences',
};

function getDefaultProfileSyncConfig() {
  return {
    enabled: false,
    provider: 'cloudFile',
    cloudFilePath: '',
    syncScope: {
      preset: 'all',
      sections: {
        quickAccessLayout: true,
        visualPersonalization: true,
        automationAlerts: true,
        connectionMediaPreferences: true,
      },
    },
    intervalMinutes: 5,
    encryptionEnabled: false,
    rememberPassphrase: false,
    passphraseEncrypted: false,
    lastSyncAt: null,
    lastSyncStatus: 'idle',
    lastSyncError: '',
  };
}

function normalizeProfileSyncScopePreset(value) {
  if (typeof value !== 'string') return 'all';
  const normalized = value.trim().toLowerCase();
  if (normalized === 'quickaccess') return 'quick_access';
  if (!PROFILE_SYNC_SCOPE_PRESETS.has(normalized)) return 'all';
  return normalized;
}

function resolveProfileSyncScopeSections(preset, sectionsInput = {}) {
  if (preset === 'all') {
    return {
      quickAccessLayout: true,
      visualPersonalization: true,
      automationAlerts: true,
      connectionMediaPreferences: true,
    };
  }

  if (preset === 'visual') {
    return {
      quickAccessLayout: false,
      visualPersonalization: true,
      automationAlerts: false,
      connectionMediaPreferences: false,
    };
  }

  if (preset === 'quick_access') {
    return {
      quickAccessLayout: true,
      visualPersonalization: false,
      automationAlerts: false,
      connectionMediaPreferences: false,
    };
  }

  return {
    quickAccessLayout: !!sectionsInput.quickAccessLayout,
    visualPersonalization: !!sectionsInput.visualPersonalization,
    automationAlerts: !!sectionsInput.automationAlerts,
    connectionMediaPreferences: !!sectionsInput.connectionMediaPreferences,
  };
}

function normalizeProfileSyncScope(input) {
  const defaultScope = getDefaultProfileSyncConfig().syncScope;
  if (!input || typeof input !== 'object') return defaultScope;
  const preset = normalizeProfileSyncScopePreset(input.preset);
  const sections = resolveProfileSyncScopeSections(
    preset,
    input.sections && typeof input.sections === 'object' ? input.sections : {}
  );
  return { preset, sections };
}

function trimTrailingPathSeparators(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\/+$/.test(raw)) return '/';
  if (/^\\+$/.test(raw)) return '\\';
  const windowsRootMatch = raw.match(/^([A-Za-z]:)[\\/]+$/);
  if (windowsRootMatch) {
    const separator = raw.includes('\\') ? '\\' : '/';
    return `${windowsRootMatch[1]}${separator}`;
  }
  return raw.replace(/[\\/]+$/, '');
}

function deriveProfileSyncFolderPath(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  const trimmed = filePath.trim();
  if (!trimmed) return '';
  const normalized = trimTrailingPathSeparators(trimmed);
  if (!normalized) return '';
  const separatorIndex = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (separatorIndex < 0) return normalized;
  if (separatorIndex === 0) return normalized.charAt(0);
  if (separatorIndex === 2 && /^[A-Za-z]:[\\/]/.test(normalized)) return normalized.slice(0, 3);
  return normalized.slice(0, separatorIndex);
}

function buildProfileSyncFilePathFromFolder(folderPath) {
  const normalizedFolder = trimTrailingPathSeparators(folderPath);
  if (!normalizedFolder) return '';
  const separator = /[\\/]$/.test(normalizedFolder)
    ? ''
    : normalizedFolder.includes('\\')
      ? '\\'
      : '/';
  return `${normalizedFolder}${separator}${PROFILE_SYNC_DEFAULT_FILE_NAME}`;
}

function withProfileSyncDefaults(profileSync) {
  const filled = { ...getDefaultProfileSyncConfig(), ...(profileSync || {}) };
  filled.syncScope = normalizeProfileSyncScope(filled.syncScope);
  return filled;
}

// Fills in profile sync's defaults: in `targetConfig` (a config being built), or else in the config
// the renderer holds, which goes through the config store like any other change.
function ensureProfileSyncConfig(targetConfig) {
  if (targetConfig) {
    targetConfig.profileSync = withProfileSyncDefaults(targetConfig.profileSync);
    return targetConfig.profileSync;
  }
  const current = state.CONFIG.profileSync;
  if (JSON.stringify(withProfileSyncDefaults(current)) !== JSON.stringify(current)) {
    void configStore.update(
      (config) => {
        config.profileSync = withProfileSyncDefaults(config.profileSync);
      },
      { persist: false }
    );
  }
  return state.CONFIG.profileSync;
}

function formatProfileSyncTimestamp(isoString) {
  if (!isoString) return t('never');
  const value = Date.parse(isoString);
  if (Number.isNaN(value)) return t('never');
  return formatClockDateTime(value);
}

const PROFILE_SYNC_SECTION_LABEL_KEYS = {
  quickAccessLayout: 'Quick Access and layout',
  visualPersonalization: 'Appearance',
  automationAlerts: 'Alerts',
  connectionMediaPreferences: 'Weather and media',
};

function formatProfileSyncSectionList(sectionKeys = []) {
  const labels = sectionKeys
    .map((key) =>
      PROFILE_SYNC_SECTION_LABEL_KEYS[key] ? t(PROFILE_SYNC_SECTION_LABEL_KEYS[key]) : ''
    )
    .filter(Boolean);
  return formatList(labels);
}

/**
 * The status line: what sync is doing, when it last worked, and who last changed
 * the file, in sentences rather than raw state codes.
 */
function describeProfileSyncStatus(status = {}) {
  if (status.inFlight) return t('Sync in progress...');
  const lastSuccess = formatProfileSyncTimestamp(status.lastSuccessfulSyncAt);
  if (status.needsResolution) return t('Waiting for your choice below.');
  const parts = [];
  if (status.lastSyncStatus === 'error') {
    parts.push(t('The last sync failed. Last successful sync: {{time}}.', { time: lastSuccess }));
  } else if (status.lastSuccessfulSyncAt) {
    parts.push(t('Up to date. Last synced {{time}}.', { time: lastSuccess }));
  } else {
    parts.push(t('Not synced yet.'));
  }
  if (status.lastRemoteUpdatedAt && status.lastSyncStatus !== 'error') {
    const time = formatProfileSyncTimestamp(status.lastRemoteUpdatedAt);
    parts.push(
      status.lastRemoteUpdatedByThisDevice
        ? t('This computer last changed the sync file {{time}}.', { time })
        : t('Another computer last changed the sync file {{time}}.', { time })
    );
  }
  const summary = status.lastRunSummary;
  const replaced = [
    ...new Set([...(summary?.replacedLocal || []), ...(summary?.replacedRemote || [])]),
  ];
  if (replaced.length > 0 && status.lastSyncStatus !== 'error') {
    parts.push(
      t(
        'Both computers changed {{sections}}, so the newer change was kept and the other was backed up.',
        { sections: formatProfileSyncSectionList(replaced) }
      )
    );
  }
  const stale = summary?.staleRemote || [];
  if (stale.length > 0 && status.lastSyncStatus !== 'error') {
    parts.push(
      t(
        "The sync file held an older copy of {{sections}}, so this computer's settings were kept and the older copy was backed up.",
        { sections: formatProfileSyncSectionList(stale) }
      )
    );
  }
  const heldBack = summary?.heldBack || [];
  if (heldBack.length > 0 && status.lastSyncStatus !== 'error') {
    parts.push(
      t(
        "This computer's {{sections}} settings hold a value your other computers cannot read, so they were not synced.",
        { sections: formatProfileSyncSectionList(heldBack) }
      )
    );
  }
  return parts.join(' ');
}

/**
 * Error text stays at two lines until asked for, so a long one cannot push the rows below it
 * down by a paragraph. The element is never hidden: it is a live region, and one that appears
 * with its text in it may not be announced.
 */
function setProfileSyncErrorExpanded(expanded) {
  document.getElementById('profile-sync-error')?.classList.toggle('is-clamped', !expanded);
  document
    .getElementById('profile-sync-error-toggle')
    ?.setAttribute('aria-expanded', String(expanded));
  updateProfileSyncErrorToggle();
}

/** Offers "Details" only when the clamped text does not fit; an open message keeps its way back. */
function updateProfileSyncErrorToggle() {
  const errorEl = document.getElementById('profile-sync-error');
  const toggle = document.getElementById('profile-sync-error-toggle');
  if (!errorEl || !toggle) return;
  const expanded = toggle.getAttribute('aria-expanded') === 'true';
  toggle.classList.toggle('hidden', !expanded && errorEl.scrollHeight <= errorEl.clientHeight + 1);
}

function setProfileSyncSettingsVisibility() {
  const enabledCheckbox = document.getElementById('profile-sync-enabled');
  const settingsContainer = document.getElementById('profile-sync-settings');
  if (!enabledCheckbox || !settingsContainer) return;
  settingsContainer.classList.toggle('hidden', !enabledCheckbox.checked);
}

function updateProfileSyncStatusUi(status, { syncFormState = false } = {}) {
  if (!status || typeof status !== 'object') return;
  profileSyncStatusCache = status;
  // Main can publish sync status while a reloaded renderer is still fetching config.
  // Keep the status, but wait for configuration before rendering its controls.
  if (!state.CONFIG) return;

  const statusEl = document.getElementById('profile-sync-status');
  const errorEl = document.getElementById('profile-sync-error');
  const resolutionEl = document.getElementById('profile-sync-resolution');
  const enabledCheckbox = document.getElementById('profile-sync-enabled');
  const settingsContainer = document.getElementById('profile-sync-settings');
  const passphraseHint = document.getElementById('profile-sync-passphrase-group');
  const folderInput = document.getElementById('profile-sync-folder-path');

  if (syncFormState && enabledCheckbox) {
    enabledCheckbox.checked = !!status.enabled;
  }
  if (syncFormState && settingsContainer) {
    settingsContainer.classList.toggle('hidden', !status.enabled);
  }

  if (statusEl) {
    statusEl.textContent = describeProfileSyncStatus(status);
    // The spinner sits in the line's own text, so a run starting moves nothing.
    statusEl.dataset.busy = status.inFlight ? 'true' : 'false';
  }

  if (status.cloudSync) {
    cloudSyncDraft.cloudSyncInfo = { ...(cloudSyncDraft.cloudSyncInfo || {}), ...status.cloudSync };
    if (!status.cloudSync.signedIn) cloudSyncDraft.cloudSyncInfo.account = null;
    syncCloudSyncProviderOption(!!status.cloudSync.available);
    if (isCloudSyncSelected()) renderCloudSyncAccount();
  }

  if (errorEl) {
    const warning = status.passphraseWarning || '';
    const errorText = status.lastSyncError || '';
    const rewriteWarning = status.remoteRewritePending
      ? t('The remote profile still needs its encryption update. Use Sync up to retry.')
      : '';
    const pendingEncryptionWarning =
      typeof status.encryptionChangePending === 'boolean'
        ? status.encryptionChangePending
          ? t(
              'Encryption is not on yet. Enter a passphrase of at least 8 characters and save to finish, or press Cancel change. Sync is paused until then.'
            )
          : t(
              'Encryption is not off yet. Enter the current passphrase and save to finish, or press Cancel change. Sync is paused until then.'
            )
        : '';
    const recoveryWarning = status.rewriteRecoveryInvalid
      ? t(
          'The protected sync-key recovery record is invalid. Sync is paused to prevent an unsafe overwrite; restore a known-good config backup before retrying.'
        )
      : status.rewriteRecoveryRequired
        ? t(
            'A protected sync-key recovery is pending. Use Sync up to resume it; sync remains paused if the remote changed.'
          )
        : '';
    const messages = [
      warning,
      errorText,
      rewriteWarning,
      pendingEncryptionWarning,
      recoveryWarning,
    ].filter(Boolean);
    // A message already open stays open when the same text arrives again.
    const sameMessages = errorEl.textContent === messages.join('');
    // One line per message: run together they read as a single garbled sentence.
    errorEl.replaceChildren(
      ...messages.flatMap((message, index) =>
        index === 0 ? [message] : [document.createElement('br'), message]
      )
    );
    if (!sameMessages) setProfileSyncErrorExpanded(false);
    updateProfileSyncErrorToggle();
  }

  if (resolutionEl) {
    resolutionEl.classList.toggle('hidden', !status.needsResolution);
    const resolutionHelp = resolutionEl.querySelector('#profile-sync-resolution-text');
    const uploadButton = resolutionEl.querySelector('#profile-sync-resolve-upload');
    const remoteButton = resolutionEl.querySelector('#profile-sync-resolve-remote');
    if (status.resolutionRetryRequired) {
      if (resolutionHelp) {
        resolutionHelp.textContent = t(
          'The first-time conflict check did not complete. Retry it before syncing.'
        );
      }
      if (uploadButton) uploadButton.textContent = t('Retry conflict check');
      if (remoteButton) remoteButton.classList.add('hidden');
    } else if (status.damagedConflictSections?.length) {
      // The file's copy is unreadable, so only this computer's can be kept.
      if (resolutionHelp) {
        resolutionHelp.textContent = t(
          "The sync file's {{sections}} settings are damaged. Keep this computer's settings to repair them; the damaged copy is backed up first.",
          { sections: formatProfileSyncSectionList(status.damagedConflictSections) }
        );
      }
      if (uploadButton) uploadButton.textContent = t('This computer (upload)');
      if (remoteButton) remoteButton.classList.add('hidden');
    } else {
      if (resolutionHelp) {
        const sections = formatProfileSyncSectionList(status.conflictSections);
        resolutionHelp.textContent = sections
          ? t(
              "This computer and the sync file have different settings for {{sections}}. Keep this computer's settings and upload them, or replace them with the sync file's. Either way, the replaced settings are backed up.",
              { sections }
            )
          : t(
              "This computer and the sync file have different settings. Keep this computer's settings and upload them, or replace them with the sync file's. Either way, the replaced settings are backed up."
            );
      }
      if (uploadButton) uploadButton.textContent = t('This computer (upload)');
      if (remoteButton) remoteButton.classList.remove('hidden');
    }
  }

  renderProfileSyncFolderWarnings(status);

  // The status line says a sync is running; a second press would only be turned away.
  ['profile-sync-now', 'profile-sync-push-now', 'profile-sync-pull-now'].forEach((id) => {
    const button = document.getElementById(id);
    if (button) button.disabled = !!status.inFlight;
  });

  const clearPassphraseButton = document.getElementById('profile-sync-clear-passphrase');
  if (clearPassphraseButton) {
    clearPassphraseButton.classList.toggle('hidden', !status.passphraseStored);
  }

  if (passphraseHint) {
    const profileSync = ensureProfileSyncConfig();
    passphraseHint.classList.toggle(
      'hidden',
      !status.enabled ||
        (!profileSync.encryptionEnabled && typeof status.encryptionChangePending !== 'boolean')
    );
  }

  if (
    folderInput &&
    !folderInput.value.trim() &&
    typeof status.cloudFilePath === 'string' &&
    status.cloudFilePath.trim()
  ) {
    const derivedFolder = deriveProfileSyncFolderPath(status.cloudFilePath);
    setProfileSyncFolderField(derivedFolder || status.cloudFilePath);
  }

  updateProfileSyncPassphraseFields();
}

/**
 * Keeps the passphrase fields in step with the encryption switch and the sync state: the
 * hint for a passphrase already saved, the second field that catches a typo while one is
 * being chosen, and the way out of a change that is waiting.
 */
function updateProfileSyncPassphraseFields() {
  const status = profileSyncStatusCache || {};
  const encryption = document.getElementById('profile-sync-encryption-enabled');
  const confirmGroup = document.getElementById('profile-sync-passphrase-confirm-group');
  const passphraseInput = document.getElementById('profile-sync-passphrase');
  const cancelChange = document.getElementById('profile-sync-cancel-encryption-change');

  // A typo is locked in wherever a passphrase is chosen: a new key for the file, or one in
  // use replaced, which re-encrypts it. One in use may be saved, or held only for this
  // session; main rekeys the file either way. Joining a file that is already encrypted needs
  // no second field, because a wrong passphrase is refused on the spot. The renderer cannot
  // tell a retyped passphrase from a new one, so any text typed over one in use asks twice.
  const passphraseInUse = !!status.passphraseStored || !!status.passphraseActive;
  const choosingPassphrase = passphraseInUse
    ? !!passphraseInput?.value.trim()
    : status.remoteEncrypted !== true;
  if (confirmGroup) {
    confirmGroup.classList.toggle('hidden', !encryption?.checked || !choosingPassphrase);
  }
  if (passphraseInput) {
    passphraseInput.placeholder = status.passphraseStored
      ? t('Saved on this device. Type a new one to change it.')
      : t('Enter passphrase (min 8 chars)');
  }
  if (cancelChange) {
    cancelChange.classList.toggle('hidden', typeof status.encryptionChangePending !== 'boolean');
  }
}

function setProfileSyncPassphraseRevealed(revealed) {
  const reveal = document.getElementById('profile-sync-passphrase-reveal');
  ['profile-sync-passphrase', 'profile-sync-passphrase-confirm'].forEach((id) => {
    const input = document.getElementById(id);
    if (input) input.type = revealed ? 'text' : 'password';
  });
  // The label stays put: aria-pressed tells a screen reader which way it is set, and the
  // stylesheet draws the pressed state.
  if (reveal) reveal.setAttribute('aria-pressed', String(revealed));
}

/**
 * Renders the warning codes main sends alongside the sync status. These cover
 * setups that report a healthy sync while sharing nothing, so they are shown even
 * when lastSyncStatus is 'success'.
 */
function renderProfileSyncFolderWarnings(status) {
  const hintEl = document.getElementById('profile-sync-provider-hint');
  if (!hintEl) return;

  const warnings = Array.isArray(status.folderWarnings) ? status.folderWarnings : [];
  const messages = warnings
    .map((code) => {
      if (code === 'unsynced_folder') {
        return t(
          'This folder is on this device only, so nothing is shared. Choose a folder your cloud or sync client keeps in sync.'
        );
      }
      if (code === 'google_drive_linux') {
        return t(
          'Google Drive has no official Linux client. Use a third-party client such as Insync or rclone, or switch to Syncthing.'
        );
      }
      if (code === 'conflict_copies') {
        const count = Array.isArray(status.conflictCopies) ? status.conflictCopies.length : 0;
        return t(
          'Found {{count}} conflict copy file(s) next to the sync file, which means two devices saved at once. Check the folder and delete the copies you do not need.',
          { count: formatNumber(count) }
        );
      }
      return '';
    })
    .filter(Boolean);

  hintEl.textContent = messages.join(' ');
  hintEl.classList.toggle('hidden', messages.length === 0);
}

async function refreshProfileSyncStatusUi(options = {}) {
  if (!window.electronAPI?.getProfileSyncStatus) return;
  try {
    const status = await window.electronAPI.getProfileSyncStatus();
    updateProfileSyncStatusUi(status, options);
  } catch (error) {
    log.error('Failed to refresh profile sync status:', error);
  }
}

function setProfileSyncScopeAdvancedVisibility() {
  const presetSelect = document.getElementById('profile-sync-scope-preset');
  const advanced = document.getElementById('profile-sync-scope-advanced');
  if (!presetSelect || !advanced) return;
  const preset = normalizeProfileSyncScopePreset(presetSelect.value);
  advanced.classList.toggle('hidden', preset !== 'custom');
}

function applyProfileSyncScopeToForm(syncScopeInput) {
  const scope = normalizeProfileSyncScope(syncScopeInput);
  const presetSelect = document.getElementById('profile-sync-scope-preset');
  if (presetSelect) {
    presetSelect.value = scope.preset;
    if (presetSelect.value !== scope.preset) {
      presetSelect.value = 'all';
    }
  }

  PROFILE_SYNC_SCOPE_SECTION_KEYS.forEach((sectionKey) => {
    const inputId = PROFILE_SYNC_SCOPE_SECTION_INPUT_IDS[sectionKey];
    const checkbox = document.getElementById(inputId);
    if (!checkbox) return;
    checkbox.checked = !!scope.sections[sectionKey];
  });

  setProfileSyncScopeAdvancedVisibility();
}

function readProfileSyncScopeFromForm() {
  const presetSelect = document.getElementById('profile-sync-scope-preset');
  const preset = normalizeProfileSyncScopePreset(presetSelect?.value || 'all');
  const sections = {};
  PROFILE_SYNC_SCOPE_SECTION_KEYS.forEach((sectionKey) => {
    const inputId = PROFILE_SYNC_SCOPE_SECTION_INPUT_IDS[sectionKey];
    const checkbox = document.getElementById(inputId);
    sections[sectionKey] = !!checkbox?.checked;
  });
  return normalizeProfileSyncScope({ preset, sections });
}

/** Sets the folder field. It is cut to its width, so the whole path is its tooltip. */
function setProfileSyncFolderField(folder) {
  const input = document.getElementById('profile-sync-folder-path');
  if (!input) return;
  input.value = folder;
  input.title = folder;
  // A folder was chosen, so "choose a sync folder" no longer applies.
  if (folder) clearFieldError(input);
}

/**
 * The encryption choice the form shows for the saved settings. A change that is waiting is
 * drawn as it was asked for, so saving carries it on: drawn as the old value, following the
 * on-screen advice would take the save for a cancel.
 */
function getSavedProfileSyncEncryptionChoice(profileSync) {
  return typeof profileSync.encryptionChangePending === 'boolean'
    ? profileSync.encryptionChangePending
    : !!profileSync.encryptionEnabled;
}

function applyProfileSyncConfigToForm() {
  const profileSync = ensureProfileSyncConfig();
  const enabled = document.getElementById('profile-sync-enabled');
  const provider = document.getElementById('profile-sync-provider');
  const folderPath = document.getElementById('profile-sync-folder-path');
  const interval = document.getElementById('profile-sync-interval');
  const encryption = document.getElementById('profile-sync-encryption-enabled');
  const remember = document.getElementById('profile-sync-remember-passphrase');
  const passphraseGroup = document.getElementById('profile-sync-passphrase-group');
  const passphraseInput = document.getElementById('profile-sync-passphrase');

  if (enabled) enabled.checked = !!profileSync.enabled;
  syncCloudSyncProviderOption(!!cloudSyncDraft.cloudSyncInfo?.available);
  if (provider) {
    const providerValue = profileSync.provider || 'cloudFile';
    provider.value = providerValue;
    if (provider.value !== providerValue) {
      provider.value = 'cloudFile';
    }
  }
  if (folderPath) {
    const derivedFolder = deriveProfileSyncFolderPath(profileSync.cloudFilePath || '');
    setProfileSyncFolderField(derivedFolder || profileSync.cloudFilePath || '');
  }
  if (interval) interval.value = String(profileSync.intervalMinutes || 5);
  if (encryption) encryption.checked = getSavedProfileSyncEncryptionChoice(profileSync);
  if (remember) remember.checked = !!profileSync.rememberPassphrase;
  applyProfileSyncScopeToForm(profileSync.syncScope);
  if (passphraseGroup)
    passphraseGroup.classList.toggle(
      'hidden',
      !profileSync.enabled ||
        (!profileSync.encryptionEnabled && typeof profileSync.encryptionChangePending !== 'boolean')
    );
  if (passphraseInput) passphraseInput.value = '';
  const passphraseConfirm = document.getElementById('profile-sync-passphrase-confirm');
  if (passphraseConfirm) passphraseConfirm.value = '';
  setProfileSyncPassphraseRevealed(false);

  setProfileSyncSettingsVisibility();
  updateProfileSyncPassphraseFields();
}

const PROFILE_SYNC_REPLACE_CONFIRMATIONS = {
  push: {
    title: 'Sync up',
    message:
      "Replace the sync file with this computer's settings? Your other computers receive them on their next sync. The file's current settings are backed up on this computer.",
  },
  pull: {
    title: 'Sync down',
    message:
      "Replace this computer's settings with the sync file's? This computer's current settings are backed up first.",
  },
};

function applyConfigFromProfileSync(nextConfig) {
  state.setConfig(nextConfig);
  applyProfileSyncConfigToForm();
  applyTheme(state.CONFIG.ui?.theme || 'auto');
  applyAccentTheme(state.CONFIG.ui?.accent || 'original');
  applyBackgroundTheme(state.CONFIG.ui?.background || 'original');
  applyUiPreferences(state.CONFIG.ui || {});
  applyDesktopAppearance(state.CONFIG);
  applyWindowEffects(state.CONFIG || {});
}

/** Says why a manual sync cannot run right now, or returns null when it can. */
function getProfileSyncBlockedMessage() {
  const status = profileSyncStatusCache || {};
  const saved = ensureProfileSyncConfig();
  const formScope = readProfileSyncScopeFromForm();
  const formFolder = (document.getElementById('profile-sync-folder-path')?.value || '').trim();
  const formEncryption = document.getElementById('profile-sync-encryption-enabled');
  const formDiffersFromSaved =
    !!document.getElementById('profile-sync-enabled')?.checked !== !!saved.enabled ||
    (document.getElementById('profile-sync-provider')?.value || 'cloudFile') !==
      (saved.provider || 'cloudFile') ||
    formFolder !== deriveProfileSyncFolderPath(saved.cloudFilePath || '') ||
    JSON.stringify(formScope) !== JSON.stringify(normalizeProfileSyncScope(saved.syncScope)) ||
    (!!formEncryption && formEncryption.checked !== getSavedProfileSyncEncryptionChoice(saved)) ||
    // The field is empty unless a passphrase was typed, and a typed one is not in use until saved.
    !!document.getElementById('profile-sync-passphrase')?.value.trim();
  // Sync runs against what is saved, so a switch or folder that has not been saved yet would be
  // ignored and the run would only report that sync is off, and an encryption mode or passphrase
  // that has not been saved yet would be ignored too, publishing or reading the file in the old
  // mode while the form shows another.
  if (!saved.enabled || formDiffersFromSaved) {
    return { type: 'warning', text: t('Save your settings first to start syncing.') };
  }
  if (status.needsResolution) {
    return { type: 'warning', text: t('Resolve first-time sync conflict before syncing.') };
  }
  if (typeof status.encryptionChangePending === 'boolean' && !status.rewriteRecoveryRequired) {
    return { type: 'warning', text: t('Finish or cancel the pending encryption change first.') };
  }
  if (status.inFlight) {
    return { type: 'info', text: t('A sync is already running. Try again in a moment.') };
  }
  return null;
}

/** The toast for a run main declined with a reason instead of an error. */
function describeProfileSyncDeclined(result) {
  switch (result?.reason) {
    case 'needs_resolution':
      return { type: 'warning', text: t('Resolve first-time sync conflict before syncing.') };
    case 'disabled':
      return { type: 'warning', text: t('Save your settings first to start syncing.') };
    case 'encryption_change_pending':
    case 'rewrite_pending':
      return { type: 'warning', text: t('Finish or cancel the pending encryption change first.') };
    case 'in_flight':
      return { type: 'info', text: t('A sync is already running. Try again in a moment.') };
    default:
      return { type: 'error', text: result?.error || t('Profile sync failed.') };
  }
}

async function runManualProfileSync(direction) {
  // Answer a run that cannot start before the confirmation, which warns about replacing
  // settings that nothing is going to replace.
  const blocked = getProfileSyncBlockedMessage();
  if (blocked) {
    showToast(blocked.text, blocked.type, 3500);
    return;
  }
  const confirmation = PROFILE_SYNC_REPLACE_CONFIRMATIONS[direction];
  if (confirmation) {
    const confirmed = await showConfirm(t(confirmation.title), t(confirmation.message), {
      confirmText: t(confirmation.title),
      confirmClass: 'btn-primary',
    });
    if (!confirmed) return;
  }
  try {
    const result = await window.electronAPI.runProfileSync(direction);
    if (!result?.ok) {
      const declined = describeProfileSyncDeclined(result);
      showToast(declined.text, declined.type, 3500);
      if (result?.status) updateProfileSyncStatusUi(result.status);
      return;
    }

    const discardedEdits = result?.config ? await reopenSettingsWithConfig(result.config) : false;

    if (result?.status) {
      updateProfileSyncStatusUi(result.status);
    } else {
      await refreshProfileSyncStatusUi();
    }
    void refreshProfileSyncBackups();
    if (discardedEdits) {
      showToast(
        t('Synced settings were applied. Unsaved changes in this window were discarded.'),
        'warning',
        4000
      );
      return;
    }
    if (direction === 'pull' && result.action === 'none') {
      // Nothing came down: either there is no file yet, or this computer already has it all.
      showToast(
        result.status?.lastRemoteUpdatedAt
          ? t('This computer already matches the sync file.')
          : t('No sync file found yet.'),
        'info',
        2600
      );
      return;
    }
    const completeMessage = {
      push: 'Profile sync upload complete.',
      pull: 'Profile sync download complete.',
    }[direction];
    showToast(t(completeMessage || 'Profile sync complete.'), 'success', 2200);
  } catch (error) {
    log.error('Manual profile sync failed:', error);
    showToast(error?.message || t('Profile sync failed.'), 'error', 3500);
    await refreshProfileSyncStatusUi();
  }
}

async function resolveProfileSyncFirstEnable(choice) {
  try {
    const result = await window.electronAPI.resolveProfileSyncFirstEnable(choice);
    if (!result?.success) {
      showToast(result?.error || t('Failed to resolve sync conflict.'), 'error', 3500);
      if (result?.status) updateProfileSyncStatusUi(result.status);
      return;
    }
    // Using the file's settings replaces this computer's, which the open form still shows.
    let discardedEdits = false;
    if (result?.config) {
      if (choice === 'use_remote') {
        discardedEdits = await reopenSettingsWithConfig(result.config);
      } else {
        state.setConfig(result.config);
        applyProfileSyncConfigToForm();
      }
    }
    if (result?.status) updateProfileSyncStatusUi(result.status);
    const outcomeMessage = {
      cancel: () => t('Profile sync turned off. No settings were changed.'),
      upload_local: () => t("This computer's settings were uploaded to the sync file."),
      use_remote: () => t('Settings downloaded from the sync file.'),
    }[choice];
    if (discardedEdits) {
      showToast(
        t('Synced settings were applied. Unsaved changes in this window were discarded.'),
        'warning',
        4000
      );
      return;
    }
    showToast(outcomeMessage(), 'success', 2500);
  } catch (error) {
    log.error('Failed to resolve profile sync conflict:', error);
    showToast(error?.message || t('Failed to resolve sync conflict.'), 'error', 3500);
  }
}

let profileSyncBackupsCache = [];

function describeProfileSyncBackup(backup) {
  const time = formatProfileSyncTimestamp(backup.createdAt);
  if (backup.kind === 'remote') return t('{{time}} · Sync file, before an upload', { time });
  if (backup.reason === 'import') {
    return t('{{time}} · This computer, before an import', { time });
  }
  if (backup.reason === 'restore') {
    return t('{{time}} · This computer, before a restore', { time });
  }
  return t('{{time}} · This computer, before a sync', { time });
}

/** The line under the list: what the selected backup holds, which the cut-off names cannot say. */
function updateProfileSyncBackupDetail() {
  const select = document.getElementById('profile-sync-backup-select');
  const detail = document.getElementById('profile-sync-backup-detail');
  if (!select || !detail) return;
  const backup = profileSyncBackupsCache.find((entry) => entry.id === select.value);
  detail.textContent = backup
    ? t('Contains: {{sections}}', { sections: formatProfileSyncSectionList(backup.sections) })
    : '';
  detail.classList.toggle('hidden', !backup);
}

function renderProfileSyncBackups() {
  const select = document.getElementById('profile-sync-backup-select');
  const restore = document.getElementById('profile-sync-restore-backup');
  if (!select) return;
  const previous = select.value;
  if (profileSyncBackupsCache.length === 0) {
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = t('No backups yet');
    select.replaceChildren(empty);
    select.disabled = true;
    if (restore) restore.disabled = true;
    updateProfileSyncBackupDetail();
    return;
  }
  select.replaceChildren(
    ...profileSyncBackupsCache.map((backup) => {
      const option = document.createElement('option');
      option.value = backup.id;
      option.textContent = describeProfileSyncBackup(backup);
      option.title = t('Contains: {{sections}}', {
        sections: formatProfileSyncSectionList(backup.sections),
      });
      return option;
    })
  );
  if (profileSyncBackupsCache.some((backup) => backup.id === previous)) select.value = previous;
  select.disabled = false;
  if (restore) restore.disabled = false;
  updateProfileSyncBackupDetail();
}

async function refreshProfileSyncBackups() {
  if (!window.electronAPI?.listProfileSyncBackups) return;
  try {
    const result = await window.electronAPI.listProfileSyncBackups();
    profileSyncBackupsCache = Array.isArray(result?.backups) ? result.backups : [];
  } catch (error) {
    log.error('Failed to list profile sync backups:', error);
    profileSyncBackupsCache = [];
  }
  renderProfileSyncBackups();
}

// A restore only reaches other computers through sync, and only for the sections in its scope.
function describeProfileSyncRestore() {
  const profileSync = state.CONFIG?.profileSync;
  if (!profileSync?.enabled)
    return t('Apply this backup on this computer? Your current settings are backed up first.');
  const { sections } = normalizeProfileSyncScope(profileSync.syncScope);
  if (!PROFILE_SYNC_SCOPE_SECTION_KEYS.every((key) => sections[key]))
    return t(
      'Apply this backup on this computer? Your current settings are backed up first, and restored settings in your sync scope then sync to your other computers.'
    );
  return t(
    'Apply this backup on this computer? Your current settings are backed up first, and the restored ones then sync to your other computers.'
  );
}

async function restoreSelectedProfileSyncBackup() {
  const select = document.getElementById('profile-sync-backup-select');
  const id = select?.value;
  if (!id) return;
  const backup = profileSyncBackupsCache.find((entry) => entry.id === id);
  // Named by its time, so the confirmation says which of the near-identical entries it replaces.
  const confirmed = await showConfirm(
    backup
      ? t('Restore the backup from {{time}}', {
          time: formatProfileSyncTimestamp(backup.createdAt),
        })
      : t('Restore'),
    describeProfileSyncRestore(),
    {
      confirmText: t('Restore'),
      confirmClass: 'btn-primary',
    }
  );
  if (!confirmed) return;
  try {
    const result = await window.electronAPI.restoreProfileSyncBackup(id);
    if (!result?.success) {
      showToast(result?.error || t('Failed to restore the backup.'), 'error', 3500);
      return;
    }
    const discardedEdits = result.config ? await reopenSettingsWithConfig(result.config) : false;
    showToast(
      discardedEdits
        ? t('Synced settings were applied. Unsaved changes in this window were discarded.')
        : t('Backup restored.'),
      discardedEdits ? 'warning' : 'success',
      discardedEdits ? 4000 : 2200
    );
  } catch (error) {
    log.error('Failed to restore profile sync backup:', error);
    showToast(t('Failed to restore the backup.'), 'error', 3500);
  }
  await refreshProfileSyncBackups();
}

/**
 * Gives up on an encryption change that is waiting, by asking main for the mode already in
 * force. An explicit button rather than a side effect of saving: the form draws the waiting
 * change as asked for, so a save carries it on.
 */
async function cancelPendingEncryptionChange() {
  const committed = !!ensureProfileSyncConfig().encryptionEnabled;
  try {
    const result = await window.electronAPI.setProfileSyncPassphrase('', false, committed);
    if (!result?.success) {
      if (result?.status) updateProfileSyncStatusUi(result.status);
      showToast(result?.error || t('Failed to save sync passphrase.'), 'error', 3400);
      return;
    }
    if (result.config) configStore.adopt(result.config);
    applyProfileSyncConfigToForm();
    if (result.status) updateProfileSyncStatusUi(result.status);
    showToast(t('Encryption change canceled.'), 'info', 2400);
  } catch (error) {
    log.error('Failed to cancel the pending encryption change:', error);
    showToast(error?.message || t('Failed to save sync passphrase.'), 'error', 3400);
  }
}

function bindProfileSyncSettingsUi() {
  const providerSelect = document.getElementById('profile-sync-provider');
  if (providerSelect) {
    providerSelect.onchange = () => {
      updateProfileSyncProviderRows();
      if (isCloudSyncSelected()) void refreshCloudSyncAccount();
    };
  }
  const cloudButtons = {
    'profile-sync-cloud-google': () => signInToCloudSync('google'),
    'profile-sync-cloud-github': () => signInToCloudSync('github'),
    'profile-sync-cloud-cancel': () => window.electronAPI.cancelCloudSyncSignIn(),
    'profile-sync-cloud-billing': () => openCloudSyncBilling(),
    'profile-sync-cloud-privacy': () => window.electronAPI.openExternal(CLOUD_SYNC_PRIVACY_URL),
    'profile-sync-cloud-terms': () => window.electronAPI.openExternal(CLOUD_SYNC_TERMS_URL),
    'profile-sync-cloud-sign-out': () => signOutOfCloudSync(),
    'profile-sync-cloud-delete': () => deleteCloudSyncAccount(),
    'profile-sync-cloud-sign-out-others': () => signOutOtherCloudSyncDevices(),
  };
  Object.entries(cloudButtons).forEach(([id, handler]) => {
    const button = document.getElementById(id);
    if (button) button.onclick = () => void handler();
  });

  const enabled = document.getElementById('profile-sync-enabled');
  if (enabled) {
    enabled.onchange = () => {
      setProfileSyncSettingsVisibility();
      const passphraseGroup = document.getElementById('profile-sync-passphrase-group');
      const encryptionEnabled = document.getElementById('profile-sync-encryption-enabled');
      if (passphraseGroup && encryptionEnabled) {
        const needsCurrentKeyToDisable =
          enabled.checked &&
          !encryptionEnabled.checked &&
          !!state.CONFIG?.profileSync?.encryptionEnabled;
        passphraseGroup.classList.toggle(
          'hidden',
          !enabled.checked || (!encryptionEnabled.checked && !needsCurrentKeyToDisable)
        );
      }
      updateProfileSyncPassphraseFields();
    };
  }

  const scopePreset = document.getElementById('profile-sync-scope-preset');
  if (scopePreset) {
    scopePreset.onchange = () => {
      const preset = normalizeProfileSyncScopePreset(scopePreset.value);
      if (preset !== 'custom') {
        applyProfileSyncScopeToForm({ preset });
      } else {
        setProfileSyncScopeAdvancedVisibility();
      }
    };
  }

  PROFILE_SYNC_SCOPE_SECTION_KEYS.forEach((sectionKey) => {
    const checkbox = document.getElementById(PROFILE_SYNC_SCOPE_SECTION_INPUT_IDS[sectionKey]);
    if (!checkbox) return;
    checkbox.onchange = () => {
      const presetSelect = document.getElementById('profile-sync-scope-preset');
      if (presetSelect) {
        presetSelect.value = 'custom';
      }
      setProfileSyncScopeAdvancedVisibility();
    };
  });

  const chooseProfileSyncFolder = async () => {
    try {
      const provider = document.getElementById('profile-sync-provider');
      const selectedProvider = provider?.value || 'cloudFile';
      // Starting where the form already points keeps the dialog next to what is being replaced.
      const currentFolder = document.getElementById('profile-sync-folder-path')?.value || '';
      const response = await window.electronAPI.chooseProfileSyncFolder(
        selectedProvider,
        currentFolder
      );
      if (response?.canceled) return;
      const folderPath =
        response?.folderPath || deriveProfileSyncFolderPath(response?.filePath || '');
      if (!folderPath) return;
      setProfileSyncFolderField(folderPath);
    } catch (error) {
      log.error('Failed to choose profile sync folder:', error);
      showToast(t('Failed to choose sync folder.'), 'error', 3000);
    }
  };

  const chooseFolderBtn = document.getElementById('profile-sync-choose-folder');
  if (chooseFolderBtn) {
    chooseFolderBtn.onclick = () => chooseProfileSyncFolder();
  }
  // The field looks like one you can type in, but it only shows the folder: using it opens
  // the chooser, as the button does.
  const folderField = document.getElementById('profile-sync-folder-path');
  if (folderField) {
    folderField.onclick = () => chooseProfileSyncFolder();
    folderField.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        chooseProfileSyncFolder();
      }
    };
  }

  const profileSyncHelpBtn = document.getElementById('profile-sync-help-btn');
  if (profileSyncHelpBtn) {
    profileSyncHelpBtn.onclick = async () => {
      try {
        const result = await window.electronAPI.openExternal(PROFILE_SYNC_HELP_URL);
        if (result?.success === false) {
          throw new Error(result.error || 'Failed to open help link');
        }
      } catch (error) {
        log.error('Failed to open profile sync help link:', error);
        showToast(t('Could not open help instructions.'), 'error', 3000);
      }
    };
  }

  const encryption = document.getElementById('profile-sync-encryption-enabled');
  if (encryption) {
    encryption.onchange = () => {
      const enabledCheckbox = document.getElementById('profile-sync-enabled');
      const passphraseGroup = document.getElementById('profile-sync-passphrase-group');
      if (passphraseGroup) {
        const needsCurrentKeyToDisable =
          !!enabledCheckbox?.checked &&
          !encryption.checked &&
          !!state.CONFIG?.profileSync?.encryptionEnabled;
        passphraseGroup.classList.toggle(
          'hidden',
          !enabledCheckbox?.checked || (!encryption.checked && !needsCurrentKeyToDisable)
        );
      }
      updateProfileSyncPassphraseFields();
    };
  }

  // Typing over a saved passphrase starts a change of key, which asks for it twice.
  const passphraseField = document.getElementById('profile-sync-passphrase');
  if (passphraseField) passphraseField.oninput = () => updateProfileSyncPassphraseFields();

  const revealPassphrase = document.getElementById('profile-sync-passphrase-reveal');
  if (revealPassphrase) {
    revealPassphrase.onclick = () =>
      setProfileSyncPassphraseRevealed(revealPassphrase.getAttribute('aria-pressed') !== 'true');
  }

  const errorToggle = document.getElementById('profile-sync-error-toggle');
  if (errorToggle) {
    errorToggle.onclick = () =>
      setProfileSyncErrorExpanded(errorToggle.getAttribute('aria-expanded') !== 'true');
  }
  // The text is measured while it is on screen; the page it sits on may be shown later.
  const errorEl = document.getElementById('profile-sync-error');
  if (!profileSyncErrorObserver && errorEl && typeof ResizeObserver === 'function') {
    profileSyncErrorObserver = new ResizeObserver(() => updateProfileSyncErrorToggle());
    profileSyncErrorObserver.observe(errorEl);
  }

  const cancelEncryptionChange = document.getElementById('profile-sync-cancel-encryption-change');
  if (cancelEncryptionChange) {
    cancelEncryptionChange.onclick = () => cancelPendingEncryptionChange();
  }

  const syncNow = document.getElementById('profile-sync-now');
  if (syncNow) syncNow.onclick = () => runManualProfileSync('auto');

  const restoreBackup = document.getElementById('profile-sync-restore-backup');
  if (restoreBackup) restoreBackup.onclick = () => restoreSelectedProfileSyncBackup();

  const backupSelect = document.getElementById('profile-sync-backup-select');
  if (backupSelect) backupSelect.onchange = () => updateProfileSyncBackupDetail();

  const pullNow = document.getElementById('profile-sync-pull-now');
  if (pullNow) pullNow.onclick = () => runManualProfileSync('pull');

  const pushNow = document.getElementById('profile-sync-push-now');
  if (pushNow) pushNow.onclick = () => runManualProfileSync('push');

  const clearPassphrase = document.getElementById('profile-sync-clear-passphrase');
  if (clearPassphrase) {
    clearPassphrase.onclick = async () => {
      const confirmed = await showConfirm(
        t('Clear saved passphrase'),
        t(
          'Remove the saved sync passphrase from this device? Syncing stays paused until you enter it again.'
        ),
        { confirmText: t('Action: Clear'), confirmClass: 'btn-danger' }
      );
      if (!confirmed) return;
      try {
        await window.electronAPI.clearProfileSyncPassphrase();
      } catch (error) {
        log.error('Failed to clear saved profile sync passphrase:', error);
        showToast(
          t('Failed to clear saved passphrase: {{error}}', {
            error: error?.message || t('Unknown error'),
          }),
          'error',
          3400
        );
        return;
      }

      const passphraseInput = document.getElementById('profile-sync-passphrase');
      const remember = document.getElementById('profile-sync-remember-passphrase');
      if (passphraseInput) passphraseInput.value = '';
      if (remember) remember.checked = false;
      await refreshProfileSyncStatusUi();
      showToast(t('Saved passphrase cleared.'), 'success', 2000);
    };
  }

  const resolveUpload = document.getElementById('profile-sync-resolve-upload');
  if (resolveUpload) resolveUpload.onclick = () => resolveProfileSyncFirstEnable('upload_local');

  const resolveRemote = document.getElementById('profile-sync-resolve-remote');
  if (resolveRemote) resolveRemote.onclick = () => resolveProfileSyncFirstEnable('use_remote');

  const resolveCancel = document.getElementById('profile-sync-resolve-cancel');
  if (resolveCancel) resolveCancel.onclick = () => resolveProfileSyncFirstEnable('cancel');
}

function handleProfileSyncStatusUpdate(status) {
  updateProfileSyncStatusUi(status);
}

/**
 * Says what is wrong with a sync field, under it, and puts the cursor there: on the field, or on the
 * Choose Folder button for the read-only path.
 */
function showProfileSyncFieldError(field, message) {
  showFieldError(field, message, {
    anchor: field?.closest(
      '.profile-sync-file-row, .profile-sync-passphrase-row, .profile-sync-passphrase-confirm'
    ),
    focusTarget:
      field?.id === 'profile-sync-folder-path'
        ? document.getElementById('profile-sync-choose-folder')
        : null,
  });
}

/** Brings the person to the part of Advanced that asks something of them. */
function showProfileSyncAttention() {
  document.querySelector('.modal-tabs .tab-link[data-tab="advanced"]')?.click();
  const waitingForChoice = !!profileSyncStatusCache?.needsResolution;
  document
    .getElementById(waitingForChoice ? 'profile-sync-resolution' : 'profile-sync-status')
    ?.scrollIntoView?.({ block: 'center' });
  if (waitingForChoice) {
    showToast(t('Waiting for your choice below.'), 'warning', 5000);
  }
}

export {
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
  handleProfileSyncStatusUpdate,
  showProfileSyncFieldError,
  showProfileSyncAttention,
};
