import state from './state.js';
import websocket from './websocket.js';
import {
  escapeHtml,
  escapeHtmlAttribute,
  getEntityDisplayName,
  getLocalizedStateName,
} from './utils.js';
import { applyCloseButtonIcons } from './icons.js';
import { closeDialog, openDialog, releaseFocusTrap, showToast } from './dialogs.js';
import { formatClockTime } from './format.js';
import { t } from './i18n.js';
import { lineIconMarkup } from './entity-icons.js';
import { prefersReducedMotion } from './motion.js';
import { getRendererHost } from '@hadw/renderer/host.js';
import { canTryWebRtc, clearWebRtcUnsupported, startWebRtcSession } from './camera-webrtc.js';
import { createOpenInHomeAssistantLink } from './ha-open-link.js';
import { CAMERA_PREVIEW_REFRESH_OPTIONS, normalizeCameraPreviewRefresh } from './camera-options.js';

const CAMERA_PREVIEW_ERROR_RETRY_MS = 30000;
const CAMERA_PREVIEW_LOAD_TIMEOUT_MS = 20000;
const CAMERA_PREVIEW_LIVE_START_TIMEOUT_MS = 30000;
// A camera gets the full wait the first time, because some cloud cameras genuinely need 20s+ to
// negotiate a stream. Once one has failed, later attempts give up sooner rather than parking the
// tile on "Starting live stream..." for half a minute every cycle.
const CAMERA_PREVIEW_LIVE_RESTART_TIMEOUT_MS = 10000;
const CAMERA_PREVIEW_STAGGER_MS = 180;
const CAMERA_PREVIEW_MAX_STAGGER_MS = 900;
// Cameras that cannot start a stream at all (battery doorbells especially) should not be woken
// twice a minute forever. Each consecutive failure widens the gap before the next live attempt;
// the snapshot fallback keeps refreshing on its own cadence in the meantime.
const CAMERA_PREVIEW_LIVE_RETRY_STEPS_MS = Object.freeze([30000, 60000, 300000]);
const CAMERA_PREVIEW_WARMUP_REUSE_MS = 15000;
const CAMERA_PREVIEW_MJPEG_TIMEOUT_MS = 8000;
// A stream that showed its first frame and then stops moving keeps the last picture on screen and
// the LIVE badge with it. The video's clock is checked this often, and a stream whose clock has not
// moved for the stall limit is no longer called live.
const CAMERA_LIVE_WATCHDOG_POLL_MS = 5000;
const CAMERA_LIVE_STALL_MS = 15000;
// How long the full viewer waits for a live stream to show its first frame before it tries the
// plain MJPEG stream instead. Some cloud cameras need 20s to negotiate.
const CAMERA_VIEWER_LIVE_START_TIMEOUT_MS = 20000;
// hls.js would start a Web Worker from a blob: URL, which the page's Content-Security-Policy
// refuses (it has no worker-src). Each start then logged a violation, and hls.js gave up on the
// worker and demuxed on the main thread after a failed attempt. Asking for no worker skips both.
const HLS_PLAYER_OPTIONS = Object.freeze({ enableWorker: false });
// Learned per entity rather than assumed per brand: a camera that answers the MJPEG endpoint with
// nothing usable is remembered, which covers every integration with the quirk instead of one.
const cameraMjpegUnusableEntities = new Set();
// Doorbell cameras are usually portrait, so `object-fit: cover` in a landscape tile crops the
// top of the frame — exactly where faces are. Bias the crop upward for those sources.
const CAMERA_PREVIEW_TALL_SOURCE_RATIO = 0.9;
const CAMERA_PREVIEW_TALL_OBJECT_POSITION = 'center 30%';
const cameraPreviewRecords = new Map();
const suspendedCameraPreviewEntities = new Set();
let cameraPreviewObserver = null;
let cameraPreviewSequence = 0;
let cameraPreviewLifecycleInstalled = false;
let activeExpandedCameraPreview = null;

/** "Updated 11:22 AM": when the picture on screen was taken, which is when it arrived. */
function getCameraUpdatedLabel() {
  return t('Updated {{time}}', { time: formatClockTime(new Date()) });
}

function getCameraPreviewRefreshMs(value) {
  const normalized = normalizeCameraPreviewRefresh(value);
  return (
    CAMERA_PREVIEW_REFRESH_OPTIONS.find((option) => option.value === normalized)?.intervalMs || 0
  );
}

function getCameraPreviewMode(value) {
  const normalized = normalizeCameraPreviewRefresh(value);
  if (normalized === 'off') return 'off';
  return normalized === 'live' ? 'live' : 'snapshot';
}

function clearCameraPreviewTimer(record) {
  if (!record?.timerId) return;
  clearTimeout(record.timerId);
  record.timerId = null;
}

function clearCameraPreviewLoadTimeout(record) {
  if (!record?.loadTimeoutId) return;
  clearTimeout(record.loadTimeoutId);
  record.loadTimeoutId = null;
}

function armCameraPreviewLoadTimeout(
  record,
  requestId,
  onTimeout,
  timeoutMs = CAMERA_PREVIEW_LOAD_TIMEOUT_MS
) {
  clearCameraPreviewLoadTimeout(record);
  record.loadTimeoutId = setTimeout(() => {
    record.loadTimeoutId = null;
    if (record.disposed || record.requestId !== requestId || !record.loading) return;
    onTimeout();
  }, timeoutMs);
}

// Watches a stream that is already on screen, in a tile or in the viewer. A stalled playlist or a
// dead socket raises no fatal error, so nothing else would notice that the picture stopped
// changing: it would keep saying "Live now" over an old frame. The video's own clock is the
// evidence: it advances while frames arrive, and stands still when they do not. A video that is
// paused is as still as a stalled stream, and nothing offers a control to pause it with: it is
// paused because autoplay was refused or the stream ended, and counting it as progress left a
// frozen frame saying "Live now" for good. A hidden window never gets here: hiding stops the
// stream, and this watch with it. The watch ends once the stream is no longer the current one, or
// after it calls onStall; the function it returns ends it sooner.
function watchVideoProgress(video, { isCurrent, onStall }) {
  let lastTime = video.currentTime;
  let lastProgressAt = Date.now();
  const watchId = setInterval(() => {
    if (!isCurrent()) {
      clearInterval(watchId);
      return;
    }
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      lastProgressAt = Date.now();
      return;
    }
    if (Date.now() - lastProgressAt < CAMERA_LIVE_STALL_MS) return;
    clearInterval(watchId);
    onStall();
  }, CAMERA_LIVE_WATCHDOG_POLL_MS);
  return () => clearInterval(watchId);
}

function clearCameraLiveWatchdog(record) {
  if (!record?.stopLiveWatchdog) return;
  record.stopLiveWatchdog();
  record.stopLiveWatchdog = null;
}

function startCameraLiveWatchdog(record, requestId) {
  clearCameraLiveWatchdog(record);
  const video = record?.video;
  if (!video) return;
  record.stopLiveWatchdog = watchVideoProgress(video, {
    isCurrent: () => !record.disposed && record.requestId === requestId,
    onStall: () => {
      if (record.webrtc) {
        fallbackCameraPreviewWebRtcToHls(record, requestId, 'webrtc-stalled');
        return;
      }
      failCameraLivePreview(record, requestId, 'stream-stalled');
    },
  });
}

function getCameraPreviewBadgeLabel(record) {
  return record?.previewMode === 'live' && !record.snapshotFallback ? 'Live' : 'Snapshot';
}

function updateCameraPreviewBadge(record) {
  const label = t(getCameraPreviewBadgeLabel(record));
  const tileLabel = record?.tile?.querySelector('.camera-tile-preview-badge-label');
  if (tileLabel) tileLabel.textContent = label;
  const expandedLabel = record?.expandedPreview?.badgeLabel;
  if (expandedLabel) expandedLabel.textContent = label;
}

// A Quick Access tile is only about 140px wide at 9px type, so anything past roughly 28
// characters is ellipsised away. The expanded view has room for the full explanation.
function setCameraPreviewState(record, previewState, statusText, tileStatusText = statusText) {
  if (!record?.tile) return;
  const translatedStatus = statusText ? t(statusText) : '';
  const translatedTileStatus = tileStatusText ? t(tileStatusText) : '';
  record.previewState = previewState;
  // Kept untranslated: the expanded view opened later may be in another language.
  record.statusText = statusText || '';
  record.tile.dataset.cameraPreviewState = previewState;
  const status = record.tile.querySelector('.camera-tile-preview-status');
  if (status) status.textContent = translatedTileStatus;
  if (record.expandedPreview) {
    record.expandedPreview.overlay.dataset.cameraPreviewState = previewState;
    if (record.expandedPreview.status) {
      record.expandedPreview.status.textContent = translatedStatus;
    }
  }
  updateCameraPreviewBadge(record);
}

// Home Assistant marks a camera unavailable when the integration has lost it. Polling the proxy
// through that only produces failures, so the preview waits for the camera to come back instead.
function isCameraEntityOffline(entityId) {
  const entityState = state.STATES?.[entityId]?.state;
  if (entityState === undefined) return false;
  return CAMERA_OFFLINE_STATES.has(String(entityState).toLowerCase());
}

function isCameraPreviewEligible(record) {
  return !!(
    record?.tile?.isConnected &&
    record.intersecting !== false &&
    !suspendedCameraPreviewEntities.has(record.entityId) &&
    !isCameraEntityOffline(record.entityId) &&
    document.visibilityState !== 'hidden'
  );
}

function getCameraPreviewImages(record) {
  if (record?.images?.length) return record.images;
  return record?.image ? [record.image] : [];
}

// Snapshots load into the buffer that is not on screen, so a failed refresh can never blank the
// frame the tile is already showing.
function getCameraPreviewLoadTarget(record) {
  const images = getCameraPreviewImages(record);
  if (images.length < 2) return images[0] || null;
  return images.find((image) => image !== record.image) || images[0];
}

