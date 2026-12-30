/** Manage hosted account sign-in, device access and billing controls. */
import state from '../state.js';
import log from '../logger.js';
import { showToast, showConfirm } from '../dialogs.js';
import { formatDateTime, t } from '../i18n.js';
import { updateProfileSyncStatusUi } from './callbacks.js';

const CLOUD_SYNC_PROVIDER = 'hostedAccount';

const CLOUD_SYNC_PRIVACY_URL = 'https://hadesktopwidget.com/privacy';

const CLOUD_SYNC_TERMS_URL = 'https://hadesktopwidget.com/terms';

// What the settings know about the Cloud Sync account: local status from main,
// plus details (trial, subscription) fetched when Settings opens.
const cloudSyncDraft = {
  cloudSyncInfo: null,
};

function isCloudSyncSelected() {
  return document.getElementById('profile-sync-provider')?.value === CLOUD_SYNC_PROVIDER;
}

/**
 * Offers Cloud Sync in the Sync app list when this build knows the service, or
 * when it is already the saved choice (so the form never silently changes it).
 */
function syncCloudSyncProviderOption(available) {
  const select = document.getElementById('profile-sync-provider');
  if (!select) return;
  let option = select.querySelector(`option[value="${CLOUD_SYNC_PROVIDER}"]`);
  const keep = available || state.CONFIG?.profileSync?.provider === CLOUD_SYNC_PROVIDER;
  if (keep && !option) {
    option = document.createElement('option');
    option.value = CLOUD_SYNC_PROVIDER;
    select.prepend(option);
  } else if (!keep && option && select.value !== CLOUD_SYNC_PROVIDER) {
    option.remove();
    option = null;
  }
  if (option) option.textContent = t('HA Desktop Widget Cloud');
}

function describeCloudSyncAccount(info = {}) {
  if (!info.available) return t('Cloud Sync is not available in this version of the app.');
  if (!info.signedIn) {
    return t(
      'Sign in to keep your settings in sync on every computer, with no sync app or folder to set up. Cloud Sync is a paid service with a free trial.'
    );
  }
  const parts = [t('Signed in as {{email}}.', { email: info.email || t('your account') })];
  const account = info.account;
  const date = (value) => formatDateTime(value, { dateStyle: 'medium' });
  if (account?.entitlementReason === 'trial' && account.trialEndsAt) {
    parts.push(t('Free trial until {{date}}.', { date: date(account.trialEndsAt) }));
  } else if (account?.entitlementReason === 'subscription') {
    if (account.subscriptionStatus === 'past_due') {
      parts.push(t('The last payment failed. Update your payment details to keep syncing.'));
    } else if (account.currentPeriodEnd) {
      parts.push(t('Subscribed through {{date}}.', { date: date(account.currentPeriodEnd) }));
    } else {
      parts.push(t('Subscribed.'));
    }
  } else if (account?.entitlementReason === 'none') {
    parts.push(
      t(
        'Your trial has ended. Subscribe to keep syncing changes; your synced settings can still be downloaded.'
      )
    );
  }
  if (info.error) parts.push(info.error);
  return parts.join(' ');
}

function renderCloudSyncAccount() {
  const info = cloudSyncDraft.cloudSyncInfo || {};
  const summary = document.getElementById('profile-sync-cloud-summary');
  if (summary) summary.textContent = describeCloudSyncAccount(info);
  const signedIn = !!info.signedIn;
  const pending = !!info.signInPending;
  document
    .getElementById('profile-sync-cloud-signed-out')
    ?.classList.toggle('hidden', signedIn || !info.available);
  document.getElementById('profile-sync-cloud-signed-in')?.classList.toggle('hidden', !signedIn);
  document.getElementById('profile-sync-cloud-devices')?.classList.toggle('hidden', !signedIn);
  if (!signedIn) cloudSyncDevices = null;
  renderCloudSyncDevices();
  // Until the service says which sign-in methods it offers, show both.
  const providers = info.providers?.length ? info.providers : ['google', 'github'];
  [
    ['profile-sync-cloud-google', 'google'],
    ['profile-sync-cloud-github', 'github'],
  ].forEach(([id, provider]) => {
    const button = document.getElementById(id);
    if (!button) return;
    button.classList.toggle('hidden', pending || !providers.includes(provider));
  });
  document.getElementById('profile-sync-cloud-cancel')?.classList.toggle('hidden', !pending);
  const billing = document.getElementById('profile-sync-cloud-billing');
  if (billing) {
    const account = info.account;
    billing.classList.toggle(
      'hidden',
      !account || !info.billingAvailable || account.entitlementReason === 'open'
    );
    // Matches where the button goes: an ended subscription subscribes again through checkout.
    const manages =
      account?.hasBillingAccount &&
      account.subscriptionStatus !== 'canceled' &&
      account.subscriptionStatus !== 'incomplete_expired';
    billing.textContent = manages ? t('Manage subscription') : t('Subscribe');
  }
}

