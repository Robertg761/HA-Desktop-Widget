/** Control playback, volume and speaker groups in the media player dialog. */
import state from '../state.js';
import * as utils from '../utils.js';
import { deviceSession, hasLiveState } from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { applyCloseButtonIcons, setIconContent } from '../icons.js';
import { attachOpenInHomeAssistantHeaderButton } from '../ha-open-link.js';
import {
  describeEntity,
  getEntityDomain,
  runEntityAction,
  isEntityAvailable,
  getEntityCapabilities,
  canPerformMediaAction,
  entityDetailClosers,
  ensureEntityCacheScope,
  escapeHtmlAttribute,
  canSeekMedia,
} from './entities.js';
import {
  getMediaArtworkSource,
  getMediaTimeline,
  clampRange,
  getMediaSeekTarget,
  normalizeMediaArtworkTarget,
  buildMediaArtworkProxyUrl,
  updateMediaSeekBar,
} from './media-time.js';
import {
  startOnHeading,
  activateAccessibleDialogModal,
  followDeviceDialog,
  showUnavailableDialogState,
  trackDeviceCommands,
  trackSliderGrip,
} from './dialogs.js';
import { attachEntityTimelineHeaderButton } from './timeline.js';

// Which controls the media dialog renders. Lost capabilities only disable a rendered control;
// gained ones and changed choices need the dialog rebuilt.
function getMediaDetailControls(entity) {
  const capabilities = getEntityCapabilities(entity);
  return [
    capabilities.canPreviousTrack,
    capabilities.canNextTrack,
    capabilities.canPlay || capabilities.canPause,
    canSeekMedia(entity),
    capabilities.canSetVolume,
    capabilities.canMute,
    capabilities.canSelectSource && JSON.stringify(capabilities.sourceList),
    capabilities.canSelectSoundMode && JSON.stringify(capabilities.soundModeList),
    capabilities.canGroup,
    capabilities.canShuffle,
    capabilities.canRepeat,
  ];
}

function canJoinSpeakerGroup(player) {
  if (getEntityDomain(player?.entity_id) !== 'media_player') return false;
  const { available, capabilities } = describeEntity(player);
  return available && capabilities.canGroup;
}

function getGroupablePlayers(entityId) {
  return Object.values(state.STATES || {})
    .filter((candidate) => candidate?.entity_id !== entityId && canJoinSpeakerGroup(candidate))
    .sort((a, b) =>
      utils.getEntityDisplayName(a).localeCompare(utils.getEntityDisplayName(b), undefined, {
        sensitivity: 'base',
      })
    );
}

// "+10s" and "−10s" (a real minus), in the active language: the seek buttons say how far they
// jump. The unit comes from Intl, so it needs no string of its own. Arabic wraps the sign in
// direction marks that would put it behind the number, and the transport row keeps its signs in
// front, so the marks go.
function formatSeekStep(seconds) {
  return formatNumber(seconds, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'narrow',
    signDisplay: 'always',
  })
    .replace(/[\u061C\u200E\u200F]/g, '')
    .replace('-', '\u2212');
}

