/** Show Home Assistant update progress, release information and install actions. */
import state from '../state.js';
import * as utils from '../utils.js';
import { deviceSession, hasLiveState } from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { describeEntity, runEntityAction } from './entities.js';
import {
  followDeviceDialog,
  showUnavailableDialogState,
  getDialogEntity,
  trackDeviceCommands,
  createEntityDetailModal,
} from './dialogs.js';
import { confirmDeviceAction } from './commands.js';

function resolveSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function getUpdateProgressPercent(attributes) {
  if (
    typeof attributes?.update_percentage === 'number' &&
    Number.isFinite(attributes.update_percentage)
  ) {
    return Math.max(0, Math.min(100, Math.round(attributes.update_percentage)));
  }
  if (typeof attributes?.in_progress === 'number' && Number.isFinite(attributes.in_progress)) {
    return Math.max(0, Math.min(100, Math.round(attributes.in_progress)));
  }
  return null;
}

/**
 * Detail and control dialog for a Home Assistant `update.*` entity: shows installed and latest
 * versions, plain-text release summary, validated release notes link, live installation progress,
 * and Install (confirmed) / Skip actions.
 */
function showUpdateDetails(entity) {
  if (!entity?.entity_id) return;
  let unsubscribe = null;
  let closed = false;
  const commands = trackDeviceCommands();
  const modal = createEntityDetailModal({
    className: 'update-detail-modal',
    title: utils.getEntityDisplayName(entity),
    onClose: () => {
      closed = true;
      unsubscribe?.();
    },
  });
  modal.dataset.dialogEntityId = entity.entity_id;

  const body = modal.querySelector('.modal-body');
  const subtitle = document.createElement('p');
  subtitle.className = 'update-detail-subtitle hidden';

  const versions = document.createElement('div');
  versions.className = 'update-detail-versions';

  const progressSection = document.createElement('div');
  progressSection.className = 'update-detail-progress hidden';
  const progressLabel = document.createElement('div');
  progressLabel.className = 'update-progress-label';
  progressLabel.setAttribute('role', 'status');
  const progressTrack = document.createElement('div');
  progressTrack.className = 'update-progress-track';
  progressTrack.setAttribute('role', 'progressbar');
  progressTrack.setAttribute('aria-valuemin', '0');
  progressTrack.setAttribute('aria-valuemax', '100');
  const progressFill = document.createElement('div');
  progressFill.className = 'update-progress-fill';
  progressTrack.appendChild(progressFill);
  progressSection.append(progressLabel, progressTrack);

  const summary = document.createElement('div');
  summary.className = 'update-detail-summary hidden';

  const releaseNotesWrap = document.createElement('div');
  releaseNotesWrap.className = 'update-detail-release-notes hidden';
  const releaseNotesLink = document.createElement('a');
  releaseNotesLink.className = 'update-release-notes-link';
  releaseNotesLink.target = '_blank';
  releaseNotesLink.rel = 'noopener noreferrer';
  releaseNotesLink.textContent = t('Release notes');
  releaseNotesWrap.appendChild(releaseNotesLink);

  const backupWrap = document.createElement('label');
  backupWrap.className = 'update-detail-backup hidden';
  const backupCheckbox = document.createElement('input');
  backupCheckbox.type = 'checkbox';
  backupCheckbox.className = 'update-backup-checkbox';
  const backupLabel = document.createElement('span');
  backupLabel.textContent = t('Create backup before installing');
  backupWrap.append(backupCheckbox, backupLabel);

  body.append(subtitle, versions, progressSection, summary, releaseNotesWrap, backupWrap);

  const actions = document.createElement('div');
  actions.className = 'modal-footer update-detail-actions';
  const skipButton = document.createElement('button');
  skipButton.type = 'button';
  skipButton.className = 'btn btn-secondary update-action-skip';
  skipButton.dataset.updateAction = 'skip';
  skipButton.textContent = t('Skip');

  const installButton = document.createElement('button');
  installButton.type = 'button';
  installButton.className = 'btn btn-primary update-action-install';
  installButton.dataset.updateAction = 'install';
  installButton.textContent = t('Install');

  actions.append(skipButton, installButton);
  modal.querySelector('.modal-content')?.append(actions);

  const live = () => getDialogEntity(state.STATES?.[entity.entity_id], entity);

  let currentReleaseUrl = null;
  releaseNotesLink.addEventListener('click', (event) => {
    event.preventDefault();
    if (!currentReleaseUrl) return;
    window.electronAPI?.openExternal?.(currentReleaseUrl)?.catch?.((error) => {
      console.error('Error opening release notes:', error);
    });
  });

  const refresh = () => {
    const current = live();
    const attrs = current.attributes || {};
    const description = describeEntity(current);
    const available = current.state !== 'unavailable';
    showUnavailableDialogState(modal, current);
    const isPending = current.state === 'on';
    const inProgress = Boolean(attrs.in_progress);
    const installedVersion =
      typeof attrs.installed_version === 'string' ? attrs.installed_version.trim() : '';
    const latestVersion =
      typeof attrs.latest_version === 'string' ? attrs.latest_version.trim() : '';
    const skippedVersion =
      typeof attrs.skipped_version === 'string' ? attrs.skipped_version.trim() : '';
    const isSkipped = Boolean(skippedVersion && latestVersion && skippedVersion === latestVersion);

    const displayName = utils.getEntityDisplayName(current);
    const titleEl = modal.querySelector('.modal-header h2');
    if (titleEl) titleEl.textContent = displayName;

    const entityTitle = typeof attrs.title === 'string' ? attrs.title.trim() : '';
    const showSubtitle = Boolean(entityTitle && entityTitle !== displayName);
    subtitle.textContent = showSubtitle ? entityTitle : '';
    subtitle.classList.toggle('hidden', !showSubtitle);

    versions.replaceChildren();
    if (installedVersion) {
      const installedBadge = document.createElement('span');
      installedBadge.className = 'update-version-badge update-version-installed';
      installedBadge.textContent = installedVersion;
      versions.appendChild(installedBadge);
    }
    if (latestVersion && latestVersion !== installedVersion) {
      if (installedVersion) {
        const arrow = document.createElement('span');
        arrow.className = 'update-version-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '→';
        versions.appendChild(arrow);
      }
      const latestBadge = document.createElement('span');
      latestBadge.className = 'update-version-badge update-version-latest';
      latestBadge.textContent = latestVersion;
      versions.appendChild(latestBadge);
    } else if (!isPending && available) {
      const statusBadge = document.createElement('span');
      statusBadge.className = 'update-version-status';
      statusBadge.textContent = t('Up to date');
      versions.appendChild(statusBadge);
    }
    if (isSkipped) {
      const skippedBadge = document.createElement('span');
      skippedBadge.className = 'update-version-status';
      skippedBadge.textContent = t('Skipped');
      versions.appendChild(skippedBadge);
    }

    progressSection.classList.toggle('hidden', !inProgress);
    if (inProgress) {
      const percent = getUpdateProgressPercent(attrs);
      if (percent !== null) {
        progressLabel.textContent = t('Installing ({{percent}})', {
          percent: formatPercent(percent),
        });
        progressTrack.setAttribute('aria-valuenow', String(percent));
        progressFill.classList.remove('is-indeterminate');
        progressFill.style.width = `${percent}%`;
      } else {
        progressLabel.textContent = t('Installing update...');
        progressTrack.removeAttribute('aria-valuenow');
        progressFill.classList.add('is-indeterminate');
        progressFill.style.width = '';
      }
    }

    const releaseSummary =
      typeof attrs.release_summary === 'string' ? attrs.release_summary.trim() : '';
    summary.textContent = releaseSummary;
    summary.classList.toggle('hidden', !releaseSummary);

    currentReleaseUrl = resolveSafeExternalUrl(attrs.release_url);
    if (currentReleaseUrl) {
      releaseNotesLink.href = currentReleaseUrl;
      releaseNotesWrap.classList.remove('hidden');
    } else {
      releaseNotesLink.removeAttribute('href');
      releaseNotesWrap.classList.add('hidden');
    }

    const canInstall = available && isPending && description.capabilities.canInstall && !inProgress;
    const canSkip = available && isPending && !isSkipped && !inProgress;
    backupWrap.classList.toggle('hidden', !(canInstall && description.capabilities.canBackup));
    const offline = !hasLiveState(entity.entity_id);
    backupCheckbox.disabled = offline || commands.pending || !canInstall;

    skipButton.classList.toggle('hidden', !canSkip);
    skipButton.disabled = offline || commands.pending || !canSkip;
    installButton.classList.toggle('hidden', !canInstall);
    installButton.disabled = offline || commands.pending || !canInstall;
    actions.classList.toggle('hidden', !canSkip && !canInstall);
  };

  const sendUpdateAction = async (current, action, data) => {
    const started = deviceSession();
    const finish = commands.begin();
    const restoreControls = dialogs.disableControlsKeepingFocus([
      skipButton,
      installButton,
      backupCheckbox,
    ]);
    try {
      const result = await runEntityAction(current, action, data);
      if (!result.ok || closed || started !== deviceSession()) return;
      if (action === 'skip') dialogs.showToast(t('Update skipped'), 'info', 3000);
      else dialogs.showToast(t('Update started'), 'success', 3000);
    } finally {
      if (finish()) {
        restoreControls();
        if (!closed) refresh();
      }
    }
  };

  skipButton.addEventListener('click', () => {
    const current = live();
    if (closed || skipButton.disabled || current.state !== 'on') return;
    void sendUpdateAction(current, 'skip');
  });

  installButton.addEventListener('click', async () => {
    const current = live();
    if (closed || installButton.disabled || current.state !== 'on') return;
    const displayName = utils.getEntityDisplayName(current);
    const latestVersion =
      typeof current.attributes?.latest_version === 'string'
        ? current.attributes.latest_version.trim()
        : '';
    const confirmMessage = latestVersion
      ? t('Install {{name}} ({{version}})?', { name: displayName, version: latestVersion })
      : t('Install the pending update for {{name}}?', { name: displayName });
    const confirmed = await confirmDeviceAction(current, t('Install update?'), confirmMessage, {
      confirmText: t('Install'),
    });
    if (!confirmed || closed) return;

    const latest = live();
    if (latest.state !== 'on') {
      refresh();
      return;
    }
    const installOptions =
      !backupWrap.classList.contains('hidden') && backupCheckbox.checked ? { backup: true } : {};
    await sendUpdateAction(latest, 'install', installOptions);
  });

  unsubscribe = followDeviceDialog(modal, entity, () => {
    if (!closed) refresh();
  });
  refresh();
}

export { showUpdateDetails };