function updateProfileSyncProviderRows() {
  const cloud = isCloudSyncSelected();
  document.getElementById('profile-sync-folder-row')?.classList.toggle('hidden', cloud);
  document.getElementById('profile-sync-cloud-account')?.classList.toggle('hidden', !cloud);
  if (!cloud) document.getElementById('profile-sync-cloud-devices')?.classList.add('hidden');
  document.getElementById('profile-sync-cloud-encryption-help')?.classList.toggle('hidden', !cloud);
  if (cloud) renderCloudSyncAccount();
}

async function refreshCloudSyncAccount() {
  if (!window.electronAPI?.getCloudSyncAccount) return;
  try {
    const info = await window.electronAPI.getCloudSyncAccount();
    // A full answer replaces what was known, so nothing from an earlier account lingers.
    if (info)
      cloudSyncDraft.cloudSyncInfo = {
        ...info,
        signInPending: !!cloudSyncDraft.cloudSyncInfo?.signInPending,
      };
  } catch (error) {
    log.error('Failed to load Cloud Sync account:', error);
  }
  syncCloudSyncProviderOption(!!cloudSyncDraft.cloudSyncInfo?.available);
  updateProfileSyncProviderRows();
  if (cloudSyncDraft.cloudSyncInfo?.signedIn && isCloudSyncSelected())
    await refreshCloudSyncDevices();
}

// The account's signed-in devices as the service last listed them: null until listed, or
// { devices, error } once asked.
let cloudSyncDevices = null;

function describeCloudSyncDevice(device) {
  const date = (value) => formatDateTime(value, { dateStyle: 'medium' });
  const sameDay = (value) => value && new Date(value).toDateString() === new Date().toDateString();
  const parts = [];
  if (device.signedInAt) parts.push(t('Signed in {{date}}.', { date: date(device.signedInAt) }));
  if (!device.current && device.lastUsedAt) {
    parts.push(
      sameDay(device.lastUsedAt)
        ? t('Last used today.')
        : t('Last used {{date}}.', { date: date(device.lastUsedAt) })
    );
  }
  return parts.join(' ');
}

function renderCloudSyncDevices() {
  const list = document.getElementById('profile-sync-cloud-devices-list');
  const status = document.getElementById('profile-sync-cloud-devices-status');
  const others = document.getElementById('profile-sync-cloud-sign-out-others');
  if (!list) return;
  const devices = cloudSyncDevices?.devices || [];
  list.replaceChildren(
    ...devices.map((device) => {
      const item = document.createElement('li');
      item.className = 'profile-sync-device';
      const text = document.createElement('div');
      text.className = 'profile-sync-device-text';
      const name = document.createElement('span');
      name.className = 'profile-sync-device-name';
      name.textContent = device.name || t('Unknown computer');
      if (device.current) {
        const current = document.createElement('span');
        current.className = 'profile-sync-device-current';
        current.textContent = t('This computer');
        name.append(current);
      }
      const when = document.createElement('span');
      when.className = 'profile-sync-device-when';
      when.textContent = describeCloudSyncDevice(device);
      text.append(name, when);
      item.append(text);
      if (!device.current) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-secondary btn-sm';
        button.textContent = t('Sign out');
        button.setAttribute(
          'aria-label',
          t('Sign out {{device}}', { device: device.name || t('Unknown computer') })
        );
        button.onclick = () => void signOutCloudSyncDevice(device);
        item.append(button);
      }
      return item;
    })
  );
  if (status) {
    const message = cloudSyncDevices?.error
      ? cloudSyncDevices.error
      : cloudSyncDevices && devices.length <= 1
        ? t('No other computers are signed in.')
        : '';
    status.textContent = message;
    status.classList.toggle('hidden', !message);
  }
  others?.classList.toggle('hidden', !devices.some((device) => !device.current));
}

async function refreshCloudSyncDevices() {
  if (!window.electronAPI?.listCloudSyncDevices) return;
  try {
    const result = await window.electronAPI.listCloudSyncDevices();
    cloudSyncDevices = {
      devices: Array.isArray(result?.devices) ? result.devices : [],
      error: result?.success ? '' : result?.error || t('Signed-in devices are unavailable.'),
    };
  } catch (error) {
    log.error('Failed to list Cloud Sync devices:', error);
    cloudSyncDevices = { devices: [], error: t('Signed-in devices are unavailable.') };
  }
  renderCloudSyncDevices();
}