// Tracked on the tile so the placeholder icon can get out of the way of a warmup still, which
// arrives while the state is still 'loading'.
function setCameraPreviewHasFrame(record, hasFrame) {
  if (!record?.tile) return;
  record.tile.dataset.cameraPreviewHasFrame = hasFrame ? 'true' : 'false';
  if (record.expandedPreview) {
    record.expandedPreview.overlay.dataset.cameraPreviewHasFrame = hasFrame ? 'true' : 'false';
  }
}

function activateCameraPreviewImage(record, image) {
  if (!record || !image) return;
  record.image = image;
  getCameraPreviewImages(record).forEach((buffer) => {
    buffer.dataset.cameraBufferActive = buffer === image ? 'true' : 'false';
  });
  setCameraPreviewHasFrame(record, true);
}

function clearCameraPreviewImageElement(image) {
  if (!image) return;
  image.onload = null;
  image.onerror = null;
  image.removeAttribute('src');
  image.dataset.cameraBufferLoaded = 'false';
}

// Clearing one buffer can leave the tile flagged as holding a frame when it no longer does.
function clearCameraPreviewBuffer(record, image) {
  clearCameraPreviewImageElement(image);
  setCameraPreviewHasFrame(record, hasCameraPreviewFrame(record));
}

function hasCameraPreviewImageSource(record) {
  return getCameraPreviewImages(record).some((image) => image.hasAttribute('src'));
}

function applyCameraPreviewFraming(record, media) {
  if (!media) return;
  const sourceWidth = media.naturalWidth || media.videoWidth || 0;
  const sourceHeight = media.naturalHeight || media.videoHeight || 0;
  const boxWidth = record?.tile?.clientWidth || 0;
  const boxHeight = record?.tile?.clientHeight || 0;
  if (!sourceWidth || !sourceHeight || !boxWidth || !boxHeight) return;
  const isTallerThanTile =
    sourceWidth / sourceHeight < (boxWidth / boxHeight) * CAMERA_PREVIEW_TALL_SOURCE_RATIO;
  media.style.objectPosition = isTallerThanTile ? CAMERA_PREVIEW_TALL_OBJECT_POSITION : '';
}

function resetCameraPreviewImage(record) {
  if (!record) return;
  clearCameraPreviewLoadTimeout(record);
  getCameraPreviewImages(record).forEach(clearCameraPreviewImageElement);
  setCameraPreviewHasFrame(record, false);
}

function clearVideoSrcObject(video) {
  if (!video) return;
  try {
    if ('srcObject' in video && video.srcObject) video.srcObject = null;
  } catch {
    // Best-effort MediaStream detach.
  }
}

function hasCameraPreviewAudioTrack(record) {
  if (!record || record.disposed || record.previewMode !== 'live') return false;
  if (record.webrtc) return record.webrtc.hasAudioTrack();
  const stream = record.video?.srcObject;
  if (stream && typeof stream.getAudioTracks === 'function') {
    if (stream.getAudioTracks().some((track) => track?.readyState !== 'ended')) return true;
  }
  // A multiplexed HLS feed can advertise an audio codec without a separate rendition.
  if (
    record.hls?.levels?.[record.hls.currentLevel]?.audioCodec ||
    record.video?.audioTracks?.length
  ) {
    return true;
  }
  if (record.hls && Array.isArray(record.hls.audioTracks) && record.hls.audioTracks.length > 0) {
    return true;
  }
  return false;
}

function bindCameraMute(record, button) {
  button.onclick = (event) => {
    event.stopPropagation();
    if (!hasCameraPreviewAudioTrack(record)) return;
    record.soundOn = !record.soundOn;
    syncCameraAudioControl(record);
  };
}

function syncCameraAudioControl(record) {
  const muteButton = record?.expandedPreview?.muteButton || record?.pinMute;
  if (!muteButton) return;
  const hasAudio = hasCameraPreviewAudioTrack(record);
  muteButton.hidden = !hasAudio;
  if (!hasAudio) {
    record.soundOn = false;
    if (record.video) record.video.muted = true;
    muteButton.classList.remove('active');
    muteButton.dataset.muted = 'true';
    const label = t('Unmute');
    muteButton.textContent = label;
    muteButton.setAttribute('aria-label', label);
    return;
  }
  const muted = !record.soundOn;
  if (record.video) record.video.muted = muted;
  muteButton.classList.toggle('active', !muted);
  muteButton.dataset.muted = String(muted);
  const label = muted ? t('Unmute') : t('Mute');
  muteButton.title = label;
  muteButton.textContent = label;
  muteButton.setAttribute('aria-label', label);
}

function hasActiveCameraLiveSource(record) {
  return !!(
    record?.webrtc ||
    record?.hls ||
    record?.video?.srcObject ||
    record?.video?.hasAttribute('src') ||
    hasCameraPreviewImageSource(record)
  );
}

function resetCameraPreviewVideo(record) {
  if (!record) return;
  clearCameraLiveWatchdog(record);
  if (record.webrtc) {
    const webrtc = record.webrtc;
    record.webrtc = null;
    try {
      webrtc.stop();
    } catch (error) {
      console.warn('Failed to stop camera preview WebRTC stream:', error?.message || error);
    }
  }
  if (record.hls) {
    const hls = record.hls;
    record.hls = null;
    try {
      hls.destroy();
    } catch (error) {
      console.warn('Failed to destroy camera preview HLS stream:', error?.message || error);
    }
  }
  if (!record.video) return;
  record.video.onloadeddata = null;
  record.video.onplaying = null;
  record.video.onerror = null;
  try {
    if (!record.video.paused) record.video.pause();
  } catch {
    // The video may not have reached a playable state.
  }
  clearVideoSrcObject(record.video);
  record.video.removeAttribute('src');
  syncCameraAudioControl(record);
  // A stream that stopped leaves a frame only if a still is still showing.
  setCameraPreviewHasFrame(record, hasCameraPreviewFrame(record));
}

function setCameraPreviewSource(record, source) {
  if (!record?.tile) return;
  record.previewSource = source;
  record.tile.dataset.cameraPreviewSource = source;
  if (record.expandedPreview) {
    record.expandedPreview.overlay.dataset.cameraPreviewSource = source;
  }
}

function resetCameraPreviewMedia(record) {
  clearCameraPreviewLoadTimeout(record);
  resetCameraPreviewVideo(record);
  resetCameraPreviewImage(record);
}

function pauseCameraPreview(record) {
  if (!record || record.disposed) return;
  clearCameraPreviewTimer(record);
  if (record.previewMode !== 'live') return;

  record.requestId += 1;
  record.loading = false;
  resetCameraPreviewMedia(record);
  setCameraPreviewState(record, 'paused', 'Live preview paused');
}

function scheduleCameraPreview(record, delayMs) {
  if (!record || record.disposed || record.previewMode === 'off') return;
  clearCameraPreviewTimer(record);
  if (!isCameraPreviewEligible(record)) return;

  const defaultDelay = record.previewMode === 'live' ? 0 : record.intervalMs;
  const nextDelay = Number.isFinite(delayMs) ? delayMs : defaultDelay;

  record.timerId = setTimeout(
    () => {
      record.timerId = null;
      requestCameraPreview(record);
    },
    Math.max(0, nextDelay)
  );
}

function requestCameraSnapshot(record, { liveFallback = false } = {}) {
  if (!record || record.disposed || record.loading || !isCameraPreviewEligible(record)) return;
  const target = getCameraPreviewLoadTarget(record);
  if (!target?.isConnected) {
    disposeCameraPreview(record.tile);
    return;
  }

  clearCameraPreviewLoadTimeout(record);
  resetCameraPreviewVideo(record);
  setCameraPreviewSource(record, 'image');
  record.snapshotFallback = liveFallback;
  record.loading = true;
  record.requestId += 1;
  const requestId = record.requestId;
  // A frame already on screen survives a failed refresh because the new snapshot decodes into
  // the spare buffer first. Without a spare buffer the failure has to fall back to the icon.
  const canRetainLastFrame = record.hasLoaded && target !== record.image;
  setCameraPreviewState(
    record,
    liveFallback ? 'loading' : record.hasLoaded ? 'refreshing' : 'loading',
    liveFallback
      ? 'Live unavailable — loading snapshot...'
      : record.hasLoaded
        ? 'Refreshing snapshot...'
        : 'Loading snapshot...',
    liveFallback ? 'Loading snapshot...' : undefined
  );

  const failSnapshot = () => {
    if (record.disposed || record.requestId !== requestId) return;
    clearCameraPreviewLoadTimeout(record);
    record.loading = false;
    record.snapshotFailureCount = (record.snapshotFailureCount || 0) + 1;
    clearCameraPreviewBuffer(record, target);
    if (canRetainLastFrame) {
      setCameraPreviewState(
        record,
        'stale',
        'Preview unavailable — showing last frame',
        'Showing last frame'
      );
    } else {
      setCameraPreviewState(record, 'error', 'Preview unavailable');
    }
    // A camera that keeps failing should not be re-requested every 30s forever.
    scheduleCameraPreview(
      record,
      Math.max(record.intervalMs, getCameraRetryDelay(record.snapshotFailureCount))
    );
  };

  target.onload = () => {
    if (record.disposed || record.requestId !== requestId) return;
    clearCameraPreviewLoadTimeout(record);
    record.loading = false;
    record.hasLoaded = true;
    record.lastLoadedAt = Date.now();
    record.snapshotFailureCount = 0;
    target.dataset.cameraBufferLoaded = 'true';
    applyCameraPreviewFraming(record, target);
    activateCameraPreviewImage(record, target);
    setCameraPreviewState(
      record,
      liveFallback ? 'fallback' : 'ready',
      liveFallback ? 'Live unavailable — showing snapshot' : 'Snapshot loaded',
      liveFallback ? 'Snapshot fallback' : undefined
    );
    scheduleCameraPreview(record, liveFallback ? CAMERA_PREVIEW_ERROR_RETRY_MS : record.intervalMs);
  };

  target.onerror = failSnapshot;

  cameraPreviewSequence += 1;
  target.src = getRendererHost().resolveMediaUrl({
    kind: 'camera_snapshot',
    entityId: record.entityId,
    preview: cameraPreviewSequence,
    cacheKey: Date.now(),
  });
  armCameraPreviewLoadTimeout(record, requestId, failSnapshot);
}

