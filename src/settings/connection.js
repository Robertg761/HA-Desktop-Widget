/** Test Home Assistant connections and manage sign-in and storage notices. */
import addressCheck from '../address-check.cjs';
import { showFieldError } from '../field-errors.js';
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import { showToast, showConfirm } from '../dialogs.js';
import {
  describeHomeAssistantOAuthError,
  describeHomeAssistantOAuthFailure,
  describeHomeAssistantOAuthReauthReason,
  describeHomeAssistantOAuthRefreshError,
  renderConnectionStatus,
  setConnectionStatusBusy,
} from '../connection-status.js';
import { t } from '../i18n.js';
import {
  classifyConnectionError,
  isPlaceholderOrEmptyToken,
  normalizeBaseUrl,
  startHomeAssistantPairing,
} from '../connection.js';
import {
  keepsSignInWithoutKeyring,
  offerToKeepSignInWithoutKeyring,
  stopKeepingSignInWithoutKeyring,
} from '../keep-sign-in.js';
import { sessionDraft } from './session.js';

/**
 * Validate the Home Assistant URL with the same rules Test connection, the setup wizard and the
 * connection itself use, so an address one of them accepts is not refused by another. A bare
 * "homeassistant.local:8123" or "HTTP://ha.local" is fine, and a pasted dashboard address
 * ("https://ha.example.com/lovelace/0") is reduced to the server, since the socket path is built
 * from what is saved and Home Assistant is not served from a sub-path.
 * @param {string} url - The URL to validate
 * @returns {object} - { valid: boolean, error: string|null, url: string }
 */