// `replaces` and `focusSelector` rebuild a dialog the user is looking at (the player gained a
// control): the new one takes the old one's place and opener, and focus returns to the same control.
function showMediaDetail(entity, { replaces = null, focusSelector = null } = {}) {
  try {
    ensureEntityCacheScope();
    const renderedControls = getMediaDetailControls(entity);
    const name = utils.escapeHtml(utils.getEntityDisplayName(entity));
    const rawMediaTitle = entity.attributes?.media_title || '';
    const rawMediaArtist = entity.attributes?.media_artist || '';
    const mediaTitle = utils.escapeHtml(rawMediaTitle);
    const mediaArtist = utils.escapeHtml(rawMediaArtist);
    const initialTimeline = getMediaTimeline(entity);
    const mediaCapabilities = getEntityCapabilities(entity);
    const supportsSeek = canSeekMedia(entity);
    const supportsAnyPlaybackToggle = mediaCapabilities.canPlay || mediaCapabilities.canPause;
    const mediaAttributes = entity.attributes || {};
    const supportsVolumeSet = !!mediaCapabilities.canSetVolume;
    const supportsVolumeMute = !!mediaCapabilities.canMute;
    const initialVolume = clampRange(
      Math.round(Number(mediaAttributes.volume_level ?? 0) * 100),
      0,
      100
    );
    const initialMuted = mediaAttributes.is_volume_muted === true;
    const volumeControlsMarkup =
      supportsVolumeSet || supportsVolumeMute
        ? `
          <div class="media-volume-controls">
            ${
              supportsVolumeSet
                ? `
              <div class="media-volume-row">
                <label class="media-volume-label" for="media-volume-slider">${utils.escapeHtml(t('Volume'))}</label>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value="${initialVolume}"
                  id="media-volume-slider"
                  class="media-volume-slider"
                  aria-label="${escapeHtmlAttribute(t('Volume'))}"
                  aria-valuetext="${escapeHtmlAttribute(formatPercent(initialVolume))}"
                />
                <span class="media-volume-value" id="media-volume-value">${formatPercent(initialVolume)}</span>
              </div>
            `
                : ''
            }
            ${
              supportsVolumeMute
                ? `
              <button
                class="media-mute-toggle ${initialMuted ? 'active' : ''}"
                id="media-mute-toggle"
                type="button"
                aria-pressed="${initialMuted ? 'true' : 'false'}"
              >${utils.escapeHtml(t('Mute'))}</button>
            `
                : ''
            }
          </div>
        `
        : '';

    const sourceList = Array.isArray(mediaCapabilities.sourceList)
      ? mediaCapabilities.sourceList
      : [];
    const currentSource = typeof mediaAttributes.source === 'string' ? mediaAttributes.source : '';
    const sourceControlMarkup = mediaCapabilities.canSelectSource
      ? `
          <div class="media-source-control">
            <label class="media-volume-label" for="media-source-select">${utils.escapeHtml(t('Source'))}</label>
            <select id="media-source-select" class="form-control">
              <option value="" disabled hidden ${sourceList.includes(currentSource) ? '' : 'selected'}>${utils.escapeHtml(currentSource || '—')}</option>
              ${sourceList
                .map(
                  (source) =>
                    `<option value="${escapeHtmlAttribute(source)}" ${source === currentSource ? 'selected' : ''}>${utils.escapeHtml(source)}</option>`
                )
                .join('')}
            </select>
          </div>
        `
      : '';
    const soundModes = mediaCapabilities.canSelectSoundMode ? mediaCapabilities.soundModeList : [];
    const currentSoundMode =
      typeof mediaAttributes.sound_mode === 'string' ? mediaAttributes.sound_mode : '';
    const soundModeControlMarkup = soundModes.length
      ? `
          <div class="media-source-control">
            <label class="media-volume-label" for="media-sound-mode-select">${utils.escapeHtml(t('Sound mode'))}</label>
            <select id="media-sound-mode-select" class="form-control">
              <option value="" disabled hidden ${soundModes.includes(currentSoundMode) ? '' : 'selected'}>${utils.escapeHtml(currentSoundMode || '—')}</option>
              ${soundModes
                .map(
                  (mode) =>
                    `<option value="${escapeHtmlAttribute(mode)}" ${mode === currentSoundMode ? 'selected' : ''}>${utils.escapeHtml(mode)}</option>`
                )
                .join('')}
            </select>
          </div>
        `
      : '';
    const groupMembers = mediaCapabilities.groupMembers || [];
    const groupControlMarkup = mediaCapabilities.canGroup
      ? `
          <fieldset class="media-group-control">
            <legend class="media-volume-label">${utils.escapeHtml(t('Speaker group'))}</legend>
            <div class="media-group-list"></div>
            <p class="control-capability-note">${utils.escapeHtml(t('No other speakers can be grouped with this one.'))}</p>
            <div class="media-group-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="media-group-join">${utils.escapeHtml(t('Group speakers'))}</button>
              <button type="button" class="btn btn-secondary btn-sm" id="media-group-unjoin" ${groupMembers.length > 1 ? '' : 'disabled'}>${utils.escapeHtml(t('Leave group'))}</button>
            </div>
          </fieldset>
        `
      : '';
    const initialShuffle = mediaAttributes.shuffle === true;
    const initialRepeat = ['off', 'all', 'one'].includes(mediaAttributes.repeat)
      ? mediaAttributes.repeat
      : 'off';
    const playbackModesMarkup =
      mediaCapabilities.canShuffle || mediaCapabilities.canRepeat
        ? `
          <div class="media-playback-modes">
            ${
              mediaCapabilities.canShuffle
                ? `<button type="button" class="btn btn-secondary btn-sm media-mode-btn ${initialShuffle ? 'active' : ''}" id="media-shuffle-btn" aria-pressed="${initialShuffle ? 'true' : 'false'}">${utils.escapeHtml(t('Shuffle'))}</button>`
                : ''
            }
            ${
              mediaCapabilities.canRepeat
                ? `<button type="button" class="btn btn-secondary btn-sm media-mode-btn ${initialRepeat !== 'off' ? 'active' : ''}" id="media-repeat-btn" data-repeat="${escapeHtmlAttribute(initialRepeat)}">${utils.escapeHtml(t('Repeat'))}: ${utils.escapeHtml(t(initialRepeat === 'one' ? 'One' : initialRepeat === 'all' ? 'All' : 'Off'))}</button>`
                : ''
            }
          </div>
        `
        : '';

    const fmt = (s) => utils.formatDuration(Math.max(0, Math.floor(s)) * 1000);

    const modal = document.createElement('div');
    modal.className = 'modal media-modal';
    modal.innerHTML = `
      <div class="modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="media-close" type="button" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="media-detail-info">
            <div class="media-detail-artwork" hidden></div>
            <div class="media-detail-text">
              <div class="media-detail-title" title="${escapeHtmlAttribute(rawMediaTitle)}">${mediaTitle || '—'}</div>
              <div class="media-detail-artist" title="${escapeHtmlAttribute(rawMediaArtist)}" ${mediaArtist ? '' : 'hidden'}>${mediaArtist}</div>
              <div class="media-detail-caption"></div>
            </div>
          </div>
          <div class="media-progress">
            <div class="media-time-row">
              <span id="media-current">${fmt(initialTimeline.currentPosition)}</span>
              <span id="media-total">${initialTimeline.duration ? fmt(initialTimeline.duration) : '--:--'}</span>
            </div>
            <div class="media-progress-track" role="progressbar" aria-labelledby="media-progress-label" aria-valuemin="0" aria-valuemax="100">
              <div class="media-progress-fill" id="media-progress-fill" style="width: 0%"></div>
            </div>
            <span class="sr-only" id="media-progress-label">${utils.escapeHtml(t('Position'))}</span>
          </div>
          ${volumeControlsMarkup}
          <div class="media-detail-controls">
            ${mediaCapabilities.canPreviousTrack ? `<button class="btn media-detail-prev-btn" data-action="previous_track" title="${escapeHtmlAttribute(t('Previous'))}" aria-label="${escapeHtmlAttribute(t('Previous track'))}"></button>` : ''}
            ${supportsSeek ? `<button class="btn media-detail-seek-btn" data-action="seek_relative" data-seek-delta="-10" title="${escapeHtmlAttribute(t('Rewind 10 seconds'))}" aria-label="${escapeHtmlAttribute(t('Rewind 10 seconds'))}">${formatSeekStep(-10)}</button>` : ''}
            ${supportsAnyPlaybackToggle ? `<button class="btn play-pause-btn media-detail-play-btn" data-action="play_pause" title="${escapeHtmlAttribute(t('Play/Pause'))}" aria-label="${escapeHtmlAttribute(t('Play or pause'))}"></button>` : ''}
            ${supportsSeek ? `<button class="btn media-detail-seek-btn" data-action="seek_relative" data-seek-delta="10" title="${escapeHtmlAttribute(t('Forward 10 seconds'))}" aria-label="${escapeHtmlAttribute(t('Forward 10 seconds'))}">${formatSeekStep(10)}</button>` : ''}
            ${mediaCapabilities.canNextTrack ? `<button class="btn media-detail-next-btn" data-action="next_track" title="${escapeHtmlAttribute(t('Next'))}" aria-label="${escapeHtmlAttribute(t('Next track'))}"></button>` : ''}
            ${
              !mediaCapabilities.canPreviousTrack &&
              !supportsSeek &&
              !supportsAnyPlaybackToggle &&
              !mediaCapabilities.canNextTrack
                ? `<span class="control-capability-note">${utils.escapeHtml(t("This player can't be controlled from here."))}</span>`
                : ''
            }
          </div>
          ${playbackModesMarkup}
          ${sourceControlMarkup}
          ${soundModeControlMarkup}
          ${groupControlMarkup}
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="media-close-footer">${utils.escapeHtml(t('Close'))}</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, entity);
    attachOpenInHomeAssistantHeaderButton(modal, entity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'media-detail-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: entity.entity_id,
    });

    // Set SVG icons for media controls
    // setIconContent already imported at top
    const prevBtn = modal.querySelector('.media-detail-prev-btn');
    const playBtn = modal.querySelector('.media-detail-play-btn');
    const nextBtn = modal.querySelector('.media-detail-next-btn');

    if (prevBtn) setIconContent(prevBtn, 'skipPrevious', { size: 20 });
    if (nextBtn) setIconContent(nextBtn, 'skipNext', { size: 20 });
    if (playBtn) {
      const isPlaying = entity.state === 'playing';
      setIconContent(playBtn, isPlaying ? 'pause' : 'play', { size: 24 });
      playBtn.dataset.playbackIcon = isPlaying ? 'pause' : 'play';
      if (isPlaying) playBtn.classList.add('playing');
    }

    const closeBtns = modal.querySelectorAll('#media-close, #media-close-footer');
    const progressFill = modal.querySelector('#media-progress-fill');
    const curEl = modal.querySelector('#media-current');
    const totalEl = modal.querySelector('#media-total');
    const progressTrack = modal.querySelector('.media-progress-track');
    const volumeSlider = modal.querySelector('#media-volume-slider');
    const volumeValue = modal.querySelector('#media-volume-value');
    const muteToggle = modal.querySelector('#media-mute-toggle');

    // Once Home Assistant removes the player, the opening snapshot must not keep its metadata or
    // controls alive.
    let removed = false;
    const liveMedia = () =>
      removed
        ? {
            ...entity,
            state: 'unavailable',
            attributes: {
              friendly_name: entity.attributes?.friendly_name,
              supported_features: entity.attributes?.supported_features,
            },
          }
        : state.STATES[entity.entity_id] || entity;

    const getLiveTimeline = () => getMediaTimeline(liveMedia());

    // Focus stays on a slider after a drag, so it cannot be the test for "being adjusted": the
    // volume the player settled on would never show.
    const isVolumeHeld = trackSliderGrip(volumeSlider, () => updateVolumeControls());
    // A volume edit is under way from the first input until the player has answered the command it
    // sent: the arrow keys never hold the slider, and a drag lets go before the runner sends the
    // last value. A live update in that time would put the old volume back under the user's hand.
    const volumeCommands = trackDeviceCommands();
    let missedVolumeUpdate = false;
    const isVolumeBeingSet = () => isVolumeHeld() || volumeCommands.pending;
    const updateVolumeControls = () => {
      const currentEntity = liveMedia();
      const attrs = currentEntity.attributes || {};
      missedVolumeUpdate = isVolumeBeingSet();
      if (volumeSlider && volumeValue && !missedVolumeUpdate) {
        // An off player reports no volume; show that instead of a made-up 0%.
        if (attrs.volume_level == null || !Number.isFinite(Number(attrs.volume_level))) {
          volumeValue.textContent = '—';
        } else {
          const volume = clampRange(Math.round(Number(attrs.volume_level) * 100), 0, 100);
          volumeSlider.value = String(volume);
          const volumeText = formatPercent(volume);
          volumeValue.textContent = volumeText;
          volumeSlider.setAttribute('aria-valuetext', volumeText);
        }
      }
      if (muteToggle) {
        const isMuted = attrs.is_volume_muted === true;
        muteToggle.classList.toggle('active', isMuted);
        muteToggle.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
      }
    };

    let tick;
    const updateProgress = () => {
      const timeline = getLiveTimeline();
      curEl.textContent = fmt(timeline.currentPosition);
      if (totalEl) totalEl.textContent = timeline.duration ? fmt(timeline.duration) : '--:--';
      if (progressFill) {
        const pct =
          timeline.duration > 0
            ? Math.max(0, Math.min(100, (timeline.currentPosition / timeline.duration) * 100))
            : 0;
        progressFill.style.width = pct + '%';
        progressTrack?.setAttribute('aria-valuenow', String(Math.round(pct)));
      }
    };
    const syncProgressTimer = () => {
      clearInterval(tick);
      tick = null;
      if (!document.hidden && hasLiveState(entity.entity_id) && liveMedia().state === 'playing') {
        tick = setInterval(updateProgress, 1000);
      }
    };

    // Wire up controls
    const updatePlayPauseBtn = () => {
      const currentEntity = liveMedia();
      const isCurrentlyPlaying = currentEntity.state === 'playing';
      const canTogglePlayback = canPerformMediaAction(
        currentEntity,
        isCurrentlyPlaying ? 'pause' : 'play'
      );
      const pp = modal.querySelector('.play-pause-btn');
      if (pp) {
        // setIconContent already imported at top
        const iconName = isCurrentlyPlaying ? 'pause' : 'play';
        if (pp.dataset.playbackIcon !== iconName) {
          setIconContent(pp, iconName, { size: 24 });
          pp.dataset.playbackIcon = iconName;
        }
        pp.classList.toggle('playing', isCurrentlyPlaying);
        pp.disabled = !canTogglePlayback;
        pp.setAttribute('aria-disabled', canTogglePlayback ? 'false' : 'true');
      }
      return { canTogglePlayback, isCurrentlyPlaying };
    };

    modal.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn');
      if (!btn || btn.disabled) return;
      const action = btn.dataset.action;
      if (action === 'previous_track' || action === 'next_track') {
        callMediaPlayerService(entity.entity_id, action);
      } else if (action === 'seek_relative') {
        callMediaPlayerService(entity.entity_id, 'seek_relative', {
          deltaSeconds: Number(btn.dataset.seekDelta),
        });
      } else if (action === 'play_pause') {
        const { canTogglePlayback, isCurrentlyPlaying } = updatePlayPauseBtn();
        if (!canTogglePlayback) return;
        callMediaPlayerService(entity.entity_id, isCurrentlyPlaying ? 'pause' : 'play');
        // Optimistically update UI
        setTimeout(() => updatePlayPauseBtn(), 100);
      }
    });

    if (volumeSlider) {
      volumeSlider.addEventListener('input', (e) => {
        if (!canPerformMediaAction(liveMedia(), 'volume_set')) return;
        const value = clampRange(Math.round(Number(e.target.value)), 0, 100);
        const volumeText = formatPercent(value);
        if (volumeValue) volumeValue.textContent = volumeText;
        volumeSlider.setAttribute('aria-valuetext', volumeText);
        const finish = volumeCommands.begin();
        runEntityAction(liveMedia(), 'volume', value / 100).then((outcome) => {
          if (!finish()) return;
          // A later value of the same drag took this one's place and will answer for it.
          if (outcome.superseded) return;
          // What the player reported meanwhile is shown now. A command that failed or was never
          // sent, because the player stopped accepting it, leaves the slider where the user put
          // it, so it goes back to the volume the player still has.
          if (modal.isConnected && (missedVolumeUpdate || !outcome.ok || !outcome.sent)) {
            updateVolumeControls();
          }
        });
      });
    }

    if (muteToggle) {
      muteToggle.addEventListener('click', () => {
        if (!canPerformMediaAction(liveMedia(), 'volume_mute')) return;
        const nextMuted = muteToggle.getAttribute('aria-pressed') !== 'true';
        muteToggle.classList.toggle('active', nextMuted);
        muteToggle.setAttribute('aria-pressed', nextMuted ? 'true' : 'false');
        callMediaPlayerService(entity.entity_id, 'volume_mute', {
          isVolumeMuted: nextMuted,
        });
      });
    }

    const sourceSelect = modal.querySelector('#media-source-select');
    if (sourceSelect) {
      sourceSelect.addEventListener('change', () => {
        const nextSource = sourceSelect.value;
        if (!nextSource) return;
        void runEntityAction(liveMedia(), 'select_source', nextSource);
      });
    }

    const soundModeSelect = modal.querySelector('#media-sound-mode-select');
    if (soundModeSelect) {
      soundModeSelect.addEventListener('change', () => {
        if (soundModeSelect.value)
          void runEntityAction(liveMedia(), 'select_sound_mode', soundModeSelect.value);
      });
    }

    const groupList = modal.querySelector('.media-group-list');
    const groupBoxes = new Map();
    const groupJoinBtn = modal.querySelector('#media-group-join');
    const groupUnjoinBtn = modal.querySelector('#media-group-unjoin');
    const checkedGroupIds = () =>
      [...groupList.querySelectorAll('input:checked:not(:disabled)')].map(
        (box) => box.dataset.entityId
      );
    groupList?.addEventListener('change', () => {
      groupJoinBtn.disabled = checkedGroupIds().length === 0;
    });
    // Keep the group and its pending choices in place as speakers come and go. A full
    // dialog replacement would briefly drop focus, allowing a second report to reset them.
    const syncSpeakers = () => {
      if (!groupList) return;
      const players = getGroupablePlayers(entity.entity_id);
      const ids = new Set(players.map((player) => player.entity_id));
      for (const [id, box] of groupBoxes) {
        if (ids.has(id)) continue;
        box.parentElement.remove();
        groupBoxes.delete(id);
      }
      const members = getEntityCapabilities(liveMedia()).groupMembers || [];
      players.forEach((player, index) => {
        const id = player.entity_id;
        let box = groupBoxes.get(id);
        if (!box) {
          const label = document.createElement('label');
          label.className = 'media-group-option';
          box = document.createElement('input');
          box.type = 'checkbox';
          box.dataset.entityId = id;
          box.checked = members.includes(id);
          label.append(box, document.createElement('span'));
          groupBoxes.set(id, box);
        }
        box.id = `media-group-member-${index}`;
        box.nextElementSibling.textContent = utils.getEntityDisplayName(player);
        const row = box.parentElement;
        if (groupList.children[index] !== row)
          groupList.insertBefore(row, groupList.children[index] || null);
      });
      groupList.classList.toggle('hidden', !players.length);
      groupList.nextElementSibling.hidden = players.length > 0;
      groupJoinBtn.hidden = !players.length;
    };
    if (groupJoinBtn) {
      groupJoinBtn.addEventListener('click', () => {
        void runEntityAction(liveMedia(), 'join', checkedGroupIds()).then((outcome) => {
          if (outcome.ok && outcome.sent) dialogs.showToast(t('Command sent'), 'success');
        });
      });
    }
    if (groupUnjoinBtn) {
      groupUnjoinBtn.addEventListener('click', () => {
        void runEntityAction(liveMedia(), 'unjoin').then((outcome) => {
          if (outcome.ok && outcome.sent) dialogs.showToast(t('Command sent'), 'success');
        });
      });
    }

    const shuffleBtn = modal.querySelector('#media-shuffle-btn');
    if (shuffleBtn) {
      shuffleBtn.addEventListener('click', () => {
        const nextShuffle = shuffleBtn.getAttribute('aria-pressed') !== 'true';
        shuffleBtn.classList.toggle('active', nextShuffle);
        shuffleBtn.setAttribute('aria-pressed', nextShuffle ? 'true' : 'false');
        void runEntityAction(liveMedia(), 'shuffle', nextShuffle);
      });
    }

    const repeatBtn = modal.querySelector('#media-repeat-btn');
    const formatRepeatLabel = (mode) =>
      `${t('Repeat')}: ${t(mode === 'one' ? 'One' : mode === 'all' ? 'All' : 'Off')}`;
    if (repeatBtn) {
      repeatBtn.addEventListener('click', () => {
        const current = repeatBtn.dataset.repeat || 'off';
        const nextRepeat = current === 'off' ? 'all' : current === 'all' ? 'one' : 'off';
        repeatBtn.dataset.repeat = nextRepeat;
        repeatBtn.classList.toggle('active', nextRepeat !== 'off');
        repeatBtn.textContent = formatRepeatLabel(nextRepeat);
        void runEntityAction(liveMedia(), 'repeat', nextRepeat);
      });
    }

    const artworkBox = modal.querySelector('.media-detail-artwork');
    const captionEl = modal.querySelector('.media-detail-caption');
    // The picture follows the player's artwork target, so a state change that leaves it alone
    // does not redraw it.
    const renderArtwork = (currentEntity) => {
      const target =
        currentEntity.state === 'unavailable'
          ? null
          : normalizeMediaArtworkTarget(getMediaArtworkSource(currentEntity));
      if ((artworkBox.dataset.artworkTarget || '') === (target || '')) return;
      artworkBox.dataset.artworkTarget = target || '';
      artworkBox.replaceChildren();
      artworkBox.hidden = !target;
      if (!target) return;
      const img = document.createElement('img');
      img.alt = t('Album art');
      img.src = buildMediaArtworkProxyUrl(target);
      img.onerror = () => {
        // A picture replaced while it loaded fails into a box that holds the newer one, which
        // would be cleared and, its target being the one on record, never drawn again.
        if (img.parentNode !== artworkBox) return;
        artworkBox.replaceChildren();
        artworkBox.hidden = true;
      };
      artworkBox.appendChild(img);
    };

    const renderMedia = () => {
      const currentEntity = liveMedia();
      const attrs = currentEntity.attributes || {};
      const titleText = attrs.media_title || '—';
      const titleEl = modal.querySelector('.media-detail-title');
      titleEl.textContent = titleText;
      titleEl.title = attrs.media_title || '';
      const artist = modal.querySelector('.media-detail-artist');
      artist.textContent = attrs.media_artist || '';
      artist.title = attrs.media_artist || '';
      artist.hidden = !attrs.media_artist;
      // Where it is playing: the state, then the app or input the player names.
      captionEl.textContent = [
        utils.getEntityDisplayState(currentEntity),
        attrs.app_name || attrs.source,
      ]
        .filter(Boolean)
        .join(' · ');
      renderArtwork(currentEntity);
      showUnavailableDialogState(modal, currentEntity);
      for (const control of modal.querySelectorAll('[data-action]')) {
        const action =
          control.dataset.action === 'play_pause'
            ? currentEntity.state === 'playing'
              ? 'pause'
              : 'play'
            : control.dataset.action;
        control.disabled = !canPerformMediaAction(currentEntity, action);
        control.setAttribute('aria-disabled', String(control.disabled));
      }
      if (volumeSlider) volumeSlider.disabled = !canPerformMediaAction(currentEntity, 'volume_set');
      if (muteToggle) muteToggle.disabled = !canPerformMediaAction(currentEntity, 'volume_mute');
      const liveCaps = describeEntity(currentEntity).capabilities;
      const isUnavailable =
        currentEntity.state === 'unavailable' || !hasLiveState(entity.entity_id);
      if (sourceSelect) {
        sourceSelect.disabled = isUnavailable || !liveCaps.canSelectSource;
        // A source the list does not name (or none at all) shows as itself, not as the first entry.
        const currentSource = typeof attrs.source === 'string' ? attrs.source : '';
        const listed = [...sourceSelect.options].some(
          (option) => option.value && option.value === currentSource
        );
        if (!listed) sourceSelect.options[0].textContent = currentSource || '—';
        if (document.activeElement !== sourceSelect)
          sourceSelect.value = listed ? currentSource : '';
      }
      if (soundModeSelect) {
        soundModeSelect.disabled = isUnavailable || !liveCaps.canSelectSoundMode;
        const currentMode = typeof attrs.sound_mode === 'string' ? attrs.sound_mode : '';
        const listed = [...soundModeSelect.options].some(
          (option) => option.value && option.value === currentMode
        );
        if (!listed) soundModeSelect.options[0].textContent = currentMode || '—';
        if (document.activeElement !== soundModeSelect)
          soundModeSelect.value = listed ? currentMode : '';
      }
      if (groupJoinBtn || groupUnjoinBtn) {
        const members = liveCaps.groupMembers || [];
        const canGroupNow = !isUnavailable && liveCaps.canGroup;
        groupBoxes.forEach((box) => {
          const member = state.STATES?.[box.dataset.entityId];
          box.disabled =
            !canGroupNow ||
            !hasLiveState(box.dataset.entityId) ||
            !isEntityAvailable(member) ||
            !getEntityCapabilities(member).canGroup;
          // What the group is now, unless the person is in the middle of choosing.
          if (!modal.querySelector('.media-group-control').contains(document.activeElement))
            box.checked = members.includes(box.dataset.entityId);
        });
        if (groupJoinBtn) groupJoinBtn.disabled = !canGroupNow || checkedGroupIds().length === 0;
        if (groupUnjoinBtn) groupUnjoinBtn.disabled = !canGroupNow || members.length < 2;
      }
      if (shuffleBtn) {
        const isShuffled = attrs.shuffle === true;
        shuffleBtn.disabled = isUnavailable || !liveCaps.canShuffle;
        shuffleBtn.classList.toggle('active', isShuffled);
        shuffleBtn.setAttribute('aria-pressed', isShuffled ? 'true' : 'false');
      }
      if (repeatBtn) {
        const currentRepeat = ['one', 'all'].includes(attrs.repeat) ? attrs.repeat : 'off';
        repeatBtn.disabled = isUnavailable || !liveCaps.canRepeat;
        repeatBtn.dataset.repeat = currentRepeat;
        repeatBtn.classList.toggle('active', currentRepeat !== 'off');
        repeatBtn.textContent = formatRepeatLabel(currentRepeat);
      }
      updatePlayPauseBtn();
      updateVolumeControls();
      updateProgress();
    };
    let unsubscribe = () => {};
    const onVisibilityChange = () => {
      if (document.hidden) {
        clearInterval(tick);
        tick = null;
      } else {
        refreshMedia();
      }
    };
    const stopUpdates = () => {
      clearInterval(tick);
      tick = null;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
    // Updates are pushed by entity state changes; progress only ticks while playing and visible.
    const refreshMedia = ({ connectionChanged = false } = {}) => {
      if (!modal.isConnected) {
        stopUpdates();
        return;
      }
      const currentEntity = liveMedia();
      if (
        getMediaDetailControls(currentEntity).some(
          (supported, index) => supported && supported !== renderedControls[index]
        )
      ) {
        // Controls are only rendered for the capabilities the player had at open, so rebuild
        // the dialog in place when it gains one, keeping focus on the same control.
        const focused = modal.contains(document.activeElement) ? document.activeElement : null;
        const focusSelector = focused?.id
          ? `#${focused.id}`
          : focused?.dataset?.action
            ? `[data-action="${focused.dataset.action}"]${focused.dataset.seekDelta ? `[data-seek-delta="${focused.dataset.seekDelta}"]` : ''}`
            : null;
        isClosing = true;
        entityDetailClosers.delete(closeModal);
        stopUpdates();
        showMediaDetail(currentEntity, { replaces: modal, focusSelector });
        modal.remove();
        return;
      }
      if (document.hidden && !connectionChanged) return;
      if (connectionChanged && hasLiveState(entity.entity_id)) syncSpeakers();
      renderMedia();
      syncProgressTimer();
    };
    const stopFollowingPlayer = followDeviceDialog(
      modal,
      entity,
      (next, options) => {
        removed = !next;
        refreshMedia(options);
      },
      { services: true, isMember: (id) => groupBoxes.has(id) }
    );
    // A speaker missing or unavailable in the snapshot has no checkbox to follow yet.
    // Recheck the list only when a player's eligibility changes.
    const stopFollowingSpeakers = mediaCapabilities.canGroup
      ? state.subscribeStates(
          (states, id) => {
            if (!id || id === entity.entity_id || !id.startsWith('media_player.')) return;
            if (groupBoxes.has(id) !== canJoinSpeakerGroup(states[id])) {
              refreshMedia({ connectionChanged: true });
            }
          },
          { live: true }
        )
      : null;
    unsubscribe = () => {
      stopFollowingPlayer();
      stopFollowingSpeakers?.();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Close handlers
    let isClosing = false;
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      stopUpdates();
      void dialogs.closeDialog(modal, { remove: true });
    };
    entityDetailClosers.add(closeModal);
    closeBtns.forEach((b) => b && (b.onclick = closeModal));

    // Init
    syncSpeakers();
    renderMedia();
    syncProgressTimer();

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);
  } catch (error) {
    console.error('Error showing media details:', error);
  }
}