async function signOutCloudSyncDevice(device) {
  const name = device.name || t('Unknown computer');
  const confirmed = await showConfirm(
    t('Sign out device'),
    t(
      'Sign out {{device}}? It stops syncing until someone signs in on it again. Settings already on it stay there.',
      { device: name }
    ),
    { confirmText: t('Sign out'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;
  try {
    const result = await window.electronAPI.signOutCloudSyncDevice(device.id);
    if (!result?.success) {
      showToast(result?.error || t('That device could not be signed out.'), 'error', 4000);
    } else {
      showToast(t('{{device}} was signed out.', { device: name }), 'success', 3000);
    }
    if (result?.status) updateProfileSyncStatusUi(result.status);
  } catch (error) {
    log.error('Failed to sign out a Cloud Sync device:', error);
    showToast(t('That device could not be signed out.'), 'error', 4000);
  }
  await refreshCloudSyncDevices();
}

async function signOutOtherCloudSyncDevices() {
  const confirmed = await showConfirm(
    t('Sign out all other devices'),
    t(
      'Sign out every other computer on this account? They stop syncing until someone signs in on them again. This computer stays signed in.'
    ),
    { confirmText: t('Sign out others'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;
  try {
    const result = await window.electronAPI.signOutOtherCloudSyncDevices();
    if (!result?.success) {
      showToast(result?.error || t('The other devices could not be signed out.'), 'error', 4000);
    } else {
      showToast(t('All other devices were signed out.'), 'success', 3000);
    }
    if (result?.status) updateProfileSyncStatusUi(result.status);
  } catch (error) {
    log.error('Failed to sign out other Cloud Sync devices:', error);
    showToast(t('The other devices could not be signed out.'), 'error', 4000);
  }
  await refreshCloudSyncDevices();
}

async function signInToCloudSync(provider) {
  cloudSyncDraft.cloudSyncInfo = {
    ...(cloudSyncDraft.cloudSyncInfo || {}),
    signInPending: true,
    error: '',
  };
  renderCloudSyncAccount();
  try {
    const result = await window.electronAPI.signInToCloudSync(provider);
    if (result?.success) {
      showToast(t('Signed in to Cloud Sync.'), 'success', 2500);
    } else if (result?.code !== 'CLOUD_SYNC_SIGN_IN_CANCELED') {
      showToast(result?.error || t('Sign-in did not complete. Try again.'), 'error', 3500);
    }
    if (result?.status) updateProfileSyncStatusUi(result.status);
  } catch (error) {
    log.error('Cloud Sync sign-in failed:', error);
    showToast(t('Sign-in did not complete. Try again.'), 'error', 3500);
  } finally {
    cloudSyncDraft.cloudSyncInfo = {
      ...(cloudSyncDraft.cloudSyncInfo || {}),
      signInPending: false,
    };
    await refreshCloudSyncAccount();
  }
}

async function signOutOfCloudSync() {
  const confirmed = await showConfirm(
    t('Sign out'),
    t(
      'Sign out of Cloud Sync? This computer stops syncing until you sign in again. Your synced settings stay in your account.'
    ),
    { confirmText: t('Sign out'), confirmClass: 'btn-primary' }
  );
  if (!confirmed) return;
  try {
    const result = await window.electronAPI.signOutOfCloudSync();
    if (result?.status) updateProfileSyncStatusUi(result.status);
  } catch (error) {
    log.error('Cloud Sync sign-out failed:', error);
  }
  cloudSyncDraft.cloudSyncInfo = { ...(cloudSyncDraft.cloudSyncInfo || {}), account: null };
  await refreshCloudSyncAccount();
}

async function openCloudSyncBilling() {
  try {
    const result = await window.electronAPI.openCloudSyncBilling();
    if (!result?.success) {
      showToast(result?.error || t('The subscription page could not be opened.'), 'error', 3500);
      return;
    }
    showToast(t('Finish in your browser, then come back here.'), 'info', 3500);
    // The subscription changes in the browser; pick it up when the app is back.
    window.addEventListener('focus', () => void refreshCloudSyncAccount(), { once: true });
  } catch (error) {
    log.error('Failed to open Cloud Sync billing:', error);
    showToast(t('The subscription page could not be opened.'), 'error', 3500);
  }
}

async function deleteCloudSyncAccount() {
  const confirmed = await showConfirm(
    t('Delete account'),
    t(
      'Delete your Cloud Sync account? Your synced settings are deleted from the service and any subscription is canceled. The settings on this computer are kept.'
    ),
    { confirmText: t('Delete account'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;
  try {
    const result = await window.electronAPI.deleteCloudSyncAccount();
    if (!result?.success) {
      showToast(result?.error || t('The account could not be deleted.'), 'error', 4000);
      return;
    }
    showToast(t('Your Cloud Sync account was deleted.'), 'success', 3000);
    if (result.status) updateProfileSyncStatusUi(result.status);
  } catch (error) {
    log.error('Failed to delete Cloud Sync account:', error);
    showToast(t('The account could not be deleted.'), 'error', 4000);
  }
  cloudSyncDraft.cloudSyncInfo = { ...(cloudSyncDraft.cloudSyncInfo || {}), account: null };
  await refreshCloudSyncAccount();
}

export {
  CLOUD_SYNC_PROVIDER,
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
};
