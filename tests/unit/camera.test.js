/**
 * @jest-environment jsdom
 */

const {
  createMockElectronAPI,
  resetMockElectronAPI,
  getMockConfig,
} = require('../mocks/electron.js');
const { sampleStates } = require('../fixtures/ha-data.js');

// Create mock electronAPI instance
let mockElectronAPI;
let mediaPauseSpy;
let mediaPlaySpy;

// Mock HLS.js
const mockHlsInstance = {
  loadSource: jest.fn(),
  attachMedia: jest.fn(),
  on: jest.fn(),
  destroy: jest.fn(),
};
let mockHlsEventHandlers = {};

const mockHls = jest.fn(() => mockHlsInstance);
mockHls.isSupported = jest.fn(() => true);
mockHls.Events = {
  ERROR: 'hlsError',
  MANIFEST_PARSED: 'manifestParsed',
};

const mockImportHls = jest.fn(() => mockHls);
jest.mock('hls.js', () => mockImportHls(), { virtual: true });

// Mock dependencies
jest.mock('../../src/dialogs.js', () => ({
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
}));

jest.mock('../../src/utils.js', () => ({
  escapeHtml: jest.fn((str) => {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }),
  escapeHtmlAttribute: jest.fn((str) => {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }),
  getEntityDisplayName: jest.fn((entity) => {
    if (!entity) return 'Unknown Entity';
    return entity.attributes?.friendly_name || entity.entity_id;
  }),
  getLocalizedStateName: jest.fn((value) =>
    jest.requireActual('../../src/format.js').formatStateName(value)
  ),
}));

// Mock WebSocket
const mockWebSocketRequest = jest.fn();
const mockWebSocketCallService = jest.fn();
// The module subscribes once, for its whole life, so the handlers outlive every test.
const mockSocketMessageHandlers = [];
jest.mock('../../src/websocket.js', () => ({
  request: mockWebSocketRequest,
  callService: mockWebSocketCallService,
  on: (event, handler) => {
    if (event === 'message') mockSocketMessageHandlers.push(handler);
  },
}));

// Mock state module
const mockState = {
  CONFIG: null,
  STATES: {},
  ACTIVE_HLS: new Map(),
};

jest.mock('../../src/state.js', () => ({
  get CONFIG() {
    return mockState.CONFIG;
  },
  get STATES() {
    return mockState.STATES;
  },
  get ACTIVE_HLS() {
    return mockState.ACTIVE_HLS;
  },
}));

// Mock console methods
const mockConsoleWarn = jest.spyOn(console, 'warn').mockImplementation();
const mockConsoleError = jest.spyOn(console, 'error').mockImplementation();

// Setup global mocks
beforeAll(() => {
  // Create electronAPI instance
  mockElectronAPI = createMockElectronAPI();

  // Set electronAPI on window object (jsdom)
  window.electronAPI = mockElectronAPI;
  mediaPlaySpy = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  mediaPauseSpy = jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});

// Reset state before each test
beforeEach(() => {
  jest.clearAllMocks();
  resetMockElectronAPI();

  // Reset mock state
  mockState.CONFIG = null;
  mockState.STATES = {};
  mockState.ACTIVE_HLS.clear();

  // Reset HLS mock
  mockHls.mockClear();
  mockHlsInstance.loadSource.mockClear();
  mockHlsInstance.attachMedia.mockClear();
  mockHlsInstance.on.mockClear();
  mockHlsEventHandlers = {};
  mockHlsInstance.on.mockImplementation((event, handler) => {
    mockHlsEventHandlers[event] = handler;
  });
  mockHlsInstance.destroy.mockClear();

  // Restore isSupported after mockClear
  mockHls.isSupported = jest.fn(() => true);
  mockHls.Events = {
    ERROR: 'hlsError',
    MANIFEST_PARSED: 'manifestParsed',
  };

  // Reset WebSocket mock
  mockWebSocketRequest.mockClear();
  mockWebSocketCallService.mockReset();
  mockWebSocketCallService.mockResolvedValue({ success: true });

  // Reset console mocks
  mockConsoleWarn.mockClear();
  mockConsoleError.mockClear();
});

afterAll(() => {
  mediaPlaySpy.mockRestore();
  mediaPauseSpy.mockRestore();
  mockConsoleWarn.mockRestore();
  mockConsoleError.mockRestore();
});