function updateMediaEntityPosition(entityId, seekPosition) {
  const currentEntity = state.STATES?.[entityId];
  if (!currentEntity || !Number.isFinite(seekPosition)) return;

  const updatedEntity = {
    ...currentEntity,
    attributes: {
      ...(currentEntity.attributes || {}),
      media_position: seekPosition,
      media_position_updated_at: new Date().toISOString(),
    },
  };

  state.setEntityState(updatedEntity);

  if (state.CONFIG?.primaryMediaPlayer === entityId) {
    updateMediaSeekBar(updatedEntity);
  }
}

// The media controls' actions, as the runner names them.
const MEDIA_PLAYER_ACTIONS = {
  play: 'play',
  pause: 'pause',
  next_track: 'next_track',
  previous_track: 'previous_track',
  volume_set: 'volume',
  volume_mute: 'mute',
};

// Resolves to Home Assistant's response, null when the command failed, or undefined when none was
// sent because the player does not take it.
function callMediaPlayerService(entityId, action, options = {}) {
  try {
    const generation = ensureEntityCacheScope();
    const started = deviceSession();
    const entity = state.STATES[entityId];
    if (!canPerformMediaAction(entity, action)) return;
    let command;
    if (action === 'seek_relative') {
      const seekPosition = getMediaSeekTarget(entity, options.deltaSeconds);
      if (seekPosition == null) return;
      command = runEntityAction(entity, 'seek', seekPosition).then((outcome) => {
        if (
          outcome.ok &&
          outcome.sent &&
          started === deviceSession() &&
          generation === ensureEntityCacheScope()
        ) {
          updateMediaEntityPosition(entityId, seekPosition);
        }
        return outcome;
      });
    } else if (MEDIA_PLAYER_ACTIONS[action]) {
      const value =
        action === 'volume_set'
          ? clampRange(Number(options.volumeLevel), 0, 1)
          : action === 'volume_mute'
            ? !!options.isVolumeMuted
            : undefined;
      command = runEntityAction(entity, MEDIA_PLAYER_ACTIONS[action], value);
    } else {
      console.warn('Unknown media player action:', action);
      return;
    }
    return command.then((outcome) => {
      if (!outcome.sent) return undefined;
      return outcome.ok ? outcome.result : null;
    });
  } catch (error) {
    console.error('Error calling media player service:', error);
    dialogs.showToast(t('Failed to control media player'), 'error', 3000);
    return undefined;
  }
}

export { showMediaDetail, callMediaPlayerService };