function getCameraRetryDelay(failures) {
  const steps = CAMERA_PREVIEW_LIVE_RETRY_STEPS_MS;
  return steps[Math.min(Math.max((failures || 0) - 1, 0), steps.length - 1)];
}

function getCameraLiveRetryDelay(record) {
  return getCameraRetryDelay(record?.liveFailureCount);
}

function resetCameraLiveRetryBackoff(record) {
  if (!record) return;
  record.liveFailureCount = 0;
  record.liveRetryAt = 0;
}

// After an outage the ladder still holds the failures earned while Home Assistant was away, so a
// tile could show "showing last frame" for up to five minutes after everything was back. The
// failures are forgotten and the tiles that were backed off try again at once (staggered, so a
// wall of cameras does not hit the proxy together). Tiles that are doing fine are left alone.
function resetCameraPreviewBackoff() {
  clearWebRtcUnsupported();
  let index = 0;
  cameraPreviewRecords.forEach((record) => {
    if (record.disposed) return;
    const wasBackedOff =
      (record.snapshotFailureCount || 0) > 0 || (record.liveFailureCount || 0) > 0;
    record.snapshotFailureCount = 0;
    resetCameraLiveRetryBackoff(record);
    if (!wasBackedOff || record.loading || record.previewMode === 'off') return;
    clearCameraPreviewTimer(record);
    const stagger = Math.min(index * CAMERA_PREVIEW_STAGGER_MS, CAMERA_PREVIEW_MAX_STAGGER_MS);
    scheduleCameraPreview(record, stagger);
    index += 1;
  });
}

function isCameraLiveRetryDue(record) {
  return !record?.liveRetryAt || Date.now() >= record.liveRetryAt;
}

// A camera that has just started streaming — or come back from unavailable — is worth an
// immediate retry rather than serving out a backoff earned while it was down. 'recording' is
// deliberately excluded: motion makes cameras flip in and out of it constantly without any stream
// becoming available, which would cancel the backoff on exactly the cameras that need it.
const CAMERA_STREAMING_STATES = new Set(['streaming']);
const CAMERA_OFFLINE_STATES = new Set(['unavailable', 'unknown', '']);

function markCameraPreviewUnavailable(record) {
  clearCameraPreviewTimer(record);
  record.requestId += 1;
  record.loading = false;
  // The stream is gone with the camera, but the last frame is kept so the tile kept showing a
  // picture rather than dropping to a placeholder over a brief outage.
  resetCameraPreviewVideo(record);
  setCameraPreviewState(record, 'unavailable', 'Camera unavailable');
}

function syncCameraPreviewWithEntityState(record) {
  if (!record || record.disposed) return;
  const previousState = record.entityState;
  const nextState = String(state.STATES?.[record.entityId]?.state || '').toLowerCase();
  if (nextState === previousState) return;
  record.entityState = nextState;
  if (previousState === undefined) return;

  const wasOffline = CAMERA_OFFLINE_STATES.has(previousState);
  const isOffline = CAMERA_OFFLINE_STATES.has(nextState);

  if (isOffline && !wasOffline) {
    markCameraPreviewUnavailable(record);
    return;
  }

  if (wasOffline && !isOffline) {
    resetCameraLiveRetryBackoff(record);
    record.snapshotFailureCount = 0;
    clearCameraPreviewTimer(record);
    scheduleCameraPreview(record, 0);
    return;
  }

  if (record.previewMode !== 'live' || !record.liveFailureCount) return;
  const startedStreaming =
    CAMERA_STREAMING_STATES.has(nextState) && !CAMERA_STREAMING_STATES.has(previousState);
  if (startedStreaming) resetCameraLiveRetryBackoff(record);
}

function markCameraLivePreviewReady(record, requestId) {
  if (!record || record.disposed || record.requestId !== requestId || !record.loading) {
    return;
  }
  record.webrtc?.markReady();
  clearCameraPreviewLoadTimeout(record);
  record.loading = false;
  record.hasLoaded = true;
  record.lastLoadedAt = Date.now();
  applyCameraPreviewFraming(record, record.video);
  resetCameraLiveRetryBackoff(record);
  // Switch to the video before dropping the warmup still, so the tile never flashes empty. The
  // still is cleared rather than kept because an MJPEG source holds its connection open.
  setCameraPreviewSource(record, 'video');
  resetCameraPreviewImage(record);
  // The video is the frame now. Without this the tile styled itself as an empty pane (no scrim,
  // plain caption colours) over a bright picture for as long as the stream played.
  setCameraPreviewHasFrame(record, true);
  setCameraPreviewState(record, 'ready', 'Live now');
  syncCameraAudioControl(record);
  startCameraLiveWatchdog(record, requestId);
}

function failCameraLivePreview(record, requestId, reason = 'unknown') {
  if (!record || record.disposed || record.requestId !== requestId) return;
  // Without this the only trace of a stream that never starts is a generic protocol timeout,
  // which cannot be told apart from a slow snapshot.
  console.warn(`Camera live preview unavailable (${record.entityId}): ${reason}`);
  clearCameraPreviewLoadTimeout(record);
  record.loading = false;
  resetCameraPreviewVideo(record);
  if (reason.startsWith('mjpeg')) cameraMjpegUnusableEntities.add(record.entityId);

  record.liveFailureCount = (record.liveFailureCount || 0) + 1;
  record.liveRetryAt = Date.now() + getCameraLiveRetryDelay(record);

  // The warmup still from this same attempt is seconds old, so refetching it would double the
  // request count for every camera whose stream never starts.
  const frameAgeMs = Date.now() - (record.lastLoadedAt || 0);
  if (hasCameraPreviewFrame(record) && frameAgeMs < CAMERA_PREVIEW_WARMUP_REUSE_MS) {
    record.snapshotFallback = true;
    setCameraPreviewSource(record, 'image');
    setCameraPreviewState(
      record,
      'fallback',
      'Live unavailable — showing snapshot',
      'Snapshot fallback'
    );
    scheduleCameraPreview(record, CAMERA_PREVIEW_ERROR_RETRY_MS);
    return;
  }

  requestCameraSnapshot(record, { liveFallback: true });
}

function requestCameraMjpegPreview(record, requestId) {
  if (!record || record.disposed || record.requestId !== requestId) return;
  const target = getCameraPreviewLoadTarget(record);
  if (!target?.isConnected) {
    disposeCameraPreview(record.tile);
    return;
  }

  clearCameraPreviewLoadTimeout(record);
  resetCameraPreviewVideo(record);
  setCameraPreviewSource(record, 'image');
  record.snapshotFallback = false;

  // A failed probe must not leave a stream URL sitting on the buffer, or the browser keeps the
  // connection to a dead endpoint alive.
  const failMjpegProbe = (reason) => {
    clearCameraPreviewBuffer(record, target);
    failCameraLivePreview(record, requestId, reason);
  };

  // Through the app's ha:// handler a multipart stream fires load once, when its first picture is
  // complete, and again when the stream itself ends. Another load therefore means the camera closed
  // the connection cleanly, which no error reports, and the picture left behind is not live any
  // more. This is what was seen through that handler; a plain http multipart server ended in
  // Electron without a second load, so a stream that dies some other way is not caught here.
  let streamStarted = false;
  target.onload = () => {
    if (record.disposed || record.requestId !== requestId) return;
    if (streamStarted) {
      failMjpegProbe('mjpeg-ended');
      return;
    }
    // Some integrations answer the stream endpoint with an empty payload, which fires load rather
    // than error. Treat a frame with no pixels as the failure it is.
    if (!target.naturalWidth || !target.naturalHeight) {
      failMjpegProbe('mjpeg-empty');
      return;
    }
    streamStarted = true;
    clearCameraPreviewLoadTimeout(record);
    record.loading = false;
    record.hasLoaded = true;
    record.lastLoadedAt = Date.now();
    target.dataset.cameraBufferLoaded = 'true';
    applyCameraPreviewFraming(record, target);
    activateCameraPreviewImage(record, target);
    resetCameraLiveRetryBackoff(record);
    setCameraPreviewState(record, 'ready', 'Live now');
  };
  target.onerror = () => failMjpegProbe('mjpeg-error');

  cameraPreviewSequence += 1;
  target.src = getRendererHost().resolveMediaUrl({
    kind: 'camera_stream',
    entityId: record.entityId,
    preview: cameraPreviewSequence,
    cacheKey: Date.now(),
  });
  armCameraPreviewLoadTimeout(
    record,
    requestId,
    () => failMjpegProbe('mjpeg-timeout'),
    CAMERA_PREVIEW_MJPEG_TIMEOUT_MS
  );
}

function hasCameraPreviewFrame(record) {
  return getCameraPreviewImages(record).some(
    (image) => image.dataset.cameraBufferLoaded === 'true'
  );
}

// Negotiating a stream takes anywhere from a second to half a minute depending on the camera and
// integration, and the tile is a bare icon for all of it. A still is the one thing every Home
// Assistant camera can serve quickly, so paint one underneath while the stream comes up.
function requestCameraWarmupSnapshot(record, requestId) {
  if (!record || record.disposed || hasCameraPreviewFrame(record)) return;
  const target = getCameraPreviewLoadTarget(record);
  if (!target?.isConnected) return;

  target.onload = () => {
    // The stream winning the race is the better outcome; leave it alone if it already did.
    if (record.disposed || record.requestId !== requestId) return;
    if (record.previewSource === 'video' && record.previewState === 'ready') return;
    record.hasLoaded = true;
    record.lastLoadedAt = Date.now();
    target.dataset.cameraBufferLoaded = 'true';
    applyCameraPreviewFraming(record, target);
    activateCameraPreviewImage(record, target);
    setCameraPreviewSource(record, 'image');
  };
  target.onerror = () => {
    // A failed warmup still is not itself a failure; the live attempt owns that verdict.
    clearCameraPreviewImageElement(target);
  };

  cameraPreviewSequence += 1;
  target.src = getRendererHost().resolveMediaUrl({
    kind: 'camera_snapshot',
    entityId: record.entityId,
    preview: cameraPreviewSequence,
    cacheKey: Date.now(),
  });
}

