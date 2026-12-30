/** Derive media artwork, elapsed time and seek targets for cards and dialogs. */
import * as utils from '../utils.js';
import { hasLiveState } from '../device-connection.js';
import { t } from '../i18n.js';
import { getRendererHost } from '@hadw/renderer/host.js';
import { parseMediaSeconds, hasMediaSeekData } from './entities.js';

// What a media player says in place of a title it does not have. The player's state decides:
// "Ready" for an offline speaker or a TV playing an input with no metadata was wrong twice over.
function getMediaFallbackText(entity, { idleText = t('No media') } = {}) {
  switch (entity?.state) {
    case 'unavailable':
      return t('Unavailable');
    case 'unknown':
      return t('Unknown');
    case 'off':
    case 'idle':
    case 'standby':
      return idleText;
    case 'playing':
      return t('Playing');
    case 'paused':
      return t('Paused');
    default:
      return t('Ready');
  }
}

// The picture a player advertises. media_content_id is not one: it names the track or stream (a
// Spotify URI, a radio address), and fetching it as an image would send Home Assistant's token to
// whatever it points at.
function getMediaArtworkSource(entity) {
  const attributes = entity?.attributes || {};
  return (
    attributes.entity_picture || attributes.entity_picture_local || attributes.media_image_url || ''
  );
}

function getMediaTimeline(entity) {
  const duration = parseMediaSeconds(entity?.attributes?.media_duration) ?? 0;
  const basePosition = parseMediaSeconds(entity?.attributes?.media_position) ?? 0;

  const updatedAtRaw = entity?.attributes?.media_position_updated_at;
  const updatedAtValue = updatedAtRaw ? new Date(updatedAtRaw).getTime() : 0;
  const updatedAt = Number.isFinite(updatedAtValue) ? updatedAtValue : 0;

  let currentPosition = basePosition;
  if (entity?.state === 'playing' && updatedAt > 0 && hasLiveState(entity.entity_id)) {
    const elapsedSinceUpdate = Math.max(0, (Date.now() - updatedAt) / 1000);
    currentPosition = basePosition + elapsedSinceUpdate;
  }

  if (duration > 0) {
    currentPosition = Math.min(currentPosition, duration);
  }

  return {
    duration,
    currentPosition: Math.max(0, currentPosition),
  };
}

function clampRange(value, min, max) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return min;
  return Math.max(min, Math.min(max, numericValue));
}

function getMediaSeekTarget(entity, deltaSeconds) {
  if (!hasMediaSeekData(entity)) return null;

  const delta = Number(deltaSeconds);
  if (!Number.isFinite(delta)) return null;

  const { duration, currentPosition } = getMediaTimeline(entity);
  const maxPosition = duration > 0 ? duration : Number.POSITIVE_INFINITY;
  const nextPosition = Math.max(0, Math.min(maxPosition, currentPosition + delta));

  return Math.round(nextPosition);
}

function normalizeMediaArtworkTarget(artworkUrl) {
  const normalized = typeof artworkUrl === 'string' ? artworkUrl.trim() : '';
  if (!normalized) return null;
  if (/^https?:\/\//i.test(normalized)) return normalized;
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function buildMediaArtworkProxyUrl(artworkUrl) {
  if (!artworkUrl || typeof artworkUrl !== 'string') return null;
  const urlToEncode = normalizeMediaArtworkTarget(artworkUrl);
  if (!urlToEncode) return null;

  const cacheBuster = Math.floor(Date.now() / 30000);
  return getRendererHost().resolveMediaUrl({
    kind: 'media_artwork',
    url: urlToEncode,
    cacheKey: cacheBuster,
  });
}

function updateMediaSeekBar(entity) {
  try {
    if (!entity) return;

    const seek = document.querySelector('#media-tile .media-tile-seek');
    const seekFill = document.getElementById('media-tile-seek-fill');
    const timeCurrent = document.getElementById('media-tile-time-current');
    const timeTotal = document.getElementById('media-tile-time-total');
    const { duration, currentPosition } = getMediaTimeline(entity);

    // A radio stream, an idle player or a TV input has no length to measure against, and an empty
    // "0:00 ▬ 0:00" row says nothing, so the stylesheet hides it. A film or a podcast that runs
    // past an hour has h:mm:ss times, which take the row a seek bar needs beside the title.
    if (seek) {
      seek.dataset.empty = duration > 0 ? 'false' : 'true';
      seek.dataset.longTimes = duration >= 3600 ? 'true' : 'false';
    }

    const format = (seconds) => utils.formatDuration(Math.max(0, Math.floor(seconds)) * 1000);
    if (timeCurrent) timeCurrent.textContent = format(currentPosition);
    if (timeTotal) timeTotal.textContent = duration > 0 ? format(duration) : '--:--';

    if (seekFill) {
      const percentage =
        duration > 0 ? Math.max(0, Math.min(100, (currentPosition / duration) * 100)) : 0;
      seekFill.style.width = `${percentage}%`;
    }
  } catch (error) {
    console.error('Error updating seek bar:', error);
  }
}

export {
  getMediaFallbackText,
  getMediaArtworkSource,
  getMediaTimeline,
  clampRange,
  getMediaSeekTarget,
  normalizeMediaArtworkTarget,
  buildMediaArtworkProxyUrl,
  updateMediaSeekBar,
};