function validateHomeAssistantUrl(url) {
  const trimmedUrl = typeof url === 'string' ? url.trim() : '';
  if (!trimmedUrl) {
    return { valid: false, error: t('Home Assistant URL cannot be empty'), url: null };
  }
  const normalizedUrl = normalizeBaseUrl(trimmedUrl);
  if (normalizedUrl) return { valid: true, error: null, url: normalizedUrl };

  if (/^https?:\/*$/i.test(trimmedUrl)) {
    return { valid: false, error: t('Invalid URL: missing hostname'), url: null };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmedUrl) && !/^https?:\/\//i.test(trimmedUrl)) {
    return { valid: false, error: t('URL must start with http:// or https://'), url: null };
  }
  return { valid: false, error: t('Invalid URL format'), url: null };
}

// Says what the test found, as far as the main process could tell. A wrong port, a proxy that is
// down and a certificate Chromium refuses each have a different fix, so they are not all
// "could not reach".
function getConnectionTestMessage(resultOrError) {
  if (resultOrError?.success) {
    return {
      type: 'success',
      text: t('Token accepted. Home Assistant is reachable. Select Save and close to keep it.'),
    };
  }

  const code = classifyConnectionError(resultOrError);
  if (code === 'invalid-url') {
    return {
      type: 'error',
      text: t('Enter a valid Home Assistant URL and long-lived access token before testing.'),
    };
  }
  if (code === 'auth-failed') {
    return {
      type: 'error',
      text: t('Authentication failed. Check your long-lived access token.'),
    };
  }
  const status = Number(resultOrError?.status || 0);
  const detail = String(resultOrError?.error || resultOrError?.message || '');
  if (status >= 400) {
    return { type: 'error', text: t('HTTP {{status}}: check the URL and port.', { status }) };
  }
  // The main process passes Chromium's own error name along (net::ERR_CERT_AUTHORITY_INVALID).
  // A certificate Chromium refuses is one problem; an https:// address that reaches a server
  // speaking plain http (net::ERR_SSL_PROTOCOL_ERROR) is another, with the scheme or port to fix.
  // Both are worded as the first-run Address check words them.
  const failure = addressCheck.classifyNetworkFailure(detail);
  if (failure === 'certificate') {
    return {
      type: 'error',
      text: describeHomeAssistantOAuthError(addressCheck.ADDRESS_CHECK_CODES.certificateUntrusted),
    };
  }
  if (failure === 'secure-connection') {
    return {
      type: 'error',
      text: describeHomeAssistantOAuthError(
        addressCheck.ADDRESS_CHECK_CODES.secureConnectionFailed
      ),
    };
  }
  if (failure === 'timeout') {
    return { type: 'error', text: t('Timed out. Check the URL and port.') };
  }
  return {
    type: 'error',
    text: t('Could not reach Home Assistant at that URL.'),
  };
}

function setSettingsConnectionTestStatus(message = '', type = '') {
  renderConnectionStatus(document.getElementById('test-ha-connection-status'), message, type);
}

function setSettingsConnectionTestBusy(isBusy) {
  const button = document.getElementById('test-ha-connection-btn');
  if (button) {
    // With browser authorization active the token field is unused, and testing it can only fail.
    button.disabled = !!isBusy || (state.CONFIG?.homeAssistant || {}).authMethod === 'oauth';
    button.setAttribute('aria-busy', isBusy ? 'true' : 'false');
  }
  setConnectionStatusBusy(document.getElementById('test-ha-connection-status'), isBusy);
}

function setHomeAssistantOAuthStatus(message = '', type = '') {
  renderConnectionStatus(document.getElementById('ha-oauth-status'), message, type);
}

function setHomeAssistantOAuthBusy(isBusy, { cancellable = false } = {}) {
  const connectButton = document.getElementById('connect-ha-oauth-btn');
  const disconnectButton = document.getElementById('disconnect-ha-oauth-btn');
  const cancelButton = document.getElementById('cancel-ha-oauth-btn');
  if (connectButton) {
    connectButton.disabled = !!isBusy;
    connectButton.setAttribute('aria-busy', isBusy ? 'true' : 'false');
  }
  if (disconnectButton) disconnectButton.disabled = !!isBusy;
  if (cancelButton) {
    // Only a pairing attempt can be abandoned, and its own button must stay
    // clickable while everything else is disabled.
    const showCancel = !!isBusy && cancellable;
    cancelButton.classList.toggle('hidden', !showCancel);
    cancelButton.disabled = !showCancel;
  }
  setConnectionStatusBusy(document.getElementById('ha-oauth-status'), isBusy);
}

let renderedHomeAssistantAuthState = '';

function getHomeAssistantAuthState(homeAssistant) {
  const connection = getLiveConnectionState();
  return JSON.stringify([
    homeAssistant.authMethod || '',
    homeAssistant.oauthStatus || '',
    homeAssistant.oauthLastError || '',
    homeAssistant.oauthLastErrorCode || '',
    connection.status || '',
    connection.reason || '',
    !!connection.needsToken,
    connection.tokenReason || '',
  ]);
}

// A new sign-in is only offered when one is needed: no authorization yet, an expired one, or a URL
// edited to another server. While the saved authorization is good but Home Assistant cannot be
// reached, the button retries restoring it; once connected there is nothing to do.
function getHomeAssistantConnectAction() {
  const homeAssistant = state.CONFIG?.homeAssistant || {};
  if (homeAssistant.authMethod !== 'oauth') return 'connect';
  const typedUrl = normalizeBaseUrl(document.getElementById('ha-url')?.value || '');
  const sameServer = !typedUrl || typedUrl === normalizeBaseUrl(homeAssistant.url || '');
  if (!sameServer || homeAssistant.oauthStatus === 'reauth_required') return 'reconnect';
  return homeAssistant.oauthStatus === 'connected' ? 'none' : 'retry';
}

function updateHomeAssistantConnectButton() {
  const connectButton = document.getElementById('connect-ha-oauth-btn');
  if (!connectButton) return;
  const action = getHomeAssistantConnectAction();
  connectButton.dataset.action = action;
  connectButton.classList.toggle('hidden', action === 'none');
  connectButton.textContent =
    action === 'retry'
      ? t('Retry')
      : action === 'connect'
        ? t('Connect with Home Assistant')
        : t('Reconnect with Home Assistant');
}

// What the main window knows about the live connection, when it opened Settings: the red panel's
// "Open Settings" lands here, and the page must not look healthy while that panel is up.
function getLiveConnectionState() {
  return sessionDraft.settingsUiHooks?.getConnectionState?.() || { status: '', reason: '' };
}

function updateHomeAssistantAuthUi() {
  const homeAssistant = state.CONFIG?.homeAssistant || {};
  const usesOAuth = homeAssistant.authMethod === 'oauth';
  renderedHomeAssistantAuthState = getHomeAssistantAuthState(homeAssistant);
  const disconnectButton = document.getElementById('disconnect-ha-oauth-btn');
  const tokenInput = document.getElementById('ha-token');
  const testButton = document.getElementById('test-ha-connection-btn');
  const legacySettings = document.getElementById('legacy-ha-token-settings');
  const oauthNote = document.getElementById('legacy-ha-token-oauth-note');

  updateHomeAssistantConnectButton();
  updateSecureStorageNotice();
  disconnectButton?.classList.toggle('hidden', !usesOAuth);
  if (tokenInput) {
    tokenInput.disabled = usesOAuth;
    if (usesOAuth) tokenInput.value = '';
  }
  // Testing needs a token, and an OAuth setup has none to type: say why instead of leaving a
  // button that can only fail beside a dead field.
  if (testButton) testButton.disabled = usesOAuth;
  oauthNote?.classList.toggle('hidden', !usesOAuth);
  if (legacySettings && usesOAuth) legacySettings.open = false;

  if (!usesOAuth) {
    const connection = getLiveConnectionState();
    if (connection.status === 'auth-failed') {
      // The saved token was refused: the field to fix it is under "advanced", so open that. The
      // connection's own message sends the reader to Settings, where this line already is.
      setHomeAssistantOAuthStatus(
        t('Authentication failed. Check your long-lived access token.'),
        'error'
      );
      if (legacySettings) legacySettings.open = true;
    } else if (connection.needsToken) {
      // The saved token could not be read: the main window's reason, and the field to enter it in.
      setHomeAssistantOAuthStatus(connection.reason, 'error');
      if (legacySettings) legacySettings.open = true;
    } else if (connection.status === 'disconnected' && connection.reason) {
      setHomeAssistantOAuthStatus(connection.reason, 'error');
    } else {
      // Standing advice, not progress: plain help text, not the accent-coloured pending line.
      setHomeAssistantOAuthStatus(
        t('Browser authorization is recommended. The access token option remains available below.'),
        ''
      );
    }
  } else if (homeAssistant.oauthStatus === 'connected') {
    setHomeAssistantOAuthStatus(t('Connected with Home Assistant authorization.'), 'success');
  } else if (homeAssistant.oauthStatus === 'restoring') {
    setHomeAssistantOAuthStatus(t('Restoring Home Assistant authorization...'), 'pending');
  } else if (homeAssistant.oauthStatus === 'reauth_required') {
    setHomeAssistantOAuthStatus(
      describeHomeAssistantOAuthReauthReason(homeAssistant) ||
        t(
          'Home Assistant no longer accepts the authorization for this app. It may have expired or been revoked. Reconnect with Home Assistant to continue.'
        ),
      'error'
    );
  } else {
    setHomeAssistantOAuthStatus(describeHomeAssistantOAuthRefreshError(homeAssistant), 'error');
  }
}

// Main can change the authorization state while Settings is open, for example when a refresh finds
// the authorization revoked. Keep the status line truthful unless a pairing is showing progress.
function refreshHomeAssistantAuthStatus() {
  const modal = document.getElementById('settings-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  if (document.getElementById('connect-ha-oauth-btn')?.getAttribute('aria-busy') === 'true') return;
  // Other config echoes (an autosaved toggle) must not reset the section the user is working in.
  if (
    getHomeAssistantAuthState(state.CONFIG?.homeAssistant || {}) === renderedHomeAssistantAuthState
  )
    return;
  updateHomeAssistantAuthUi();
}

async function retryHomeAssistantOAuthFromSettings() {
  setHomeAssistantOAuthBusy(true);
  setHomeAssistantOAuthStatus(t('Restoring Home Assistant authorization...'), 'pending');
  try {
    await window.electronAPI.refreshHomeAssistantOAuth();
  } catch (error) {
    log.warn('Retrying Home Assistant authorization failed:', error);
  } finally {
    setHomeAssistantOAuthBusy(false);
    updateHomeAssistantAuthUi();
  }
}

async function startHomeAssistantOAuthFromSettings() {
  const haUrl = document.getElementById('ha-url');
  const validation = validateHomeAssistantUrl(haUrl?.value || '');
  if (!validation.valid) {
    showFieldError(haUrl, validation.error);
    return;
  }
  // Show the address that will be used (a bare host gains its scheme, a dashboard path goes).
  if (haUrl) haUrl.value = validation.url;
  setHomeAssistantOAuthBusy(true, { cancellable: true });
  // Each stage says only what has happened: approval is waited for once the browser was opened.
  setHomeAssistantOAuthStatus(t('Checking the address...'), 'pending');
  const stopProgress = window.electronAPI.onHomeAssistantOAuthProgress?.((progress) => {
    if (progress?.stage === 'waiting-for-approval') {
      setHomeAssistantOAuthStatus(t('Waiting for you to approve in your browser...'), 'pending');
    } else if (progress?.stage === 'finishing') {
      setHomeAssistantOAuthStatus(t('Finishing sign-in...'), 'pending');
    }
  });
  try {
    const result = await startHomeAssistantPairing(window.electronAPI, validation.url);
    configStore.adopt(result.config);
    if (haUrl) haUrl.value = state.CONFIG.homeAssistant.url || validation.url;
    updateHomeAssistantAuthUi();
    showToast(t('Home Assistant authorization connected'), 'success', 2600);
  } catch (error) {
    if (error?.result?.code === 'OAUTH_AUTHORIZATION_CANCELED') {
      // The user abandoned the attempt on purpose, so restore the real auth
      // state rather than reporting a failure. A previously connected account is
      // untouched by a cancelled reconnect, so leave its status line alone.
      updateHomeAssistantAuthUi();
      if (state.CONFIG?.homeAssistant?.oauthStatus !== 'connected') {
        setHomeAssistantOAuthStatus(t('Home Assistant authorization canceled'), 'pending');
      }
    } else {
      setHomeAssistantOAuthStatus(describeHomeAssistantOAuthFailure(error), 'error');
    }
  } finally {
    if (typeof stopProgress === 'function') stopProgress();
    setHomeAssistantOAuthBusy(false);
  }
}

async function cancelHomeAssistantOAuthFromSettings() {
  const cancelButton = document.getElementById('cancel-ha-oauth-btn');
  if (cancelButton) cancelButton.disabled = true;
  setHomeAssistantOAuthStatus(t('Canceling Home Assistant authorization...'), 'pending');
  try {
    await window.electronAPI.cancelHomeAssistantOAuth();
  } catch (error) {
    setHomeAssistantOAuthStatus(
      error?.message || t('Could not cancel Home Assistant authorization'),
      'error'
    );
  }
}

async function disconnectHomeAssistantOAuthFromSettings() {
  // The widget stops talking to Home Assistant and has to be authorized again, so a stray click
  // should not do it.
  const confirmed = await showConfirm(
    t('Disconnect'),
    t('Disconnect this widget from Home Assistant? You will need to authorize again.'),
    { confirmText: t('Disconnect'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;
  setHomeAssistantOAuthBusy(true);
  try {
    const result = await window.electronAPI.disconnectHomeAssistantOAuth();
    configStore.adopt(result.config);
    updateHomeAssistantAuthUi();
    // The warning is main-process English; it always means the remote revocation is unconfirmed.
    if (result.warning) {
      showToast(
        t(
          'Disconnected. Home Assistant did not confirm that it revoked the authorization, so you can remove it from your Home Assistant profile.'
        ),
        'warning',
        5000
      );
    } else {
      showToast(t('Home Assistant authorization disconnected'), 'success', 2600);
    }
  } catch (error) {
    setHomeAssistantOAuthStatus(error?.message || t('Could not disconnect authorization'), 'error');
  } finally {
    setHomeAssistantOAuthBusy(false);
  }
}

function bindHomeAssistantOAuthUi() {
  const connectButton = document.getElementById('connect-ha-oauth-btn');
  const disconnectButton = document.getElementById('disconnect-ha-oauth-btn');
  const cancelButton = document.getElementById('cancel-ha-oauth-btn');
  if (cancelButton && cancelButton.dataset.initialized !== 'true') {
    cancelButton.addEventListener('click', () => void cancelHomeAssistantOAuthFromSettings());
    cancelButton.dataset.initialized = 'true';
  }
  if (connectButton && connectButton.dataset.initialized !== 'true') {
    connectButton.addEventListener('click', () =>
      getHomeAssistantConnectAction() === 'retry'
        ? void retryHomeAssistantOAuthFromSettings()
        : void startHomeAssistantOAuthFromSettings()
    );
    connectButton.dataset.initialized = 'true';
    document.getElementById('ha-url')?.addEventListener('input', updateHomeAssistantConnectButton);
  }
  if (disconnectButton && disconnectButton.dataset.initialized !== 'true') {
    disconnectButton.addEventListener(
      'click',
      () => void disconnectHomeAssistantOAuthFromSettings()
    );
    disconnectButton.dataset.initialized = 'true';
  }
  const keepSignIn = document.getElementById('keep-sign-in-without-keyring');
  if (keepSignIn && keepSignIn.dataset.initialized !== 'true') {
    keepSignIn.addEventListener('change', () => void changeKeepSignInWithoutKeyring(keepSignIn));
    keepSignIn.dataset.initialized = 'true';
  }
}

async function runSettingsConnectionTest() {
  const haUrl = document.getElementById('ha-url');
  const haToken = document.getElementById('ha-token');
  const normalizedUrl = normalizeBaseUrl(haUrl?.value || '');
  const token = (haToken?.value || '').trim();

  if (!normalizedUrl || isPlaceholderOrEmptyToken(token)) {
    const message = getConnectionTestMessage({ code: 'invalid-url' });
    setSettingsConnectionTestStatus(message.text, message.type);
    return false;
  }

  setSettingsConnectionTestBusy(true);
  setSettingsConnectionTestStatus(t('Testing Home Assistant connection...'), 'pending');
  try {
    const result = await window.electronAPI.testHaConnection(normalizedUrl, token);
    const message = getConnectionTestMessage(result);
    setSettingsConnectionTestStatus(message.text, message.type);
    return !!result?.success;
  } catch (error) {
    const message = getConnectionTestMessage(error);
    setSettingsConnectionTestStatus(message.text, message.type);
    return false;
  } finally {
    setSettingsConnectionTestBusy(false);
  }
}

function bindConnectionTestUi() {
  const button = document.getElementById('test-ha-connection-btn');
  if (!button || button.dataset.initialized === 'true') return;
  button.addEventListener('click', () => {
    void runSettingsConnectionTest();
  });
  // A result describes the address and token that were tested. Once either is edited it describes
  // something else, and a green line beside a changed field would be a claim nobody checked.
  ['ha-url', 'ha-token'].forEach((id) =>
    document
      .getElementById(id)
      ?.addEventListener('input', () => setSettingsConnectionTestStatus('', ''))
  );
  button.dataset.initialized = 'true';
}

// Whether this Linux session has no unlocked keyring, as last read from main.
let secureStorageUnavailable = false;

// The reasons a token has to be entered again that come down to having no unlocked keyring.
const KEYRING_TOKEN_REASONS = new Set(['encryption_unavailable', 'not_persisted']);

/**
 * Says so in General while this Linux session has no unlocked keyring. The toast that reports
 * it is gone within seconds, and the condition stays: the token and the sync passphrase
 * cannot be remembered until a keyring is running.
 */
async function refreshSecureStorageNotice() {
  let unavailable = false;
  try {
    const info = await window.electronAPI?.getDesktopIntegration?.();
    unavailable = info?.platform === 'linux' && info.secureStorageAvailable === false;
  } catch (error) {
    log.warn('Failed to read the secure storage status:', error);
  }
  secureStorageUnavailable = unavailable;
  updateSecureStorageNotice();
}

// While the token has to be entered again for want of a keyring, the line above the field already
// says so and what to do; the notice under it would say the same again in another colour. Under it
// is the choice to stay signed in without one, there while there is no keyring or the choice is on.
// With the choice on the sign-in is remembered, and the notice gives way to one about the sync
// passphrase, which still is not.
function updateSecureStorageNotice() {
  const kept = keepsSignInWithoutKeyring(state.CONFIG);
  const row = document.getElementById('keep-sign-in-row');
  const checkbox = document.getElementById('keep-sign-in-without-keyring');
  row?.classList.toggle('hidden', !secureStorageUnavailable && !kept);
  if (checkbox && !keepSignInChangeInFlight) checkbox.checked = kept;
  const connection = getLiveConnectionState();
  const saidAbove = !!connection.needsToken && KEYRING_TOKEN_REASONS.has(connection.tokenReason);
  document
    .getElementById('secure-storage-notice')
    ?.classList.toggle('hidden', !secureStorageUnavailable || saidAbove || kept);
  document
    .getElementById('secure-storage-passphrase-notice')
    ?.classList.toggle('hidden', !secureStorageUnavailable || !kept);
}

// Whether a change to the choice is waiting on its warning or on main.
let keepSignInChangeInFlight = false;

/**
 * Stay signed in without a keyring, from Settings. It is not part of the form: ticking it shows
 * the warning and takes effect once that is accepted, and unticking it deletes the saved sign-in
 * file at once, whatever happens to the rest of the form.
 */
async function changeKeepSignInWithoutKeyring(checkbox) {
  const enable = checkbox.checked;
  // Until main has answered, the box shows what is saved. It stays enabled, so the keyboard keeps
  // its place on it; a second change meanwhile is put back and ignored.
  checkbox.checked = keepsSignInWithoutKeyring(state.CONFIG);
  if (keepSignInChangeInFlight) return;
  keepSignInChangeInFlight = true;
  try {
    const result = enable
      ? await offerToKeepSignInWithoutKeyring({ focusFallback: checkbox })
      : await stopKeepingSignInWithoutKeyring();
    if (!result) return;
    if (result.config) configStore.adopt(result.config);
    if (!result.success) {
      showToast(
        result.error || t('Settings could not be saved. No configuration changes were applied.'),
        'error',
        6000
      );
    }
  } finally {
    keepSignInChangeInFlight = false;
    updateHomeAssistantAuthUi();
  }
}

export {
  validateHomeAssistantUrl,
  setSettingsConnectionTestStatus,
  setSettingsConnectionTestBusy,
  getLiveConnectionState,
  updateHomeAssistantAuthUi,
  refreshHomeAssistantAuthStatus,
  bindHomeAssistantOAuthUi,
  bindConnectionTestUi,
  refreshSecureStorageNotice,
};