function useCameraLiveCompatibilityFallback(record, requestId) {
  if (cameraMjpegUnusableEntities.has(record.entityId)) {
    failCameraLivePreview(record, requestId, 'no-stream-url (mjpeg already ruled out)');
    return;
  }
  requestCameraMjpegPreview(record, requestId);
}

function playCameraVideoElement(video) {
  if (!video) return;
  try {
    const playPromise = video.play();
    playPromise?.catch(() => {});
  } catch {
    // A later loadeddata event will retry through the browser's autoplay path.
  }
}

async function startCameraPreviewHls(record, requestId) {
  try {
    const HlsLib = await loadHls();
    if (record.disposed || record.requestId !== requestId) return;
    const hlsUrl = await getHlsStreamUrl(record.entityId, record.socket);
    if (record.disposed || record.requestId !== requestId) return;
    if (!hlsUrl) {
      useCameraLiveCompatibilityFallback(record, requestId);
      return;
    }

    const video = record.video;
    video.muted = !((record.expandedPreview || record.pinMute) && record.soundOn);
    video.autoplay = true;
    video.playsInline = true;
    video.onloadeddata = () => markCameraLivePreviewReady(record, requestId);
    video.onplaying = () => markCameraLivePreviewReady(record, requestId);
    video.onerror = () => failCameraLivePreview(record, requestId, 'video-element-error');

    const playVideo = () => playCameraVideoElement(video);

    if (HlsLib && HlsLib.isSupported()) {
      const hls = new HlsLib({
        ...HLS_PLAYER_OPTIONS,
        lowLatencyMode: true,
        backBufferLength: 15,
        maxBufferLength: 30,
      });
      record.hls = hls;
      hls.on(HlsLib.Events.ERROR, (_event, data) => {
        if (data?.fatal) {
          failCameraLivePreview(record, requestId, `hls-fatal: ${data?.details || 'unknown'}`);
        }
      });
      if (HlsLib.Events.MANIFEST_PARSED) {
        hls.on(HlsLib.Events.MANIFEST_PARSED, playVideo);
      }
      if (HlsLib.Events.AUDIO_TRACKS_UPDATED) {
        hls.on(HlsLib.Events.AUDIO_TRACKS_UPDATED, () => {
          if (record.hls === hls) syncCameraAudioControl(record);
        });
      }
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      return;
    }

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl;
      playVideo();
      return;
    }

    useCameraLiveCompatibilityFallback(record, requestId);
  } catch (error) {
    console.warn('Camera preview HLS start failed:', error?.message || error);
    if (record.requestId === requestId) useCameraLiveCompatibilityFallback(record, requestId);
  }
}

function fallbackCameraPreviewWebRtcToHls(record, requestId, reason = 'webrtc-failed') {
  if (!record || record.disposed || record.requestId !== requestId) return;
  console.warn(`Camera preview WebRTC unavailable (${record.entityId}): ${reason}; trying HLS`);
  resetCameraPreviewVideo(record);
  if (!record.loading) {
    record.loading = true;
    setCameraPreviewSource(record, hasCameraPreviewFrame(record) ? 'image' : 'video');
    setCameraPreviewState(record, 'loading', 'Reconnecting live stream...');
    armCameraPreviewLoadTimeout(
      record,
      requestId,
      () => failCameraLivePreview(record, requestId, 'live-start-timeout'),
      CAMERA_PREVIEW_LIVE_RESTART_TIMEOUT_MS
    );
  }
  void startCameraPreviewHls(record, requestId);
}

function startCameraPreviewWebRtc(record, requestId) {
  const video = record.video;
  video.muted = !((record.expandedPreview || record.pinMute) && record.soundOn);
  video.autoplay = true;
  video.playsInline = true;
  video.onloadeddata = () => markCameraLivePreviewReady(record, requestId);
  video.onplaying = () => markCameraLivePreviewReady(record, requestId);
  video.onerror = () =>
    fallbackCameraPreviewWebRtcToHls(record, requestId, 'webrtc-video-element-error');

  let session = null;
  session = startWebRtcSession(record.entityId, {
    ws: record.socket,
    onStream: (stream) => {
      if (record.disposed || record.requestId !== requestId || record.webrtc !== session) return;
      video.srcObject = stream;
      playCameraVideoElement(video);
      syncCameraAudioControl(record);
    },
    onAudioTrack: () => {
      if (record.disposed || record.requestId !== requestId || record.webrtc !== session) return;
      syncCameraAudioControl(record);
    },
    onError: ({ reason }) => {
      if (record.disposed || record.requestId !== requestId || record.webrtc !== session) return;
      fallbackCameraPreviewWebRtcToHls(record, requestId, reason);
    },
  });
  record.webrtc = session;
}

async function requestCameraLivePreview(record) {
  if (!record || record.disposed || record.loading || !isCameraPreviewEligible(record)) return;
  if (!record.video?.isConnected || !record.image?.isConnected) {
    disposeCameraPreview(record.tile);
    return;
  }

  clearCameraPreviewLoadTimeout(record);
  resetCameraPreviewVideo(record);
  // The source only becomes 'video' once a frame actually arrives, so the warmup still stays
  // visible for however long the stream takes to negotiate.
  setCameraPreviewSource(record, hasCameraPreviewFrame(record) ? 'image' : 'video');
  record.snapshotFallback = false;
  record.loading = true;
  record.requestId += 1;
  const requestId = record.requestId;
  setCameraPreviewState(record, 'loading', 'Starting live stream...');
  requestCameraWarmupSnapshot(record, requestId);
  armCameraPreviewLoadTimeout(
    record,
    requestId,
    () => failCameraLivePreview(record, requestId, 'live-start-timeout'),
    record.liveFailureCount
      ? CAMERA_PREVIEW_LIVE_RESTART_TIMEOUT_MS
      : CAMERA_PREVIEW_LIVE_START_TIMEOUT_MS
  );

  if (canTryWebRtc(record.entityId, record.socket)) {
    startCameraPreviewWebRtc(record, requestId);
    return;
  }

  await startCameraPreviewHls(record, requestId);
}

function requestCameraPreview(record) {
  if (record?.previewMode === 'live') {
    // While the live attempt is backed off, keep the tile current with snapshots instead.
    if (isCameraLiveRetryDue(record)) {
      requestCameraLivePreview(record);
    } else {
      requestCameraSnapshot(record, { liveFallback: true });
    }
    return;
  }
  requestCameraSnapshot(record);
}

// Snapshot tiles keep their configured cadence across pauses instead of refetching the moment
// they come back, so scrolling or focusing the window cannot outpace the chosen interval.
function getCameraPreviewResumeDelay(record) {
  if (!record || record.previewMode === 'live' || !record.hasLoaded) return 0;
  const elapsed = Date.now() - (record.lastLoadedAt || 0);
  return Math.max(0, record.intervalMs - elapsed);
}

function ensureCameraPreviewLifecycle() {
  if (cameraPreviewLifecycleInstalled) return;
  cameraPreviewLifecycleInstalled = true;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      cameraPreviewRecords.forEach((record) => pauseCameraPreview(record));
      return;
    }
    // Resuming every camera at once hammers the proxy, so reuse the mount-time stagger.
    let index = 0;
    cameraPreviewRecords.forEach((record) => {
      clearCameraPreviewTimer(record);
      const stagger = Math.min(index * CAMERA_PREVIEW_STAGGER_MS, CAMERA_PREVIEW_MAX_STAGGER_MS);
      scheduleCameraPreview(record, getCameraPreviewResumeDelay(record) + stagger);
      index += 1;
    });
  });

  window.addEventListener('beforeunload', () => disposeAllCameraPreviews());

  // The socket authenticating again means Home Assistant is reachable, whatever failed before it.
  if (typeof websocket.on === 'function') {
    websocket.on('message', (message) => {
      if (message?.type === 'auth_ok') resetCameraPreviewBackoff();
    });
  }
}

function ensureCameraPreviewObserver() {
  if (cameraPreviewObserver || typeof globalThis.IntersectionObserver !== 'function') {
    return cameraPreviewObserver;
  }

  cameraPreviewObserver = new globalThis.IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const record = cameraPreviewRecords.get(entry.target);
        if (!record || record.disposed) return;
        record.intersecting = entry.isIntersecting;
        // While expanded the media lives in the dialog, so the source tile scrolling out of
        // view must not tear down the stream the user is watching.
        if (record.expandedPreview) return;
        if (!entry.isIntersecting) {
          pauseCameraPreview(record);
          return;
        }
        clearCameraPreviewTimer(record);
        scheduleCameraPreview(record, record.hasLoaded ? getCameraPreviewResumeDelay(record) : 100);
      });
    },
    { rootMargin: '80px' }
  );
  return cameraPreviewObserver;
}

