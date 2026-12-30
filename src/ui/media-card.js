/** Render the primary media card, including artwork retries and transport controls. */
import state from '../state.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { setIconContent } from '../icons.js';
import { lineIconMarkup } from '../entity-icons.js';
import { canPerformMediaAction } from './entities.js';
import { refreshVisibleEntityCache } from './callbacks.js';
import {
  getMediaFallbackText,
  getMediaArtworkSource,
  normalizeMediaArtworkTarget,
  buildMediaArtworkProxyUrl,
  updateMediaSeekBar,
} from './media-time.js';
import { callMediaPlayerService } from './media-details.js';
import { openEntityControls } from './actions.js';

const failedMediaArtworkRetryAtByUrl = new Map();

const MEDIA_ARTWORK_RETRY_DELAY_MS = 30000;

function pruneExpiredArtworkRetryEntries(now = Date.now()) {
  failedMediaArtworkRetryAtByUrl.forEach((retryAt, key) => {
    if (!retryAt || retryAt <= now) {
      failedMediaArtworkRetryAtByUrl.delete(key);
    }
  });
}

let isMediaTileVisible = false;

let lastMediaTileRenderSignature = '';

let lastMediaTileArtworkSrc = '';

const mediaTilePlaceholderMarkup = () =>
  `<div class="media-tile-artwork-placeholder">${lineIconMarkup('music')}</div>`;

// The primary card's picture: drawn when the player's artwork target changes, and again once a
// picture that failed has waited out its retry delay. It follows the picture's target, not its
// proxy URL: that carries a 30 s cache bucket, and the next volume change after each bucket would
// redraw the same picture. Cheap when nothing is due, so it runs on every update.
function renderMediaTileArtwork(artworkTarget) {
  const artworkContainer = document.getElementById('media-tile-artwork');
  if (!artworkContainer) return;
  const retryKey = artworkTarget ? utils.base64Encode(artworkTarget) : '';
  const now = Date.now();
  pruneExpiredArtworkRetryEntries(now);
  // The picture this card already shows for the same target stays. The retry marker below is
  // shared with the player's Quick Access tile, whose own request can fail while this one loaded,
  // and a marker of its making only holds back new requests.
  if (
    artworkTarget &&
    artworkContainer.querySelector('img') &&
    lastMediaTileArtworkSrc === artworkTarget
  ) {
    return;
  }
  // A picture that failed is not asked for again at every state change.
  if (artworkTarget && (failedMediaArtworkRetryAtByUrl.get(retryKey) || 0) <= now) {
    const img = document.createElement('img');
    img.src = buildMediaArtworkProxyUrl(artworkTarget);
    img.alt = t('Album art');
    img.onload = () => failedMediaArtworkRetryAtByUrl.delete(retryKey);
    img.onerror = () => {
      failedMediaArtworkRetryAtByUrl.set(retryKey, Date.now() + MEDIA_ARTWORK_RETRY_DELAY_MS);
      // A picture that was replaced while it loaded fails into a card that shows another one.
      if (img.parentElement !== artworkContainer) return;
      artworkContainer.innerHTML = mediaTilePlaceholderMarkup();
      lastMediaTileArtworkSrc = '';
    };
    artworkContainer.innerHTML = '';
    artworkContainer.appendChild(img);
    lastMediaTileArtworkSrc = artworkTarget;
  } else if (lastMediaTileArtworkSrc !== '') {
    artworkContainer.innerHTML = mediaTilePlaceholderMarkup();
    lastMediaTileArtworkSrc = '';
  }
}

