const fs = require('fs');
const path = require('path');
const nodeUtil = require('util');
const {
  createMockElectronAPI,
  resetMockElectronAPI,
  getMockConfig,
} = require('../mocks/electron.js');
const desktopPinStyles = fs.readFileSync(path.resolve(__dirname, '../../styles.css'), 'utf8');
const { blurFocusedControlsOnDisable } = require('./chromium-focus.js');
global.TextEncoder = global.TextEncoder || nodeUtil.TextEncoder;
global.TextDecoder = global.TextDecoder || nodeUtil.TextDecoder;
const { getRendererHost, setRendererHost } = require('@hadw/renderer/host.js');
const { createElectronHost } = require('@hadw/renderer/electron-host.js');

// Setup mocks BEFORE loading modules
const mockElectronAPI = createMockElectronAPI();
const defaultUpdateConfigImplementation = mockElectronAPI.updateConfig.getMockImplementation();
window.electronAPI = mockElectronAPI;

// Mock dependencies
jest.mock('../../src/camera.js', () => ({
  CAMERA_PREVIEW_REFRESH_OPTIONS: [
    { value: 'off', label: 'Static icon (default)', intervalMs: 0 },
    { value: 'live', label: 'Live stream while visible (higher usage)', intervalMs: 0 },
    { value: '30s', label: 'Snapshot every 30 seconds (efficient)', intervalMs: 30000 },
    { value: '10s', label: 'Snapshot every 10 seconds', intervalMs: 10000 },
    { value: '5s', label: 'Snapshot every 5 seconds (frequent)', intervalMs: 5000 },
  ],
  disposeCameraPreview: jest.fn(),
  mountCameraPreview: jest.fn(),
  normalizeCameraPreviewRefresh: jest.fn((value) =>
    ['off', 'live', '30s', '10s', '5s'].includes(
      String(value || '')
        .trim()
        .toLowerCase()
    )
      ? String(value).trim().toLowerCase()
      : 'off'
  ),
  openCamera: jest.fn(),
  pruneCameraPreviews: jest.fn(),
  refreshCameraPreview: jest.fn(),
}));

jest.mock('../../src/ui-utils.js', () => {
  return {
    showLoading: jest.fn(),
    setStatus: jest.fn(),
    applyTheme: jest.fn(),
    applyUiPreferences: jest.fn(),
    isFrostedGlassAvailable: jest.fn(() => true),
    getAccentThemes: jest.requireActual('../../src/ui-utils.js').getAccentThemes,
  };
});

jest.mock('../../src/dialogs.js', () => ({
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
  showConfirm: jest.fn().mockResolvedValue(false),
}));

jest.mock('../../src/icons.js', () => ({
  setIconContent: jest.fn(),
  applyCloseButtonIcons: jest.fn(),
}));

jest.mock('../../src/weather-icons.js', () => ({
  getWeatherConditionLabel: jest.requireActual('../../src/weather-icons.js')
    .getWeatherConditionLabel,
  normalizeWeatherCondition: jest.requireActual('../../src/weather-icons.js')
    .normalizeWeatherCondition,
  WEATHER_LABELS: jest.requireActual('../../src/weather-icons.js').WEATHER_LABELS,
  renderWeatherIcon: jest.fn((element, condition) => {
    element.replaceChildren();
    element.dataset.weatherCondition = condition;
  }),
}));

jest.mock('sortablejs', () => ({
  create: jest.fn(() => ({
    destroy: jest.fn(),
  })),
}));

// Mock WebSocket callService method
const mockCallService = jest.fn().mockResolvedValue({});
const mockCallServiceWithResponse = jest.fn().mockResolvedValue({});
const mockRequest = jest.fn().mockResolvedValue({});

jest.mock('../../src/websocket.js', () => ({
  callService: mockCallService,
  callServiceWithResponse: mockCallServiceWithResponse,
  isConnected: jest.fn(() => true),
  on: jest.fn(),
  emit: jest.fn(),
  request: mockRequest,
}));

// jsdom has no ResizeObserver. This one records what is observed and is told by a test when a size
// changes, so a test can play a window that reaches its new size after the pin was drawn for it.
const resizeObservers = [];
window.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    resizeObservers.push(this);
  }

  observe(target) {
    this.targets.add(target);
  }

  unobserve(target) {
    this.targets.delete(target);
  }

  disconnect() {
    this.targets.clear();
  }
};
const reportResize = (target) => {
  for (const observer of resizeObservers) {
    if (observer.targets.has(target)) observer.callback([{ target }], observer);
  }
};