function mountCameraPreview(tile, entityId, refreshValue, socket = websocket) {
  const normalizedRefresh = normalizeCameraPreviewRefresh(refreshValue);
  const intervalMs = getCameraPreviewRefreshMs(normalizedRefresh);
  const previewMode = getCameraPreviewMode(normalizedRefresh);
  const existing = cameraPreviewRecords.get(tile);
  const canReuseExisting =
    existing &&
    existing.entityId === entityId &&
    existing.refreshValue === normalizedRefresh &&
    existing.image?.isConnected &&
    existing.video?.isConnected &&
    existing.visual?.isConnected;

  // The visual is deliberately moved out of the tile while expanded. Home Assistant state
  // updates can rerender Quick Access during that time, so reuse the connected preview record
  // before looking for media inside the temporarily empty source tile.
  if (canReuseExisting) {
    syncCameraPreviewWithEntityState(existing);
    const hasActiveLiveSource =
      existing.previewMode === 'live' && hasActiveCameraLiveSource(existing);
    if (!existing.loading && !existing.timerId && !hasActiveLiveSource) {
      scheduleCameraPreview(existing, 0);
    }
    return true;
  }

  const images = tile?.querySelectorAll
    ? Array.from(tile.querySelectorAll('.camera-tile-preview-image'))
    : [];
  const image = images[0] || null;
  let video = tile?.querySelector?.('.camera-tile-preview-video');
  const visual = tile?.querySelector?.('.camera-tile-visual') || image;

  if (image && !video) {
    video = document.createElement('video');
    video.className = 'camera-tile-preview-video';
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    image.parentNode?.insertBefore(video, image);
  }

  // Older markup only had a single image element; the spare buffer is what keeps the last good
  // frame on screen when a refresh fails, so add it when it is missing.
  if (image && images.length < 2) {
    const spare = image.cloneNode(false);
    spare.removeAttribute('src');
    image.parentNode?.insertBefore(spare, image.nextSibling);
    images.push(spare);
  }

  if (!tile || !entityId || previewMode === 'off' || !image || !visual || !video) {
    if (tile) disposeCameraPreview(tile);
    return false;
  }

  images.forEach((buffer, index) => {
    buffer.dataset.cameraBufferActive = index === 0 ? 'true' : 'false';
    buffer.dataset.cameraBufferLoaded = 'false';
  });

  if (existing) disposeCameraPreview(tile);

  ensureCameraPreviewLifecycle();
  const observer = ensureCameraPreviewObserver();
  const initialDelay = Math.min(
    cameraPreviewRecords.size * CAMERA_PREVIEW_STAGGER_MS,
    CAMERA_PREVIEW_MAX_STAGGER_MS
  );
  const record = {
    disposed: false,
    entityId,
    entityState: String(state.STATES?.[entityId]?.state || '').toLowerCase(),
    hasLoaded: false,
    hls: null,
    webrtc: null,
    soundOn: false,
    image,
    images,
    snapshotFallback: false,
    intersecting: true,
    intervalMs,
    lastLoadedAt: 0,
    liveFailureCount: 0,
    liveRetryAt: 0,
    stopLiveWatchdog: null,
    loadTimeoutId: null,
    loading: false,
    previewMode,
    previewSource: previewMode === 'live' ? 'video' : 'image',
    previewState: 'loading',
    reconnecting: false,
    refreshValue: normalizedRefresh,
    requestId: 0,
    statusText: '',
    tile,
    timerId: null,
    expandedPreview: null,
    socket,
    pinMute: tile.querySelector('.desktop-pin-camera-mute'),
    video,
    visual,
  };
  if (record.pinMute) bindCameraMute(record, record.pinMute);
  cameraPreviewRecords.set(tile, record);
  tile.dataset.cameraPreviewRefresh = normalizedRefresh;
  tile.dataset.cameraPreviewMode = previewMode;
  setCameraPreviewSource(record, record.previewSource);
  setCameraPreviewHasFrame(record, false);
  setCameraPreviewState(
    record,
    'loading',
    previewMode === 'live' ? 'Starting live stream...' : 'Loading snapshot...'
  );
  observer?.observe(tile);
  if (isCameraEntityOffline(entityId)) {
    setCameraPreviewState(record, 'unavailable', 'Camera unavailable');
  } else {
    scheduleCameraPreview(record, initialDelay);
  }
  return true;
}

function refreshCameraPreview(entityId, options = {}) {
  const force = options.force === true;
  if (force) {
    suspendedCameraPreviewEntities.delete(entityId);
    clearWebRtcUnsupported(entityId);
  }
  cameraPreviewRecords.forEach((record) => {
    if (record.entityId !== entityId || record.disposed) return;
    if (record.previewMode === 'live') {
      // An explicit refresh is a deliberate ask for the stream, so start the ladder over.
      if (force) {
        resetCameraLiveRetryBackoff(record);
        pauseCameraPreview(record);
      }
      const hasActiveSource = hasActiveCameraLiveSource(record);
      if (!record.loading && !record.timerId && !hasActiveSource) {
        scheduleCameraPreview(record, 0);
      }
      return;
    }
    clearCameraPreviewTimer(record);
    const elapsed = Date.now() - (record.lastLoadedAt || 0);
    const delay = force ? 0 : Math.max(0, record.intervalMs - elapsed);
    scheduleCameraPreview(record, delay);
  });
}

function disposeCameraPreview(tile) {
  const record = cameraPreviewRecords.get(tile);
  if (!record) return false;
  if (record.expandedPreview) {
    record.expandedPreview.close({ animate: false, restoreFocus: false });
  }
  if (record.pinMute) record.pinMute.onclick = null;
  record.disposed = true;
  record.requestId += 1;
  clearCameraPreviewTimer(record);
  cameraPreviewObserver?.unobserve(tile);
  resetCameraPreviewMedia(record);
  cameraPreviewRecords.delete(tile);
  return true;
}

function pruneCameraPreviews() {
  cameraPreviewRecords.forEach((record, tile) => {
    if (!tile.isConnected) disposeCameraPreview(tile);
  });
}

function disposeAllCameraPreviews() {
  Array.from(cameraPreviewRecords.keys()).forEach((tile) => disposeCameraPreview(tile));
  suspendedCameraPreviewEntities.clear();
  // Learned capability is only good for the life of the session; a camera may be reconfigured.
  cameraMjpegUnusableEntities.clear();
  clearWebRtcUnsupported();
}

function suspendLiveCameraPreviews(entityId) {
  suspendedCameraPreviewEntities.add(entityId);
  cameraPreviewRecords.forEach((record) => {
    if (record.entityId === entityId && record.previewMode === 'live') pauseCameraPreview(record);
  });
}

function isAarloCamera(camera) {
  const attributes = camera?.attributes || {};
  return [
    camera?.entity_id,
    attributes.attribution,
    attributes.brand,
    attributes.device_brand,
    attributes.model_name,
  ].some((value) => /aarlo|arlo/i.test(String(value || '')));
}

async function waitForAarloCameraIdle(entityId, timeoutMs = 8000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (state.STATES?.[entityId]?.state === 'idle') return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return state.STATES?.[entityId]?.state === 'idle';
}

async function reconnectCameraPreview(record, camera, button) {
  if (!record || record.disposed || record.reconnecting) return;
  record.reconnecting = true;
  if (button) {
    button.disabled = true;
    button.textContent = t('Reconnecting...');
  }

  clearCameraPreviewTimer(record);
  record.requestId += 1;
  record.loading = false;
  resetCameraPreviewMedia(record);
  resetCameraLiveRetryBackoff(record);
  clearWebRtcUnsupported(record.entityId);
  suspendedCameraPreviewEntities.delete(record.entityId);
  setCameraPreviewState(record, 'loading', 'Reconnecting live stream...');

  const shouldStopAarloActivity = isAarloCamera(camera);
  const resetStartedAt = Date.now();
  if (shouldStopAarloActivity) {
    try {
      await websocket.callService('aarlo', 'camera_stop_activity', {
        entity_id: record.entityId,
      });
      await waitForAarloCameraIdle(record.entityId);
    } catch (error) {
      console.warn('Failed to clear stale Aarlo camera activity:', error?.message || error);
    }
  }

  const elapsedResetMs = Date.now() - resetStartedAt;
  const settleDelayMs = shouldStopAarloActivity ? Math.max(0, 750 - elapsedResetMs) : 100;
  await new Promise((resolve) => setTimeout(resolve, settleDelayMs));
  if (record.disposed) return;

  record.reconnecting = false;
  if (button?.isConnected) {
    button.disabled = false;
    button.textContent = t('Reconnect');
  }
  scheduleCameraPreview(record, 0);
}

function runCameraPreviewViewTransition(update) {
  let updated = false;
  const guardedUpdate = () => {
    if (updated) return;
    updated = true;
    update();
  };
  if (prefersReducedMotion() || typeof document.startViewTransition !== 'function') {
    guardedUpdate();
    return null;
  }

  try {
    return document.startViewTransition(guardedUpdate);
  } catch (error) {
    console.warn('Camera preview transition unavailable:', error?.message || error);
    guardedUpdate();
    return null;
  }
}

const CAMERA_PREVIEW_TRANSITION_NAME = 'expanded-camera-preview-image';

// The picture grows from its tile into the viewer's stage, and back. Until a camera has sent a frame
// its visual gives way to its contents in the tile (display: contents) and has no box to capture,
// so the tile stands in for it there: with nothing to capture the viewer only faded in and out.
// Only one of the two carries the name at a time, as a name used twice cancels the transition.
function nameCameraPreviewTransition(visual, tile) {
  const subject = getComputedStyle(visual).display === 'contents' ? tile : visual;
  [visual, tile].forEach((element) => {
    if (element && element !== subject) element.style.removeProperty('view-transition-name');
  });
  subject?.style.setProperty('view-transition-name', CAMERA_PREVIEW_TRANSITION_NAME);
}

