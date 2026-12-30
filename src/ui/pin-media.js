/** Display playback state and transport controls on pinned media players. */
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { getEntityCapabilities, getLocalizedEntityStateLabel } from './entities.js';
import { getDesktopPinCapabilitySignature } from './tile-options.js';
import {
  getDesktopPinMediaRenderProfile,
  createDesktopPinPanelRoot,
  syncDesktopPinPanelName,
  getDesktopPinPanelHeaderMarkup,
  desktopPinButtonLabelMarkup,
  setDesktopPinButtonLabel,
} from './pin-layout.js';
import { bindDesktopPinButton } from './pin-interactions.js';
import { getMediaTimeline } from './media-time.js';
import { callMediaPlayerService } from './media-details.js';

// States in which a player has something loaded; an idle, off or standby player has not.
const DESKTOP_PIN_MEDIA_ACTIVE_STATES = new Set(['playing', 'paused', 'buffering']);

function getDesktopPinMediaValue(entity) {
  const timeline = getMediaTimeline(entity);
  const state = typeof entity?.state === 'string' ? entity.state : '';
  return {
    title: entity?.attributes?.media_title || '',
    artist: entity?.attributes?.media_artist || entity?.attributes?.media_album_name || '',
    playing: state === 'playing',
    paused: state === 'paused',
    active: DESKTOP_PIN_MEDIA_ACTIVE_STATES.has(state),
    stateLabel: getLocalizedEntityStateLabel(state),
    progress:
      timeline.duration > 0
        ? Math.max(0, Math.min(100, (timeline.currentPosition / timeline.duration) * 100))
        : 0,
  };
}

// What the pin's header says: Playing or Paused, and for any other state (idle, off, standby,
// buffering) that state, since a switched-off player is not paused.
function getDesktopPinMediaStatusText(mediaValue, renderProfile) {
  if (mediaValue.playing) return renderProfile.statusText.playing;
  if (mediaValue.paused) return renderProfile.statusText.paused;
  return mediaValue.stateLabel;
}

// A player with nothing loaded says so; one that is playing without a title or artist leaves the
// line to the status instead of repeating its state.
function getDesktopPinMediaTitleText(mediaValue) {
  if (mediaValue.title) return mediaValue.title;
  return mediaValue.active ? mediaValue.stateLabel : t('Nothing playing');
}

function getDesktopPinMediaArtistText(mediaValue) {
  if (mediaValue.artist) return mediaValue.artist;
  return mediaValue.active ? '' : t('Ready');
}

function applyDesktopPinMediaVisualState(root, mediaValue) {
  if (!root || !mediaValue) return;
  const renderProfile = getDesktopPinMediaRenderProfile();
  root.dataset.state = mediaValue.playing ? 'playing' : 'paused';
  root.style.setProperty(
    '--desktop-pin-progress',
    String(Math.max(0, Math.min(1, mediaValue.progress / 100)))
  );

  const title = root.querySelector('.desktop-pin-media-title');
  if (title) title.textContent = getDesktopPinMediaTitleText(mediaValue);

  const artist = root.querySelector('.desktop-pin-media-artist');
  if (artist) artist.textContent = getDesktopPinMediaArtistText(mediaValue);

  const play = root.querySelector('.desktop-pin-media-play');
  if (play) {
    setDesktopPinButtonLabel(play, mediaValue.playing ? t('Pause') : t('Play'));
    play.dataset.active = mediaValue.playing ? 'true' : 'false';
    play.dataset.action = mediaValue.playing ? 'pause' : 'play';
  }

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getDesktopPinMediaStatusText(mediaValue, renderProfile);

  const bar = root.querySelector('.desktop-pin-panel-progress-fill');
  if (bar) bar.style.width = `${mediaValue.progress}%`;
}

function createDesktopPinMediaControlElement(entity) {
  const mediaValue = getDesktopPinMediaValue(entity);
  const capabilities = getEntityCapabilities(entity);
  const canTogglePlayback = mediaValue.playing ? capabilities.canPause : capabilities.canPlay;
  const mediaActions = [
    capabilities.canPreviousTrack
      ? { action: 'previous_track', label: t('Prev'), className: '' }
      : null,
    canTogglePlayback
      ? {
          action: mediaValue.playing ? 'pause' : 'play',
          label: mediaValue.playing ? t('Pause') : t('Play'),
          className: 'desktop-pin-media-play',
        }
      : null,
    capabilities.canNextTrack ? { action: 'next_track', label: t('Next'), className: '' } : null,
  ].filter(Boolean);
  const renderProfile = getDesktopPinMediaRenderProfile();
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-media-control'], {
    domain: 'media_player',
    state: mediaValue.playing ? 'playing' : 'paused',
  });
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);
  root.dataset.playbackActionAvailable = canTogglePlayback ? 'true' : 'false';

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getDesktopPinMediaStatusText(mediaValue, renderProfile),
        // The status line already says Playing or Paused; a second "Live"/"On" note repeated it.
        asideMarkup: '',
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-media-copy">
          <div class="desktop-pin-media-title">${utils.escapeHtml(getDesktopPinMediaTitleText(mediaValue))}</div>
          ${renderProfile.showArtist ? `<div class="desktop-pin-media-artist">${utils.escapeHtml(getDesktopPinMediaArtistText(mediaValue))}</div>` : ''}
        </div>
        <div class="desktop-pin-panel-progress">
          <div class="desktop-pin-panel-progress-fill" style="width: ${mediaValue.progress}%"></div>
        </div>
        ${
          mediaActions.length
            ? `<div class="desktop-pin-panel-actions">
          ${mediaActions
            .map(
              ({ action, label, className }) =>
                `<button class="desktop-pin-panel-button desktop-pin-panel-chip desktop-pin-media-action ${className}" type="button" data-action="${action}" data-active="${action === 'pause' ? 'true' : 'false'}">${desktopPinButtonLabelMarkup(label)}</button>`
            )
            .join('')}
        </div>`
            : `<div class="desktop-pin-panel-caption">${utils.escapeHtml(t('No playback controls advertised'))}</div>`
        }
      </div>
    </div>
  `;

  root.querySelectorAll('.desktop-pin-media-action').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const action = button.dataset.action;
      callMediaPlayerService(entity.entity_id, action);
    });
  });

  return root;
}

function updateExistingDesktopPinMediaControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-media-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinMediaRenderProfile();
  const capabilities = getEntityCapabilities(entity);
  const canTogglePlayback =
    entity.state === 'playing' ? capabilities.canPause : capabilities.canPlay;
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity) ||
    root.dataset.playbackActionAvailable !== (canTogglePlayback ? 'true' : 'false')
  ) {
    root.replaceWith(createDesktopPinMediaControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  syncDesktopPinPanelName(root, entity);
  applyDesktopPinMediaVisualState(root, getDesktopPinMediaValue(entity));
  return true;
}

export {
  getDesktopPinMediaValue,
  applyDesktopPinMediaVisualState,
  createDesktopPinMediaControlElement,
  updateExistingDesktopPinMediaControl,
};