// Import modules after mocks
const ui = require('../../src/ui.js');
const state = require('../../src/state.js').default;
const uiUtils = require('../../src/ui-utils.js');
const dialogs = require('../../src/dialogs.js');
const camera = require('../../src/camera.js');
beforeAll(() => ui.loadCameraPlayback());
const desktopPinSupport = require('../../src/desktop-pin-support.cjs');
const {
  sampleConfig,
  sampleStates,
  sampleServices,
  sampleAreas,
  sampleUnitSystemMetric: sampleUnitSystem,
  sampleWebSocketMessages: wsMessages,
} = require('../fixtures/ha-data.js');

// Each suite gets its own jsdom window. Parse the shared stylesheet once for that window.
beforeAll(() => {
  document.head.innerHTML = `<style>${desktopPinStyles}</style>`;
});

beforeEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
  resetMockElectronAPI();
  mockElectronAPI.updateConfig.mockReset();
  mockElectronAPI.updateConfig.mockImplementation(defaultUpdateConfigImplementation);
  mockElectronAPI.respondDesktopPinActionRequest = jest.fn(() =>
    Promise.resolve({ success: true })
  );
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 168 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 148 });

  // Reset WebSocket mock
  mockCallService.mockReset();
  mockCallService.mockResolvedValue({ ...wsMessages.callServiceResponse });
  mockCallServiceWithResponse.mockReset();
  mockCallServiceWithResponse.mockResolvedValue({});
  mockRequest.mockReset();
  mockRequest.mockResolvedValue({});
  require('../../src/websocket.js').isConnected.mockReturnValue(true);

  // Create comprehensive DOM structure
  document.body.innerHTML = `
      <div id="quick-controls"></div>
      <div class="desktop-pin-shell">
        <div id="desktop-pin-content" class="desktop-pin-content"></div>
        <div id="desktop-pin-empty" class="desktop-pin-empty hidden">
          <div id="desktop-pin-empty-kicker"></div>
          <div id="desktop-pin-empty-title"></div>
          <div id="desktop-pin-empty-copy"></div>
          <div id="desktop-pin-empty-actions" class="desktop-pin-empty-actions hidden">
            <button id="desktop-pin-focus-btn" type="button"></button>
          </div>
        </div>
      </div>

      <div id="weather-card">
        <div id="weather-icon"></div>
        <div id="weather-temp"></div>
        <div id="weather-condition"></div>
        <div id="weather-humidity"></div>
        <div id="weather-wind"></div>
      </div>

      <div id="media-tile" style="display: none;">
        <div id="media-tile-artwork">
          <div class="media-tile-artwork-placeholder"></div>
        </div>
        <div id="media-tile-title"></div>
        <div id="media-tile-artist"></div>
        <div id="media-tile-seek-fill"></div>
        <div id="media-tile-time-current"></div>
        <div id="media-tile-time-total"></div>
        <button id="media-tile-play"></button>
        <button id="media-tile-prev"></button>
        <button id="media-tile-next"></button>
      </div>

      <div id="current-time"></div>
      <div id="current-date"></div>

      <button id="reorganize-quick-controls-btn"></button>
    `;

  // Reset state
  const config = {
    ...getMockConfig(),
    ...sampleConfig,
    ui: { ...sampleConfig.ui },
  };
  config.favoriteEntities = [];
  config.selectedWeatherEntity = null;
  config.primaryMediaPlayer = sampleConfig.primaryMediaPlayer || 'media_player.spotify';
  // Layout writes return the main process's full config, including the same connection.
  defaultUpdateConfigImplementation(config);
  state.setConfig(config);
  state.setStates({});
  state.setServices({ ...sampleServices });
  state.setAreas({ ...sampleAreas });
  state.setUnitSystem({ ...sampleUnitSystem });
  ui.ensureEntityCacheScope({ force: true });
});

afterEach(() => {
  const quickControls = document.getElementById('quick-controls');
  if (quickControls?.classList.contains('reorganize-mode')) {
    ui.toggleReorganizeMode();
  }
});

module.exports = {
  blurFocusedControlsOnDisable,
  getRendererHost,
  setRendererHost,
  createElectronHost,
  mockElectronAPI,
  defaultUpdateConfigImplementation,
  mockCallService,
  mockCallServiceWithResponse,
  mockRequest,
  resizeObservers,
  reportResize,
  ui,
  state,
  uiUtils,
  dialogs,
  camera,
  desktopPinSupport,
  sampleConfig,
  sampleStates,
  sampleServices,
};