function openExpandedCameraPreview(record, camera) {
  if (!record || record.disposed || !record.visual?.isConnected) return false;
  if (record.expandedPreview) {
    record.expandedPreview.closeButton?.focus();
    return true;
  }
  if (activeExpandedCameraPreview) {
    activeExpandedCameraPreview.close({ animate: false, restoreFocus: false });
  }

  const displayName = getEntityDisplayName(camera);
  const overlay = document.createElement('div');
  overlay.className = 'camera-expanded-preview';
  overlay.dataset.cameraPreviewState = record.previewState || 'loading';
  overlay.dataset.cameraPreviewSource = record.previewSource || 'image';
  // setCameraPreviewHasFrame only copies the flag when it changes, so a viewer opened over a tile
  // that already has a frame would not otherwise know about it.
  overlay.dataset.cameraPreviewHasFrame = record.tile.dataset.cameraPreviewHasFrame || 'false';
  overlay.innerHTML = `
    <div class="camera-expanded-preview-shell">
      <header class="camera-expanded-preview-header">
        <div class="camera-expanded-preview-heading">
          <span class="camera-expanded-preview-badge">
            <span class="camera-expanded-preview-dot"></span>
            <span class="camera-expanded-preview-badge-label">${escapeHtml(t(getCameraPreviewBadgeLabel(record)))}</span>
          </span>
          <h2>${escapeHtml(displayName)}</h2>
        </div>
        <button type="button" class="close-btn camera-expanded-preview-close" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
      </header>
      <div class="camera-expanded-preview-stage"></div>
      <footer class="camera-expanded-preview-footer">
        <span class="camera-expanded-preview-status" role="status">${escapeHtml(t(record.statusText || 'Loading preview...'))}</span>
        ${
          record.previewMode === 'live'
            ? `<div class="camera-expanded-preview-actions">
                <button type="button" class="camera-expanded-preview-mute" data-muted="true" aria-label="${escapeHtmlAttribute(t('Unmute'))}" hidden>${escapeHtml(t('Unmute'))}</button>
                <button type="button" class="camera-expanded-preview-reconnect" aria-label="${escapeHtmlAttribute(t('Reconnect camera'))}">${escapeHtml(t('Reconnect'))}</button>
              </div>`
            : ''
        }
      </footer>
    </div>
  `;

  applyCloseButtonIcons(overlay);
  const stage = overlay.querySelector('.camera-expanded-preview-stage');
  const closeButton = overlay.querySelector('.camera-expanded-preview-close');
  const muteButton = overlay.querySelector('.camera-expanded-preview-mute');
  const reconnectButton = overlay.querySelector('.camera-expanded-preview-reconnect');
  const status = overlay.querySelector('.camera-expanded-preview-status');
  const badgeLabel = overlay.querySelector('.camera-expanded-preview-badge-label');
  const originalParent = record.visual.parentNode;
  const originalNextSibling = record.visual.nextSibling;
  const sourceTile = record.tile;
  const visual = record.visual;
  nameCameraPreviewTransition(visual, sourceTile);
  // Inside the tile the visual is decorative, but it is the dialog's only content once expanded.
  const wasVisualHidden = visual.getAttribute('aria-hidden') === 'true';
  visual.removeAttribute('aria-hidden');
  const previewAltText = t('{{name}} preview', { name: displayName });
  getCameraPreviewImages(record).forEach((image) => image.setAttribute('alt', previewAltText));

  const expandedPreview = {
    badgeLabel,
    close: null,
    closeButton,
    closed: false,
    muteButton,
    visual,
    originalNextSibling,
    originalParent,
    overlay,
    record,
    sourceTile,
    status,
  };

  const close = ({ animate = true, restoreFocus = true } = {}) => {
    if (record.expandedPreview !== expandedPreview) return;
    expandedPreview.closed = true;
    record.expandedPreview = null;
    record.soundOn = false;
    if (record.video) record.video.muted = true;
    if (activeExpandedCameraPreview === expandedPreview) activeExpandedCameraPreview = null;
    document.removeEventListener('keydown', handleKeydown, true);
    // The overlay leaves with the view transition below, so only the dialog layer is let go here.
    releaseFocusTrap(overlay, { restoreFocus: false });

    if (wasVisualHidden) visual.setAttribute('aria-hidden', 'true');
    getCameraPreviewImages(record).forEach((image) => image.setAttribute('alt', ''));

    const restoreImage = () => {
      if (originalParent?.isConnected && visual.parentNode !== originalParent) {
        const anchor =
          originalNextSibling?.parentNode === originalParent ? originalNextSibling : null;
        originalParent.insertBefore(visual, anchor);
      }
      overlay.remove();
      nameCameraPreviewTransition(visual, sourceTile);
    };
    const transition = animate ? runCameraPreviewViewTransition(restoreImage) : null;
    if (!animate) restoreImage();

    const finish = () => {
      visual.style.removeProperty('view-transition-name');
      sourceTile?.style.removeProperty('view-transition-name');
      if (restoreFocus && sourceTile?.isConnected) sourceTile.focus({ preventScroll: true });
    };
    if (transition?.finished) {
      transition.finished.then(finish, finish);
    } else {
      finish();
    }
  };

  // Escape and a click on the backdrop come from the dialog layer; only Tab is handled here,
  // because the visible header/footer controls are the whole tab order.
  const handleKeydown = (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const focusable = [closeButton, muteButton, reconnectButton].filter(
        (element) => element && !element.hidden && !element.disabled
      );
      if (!focusable.length) return;
      const currentIndex = focusable.indexOf(document.activeElement);
      const direction = event.shiftKey ? -1 : 1;
      const nextIndex =
        currentIndex < 0 ? 0 : (currentIndex + direction + focusable.length) % focusable.length;
      focusable[nextIndex].focus({ preventScroll: true });
    }
  };
  expandedPreview.close = close;
  record.expandedPreview = expandedPreview;
  record.soundOn = false;
  activeExpandedCameraPreview = expandedPreview;
  syncCameraAudioControl(record);

  closeButton.onclick = close;
  if (muteButton) bindCameraMute(record, muteButton);
  if (reconnectButton) {
    reconnectButton.onclick = (event) => {
      event.stopPropagation();
      return reconnectCameraPreview(record, camera, reconnectButton);
    };
  }
  document.addEventListener('keydown', handleKeydown, true);

  const transition = runCameraPreviewViewTransition(() => {
    if (expandedPreview.closed) return;
    document.body.appendChild(overlay);
    stage.appendChild(visual);
    nameCameraPreviewTransition(visual, sourceTile);
    // Escape (and the backdrop) close this preview, not a dialog open underneath it. The preview
    // returns focus to its tile itself, once the view transition has settled.
    openDialog(overlay, {
      display: null,
      label: t('{{name}} camera preview', { name: displayName }),
      initialFocus: false,
      dismiss: () => close(),
    });
  });
  const focusCloseButton = () => {
    if (!expandedPreview.closed) closeButton.focus({ preventScroll: true });
  };
  if (transition?.finished) {
    transition.finished.then(focusCloseButton, focusCloseButton);
  } else {
    focusCloseButton();
  }
  return true;
}

// Dynamic import for hls.js (large library, lazy loaded)
let Hls = null;

async function loadHls() {
  if (Hls !== null) return Hls;
  try {
    const hlsModule = await import('hls.js');
    Hls = hlsModule.default;
    return Hls;
  } catch (e) {
    console.warn('hls.js not available:', e?.message || e);
    return null;
  }
}

async function getHlsStreamUrl(entityId, socket = websocket) {
  try {
    const res = await socket.request({
      type: 'camera/stream',
      entity_id: entityId,
      format: 'hls',
    });
    if (res && res.success && res.result && (res.result.url || res.result)) {
      const rawUrl = typeof res.result === 'string' ? res.result : res.result.url;
      const abs = new URL(
        rawUrl,
        socket.getActiveUrl?.() ||
          (state.CONFIG && state.CONFIG.homeAssistant && state.CONFIG.homeAssistant.url) ||
          ''
      );
      // Proxy through ha://hls to keep Authorization header handling in main
      return getRendererHost().resolveMediaUrl({
        kind: 'camera_hls',
        path: abs.pathname,
        search: abs.search || '',
      });
    }
    console.warn(
      `Camera stream URL unavailable (${entityId}): ${res?.error?.message || 'camera/stream returned no url'}`
    );
  } catch (e) {
    console.warn(`Camera stream request failed (${entityId}):`, e?.message || e);
  }
  return null;
}

function stopHlsStream(entityId) {
  if (state.ACTIVE_HLS.has(entityId)) {
    const hls = state.ACTIVE_HLS.get(entityId);
    state.ACTIVE_HLS.delete(entityId);
    try {
      hls?.destroy();
    } catch (error) {
      console.warn('Failed to destroy HLS instance:', error);
    }
  }
}

