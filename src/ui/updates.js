/** Bind app update status, checking and installation controls. */
import {
  applyUpdateEvent,
  describeUpdateState,
  getUpdateState,
  subscribeToUpdateState,
} from '../update-status.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { releasePageUrl } from '../update-thanks.js';

// Disabling the check button while a check runs drops keyboard focus to <body>, and enabling it
// again does not bring it back; disableControlsKeepingFocus does, as the entity switches in
// Settings do.
let checkUpdatesFocusGuard = null;

let unsubscribeUpdateState = null;

// Settings shows the update state that src/update-status.js keeps; this draws it.
function renderUpdateStatus() {
  const description = describeUpdateState(getUpdateState());

  const statusEl = document.getElementById('update-status');
  if (statusEl) statusEl.dataset.state = description.tone;
  // Written only when it changed: the line is a live region, and a download reports its progress
  // several times a second, so rewriting the same words would have a screen reader read them out
  // again each time.
  const statusText = document.getElementById('update-status-text');
  if (statusText && statusText.textContent !== description.text) {
    statusText.textContent = description.text;
  }

  // The button's label lives in a span that the update state sets, so a language change and a
  // different kind of update both reach it.
  const installBtn = document.getElementById('install-update-btn');
  const installLabel = document.getElementById('install-update-text');
  if (installLabel && description.installLabel) installLabel.textContent = description.installLabel;
  if (installBtn) installBtn.classList.toggle('hidden', !description.installLabel);

  const progress = document.getElementById('update-progress');
  if (progress) {
    progress.classList.toggle('hidden', description.progress === null);
    const percent = description.progress ?? 0;
    progress.setAttribute('aria-valuenow', String(percent));
    const fill = document.getElementById('progress-fill');
    if (fill) fill.style.width = `${percent}%`;
    const percentText = document.getElementById('progress-text');
    if (percentText) percentText.textContent = formatPercent(percent);
  }

  const checkBtn = document.getElementById('check-updates-btn');
  if (checkBtn) {
    if (description.busy) {
      if (checkUpdatesFocusGuard?.button !== checkBtn) {
        checkUpdatesFocusGuard = {
          button: checkBtn,
          reenable: dialogs.disableControlsKeepingFocus([checkBtn]),
        };
      }
    } else {
      if (checkUpdatesFocusGuard?.button === checkBtn) checkUpdatesFocusGuard.reenable();
      checkUpdatesFocusGuard = null;
      checkBtn.disabled = false;
    }
  }
}

// Re-renders the Settings update status line in the current language.
function relocalizeUpdateStatus() {
  renderUpdateStatus();
}

function initUpdateUI() {
  try {
    // Use version injected by Vite at build time
    const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

    // Set current version
    const currentVersionEl = document.getElementById('current-version');
    if (currentVersionEl) {
      currentVersionEl.textContent = version;
    }

    // The check button's label is owned here (the id is on the i18n guardrail's dynamic list); the
    // install button's depends on the update, so renderUpdateStatus sets it.
    const checkUpdatesLabel = document.getElementById('check-updates-text');
    if (checkUpdatesLabel) checkUpdatesLabel.textContent = t('Check for updates');

    // A pointer to what changed, for someone who has just been moved to a new version. Only a real
    // release has a page; a development build has none.
    const whatsNewBtn = document.getElementById('whats-new-btn');
    if (whatsNewBtn) {
      const hasReleasePage = /^\d+\.\d+\.\d+/.test(version);
      whatsNewBtn.classList.toggle('hidden', !hasReleasePage);
      whatsNewBtn.onclick = () => {
        window.electronAPI.openExternal(releasePageUrl(version));
      };
    }

    const checkUpdatesBtn = document.getElementById('check-updates-btn');
    if (checkUpdatesBtn) {
      checkUpdatesBtn.onclick = async () => {
        applyUpdateEvent({ status: 'checking' });

        try {
          // The channel is asked for as the switch beside the button shows it: Save has not run
          // yet, and a check that ignored the switch said "up to date" when a beta existed.
          const betaSwitch = document.getElementById('allow-prerelease-updates');
          const result = await window.electronAPI.checkForUpdates(
            betaSwitch ? { allowPrerelease: betaSwitch.checked } : undefined
          );
          // A self-updating build only says that the check began; the updater's own events carry
          // what it found, and the state has already taken them. Every other kind of build answers
          // with the outcome itself.
          if (result && result.status !== 'checking') applyUpdateEvent(result);
        } catch (error) {
          console.error('Error checking for updates:', error);
          applyUpdateEvent({ status: 'check-failed' });
        }
      };
    }

    const installUpdateBtn = document.getElementById('install-update-btn');
    if (installUpdateBtn) {
      installUpdateBtn.onclick = async () => {
        const { downloadUrl } = getUpdateState();
        if (downloadUrl) {
          window.electronAPI.openExternal(downloadUrl);
          return;
        }
        // Installing closes the app, so an answer only comes back when it did not work.
        try {
          const result = await window.electronAPI.quitAndInstall();
          if (result?.success === false) {
            applyUpdateEvent({
              status: 'install-failed',
              error: result.error || t('Unknown error'),
            });
          }
        } catch (error) {
          console.error('Error installing the update:', error);
          applyUpdateEvent({
            status: 'install-failed',
            error: error?.message || t('Unknown error'),
          });
        }
      };
    }

    // Settings is built again on every open; the state it draws is not, so it only has to follow it.
    if (typeof unsubscribeUpdateState === 'function') unsubscribeUpdateState();
    unsubscribeUpdateState = subscribeToUpdateState(renderUpdateStatus);
    renderUpdateStatus();
  } catch (error) {
    console.error('Error initializing update UI:', error);
  }
}

export { relocalizeUpdateStatus, initUpdateUI };