describe('Camera Module', () => {
  // Require modules once
  const camera = require('../../src/camera.js');

  describe('Quick Access camera previews', () => {
    let visibilityState;
    let intersectionCallback = null;

    // jsdom has no IntersectionObserver, so stand one up and keep the callback the module
    // registers. The module caches its observer, so the stub has to outlive individual tests.
    beforeAll(() => {
      globalThis.IntersectionObserver = class {
        constructor(callback) {
          intersectionCallback = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    });

    const setTileIntersecting = (tile, isIntersecting) => {
      intersectionCallback([{ target: tile, isIntersecting }]);
    };

    const createPreviewTile = () => {
      const tile = document.createElement('button');
      tile.innerHTML = `
        <div class="camera-tile-visual">
          <video class="camera-tile-preview-video" muted autoplay playsinline></video>
          <img class="camera-tile-preview-image" data-camera-buffer-active="true" alt="">
          <img class="camera-tile-preview-image" data-camera-buffer-active="false" alt="">
          <div class="camera-tile-fallback"></div>
        </div>
        <div class="camera-tile-preview-badge">
          <span class="camera-tile-preview-dot"></span>
          <span class="camera-tile-preview-badge-label"></span>
        </div>
        <span class="camera-tile-preview-status"></span>
      `;
      document.body.appendChild(tile);
      return tile;
    };

    // Snapshots decode into the buffer that is off screen, so the element under test is whichever
    // buffer is currently inactive.
    const pendingImage = (tile) =>
      tile.querySelector('.camera-tile-preview-image[data-camera-buffer-active="false"]');
    const activeImage = (tile) =>
      tile.querySelector('.camera-tile-preview-image[data-camera-buffer-active="true"]');
    const hasAnyImageSource = (tile) =>
      Array.from(tile.querySelectorAll('.camera-tile-preview-image')).some((image) =>
        image.hasAttribute('src')
      );
    const badgeLabel = (tile) =>
      tile.querySelector('.camera-tile-preview-badge-label')?.textContent || '';
    // jsdom reports naturalWidth 0 for every image, which the MJPEG path reads as an empty
    // response, so a decoded frame has to be simulated explicitly.
    const markDecoded = (image, width = 1280, height = 720) => {
      Object.defineProperty(image, 'naturalWidth', { configurable: true, value: width });
      Object.defineProperty(image, 'naturalHeight', { configurable: true, value: height });
      return image;
    };
    const flushLivePreviewStart = async () => {
      await jest.advanceTimersByTimeAsync(0);
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await Promise.resolve();
      }
    };

    beforeEach(() => {
      camera.disposeAllCameraPreviews();
      document.body.innerHTML = '';
      visibilityState = 'visible';
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibilityState,
      });
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-07-17T12:00:00.000Z'));
      mockState.CONFIG = getMockConfig();
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });
    });

    afterEach(() => {
      camera.disposeAllCameraPreviews();
      jest.useRealTimers();
    });

    it('only loads the HLS player after a live stream URL is available', async () => {
      await jest.isolateModulesAsync(async () => {
        const player = require('../../src/camera.js');
        try {
          mockWebSocketRequest.mockResolvedValueOnce({ success: false });
          player.mountCameraPreview(createPreviewTile(), 'camera.offline', 'live');
          await flushLivePreviewStart();
          expect(mockImportHls).not.toHaveBeenCalled();
          player.disposeAllCameraPreviews();
          player.mountCameraPreview(createPreviewTile(), 'camera.front_door', 'live');
          await flushLivePreviewStart();
          expect(mockImportHls).toHaveBeenCalledTimes(1);
        } finally {
          player.disposeAllCameraPreviews();
        }
      });
    });

    it('normalizes supported modes and defaults invalid values to off', () => {
      expect(camera.normalizeCameraPreviewRefresh(' 10S ')).toBe('10s');
      expect(camera.normalizeCameraPreviewRefresh(' LIVE ')).toBe('live');
      expect(camera.normalizeCameraPreviewRefresh('continuous')).toBe('off');
      expect(camera.normalizeCameraPreviewRefresh(null)).toBe('off');
      expect(camera.getCameraPreviewRefreshMs('30s')).toBe(30000);
      expect(camera.getCameraPreviewRefreshMs('off')).toBe(0);
    });

    it('loads immediately and refreshes only after the configured cadence', () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      expect(camera.mountCameraPreview(tile, 'camera.front_door', '10s')).toBe(true);
      expect(tile.dataset.cameraPreviewState).toBe('loading');
      jest.advanceTimersByTime(0);

      const firstBuffer = pendingImage(tile);
      const firstSrc = firstBuffer.getAttribute('src');
      expect(firstSrc).toMatch(/^ha:\/\/camera\/camera\.front_door\?preview=\d+&t=\d+$/);
      firstBuffer.onload();
      expect(tile.dataset.cameraPreviewState).toBe('ready');
      expect(status.textContent).toBe('Snapshot loaded');
      expect(activeImage(tile)).toBe(firstBuffer);
      expect(firstBuffer.dataset.cameraBufferLoaded).toBe('true');

      jest.advanceTimersByTime(9999);
      expect(pendingImage(tile).hasAttribute('src')).toBe(false);
      jest.advanceTimersByTime(1);
      const secondBuffer = pendingImage(tile);
      expect(secondBuffer).not.toBe(firstBuffer);
      expect(secondBuffer.getAttribute('src')).not.toBe(firstSrc);
      expect(tile.dataset.cameraPreviewState).toBe('refreshing');
      // The previous frame stays on screen until the incoming snapshot has decoded.
      expect(activeImage(tile)).toBe(firstBuffer);
    });

    it('stops polling and says so while the camera is unavailable', () => {
      const tile = createPreviewTile();
      mockState.STATES = {
        'camera.front_door': { ...sampleStates['camera.front_door'], state: 'idle' },
      };

      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      const loaded = pendingImage(tile);
      loaded.onload();
      const loadedSrc = loaded.getAttribute('src');

      mockState.STATES['camera.front_door'].state = 'unavailable';
      camera.mountCameraPreview(tile, 'camera.front_door', '10s');

      expect(tile.dataset.cameraPreviewState).toBe('unavailable');
      expect(tile.querySelector('.camera-tile-preview-status').textContent).toBe(
        'Camera unavailable'
      );
      // The last frame is kept rather than dropping the tile to a placeholder mid-outage.
      expect(loaded.getAttribute('src')).toBe(loadedSrc);

      // Polling an offline camera only produces failures, which would bury the real reason for
      // the tile under a generic error state.
      jest.advanceTimersByTime(120000);
      expect(pendingImage(tile).hasAttribute('src')).toBe(false);
      expect(tile.dataset.cameraPreviewState).toBe('unavailable');

      // Nothing that normally resumes a preview may restart it while the camera is down.
      setTileIntersecting(tile, false);
      setTileIntersecting(tile, true);
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(60000);
      expect(pendingImage(tile).hasAttribute('src')).toBe(false);
      expect(tile.dataset.cameraPreviewState).toBe('unavailable');

      mockState.STATES['camera.front_door'].state = 'idle';
      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('does not start requesting for a camera that is already unavailable', () => {
      const tile = createPreviewTile();
      mockState.STATES = {
        'camera.front_door': { ...sampleStates['camera.front_door'], state: 'unavailable' },
      };

      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(60000);

      expect(tile.dataset.cameraPreviewState).toBe('unavailable');
      expect(hasAnyImageSource(tile)).toBe(false);
    });

    it('widens the retry gap for a camera whose snapshots keep failing', () => {
      const tile = createPreviewTile();

      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      pendingImage(tile).onerror();

      // First failure keeps the 30s floor.
      jest.advanceTimersByTime(29999);
      expect(hasAnyImageSource(tile)).toBe(false);
      jest.advanceTimersByTime(1);
      pendingImage(tile).onerror();

      // Second failure stretches to a minute rather than hammering every 30s forever.
      jest.advanceTimersByTime(30000);
      expect(hasAnyImageSource(tile)).toBe(false);
      jest.advanceTimersByTime(30000);
      const retry = pendingImage(tile);
      expect(retry.getAttribute('src')).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);

      // A success puts the cadence straight back to normal.
      retry.onload();
      jest.advanceTimersByTime(10000);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('holds the configured cadence when a tile scrolls out of view and back', () => {
      const tile = createPreviewTile();

      camera.mountCameraPreview(tile, 'camera.front_door', '30s');
      jest.advanceTimersByTime(0);
      pendingImage(tile).onload();

      jest.advanceTimersByTime(5000);
      setTileIntersecting(tile, false);
      setTileIntersecting(tile, true);

      // Scrolling back into view must not restart the 30s cadence early.
      jest.advanceTimersByTime(0);
      expect(pendingImage(tile).hasAttribute('src')).toBe(false);
      jest.advanceTimersByTime(24999);
      expect(pendingImage(tile).hasAttribute('src')).toBe(false);
      jest.advanceTimersByTime(1);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('keeps an expanded live stream running when its tile scrolls out of view', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      video.onloadeddata();
      await camera.openCamera('camera.front_door', { sourceTile: tile });

      setTileIntersecting(tile, false);

      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      expect(document.querySelector('.camera-expanded-preview').dataset.cameraPreviewState).toBe(
        'ready'
      );
    });

    it('staggers resumed previews when the window becomes visible again', () => {
      const firstTile = createPreviewTile();
      const secondTile = createPreviewTile();

      camera.mountCameraPreview(firstTile, 'camera.front_door', '5s');
      camera.mountCameraPreview(secondTile, 'camera.back_door', '5s');
      jest.advanceTimersByTime(200);
      pendingImage(firstTile).onload();
      pendingImage(secondTile).onload();

      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(30000);

      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(0);
      expect(pendingImage(firstTile).hasAttribute('src')).toBe(true);
      expect(pendingImage(secondTile).hasAttribute('src')).toBe(false);

      jest.advanceTimersByTime(180);
      expect(pendingImage(secondTile).hasAttribute('src')).toBe(true);
    });

    it('biases the crop upward for camera sources taller than the tile', () => {
      const tile = createPreviewTile();
      Object.defineProperty(tile, 'clientWidth', { configurable: true, value: 160 });
      Object.defineProperty(tile, 'clientHeight', { configurable: true, value: 96 });

      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      const portraitBuffer = pendingImage(tile);
      Object.defineProperty(portraitBuffer, 'naturalWidth', { configurable: true, value: 1200 });
      Object.defineProperty(portraitBuffer, 'naturalHeight', { configurable: true, value: 1600 });
      portraitBuffer.onload();
      expect(portraitBuffer.style.objectPosition).toBe('center 30%');

      jest.advanceTimersByTime(10000);
      const landscapeBuffer = pendingImage(tile);
      Object.defineProperty(landscapeBuffer, 'naturalWidth', { configurable: true, value: 1920 });
      Object.defineProperty(landscapeBuffer, 'naturalHeight', { configurable: true, value: 1080 });
      landscapeBuffer.onload();
      expect(landscapeBuffer.style.objectPosition).toBe('');
    });

    it('keeps the last good frame when a snapshot refresh fails', () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      const loadedBuffer = pendingImage(tile);
      const loadedSrc = loadedBuffer.getAttribute('src');
      loadedBuffer.onload();

      jest.advanceTimersByTime(10000);
      pendingImage(tile).onerror();

      expect(tile.dataset.cameraPreviewState).toBe('stale');
      expect(status.textContent).toBe('Showing last frame');
      expect(activeImage(tile)).toBe(loadedBuffer);
      expect(loadedBuffer.getAttribute('src')).toBe(loadedSrc);
      expect(loadedBuffer.dataset.cameraBufferLoaded).toBe('true');

      jest.advanceTimersByTime(30000);
      const retryBuffer = pendingImage(tile);
      expect(retryBuffer.getAttribute('src')).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);
      retryBuffer.onload();
      expect(tile.dataset.cameraPreviewState).toBe('ready');
      expect(activeImage(tile)).toBe(retryBuffer);
    });

    it('uses the pin transport for HLS and discards a late playlist after reconnect', async () => {
      const tile = createPreviewTile();
      let resolveFirst;
      const socket = {
        request: jest
          .fn()
          .mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                resolveFirst = resolve;
              })
          )
          .mockResolvedValue({ success: true, result: { url: '/api/hls/current.m3u8' } }),
      };
      camera.mountCameraPreview(tile, 'camera.front_door', 'live', socket);
      await flushLivePreviewStart();
      expect(socket.request).toHaveBeenCalledWith({
        type: 'camera/stream',
        entity_id: 'camera.front_door',
        format: 'hls',
      });
      camera.refreshCameraPreview('camera.front_door', { force: true });
      await flushLivePreviewStart();
      resolveFirst({ success: true, result: { url: '/api/hls/old.m3u8' } });
      await flushLivePreviewStart();
      expect(mockHlsInstance.loadSource).toHaveBeenCalledTimes(1);
      expect(mockHlsInstance.loadSource).toHaveBeenCalledWith('ha://hls/api/hls/current.m3u8');
      camera.disposeCameraPreview(tile);
      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
    });

    it('keeps one authenticated HLS stream open while the tile is visible', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');
      const status = tile.querySelector('.camera-tile-preview-status');

      expect(camera.mountCameraPreview(tile, 'camera.front_door', 'live')).toBe(true);
      expect(tile.dataset.cameraPreviewMode).toBe('live');
      expect(tile.dataset.cameraPreviewState).toBe('loading');
      await flushLivePreviewStart();

      expect(mockWebSocketRequest).toHaveBeenCalledWith({
        type: 'camera/stream',
        entity_id: 'camera.front_door',
        format: 'hls',
      });
      expect(mockHlsInstance.loadSource).toHaveBeenCalledWith(
        'ha://hls/api/hls/master_playlist.m3u8'
      );
      expect(mockHlsInstance.attachMedia).toHaveBeenCalledWith(video);
      video.onloadeddata();
      expect(tile.dataset.cameraPreviewState).toBe('ready');
      expect(tile.dataset.cameraPreviewSource).toBe('video');
      expect(status.textContent).toBe('Live now');

      // A minute of a video that plays: its clock moves, as a paused or frozen one does not.
      let seconds = 0;
      Object.defineProperty(video, 'paused', { configurable: true, value: false });
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => seconds });
      for (let step = 0; step < 12; step += 1) {
        seconds += 5;
        jest.advanceTimersByTime(5000);
      }
      expect(mockHls).toHaveBeenCalledTimes(1);
      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
    });

    it('stops a live stream while hidden and starts a new one when visible again', async () => {
      const tile = createPreviewTile();
      const image = tile.querySelector('.camera-tile-preview-image');
      const video = tile.querySelector('.camera-tile-preview-video');
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      video.onloadeddata();

      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(image.hasAttribute('src')).toBe(false);
      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(tile.dataset.cameraPreviewState).toBe('paused');
      expect(status.textContent).toBe('Live preview paused');

      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(2);
      expect(mockHlsInstance.loadSource).toHaveBeenLastCalledWith(
        'ha://hls/api/hls/master_playlist.m3u8'
      );
    });

    it('shows a snapshot fallback and retries when HLS reports a fatal error', async () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      mockHlsEventHandlers.hlsError(null, { fatal: true });

      const image = pendingImage(tile);
      const fallbackSrc = image.getAttribute('src');
      expect(fallbackSrc).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);
      // The tile is too narrow for the full explanation; the expanded view carries that.
      expect(status.textContent).toBe('Loading snapshot...');
      image.onload();
      expect(tile.dataset.cameraPreviewState).toBe('fallback');
      expect(status.textContent).toBe('Snapshot fallback');
      expect(badgeLabel(tile)).toBe('Snapshot');

      jest.advanceTimersByTime(29999);
      expect(image.getAttribute('src')).toBe(fallbackSrc);
      await jest.advanceTimersByTimeAsync(1);
      await Promise.resolve();
      expect(mockHls).toHaveBeenCalledTimes(2);
    });

    it('paints a still while the live stream is still negotiating', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();

      const warmup = pendingImage(tile);
      expect(warmup.getAttribute('src')).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);
      expect(tile.dataset.cameraPreviewHasFrame).toBe('false');

      warmup.onload();
      // Still waiting on the stream, but the tile has a picture and still says so honestly.
      expect(tile.dataset.cameraPreviewState).toBe('loading');
      expect(tile.dataset.cameraPreviewSource).toBe('image');
      expect(tile.dataset.cameraPreviewHasFrame).toBe('true');
      expect(activeImage(tile)).toBe(warmup);
      expect(status.textContent).toBe('Starting live stream...');
      expect(badgeLabel(tile)).toBe('Live');

      video.onloadeddata();
      expect(tile.dataset.cameraPreviewState).toBe('ready');
      expect(tile.dataset.cameraPreviewSource).toBe('video');
      expect(hasAnyImageSource(tile)).toBe(false);
    });

    it('does not let a late warmup still displace a running stream', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      const warmup = pendingImage(tile);

      video.onloadeddata();
      expect(tile.dataset.cameraPreviewSource).toBe('video');

      // Switching to the stream tears the buffer down, so a still that lands afterwards has
      // nothing left to display into.
      expect(warmup.onload).toBeNull();
      expect(warmup.hasAttribute('src')).toBe(false);
      expect(tile.dataset.cameraPreviewState).toBe('ready');
    });

    it('counts the playing stream as the tile frame, and drops it when the stream ends', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      expect(tile.dataset.cameraPreviewHasFrame).toBe('false');

      video.onloadeddata();
      // The scrim and the white caption are styled for a tile that has a picture; the video is one.
      expect(tile.dataset.cameraPreviewSource).toBe('video');
      expect(tile.dataset.cameraPreviewHasFrame).toBe('true');

      mockHlsEventHandlers.hlsError(null, { fatal: true });
      expect(tile.dataset.cameraPreviewSource).not.toBe('video');
      expect(tile.dataset.cameraPreviewHasFrame).toBe('false');
    });

    it('reuses the warmup still instead of refetching when the stream fails', async () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      const warmup = pendingImage(tile);
      const warmupSrc = warmup.getAttribute('src');
      warmup.onload();

      mockHlsEventHandlers.hlsError(null, { fatal: true });

      // No second request: the still from this attempt is seconds old and already on screen.
      expect(hasAnyImageSource(tile)).toBe(true);
      expect(activeImage(tile)).toBe(warmup);
      expect(warmup.getAttribute('src')).toBe(warmupSrc);
      expect(pendingImage(tile).hasAttribute('src')).toBe(false);
      expect(tile.dataset.cameraPreviewState).toBe('fallback');
      expect(status.textContent).toBe('Snapshot fallback');
      expect(badgeLabel(tile)).toBe('Snapshot');
    });

    it('widens the gap between live attempts while snapshots keep refreshing', async () => {
      const tile = createPreviewTile();

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(1);

      // First failure: the next live attempt is still one snapshot cycle away.
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(2);

      // Second failure: the cycle 30s later must refresh the snapshot without touching HLS.
      // MJPEG was ruled out on the first failure, so it is not probed again.
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      const secondFallback = pendingImage(tile);
      secondFallback.onload();
      const secondSrc = secondFallback.getAttribute('src');
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(2);
      const backedOffSrc = pendingImage(tile).getAttribute('src');
      expect(backedOffSrc).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);
      expect(backedOffSrc).not.toBe(secondSrc);

      // A minute after the second failure the live attempt is due again.
      pendingImage(tile).onload();
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(3);
    });

    it('drops the live backoff when the camera starts streaming again', async () => {
      const tile = createPreviewTile();
      mockState.STATES = {
        'camera.front_door': { ...sampleStates['camera.front_door'], state: 'idle' },
      };

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();
      expect(mockHls).toHaveBeenCalledTimes(2);

      // Backed off to a minute, so the next cycle would normally be a snapshot only.
      mockState.STATES['camera.front_door'].state = 'streaming';
      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(3);
    });

    it('ignores motion churn between idle and recording for the live backoff', async () => {
      const tile = createPreviewTile();
      mockState.STATES = {
        'camera.front_door': { ...sampleStates['camera.front_door'], state: 'idle' },
      };

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();
      expect(mockHls).toHaveBeenCalledTimes(2);

      // idle -> recording is routine motion activity, not evidence the stream now works.
      mockState.STATES['camera.front_door'].state = 'recording';
      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(2);
    });

    it('restarts the live retry ladder once the stream recovers', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();

      // The cycle 30s on is a backed-off snapshot; the live attempt lands 30s after that.
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(2);
      pendingImage(tile).onload();
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(3);
      video.onloadeddata();
      expect(tile.dataset.cameraPreviewState).toBe('ready');

      mockHlsEventHandlers.hlsError(null, { fatal: true });
      pendingImage(tile).onload();
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(4);
    });

    it('retains the MJPEG compatibility path when a non-Aarlo camera has no HLS URL', async () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');
      mockWebSocketRequest.mockResolvedValue({ success: false });

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();

      const image = pendingImage(tile);
      expect(image.getAttribute('src')).toMatch(
        /^ha:\/\/camera_stream\/camera\.front_door\?preview=\d+&t=\d+$/
      );
      expect(tile.dataset.cameraPreviewSource).toBe('image');
      markDecoded(image).onload();
      expect(tile.dataset.cameraPreviewState).toBe('ready');
      expect(status.textContent).toBe('Live now');
      expect(badgeLabel(tile)).toBe('Live');
    });

    it('stops calling a stalled MJPEG stream live once it drops', async () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');
      mockWebSocketRequest.mockResolvedValue({ success: false });

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      const stream = pendingImage(tile);
      markDecoded(stream).onload();
      expect(tile.dataset.cameraPreviewState).toBe('ready');
      expect(badgeLabel(tile)).toBe('Live');

      // The main process ends a stream that stops sending frames, which reaches the renderer as
      // an ordinary image error rather than a silent freeze.
      stream.onerror();

      expect(tile.dataset.cameraPreviewState).not.toBe('ready');
      expect(stream.hasAttribute('src')).toBe(false);
      const snapshot = pendingImage(tile);
      expect(snapshot.getAttribute('src')).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);
      snapshot.onload();
      expect(status.textContent).toBe('Snapshot fallback');
      expect(badgeLabel(tile)).toBe('Snapshot');
    });

    it('stops calling an MJPEG stream live when the camera ends it cleanly', async () => {
      const tile = createPreviewTile();
      mockWebSocketRequest.mockResolvedValue({ success: false });

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      const stream = pendingImage(tile);
      markDecoded(stream).onload();
      expect(tile.dataset.cameraPreviewState).toBe('ready');

      // A multipart stream fires load for its first picture and again only when it ends; no error
      // reports a connection that was closed properly.
      stream.onload();

      expect(tile.dataset.cameraPreviewState).not.toBe('ready');
      expect(stream.hasAttribute('src')).toBe(false);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('treats an empty MJPEG response as a failure and stops probing that camera', async () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');
      const entityId = 'camera.aarlo_doorbell_cam';
      mockState.STATES = {
        [entityId]: {
          ...sampleStates['camera.front_door'],
          entity_id: entityId,
          attributes: {
            ...sampleStates['camera.front_door'].attributes,
            brand: 'Arlo',
          },
        },
      };
      mockWebSocketRequest.mockResolvedValue({ success: false });

      camera.mountCameraPreview(tile, entityId, 'live');
      await flushLivePreviewStart();

      // Some integrations answer the stream endpoint with nothing at all, firing load rather
      // than error. A frame with no pixels is not a live stream.
      const probe = pendingImage(tile);
      expect(probe.getAttribute('src')).toMatch(/^ha:\/\/camera_stream\//);
      probe.onload();

      const snapshot = pendingImage(tile);
      expect(snapshot.getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.aarlo_doorbell_cam\?preview=\d+&t=\d+$/
      );
      expect(status.textContent).toBe('Loading snapshot...');
      snapshot.onload();
      expect(tile.dataset.cameraPreviewState).toBe('fallback');

      // The camera is remembered as MJPEG-incapable, so the next attempt skips the probe.
      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(pendingImage(tile).getAttribute('src')).toMatch(/^ha:\/\/camera\//);
    });

    it('falls back instead of waiting forever when HLS never produces a frame', async () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();

      jest.advanceTimersByTime(29999);
      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      expect(status.textContent).toBe('Starting live stream...');

      jest.advanceTimersByTime(1);
      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
      expect(status.textContent).toBe('Loading snapshot...');
    });

    it('gives a camera the full wait once, then gives up on the stream sooner', async () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();

      // A cloud camera can legitimately need 20s+, so the first attempt waits the full time.
      jest.advanceTimersByTime(29999);
      expect(status.textContent).toBe('Starting live stream...');
      jest.advanceTimersByTime(1);
      expect(status.textContent).toBe('Loading snapshot...');
      pendingImage(tile).onload();

      await jest.advanceTimersByTimeAsync(30000);
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(2);
      expect(status.textContent).toBe('Starting live stream...');

      // This camera has already failed once, so the tile stops claiming to be starting a stream
      // long before another 30 seconds have gone by.
      jest.advanceTimersByTime(9999);
      expect(status.textContent).toBe('Starting live stream...');
      jest.advanceTimersByTime(1);
      expect(status.textContent).toBe('Loading snapshot...');
      pendingImage(tile).onload();
      expect(tile.dataset.cameraPreviewState).toBe('fallback');
      expect(badgeLabel(tile)).toBe('Snapshot');
    });

    it('expands and collapses the exact preview visual without restarting HLS', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');
      const visual = tile.querySelector('.camera-tile-visual');
      const originalParent = visual.parentNode;
      mockState.CONFIG = getMockConfig();
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      video.onloadeddata();

      await camera.openCamera('camera.front_door', { sourceTile: tile });

      const expanded = document.querySelector('.camera-expanded-preview');
      expect(expanded).toBeTruthy();
      expect(expanded.getAttribute('role')).toBe('dialog');
      expect(expanded.dataset.cameraPreviewState).toBe('ready');
      expect(expanded.querySelector('.camera-expanded-preview-stage .camera-tile-visual')).toBe(
        visual
      );
      expect(expanded.querySelector('.camera-expanded-preview-stage video')).toBe(video);
      expect(expanded.querySelector('.camera-expanded-preview-status').textContent).toBe(
        'Live now'
      );
      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      expect(document.querySelector('.camera-modal')).toBeNull();

      expect(camera.mountCameraPreview(tile, 'camera.front_door', 'live')).toBe(true);
      expect(document.querySelector('.camera-expanded-preview')).toBe(expanded);
      expect(expanded.querySelector('.camera-expanded-preview-stage .camera-tile-visual')).toBe(
        visual
      );
      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();

      expanded.querySelector('.camera-expanded-preview-close').click();

      expect(document.querySelector('.camera-expanded-preview')).toBeNull();
      expect(visual.parentNode).toBe(originalParent);
      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      expect(visual.style.getPropertyValue('view-transition-name')).toBe('');
    });

    // The viewer's transition grows the picture out of its tile, and it can only capture an element
    // that has a box. Until the first frame the stylesheet lays the tile out without the stage's
    // box (the style element below stands in for that rule), and the viewer only faded in and out.
    // jsdom has no view transitions, so this one records what each state names.
    it.each([
      ['with no picture', false],
      ['showing a picture', true],
    ])('grows the viewer out of a camera tile %s, and back into it', async (_label, hasFrame) => {
      const style = document.createElement('style');
      style.textContent = `.camera-preview-tile:not([data-camera-preview-has-frame='true'])
        .camera-tile-visual { display: contents; }`;
      document.head.appendChild(style);
      const named = () =>
        Array.from(document.querySelectorAll('*')).filter(
          (element) =>
            element.style?.getPropertyValue('view-transition-name') ===
              'expanded-camera-preview-image' && getComputedStyle(element).display !== 'contents'
        );
      const states = [];
      document.startViewTransition = (update) => {
        const before = named();
        update();
        states.push({ before, after: named() });
        return { finished: Promise.resolve() };
      };

      try {
        const tile = createPreviewTile();
        tile.classList.add('camera-preview-tile');
        const visual = tile.querySelector('.camera-tile-visual');
        mockState.CONFIG = getMockConfig();
        mockState.STATES = {
          'camera.front_door': sampleStates['camera.front_door'],
        };
        camera.mountCameraPreview(tile, 'camera.front_door', 'live');
        await flushLivePreviewStart();
        if (hasFrame) tile.querySelector('.camera-tile-preview-video').onloadeddata();
        expect(tile.dataset.cameraPreviewHasFrame === 'true').toBe(hasFrame);
        const inTile = hasFrame ? visual : tile;

        await camera.openCamera('camera.front_door', { sourceTile: tile });
        expect(states).toEqual([{ before: [inTile], after: [visual] }]);

        document.querySelector('.camera-expanded-preview-close').click();
        expect(states[1]).toEqual({ before: [visual], after: [inTile] });
        await Promise.resolve();
        expect(tile.style.getPropertyValue('view-transition-name')).toBe('');
        expect(visual.style.getPropertyValue('view-transition-name')).toBe('');
      } finally {
        delete document.startViewTransition;
        style.remove();
      }
    });

    it('updates the expanded status and falls back when startup stalls', async () => {
      const tile = createPreviewTile();
      const buffers = Array.from(tile.querySelectorAll('.camera-tile-preview-image'));
      mockState.CONFIG = getMockConfig();
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      await camera.openCamera('camera.front_door', { sourceTile: tile });

      jest.advanceTimersByTime(30000);

      // The expanded stage reuses the tile's own buffers rather than cloning the media.
      const expanded = document.querySelector('.camera-expanded-preview');
      expect(expanded.querySelector('.camera-expanded-preview-stage img')).toBe(buffers[0]);
      expect(expanded.querySelector('.camera-expanded-preview-status').textContent).toBe(
        'Live unavailable — loading snapshot...'
      );
      const loadingBuffer = buffers.find((buffer) => buffer.hasAttribute('src'));
      expect(loadingBuffer.getAttribute('src')).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);
    });

    it('clears stale Aarlo activity and retries HLS from the expanded Reconnect action', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');
      const entityId = 'camera.aarlo_doorbell_cam';
      const aarloCamera = {
        ...sampleStates['camera.front_door'],
        entity_id: entityId,
        attributes: {
          ...sampleStates['camera.front_door'].attributes,
          friendly_name: 'Doorbell Cam',
          brand: 'Arlo',
        },
      };
      mockState.CONFIG = getMockConfig();
      mockState.STATES = { [entityId]: aarloCamera };
      mockWebSocketRequest.mockResolvedValueOnce({ success: false }).mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.mountCameraPreview(tile, entityId, 'live');
      await flushLivePreviewStart();
      // No stream URL, so MJPEG is probed once; jsdom decodes it to zero pixels, which the
      // preview treats as an empty response and drops to stills.
      pendingImage(tile).onload();
      pendingImage(tile).onload();
      await camera.openCamera(entityId, { sourceTile: tile });

      const expanded = document.querySelector('.camera-expanded-preview');
      const reconnect = expanded.querySelector('.camera-expanded-preview-reconnect');
      expect(expanded.dataset.cameraPreviewState).toBe('fallback');
      const reconnectPromise = reconnect.onclick(new MouseEvent('click', { bubbles: true }));

      expect(mockWebSocketCallService).toHaveBeenCalledWith('aarlo', 'camera_stop_activity', {
        entity_id: entityId,
      });
      expect(reconnect.disabled).toBe(true);
      expect(reconnect.textContent).toBe('Reconnecting...');
      expect(expanded.querySelector('.camera-expanded-preview-status').textContent).toBe(
        'Reconnecting live stream...'
      );

      await mockWebSocketCallService.mock.results[0].value;
      await Promise.resolve();
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(749);
      expect(mockHls).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await reconnectPromise;
      await jest.advanceTimersByTimeAsync(1);
      await flushLivePreviewStart();

      expect(mockHls).toHaveBeenCalledTimes(1);
      expect(mockHlsInstance.loadSource).toHaveBeenCalledWith(
        'ha://hls/api/hls/master_playlist.m3u8'
      );
      video.onloadeddata();
      expect(expanded.dataset.cameraPreviewState).toBe('ready');
      expect(expanded.dataset.cameraPreviewSource).toBe('video');
      expect(expanded.querySelector('.camera-expanded-preview-status').textContent).toBe(
        'Live now'
      );
      expect(reconnect.disabled).toBe(false);
      expect(reconnect.textContent).toBe('Reconnect');
    });

    it('still retries HLS when clearing stale Aarlo activity reports an error', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');
      const entityId = 'camera.aarlo_doorbell_cam';
      const aarloCamera = {
        ...sampleStates['camera.front_door'],
        entity_id: entityId,
        attributes: {
          ...sampleStates['camera.front_door'].attributes,
          brand: 'Arlo',
        },
      };
      mockState.CONFIG = getMockConfig();
      mockState.STATES = { [entityId]: aarloCamera };

      camera.mountCameraPreview(tile, entityId, 'live');
      await flushLivePreviewStart();
      video.onloadeddata();
      await camera.openCamera(entityId, { sourceTile: tile });
      mockWebSocketCallService.mockRejectedValueOnce(new Error('Service unavailable'));

      const reconnect = document.querySelector('.camera-expanded-preview-reconnect');
      const reconnectPromise = reconnect.onclick(new MouseEvent('click', { bubbles: true }));
      await mockWebSocketCallService.mock.results[0].value.catch(() => {});
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(750);
      await reconnectPromise;
      await jest.advanceTimersByTimeAsync(1);
      await flushLivePreviewStart();

      expect(mockConsoleWarn).toHaveBeenCalledWith(
        'Failed to clear stale Aarlo camera activity:',
        'Service unavailable'
      );
      expect(mockHls).toHaveBeenCalledTimes(2);
    });

    it('waits for an Aarlo camera to return to idle before restarting HLS', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');
      const entityId = 'camera.aarlo_doorbell_cam';
      const aarloCamera = {
        ...sampleStates['camera.front_door'],
        entity_id: entityId,
        state: 'streaming',
        attributes: {
          ...sampleStates['camera.front_door'].attributes,
          brand: 'Arlo',
        },
      };
      mockState.STATES = { [entityId]: aarloCamera };

      camera.mountCameraPreview(tile, entityId, 'live');
      await flushLivePreviewStart();
      video.onloadeddata();
      await camera.openCamera(entityId, { sourceTile: tile });

      const reconnect = document.querySelector('.camera-expanded-preview-reconnect');
      const reconnectPromise = reconnect.onclick(new MouseEvent('click', { bubbles: true }));
      await mockWebSocketCallService.mock.results[0].value;
      await Promise.resolve();
      expect(jest.getTimerCount()).toBe(1);

      await jest.advanceTimersByTimeAsync(249);
      expect(mockHls).toHaveBeenCalledTimes(1);
      mockState.STATES[entityId].state = 'idle';
      await jest.advanceTimersByTimeAsync(1);
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(499);
      expect(mockHls).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await reconnectPromise;
      await jest.advanceTimersByTimeAsync(1);
      await flushLivePreviewStart();

      expect(mockHls).toHaveBeenCalledTimes(2);
      expect(mockHlsInstance.loadSource).toHaveBeenLastCalledWith(
        'ha://hls/api/hls/master_playlist.m3u8'
      );
    });

    it('returns the shared preview to its tile when Escape closes the expanded view', async () => {
      const tile = createPreviewTile();
      const visual = tile.querySelector('.camera-tile-visual');
      mockState.CONFIG = getMockConfig();
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };

      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      const image = pendingImage(tile);
      image.onload();
      await camera.openCamera('camera.front_door', { sourceTile: tile });

      expect(visual.getAttribute('aria-hidden')).toBeNull();
      expect(image.getAttribute('alt')).toBe('Front Door Camera preview');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      expect(document.querySelector('.camera-expanded-preview')).toBeNull();
      expect(visual.parentNode).toBe(tile);
      expect(image.parentNode).toBe(visual);
      expect(image.hasAttribute('src')).toBe(true);
      expect(image.getAttribute('alt')).toBe('');
    });

    it('shows the preview status in the current language when the expanded view opens', async () => {
      const i18n = require('../../src/i18n.js');
      const tile = createPreviewTile();
      mockState.CONFIG = getMockConfig();
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };
      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      pendingImage(tile).onerror();
      try {
        // The language changes after the status was set.
        i18n.setLocaleBootstrap({
          activeLocale: 'de',
          messages: { 'Preview unavailable': 'Vorschau nicht verfügbar' },
        });
        await camera.openCamera('camera.front_door', { sourceTile: tile });
        expect(document.querySelector('.camera-expanded-preview-status').textContent).toBe(
          'Vorschau nicht verfügbar'
        );
      } finally {
        document.querySelector('.camera-expanded-preview-close')?.click();
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    it('closes the expanded view, not the dialog under it, on Escape with focus on the page', async () => {
      const dialogs = jest.requireActual('../../src/dialogs.js');
      const settings = document.createElement('div');
      settings.className = 'modal';
      settings.innerHTML = '<div class="modal-content"><button>Save</button></div>';
      document.body.appendChild(settings);
      const settingsEscape = jest.fn();
      dialogs.openDialog(settings, { initialFocus: false, dismiss: settingsEscape });

      const tile = createPreviewTile();
      mockState.CONFIG = getMockConfig();
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };
      camera.mountCameraPreview(tile, 'camera.front_door', '10s');
      jest.advanceTimersByTime(0);
      pendingImage(tile).onload();
      await camera.openCamera('camera.front_door', { sourceTile: tile });
      const preview = document.querySelector('.camera-expanded-preview');
      expect(preview).toBeTruthy();

      // Tab with focus on the page comes back into the preview rather than Settings.
      document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      jest.advanceTimersByTime(0);
      expect(preview.contains(document.activeElement)).toBe(true);

      document.activeElement.blur();
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
      expect(document.querySelector('.camera-expanded-preview')).toBeNull();
      expect(settingsEscape).not.toHaveBeenCalled();

      // Focus went back to the tile; from the page, the next Escape is for Settings.
      document.activeElement.blur();
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
      expect(settingsEscape).toHaveBeenCalledTimes(1);
      dialogs.releaseFocusTrap(settings);
      settings.remove();
    });

    it('removes an expanded preview and its pending request when the tile is disposed', async () => {
      const tile = createPreviewTile();
      mockState.CONFIG = getMockConfig();
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      jest.advanceTimersByTime(0);
      await camera.openCamera('camera.front_door', { sourceTile: tile });
      expect(document.querySelector('.camera-expanded-preview')).toBeTruthy();

      expect(camera.disposeCameraPreview(tile)).toBe(true);

      expect(document.querySelector('.camera-expanded-preview')).toBeNull();
      expect(hasAnyImageSource(tile)).toBe(false);
      jest.advanceTimersByTime(60000);
      expect(hasAnyImageSource(tile)).toBe(false);
    });

    it('times out a stalled snapshot request and backs off before retrying', () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', '5s');
      jest.advanceTimersByTime(0);
      expect(hasAnyImageSource(tile)).toBe(true);

      jest.advanceTimersByTime(20000);
      expect(hasAnyImageSource(tile)).toBe(false);
      expect(tile.dataset.cameraPreviewState).toBe('error');
      expect(status.textContent).toBe('Preview unavailable');

      jest.advanceTimersByTime(29999);
      expect(hasAnyImageSource(tile)).toBe(false);
      jest.advanceTimersByTime(1);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('suspends the tile stream while the full camera viewer is open', async () => {
      const tile = createPreviewTile();
      const image = tile.querySelector('.camera-tile-preview-image');
      const video = tile.querySelector('.camera-tile-preview-video');
      mockState.CONFIG = getMockConfig();
      mockState.STATES = {
        'camera.front_door': sampleStates['camera.front_door'],
      };

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();
      video.onloadeddata();
      expect(tile.dataset.cameraPreviewSource).toBe('video');

      await camera.openCamera('camera.front_door');
      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(tile.dataset.cameraPreviewState).toBe('paused');

      document.querySelector('.camera-modal .close-btn').click();
      camera.refreshCameraPreview('camera.front_door', { force: true });
      await flushLivePreviewStart();
      expect(mockHls).toHaveBeenCalledTimes(2);
      expect(mockHlsInstance.loadSource).toHaveBeenLastCalledWith(
        'ha://hls/api/hls/master_playlist.m3u8'
      );
      expect(image.hasAttribute('src')).toBe(false);
    });

    it('backs off failed snapshots for at least thirty seconds', () => {
      const tile = createPreviewTile();
      const status = tile.querySelector('.camera-tile-preview-status');

      camera.mountCameraPreview(tile, 'camera.front_door', '5s');
      jest.advanceTimersByTime(0);
      pendingImage(tile).onerror();

      // Nothing has loaded yet, so there is no frame worth keeping on screen.
      expect(hasAnyImageSource(tile)).toBe(false);
      expect(tile.dataset.cameraPreviewState).toBe('error');
      expect(status.textContent).toBe('Preview unavailable');
      jest.advanceTimersByTime(29999);
      expect(hasAnyImageSource(tile)).toBe(false);
      jest.advanceTimersByTime(1);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('pauses refreshes while the document is hidden and resumes on visibility', () => {
      const tile = createPreviewTile();

      camera.mountCameraPreview(tile, 'camera.front_door', '5s');
      jest.advanceTimersByTime(0);
      const loadedBuffer = pendingImage(tile);
      loadedBuffer.onload();
      const firstSrc = loadedBuffer.getAttribute('src');

      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(30000);
      expect(pendingImage(tile).hasAttribute('src')).toBe(false);
      expect(loadedBuffer.getAttribute('src')).toBe(firstSrc);

      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(0);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('does not request snapshots when mounted while hidden', () => {
      visibilityState = 'hidden';
      const tile = createPreviewTile();

      camera.mountCameraPreview(tile, 'camera.front_door', '5s');
      jest.advanceTimersByTime(60000);
      expect(hasAnyImageSource(tile)).toBe(false);

      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      jest.advanceTimersByTime(0);
      expect(pendingImage(tile).getAttribute('src')).toMatch(
        /^ha:\/\/camera\/camera\.front_door\?/
      );
    });

    it('cleans up pending refreshes when a tile is disposed', () => {
      const tile = createPreviewTile();

      camera.mountCameraPreview(tile, 'camera.front_door', '5s');
      jest.advanceTimersByTime(0);
      pendingImage(tile).onload();

      expect(camera.disposeCameraPreview(tile)).toBe(true);
      expect(hasAnyImageSource(tile)).toBe(false);
      jest.advanceTimersByTime(30000);
      expect(hasAnyImageSource(tile)).toBe(false);
      expect(camera.disposeCameraPreview(tile)).toBe(false);
    });
  });

  describe('getHlsStreamUrl', () => {
    beforeEach(() => {
      mockState.CONFIG = getMockConfig();
    });

    it('should request HLS stream URL from WebSocket', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      await camera.getHlsStreamUrl('camera.front_door');

      expect(mockWebSocketRequest).toHaveBeenCalledWith({
        type: 'camera/stream',
        entity_id: 'camera.front_door',
        format: 'hls',
      });
    });

    it('should return proxied ha://hls URL on success', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      const result = await camera.getHlsStreamUrl('camera.front_door');

      expect(result).toBe('ha://hls/api/hls/master_playlist.m3u8');
    });

    it('should handle string result for backward compatibility', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: '/api/hls/master_playlist.m3u8',
      });

      const result = await camera.getHlsStreamUrl('camera.front_door');

      expect(result).toBe('ha://hls/api/hls/master_playlist.m3u8');
    });

    it('should convert relative URL to absolute using CONFIG.homeAssistant.url', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8?token=abc' },
      });

      const result = await camera.getHlsStreamUrl('camera.front_door');

      expect(result).toBe('ha://hls/api/hls/master_playlist.m3u8?token=abc');
    });

    it('should return null on WebSocket error', async () => {
      mockWebSocketRequest.mockRejectedValue(new Error('Connection failed'));

      const result = await camera.getHlsStreamUrl('camera.front_door');

      expect(result).toBeNull();
    });

    it('should return null when result.success is false', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: false,
      });

      const result = await camera.getHlsStreamUrl('camera.front_door');

      expect(result).toBeNull();
    });

    it('should log warning on failure', async () => {
      mockWebSocketRequest.mockRejectedValue(new Error('Stream unavailable'));

      await camera.getHlsStreamUrl('camera.front_door');

      // The entity has to be named or a multi-camera log cannot be read.
      expect(mockConsoleWarn).toHaveBeenCalledWith(
        'Camera stream request failed (camera.front_door):',
        'Stream unavailable'
      );
    });
  });

  describe('openCamera - Modal Creation', () => {
    const utils = require('../../src/utils.js');
    let originalGetEntityDisplayName;
    let originalEscapeHtml;
    let dateNowSpy;

    beforeEach(() => {
      mockState.CONFIG = getMockConfig();
      mockState.STATES = sampleStates;

      // Mock Date.now() for snapshot URLs
      dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(1234567890);

      // Save original mock implementations
      originalGetEntityDisplayName = utils.getEntityDisplayName.getMockImplementation();
      originalEscapeHtml = utils.escapeHtml.getMockImplementation();
    });

    afterEach(() => {
      // Clean up any modals created during tests
      document.querySelectorAll('.camera-modal').forEach((modal) => modal.remove());

      // Restore Date.now spy
      if (dateNowSpy) {
        dateNowSpy.mockRestore();
      }

      // Restore original mock implementations
      if (originalGetEntityDisplayName) {
        utils.getEntityDisplayName.mockImplementation(originalGetEntityDisplayName);
      }
      if (originalEscapeHtml) {
        utils.escapeHtml.mockImplementation(originalEscapeHtml);
      }
    });

    it('should create modal element and append to document.body', () => {
      camera.openCamera('camera.front_door');

      const modal = document.querySelector('.camera-modal');
      expect(modal).toBeTruthy();
      expect(document.body.contains(modal)).toBe(true);
    });

    it('should display camera name and info', () => {
      camera.openCamera('camera.front_door');

      const modal = document.querySelector('.camera-modal');
      const header = modal.querySelector('.modal-header h2');
      expect(header.textContent).toBe('Front Door Camera');
    });

    it('should create Snapshot and Live buttons', () => {
      camera.openCamera('camera.front_door');

      const snapshotBtn = document.querySelector('#snapshot-btn');
      const liveBtn = document.querySelector('#live-btn');

      expect(snapshotBtn).toBeTruthy();
      expect(snapshotBtn.textContent).toBe('Snapshot');
      expect(liveBtn).toBeTruthy();
      expect(liveBtn.textContent).toBe('Live');
    });

    it('should load initial snapshot on open', () => {
      camera.openCamera('camera.front_door');

      const img = document.querySelector('.camera-img');
      expect(img.src).toBe('ha://camera/camera.front_door?t=1234567890');
    });

    it('closes on Escape and restores focus to the opener', async () => {
      const opener = document.createElement('button');
      document.body.appendChild(opener);
      opener.focus();

      await camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      expect(modal.getAttribute('role')).toBe('dialog');
      expect(modal.getAttribute('aria-modal')).toBe('true');
      // Focus starts on the mode that is showing, the pressed segment, and not on Close.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.activeElement).toBe(modal.querySelector('#snapshot-btn'));

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      expect(document.querySelector('.camera-modal')).toBeNull();
      expect(document.activeElement).toBe(opener);
    });

    it('keeps Tab inside the viewer, wrapping from Live to Close and back', async () => {
      await camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      const close = modal.querySelector('.close-btn');
      const live = modal.querySelector('#live-btn');
      const tab = (target, shiftKey = false) => {
        const event = new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey,
          bubbles: true,
          cancelable: true,
        });
        target.dispatchEvent(event);
        return event;
      };

      live.focus();
      expect(tab(live).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(close);
      expect(tab(close, true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(live);
    });

    it('reports a failed snapshot instead of leaving a broken image', async () => {
      await camera.openCamera('camera.front_door');
      const img = document.querySelector('.camera-modal .camera-stream');

      expect(img.getAttribute('src')).toMatch(/^ha:\/\/camera\/camera\.front_door\?/);
      img.onerror();

      // Said in the viewer itself; a toast would outlive the dialog it describes.
      expect(document.getElementById('camera-viewer-message').hidden).toBe(false);
      expect(document.getElementById('camera-loading').classList.contains('show')).toBe(false);
    });

    it('says what is loading: the snapshot the viewer opens on, then the stream Live starts', async () => {
      await camera.openCamera('camera.front_door');
      const loading = document.getElementById('camera-loading');
      const label = () => document.getElementById('camera-loading-text').textContent;

      // The viewer opens on a snapshot; nobody has asked for a stream yet.
      expect(loading.classList.contains('show')).toBe(true);
      expect(label()).toBe('Loading snapshot...');
      document.querySelector('.camera-modal .camera-stream').onload();
      expect(loading.classList.contains('show')).toBe(false);

      document.getElementById('live-btn').click();
      expect(loading.classList.contains('show')).toBe(true);
      expect(label()).toBe('Starting live stream...');
      expect(loading.textContent).not.toContain('Loading live stream');

      // Snapshot again: the label follows the mode, it does not stay on the last one.
      document.getElementById('snapshot-btn').click();
      expect(label()).toBe('Loading snapshot...');
    });

    it('should close modal when close button clicked', () => {
      camera.openCamera('camera.front_door');

      const closeBtn = document.querySelector('.close-btn');
      closeBtn.click();

      const modal = document.querySelector('.camera-modal');
      expect(modal).toBeNull();
    });

    it('should close modal when clicking outside', () => {
      camera.openCamera('camera.front_door');

      const modal = document.querySelector('.camera-modal');

      // Simulate click on modal background
      const clickEvent = new MouseEvent('click', { bubbles: true });
      Object.defineProperty(clickEvent, 'target', { value: modal, writable: false });
      modal.dispatchEvent(clickEvent);

      // Modal should be removed
      expect(document.querySelector('.camera-modal')).toBeNull();
    });

    it('should not close modal when clicking inside content', () => {
      camera.openCamera('camera.front_door');

      const modal = document.querySelector('.camera-modal');
      const content = modal.querySelector('.modal-content');

      // Simulate click on content area
      const clickEvent = new MouseEvent('click', { bubbles: true });
      Object.defineProperty(clickEvent, 'target', { value: content, writable: false });
      modal.dispatchEvent(clickEvent);

      // Modal should still exist
      expect(document.querySelector('.camera-modal')).toBeTruthy();
    });

    it('should handle missing CONFIG error', () => {
      mockState.CONFIG = null;

      camera.openCamera('camera.front_door');

      expect(mockConsoleError).toHaveBeenCalledWith('Home Assistant not configured');
      expect(document.querySelector('.camera-modal')).toBeNull();
    });

    it('should handle missing camera entity error', () => {
      camera.openCamera('camera.nonexistent');

      expect(mockConsoleError).toHaveBeenCalledWith('Camera not found:', 'camera.nonexistent');
      expect(document.querySelector('.camera-modal')).toBeNull();
    });

    it('should load snapshot when Snapshot button clicked', () => {
      camera.openCamera('camera.front_door');

      const img = document.querySelector('.camera-img');
      img.src = ''; // Reset src

      const snapshotBtn = document.querySelector('#snapshot-btn');
      snapshotBtn.click();

      expect(img.src).toBe('ha://camera/camera.front_door?t=1234567890');
    });

    it('marks the mode on screen as pressed, and keeps both labels where they are', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: false, // Make HLS fail to avoid complexity
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      const snapshotBtn = document.querySelector('#snapshot-btn');
      expect(snapshotBtn.getAttribute('aria-pressed')).toBe('true');
      expect(liveBtn.getAttribute('aria-pressed')).toBe('false');

      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(liveBtn.getAttribute('aria-pressed')).toBe('true');
      expect(snapshotBtn.getAttribute('aria-pressed')).toBe('false');
      // The pressed one is drawn as selected; the label does not change width under the pointer.
      expect(liveBtn.classList.contains('btn-primary')).toBe(true);
      expect(snapshotBtn.classList.contains('btn-primary')).toBe(false);
      expect(liveBtn.textContent).toBe('Live');
    });

    it('goes back to Snapshot when Snapshot is pressed while the stream runs', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: false,
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');

      // Start live
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Stop live
      await document.querySelector('#snapshot-btn').click();

      expect(liveBtn.getAttribute('aria-pressed')).toBe('false');
      expect(document.querySelector('#snapshot-btn').getAttribute('aria-pressed')).toBe('true');
      expect(document.querySelector('.camera-img').getAttribute('src')).toContain('ha://camera/');
    });

    it('does nothing when the pressed Live button is pressed again', async () => {
      mockWebSocketRequest.mockResolvedValue({ success: false });
      camera.openCamera('camera.front_door');
      const liveBtn = document.querySelector('#live-btn');
      const img = document.querySelector('.camera-img');
      liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const streamUrl = img.getAttribute('src');
      expect(streamUrl).toContain('ha://camera_stream/');

      // In a segmented control the pressed segment is not a switch.
      liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(liveBtn.getAttribute('aria-pressed')).toBe('true');
      expect(img.getAttribute('src')).toBe(streamUrl);
      expect(mockWebSocketRequest).toHaveBeenCalledTimes(1);
    });

    it('should show camera status and, once a picture is up, when it was taken', () => {
      camera.openCamera('camera.front_door');

      const modal = document.querySelector('.camera-modal');
      const cameraInfo = modal.querySelector('.camera-info');

      // A readable state label, not the raw "idle", and no time until there is a picture to date.
      expect(cameraInfo.querySelector('.camera-info-state').textContent).toMatch(/^[A-Z]/);
      expect(cameraInfo.querySelector('.camera-info-updated').textContent).toBe('');
      modal.querySelector('.camera-img').onload();
      expect(cameraInfo.querySelector('.camera-info-updated').textContent).toMatch(/^Updated /);
    });

    it.each([
      ['12-hour', /\b(?:[1-9]|1[0-2]):\d{2}\s?[AP]M/i],
      ['24-hour', /\b(?:[01]\d|2[0-3]):\d{2}\b(?!\s?[AP]M)/i],
    ])('writes when the frame was updated in the %s time format', (timeFormat, pattern) => {
      const packageState = require('../../packages/widget-renderer/src/state.js');
      jest.useFakeTimers({ now: new Date(2026, 6, 17, 9, 5) });
      try {
        packageState.setConfig({ ui: { timeFormat } });
        camera.openCamera('camera.front_door');
        document.querySelector('.camera-modal .camera-img').onload();
        const text = document.querySelector('.camera-modal .camera-info-updated').textContent;
        expect(text).toMatch(pattern);
      } finally {
        packageState.setConfig({ ui: {} });
        jest.useRealTimers();
      }
    });

    it('shows a message in the viewer instead of a broken image when a frame fails', async () => {
      await camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      const img = modal.querySelector('.camera-stream');
      const message = modal.querySelector('#camera-viewer-message');
      expect(message.hidden).toBe(true);

      img.onerror();
      expect(message.hidden).toBe(false);
      expect(img.classList.contains('camera-img-failed')).toBe(true);
      // No picture, so no time: the camera's own last update would date a picture nobody can see.
      expect(modal.querySelector('.camera-info-updated').textContent).toBe('');

      img.onload();
      expect(message.hidden).toBe(true);
      expect(modal.querySelector('.camera-info-updated').textContent).toMatch(/^Updated /);
    });

    it('clears a failed-frame message when Live is started', async () => {
      await camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      const img = modal.querySelector('.camera-stream');
      const message = modal.querySelector('#camera-viewer-message');

      img.onerror();
      expect(message.hidden).toBe(false);

      modal.querySelector('#live-btn').click();
      expect(message.hidden).toBe(true);
      expect(img.classList.contains('camera-img-failed')).toBe(false);
    });

    it('names the streaming camera state in the active language', () => {
      const i18n = require('../../src/i18n.js');
      try {
        i18n.setLocaleBootstrap({ activeLocale: 'de', messages: { Streaming: 'Überträgt' } });
        mockState.STATES['camera.front_door'].state = 'streaming';
        camera.openCamera('camera.front_door');
        const info = document.querySelector('.camera-modal .camera-info');
        expect(info.textContent).toContain('Überträgt');
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });
  });

  describe('openCamera - HLS Integration', () => {
    let dateNowSpy;

    beforeEach(() => {
      mockState.CONFIG = getMockConfig();
      mockState.STATES = sampleStates;

      // Mock Date.now() for snapshot URLs
      dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(1234567890);
    });

    afterEach(() => {
      document.querySelectorAll('.camera-modal').forEach((modal) => modal.remove());

      // Restore Date.now spy
      if (dateNowSpy) {
        dateNowSpy.mockRestore();
      }
    });

    it('should attempt HLS stream when Live button clicked', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.openCamera('camera.front_door');

      // Verify modal was created
      const modal = document.querySelector('.camera-modal');
      expect(modal).toBeTruthy();

      const liveBtn = document.querySelector('#live-btn');
      expect(liveBtn).toBeTruthy();
      await liveBtn.click();

      // Wait for async operations
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockWebSocketRequest).toHaveBeenCalledWith({
        type: 'camera/stream',
        entity_id: 'camera.front_door',
        format: 'hls',
      });
    });

    it('should create video element for HLS', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const video = document.querySelector('video.camera-video');
      expect(video).toBeTruthy();
    });

    it('should initialize HLS with correct configuration', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // No worker: the page's Content-Security-Policy refuses the blob: worker hls.js would start.
      expect(mockHls).toHaveBeenCalledWith({
        enableWorker: false,
        lowLatencyMode: true,
        backBufferLength: 90,
      });
    });

    it('should leave the size of the live video to the stylesheet', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // An inline height of "auto" beats the viewer's 100% and lets a 4:3 or portrait feed grow
      // taller than the 16:9 frame, which then crops it.
      const video = document.querySelector('video.camera-video');
      expect(video.style.height).toBe('');
      expect(video.style.width).toBe('');
    });

    it('should set video attributes correctly', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const video = document.querySelector('video.camera-video');
      expect(video.muted).toBe(true);
      expect(video.playsInline).toBe(true);
      expect(video.autoplay).toBe(true);
      expect(video.controls).toBe(false);
    });

    it('should show video and hide img once the stream has a frame', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const video = document.querySelector('video.camera-video');
      const img = document.querySelector('.camera-img');

      expect(video.style.display).toBe('block');
      video.dispatchEvent(new Event('playing'));
      expect(img.style.display).toBe('none');
    });

    it('should fallback to MJPEG if HLS not available', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: false,
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const img = document.querySelector('.camera-img');
      expect(img.src).toBe('ha://camera_stream/camera.front_door?t=1234567890');
      expect(img.style.display).toBe('block');
    });

    it('should handle Safari native HLS support', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      // Mock HLS.js not supported but video.canPlayType returns true (Safari)
      mockHls.isSupported.mockReturnValue(false);

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Create video element with canPlayType mock
      const video = document.querySelector('video.camera-video');
      if (video) {
        video.canPlayType = jest.fn(() => 'maybe');
      }

      // Since we're testing after the fact, just verify the video element was created
      expect(video).toBeTruthy();
    });

    it('should destroy HLS when modal is closed', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });

      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      await liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Close modal
      const closeBtn = document.querySelector('.close-btn');
      closeBtn.click();

      // HLS should be stopped
      expect(mockState.ACTIVE_HLS.size).toBe(0);
    });

    it('should replace an MJPEG live source with a finite snapshot when stopped', async () => {
      mockWebSocketRequest.mockResolvedValue({ success: false });
      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const img = document.querySelector('.camera-img');
      expect(img.getAttribute('src')).toContain('ha://camera_stream/');

      document.querySelector('#snapshot-btn').click();

      expect(img.getAttribute('src')).toBe('ha://camera/camera.front_door?t=1234567890');
      expect(img.getAttribute('src')).not.toContain('camera_stream');
      expect(liveBtn.textContent).toBe('Live');
    });

    it('should pause and clear a native HLS source when stopped', async () => {
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });
      mockHls.isSupported.mockReturnValue(false);
      const canPlayTypeSpy = jest
        .spyOn(HTMLMediaElement.prototype, 'canPlayType')
        .mockReturnValue('maybe');
      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      liveBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const video = document.querySelector('video.camera-video');
      expect(video.hasAttribute('src')).toBe(true);

      mediaPauseSpy.mockClear();
      document.querySelector('#snapshot-btn').click();

      expect(video.hasAttribute('src')).toBe(false);
      expect(video.style.display).toBe('none');
      expect(mediaPauseSpy).toHaveBeenCalled();
      canPlayTypeSpy.mockRestore();
    });

    it('should not attach a stream after the modal closes during startup', async () => {
      let resolveStreamRequest;
      mockWebSocketRequest.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveStreamRequest = resolve;
          })
      );
      camera.openCamera('camera.front_door');

      document.querySelector('#live-btn').click();
      await Promise.resolve();
      document.querySelector('.close-btn').click();
      resolveStreamRequest({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(document.querySelector('.camera-modal')).toBeNull();
      expect(mockHls).not.toHaveBeenCalled();
      expect(mockState.ACTIVE_HLS.size).toBe(0);
    });

    it('should treat Snapshot pressed during startup as cancellation, and Live pressed again as nothing', async () => {
      let resolveStreamRequest;
      mockWebSocketRequest.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveStreamRequest = resolve;
          })
      );
      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      liveBtn.click();
      liveBtn.click();
      document.querySelector('#snapshot-btn').click();
      resolveStreamRequest({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockWebSocketRequest).toHaveBeenCalledTimes(1);
      expect(mockHls).not.toHaveBeenCalled();
      expect(document.querySelector('.camera-img').getAttribute('src')).toBe(
        'ha://camera/camera.front_door?t=1234567890'
      );
      expect(liveBtn.textContent).toBe('Live');
    });

    it('should not report an intentional startup cancellation as a viewer failure', async () => {
      const { showToast } = require('../../src/dialogs.js');
      let rejectStreamRequest;
      mockWebSocketRequest.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            rejectStreamRequest = reject;
          })
      );
      camera.openCamera('camera.front_door');

      const liveBtn = document.querySelector('#live-btn');
      liveBtn.click();
      await Promise.resolve();
      document.querySelector('#snapshot-btn').click();
      rejectStreamRequest(new Error('request cancelled'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(document.querySelector('.camera-img').getAttribute('src')).toBe(
        'ha://camera/camera.front_door?t=1234567890'
      );
      expect(showToast).not.toHaveBeenCalledWith('Failed to open camera viewer', 'error', 2500);
      expect(liveBtn.textContent).toBe('Live');
    });

    it('should destroy a partially initialized HLS instance when attachment throws', async () => {
      const { showToast } = require('../../src/dialogs.js');
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });
      mockHlsInstance.attachMedia.mockImplementationOnce(() => {
        throw new Error('attach failed');
      });
      camera.openCamera('camera.front_door');

      document.querySelector('#live-btn').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(mockState.ACTIVE_HLS.size).toBe(0);
      expect(document.querySelector('.camera-img').getAttribute('src')).toBe(
        'ha://camera/camera.front_door?t=1234567890'
      );
      expect(showToast).toHaveBeenCalledWith('Failed to open camera viewer', 'error', 2500);
    });
  });

  describe('openCamera - the live viewer', () => {
    const settle = async () => {
      await jest.advanceTimersByTimeAsync(0);
      for (let attempt = 0; attempt < 8; attempt += 1) await Promise.resolve();
    };
    let visibilityState;

    beforeEach(() => {
      mockState.CONFIG = getMockConfig();
      mockState.STATES = sampleStates;
      visibilityState = 'visible';
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibilityState,
      });
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-07-17T12:00:00.000Z'));
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });
    });

    afterEach(() => {
      document.querySelectorAll('.camera-modal').forEach((modal) => modal.remove());
      jest.useRealTimers();
    });

    // jsdom's video has no clock; a playing stream's moves forward.
    const setVideoTime = (video, currentTime) => {
      Object.defineProperty(video, 'currentTime', { configurable: true, value: currentTime });
    };

    // Opens the viewer, lets the snapshot arrive, and presses Live.
    const openAndGoLive = async () => {
      camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      const img = modal.querySelector('.camera-img');
      img.onload();
      expect(modal.querySelector('#camera-loading').classList.contains('show')).toBe(false);
      modal.querySelector('#live-btn').click();
      await settle();
      return {
        modal,
        img,
        video: modal.querySelector('video.camera-video'),
        spinner: modal.querySelector('#camera-loading'),
        message: modal.querySelector('#camera-viewer-message'),
      };
    };

    it('keeps the spinner and the snapshot up until the stream plays a frame', async () => {
      const { img, video, spinner } = await openAndGoLive();

      // The player is attached, but attaching it is not a picture.
      expect(mockHlsInstance.attachMedia).toHaveBeenCalledWith(video);
      expect(spinner.classList.contains('show')).toBe(true);
      expect(img.hasAttribute('src')).toBe(true);
      expect(img.getAttribute('src')).toContain('ha://camera/');
      expect(img.style.display).toBe('block');

      video.dispatchEvent(new Event('playing'));

      expect(spinner.classList.contains('show')).toBe(false);
      expect(img.style.display).toBe('none');
      expect(img.hasAttribute('src')).toBe(false);
    });

    it('takes loadeddata as the first frame too, and only once', async () => {
      const { video, spinner } = await openAndGoLive();

      video.dispatchEvent(new Event('loadeddata'));
      expect(spinner.classList.contains('show')).toBe(false);
      video.dispatchEvent(new Event('playing'));
      expect(spinner.classList.contains('show')).toBe(false);
      // A minute of a stream that keeps playing: the start-up timer is not left to fire on it.
      for (let second = 5; second <= 60; second += 5) {
        setVideoTime(video, second);
        await jest.advanceTimersByTimeAsync(5000);
      }
      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
    });

    describe('a stream that stops after it started', () => {
      const playFirstFrame = async () => {
        const opened = await openAndGoLive();
        setVideoTime(opened.video, 10);
        opened.video.dispatchEvent(new Event('playing'));
        expect(opened.modal.querySelector('.camera-info-updated').textContent).toBe('Live now');
        return opened;
      };

      it('gives up on a picture that stands still for fifteen seconds and tries MJPEG', async () => {
        const { modal, img, video, spinner } = await playFirstFrame();

        await jest.advanceTimersByTimeAsync(10000);
        expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(5000);

        expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
        expect(img.getAttribute('src')).toContain('ha://camera_stream/');
        expect(video.style.display).toBe('none');
        // The frozen picture is not called live while the MJPEG stream connects.
        expect(modal.querySelector('.camera-info-updated').textContent).toBe('');
        expect(spinner.classList.contains('show')).toBe(true);
        img.onload();
        expect(spinner.classList.contains('show')).toBe(false);
        expect(modal.querySelector('.camera-info-updated').textContent).toBe('Live now');
      });

      it('keeps the stream while its picture moves', async () => {
        const { video } = await playFirstFrame();

        for (let second = 15; second <= 70; second += 5) {
          setVideoTime(video, second);
          await jest.advanceTimersByTimeAsync(5000);
        }

        expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      });

      it('stops watching once the viewer is closed', async () => {
        const { modal, img } = await playFirstFrame();

        modal.querySelector('.close-btn').click();
        expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60000);

        expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
        expect(img.getAttribute('src') || '').not.toContain('ha://camera_stream/');
      });

      it('stops watching when the stream is left for a snapshot', async () => {
        const { modal, img } = await playFirstFrame();

        modal.querySelector('#snapshot-btn').click();
        img.onload();
        await jest.advanceTimersByTimeAsync(60000);

        expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
        expect(img.getAttribute('src')).toContain('ha://camera/');
        expect(modal.querySelector('.camera-info-updated').textContent).toMatch(/^Updated /);
      });
    });

    it('gives up on a stream that never shows a frame and tries the MJPEG stream', async () => {
      const { img, video, spinner } = await openAndGoLive();

      await jest.advanceTimersByTimeAsync(19999);
      expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      expect(spinner.classList.contains('show')).toBe(true);

      await jest.advanceTimersByTimeAsync(1);

      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(mockState.ACTIVE_HLS.size).toBe(0);
      expect(img.getAttribute('src')).toContain('ha://camera_stream/');
      expect(video.style.display).toBe('none');
      // The spinner stays until the MJPEG picture arrives.
      expect(spinner.classList.contains('show')).toBe(true);
      img.onload();
      expect(spinner.classList.contains('show')).toBe(false);
    });

    it('says so when the camera ends the MJPEG stream cleanly', async () => {
      mockWebSocketRequest.mockResolvedValue({ success: false });
      camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      modal.querySelector('#live-btn').click();
      await settle();
      const img = modal.querySelector('.camera-img');
      const message = modal.querySelector('#camera-viewer-message');

      img.onload();
      expect(message.hidden).toBe(true);
      expect(modal.querySelector('.camera-info-updated').textContent).toBe('Live now');
      img.onload(); // the second load is the end of the stream

      expect(message.hidden).toBe(false);
      // The stream is over, so it is no longer live.
      expect(modal.querySelector('.camera-info-updated').textContent).toBe('');
    });

    it('says so when the MJPEG stream does not answer either', async () => {
      const { img, spinner, message } = await openAndGoLive();
      await jest.advanceTimersByTimeAsync(20000);
      expect(img.getAttribute('src')).toContain('ha://camera_stream/');

      await jest.advanceTimersByTimeAsync(20000);

      expect(spinner.classList.contains('show')).toBe(false);
      expect(message.hidden).toBe(false);
    });

    it('falls back to MJPEG on a fatal HLS error and keeps the spinner for its first picture', async () => {
      const { img, spinner } = await openAndGoLive();

      mockHlsEventHandlers.hlsError(null, { fatal: true, details: 'manifestLoadError' });

      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(img.getAttribute('src')).toContain('ha://camera_stream/');
      expect(spinner.classList.contains('show')).toBe(true);
      img.onload();
      expect(spinner.classList.contains('show')).toBe(false);
    });

    it('falls back to MJPEG when the video element reports an error', async () => {
      const { img, video } = await openAndGoLive();

      video.dispatchEvent(new Event('error'));

      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(img.getAttribute('src')).toContain('ha://camera_stream/');
    });

    it('releases a playing viewer removed by a re-render without waiting for visibility', async () => {
      const { modal, video } = await openAndGoLive();
      video.dispatchEvent(new Event('playing'));
      modal.remove();
      await settle();
      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(mockState.ACTIVE_HLS.size).toBe(0);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(mockWebSocketRequest).toHaveBeenCalledTimes(1);
    });

    it('stops the stream while the window is hidden and starts it again when it is back', async () => {
      const { video } = await openAndGoLive();
      video.dispatchEvent(new Event('playing'));
      expect(mockWebSocketRequest).toHaveBeenCalledTimes(1);

      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));

      expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
      expect(mockState.ACTIVE_HLS.size).toBe(0);
      expect(document.querySelector('#live-btn').getAttribute('aria-pressed')).toBe('false');

      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();

      expect(mockWebSocketRequest).toHaveBeenCalledTimes(2);
      expect(mockHls).toHaveBeenCalledTimes(2);
      expect(document.querySelector('#live-btn').getAttribute('aria-pressed')).toBe('true');
    });

    it('does not start a stream on return that was not running when the window hid', async () => {
      camera.openCamera('camera.front_door');
      await settle();

      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();

      expect(mockWebSocketRequest).not.toHaveBeenCalled();
    });

    it('does not bring a stream back that was stopped on purpose before the window hid', async () => {
      const { modal } = await openAndGoLive();
      modal.querySelector('#snapshot-btn').click();
      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();

      expect(mockWebSocketRequest).toHaveBeenCalledTimes(1);
    });

    it('stops listening for the window when the viewer is closed', async () => {
      const { modal, video } = await openAndGoLive();
      video.dispatchEvent(new Event('playing'));
      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      modal.querySelector('.close-btn').click();
      mockWebSocketRequest.mockClear();

      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();

      expect(mockWebSocketRequest).not.toHaveBeenCalled();
    });

    it('offers sound for a stream that has it, muted until asked', async () => {
      const { modal, video } = await openAndGoLive();
      const mute = modal.querySelector('#mute-btn');

      expect(mute.hidden).toBe(false);
      expect(video.muted).toBe(true);
      expect(mute.getAttribute('aria-pressed')).toBe('true');

      mute.click();
      expect(video.muted).toBe(false);
      expect(mute.getAttribute('aria-pressed')).toBe('false');

      mute.click();
      expect(video.muted).toBe(true);
      expect(mute.getAttribute('aria-pressed')).toBe('true');
    });

    it('keeps the choice about sound when the stream starts again, and hides the toggle for MJPEG', async () => {
      const { modal, video } = await openAndGoLive();
      const mute = modal.querySelector('#mute-btn');
      mute.click();
      expect(video.muted).toBe(false);

      modal.querySelector('#snapshot-btn').click(); // back to Snapshot
      expect(mute.hidden).toBe(true);
      modal.querySelector('#live-btn').click();
      await settle();
      expect(mute.hidden).toBe(false);
      expect(modal.querySelector('video.camera-video').muted).toBe(false);

      mockHlsEventHandlers.hlsError(null, { fatal: true });
      expect(mute.hidden).toBe(true);
    });

    it('does not offer sound where there is no video, and says Live now over MJPEG', async () => {
      mockWebSocketRequest.mockResolvedValue({ success: false });
      camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      modal.querySelector('#live-btn').click();
      await settle();

      expect(modal.querySelector('#mute-btn').hidden).toBe(true);
      modal.querySelector('.camera-img').onload();
      expect(modal.querySelector('.camera-info-updated').textContent).toBe('Live now');
    });

    it('puts the time the picture was taken under it, not when the camera last changed', async () => {
      camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      const updated = modal.querySelector('.camera-info-updated');
      // Not the entity's own last update (last year), and nothing at all before there is a picture.
      expect(updated.textContent).toBe('');

      modal.querySelector('.camera-img').onload();

      expect(updated.textContent).toMatch(/^Updated /);
      expect(updated.textContent).not.toContain('2025');
      expect(updated.hasAttribute('title')).toBe(false);

      jest.setSystemTime(new Date('2026-07-17T12:30:00.000Z'));
      const before = updated.textContent;
      modal.querySelector('#snapshot-btn').click();
      modal.querySelector('.camera-img').onload();
      expect(updated.textContent).not.toBe(before);
    });
  });

  describe('Quick Access camera previews - recovery and liveness', () => {
    let visibilityState;
    const flushLivePreviewStart = async () => {
      await jest.advanceTimersByTimeAsync(0);
      for (let attempt = 0; attempt < 8; attempt += 1) await Promise.resolve();
    };
    const createPreviewTile = () => {
      const tile = document.createElement('button');
      tile.innerHTML = `
        <div class="camera-tile-visual">
          <video class="camera-tile-preview-video" muted autoplay playsinline></video>
          <img class="camera-tile-preview-image" data-camera-buffer-active="true" alt="">
          <img class="camera-tile-preview-image" data-camera-buffer-active="false" alt="">
          <div class="camera-tile-fallback"></div>
        </div>
        <div class="camera-tile-preview-badge">
          <span class="camera-tile-preview-dot"></span>
          <span class="camera-tile-preview-badge-label"></span>
        </div>
        <span class="camera-tile-preview-status"></span>
      `;
      document.body.appendChild(tile);
      return tile;
    };
    const pendingImage = (tile) =>
      tile.querySelector('.camera-tile-preview-image[data-camera-buffer-active="false"]');
    const badgeLabel = (tile) =>
      tile.querySelector('.camera-tile-preview-badge-label')?.textContent || '';
    const setVideoClock = (video, { paused, currentTime }) => {
      Object.defineProperty(video, 'paused', { configurable: true, value: paused });
      Object.defineProperty(video, 'currentTime', { configurable: true, value: currentTime });
    };
    const authenticate = () =>
      mockSocketMessageHandlers.forEach((handler) => handler({ type: 'auth_ok' }));

    beforeAll(() => {
      globalThis.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    });

    beforeEach(() => {
      camera.disposeAllCameraPreviews();
      document.body.innerHTML = '';
      visibilityState = 'visible';
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibilityState,
      });
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-07-17T12:00:00.000Z'));
      mockState.CONFIG = getMockConfig();
      mockState.STATES = sampleStates;
      mockWebSocketRequest.mockResolvedValue({
        success: true,
        result: { url: '/api/hls/master_playlist.m3u8' },
      });
    });

    afterEach(() => {
      camera.disposeAllCameraPreviews();
      jest.useRealTimers();
    });

    it('starts a stream with no worker, which the page policy would refuse', async () => {
      const tile = createPreviewTile();
      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await flushLivePreviewStart();

      expect(mockHls).toHaveBeenCalledWith(expect.objectContaining({ enableWorker: false }));
    });

    describe('a stream that stops after it started', () => {
      const startPlaying = async (tile) => {
        const video = tile.querySelector('.camera-tile-preview-video');
        setVideoClock(video, { paused: false, currentTime: 10 });
        camera.mountCameraPreview(tile, 'camera.front_door', 'live');
        await flushLivePreviewStart();
        video.onloadeddata();
        expect(tile.dataset.cameraPreviewState).toBe('ready');
        return video;
      };

      it('stops saying Live now once the picture has stood still for fifteen seconds', async () => {
        const tile = createPreviewTile();
        await startPlaying(tile);

        await jest.advanceTimersByTimeAsync(10000);
        expect(tile.dataset.cameraPreviewState).toBe('ready');
        await jest.advanceTimersByTimeAsync(5000);

        expect(tile.dataset.cameraPreviewState).not.toBe('ready');
        expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
        // A fresh still replaces the frozen picture, and the badge stops claiming Live.
        expect(pendingImage(tile).getAttribute('src')).toMatch(/^ha:\/\/camera\//);
        pendingImage(tile).onload();
        expect(badgeLabel(tile)).toBe('Snapshot');
      });

      it('keeps saying Live now while the picture moves', async () => {
        const tile = createPreviewTile();
        const video = await startPlaying(tile);

        for (let second = 1; second <= 12; second += 1) {
          setVideoClock(video, { paused: false, currentTime: 10 + second * 5 });
          await jest.advanceTimersByTimeAsync(5000);
        }

        expect(tile.dataset.cameraPreviewState).toBe('ready');
        expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      });

      it('stops saying Live now over a video left paused in a visible window', async () => {
        // Autoplay was refused, or the stream ended: either way the frame has stopped for good.
        const tile = createPreviewTile();
        const video = await startPlaying(tile);
        setVideoClock(video, { paused: true, currentTime: 10 });

        await jest.advanceTimersByTimeAsync(10000);
        expect(tile.dataset.cameraPreviewState).toBe('ready');
        await jest.advanceTimersByTimeAsync(5000);

        expect(tile.dataset.cameraPreviewState).not.toBe('ready');
        expect(mockHlsInstance.destroy).toHaveBeenCalledTimes(1);
        expect(pendingImage(tile).getAttribute('src')).toMatch(/^ha:\/\/camera\//);
        pendingImage(tile).onload();
        expect(badgeLabel(tile)).toBe('Snapshot');
      });

      it('keeps saying Live now when the video pauses briefly and plays again', async () => {
        const tile = createPreviewTile();
        const video = await startPlaying(tile);

        setVideoClock(video, { paused: true, currentTime: 10 });
        await jest.advanceTimersByTimeAsync(10000);
        setVideoClock(video, { paused: false, currentTime: 20 });
        await jest.advanceTimersByTimeAsync(5000);
        setVideoClock(video, { paused: false, currentTime: 25 });
        await jest.advanceTimersByTimeAsync(5000);

        expect(tile.dataset.cameraPreviewState).toBe('ready');
        expect(mockHlsInstance.destroy).not.toHaveBeenCalled();
      });

      it('does not hold a hidden window against the stream, or back off for it', async () => {
        const tile = createPreviewTile();
        const video = await startPlaying(tile);
        mockHls.mockClear();

        // The window goes to the tray and the video clock stops with it, for far longer than the
        // stall limit.
        visibilityState = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        setVideoClock(video, { paused: false, currentTime: 10 });
        await jest.advanceTimersByTimeAsync(120000);
        expect(tile.dataset.cameraPreviewState).toBe('paused');

        // Coming back starts the stream again at once; a stall counted against it would have
        // made the tile wait out a backoff first.
        visibilityState = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        await jest.advanceTimersByTimeAsync(300);
        await flushLivePreviewStart();
        expect(mockHls).toHaveBeenCalledTimes(1);
        expect(tile.dataset.cameraPreviewState).not.toBe('error');
      });

      it('stops watching when the tile is disposed', async () => {
        const tile = createPreviewTile();
        await startPlaying(tile);

        camera.disposeCameraPreview(tile);

        expect(jest.getTimerCount()).toBe(0);
      });

      it('waits out the usual backoff before trying the stream again', async () => {
        const tile = createPreviewTile();
        await startPlaying(tile);
        await jest.advanceTimersByTimeAsync(15000);
        pendingImage(tile).onload();
        mockHls.mockClear();

        await jest.advanceTimersByTimeAsync(29000);
        await flushLivePreviewStart();
        expect(mockHls).not.toHaveBeenCalled();
      });
    });

    describe('after the connection to Home Assistant comes back', () => {
      // Each snapshot that is never answered times out after 20s, and every failure widens the
      // wait before the next one: 30s, then 60s, then 5 minutes.
      const failSnapshotsThreeTimes = async (tile) => {
        camera.mountCameraPreview(tile, 'camera.front_door', '10s');
        await flushLivePreviewStart();
        await jest.advanceTimersByTimeAsync(20000);
        await jest.advanceTimersByTimeAsync(30000 + 20000);
        await jest.advanceTimersByTimeAsync(60000 + 20000);
        expect(tile.dataset.cameraPreviewState).toBe('error');
      };

      it('retries a tile that was backed off for minutes right away', async () => {
        const tile = createPreviewTile();
        await failSnapshotsThreeTimes(tile);
        expect(pendingImage(tile).hasAttribute('src')).toBe(false);

        // Without the reset the next try is five minutes after the third failure.
        authenticate();
        await jest.advanceTimersByTimeAsync(300);

        expect(pendingImage(tile).getAttribute('src')).toMatch(
          /^ha:\/\/camera\/camera\.front_door\?/
        );
      });

      it('starts the ladder over: the next failure waits thirty seconds again', async () => {
        const tile = createPreviewTile();
        await failSnapshotsThreeTimes(tile);

        authenticate();
        await jest.advanceTimersByTimeAsync(300);
        expect(pendingImage(tile).hasAttribute('src')).toBe(true);
        await jest.advanceTimersByTimeAsync(19700); // this one times out too, 20s after it began
        expect(pendingImage(tile).hasAttribute('src')).toBe(false);

        await jest.advanceTimersByTimeAsync(29999);
        expect(pendingImage(tile).hasAttribute('src')).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        expect(pendingImage(tile).hasAttribute('src')).toBe(true);
      });

      it('leaves a healthy tile on its own cadence', async () => {
        const tile = createPreviewTile();
        camera.mountCameraPreview(tile, 'camera.front_door', '30s');
        await flushLivePreviewStart();
        pendingImage(tile).onload();
        const source = tile
          .querySelector('img[data-camera-buffer-active="true"]')
          .getAttribute('src');

        authenticate();
        await jest.advanceTimersByTimeAsync(5000);

        expect(tile.dataset.cameraPreviewState).toBe('ready');
        expect(
          tile.querySelector('img[data-camera-buffer-active="true"]').getAttribute('src')
        ).toBe(source);
      });

      it('retries a live tile that was waiting out its backoff', async () => {
        const tile = createPreviewTile();
        camera.mountCameraPreview(tile, 'camera.front_door', 'live');
        await flushLivePreviewStart();
        await jest.advanceTimersByTimeAsync(30000); // the first attempt gives up
        pendingImage(tile).onload();
        mockHls.mockClear();

        camera.resetCameraPreviewBackoff();
        await jest.advanceTimersByTimeAsync(300);
        await flushLivePreviewStart();

        expect(mockHls).toHaveBeenCalledTimes(1);
      });
    });

    it("gives the expanded viewer the tile's frame flag from the start", async () => {
      const tile = createPreviewTile();
      camera.mountCameraPreview(tile, 'camera.front_door', '30s');
      await flushLivePreviewStart();
      pendingImage(tile).onload();
      expect(tile.dataset.cameraPreviewHasFrame).toBe('true');
      tile.dataset.cameraPreviewHasFrame = 'true';

      await camera.openCamera('camera.front_door', { sourceTile: tile });

      const overlay = document.querySelector('.camera-expanded-preview');
      expect(overlay.dataset.cameraPreviewHasFrame).toBe('true');
      overlay.querySelector('.camera-expanded-preview-close').click();
    });
  });
});