async function openCamera(cameraId, options = {}) {
  try {
    if (!state.CONFIG || !state.CONFIG.homeAssistant.url) {
      console.error('Home Assistant not configured');
      return;
    }

    const camera = state.STATES[cameraId];
    if (!camera) {
      console.error('Camera not found:', cameraId);
      return;
    }

    const previewRecord = options.sourceTile ? cameraPreviewRecords.get(options.sourceTile) : null;
    if (previewRecord?.entityId === cameraId && openExpandedCameraPreview(previewRecord, camera)) {
      return;
    }

    // A live Quick Access tile and the modal must not hold two camera streams at once.
    // The tile is resumed by the camera-modal-closed event after the viewer closes.
    suspendLiveCameraPreviews(cameraId);

    // Create a camera popup modal
    const modal = document.createElement('div');
    modal.className = 'modal camera-modal';
    modal.innerHTML = `
      <div class="modal-content camera-content">
        <div class="modal-header">
          <h2>${escapeHtml(getEntityDisplayName(camera))}</h2>
          <button class="close-btn" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="camera-viewer">
            <img alt="${escapeHtmlAttribute(getEntityDisplayName(camera))}" class="camera-stream camera-img">
            <div class="camera-loading" id="camera-loading">
              <div class="spinner"></div>
              <span id="camera-loading-text">${escapeHtml(t('Loading snapshot...'))}</span>
            </div>
            <div class="camera-viewer-message" id="camera-viewer-message" hidden>
              <span class="camera-viewer-message-icon" aria-hidden="true">${lineIconMarkup('cctv')}</span>
              <span>${escapeHtml(t('Preview unavailable'))}</span>
            </div>
          </div>
          <div class="camera-toolbar">
            <p class="camera-info">
              <span class="camera-info-state">${escapeHtml(getLocalizedStateName(camera.state))}</span>
              <span class="camera-info-updated"></span>
            </p>
            <div class="camera-mode-buttons">
              <button type="button" class="media-mute-toggle camera-mute-toggle active" id="mute-btn" aria-pressed="true" hidden>${escapeHtml(t('Mute'))}</button>
              <div class="segmented-control">
                <button type="button" class="btn btn-primary" id="snapshot-btn" aria-pressed="true">${escapeHtml(t('Snapshot'))}</button>
                <button type="button" class="btn btn-secondary" id="live-btn" aria-pressed="false">${escapeHtml(t('Live'))}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    const haLink = createOpenInHomeAssistantLink(camera);
    const cameraModeButtons = modal.querySelector('.camera-mode-buttons');
    if (haLink && cameraModeButtons) {
      cameraModeButtons.prepend(haLink);
    }

    const img = modal.querySelector('.camera-stream');
    const snapshotBtn = modal.querySelector('#snapshot-btn');
    const liveBtn = modal.querySelector('#live-btn');
    const muteBtn = modal.querySelector('#mute-btn');
    const updatedEl = modal.querySelector('.camera-info-updated');
    const loadingEl = modal.querySelector('#camera-loading');
    const messageEl = modal.querySelector('#camera-viewer-message');
    // The line under the picture says when the picture on screen was taken, or that it is live.
    // With no picture on screen it says nothing: the camera's own last update, or "Live now" over a
    // stream that has ended, claimed a picture the viewer could not show.
    const showFrameTime = (live = false) => {
      if (!updatedEl) return;
      updatedEl.textContent = live ? t('Live now') : getCameraUpdatedLabel();
    };
    const clearFrameTime = () => {
      if (updatedEl) updatedEl.textContent = '';
    };
    // A failed frame shows a calm message in the viewer instead of a broken-image icon.
    const showFrameMessage = (show) => {
      if (messageEl) messageEl.hidden = !show;
      if (img) img.classList.toggle('camera-img-failed', show);
      if (show) clearFrameTime();
    };
    const closeBtn = modal.querySelector('.close-btn');
    let isLive = false;
    let isStartingLive = false;
    let streamGeneration = 0;
    let closed = false;
    let activeWebRtc = null;
    // Sound is off until asked for: a stream that starts talking is a surprise, and the player
    // would not be allowed to autoplay with sound anyway.
    let soundOn = false;
    let stallTimer = null;
    // Stops watching a stream that is playing for a picture that has stood still (see showStream).
    let stopStreamWatch = () => {};
    // Live was running when the window was hidden, so it starts again when the window comes back.
    let resumeLiveWhenVisible = false;
    let detachVideoListeners = () => {};

    // `.camera-loading` is hidden by default and revealed by `.show`, so no inline display is
    // written here; the stylesheet stays the single source of truth for the overlay's layout.
    // The overlay says what is being loaded, since the viewer opens on a snapshot and a person who
    // never presses Live is not waiting for a stream.
    const loadingTextEl = modal.querySelector('#camera-loading-text');
    const showLoading = (show, label) => {
      if (closed) return;
      if (label && loadingTextEl) loadingTextEl.textContent = label;
      loadingEl?.classList.toggle('show', show);
    };

    const clearStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = null;
    };

    // The two mode buttons are a segmented control: the one for the picture on screen is pressed.
    const showMode = (mode) => {
      const live = mode === 'live';
      snapshotBtn?.setAttribute('aria-pressed', String(!live));
      snapshotBtn?.classList.toggle('btn-primary', !live);
      snapshotBtn?.classList.toggle('btn-secondary', live);
      liveBtn?.setAttribute('aria-pressed', String(live));
      liveBtn?.classList.toggle('btn-primary', live);
      liveBtn?.classList.toggle('btn-secondary', !live);
    };

    const showMuteToggle = (show) => {
      if (muteBtn) muteBtn.hidden = !show;
    };

    const stopActiveWebRtc = () => {
      if (!activeWebRtc) return;
      const session = activeWebRtc;
      activeWebRtc = null;
      try {
        session.stop();
      } catch (error) {
        console.warn('Failed to stop camera viewer WebRTC stream:', error);
      }
    };

    const stopLive = ({ keepFrame = false } = {}) => {
      streamGeneration += 1;
      clearStallTimer();
      stopStreamWatch();
      detachVideoListeners();
      showLoading(false);
      // Every new snapshot or live attempt starts from a clean frame; its own handlers decide.
      showFrameMessage(false);
      stopActiveWebRtc();
      stopHlsStream(cameraId);

      const video = modal.querySelector('video.camera-video');
      if (video) {
        try {
          video.pause();
        } catch {
          // Pausing is best-effort during teardown.
        }
        clearVideoSrcObject(video);
        video.removeAttribute('src');
        try {
          video.load();
        } catch {
          // jsdom and some embedded media implementations do not expose load().
        }
        video.style.display = 'none';
      }

      if (img) {
        // Starting a stream leaves the picture that is on screen where it is, under the spinner,
        // until the stream has a frame of its own.
        if (!keepFrame) {
          img.onload = null;
          img.onerror = null;
          img.removeAttribute('src');
          clearFrameTime();
        }
        img.style.display = 'block';
      }
      isLive = false;
      isStartingLive = false;
      showMuteToggle(false);
      showMode('snapshot');
    };

    const loadSnapshot = () => {
      resumeLiveWhenVisible = false;
      stopLive();
      if (!img) return;
      const generation = streamGeneration;
      // A snapshot that fails used to leave a broken image icon and no explanation.
      showLoading(true, t('Loading snapshot...'));
      img.onload = () => {
        if (closed || generation !== streamGeneration) return;
        showLoading(false);
        showFrameMessage(false);
        showFrameTime();
      };
      img.onerror = () => {
        if (closed || generation !== streamGeneration) return;
        showLoading(false);
        showFrameMessage(true);
      };
      img.src = getRendererHost().resolveMediaUrl({
        kind: 'camera_snapshot',
        entityId: cameraId,
        cacheKey: Date.now(),
      });
    };

    // A stream that has not shown its first frame by now is given up on, so the viewer is never
    // left on a spinner or an empty pane that looks like a working stream.
    const armStallTimer = (generation, onStall) => {
      clearStallTimer();
      stallTimer = setTimeout(() => {
        stallTimer = null;
        if (closed || generation !== streamGeneration) return;
        onStall();
      }, CAMERA_VIEWER_LIVE_START_TIMEOUT_MS);
    };

    // The plain MJPEG stream: what the viewer shows when HLS is unavailable, broke, or did not start
    // in time. The spinner stays until its first picture arrives.
    const useMjpegStream = (generation) => {
      stopActiveWebRtc();
      detachVideoListeners();
      clearStallTimer();
      stopStreamWatch();
      const video = modal.querySelector('video.camera-video');
      if (video) {
        try {
          video.pause();
        } catch {
          // Best-effort teardown before switching transports.
        }
        clearVideoSrcObject(video);
        video.removeAttribute('src');
        video.style.display = 'none';
      }
      showMuteToggle(false);
      img.style.display = 'block';
      // See requestCameraMjpegPreview: a second load means the camera ended the stream.
      let pictureShown = false;
      img.onload = () => {
        if (closed || generation !== streamGeneration) return;
        clearStallTimer();
        showLoading(false);
        if (pictureShown) {
          showFrameMessage(true);
          return;
        }
        pictureShown = true;
        showFrameMessage(false);
        showFrameTime(true);
      };
      img.onerror = () => {
        if (closed || generation !== streamGeneration) return;
        clearStallTimer();
        showLoading(false);
        showFrameMessage(true);
      };
      img.src = getRendererHost().resolveMediaUrl({
        kind: 'camera_stream',
        entityId: cameraId,
        cacheKey: Date.now(),
      });
      // A camera that never answers would otherwise keep the spinner up for good.
      armStallTimer(generation, () => {
        showLoading(false);
        showFrameMessage(true);
      });
    };

    const ensureModalVideo = () => {
      const modalBody = modal.querySelector('.modal-body');
      if (!modalBody) return null;
      const viewer = modalBody.querySelector('.camera-viewer') || modalBody;
      let video = modalBody.querySelector('video.camera-video');
      if (!video) {
        video = document.createElement('video');
        video.className = 'camera-video';
        video.playsInline = true;
        video.autoplay = true;
        video.controls = false;
        viewer.insertBefore(video, viewer.firstChild);
        showFrameMessage(false);
      }
      video.muted = !soundOn;
      return video;
    };

    const startHls = async (generation) => {
      // Load the optional player and request the stream in parallel. Either may
      // outlive the modal, so every continuation is generation guarded.
      const [HlsLib, hlsUrl] = await Promise.all([loadHls(), getHlsStreamUrl(cameraId)]);
      if (closed || generation !== streamGeneration || !modal.isConnected) return;
      let hlsStarted = false;

      if (hlsUrl) {
        const video = ensureModalVideo();
        if (!video) {
          // Bail out without parking the viewer on a spinner that nothing will ever clear.
          showLoading(false);
          return;
        }

        // The stream replaces the snapshot that held the place only once it has a frame of its own;
        // until then the spinner stays over that snapshot.
        let firstFrameShown = false;
        const showStream = () => {
          if (firstFrameShown || closed || generation !== streamGeneration) return;
          firstFrameShown = true;
          clearStallTimer();
          img.onload = null;
          img.onerror = null;
          img.removeAttribute('src');
          img.style.display = 'none';
          showLoading(false);
          showFrameMessage(false);
          showFrameTime(true);
          // The first frame is not the last word: a playlist that stops advancing later raises no
          // fatal error, and the viewer would keep "Live now" under a frozen picture. A stream that
          // has stood still for the stall limit is given up on, as one that never started is.
          stopStreamWatch = watchVideoProgress(video, {
            isCurrent: () => !closed && generation === streamGeneration,
            onStall: () => {
              console.warn(`Camera viewer live stream stalled (${cameraId}); using MJPEG`);
              // The frozen picture goes, and the spinner says what is happening until the MJPEG
              // stream's first picture arrives.
              showLoading(true, t('Reconnecting live stream...'));
              clearFrameTime();
              abandonHls();
            },
          });
        };
        let activeHls = null;
        const abandonHls = () => {
          if (activeHls) {
            try {
              activeHls.destroy();
            } catch (error) {
              console.warn('Failed to destroy HLS instance:', error);
            }
            if (state.ACTIVE_HLS.get(cameraId) === activeHls) state.ACTIVE_HLS.delete(cameraId);
            activeHls = null;
          }
          useMjpegStream(generation);
        };
        const videoListeners = [
          ['loadeddata', showStream],
          ['playing', showStream],
          [
            'error',
            () => {
              if (!closed && generation === streamGeneration) abandonHls();
            },
          ],
        ];
        videoListeners.forEach(([type, handler]) => video.addEventListener(type, handler));
        detachVideoListeners = () => {
          videoListeners.forEach(([type, handler]) => video.removeEventListener(type, handler));
          detachVideoListeners = () => {};
        };

        if (HlsLib && HlsLib.isSupported()) {
          const hls = new HlsLib({
            ...HLS_PLAYER_OPTIONS,
            lowLatencyMode: true,
            backBufferLength: 90,
          });
          activeHls = hls;
          // Track the instance before setup so a synchronous load/attach failure
          // is still reachable by teardown.
          state.ACTIVE_HLS.set(cameraId, hls);
          try {
            hls.loadSource(hlsUrl);
            hls.attachMedia(video);
            hls.on(HlsLib.Events.ERROR, (_evt, data) => {
              if (
                closed ||
                generation !== streamGeneration ||
                state.ACTIVE_HLS.get(cameraId) !== hls
              ) {
                return;
              }
              console.warn('HLS error', data?.details || data);
              // Fall back to MJPEG on a fatal error.
              if (data?.fatal) abandonHls();
            });
          } catch (error) {
            if (state.ACTIVE_HLS.get(cameraId) === hls) {
              state.ACTIVE_HLS.delete(cameraId);
            }
            try {
              hls.destroy();
            } catch (destroyError) {
              console.warn('Failed to destroy HLS instance after setup error:', destroyError);
            }
            throw error;
          }
          video.style.display = 'block';
          hlsStarted = true;
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          // Safari native HLS support
          video.src = hlsUrl;
          playCameraVideoElement(video);
          video.style.display = 'block';
          hlsStarted = true;
        }

        if (hlsStarted) {
          showMuteToggle(true);
          // Attaching the player is not a stream: the spinner stays until a frame plays, and a
          // stream that never produces one is given up on instead of leaving an empty pane.
          armStallTimer(generation, () => {
            console.warn(`Camera viewer live stream did not start (${cameraId}); using MJPEG`);
            abandonHls();
          });
        }
      }

      // Fallback to MJPEG stream using ha:// protocol
      if (!hlsStarted) useMjpegStream(generation);

      if (closed || generation !== streamGeneration || !modal.isConnected) return;
      isStartingLive = false;
      isLive = true;
    };

    const startLive = async () => {
      resumeLiveWhenVisible = false;
      stopLive({ keepFrame: true });
      const generation = streamGeneration;
      isStartingLive = true;
      showMode('live');
      showLoading(true, t('Starting live stream...'));

      if (canTryWebRtc(cameraId)) {
        const video = ensureModalVideo();
        if (!video) {
          showLoading(false);
          return;
        }
        let firstFrameShown = false;
        let fellBackToHls = false;
        let session = null;

        const fallbackToHls = (reason) => {
          if (fellBackToHls || closed || generation !== streamGeneration) return;
          fellBackToHls = true;
          console.warn(`Camera viewer WebRTC unavailable (${cameraId}): ${reason}; trying HLS`);
          stopActiveWebRtc();
          detachVideoListeners();
          clearStallTimer();
          stopStreamWatch();
          clearVideoSrcObject(video);
          showMuteToggle(false);
          if (firstFrameShown) {
            showLoading(true, t('Reconnecting live stream...'));
            clearFrameTime();
          }
          void startHls(generation).catch((error) => {
            if (closed || generation !== streamGeneration) return;
            console.warn('Failed to fall back to HLS camera stream:', error);
            useMjpegStream(generation);
          });
        };

        const showWebRtcStream = () => {
          if (firstFrameShown || fellBackToHls || closed || generation !== streamGeneration) return;
          firstFrameShown = true;
          session?.markReady();
          clearStallTimer();
          img.onload = null;
          img.onerror = null;
          img.removeAttribute('src');
          img.style.display = 'none';
          showLoading(false);
          showFrameMessage(false);
          showFrameTime(true);
          showMuteToggle(session?.hasAudioTrack() === true);
          stopStreamWatch = watchVideoProgress(video, {
            isCurrent: () => !closed && generation === streamGeneration && !fellBackToHls,
            onStall: () => fallbackToHls('webrtc-stalled'),
          });
        };

        const videoListeners = [
          ['loadeddata', showWebRtcStream],
          ['playing', showWebRtcStream],
          [
            'error',
            () => {
              if (!closed && generation === streamGeneration) {
                fallbackToHls('webrtc-video-element-error');
              }
            },
          ],
        ];
        videoListeners.forEach(([type, handler]) => video.addEventListener(type, handler));
        detachVideoListeners = () => {
          videoListeners.forEach(([type, handler]) => video.removeEventListener(type, handler));
          detachVideoListeners = () => {};
        };

        video.style.display = 'block';
        session = startWebRtcSession(cameraId, {
          onStream: (stream) => {
            if (
              closed ||
              generation !== streamGeneration ||
              fellBackToHls ||
              activeWebRtc !== session
            ) {
              return;
            }
            video.srcObject = stream;
            playCameraVideoElement(video);
            showMuteToggle(session.hasAudioTrack());
          },
          onAudioTrack: (hasAudio) => {
            if (
              closed ||
              generation !== streamGeneration ||
              fellBackToHls ||
              activeWebRtc !== session
            ) {
              return;
            }
            showMuteToggle(Boolean(hasAudio));
          },
          onError: ({ reason }) => {
            if (
              closed ||
              generation !== streamGeneration ||
              fellBackToHls ||
              activeWebRtc !== session
            ) {
              return;
            }
            fallbackToHls(reason);
          },
        });
        activeWebRtc = session;

        armStallTimer(generation, () => fallbackToHls('webrtc-start-timeout'));
        isStartingLive = false;
        isLive = true;
        return;
      }

      await startHls(generation);
    };

    const launchLive = () => {
      const startPromise = startLive();
      const generation = streamGeneration;
      void startPromise.catch((error) => {
        if (closed || generation !== streamGeneration || !isStartingLive) return;
        console.warn('Failed to start camera live stream:', error);
        loadSnapshot();
        showToast(t('Failed to open camera viewer'), 'error', 2500);
      });
    };

    // A stream left running while the window is hidden to the tray keeps downloading and decoding
    // for nobody. It stops with the window and starts again when the window is back.
    const handleVisibilityChange = () => {
      // A viewer taken out of the page without closing it (a re-render) has nothing to stop.
      if (closed || !modal.isConnected) {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        return;
      }
      if (document.visibilityState === 'hidden') {
        if (!isLive && !isStartingLive) return;
        stopLive();
        resumeLiveWhenVisible = true;
        return;
      }
      if (resumeLiveWhenVisible) launchLive();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Button handlers
    if (snapshotBtn) {
      snapshotBtn.onclick = loadSnapshot;
    }

    // The pressed segment of a segmented control does nothing when pressed again; Snapshot is how
    // the stream is left. (Live used to turn into Stop, which is why it was a toggle.)
    if (liveBtn) {
      liveBtn.onclick = () => {
        if (isLive || isStartingLive) return;
        launchLive();
      };
    }

    // Pressed means muted, as in the media dialog: the label stays "Mute".
    if (muteBtn) {
      muteBtn.onclick = () => {
        soundOn = !soundOn;
        const video = modal.querySelector('video.camera-video');
        if (video) video.muted = !soundOn;
        muteBtn.setAttribute('aria-pressed', String(!soundOn));
        muteBtn.classList.toggle('active', !soundOn);
      };
    }

    const closeModal = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      stopLive();
      // Focus goes back to the tile (or its replacement) that opened the viewer.
      void closeDialog(modal, { remove: true });
      // Ensure any tile visuals tied to this entity are refreshed after modal closes
      document.dispatchEvent(
        new CustomEvent('camera-modal-closed', { detail: { entityId: cameraId } })
      );
    };

    if (closeBtn) {
      closeBtn.onclick = closeModal;
    }

    // Escape and a click outside close the viewer; Tab stays inside it. The viewer is mostly a
    // picture, so focus starts on the mode that is showing, not on the Close button. It is the
    // pressed segment because a ring on the other one read as "Live is selected".
    openDialog(modal, {
      display: null,
      label: t('{{name}} camera preview', { name: getEntityDisplayName(camera) }),
      initialFocus: snapshotBtn || undefined,
      dismiss: closeModal,
    });

    // Load initial snapshot
    loadSnapshot();
  } catch (error) {
    refreshCameraPreview(cameraId, { force: true });
    console.error('Error opening camera:', error);
    showToast(t('Failed to open camera viewer'), 'error', 2000);
  }
}

export {
  CAMERA_PREVIEW_REFRESH_OPTIONS,
  HLS_PLAYER_OPTIONS,
  disposeAllCameraPreviews,
  disposeCameraPreview,
  getCameraPreviewRefreshMs,
  getHlsStreamUrl,
  mountCameraPreview,
  normalizeCameraPreviewRefresh,
  openCamera,
  pruneCameraPreviews,
  refreshCameraPreview,
  resetCameraPreviewBackoff,
  stopHlsStream,
};
