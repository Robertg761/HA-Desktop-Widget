/** Distinguish a short activation from a press that opens detailed controls. */
import state from '../state.js';
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { getRendererHost } from '@hadw/renderer/host.js';
import { editState } from './edit-state.js';
import {
  activePressTimers,
  emitUiDebug,
  shouldBlockInteraction,
  escapeHtmlAttribute,
} from './entities.js';
import {
  failedMediaArtworkRetryAtByUrl,
  MEDIA_ARTWORK_RETRY_DELAY_MS,
  pruneExpiredArtworkRetryEntries,
} from './media-card.js';
import {
  getMediaFallbackText,
  getMediaArtworkSource,
  normalizeMediaArtworkTarget,
} from './media-time.js';
import { showMediaDetail } from './media-details.js';
import { executeEntityPrimaryAction } from './actions.js';
import { showBrightnessSlider } from './light.js';
import { showClimateControls } from './climate.js';
import { showFanControls } from './fan.js';
import { showCoverControls } from './cover.js';

function setupPressAndHoldToggle(div, entity, onLongPress) {
  try {
    const liveEntity = () => state.STATES?.[entity.entity_id] || entity;
    // The press in progress on this tile.
    const press = {
      // Whether the press being released started on this tile. A mouse has no implicit capture,
      // so a press on another tile, the grid gap or a page tab released over this one reaches it
      // as a pointerup too; a native button does not click then, and neither does a tile.
      started: false,
      // The long-press timer while it runs, and whether it fired.
      timer: null,
      longPressed: false,
      // The release ran the action, so the click that follows must not run it again.
      shortPressHandled: false,
    };

    const startPress = (e) => {
      if (e && typeof e.button === 'number' && e.button !== 0) return;
      const blocked = shouldBlockInteraction(div);
      emitUiDebug('quick_access.pointer_down', {
        entityId: entity.entity_id,
        pointerType: e?.pointerType || 'unknown',
        button: typeof e?.button === 'number' ? e.button : null,
        blocked,
        reorganizeMode: editState.isReorganizeMode,
      });
      if (blocked) {
        return;
      }
      press.started = true;
      press.longPressed = false;
      press.shortPressHandled = false;
      if (press.timer) {
        clearTimeout(press.timer);
        activePressTimers.delete(press.timer);
      }
      press.timer = setTimeout(() => {
        press.longPressed = true;
        activePressTimers.delete(press.timer);
        press.timer = null;
        emitUiDebug('quick_access.long_press', {
          entityId: entity.entity_id,
          domain: entity.entity_id.split('.')[0],
          state: liveEntity().state,
        });
        onLongPress(liveEntity());
      }, 500);
      activePressTimers.add(press.timer);
    };

    const cancelPress = () => {
      emitUiDebug('quick_access.pointer_cancel', {
        entityId: entity.entity_id,
        hadActiveTimer: !!press.timer,
      });
      press.started = false;
      if (press.timer) {
        clearTimeout(press.timer);
        activePressTimers.delete(press.timer);
        press.timer = null;
      }
    };

    const endPress = (e) => {
      if (e && typeof e.button === 'number' && e.button !== 0) return;
      // Read before cancelPress clears them.
      const { started, longPressed: wasLongPress } = press;
      cancelPress();
      if (!started) return;
      const blocked = shouldBlockInteraction(div);
      emitUiDebug('quick_access.pointer_up', {
        entityId: entity.entity_id,
        pointerType: e?.pointerType || 'unknown',
        blocked,
        wasLongPress,
        reorganizeMode: editState.isReorganizeMode,
      });

      // Let click alone run a touch tap. Chromium can deliver it after the
      // shortPressHandled timer has cleared, toggling the tile a second time.
      if (blocked || wasLongPress || e.pointerType === 'touch') {
        return;
      }

      press.shortPressHandled = true;
      emitUiDebug('quick_access.short_press_toggle', {
        entityId: entity.entity_id,
        domain: entity.entity_id.split('.')[0],
        state: liveEntity().state,
      });
      executeEntityPrimaryAction(liveEntity(), { source: 'quick-access-short-press' });
      setTimeout(() => {
        press.shortPressHandled = false;
      }, 0);
    };

    div.addEventListener('pointerdown', startPress);
    div.addEventListener('pointerup', endPress);
    div.addEventListener('pointercancel', cancelPress);
    div.addEventListener('pointerleave', cancelPress);
    div.addEventListener('click', (e) => {
      const blocked = shouldBlockInteraction(div);
      emitUiDebug('quick_access.click', {
        entityId: entity.entity_id,
        blocked,
        shortPressHandled: press.shortPressHandled,
        longPressTriggered: press.longPressed,
        reorganizeMode: editState.isReorganizeMode,
      });
      if (press.shortPressHandled || blocked || press.longPressed) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      emitUiDebug('quick_access.click_toggle', {
        entityId: entity.entity_id,
        domain: entity.entity_id.split('.')[0],
        state: liveEntity().state,
      });
      executeEntityPrimaryAction(liveEntity(), { source: 'quick-access-click' });
    });
  } catch (error) {
    console.error('Error setting up press/hold controls:', error);
    emitUiDebug('quick_access.setup_press_hold_error', {
      entityId: entity?.entity_id || null,
      error: error?.message || String(error),
    });
  }
}

function setupLightControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showBrightnessSlider(liveEntity));
  } catch (error) {
    console.error('Error setting up light controls:', error);
  }
}

function setupClimateControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showClimateControls(liveEntity));
  } catch (error) {
    console.error('Error setting up climate controls:', error);
  }
}

function setupFanControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showFanControls(liveEntity));
  } catch (error) {
    console.error('Error setting up fan controls:', error);
  }
}

function setupCoverControls(div, entity) {
  try {
    setupPressAndHoldToggle(div, entity, (liveEntity) => showCoverControls(liveEntity));
  } catch (error) {
    console.error('Error setting up cover controls:', error);
  }
}

function setupMediaPlayerControls(div, entity) {
  try {
    if (!div || !entity) return;

    // Get media info
    const mediaTitle = entity.attributes?.media_title || '';
    const mediaArtist = entity.attributes?.media_artist || '';
    const mediaAlbum = entity.attributes?.media_album_name || '';
    const isPlaying = entity.state === 'playing';
    const isOff = entity.state === 'off' || entity.state === 'idle';
    // A line that does not fit is cut with an ellipsis, so the full text is its tooltip.
    const mediaLine = (className, text) =>
      `<div class="${className}" title="${escapeHtmlAttribute(text)}">${utils.escapeHtml(text)}</div>`;

    // Create media info display
    let mediaInfo = '';
    if (mediaTitle) {
      // Show title and artist on separate lines, album only if there's space
      mediaInfo = `<div class="media-info">
        ${mediaLine('media-title', mediaTitle)}
        ${mediaArtist ? mediaLine('media-artist', mediaArtist) : ''}
        ${mediaAlbum && !mediaArtist ? mediaLine('media-album', mediaAlbum) : ''}
      </div>`;
    } else {
      mediaInfo = `<div class="media-info"><div class="media-title">${utils.escapeHtml(getMediaFallbackText(entity))}</div></div>`;
    }

    // Update the control info section (no inline controls; whole tile toggles)
    const controlInfo = div.querySelector('.control-info');
    if (controlInfo) {
      const nextInfoMarkup = `
        <div class="control-name">${utils.escapeHtml(utils.getEntityDisplayName(entity))}</div>
        ${mediaInfo}
      `;
      if (controlInfo.innerHTML !== nextInfoMarkup) {
        controlInfo.innerHTML = nextInfoMarkup;
      }
    }

    // Update album art in the icon - show when media info is present
    const controlIcon = div.querySelector('.control-icon');
    if (controlIcon) {
      // Save the original icon on first setup
      if (!controlIcon.dataset.defaultIcon) {
        controlIcon.dataset.defaultIcon = controlIcon.innerHTML;
      }

      const artworkUrl = getMediaArtworkSource(entity);

      // Show artwork when media info is present (playing or paused with media loaded)
      // Only hide when idle/off, unavailable or no media info available
      const hasMediaInfo = mediaTitle && !isOff && entity.state !== 'unavailable';
      const normalizedArtworkTarget = normalizeMediaArtworkTarget(artworkUrl);
      if (hasMediaInfo && normalizedArtworkTarget) {
        // Keep HA-relative paths relative. The main-process protocol uses that boundary to decide
        // whether the Home Assistant bearer token should be attached.
        const urlToEncode = normalizedArtworkTarget;

        // Encode URL in base64 for the ha:// protocol
        const encodedUrl = utils.base64Encode(urlToEncode);
        const retryKey = encodedUrl;

        // Add cache buster for better updates (rounded to 30 seconds to allow caching)
        const now = Date.now();
        pruneExpiredArtworkRetryEntries(now);
        const cacheBuster = Math.floor(now / 30000);
        const proxyUrl = getRendererHost().resolveMediaUrl({
          kind: 'media_artwork',
          url: urlToEncode,
          cacheKey: cacheBuster,
        });
        const retryAt = failedMediaArtworkRetryAtByUrl.get(retryKey) || 0;
        const skipForRecentFailure = retryAt > now;

        // The proxy URL carries a 30 s cache bucket, so it changes without the picture doing so.
        // The picture is the same while its target is, and replacing it would blank it.
        const existingImg = controlIcon.querySelector('.media-player-artwork');
        const existingTarget = existingImg ? existingImg.dataset.artworkTarget : null;
        if (
          !skipForRecentFailure &&
          (existingTarget !== urlToEncode || !controlIcon.classList.contains('has-artwork'))
        ) {
          // Replace icon with album art image only when the source changed.
          const img = document.createElement('img');
          img.src = proxyUrl;
          img.dataset.artworkTarget = urlToEncode;
          img.alt = t('Album art');
          img.className = 'media-player-artwork';
          img.onload = function () {
            failedMediaArtworkRetryAtByUrl.delete(retryKey);
          };
          img.onerror = function () {
            // Restore original icon on error
            failedMediaArtworkRetryAtByUrl.set(retryKey, Date.now() + MEDIA_ARTWORK_RETRY_DELAY_MS);
            const icon = this.parentElement;
            if (icon && icon.dataset.defaultIcon) {
              icon.innerHTML = icon.dataset.defaultIcon;
              icon.classList.remove('has-artwork');
            }
          };
          controlIcon.innerHTML = '';
          controlIcon.appendChild(img);
          controlIcon.classList.add('has-artwork');
        } else if (
          skipForRecentFailure &&
          controlIcon.classList.contains('has-artwork') &&
          existingTarget !== urlToEncode &&
          controlIcon.dataset.defaultIcon
        ) {
          // Avoid rapid fallback/restore churn while an artwork URL is failing repeatedly.
          controlIcon.innerHTML = controlIcon.dataset.defaultIcon;
          controlIcon.classList.remove('has-artwork');
        }
      } else {
        // No media info or no artwork - show original icon
        if (controlIcon.classList.contains('has-artwork') && controlIcon.dataset.defaultIcon) {
          controlIcon.innerHTML = controlIcon.dataset.defaultIcon;
          controlIcon.classList.remove('has-artwork');
        }
      }
    }

    // Only set up event listeners once
    if (!div.dataset.mediaControlsSetup) {
      div.dataset.mediaControlsSetup = 'true';

      // Make entire tile a play/pause toggle with long-press for details
      let pressTimer = null;
      let longPressTriggered = false;

      const startPress = (_e) => {
        if (shouldBlockInteraction(div)) return;
        longPressTriggered = false;
        if (pressTimer) {
          clearTimeout(pressTimer);
          activePressTimers.delete(pressTimer);
        }
        pressTimer = setTimeout(() => {
          longPressTriggered = true;
          activePressTimers.delete(pressTimer);
          const currentEntity = state.STATES[entity.entity_id];
          if (currentEntity) showMediaDetail(currentEntity);
        }, 500);
        activePressTimers.add(pressTimer);
      };

      const cancelPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          activePressTimers.delete(pressTimer);
        }
      };

      div.addEventListener('mousedown', startPress);
      div.addEventListener('mouseup', cancelPress);
      div.addEventListener('mouseleave', cancelPress);

      div.addEventListener('click', (e) => {
        if (shouldBlockInteraction(div) || longPressTriggered) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const currentEntity = state.STATES[entity.entity_id];
        if (!currentEntity) return;
        executeEntityPrimaryAction(currentEntity, { source: 'quick-access-click' });
      });
    }

    // Update data attributes for styling (always update these)
    div.setAttribute('data-state', entity.state);
    div.setAttribute('data-media-playing', isPlaying ? 'true' : 'false');
  } catch (error) {
    console.error('Error setting up media player controls:', error);
  }
}

export {
  setupLightControls,
  setupClimateControls,
  setupFanControls,
  setupCoverControls,
  setupMediaPlayerControls,
};