// --- Media Player Tile ---
function updateMediaTile() {
  try {
    const tile = document.getElementById('media-tile');
    if (!tile) return;

    // Check if a primary media player is configured
    const primaryPlayer = state.CONFIG.primaryMediaPlayer;
    if (!primaryPlayer) {
      tile.style.display = 'none';
      isMediaTileVisible = false;
      lastMediaTileRenderSignature = '';
      lastMediaTileArtworkSrc = '';
      refreshVisibleEntityCache();
      return;
    }

    // Get the media player entity
    const entity = state.STATES[primaryPlayer];
    if (!entity) {
      tile.style.display = 'none';
      isMediaTileVisible = false;
      lastMediaTileRenderSignature = '';
      lastMediaTileArtworkSrc = '';
      refreshVisibleEntityCache();
      return;
    }

    // Show the tile
    tile.style.display = 'grid';
    isMediaTileVisible = true;
    const actions = {
      'media-tile-play': entity.state === 'playing' ? 'pause' : 'play',
      'media-tile-prev': 'previous_track',
      'media-tile-next': 'next_track',
    };
    for (const [id, action] of Object.entries(actions)) {
      const control = document.getElementById(id);
      if (control) {
        control.disabled = !canPerformMediaAction(entity, action);
        control.setAttribute('aria-disabled', String(control.disabled));
      }
    }

    // An offline player has no picture to show, whatever it last advertised.
    const artworkTarget =
      entity.state === 'unavailable'
        ? null
        : normalizeMediaArtworkTarget(getMediaArtworkSource(entity));

    // Update media info
    const titleEl = document.getElementById('media-tile-title');
    const artistEl = document.getElementById('media-tile-artist');
    const mediaTitle =
      entity.attributes?.media_title ||
      getMediaFallbackText(entity, { idleText: t('No media playing') });
    const mediaArtist = entity.attributes?.media_artist || '';
    const isPlaying = entity.state === 'playing';
    // The words and the play button are redrawn only when one of them changes; the volume and the
    // position change far more often and must not touch them.
    const nextSignature = JSON.stringify({
      entityId: entity.entity_id,
      state: entity.state || '',
      title: mediaTitle,
      artist: mediaArtist,
    });

    if (nextSignature !== lastMediaTileRenderSignature) {
      lastMediaTileRenderSignature = nextSignature;

      if (titleEl && titleEl.textContent !== mediaTitle) titleEl.textContent = mediaTitle;
      if (artistEl && artistEl.textContent !== mediaArtist) artistEl.textContent = mediaArtist;

      // Update play/pause button
      const playBtn = document.getElementById('media-tile-play');
      if (playBtn) {
        setIconContent(playBtn, isPlaying ? 'pause' : 'play', { size: 30 });
        playBtn.classList.toggle('playing', isPlaying);
      }
    }

    // The picture is kept up outside the signature gate: a picture that failed to load is asked for
    // again once its retry delay has passed, on whichever update comes next, even when nothing
    // else about the player changed in between.
    renderMediaTileArtwork(artworkTarget);

    // Keep seek bar updates separate from metadata/artwork render signature.
    updateMediaSeekBar(entity);
    bindPrimaryMediaCardControls(tile, entity);
    refreshVisibleEntityCache();
  } catch (error) {
    console.error('Error updating media tile:', error);
  }
}

// The artwork and the title open the player's dialog, where volume, mute and seeking live; the
// card itself only has previous, play and next. The title is a button for the keyboard, named for
// the player it opens.
function bindPrimaryMediaCardControls(tile, entity) {
  const name = utils.getEntityDisplayName(entity);
  const label = t('Controls for {{name}}', { name });
  const artwork = tile.querySelector('.media-tile-artwork');
  const info = tile.querySelector('.media-tile-info');
  if (info) {
    info.setAttribute('role', 'button');
    info.tabIndex = 0;
    // The button is named by the title and artist it shows; an aria-label would replace them with
    // the player's name. What it does is its description.
    let hint = info.querySelector('.media-tile-controls-hint');
    if (!hint) {
      hint = document.createElement('span');
      hint.className = 'sr-only media-tile-controls-hint';
      hint.id = 'media-tile-controls-hint';
      info.appendChild(hint);
    }
    hint.textContent = label;
    info.setAttribute('aria-describedby', hint.id);
  }
  if (artwork) artwork.title = label;
  if (tile.dataset.opensControls === 'true') return;
  tile.dataset.opensControls = 'true';
  const open = () => {
    const player = state.STATES?.[state.CONFIG?.primaryMediaPlayer];
    if (player) openEntityControls(player);
  };
  artwork?.addEventListener('click', open);
  info?.addEventListener('click', open);
  info?.addEventListener('keydown', (event) => {
    if ((event.key !== 'Enter' && event.key !== ' ') || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    open();
  });
}

function callMediaTileService(action) {
  try {
    const primaryPlayer = state.CONFIG.primaryMediaPlayer;
    if (!primaryPlayer) return;

    const mapped = { previous: 'previous_track', next: 'next_track', play: 'play', pause: 'pause' };
    if (mapped[action]) return callMediaPlayerService(primaryPlayer, mapped[action]);
  } catch (error) {
    console.error('Error calling media tile service:', error);
    dialogs.showToast(t('Failed to control media player'), 'error', 3000);
  }
}

export {
  failedMediaArtworkRetryAtByUrl,
  MEDIA_ARTWORK_RETRY_DELAY_MS,
  pruneExpiredArtworkRetryEntries,
  isMediaTileVisible,
  updateMediaTile,
  callMediaTileService,
};
