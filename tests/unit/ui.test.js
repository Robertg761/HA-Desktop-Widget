/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const nodeUtil = require('util');
const {
  createMockElectronAPI,
  resetMockElectronAPI,
  getMockConfig,
} = require('../mocks/electron.js');
const desktopPinStyles = fs.readFileSync(path.resolve(__dirname, '../../styles.css'), 'utf8');
const { blurFocusedControlsOnDisable } = require('../helpers/chromium-focus.js');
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
const desktopPinSupport = require('../../src/desktop-pin-support.cjs');
const {
  sampleConfig,
  sampleStates,
  sampleServices,
  sampleAreas,
  sampleUnitSystemMetric: sampleUnitSystem,
  sampleWebSocketMessages: wsMessages,
} = require('../fixtures/ha-data.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    resetMockElectronAPI();
    mockElectronAPI.updateConfig.mockReset();
    mockElectronAPI.updateConfig.mockImplementation(defaultUpdateConfigImplementation);
    mockElectronAPI.respondDesktopPinActionRequest = jest.fn(() =>
      Promise.resolve({ success: true })
    );
    document.head.innerHTML = `<style>${desktopPinStyles}</style>`;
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

  // ==============================================================================
  // GROUP 1: Service Routing & Entity Controls
  // Which call each action makes is tested at Entity Actions' interface (entity-actions.test.js);
  // these test what ui.js draws and says around it.
  // ==============================================================================

  afterEach(() => {
    const quickControls = document.getElementById('quick-controls');
    if (quickControls?.classList.contains('reorganize-mode')) {
      ui.toggleReorganizeMode();
    }
  });

  describe('starter dashboard builder', () => {
    const flush = async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    };
    // The search narrows the list a moment after typing pauses (150 ms), on the test's clock.
    const SEARCH_DELAY_MS = 150;
    const typeSearch = (text) => {
      const search = document.querySelector('.room-device-search');
      search.value = text;
      search.dispatchEvent(new Event('input'));
    };
    const searchFor = (text) => {
      jest.useFakeTimers();
      try {
        typeSearch(text);
        jest.advanceTimersByTime(SEARCH_DELAY_MS);
      } finally {
        jest.useRealTimers();
      }
    };
    const entities = [
      { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk lamp' } },
      {
        entity_id: 'sensor.temperature',
        state: '21',
        attributes: { friendly_name: 'Temperature' },
      },
      { entity_id: 'switch.offline', state: 'unavailable', attributes: {} },
    ];
    it('uses recovered states when retrying ordinary room loading and selecting rooms later', async () => {
      const connection = require('../../src/websocket.js').isConnected;
      connection.mockReturnValue(false);
      ui.showAddPageModal();
      mockRequest.mockRejectedValueOnce(new Error('Disconnected'));
      const loadRooms = document.querySelector('.room-dashboard button');
      await loadRooms.onclick();
      expect(loadRooms.textContent).toBe('Retry');

      connection.mockReturnValue(true);
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
            'config/entity_registry/list': [
              { entity_id: 'light.desk', area_id: 'office' },
              { entity_id: 'sensor.temperature', area_id: 'office' },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );
      const loading = loadRooms.onclick();
      state.setStates({ 'light.desk': entities[0] });
      await loading;
      const room = document.querySelector('#add-page-room');
      room.value = 'office';
      room.onchange();
      expect(document.querySelector('input[value="light.desk"]')).not.toBeNull();
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain('Desk lamp');

      // Another snapshot replaces the map after registry loading has finished.
      state.setStates({ 'sensor.temperature': entities[1] });
      room.onchange();
      expect(document.querySelector('input[value="light.desk"]')).toBeNull();
      expect(document.querySelector('input[value="sensor.temperature"]')).not.toBeNull();
      // Sensors are offered but not preselected, the same as in first-run setup.
      expect(document.querySelectorAll('.room-preview-tile')).toHaveLength(0);
      expect(document.querySelector('.room-device-search').hidden).toBe(false);
      // It takes entity names and ids, which are not words to spellcheck or capitalize.
      expect(document.querySelector('.room-device-search').spellcheck).toBe(false);
      expect(document.querySelector('.room-device-search').getAttribute('autocapitalize')).toBe(
        'off'
      );
    });

    it('opens the unscoped starter list on the controllable entities, and keeps ticks when the rest is shown', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? {
                success: true,
                result: [
                  ...entities,
                  { entity_id: 'person.me', state: 'home', attributes: {} },
                  { entity_id: 'update.core', state: 'off', attributes: {} },
                ],
              }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const values = () =>
        [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value);

      // Persons, updates and sensors are not what a first page is made of.
      expect(values()).toEqual(['light.desk', 'switch.offline']);

      document.querySelector('input[value="switch.offline"]').click();
      document.querySelector('.room-show-all input').click();
      // What is suggested first, then in the order of the names the rows show ("core", "me",
      // "offline", "Temperature").
      expect(values()).toEqual([
        'light.desk',
        'update.core',
        'person.me',
        'switch.offline',
        'sensor.temperature',
      ]);
      expect(
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        )
      ).toEqual(['light.desk', 'switch.offline']);

      document.querySelector('.room-show-all input').click();
      expect(values()).toEqual(['light.desk', 'switch.offline']);
    });

    describe('opened by the wizard, straight after sign-in', () => {
      beforeEach(() => {
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve(
            type === 'get_states'
              ? { success: true, result: entities }
              : { success: false, error: { code: 'unauthorized' } }
          )
        );
      });

      it('says the connection is saved and what the dialog is for', async () => {
        ui.showAddPageModal({ starter: true, firstRun: true });
        await flush();

        const modal = document.getElementById('add-page-modal');
        const intro = modal.querySelector('#add-page-intro');
        expect(intro.textContent).toBe(
          'Your connection is saved. Choose what goes on your first page. You can change it later.'
        );
        // Read after the dialog's name, and above the first field.
        expect(modal.getAttribute('aria-describedby')).toContain('add-page-intro');
        expect(modal.querySelector('.modal-body').firstElementChild).toBe(intro);
      });

      it('offers Skip for now where another dialog says Cancel, and it closes like Cancel', async () => {
        ui.showAddPageModal({ starter: true, firstRun: true });
        await flush();

        const skip = document.getElementById('add-page-cancel-btn');
        expect(skip.textContent).toBe('Skip for now');
        skip.click();
        await flush();

        expect(document.getElementById('add-page-modal')).toBeNull();
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      });

      it('says neither when it is opened from the dashboard', async () => {
        ui.showAddPageModal({ starter: true });
        await flush();

        const modal = document.getElementById('add-page-modal');
        expect(modal.querySelector('#add-page-intro')).toBeNull();
        expect(modal.hasAttribute('aria-describedby')).toBe(false);
        expect(document.getElementById('add-page-cancel-btn').textContent).toBe('Cancel');
      });
    });

    it('keeps the ticks on entities the list stops showing, for when it shows them again', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? { success: true, result: entities }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const showAll = document.querySelector('.room-show-all input');
      const ticked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );

      showAll.click();
      document.querySelector('input[value="sensor.temperature"]').click();
      expect(ticked()).toEqual(['light.desk', 'sensor.temperature']);

      // Hiding the sensors takes its row away, and it is not part of the page while hidden.
      showAll.click();
      expect(document.querySelector('input[value="sensor.temperature"]')).toBeNull();
      expect(ticked()).toEqual(['light.desk']);

      // Showing them again is not a new list: the tick is still there.
      showAll.click();
      expect(ticked()).toEqual(['light.desk', 'sensor.temperature']);
    });

    it('keeps a default that was unticked unticked, and forgets hidden ticks when the room changes', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? { success: true, result: entities }
            : {
                success: true,
                result: {
                  'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
                  'config/entity_registry/list': [
                    { entity_id: 'light.desk', area_id: 'office' },
                    { entity_id: 'sensor.temperature', area_id: 'office' },
                  ],
                  'config/device_registry/list': [],
                }[type],
              }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const room = document.querySelector('#add-page-room');
      room.value = '';
      room.onchange();
      const showAll = document.querySelector('.room-show-all input');
      const ticked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );

      // Turning something off is a choice too, and showing more entities does not undo it.
      document.querySelector('input[value="light.desk"]').click();
      showAll.click();
      expect(ticked()).toEqual([]);

      document.querySelector('input[value="sensor.temperature"]').click();
      showAll.click();
      // A different room is a different list, which starts again from its own suggestions.
      room.value = 'office';
      room.onchange();
      room.value = '';
      room.onchange();
      showAll.click();
      expect(ticked()).toEqual(['light.desk']);
    });

    it('does not offer the switch when every entity is already shown', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? {
                success: true,
                result: entities.filter((entity) => entity.entity_id.startsWith('light')),
              }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();

      expect(document.querySelector('.room-show-all').hidden).toBe(true);
    });

    it('falls back to the entities for non-admins, previews selection, and saves additively', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'existing', name: 'Existing', entityIds: ['light.kept'] }],
        activeTabId: 'existing',
      });
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? { success: true, result: entities }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('#add-page-name').value).toBe('My entities');
      // It opens on what a first page is made of; the sensor and the button wait behind a switch.
      expect(
        [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value)
      ).toEqual(['light.desk', 'switch.offline']);
      const showAll = document.querySelector('.room-show-all input');
      expect(showAll.closest('label').hidden).toBe(false);
      showAll.click();
      expect(document.querySelectorAll('.room-entity-list input')).toHaveLength(3);
      expect(document.querySelectorAll('.room-entity-list input:checked')).toHaveLength(1);
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
        'Desk lamp — On'
      );
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'Rooms are unavailable. Choose from your entities instead.'
      );
      // One noun for what the list holds: the option, the search and the status all say entities.
      expect(document.querySelector('#add-page-room option[value=""]').textContent).toBe(
        'All entities'
      );
      const searchBox = document.querySelector('.room-device-search');
      expect(searchBox.placeholder).toBe('Search entities');
      expect(searchBox.getAttribute('aria-label')).toBe('Search entities');
      const preview = document.querySelector('.room-dashboard-preview');
      const count = preview.querySelector('[role="status"]');
      expect(count.textContent).toBe('Page preview: 1 entity');
      const sensor = document.querySelector('input[value="sensor.temperature"]');
      const changes = new MutationObserver(() => {});
      changes.observe(preview, { childList: true });
      sensor.click();
      const removed = changes.takeRecords().flatMap((record) => [...record.removedNodes]);
      changes.disconnect();
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
        'Room Temp — 21'
      );
      // Only the count is a live region: the rows under it are rebuilt on every toggle, and would
      // be read out again each time if the whole preview were one.
      expect(preview.hasAttribute('aria-live')).toBe(false);
      expect(preview.querySelectorAll('[role="status"]')).toHaveLength(1);
      // It is the same node, changed in place and never taken out. A live region that is removed
      // and put back is announced unreliably, so the update would be missed.
      expect(preview.querySelector('[role="status"]')).toBe(count);
      expect(removed).not.toContain(count);
      expect(count.textContent).toBe('Page preview: 2 entities');
      searchFor('desk');
      // The search draws the rows that match; a tick on one it leaves out still counts.
      expect(document.querySelector('input[value="sensor.temperature"]')).toBeNull();
      expect(document.querySelector('input[value="light.desk"]').checked).toBe(true);
      expect(count.textContent).toBe('Page preview: 2 entities');
      document.querySelector('#add-page-save-btn').click();
      await flush();
      expect(state.CONFIG.customTabs.find((page) => page.id === 'existing').entityIds).toEqual([
        'light.kept',
      ]);
      expect(state.CONFIG.customTabs.find((page) => page.name === 'My entities').entityIds).toEqual(
        ['light.desk', 'sensor.temperature']
      );
    });
    const registryResponses = (overrides = {}) =>
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: [
              ...entities,
              { entity_id: 'light.stove', state: 'off', attributes: { friendly_name: 'Stove' } },
              { entity_id: 'button.restart', state: 'unknown', attributes: {} },
            ],
            'config/area_registry/list': [
              { area_id: 'office', name: 'Office' },
              { area_id: 'kitchen', name: 'Kitchen' },
            ],
            'config/entity_registry/list': [
              { entity_id: 'light.desk', area_id: 'office' },
              { entity_id: 'sensor.temperature', area_id: 'office' },
              { entity_id: 'button.restart', area_id: 'office' },
              { entity_id: 'light.stove', area_id: 'kitchen' },
            ],
            'config/device_registry/list': [],
            ...overrides,
          }[type],
        })
      );

    it('fills the empty first page instead of adding another page beside it', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
      });
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      document.querySelector('#add-page-save-btn').click();
      await flush();
      // Two lights in two rooms: a home this small goes on its first page whole.
      expect(state.CONFIG.customTabs).toEqual([
        { id: 'default', name: 'My entities', entityIds: ['light.desk', 'light.stove'] },
      ]);
    });

    it('says a page was added when it fills the only page, and lands focus on that page', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
      });
      state.setStates({
        'light.stove': { entity_id: 'light.stove', state: 'off', attributes: {} },
      });
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      document.querySelector('#add-page-save-btn').click();
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));

      // To the person this is their first page, made just now. The empty page it filled was the
      // app's own.
      expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
      expect(dialogs.showToast).not.toHaveBeenCalledWith('Page updated', 'success', 1600);
      // The launcher (the empty-dashboard button) is gone; focus lands on the new page's tile.
      expect(document.activeElement).not.toBe(document.body);
      expect(
        document.activeElement.closest('[data-entity-id="light.stove"]') ||
          document.activeElement.closest('#quick-controls')
      ).not.toBeNull();
    });

    it('says when the device search matches nothing, then brings the hint back', async () => {
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      const status = document.querySelector('.room-dashboard [role="status"]');
      const hint = status.textContent;

      searchFor('nothing like this');
      expect(status.textContent).toBe('No matching entities found.');

      searchFor('sto');
      expect(status.textContent).toBe(hint);
    });

    describe('quick picks in the Starter', () => {
      const chipsGroup = () => document.querySelector('.qa-add-chips').closest('.form-group');
      const chipNames = () =>
        [...document.querySelectorAll('.qa-add-chip')].map((chip) => chip.textContent);

      it('are the rooms of this home, and wait for them to load', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        // Nothing to pick from yet, and no list of likely rooms in the meantime.
        expect(chipsGroup().hidden).toBe(true);
        expect(chipNames()).toEqual([]);

        await flush();

        expect(chipsGroup().hidden).toBe(false);
        expect(chipNames()).toEqual(['Kitchen', 'Office']);
      });

      it('leave out a room with nothing to control', async () => {
        registryResponses({
          'config/area_registry/list': [
            { area_id: 'office', name: 'Office' },
            { area_id: 'kitchen', name: 'Kitchen' },
            { area_id: 'garage', name: 'Garage' },
          ],
          'config/entity_registry/list': [
            { entity_id: 'light.desk', area_id: 'office' },
            { entity_id: 'light.stove', area_id: 'kitchen' },
            { entity_id: 'sensor.temperature', area_id: 'garage' },
          ],
        });
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipNames()).toEqual(['Kitchen', 'Office']);
      });

      it('are not offered in a home with no rooms', async () => {
        registryResponses({
          'config/area_registry/list': [],
          'config/entity_registry/list': [],
        });
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipsGroup().hidden).toBe(true);
        expect(chipNames()).toEqual([]);
        // The page name is still followed by the list: the rule between them stays.
        expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(false);
      });

      it('are not offered when the rooms cannot be loaded', async () => {
        mockRequest.mockImplementation(({ type }) =>
          type === 'get_states'
            ? Promise.resolve({ success: true, result: entities })
            : Promise.resolve({ success: false })
        );
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipsGroup().hidden).toBe(true);
        expect(chipNames()).toEqual([]);
      });

      it('are the rooms of this home for an empty page beside other pages too', async () => {
        state.setConfig({
          ...state.CONFIG,
          customTabs: [
            { id: 'spare', name: 'Spare', entityIds: [] },
            { id: 'home', name: 'Home', entityIds: ['light.desk'] },
          ],
          activeTabId: 'spare',
        });
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipNames()).toEqual(['Kitchen', 'Office']);
      });
    });

    describe('quick picks when adding an ordinary page', () => {
      const likely = ['Living Room', 'Bedroom', 'Kitchen', 'Office', 'Bathroom', 'Garage'];
      // An ordinary page is made from the states the dashboard already has.
      const haveStates = () =>
        state.setStates(
          Object.fromEntries(
            [
              ...entities,
              { entity_id: 'light.stove', state: 'off', attributes: { friendly_name: 'Stove' } },
            ].map((entity) => [entity.entity_id, entity])
          )
        );
      const chipNames = () =>
        [...document.querySelectorAll('.qa-add-chip')].map((chip) => chip.textContent);
      const room = () => document.querySelector('#add-page-room');
      const tickedIds = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );

      it('are likely names until the rooms are in, then the rooms of this home', async () => {
        registryResponses();
        ui.showAddPageModal();
        expect(chipNames()).toEqual(likely);

        await flush();

        // "Bedroom" in a home with a kitchen and an office named the page and nothing else.
        expect(chipNames()).toEqual(['Kitchen', 'Office']);
        expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(false);
      });

      it('stay likely names in a home with no rooms, where they only name the page', async () => {
        registryResponses({ 'config/area_registry/list': [] });
        ui.showAddPageModal();
        await flush();

        expect(chipNames()).toEqual(likely);
        document.querySelector('.qa-add-chip[data-name="Office"]').click();
        expect(document.querySelector('#add-page-name').value).toBe('Office');
        expect(room().value).toBe('');
      });

      it('never leave another room and its entities under the name of the pick', async () => {
        registryResponses();
        haveStates();
        ui.showAddPageModal();
        await flush();
        room().value = 'kitchen';
        room().onchange();
        expect(tickedIds()).toEqual(['light.stove']);

        document.querySelector('.qa-add-chip[data-name="Office"]').click();

        expect(document.querySelector('#add-page-name').value).toBe('Office');
        expect(room().value).toBe('office');
        expect(tickedIds()).toEqual(['light.desk']);
      });

      it('offer a room with nothing to control too, after the ones with something', async () => {
        registryResponses({
          'config/area_registry/list': [
            { area_id: 'attic', name: 'Attic' },
            { area_id: 'office', name: 'Office' },
            { area_id: 'kitchen', name: 'Kitchen' },
          ],
        });
        haveStates();
        ui.showAddPageModal();
        await flush();

        // In the order of their names: with three rooms all of them fit.
        expect(chipNames()).toEqual(['Attic', 'Kitchen', 'Office']);
      });

      it('tell two rooms of one name apart by the room, not by the name', async () => {
        registryResponses({
          'config/area_registry/list': [
            { area_id: 'den_up', name: 'Den' },
            { area_id: 'den_down', name: 'Den' },
          ],
          'config/entity_registry/list': [
            { entity_id: 'light.desk', area_id: 'den_up' },
            { entity_id: 'light.stove', area_id: 'den_down' },
          ],
        });
        haveStates();
        ui.showAddPageModal();
        await flush();
        const chips = [...document.querySelectorAll('.qa-add-chip')];
        expect(chips.map((chip) => chip.textContent)).toEqual(['Den', 'Den']);

        chips[1].click();
        expect(room().value).toBe(chips[1].dataset.area);
        const second = tickedIds();
        chips[0].click();
        expect(room().value).toBe(chips[0].dataset.area);

        expect(chips[0].dataset.area).not.toBe(chips[1].dataset.area);
        expect(tickedIds()).not.toEqual(second);
      });
    });

    describe('what a row says under its name', () => {
      const row = (id) =>
        document.querySelector(`.room-entity-list input[value="${id}"]`).closest('label');
      const detailOf = (id) => row(id).querySelector('.room-entity-detail')?.textContent;

      it('is the room and the kind of entity, in a list of the whole home', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(row('light.desk').querySelector('.room-entity-name').textContent).toBe('Desk lamp');
        expect(detailOf('light.desk')).toBe('Office · Light');
        expect(detailOf('light.stove')).toBe('Kitchen · Light');
        // In no room: the kind alone.
        expect(detailOf('switch.offline')).toBe('Switch');
        // Read out as one name, the two lines have a space between them.
        expect(row('light.desk').textContent).toBe('Desk lamp Office · Light');
      });

      it('leaves the room out of the list of one room, where every row would repeat it', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        const room = document.querySelector('#add-page-room');
        room.value = 'office';
        room.onchange();

        expect(detailOf('light.desk')).toBe('Light');
        expect(detailOf('sensor.temperature')).toBe('Sensor');
      });

      it('is the entity id for a name that another row has', async () => {
        const door = (id) => ({
          entity_id: id,
          state: 'closed',
          attributes: { friendly_name: 'Garage door' },
        });
        registryResponses({
          get_states: [...entities, door('cover.garage_door'), door('cover.garage_door_2')],
          'config/area_registry/list': [{ area_id: 'garage', name: 'Garage' }],
          'config/entity_registry/list': [
            { entity_id: 'cover.garage_door', area_id: 'garage' },
            { entity_id: 'cover.garage_door_2', area_id: 'garage' },
            { entity_id: 'light.desk', area_id: 'garage' },
          ],
        });
        ui.showAddPageModal({ starter: true });
        await flush();

        // Same name, same room, same kind: the id tells the two doors apart, where the kind was.
        expect(detailOf('cover.garage_door')).toBe('Garage · cover.garage_door');
        expect(detailOf('cover.garage_door_2')).toBe('Garage · cover.garage_door_2');
        expect(detailOf('light.desk')).toBe('Garage · Light');

        // A search that leaves one of them on screen does not make its name the only one.
        searchFor('garage_door_2');
        expect(document.querySelector('input[value="cover.garage_door"]')).toBeNull();
        expect(detailOf('cover.garage_door_2')).toBe('Garage · cover.garage_door_2');
      });

      it('is searched too: a room finds its rows in a list of the whole home', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        const shown = () =>
          [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value);

        searchFor('Kitchen');
        expect(shown()).toEqual(['light.stove']);

        // Not loosely: "office" is no reason to list the kitchen's light.
        searchFor('offce');
        expect(shown()).toEqual([]);
      });

      it('is there when adding an ordinary page from a room too', async () => {
        registryResponses();
        state.setStates(Object.fromEntries(entities.map((entity) => [entity.entity_id, entity])));
        ui.showAddPageModal();
        await flush();
        const room = document.querySelector('#add-page-room');
        room.value = 'office';
        room.onchange();

        expect(detailOf('light.desk')).toBe('Light');
      });
    });

    it('lets a room chosen after a quick pick rename the page, also when the pick was the room already open', async () => {
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      const room = document.querySelector('#add-page-room');
      const name = document.querySelector('#add-page-name');
      room.value = 'kitchen';
      room.onchange();
      // A name of the person's own, then the pick for the room that is already chosen.
      name.value = 'Upstairs';
      name.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.qa-add-chip[data-name="Kitchen"]').click();
      expect(name.value).toBe('Kitchen');

      room.value = 'office';
      room.onchange();

      // "Kitchen" over the office's lamp would be the wrong name: it was the dialog's, not typed.
      expect(name.value).toBe('Office');
    });

    it('makes a quick pick choose its room, not just the name', async () => {
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('#add-page-room').value).toBe('');
      document.querySelector('.qa-add-chip[data-name="Office"]').click();
      expect(document.querySelector('#add-page-room').value).toBe('office');
      expect(document.querySelector('#add-page-name').value).toBe('Office');
      expect(
        [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value)
      ).toEqual(['light.desk', 'button.restart', 'sensor.temperature']);
    });

    it('preselects the same controllable devices when adding an ordinary page', async () => {
      registryResponses();
      state.setStates(
        Object.fromEntries(
          [
            ...entities,
            { entity_id: 'button.restart', state: '2026-09-01T00:00:00Z', attributes: {} },
          ].map((entity) => [entity.entity_id, entity])
        )
      );
      ui.showAddPageModal();
      await flush();
      expect(document.querySelector('.room-device-search').hidden).toBe(true);
      const room = document.querySelector('#add-page-room');
      room.value = 'office';
      room.onchange();
      expect(
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        )
      ).toEqual(['light.desk']);
      expect(document.querySelector('.room-device-search').hidden).toBe(false);
      searchFor('temp');
      expect(document.querySelector('input[value="light.desk"]')).toBeNull();
      expect(document.querySelector('input[value="sensor.temperature"]')).not.toBeNull();
    });

    it('explains refused room access without offering a retry that cannot work', async () => {
      mockRequest.mockResolvedValue({ success: false, error: { code: 'unauthorized' } });
      ui.showAddPageModal();
      await flush();
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'Room information is unavailable. Check your Home Assistant permissions.'
      );
      expect(document.querySelector('.room-dashboard button').hidden).toBe(true);
    });

    it('tells admins with no rooms apart from users who cannot read them', async () => {
      registryResponses({ 'config/area_registry/list': [] });
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'No rooms are set up in Home Assistant yet. Choose from your entities instead.'
      );
    });

    it('opens a small home on all of it, with its rooms to choose from, and lets users cancel without saving', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: entities,
            'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
            'config/entity_registry/list': [{ entity_id: 'light.desk', area_id: 'office' }],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const room = document.querySelector('#add-page-room');
      expect(room.value).toBe('');
      expect(room.hidden).toBe(false);
      expect(document.querySelector('.starter-room-list').hidden).toBe(true);
      expect(document.querySelector('#add-page-name').value).toBe('My entities');
      room.value = 'office';
      room.onchange();
      expect(document.querySelector('#add-page-name').value).toBe('Office');
      document.querySelector('#add-page-cancel-btn').click();
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(document.querySelector('#add-page-modal')).toBeNull();
    });
    it('ticks no device setting, in the whole home or in a room', async () => {
      const homeStates = [
        { entity_id: 'switch.attic_led_indicator', state: 'on', attributes: {} },
        { entity_id: 'light.kitchen_ceiling', state: 'on', attributes: {} },
        { entity_id: 'switch.kitchen_child_lock', state: 'off', attributes: {} },
        { entity_id: 'sensor.kitchen_temperature', state: '21', attributes: {} },
      ];
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: homeStates,
            'config/area_registry/list': [
              { area_id: 'attic', name: 'Attic' },
              { area_id: 'kitchen', name: 'Kitchen' },
            ],
            'config/entity_registry/list': [
              {
                entity_id: 'switch.attic_led_indicator',
                area_id: 'attic',
                entity_category: 'config',
              },
              { entity_id: 'light.kitchen_ceiling', area_id: 'kitchen' },
              {
                entity_id: 'switch.kitchen_child_lock',
                area_id: 'kitchen',
                entity_category: 'config',
              },
              { entity_id: 'sensor.kitchen_temperature', area_id: 'kitchen' },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();

      const checked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );
      // One light is all this home has to control: the first page is that light.
      expect(document.querySelector('#add-page-room').value).toBe('');
      expect(checked()).toEqual(['light.kitchen_ceiling']);

      const room = document.querySelector('#add-page-room');
      room.value = 'kitchen';
      room.onchange();
      expect(document.querySelector('#add-page-name').value).toBe('Kitchen');
      expect(checked()).toEqual(['light.kitchen_ceiling']);
      // The setting is still listed for anyone who wants it.
      expect(document.querySelector('input[value="switch.kitchen_child_lock"]')).not.toBeNull();
    });

    it('shows All entities when no room has anything to control', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: entities,
            'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
            'config/entity_registry/list': [{ entity_id: 'sensor.temperature', area_id: 'office' }],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();

      expect(document.querySelector('#add-page-room').value).toBe('');
      // One noun with the list it names: the page is of entities.
      expect(document.querySelector('#add-page-name').value).toBe('My entities');
    });

    it('excludes hidden and disabled devices from All entities and its defaults', async () => {
      const states = [
        ...entities,
        { entity_id: 'light.hidden', state: 'on', attributes: {} },
        { entity_id: 'light.disabled', state: 'on', attributes: {} },
      ];
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: states,
            'config/area_registry/list': [],
            'config/entity_registry/list': [
              { entity_id: 'light.hidden', hidden_by: 'user' },
              { entity_id: 'light.disabled', disabled_by: 'integration' },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      document.querySelector('.room-show-all input').click();
      expect(document.querySelectorAll('.room-entity-list input')).toHaveLength(3);
      expect(document.querySelector('input[value="light.hidden"]')).toBeNull();
      expect(document.querySelector('input[value="light.disabled"]')).toBeNull();
      expect(document.querySelectorAll('.room-entity-list input:checked')).toHaveLength(1);
    });
    it('waits for authentication before requesting devices and stops waiting after cancel', async () => {
      jest.useFakeTimers();
      const connection = require('../../src/websocket.js').isConnected;
      connection.mockReturnValue(false);
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states' ? { success: true, result: entities } : { success: false }
        )
      );
      ui.showAddPageModal({ starter: true });
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'Connecting to Home Assistant...'
      );
      expect(mockRequest).not.toHaveBeenCalled();
      expect(document.querySelector('#add-page-save-btn').disabled).toBe(true);
      connection.mockReturnValue(true);
      await jest.advanceTimersByTimeAsync(100);
      await flush();
      expect(document.querySelectorAll('.room-entity-list input')).toHaveLength(2);
      expect(document.querySelector('#add-page-save-btn').disabled).toBe(false);
      document.querySelector('#add-page-cancel-btn').click();
      connection.mockReturnValue(false);
      mockRequest.mockClear();
      ui.showAddPageModal({ starter: true });
      document.querySelector('#add-page-cancel-btn').click();
      connection.mockReturnValue(true);
      await jest.advanceTimersByTimeAsync(200);
      expect(mockRequest).not.toHaveBeenCalled();
      jest.useRealTimers();
    });
    it('offers an enabled retry after a connection timeout', async () => {
      jest.useFakeTimers();
      require('../../src/websocket.js').isConnected.mockReturnValue(false);
      ui.showAddPageModal({ starter: true });
      await jest.advanceTimersByTimeAsync(15000);
      expect(document.querySelector('.room-dashboard button').textContent).toBe('Retry');
      expect(document.querySelector('.room-dashboard button').disabled).toBe(false);
      expect(mockRequest).not.toHaveBeenCalled();
      jest.useRealTimers();
    });
    describe('in a home with a thousand entities', () => {
      const many = Array.from({ length: 1000 }, (_, index) => ({
        entity_id: `light.device_${String(index).padStart(4, '0')}`,
        state: 'off',
        attributes: {},
      }));
      const rows = () => document.querySelectorAll('.room-entity-list input');
      beforeEach(() => {
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve(
            type === 'get_states' ? { success: true, result: many } : { success: false }
          )
        );
      });

      it('draws the first hundred and says how many there are, and keeps every tick', async () => {
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(rows()).toHaveLength(100);
        expect(document.querySelector('.room-list-note').textContent).toBe(
          'Showing the first 100 of 1,000 entities. Type to narrow them.'
        );
        // Eight are suggested from along the thousand, and head the list where they can be seen.
        expect(
          [...rows()].slice(0, 9).map((input) => [input.value.slice(-4), input.checked])
        ).toEqual([
          ['0100', true],
          ['0166', true],
          ['0300', true],
          ['0499', true],
          ['0500', true],
          ['0700', true],
          ['0833', true],
          ['0900', true],
          ['0000', false],
        ]);
        rows().forEach((input) => {
          if (!input.checked) input.click();
        });
        // A row past the hundred is ticked from a search, and its tick stays once it is cleared.
        searchFor('device_0999');
        expect(rows()).toHaveLength(1);
        expect(document.querySelector('.room-list-note').textContent).toBe('');
        rows()[0].click();
        searchFor('');

        expect(document.querySelectorAll('.room-preview-tile')).toHaveLength(8);
        expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
          'And 93 more entities'
        );
        document.querySelector('#add-page-save-btn').click();
        await flush();
        const saved = state.CONFIG.customTabs.find((page) => page.name === 'My entities');
        expect(saved.entityIds).toHaveLength(101);
        expect(saved.entityIds).toContain('light.device_0999');
      });

      it('narrows the list once typing pauses, not on every key', async () => {
        ui.showAddPageModal({ starter: true });
        await flush();

        jest.useFakeTimers();
        try {
          // Each key starts the wait again, so keys closer together than it narrow nothing.
          for (const text of ['d', 'de', 'dev', 'device_000']) {
            typeSearch(text);
            jest.advanceTimersByTime(SEARCH_DELAY_MS - 1);
          }
          expect(rows()).toHaveLength(100);

          jest.advanceTimersByTime(1);
          expect(rows()).toHaveLength(10);
        } finally {
          jest.useRealTimers();
        }
      });
    });
    // Load rooms disables itself while it waits, which in Chromium drops the keyboard's focus to
    // <body>; the next Tab then started again at the top of the dialog.
    describe('keeping the keyboard in place while rooms load', () => {
      let restoreDisable;
      beforeEach(() => {
        restoreDisable = blurFocusedControlsOnDisable();
        // Not connected when the dialog opens, so it waits for the button to be pressed.
        require('../../src/websocket.js').isConnected.mockReturnValue(false);
      });
      afterEach(() => restoreDisable());

      const pressLoadRooms = async () => {
        ui.showAddPageModal();
        const loadRooms = document.querySelector('.room-dashboard button');
        loadRooms.focus();
        await loadRooms.onclick();
        return loadRooms;
      };

      it('puts focus back on the button when it comes back as Retry', async () => {
        mockRequest.mockRejectedValue(new Error('Disconnected'));

        const loadRooms = await pressLoadRooms();

        expect(loadRooms.textContent).toBe('Retry');
        expect(document.activeElement).toBe(loadRooms);
      });

      it('moves focus to the room picker it filled once the rooms are in', async () => {
        registryResponses();

        const loadRooms = await pressLoadRooms();

        expect(loadRooms.hidden).toBe(true);
        expect(document.activeElement).toBe(document.querySelector('#add-page-room'));
      });

      it('leaves focus alone when the person has moved on while the rooms loaded', async () => {
        registryResponses();
        ui.showAddPageModal();
        const loadRooms = document.querySelector('.room-dashboard button');
        loadRooms.focus();
        const loading = loadRooms.onclick();
        const name = document.querySelector('#add-page-name');
        name.focus();
        await loading;

        expect(document.activeElement).toBe(name);
      });
    });

    it('offers retry when device states are not ready', async () => {
      mockRequest.mockRejectedValueOnce(new Error('not connected'));
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('.room-dashboard button').textContent).toBe('Retry');
      expect(document.querySelector('.room-dashboard button').disabled).toBe(false);
    });

    it('leaves the starter able to save a named page after the rooms fail to load', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
      });
      mockRequest.mockRejectedValue(new Error('Home Assistant is slow'));
      ui.showAddPageModal({ starter: true });
      await flush();

      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toContain(
        'Could not load rooms'
      );
      const save = document.querySelector('#add-page-save-btn');
      expect(save.disabled).toBe(false);

      document.querySelector('#add-page-name').value = 'Attic';
      save.click();
      await flush();
      expect(state.CONFIG.customTabs).toEqual([{ id: 'default', name: 'Attic', entityIds: [] }]);
    });

    it('says an empty page name is missing instead of doing nothing', async () => {
      ui.showAddPageModal();
      const input = document.querySelector('#add-page-name');
      const error = document.querySelector('#add-page-name-error');
      expect(error.hidden).toBe(true);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
      const pages = state.CONFIG.customTabs;

      document.querySelector('#add-page-save-btn').click();
      expect(error.hidden).toBe(false);
      expect(error.textContent).toBe('Enter page name');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')).toBe('add-page-name-error');
      expect(document.activeElement).toBe(input);
      expect(state.CONFIG.customTabs).toBe(pages);

      input.value = 'A';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(error.hidden).toBe(true);
      expect(input.hasAttribute('aria-invalid')).toBe(false);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
    });

    describe('when the page name is filled in for the person', () => {
      const submitEmptyName = () => {
        const input = document.querySelector('#add-page-name');
        input.value = '';
        document.querySelector('#add-page-save-btn').click();
        expect(document.querySelector('#add-page-name-error').hidden).toBe(false);
        expect(input.getAttribute('aria-invalid')).toBe('true');
        return input;
      };
      const expectNameValid = (input) => {
        expect(document.querySelector('#add-page-name-error').hidden).toBe(true);
        expect(input.hasAttribute('aria-invalid')).toBe(false);
        expect(input.hasAttribute('aria-describedby')).toBe(false);
      };

      it('stops calling the name missing once a quick pick supplies it', () => {
        ui.showAddPageModal();
        const input = submitEmptyName();

        document.querySelector('.qa-add-chip[data-name="Office"]').click();
        expect(input.value).toBe('Office');
        expectNameValid(input);
      });

      it('stops calling the name missing once a quick pick supplies it along with its room', async () => {
        registryResponses();
        ui.showAddPageModal();
        await flush();
        const input = submitEmptyName();

        document.querySelector('.qa-add-chip[data-name="Kitchen"]').click();
        expect(document.querySelector('#add-page-room').value).toBe('kitchen');
        expect(input.value).toBe('Kitchen');
        expectNameValid(input);
      });

      it('stops calling the name missing once choosing a room supplies it', async () => {
        registryResponses();
        ui.showAddPageModal();
        await flush();
        const input = submitEmptyName();

        const room = document.querySelector('#add-page-room');
        room.value = 'office';
        room.onchange();
        expect(input.value).toBe('Office');
        expectNameValid(input);
      });

      it('keeps saying the name is missing while a room leaves it empty', async () => {
        registryResponses();
        ui.showAddPageModal();
        await flush();
        const input = submitEmptyName();

        const room = document.querySelector('#add-page-room');
        room.value = '';
        room.onchange();
        expect(input.value).toBe('');
        expect(document.querySelector('#add-page-name-error').hidden).toBe(false);
        expect(input.getAttribute('aria-invalid')).toBe('true');
      });
    });

    it('is named by its heading, with Cancel before Add Page in both order and look', () => {
      ui.showAddPageModal();
      const modal = document.getElementById('add-page-modal');
      expect(modal.getAttribute('aria-labelledby')).toBe('add-page-title');
      expect(document.getElementById('add-page-title').textContent).toBe('Add page');
      expect(
        [...modal.querySelectorAll('.modal-footer button')].map((button) => button.id)
      ).toEqual(['add-page-cancel-btn', 'add-page-save-btn']);
    });

    describe('keyboard', () => {
      const press = (target, key) => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event;
      };
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

      it('starts on the page name, where typing begins', async () => {
        ui.showAddPageModal();
        await settle();

        expect(document.activeElement).toBe(document.getElementById('add-page-name'));
        expect(document.getElementById('add-page-modal').getAttribute('role')).toBe('dialog');
      });

      it('closes on Escape and on the backdrop, and the Escape goes no further', async () => {
        ui.showAddPageModal();
        await settle();
        const pageEscape = jest.fn();
        document.addEventListener('keydown', pageEscape);

        expect(press(document.activeElement, 'Escape').defaultPrevented).toBe(true);
        await settle();
        expect(document.getElementById('add-page-modal')).toBeNull();
        expect(pageEscape).not.toHaveBeenCalled();
        document.removeEventListener('keydown', pageEscape);

        ui.showAddPageModal();
        document.getElementById('add-page-modal').click();
        await settle();
        expect(document.getElementById('add-page-modal')).toBeNull();
      });

      it('adds the page on Enter in the name field, and says what is missing when it is empty', async () => {
        ui.showAddPageModal();
        await settle();
        const input = document.getElementById('add-page-name');

        input.value = '';
        press(input, 'Enter');
        expect(document.getElementById('add-page-name-error').hidden).toBe(false);
        expect(document.activeElement).toBe(input);
        expect(document.getElementById('add-page-modal')).not.toBeNull();
      });

      it('keeps Tab inside, and leaves Enter on a button to that button', async () => {
        ui.showAddPageModal();
        await settle();
        const modal = document.getElementById('add-page-modal');
        const cancel = document.getElementById('add-page-cancel-btn');
        const save = document.getElementById('add-page-save-btn');
        const first = modal.querySelector('.close-btn');

        expect(press(cancel, 'Enter').defaultPrevented).toBe(false);
        save.focus();
        const forward = press(save, 'Tab');
        expect(forward.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(first);
      });
    });

    it('names the group of quick picks', () => {
      ui.showAddPageModal();
      const chips = document.querySelector('.qa-add-chips');
      expect(chips.getAttribute('role')).toBe('group');
      const label = document.getElementById(chips.getAttribute('aria-labelledby'));
      expect(label.textContent).toBe('Quick picks');
      expect(label.tagName).toBe('SPAN');
    });

    // The homes the Starter is checked against (tests/fixtures/starter-homes.js): what it opens
    // on in each, and what the first page, or pages, come out as.
    describe('in homes of 10, 114 and 595 entities', () => {
      const {
        tenEntityHome,
        bungalow,
        houseWithoutRooms,
        largeHouse,
      } = require('../fixtures/starter-homes.js');
      const answerWith = (home) =>
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve({
            success: true,
            result: {
              get_states: home.states,
              'config/area_registry/list': home.areas,
              'config/entity_registry/list': home.entities,
              'config/device_registry/list': home.devices,
            }[type],
          })
        );
      const openStarter = async (home) => {
        state.setConfig({
          ...state.CONFIG,
          customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
          activeTabId: 'default',
        });
        answerWith(home);
        ui.showAddPageModal({ starter: true });
        await flush();
      };
      const save = async () => {
        document.querySelector('#add-page-save-btn').click();
        await flush();
      };
      const ticked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );
      const roomRows = () => [...document.querySelectorAll('.starter-room-list label')];
      const roomBox = (areaId) =>
        document.querySelector(`.starter-room-list input[value="${areaId}"]`);
      const domainOf = (id) => id.split('.')[0];

      it('puts every control of the flat on its first page', async () => {
        await openStarter(tenEntityHome());

        // Not one room of it: the picker is on "All entities", and its rooms are still there.
        const room = document.querySelector('#add-page-room');
        expect(room.value).toBe('');
        expect(room.hidden).toBe(false);
        expect([...room.options].map((option) => option.textContent)).toEqual([
          'All entities',
          'Bedroom',
          'Kitchen',
          'Living room',
        ]);
        expect(document.querySelector('.starter-room-list').hidden).toBe(true);
        expect(ticked()).toHaveLength(7);
        expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
          'Page preview: 7 entities'
        );

        await save();
        expect(state.CONFIG.customTabs).toEqual([
          {
            id: 'default',
            name: 'My entities',
            entityIds: [
              // Lights, then the switch, then the rest, each by name; the TV last.
              'light.bedroom_ceiling',
              'light.bedside_lamp',
              'light.kitchen_light',
              'light.living_room_light',
              'switch.coffee_machine',
              'fan.bedroom_fan',
              'media_player.living_room_tv',
            ],
          },
        ]);
      });

      it('keeps lights first and the speaker last when the person ticks one more', async () => {
        await openStarter(largeHouse({ rooms: true }));
        // The kitchen's fifth light is the one its page of eight left out.
        document.querySelector('.room-entity-list input[value="light.kitchen_spots"]').click();

        await save();
        expect(state.CONFIG.customTabs[0].entityIds.map(domainOf)).toEqual([
          'light',
          'light',
          'light',
          'light',
          'light',
          'switch',
          'climate',
          'cover',
          'media_player',
        ]);
      });

      it('puts all twelve controls of the bungalow on its first page, appliances too', async () => {
        await openStarter(bungalow());

        expect(document.querySelector('#add-page-room').value).toBe('');
        expect(document.querySelector('.starter-room-list').hidden).toBe(true);
        // More than the eight a chosen page holds, and not only lights and switches.
        expect(ticked()).toHaveLength(12);
        expect(ticked()).toEqual(
          expect.arrayContaining([
            'vacuum.robot_vacuum',
            'humidifier.bathroom_dehumidifier',
            'water_heater.boiler',
          ])
        );

        await save();
        expect(state.CONFIG.customTabs[0].entityIds).toHaveLength(12);
        expect(state.CONFIG.customTabs[0].entityIds.slice(-4)).toEqual([
          'vacuum.robot_vacuum',
          'humidifier.bathroom_dehumidifier',
          'water_heater.boiler',
          'media_player.living_room_tv',
        ]);
      });

      it('gives the bungalow its rooms to tick once it has a thirteenth control', async () => {
        await openStarter(bungalow({ porchLight: true }));

        expect(document.querySelector('.starter-room-list').hidden).toBe(false);
        expect(roomRows().map((row) => row.textContent)).toEqual([
          'Bathroom 3 controls',
          'Bedroom 3 controls',
          'Hallway 3 controls',
          'Kitchen 2 controls',
          'Living room 2 controls',
        ]);
      });

      it('chooses a first page for the house with no rooms that is not its first eight names', async () => {
        await openStarter(houseWithoutRooms());

        expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
          'No rooms are set up in Home Assistant yet. Choose from your entities instead.'
        );
        expect(document.querySelector('.starter-room-list').hidden).toBe(true);
        expect(ticked()).toHaveLength(8);

        await save();
        const [page] = state.CONFIG.customTabs;
        expect(page.name).toBe('My entities');
        expect(page.entityIds).toEqual([
          'light.kitchen_ceiling',
          'light.living_room_lamp',
          'light.office_strip',
          expect.stringMatching(/^light\./),
          'switch.office_outlet',
          'climate.central_heating',
          expect.stringMatching(/^(climate|fan|cover)\./),
          'media_player.apple_tv',
        ]);
      });

      it('chooses eight from along the large house with no rooms', async () => {
        await openStarter(largeHouse());

        // The list draws its first hundred rows; the preview counts every tick.
        expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
          'Page preview: 8 entities'
        );
        await save();
        const { entityIds } = state.CONFIG.customTabs[0];
        expect(entityIds.slice(0, 2)).toEqual([
          'light.kitchen_ceiling',
          'light.living_room_ceiling',
        ]);
        expect(entityIds.filter((id) => id.startsWith('light.attic'))).toEqual([]);
        expect(entityIds.map(domainOf).filter((domain) => domain === 'media_player')).toEqual([
          'media_player',
        ]);
      });

      describe('the large house with its 30 rooms', () => {
        it('lists the rooms to tick, each with how much it has to control, in place of the one-room picker', async () => {
          await openStarter(largeHouse({ rooms: true }));

          expect(document.querySelector('#add-page-room').hidden).toBe(true);
          expect(document.querySelector('label[for="add-page-room"]').hidden).toBe(true);
          const list = document.querySelector('.starter-room-list');
          expect(list.hidden).toBe(false);
          expect(list.getAttribute('role')).toBe('group');
          expect(document.getElementById(list.getAttribute('aria-labelledby')).textContent).toBe(
            'Rooms'
          );
          expect(document.getElementById(list.getAttribute('aria-describedby')).textContent).toBe(
            'Each room you select becomes a page.'
          );
          expect(roomRows()).toHaveLength(30);
          expect(
            roomRows()
              .slice(0, 3)
              .map((row) => row.textContent)
          ).toEqual(['Attic 11 controls', 'Basement 9 controls', 'Bathroom 10 controls']);
          // It starts on one room, the way it did, and that room's list is the page: of the rooms
          // with the most to control, the one where a light is on.
          expect([...list.querySelectorAll('input:checked')].map((input) => input.value)).toEqual([
            'kitchen',
          ]);
          expect(document.querySelector('#add-page-name').value).toBe('Kitchen');
          expect(ticked()).toHaveLength(8);
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add page');
        });

        it('makes a page for each room ticked, named after it, in one save', async () => {
          await openStarter(largeHouse({ rooms: true }));
          roomBox('living_room').click();

          // Pages are named after their rooms and filled for them: no one name, no one list.
          expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(true);
          expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(true);
          expect(document.querySelector('.room-entity-list').hidden).toBe(true);
          expect(document.querySelector('.room-device-search').hidden).toBe(true);
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add 2 pages');
          expect(document.querySelector('.room-dashboard-preview').textContent).toBe(
            'Page preview: 2 pagesKitchen — 8 entitiesLiving room — 8 entities'
          );

          mockElectronAPI.updateConfig.mockClear();
          await save();

          expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
          expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual([
            'Kitchen',
            'Living room',
          ]);
          // The empty first page became the first room's, and is the one left showing.
          expect(state.CONFIG.customTabs[0].id).toBe('default');
          expect(state.CONFIG.activeTabId).toBe('default');
          expect(state.CONFIG.customTabs[0].entityIds).toEqual([
            // The light that is on, then three of the other four; one socket of the three-gang.
            'light.kitchen_ceiling',
            'light.kitchen_lamp',
            'light.kitchen_strip',
            'light.kitchen_wall_light',
            'switch.kitchen_socket_1',
            'climate.kitchen_radiator',
            'cover.kitchen_blind',
            'media_player.kitchen_speaker',
          ]);
          expect(state.CONFIG.customTabs[1].entityIds).toHaveLength(8);
          expect(
            state.CONFIG.customTabs[1].entityIds.every((id) => id.includes('living_room'))
          ).toBe(true);
          expect(dialogs.showToast).toHaveBeenCalledWith('2 pages added', 'success', 1600);
          expect(document.querySelector('#add-page-modal')).toBeNull();
        });

        it('goes back to one page, with its name and its list, when one room is left ticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          roomBox('living_room').click();
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add 2 pages');

          roomBox('kitchen').click();

          expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(
            false
          );
          expect(document.querySelector('#add-page-name').value).toBe('Living room');
          expect(document.querySelector('.room-entity-list').hidden).toBe(false);
          expect(document.querySelector('.room-device-search').hidden).toBe(false);
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add page');
          expect(ticked()).toHaveLength(8);
          expect(ticked()).toContain('light.living_room_ceiling');

          // With none ticked it is the Starter's choice from the whole house.
          roomBox('living_room').click();
          expect(document.querySelector('#add-page-name').value).toBe('My entities');
          expect(ticked()).toHaveLength(8);
          expect(ticked().slice(0, 2)).toEqual([
            'light.kitchen_ceiling',
            'light.living_room_ceiling',
          ]);
        });

        it('keeps the one-room picker when it fills an empty page beside pages that are there', async () => {
          state.setConfig({
            ...state.CONFIG,
            customTabs: [
              { id: 'spare', name: 'Spare', entityIds: [] },
              { id: 'home', name: 'Home', entityIds: ['light.kitchen_ceiling'] },
            ],
            activeTabId: 'spare',
          });
          answerWith(largeHouse({ rooms: true }));
          ui.showAddPageModal({ starter: true });
          await flush();

          expect(document.querySelector('.starter-room-list').hidden).toBe(true);
          expect(document.querySelector('#add-page-room').hidden).toBe(false);
          expect(document.querySelector('#add-page-room').value).toBe('kitchen');
          expect(document.querySelector('#add-page-name').value).toBe('Spare');
        });

        it('keeps what the person chose for the room on screen when a second room is ticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          const entityBox = (id) =>
            document.querySelector(`.room-entity-list input[value="${id}"]`);
          entityBox('light.kitchen_ceiling').click();
          entityBox('sensor.kitchen_temperature').click();
          const name = document.querySelector('#add-page-name');
          name.value = 'Downstairs';
          name.dispatchEvent(new Event('input', { bubbles: true }));

          roomBox('living_room').click();
          expect(document.querySelector('.room-dashboard-preview').textContent).toBe(
            'Page preview: 2 pagesDownstairs — 8 entitiesLiving room — 8 entities'
          );

          // Back to the kitchen alone, its list is as they left it.
          roomBox('living_room').click();
          expect(name.value).toBe('Downstairs');
          expect(ticked()).not.toContain('light.kitchen_ceiling');
          expect(ticked()).toContain('sensor.kitchen_temperature');

          roomBox('living_room').click();
          await save();
          expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual([
            'Downstairs',
            'Living room',
          ]);
          const [kitchen, livingRoom] = state.CONFIG.customTabs;
          expect(kitchen.entityIds).not.toContain('light.kitchen_ceiling');
          expect(kitchen.entityIds.at(-1)).toBe('sensor.kitchen_temperature');
          // The other room is the Starter's choice.
          expect(livingRoom.entityIds[0]).toBe('light.living_room_ceiling');
        });

        it('keeps a room page the person emptied as empty when a second room is ticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          ticked().forEach((id) => {
            document.querySelector(`.room-entity-list input[value="${id}"]`).click();
          });

          roomBox('living_room').click();
          expect(document.querySelector('.room-dashboard-preview').textContent).toBe(
            'Page preview: 2 pagesKitchen — 0 entitiesLiving room — 8 entities'
          );

          await save();
          const [kitchen, livingRoom] = state.CONFIG.customTabs;
          expect(kitchen.entityIds).toEqual([]);
          expect(livingRoom.entityIds).toHaveLength(8);
        });

        it('forgets those choices once that room is unticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          document.querySelector('.room-entity-list input[value="light.kitchen_ceiling"]').click();
          roomBox('living_room').click();
          roomBox('attic').click();
          roomBox('kitchen').click();
          roomBox('kitchen').click();

          await save();
          const kitchen = state.CONFIG.customTabs.find((page) => page.name === 'Kitchen');
          expect(kitchen.entityIds).toContain('light.kitchen_ceiling');
        });

        it('offers no quick picks beside the list of rooms, which is every one of them', async () => {
          await openStarter(largeHouse({ rooms: true }));

          expect(roomRows()).toHaveLength(30);
          expect(document.querySelectorAll('.qa-add-chip')).toHaveLength(0);
          expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(true);

          // Nor when a second room is ticked and unticked again.
          roomBox('living_room').click();
          roomBox('living_room').click();
          expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(true);
          expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(
            false
          );
        });

        it('needs no page name for pages named after their rooms', async () => {
          await openStarter(largeHouse({ rooms: true }));
          const name = document.querySelector('#add-page-name');
          name.value = '';
          name.dispatchEvent(new Event('input', { bubbles: true }));
          roomBox('living_room').click();

          await save();

          expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual([
            'Kitchen',
            'Living room',
          ]);
        });

        it('puts focus on the save button when saving several pages fails', async () => {
          await openStarter(largeHouse({ rooms: true }));
          roomBox('living_room').click();
          mockElectronAPI.updateConfig.mockResolvedValueOnce({
            success: false,
            error: 'Disk full',
          });

          await save();

          expect(document.querySelector('#add-page-modal')).not.toBeNull();
          expect(document.activeElement).toBe(document.querySelector('#add-page-save-btn'));
        });

        it('moves focus to the first room when a Retry brings the rooms in', async () => {
          const restoreDisable = blurFocusedControlsOnDisable();
          try {
            state.setConfig({
              ...state.CONFIG,
              customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
              activeTabId: 'default',
            });
            answerWith(largeHouse({ rooms: true }));
            mockRequest.mockRejectedValueOnce(new Error('not connected'));
            ui.showAddPageModal({ starter: true });
            await flush();
            const retry = document.querySelector('.room-dashboard button');
            expect(retry.textContent).toBe('Retry');

            retry.focus();
            await retry.onclick();

            expect(document.querySelector('#add-page-room').hidden).toBe(true);
            expect(document.activeElement).toBe(roomBox('attic'));
          } finally {
            restoreDisable();
          }
        });
      });
    });

    describe('filling an empty page beside other pages', () => {
      const pagesWithEmpty = () => ({
        ...state.CONFIG,
        customTabs: [
          { id: 'garage', name: 'Garage', entityIds: [] },
          { id: 'home', name: 'Home', entityIds: ['light.desk'] },
        ],
        activeTabId: 'garage',
      });

      it('says it fills the page and keeps the page its name', async () => {
        state.setConfig(pagesWithEmpty());
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(document.getElementById('add-page-title').textContent).toBe('Fill this page');
        expect(document.querySelector('#add-page-save-btn').textContent).toBe('Fill this page');
        // Choosing a room (the dialog picked one) does not rename the page.
        // (Both rooms have one light; the office's is on.)
        expect(document.querySelector('#add-page-room').value).toBe('office');
        expect(document.querySelector('#add-page-name').value).toBe('Garage');

        document.querySelector('#add-page-save-btn').click();
        await flush();
        expect(state.CONFIG.customTabs).toEqual([
          { id: 'garage', name: 'Garage', entityIds: ['light.desk'] },
          { id: 'home', name: 'Home', entityIds: ['light.desk'] },
        ]);
        // A page the person made and named, now with something on it: updated, not added.
        expect(dialogs.showToast).toHaveBeenCalledWith('Page updated', 'success', 1600);
        expect(dialogs.showToast).not.toHaveBeenCalledWith('Page added', 'success', 1600);
      });

      it('still lets the person type another name', async () => {
        state.setConfig(pagesWithEmpty());
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        document.querySelector('#add-page-name').value = 'Workshop';
        document.querySelector('#add-page-save-btn').click();
        await flush();
        expect(state.CONFIG.customTabs[0].name).toBe('Workshop');
        expect(state.CONFIG.customTabs).toHaveLength(2);
      });

      it('keeps the first-run wording and name for the only page', async () => {
        state.setConfig({
          ...state.CONFIG,
          customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
          activeTabId: 'default',
        });
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        expect(document.getElementById('add-page-title').textContent).toBe('Add page');
        expect(document.querySelector('#add-page-name').value).toBe('My entities');
      });
    });
  });

  describe('dashboard recovery', () => {
    it('keeps the current layout and restore points when persistence fails', async () => {
      const { rememberDashboard, readDashboardHistory } = require('../../src/dashboard-history.js');
      localStorage.clear();
      const current = {
        ...state.CONFIG,
        customTabs: [{ id: 'current', name: 'Current', entityIds: [] }],
      };
      const previous = {
        ...current,
        customTabs: [{ id: 'previous', name: 'Previous', entityIds: [] }],
      };
      state.setConfig(current);
      rememberDashboard(previous, current);
      const entries = readDashboardHistory(current);
      mockElectronAPI.updateConfig.mockResolvedValueOnce({ success: false, error: 'Disk full' });
      await expect(ui.restoreDashboard(entries[0].layout)).rejects.toThrow('Disk full');
      expect(state.CONFIG.customTabs).toEqual(current.customTabs);
      expect(readDashboardHistory(current)).toEqual(entries);
    });

    it('gives the layout a restore or an Undo replaces a restore point, however soon after an edit', async () => {
      const { rememberDashboard, readRestorePoints } = require('../../src/dashboard-history.js');
      // Edits less than 30 s apart share a restore point. Only Date is faked.
      jest.useFakeTimers({
        now: new Date('2030-01-01T10:00:00Z'),
        doNotFake: [
          'nextTick',
          'setImmediate',
          'clearImmediate',
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'queueMicrotask',
          'requestAnimationFrame',
          'cancelAnimationFrame',
          'requestIdleCallback',
          'cancelIdleCallback',
          'performance',
          'hrtime',
        ],
      });
      try {
        // An earlier test's last edit still waits to become a restore point. Let it settle, as
        // closing the app does, before starting from an empty list.
        window.dispatchEvent(new Event('pagehide'));
        localStorage.clear();
        const tabs = (...ids) => ids.map((id) => ({ id, name: id, entityIds: [] }));
        const pages = () =>
          readRestorePoints(state.CONFIG).map((point) =>
            point.layout.customTabs.map((tab) => tab.id).join('+')
          );
        mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        const original = { ...state.CONFIG, customTabs: tabs('one'), activeTabId: 'one' };
        const edited = { ...original, customTabs: tabs('one', 'two') };
        rememberDashboard(original, edited);
        state.setConfig(edited);

        jest.setSystemTime(Date.now() + 5000);
        await ui.restoreDashboard({ customTabs: tabs('three') });
        expect(pages()).toEqual(['one+two', 'one']);

        jest.setSystemTime(Date.now() + 5000);
        await ui.restoreDashboard({ customTabs: tabs('one', 'two') }, { undo: true });
        expect(pages()).toEqual(['three', 'one+two', 'one']);
        expect(readRestorePoints(state.CONFIG)[0].undone).toBe(true);
      } finally {
        localStorage.clear();
        jest.useRealTimers();
      }
    });

    it('waits for a Quick Access save to finish, but not for other config writes', async () => {
      const configStore = require('../../src/config-store.js').default;
      const tabs = (...ids) => ids.map((id) => ({ id, name: id, entityIds: [] }));
      const answers = [];
      mockElectronAPI.updateConfig.mockImplementation(
        (patch) =>
          new Promise((resolve) => {
            answers.push(() => resolve({ ...state.CONFIG, ...patch }));
          })
      );
      state.setConfig({ ...state.CONFIG, customTabs: tabs('one', 'two'), activeTabId: 'one' });

      // A section collapsed, say: not a dashboard save, so a restore need not wait for it.
      const otherWrite = configStore.update({ opacity: 0.5 });
      const restored = ui.restoreDashboard({ customTabs: tabs('three') });
      answers.splice(0).forEach((answer) => answer());
      await Promise.all([otherWrite, restored]);
      expect(state.CONFIG.customTabs.map((tab) => tab.id)).toEqual(['three']);

      // A Quick Access save is one: the restore would be built on a layout not yet stored.
      state.setConfig({ ...state.CONFIG, customTabs: tabs('three', 'four'), activeTabId: 'three' });
      const switched = ui.switchQuickAccessPage('four');
      await expect(ui.restoreDashboard({ customTabs: tabs('one') })).rejects.toThrow(
        'Wait for the current dashboard save to finish.'
      );
      answers.splice(0).forEach((answer) => answer());
      await switched;
      const restoredAfter = ui.restoreDashboard({ customTabs: tabs('one') });
      answers.splice(0).forEach((answer) => answer());
      await restoredAfter;
      expect(state.CONFIG.customTabs.map((tab) => tab.id)).toEqual(['one']);
    });

    it('restores dashboard fields while preserving local authorization and hotkeys', async () => {
      const current = {
        ...state.CONFIG,
        customTabs: [{ id: 'current', name: 'Current', entityIds: [] }],
      };
      state.setConfig(current);
      mockElectronAPI.updateConfig.mockImplementationOnce(async (patch) => ({
        ...current,
        ...patch,
      }));
      await ui.restoreDashboard({
        customTabs: [{ id: 'previous', name: 'Previous', entityIds: ['light.office'] }],
        homeAssistant: { token: 'injected' },
        globalHotkeys: {},
      });
      expect(state.CONFIG.customTabs[0].id).toBe('previous');
      expect(state.CONFIG.homeAssistant).toEqual(current.homeAssistant);
      expect(state.CONFIG.globalHotkeys).toEqual(current.globalHotkeys);
    });

    it('returns to the page the restored layout was saved on, else a neighbouring page', async () => {
      const tabs = (...ids) => ids.map((id) => ({ id, name: id, entityIds: [] }));
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      // Undoing "add Bedroom" goes back to Kitchen, where the user added it from.
      state.setConfig({
        ...state.CONFIG,
        customTabs: tabs('default', 'kitchen', 'bedroom'),
        activeTabId: 'bedroom',
      });
      await ui.restoreDashboard(
        { customTabs: tabs('default', 'kitchen') },
        { activeTabId: 'kitchen' }
      );
      expect(state.CONFIG.activeTabId).toBe('kitchen');

      // Without a saved page, the page now in the removed page's position is shown, not "All".
      state.setConfig({
        ...state.CONFIG,
        customTabs: tabs('default', 'kitchen', 'bedroom', 'office'),
        activeTabId: 'bedroom',
      });
      await ui.restoreDashboard({ customTabs: tabs('default', 'kitchen', 'office') });
      expect(state.CONFIG.activeTabId).toBe('office');
    });
  });

  describe('executeHotkeyAction', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    });

    const flushAsync = async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(0);
      await Promise.resolve();
    };
    const getBedroomLightOnState = () => ({
      ...sampleStates['light.bedroom'],
      state: 'on',
      attributes: {
        ...sampleStates['light.bedroom'].attributes,
        friendly_name: 'Bedroom Light',
        brightness: 200,
      },
    });
    const getBedroomLightOffState = () => ({
      ...sampleStates['light.bedroom'],
      state: 'off',
      attributes: {
        ...sampleStates['light.bedroom'].attributes,
        friendly_name: 'Bedroom Light',
        brightness: 0,
      },
    });

    it('should execute toggle action', () => {
      const entity = {
        entity_id: 'light.bedroom',
        state: 'on',
      };

      ui.executeHotkeyAction(entity, 'toggle');

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.bedroom',
      });
    });

    it('opens light controls from the visible button without toggling the light', () => {
      state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
      state.setStates({ 'light.bedroom': getBedroomLightOnState() });
      ui.renderActiveTab();
      const button = document.querySelector(
        '[data-entity-id="light.bedroom"] .tile-details-button'
      );
      expect(button).toBeTruthy();
      mockCallService.mockClear();
      button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      button.click();
      expect(mockCallService).not.toHaveBeenCalled();
      expect(document.querySelector('.brightness-modal')).toBeTruthy();
    });

    it.each(['.rename-btn', '.remove-btn', '.desktop-pin-quick-toggle'])(
      'preserves %s focus through live replacement in reorganize mode',
      (selector) => {
        state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
        const original = getBedroomLightOnState();
        state.setStates({ 'light.bedroom': original });
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const button = document.querySelector(`#quick-controls ${selector}`);
        expect(button).not.toBeNull();
        button.focus();
        mockCallService.mockClear();
        const updated = { ...original, state: 'off' };
        state.setStates({ 'light.bedroom': updated });
        ui.updateEntityInUI(updated);
        const replacement = document.querySelector(`#quick-controls ${selector}`);
        expect(replacement).not.toBe(button);
        expect(document.activeElement).toBe(replacement);
        expect(mockCallService).not.toHaveBeenCalled();
      }
    );

    it('preserves Controls focus through live tile replacement and exposes sibling native actions', () => {
      state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
      const original = getBedroomLightOnState();
      state.setStates({ 'light.bedroom': original });
      ui.renderActiveTab();
      let tile = document.querySelector('#quick-controls [data-entity-id="light.bedroom"]');
      const details = tile.querySelector('.tile-details-button');
      expect(tile.getAttribute('role')).toBe('group');
      expect(tile.querySelector('.tile-primary-button')).toBeTruthy();
      expect(details.closest('[role="button"]')).toBeNull();
      details.focus();
      const updated = {
        ...original,
        state: 'off',
        attributes: {
          ...original.attributes,
          supported_features: 999,
          friendly_name: 'Renamed lamp',
        },
      };
      state.setStates({ 'light.bedroom': updated });
      ui.updateEntityInUI(updated);
      tile = document.querySelector('#quick-controls [data-entity-id="light.bedroom"]');
      expect(tile.querySelector('.tile-details-button')).not.toBe(details);
      expect(document.activeElement).toBe(tile.querySelector('.tile-details-button'));
      expect(document.activeElement.getAttribute('aria-label')).toContain('Renamed lamp');
      mockCallService.mockClear();
      for (const key of ['Enter', ' ']) {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
      expect(mockCallService).not.toHaveBeenCalled();
      // jsdom does not synthesize native button clicks from key events.
      document.activeElement.click();
      expect(document.querySelector('.brightness-modal')).toBeTruthy();
      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('should apply optimistic UI immediately and keep desired state during conflicting server updates', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      let resolveFirstCall;
      mockCallService.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstCall = resolve;
          })
      );

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');

      const optimisticTile = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(optimisticTile).toBeTruthy();
      expect(optimisticTile.textContent).toBe('Off');

      ui.updateEntityInUI(getBedroomLightOnState());
      const stillOptimisticTile = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(stillOptimisticTile.textContent).toBe('Off');

      ui.updateEntityInUI(getBedroomLightOffState());
      const reconciledTile = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(reconciledTile.textContent).toBe('Off');

      resolveFirstCall({});
      await flushAsync();
    });

    it('should keep the optimistic level after service acknowledgement until HA confirms the state', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();

      // The service response has settled, but an older state update must not restore 78%.
      ui.updateEntityInUI(getBedroomLightOnState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('Off');

      ui.updateEntityInUI(getBedroomLightOffState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('Off');
    });

    it('should ignore an out-of-order off update after a rapid toggle back on', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();
      await flushAsync();

      ui.updateEntityInUI(getBedroomLightOffState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('78%');

      ui.updateEntityInUI(getBedroomLightOnState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('78%');
    });

    it('should reuse the last confirmed brightness while an off light is turning on', () => {
      const entityId = 'light.cached_brightness';
      const onState = {
        entity_id: entityId,
        state: 'on',
        attributes: { friendly_name: 'Cached Brightness', brightness: 128 },
      };
      const offState = {
        entity_id: entityId,
        state: 'off',
        attributes: { friendly_name: 'Cached Brightness' },
      };
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: [entityId],
      });
      state.setStates({ [entityId]: onState });
      ui.renderActiveTab();

      state.setEntityState(offState);
      ui.updateEntityInUI(offState);
      mockCallService.mockImplementationOnce(() => new Promise(() => {}));
      ui.executeHotkeyAction(state.STATES[entityId], 'toggle');

      expect(
        document.querySelector(`.control-item[data-entity-id="${entityId}"] .control-state`)
          .textContent
      ).toBe('50%');
    });

    it('should revert optimistic state when service call fails', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      mockCallService.mockRejectedValueOnce(new Error('network timeout'));

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();
      await flushAsync();

      const tileState = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(tileState).toBeTruthy();
      expect(tileState.textContent).toContain('%');
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Failed to control'),
        'error',
        4000
      );
    });

    it.each([
      ['WebSocket not connected', 'warn'],
      ['WebSocket request timeout', 'warn'],
      ['Entity is read-only', 'error'],
    ])('logs a failed control (%s) at %s level', async (rawMessage, level) => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({ 'light.bedroom': getBedroomLightOnState() });
      ui.renderActiveTab();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        mockCallService.mockRejectedValueOnce(new Error(rawMessage));
        ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
        await flushAsync();
        await flushAsync();
        const logged = (spy) =>
          spy.mock.calls.some(([label]) => label === 'WebSocket service call failed:');
        expect(logged(warn)).toBe(level === 'warn');
        expect(logged(error)).toBe(level === 'error');
      } finally {
        warn.mockRestore();
        error.mockRestore();
      }
    });

    it.each([
      ['WebSocket not connected', 'Not connected to Home Assistant'],
      ['WebSocket request timeout', 'Home Assistant did not respond'],
      ['Entity is read-only', 'Entity is read-only'],
    ])('explains a failed control (%s) in user terms', async (rawMessage, shownMessage) => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({ 'light.bedroom': getBedroomLightOnState() });
      ui.renderActiveTab();
      mockCallService.mockRejectedValueOnce(new Error(rawMessage));

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();
      await flushAsync();

      const [message] = dialogs.showToast.mock.calls.at(-1);
      expect(message).toMatch(new RegExp(`^Failed to control .+: ${shownMessage}$`));
      expect(message).not.toContain('WebSocket');
    });

    it("keeps Home Assistant's English reason and the name in their own direction in Arabic", async () => {
      // In an Arabic toast the reason's full stop took the toast's direction and moved to the far
      // left of the line: ".powered on and connected to Home Assistant".
      const i18n = require('../../src/i18n.js');
      i18n.setLocaleBootstrap({
        activeLocale: 'ar',
        messages: {
          'Failed to control {{entityName}}: {{errorMessage}}':
            'تعذّر التحكم في {{entityName}}: {{errorMessage}}',
        },
      });
      try {
        state.setConfig({
          ...sampleConfig,
          ui: { ...sampleConfig.ui },
          favoriteEntities: ['light.bedroom'],
        });
        state.setStates({ 'light.bedroom': getBedroomLightOnState() });
        ui.renderActiveTab();
        mockCallService.mockRejectedValueOnce(new Error('The device did not respond.'));

        ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
        await flushAsync();
        await flushAsync();

        const [message] = dialogs.showToast.mock.calls.at(-1);
        expect(message).toBe(
          'تعذّر التحكم في \u2068Bedroom Light\u2069: \u2068The device did not respond.\u2069'
        );
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });
  });

  describe('the value-fit observer on sensor tiles', () => {
    // Readouts an earlier test left behind are not this test's.
    let earlier = new Set();
    const allWatchedReadouts = () =>
      resizeObservers.flatMap((observer) =>
        [...observer.targets].filter((target) =>
          target.classList?.contains('control-sensor-readout')
        )
      );
    const watchedReadouts = () => allWatchedReadouts().filter((target) => !earlier.has(target));
    const showPage = (id) => {
      const config = state.CONFIG;
      config.activeTabId = id;
      state.setConfig(config);
      ui.renderActiveTab();
    };

    beforeEach(() => {
      earlier = new Set(allWatchedReadouts());
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.temperature', 'light.bedroom'];
      config.customTabs = [
        { id: 'sensors', name: 'Sensors', entityIds: ['sensor.temperature'] },
        { id: 'lights', name: 'Lights', entityIds: ['light.bedroom'] },
      ];
      state.setConfig(config);
      state.setStates({
        'sensor.temperature': sampleStates['sensor.temperature'],
        'light.bedroom': sampleStates['light.bedroom'],
      });
    });

    it('lets go of the readouts of tiles a page switch removes, however often', () => {
      for (let round = 0; round < 3; round += 1) {
        showPage('sensors');
        expect(watchedReadouts()).toHaveLength(1);
        expect(watchedReadouts()[0].isConnected).toBe(true);
        showPage('lights');
        expect(watchedReadouts()).toEqual([]);
      }
    });

    it('lets go of a readout whose tile is drawn again', () => {
      showPage('sensors');
      const first = watchedReadouts()[0];
      ui.updateEntityInUI({ ...sampleStates['sensor.temperature'], state: 'unavailable' });
      ui.updateEntityInUI(sampleStates['sensor.temperature']);
      expect(watchedReadouts()).not.toContain(first);
      expect(watchedReadouts().every((readout) => readout.isConnected)).toBe(true);
    });

    it('lets go of a readout the observer reports leaving the page', () => {
      showPage('sensors');
      const [readout] = watchedReadouts();
      readout.closest('.control-item').remove();
      const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        callback(0);
        return 0;
      });
      try {
        reportResize(readout);
      } finally {
        frame.mockRestore();
      }
      expect(watchedReadouts()).toEqual([]);
    });
  });

  describe('Quick Access keyboard and filter polish', () => {
    it('keeps left and right arrows within the row on screen in both directions', () => {
      const ids = ['light.bedroom', 'switch.bedroom', 'light.living_room'];
      const config = state.CONFIG;
      config.favoriteEntities = ids;
      config.customTabs = [{ id: 'main', name: 'Main', entityIds: ids }];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates(Object.fromEntries(ids.map((id) => [id, sampleStates[id]])));
      ui.renderActiveTab();
      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));
      expect(tiles).toHaveLength(3);
      // Two tiles on the first row, the third wrapped onto the next.
      tiles.forEach((tile, index) => {
        tile.getBoundingClientRect = () => ({ top: index < 2 ? 0 : 100 });
      });
      const press = (tile, key) =>
        tile.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      const focusedTile = () => document.activeElement?.closest('.control-item');

      (tiles[1].querySelector('.tile-primary-button') || tiles[1]).focus();
      press(tiles[1], 'ArrowRight');
      expect(focusedTile()).not.toBe(tiles[2]);

      const container = document.getElementById('quick-controls');
      container.style.direction = 'rtl';
      try {
        press(tiles[1], 'ArrowLeft');
        expect(focusedTile()).not.toBe(tiles[2]);
        press(tiles[1], 'ArrowRight');
        expect(focusedTile()).toBe(tiles[0]);
      } finally {
        container.style.direction = '';
      }
    });

    it('uses roving tabindex and arrow keys without duplicating activation logic', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['light.bedroom', 'switch.bedroom'];
      config.customTabs = [
        { id: 'main', name: 'Main', entityIds: ['light.bedroom', 'switch.bedroom'] },
      ];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates({
        'light.bedroom': sampleStates['light.bedroom'],
        'switch.bedroom': sampleStates['switch.bedroom'],
      });

      ui.renderActiveTab();

      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));
      expect(tiles).toHaveLength(2);
      expect(tiles[0].querySelector('.tile-primary-button').getAttribute('tabindex')).toBe('0');
      expect(tiles[1].getAttribute('tabindex')).toBe('-1');

      tiles[0].dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          bubbles: true,
        })
      );

      expect(document.activeElement).toBe(tiles[1]);
      expect(tiles[0].querySelector('.tile-primary-button').getAttribute('tabindex')).toBe('-1');
      expect(tiles[1].getAttribute('tabindex')).toBe('0');

      tiles[1].dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
        })
      );

      expect(mockCallService).toHaveBeenCalledWith('switch', 'turn_off', {
        entity_id: 'switch.bedroom',
      });
    });

    it('runs a tile once for a held Enter or Space, and still keeps the key from scrolling', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['script.chime', 'switch.bedroom'];
      config.customTabs = [
        { id: 'main', name: 'Main', entityIds: ['script.chime', 'switch.bedroom'] },
      ];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates({
        'script.chime': {
          entity_id: 'script.chime',
          state: 'off',
          attributes: { friendly_name: 'Chime' },
        },
        'switch.bedroom': sampleStates['switch.bedroom'],
      });
      ui.renderActiveTab();
      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));

      for (const [tile, key] of [
        [tiles[0], 'Enter'],
        [tiles[1], ' '],
      ]) {
        const presses = [false, true, true, true].map(
          (repeat) => new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })
        );
        presses.forEach((press) => tile.dispatchEvent(press));
        expect(presses.every((press) => press.defaultPrevented)).toBe(true);
      }

      expect(mockCallService.mock.calls.map(([domain, service]) => `${domain}.${service}`)).toEqual(
        ['script.turn_on', 'switch.turn_off']
      );
    });

    describe('a press on a tile', () => {
      const press = (type, target) =>
        target.dispatchEvent(new MouseEvent(type, { button: 0, bubbles: true, cancelable: true }));
      const renderLights = () => {
        const ids = ['light.bedroom', 'light.living_room'];
        const config = state.CONFIG;
        config.favoriteEntities = ids;
        config.customTabs = [{ id: 'main', name: 'Main', entityIds: ids }];
        config.activeTabId = 'main';
        state.setConfig(config);
        state.setStates(Object.fromEntries(ids.map((id) => [id, sampleStates[id]])));
        ui.renderActiveTab();
        return ids.map((id) =>
          document.querySelector(`#quick-controls .control-item[data-entity-id="${id}"]`)
        );
      };

      it('runs a tile pressed and released on it', () => {
        const [bedroom] = renderLights();
        press('pointerdown', bedroom);
        press('pointerup', bedroom);
        expect(mockCallService).toHaveBeenCalledTimes(1);
        expect(mockCallService.mock.calls[0][2]).toEqual({ entity_id: 'light.bedroom' });
      });

      const touch = (type, target) => {
        const event = new MouseEvent(type, { button: 0, bubbles: true, cancelable: true });
        Object.defineProperty(event, 'pointerType', { value: 'touch' });
        target.dispatchEvent(event);
      };

      it('opens the controls on a long press, without running the tile', () => {
        jest.useFakeTimers();
        try {
          const [bedroom] = renderLights();
          press('pointerdown', bedroom);
          jest.advanceTimersByTime(500);
          press('pointerup', bedroom);
          press('click', bedroom);
          expect(document.querySelector('.brightness-modal')).toBeTruthy();
          expect(mockCallService).not.toHaveBeenCalled();
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      });

      it('runs a tile tapped by touch once, and opens its controls on a touch long press', () => {
        jest.useFakeTimers();
        try {
          const [bedroom, livingRoom] = renderLights();
          touch('pointerdown', bedroom);
          touch('pointerup', bedroom);
          press('click', bedroom);
          expect(mockCallService).toHaveBeenCalledTimes(1);

          touch('pointerdown', livingRoom);
          jest.advanceTimersByTime(500);
          touch('pointerup', livingRoom);
          expect(document.querySelector('.brightness-modal')).toBeTruthy();
          expect(mockCallService).toHaveBeenCalledTimes(1);
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      });

      it('does not run a tile a press started elsewhere is released over', () => {
        const [bedroom, livingRoom] = renderLights();
        press('pointerdown', bedroom);
        press('pointerleave', bedroom);
        press('pointerup', livingRoom);
        // A press on the grid gap, a page tab or a button that keeps its own pointerdown.
        press('pointerdown', document.getElementById('quick-controls'));
        press('pointerup', livingRoom);
        expect(mockCallService).not.toHaveBeenCalled();
      });
    });

    it('follows the tiles where they are drawn when a wide tile parts the screen from the DOM order', () => {
      const ids = ['light.bedroom', 'switch.bedroom', 'light.living_room', 'light.office'];
      const config = state.CONFIG;
      config.favoriteEntities = ids;
      config.customTabs = [{ id: 'main', name: 'Main', entityIds: ids }];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates(
        Object.fromEntries(
          ids.map((id) => [id, sampleStates[id] || { entity_id: id, state: 'off', attributes: {} }])
        )
      );
      ui.renderActiveTab();
      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));
      // A wide first tile and a narrow one beside it, then two narrow tiles in the row below. A
      // step along the DOM from the first tile would land on the narrow one beside it, but down
      // on the screen is the third.
      const boxes = [
        { left: 0, right: 208, top: 0, bottom: 80 },
        { left: 216, right: 316, top: 0, bottom: 80 },
        { left: 0, right: 100, top: 88, bottom: 168 },
        { left: 108, right: 208, top: 88, bottom: 168 },
      ];
      tiles.forEach((tile, index) => {
        tile.getBoundingClientRect = () => boxes[index];
      });
      const press = (tile, key) =>
        tile.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      const focusedTile = () => document.activeElement?.closest('.control-item');

      press(tiles[0], 'ArrowDown');
      expect(focusedTile()).toBe(tiles[2]);
      press(tiles[2], 'ArrowRight');
      expect(focusedTile()).toBe(tiles[3]);
      press(tiles[3], 'ArrowUp');
      expect(focusedTile()).toBe(tiles[0]);
      press(tiles[0], 'ArrowRight');
      expect(focusedTile()).toBe(tiles[1]);
      press(tiles[1], 'ArrowDown');
      expect(focusedTile()).toBe(tiles[3]);
      // Leave the roving tab stop where tests expect to find it.
      press(tiles[3], 'Home');
    });

    it('lets non-admin users repair an unavailable entity with an explicit replacement', async () => {
      const replacement = {
        ...sampleStates['light.bedroom'],
        entity_id: 'light.desk_lamp',
        attributes: {
          ...sampleStates['light.bedroom'].attributes,
          friendly_name: 'Desk Lamp',
        },
      };
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['light.old_lamp'],
        customTabs: [{ id: 'main', name: 'Main', entityIds: ['light.old_lamp'] }],
        activeTabId: 'main',
        customEntityNames: { 'light.old_lamp': 'Old Lamp' },
        desktopPins: { 'light.old_lamp': { x: 10, y: 20 } },
        globalHotkeys: {
          enabled: true,
          hotkeys: { 'light.old_lamp': { hotkey: 'Ctrl+1', action: 'toggle' } },
        },
      });
      state.setStates({ [replacement.entity_id]: replacement });
      const authoritativeConfig = {
        ...state.CONFIG,
        favoriteEntities: ['light.desk_lamp'],
        customTabs: [{ id: 'main', name: 'Main', entityIds: ['light.desk_lamp'] }],
        customEntityNames: { 'light.desk_lamp': 'Old Lamp' },
        desktopPins: { 'light.desk_lamp': { x: 10, y: 20 } },
        globalHotkeys: {
          enabled: true,
          hotkeys: { 'light.desk_lamp': { hotkey: 'Ctrl+1', action: 'toggle' } },
        },
      };
      mockElectronAPI.replaceConfigEntityId.mockResolvedValueOnce({
        success: true,
        changed: true,
        config: authoritativeConfig,
      });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="light.old_lamp"]').click();

      const modal = document.getElementById('entity-repair-modal');
      expect(modal).not.toBeNull();
      expect(modal.textContent).toContain('light.old_lamp');

      modal.querySelector('[data-entity-id="light.desk_lamp"]').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockElectronAPI.replaceConfigEntityId).toHaveBeenCalledWith(
        'light.old_lamp',
        'light.desk_lamp'
      );
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(state.CONFIG.favoriteEntities).toEqual(['light.desk_lamp']);
      expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.desk_lamp']);
      expect(state.CONFIG.customEntityNames['light.desk_lamp']).toBe('Old Lamp');
      expect(state.CONFIG.desktopPins['light.desk_lamp']).toBeDefined();
      expect(state.CONFIG.globalHotkeys.hotkeys['light.desk_lamp']).toBeDefined();
      expect(document.getElementById('entity-repair-modal')).toBeNull();
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('light.desk_lamp'),
        'success',
        4000
      );
    });
  });

  describe('callMediaTileService', () => {
    beforeEach(() =>
      state.setEntityState({
        ...sampleStates['media_player.spotify'],
        attributes: {
          ...sampleStates['media_player.spotify'].attributes,
          supported_features: 16433,
        },
      })
    );
    it('should call media_play service', () => {
      ui.callMediaTileService('play');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_play', {
        entity_id: 'media_player.spotify',
      });
    });

    it('should call media_pause service', () => {
      ui.callMediaTileService('pause');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_pause', {
        entity_id: 'media_player.spotify',
      });
    });

    it('should call media_next_track service', () => {
      ui.callMediaTileService('next');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_next_track', {
        entity_id: 'media_player.spotify',
      });
    });

    it('should call media_previous_track service', () => {
      // Action is 'previous', not 'prev'
      ui.callMediaTileService('previous');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_previous_track', {
        entity_id: 'media_player.spotify',
      });
    });
  });

  describe('callMediaPlayerService relative seeking', () => {
    const createSeekableMediaEntity = (attributeOverrides = {}, entityOverrides = {}) => ({
      ...sampleStates['media_player.spotify'],
      ...entityOverrides,
      entity_id: entityOverrides.entity_id || 'media_player.spotify',
      state: entityOverrides.state || 'paused',
      attributes: {
        ...sampleStates['media_player.spotify'].attributes,
        supported_features: 16447,
        media_position_updated_at: undefined,
        ...attributeOverrides,
      },
    });

    beforeEach(() => {
      state.setStates({
        'media_player.spotify': createSeekableMediaEntity({
          media_position: 60,
          media_duration: 240,
        }),
      });
    });

    it('calculates relative seek targets and clamps them to the media duration', () => {
      const entity = state.STATES['media_player.spotify'];

      expect(ui.getMediaSeekTarget(entity, -10)).toBe(50);
      expect(ui.getMediaSeekTarget(entity, -120)).toBe(0);
      expect(ui.getMediaSeekTarget(entity, 300)).toBe(240);
    });

    it('calls media_seek with an integer relative seek position', () => {
      ui.callMediaPlayerService('media_player.spotify', 'seek_relative', {
        deltaSeconds: 10.4,
      });

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_seek', {
        entity_id: 'media_player.spotify',
        seek_position: 70,
      });
    });

    it('optimistically updates media position after a successful seek', async () => {
      ui.callMediaPlayerService('media_player.spotify', 'seek_relative', {
        deltaSeconds: 30,
      });

      await Promise.resolve();
      await Promise.resolve();

      expect(state.STATES['media_player.spotify'].attributes.media_position).toBe(90);
      expect(state.STATES['media_player.spotify'].attributes.media_position_updated_at).toEqual(
        expect.any(String)
      );
    });

    it('does not seek when no timeline data is available', () => {
      state.setStates({
        'media_player.spotify': createSeekableMediaEntity({
          media_position: undefined,
          media_duration: undefined,
          media_position_updated_at: undefined,
        }),
      });

      ui.callMediaPlayerService('media_player.spotify', 'seek_relative', {
        deltaSeconds: 10,
      });

      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('renders seek buttons in the media detail modal and routes clicks through media_seek', () => {
      jest.useFakeTimers();
      try {
        state.setConfig({
          ...state.CONFIG,
          favoriteEntities: ['media_player.spotify'],
        });
        ui.renderActiveTab();

        const tile = document.querySelector('.control-item[data-entity-id="media_player.spotify"]');
        expect(tile).toBeTruthy();

        tile.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        jest.advanceTimersByTime(500);

        const rewindButton = document.querySelector(
          '.media-detail-seek-btn[data-seek-delta="-10"]'
        );
        const forwardButton = document.querySelector(
          '.media-detail-seek-btn[data-seek-delta="10"]'
        );
        expect(rewindButton).toBeTruthy();
        expect(forwardButton).toBeTruthy();
        expect(rewindButton.disabled).toBe(false);
        expect(forwardButton.disabled).toBe(false);

        mockCallService.mockClear();
        rewindButton.click();

        expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_seek', {
          entity_id: 'media_player.spotify',
          seek_position: 50,
        });
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });
  });

  describe('dynamic control modal accessibility', () => {
    it.each([
      {
        label: 'light',
        entity: sampleStates['light.living_room'],
        modalSelector: '.brightness-modal',
        closeSelector: '#brightness-close',
      },
      {
        label: 'climate',
        entity: sampleStates['climate.thermostat'],
        modalSelector: '.climate-modal',
        closeSelector: '#climate-close',
      },
      {
        label: 'fan',
        entity: {
          entity_id: 'fan.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Fan',
            percentage: 35,
            supported_features: 1,
          },
        },
        modalSelector: '.fan-modal',
        closeSelector: '#fan-close',
      },
      {
        label: 'cover',
        entity: {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 60,
            supported_features: 15,
          },
        },
        modalSelector: '.cover-modal',
        closeSelector: '#cover-close',
      },
      {
        label: 'media',
        entity: sampleStates['media_player.spotify'],
        modalSelector: '.media-modal',
        closeSelector: '#media-close',
      },
    ])('gives the $label dialog a focus lifecycle', ({ entity, modalSelector, closeSelector }) => {
      jest.useFakeTimers();
      const opener = document.createElement('button');
      document.body.appendChild(opener);
      try {
        state.setStates({ [entity.entity_id]: entity });
        opener.focus();
        ui.openEntityDetailModal(entity);
        jest.advanceTimersByTime(0);

        const modal = document.querySelector(modalSelector);
        const labelledBy = modal?.getAttribute('aria-labelledby');
        expect(modal?.getAttribute('role')).toBe('dialog');
        expect(modal?.getAttribute('aria-modal')).toBe('true');
        expect(labelledBy).toBeTruthy();
        expect(modal?.querySelector('h2')?.id).toBe(labelledBy);
        // These controls act on a device with one keypress, so focus starts on the heading: not
        // on Close, and not on a control a stray key could move.
        expect(document.activeElement).toBe(modal.querySelector('h2'));

        modal.querySelector(closeSelector).click();
        jest.advanceTimersByTime(250);

        expect(modal.isConnected).toBe(false);
        expect(document.activeElement).toBe(opener);
      } finally {
        opener.remove();
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    it('keeps media metadata live without polling unchanged controls and pauses hidden progress', () => {
      jest.useFakeTimers();
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      try {
        const entity = { ...sampleStates['media_player.spotify'], state: 'playing' };
        state.setStates({ [entity.entity_id]: entity });
        ui.openEntityDetailModal(entity);
        const modal = document.querySelector('.media-modal');
        const icons = require('../../src/icons.js');
        icons.setIconContent.mockClear();
        jest.advanceTimersByTime(3000);
        expect(icons.setIconContent).not.toHaveBeenCalled();
        state.setEntityState({
          ...entity,
          attributes: {
            ...entity.attributes,
            media_title: 'Next song',
            media_artist: 'New artist',
          },
        });
        expect(modal.querySelector('.media-detail-title').textContent).toBe('Next song');
        expect(modal.querySelector('.media-detail-artist').textContent).toBe('New artist');
        expect(icons.setIconContent).not.toHaveBeenCalled();
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        const timerCount = jest.getTimerCount();
        expect(timerCount).toBe(0);
        state.setEntityState({
          ...entity,
          attributes: { ...entity.attributes, media_title: 'Hidden change', media_artist: '' },
        });
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
        expect(modal.querySelector('.media-detail-title').textContent).toBe('Hidden change');
        expect(modal.querySelector('.media-detail-artist').hidden).toBe(true);
        state.setEntityState({ ...entity, state: 'paused' });
        expect(jest.getTimerCount()).toBe(0);
        modal.querySelector('#media-close').click();
        jest.advanceTimersByTime(300);
        state.setEntityState({ ...entity, attributes: { media_title: 'After close' } });
        expect(modal.querySelector('.media-detail-title').textContent).not.toBe('After close');
      } finally {
        delete document.hidden;
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    it('stops media updates when the dialog is removed without being closed', () => {
      jest.useFakeTimers();
      try {
        const entity = { ...sampleStates['media_player.spotify'], state: 'playing' };
        state.setStates({ [entity.entity_id]: entity });
        ui.openEntityDetailModal(entity);
        const modal = document.querySelector('.media-modal');
        expect(jest.getTimerCount()).toBeGreaterThan(0);
        jest.runOnlyPendingTimers();
        modal.remove();
        state.setEntityState({ ...entity, attributes: { media_title: 'After removal' } });
        expect(modal.querySelector('.media-detail-title').textContent).not.toBe('After removal');
        expect(jest.getTimerCount()).toBe(0);
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    it('does not render media transport actions that are not advertised', () => {
      jest.useFakeTimers();
      try {
        const entity = {
          entity_id: 'media_player.status_only',
          state: 'playing',
          attributes: {
            friendly_name: 'Status-only Player',
            media_title: 'Read only',
            supported_features: 0,
          },
        };
        state.setStates({ [entity.entity_id]: entity });

        ui.openEntityDetailModal(entity);

        const modal = document.querySelector('.media-modal');
        expect(modal.querySelector('.media-detail-prev-btn')).toBeNull();
        expect(modal.querySelector('.media-detail-play-btn')).toBeNull();
        expect(modal.querySelector('.media-detail-next-btn')).toBeNull();
        expect(modal.querySelector('.media-detail-seek-btn')).toBeNull();
        expect(modal.querySelector('.control-capability-note')).toBeTruthy();
        modal.querySelector('#media-close').click();
        jest.advanceTimersByTime(200);
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });
  });

  // ==============================================================================
  // GROUP 2: Config Management (2 tests)
  // Note: toggleQuickAccess, saveQuickAccessOrder, removeFromQuickAccess not exported
  // ==============================================================================

  describe('weather picker keyboard', () => {
    const key = (target, name, init = {}) => {
      const event = new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      target.dispatchEvent(event);
      return event;
    };

    beforeEach(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<span id="current-weather-name"></span><div id="weather-entities-list"></div>'
      );
      state.setStates(
        Object.fromEntries(
          ['alpha', 'bravo', 'charlie'].map((id) => [
            `weather.${id}`,
            { entity_id: `weather.${id}`, state: 'sunny', attributes: { friendly_name: id } },
          ])
        )
      );
      state.CONFIG.selectedWeatherEntity = 'weather.bravo';
      ui.populateWeatherEntitiesList();
    });

    const options = () => [...document.querySelectorAll('#weather-entities-list [role="option"]')];

    it('is one Tab stop, on the selected option', () => {
      expect(options().map((option) => option.tabIndex)).toEqual([-1, 0, -1]);
    });

    it('falls back to the first option when none is selected', () => {
      state.CONFIG.selectedWeatherEntity = null;
      ui.populateWeatherEntitiesList();
      expect(options().map((option) => option.tabIndex)).toEqual([0, -1, -1]);
    });

    it('offers Clear only while a weather entity is picked', () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="clear-weather">Clear</button>');
      const clear = document.getElementById('clear-weather');
      ui.populateWeatherEntitiesList();
      expect(clear.getAttribute('aria-disabled')).toBe('false');

      state.CONFIG.selectedWeatherEntity = null;
      ui.populateWeatherEntitiesList();
      expect(clear.getAttribute('aria-disabled')).toBe('true');

      // A pick that is no longer in Home Assistant is still stored, so there is something to clear.
      state.CONFIG.selectedWeatherEntity = 'weather.gone';
      ui.populateWeatherEntitiesList();
      expect(clear.getAttribute('aria-disabled')).toBe('false');
    });

    it('moves between options with the arrows, Home and End, and carries the Tab stop along', () => {
      options()[1].focus();
      expect(key(options()[1], 'ArrowDown').defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(options()[2]);
      expect(options().map((option) => option.tabIndex)).toEqual([-1, -1, 0]);

      key(options()[2], 'ArrowDown');
      expect(document.activeElement).toBe(options()[0]);
      key(options()[0], 'End');
      expect(document.activeElement).toBe(options()[2]);
      key(options()[2], 'Home');
      expect(document.activeElement).toBe(options()[0]);
      key(options()[0], 'ArrowUp');
      expect(document.activeElement).toBe(options()[2]);
    });

    it('leaves modified arrows, Tab and letters to the browser', () => {
      options()[1].focus();
      expect(key(options()[1], 'ArrowDown', { altKey: true }).defaultPrevented).toBe(false);
      expect(key(options()[1], 'Tab').defaultPrevented).toBe(false);
      expect(key(options()[1], 'a').defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(options()[1]);
    });

    it('keeps focus on the same option when picking it rebuilds the list', async () => {
      options()[2].focus();
      key(options()[2], 'Enter');
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(options()).toHaveLength(3);
      expect(document.activeElement).toBe(options()[2]);
      expect(options()[2].tabIndex).toBe(0);
    });
  });

  describe('selectWeatherEntity', () => {
    it('sends a narrow patch and applies the authoritative config response', async () => {
      const before = JSON.parse(JSON.stringify(state.CONFIG));
      let authoritative = {
        ...before,
        selectedWeatherEntity: 'weather.home',
        opacity: 0.73,
        profileSync: {
          ...before.profileSync,
          lastSyncStatus: 'success',
        },
      };
      mockElectronAPI.updateConfig.mockImplementation((patch) => {
        authoritative = {
          ...authoritative,
          ...patch,
        };
        return Promise.resolve(authoritative);
      });

      await ui.selectWeatherEntity('weather.home');

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith({
        selectedWeatherEntity: 'weather.home',
      });
      expect(state.CONFIG.selectedWeatherEntity).toBe('weather.home');
      expect(state.CONFIG.opacity).toBe(0.73);
      expect(state.CONFIG.profileSync.lastSyncStatus).toBe('success');
    });

    it('applies authoritative recovery and reports a rejected selection without success', async () => {
      const before = {
        ...JSON.parse(JSON.stringify(state.CONFIG)),
        selectedWeatherEntity: 'weather.prior',
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
        favoriteEntities: [],
      };
      state.setConfig(before);
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { friendly_name: 'Home Weather' },
        },
        'weather.authoritative': {
          entity_id: 'weather.authoritative',
          state: 'rainy',
          attributes: {
            friendly_name: 'Authoritative Weather',
            temperature: 8,
            humidity: 92,
          },
        },
      });
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'disk full',
        config: {
          ...before,
          selectedWeatherEntity: 'weather.authoritative',
          opacity: 0.68,
        },
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        await ui.selectWeatherEntity('weather.home');
      } finally {
        consoleError.mockRestore();
      }

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith({
        selectedWeatherEntity: 'weather.home',
      });
      expect(state.CONFIG.selectedWeatherEntity).toBe('weather.authoritative');
      expect(state.CONFIG.opacity).toBe(0.68);
      expect(document.getElementById('weather-condition').textContent).toBe('Rainy');
      expect(dialogs.showToast).toHaveBeenCalledWith(
        'Failed to save weather entity selection',
        'error',
        3000
      );
      expect(dialogs.showToast.mock.calls.some((call) => call[1] === 'success')).toBe(false);
    });

    it('should show success toast when entity exists', async () => {
      // Entity must exist in STATES for toast to show
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { friendly_name: 'Home Weather' },
        },
      });

      await ui.selectWeatherEntity('weather.home');

      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Home Weather'),
        'success',
        2000
      );
    });
  });

  describe('update UI lifecycle', () => {
    const updateStatus = require('../../src/update-status.js');
    const MARKUP = `
      <div id="update-section">
        <strong id="current-version"></strong>
        <p id="update-status" class="form-help update-status" data-state="idle">
          <span id="update-status-text"></span>
        </p>
        <button id="check-updates-btn" disabled><span id="check-updates-text"></span></button>
        <button id="install-update-btn" class="hidden"><span id="install-update-text"></span></button>
        <div id="update-progress" class="hidden" role="progressbar" aria-valuenow="0">
          <div class="progress-bar"><div id="progress-fill"></div></div>
          <span id="progress-text">0%</span>
        </div>
        <input type="checkbox" id="allow-prerelease-updates" />
        <button id="whats-new-btn" class="btn btn-link hidden"></button>
      </div>`;
    const $ = (id) => document.getElementById(id);
    const status = () => $('update-status-text').textContent;
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };

    beforeEach(() => {
      updateStatus.resetUpdateStatus();
      document.body.insertAdjacentHTML('beforeend', MARKUP);
      mockElectronAPI.checkForUpdates = jest.fn().mockResolvedValue({ status: 'checking' });
      mockElectronAPI.quitAndInstall = jest.fn().mockResolvedValue({ success: true });
      mockElectronAPI.openExternal = jest.fn().mockResolvedValue({ success: true });
    });

    afterEach(() => {
      $('update-section')?.remove();
      updateStatus.resetUpdateStatus();
      require('../../src/i18n.js').setLocaleBootstrap({ activeLocale: 'en', messages: {} });
    });

    it('starts with nothing to report and a check button that can be pressed', () => {
      ui.initUpdateUI();

      expect(status()).toBe('Ready to check for updates');
      expect($('check-updates-btn').disabled).toBe(false);
      expect($('check-updates-text').textContent).toBe('Check for updates');
      expect($('install-update-btn').classList.contains('hidden')).toBe(true);
      expect($('update-progress').classList.contains('hidden')).toBe(true);
    });

    describe("the What's new link", () => {
      afterEach(() => {
        delete global.__APP_VERSION__;
      });

      it('opens the release page of the version that is running', () => {
        global.__APP_VERSION__ = '4.0.0-beta.12';
        ui.initUpdateUI();

        expect($('whats-new-btn').classList.contains('hidden')).toBe(false);
        $('whats-new-btn').click();

        expect(mockElectronAPI.openExternal).toHaveBeenCalledWith(
          'https://github.com/Robertg761/HA-Desktop-Widget/releases/tag/v4.0.0-beta.12'
        );
      });

      it('is not offered for a development build, which has no release page', () => {
        ui.initUpdateUI();

        expect($('whats-new-btn').classList.contains('hidden')).toBe(true);
      });
    });

    it('does not listen to the main process itself; the renderer feeds the state', () => {
      mockElectronAPI.onAutoUpdate = jest.fn(() => jest.fn());

      ui.initUpdateUI();
      ui.initUpdateUI();

      expect(mockElectronAPI.onAutoUpdate).not.toHaveBeenCalled();
    });

    it('shows what was heard before Settings was opened', () => {
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });

      ui.initUpdateUI();

      expect(status()).toBe('Update v4.0.1 ready to install');
      expect($('install-update-btn').classList.contains('hidden')).toBe(false);
      expect($('install-update-text').textContent).toBe('Install update');
      expect($('update-status').dataset.state).toBe('downloaded');
    });

    it('keeps the outcome when Settings is opened again instead of resetting it', () => {
      ui.initUpdateUI();
      updateStatus.applyUpdateEvent({ status: 'none' });
      expect(status()).toBe('You are up to date!');

      ui.initUpdateUI();

      expect(status()).toBe('You are up to date!');
      expect($('update-status').dataset.state).toBe('up-to-date');
    });

    it('follows the state while Settings is open, and stops following the previous opening', () => {
      ui.initUpdateUI();
      ui.initUpdateUI();
      const draw = jest.spyOn(document, 'getElementById');

      updateStatus.applyUpdateEvent({ status: 'checking' });

      // One listener, not one per opening.
      expect(draw.mock.calls.filter(([id]) => id === 'update-status-text')).toHaveLength(1);
      draw.mockRestore();
      expect(status()).toBe('Checking for updates...');
      expect($('check-updates-btn').disabled).toBe(true);

      updateStatus.applyUpdateEvent({ status: 'error', error: 'Could not reach GitHub' });
      expect($('check-updates-btn').disabled).toBe(false);
    });

    it('opens the release page from a Download button that survives the window being reopened', () => {
      updateStatus.applyUpdateEvent({
        status: 'manual',
        version: '4.0.1',
        downloadUrl: 'https://example.test/releases/v4.0.1',
      });
      ui.initUpdateUI();
      ui.initUpdateUI(); // closed and opened again

      expect($('install-update-text').textContent).toBe('Download update');
      $('install-update-btn').click();

      expect(mockElectronAPI.openExternal).toHaveBeenCalledWith(
        'https://example.test/releases/v4.0.1'
      );
      expect(mockElectronAPI.quitAndInstall).not.toHaveBeenCalled();
    });

    it("labels the portable build's button for its download", () => {
      updateStatus.applyUpdateEvent({
        status: 'portable',
        version: '4.0.1',
        downloadUrl: 'https://example.test/Portable.exe',
      });
      ui.initUpdateUI();

      expect($('install-update-text').textContent).toBe('Download portable update');
    });

    it('installs a downloaded update through the main process', async () => {
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });
      ui.initUpdateUI();

      $('install-update-btn').click();
      await flush();

      expect(mockElectronAPI.quitAndInstall).toHaveBeenCalledTimes(1);
      expect(mockElectronAPI.openExternal).not.toHaveBeenCalled();
    });

    it('says so, beside the button, when installing did not work', async () => {
      mockElectronAPI.quitAndInstall.mockResolvedValue({
        success: false,
        error: 'In-app updates are not supported for this package',
      });
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });
      ui.initUpdateUI();

      $('install-update-btn').click();
      await flush();

      expect(status()).toBe('Error: In-app updates are not supported for this package');
      expect($('update-status').dataset.state).toBe('error');
      // The update is still downloaded, so the button stays for another try.
      expect($('install-update-btn').classList.contains('hidden')).toBe(false);
    });

    it('checks the channel the beta switch shows, saved or not', async () => {
      ui.initUpdateUI();
      $('allow-prerelease-updates').checked = true;

      $('check-updates-btn').click();
      await flush();

      expect(mockElectronAPI.checkForUpdates).toHaveBeenCalledWith({ allowPrerelease: true });

      // The check ends; the switch is turned off; the next check asks for the stable channel.
      updateStatus.applyUpdateEvent({ status: 'none' });
      $('allow-prerelease-updates').checked = false;
      $('check-updates-btn').click();
      await flush();
      expect(mockElectronAPI.checkForUpdates).toHaveBeenLastCalledWith({ allowPrerelease: false });
    });

    it("waits for the updater's events after a self-updating build says the check began", async () => {
      ui.initUpdateUI();

      $('check-updates-btn').click();
      await flush();
      expect(status()).toBe('Checking for updates...');
      expect($('check-updates-btn').disabled).toBe(true);

      updateStatus.applyUpdateEvent({ status: 'available', info: { version: '4.0.1' } });
      expect(status()).toBe('Update available: v4.0.1');
      expect($('update-progress').classList.contains('hidden')).toBe(false);
      expect($('progress-fill').style.width).toBe('0%');

      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 41.6 } });
      expect(status()).toBe('Downloading update...');
      expect($('progress-fill').style.width).toBe('42%');
      expect($('progress-text').textContent).toBe('42%');
      expect($('update-progress').getAttribute('aria-valuenow')).toBe('42');
      expect($('check-updates-btn').disabled).toBe(true);
    });

    it('does not rewrite the status words while a download reports its progress', () => {
      ui.initUpdateUI();
      updateStatus.applyUpdateEvent({ status: 'available', info: { version: '4.0.1' } });
      const textNode = $('update-status-text').firstChild;

      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 10 } });
      const downloadingNode = $('update-status-text').firstChild;
      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 20 } });
      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 30 } });

      // The words changed once, from "available" to "downloading"; the next two ticks left them.
      expect($('update-status-text').firstChild).toBe(downloadingNode);
      expect(textNode).not.toBe(downloadingNode);
      expect($('progress-text').textContent).toBe('30%');
    });

    it('takes the outcome itself from a build that does not update itself', async () => {
      mockElectronAPI.checkForUpdates.mockResolvedValue({
        status: 'manual',
        version: '4.0.1',
        downloadUrl: 'https://example.test/releases',
      });
      ui.initUpdateUI();

      $('check-updates-btn').click();
      await flush();

      expect(status()).toBe(
        'Update available: v4.0.1. This package cannot update itself; use “Download update” to get it from GitHub.'
      );
      expect($('install-update-btn').classList.contains('hidden')).toBe(false);
      expect($('check-updates-btn').disabled).toBe(false);
    });

    it('reports a check that could not be made, and lets it be tried again', async () => {
      mockElectronAPI.checkForUpdates.mockRejectedValue(new Error('boom'));
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      ui.initUpdateUI();

      $('check-updates-btn').click();
      await flush();

      expect(status()).toBe('Error checking for updates');
      expect($('update-status').dataset.state).toBe('error');
      expect($('check-updates-btn').disabled).toBe(false);
      consoleError.mockRestore();
    });

    it('colours what a check found, and not the idle line', () => {
      ui.initUpdateUI();
      const toneAfter = (event) => {
        updateStatus.applyUpdateEvent(event);
        return $('update-status').dataset.state;
      };

      expect(toneAfter({ status: 'error', error: 'x' })).toBe('error');
      expect(toneAfter({ status: 'none' })).toBe('up-to-date');
      expect(toneAfter({ status: 'available', info: { version: '4.0.1' } })).toBe('available');
      expect(toneAfter({ status: 'dev' })).toBe('idle');
    });

    it('re-renders the update status and the install button in a new language', () => {
      const i18n = require('../../src/i18n.js');
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });
      ui.initUpdateUI();
      expect(status()).toBe('Update v4.0.1 ready to install');

      i18n.setLocaleBootstrap({
        activeLocale: 'de',
        messages: {
          'Update v{{version}} ready to install': 'Update v{{version}} bereit zur Installation',
          'Install update': 'Update installieren',
        },
      });
      ui.relocalizeUpdateStatus();

      expect(status()).toBe('Update v4.0.1 bereit zur Installation');
      expect($('install-update-text').textContent).toBe('Update installieren');
    });
  });

  // ==============================================================================
  // GROUP 3: Data Transformation (15 tests)
  // ==============================================================================

  describe('Home Assistant feature helpers', () => {
    it('counts only needs_action todo items as active', () => {
      expect(
        ui.getTodoActiveCount([
          { uid: '1', summary: 'Milk', status: 'needs_action' },
          { uid: '2', summary: 'Done', status: 'completed' },
          { uid: '3', summary: 'Call', status: 'needs_action' },
        ])
      ).toBe(2);
      expect(ui.getTodoActiveCount(null)).toBe(0);
    });
  });

  describe('updateWeatherFromHA', () => {
    beforeEach(() => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            friendly_name: 'Home Weather',
            temperature: 22,
            humidity: 65,
            wind_speed: 5.5,
            wind_speed_unit: 'm/s',
          },
        },
      });
    });

    it('should update temperature display', () => {
      ui.updateWeatherFromHA();

      const tempEl = document.getElementById('weather-temp');
      expect(tempEl.textContent).toContain('22');
    });

    it('should update condition display', () => {
      ui.updateWeatherFromHA();

      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Sunny');
    });

    it('should update humidity display', () => {
      ui.updateWeatherFromHA();

      const humidityEl = document.getElementById('weather-humidity');
      expect(humidityEl.textContent).toBe('65%');
    });

    it('should convert wind speed from m/s to km/h when no entity unit', () => {
      // Remove wind_speed_unit from entity to trigger conversion
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            friendly_name: 'Home Weather',
            temperature: 22,
            humidity: 65,
            wind_speed: 5.5,
            // No wind_speed_unit - will use UNIT_SYSTEM and convert
          },
        },
      });

      // Set UNIT_SYSTEM to metric (default)
      state.setUnitSystem({ wind_speed: 'm/s' });

      ui.updateWeatherFromHA();

      const windEl = document.getElementById('weather-wind');
      // 5.5 m/s * 3.6 = 19.8, rounded = 20
      expect(windEl.textContent).toContain('20');
      expect(windEl.textContent).toContain('km/h');
    });

    it('should use entity wind_speed_unit when available', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            temperature: 22,
            humidity: 65,
            wind_speed: 10,
            wind_speed_unit: 'mph',
          },
        },
      });

      ui.updateWeatherFromHA();

      const windEl = document.getElementById('weather-wind');
      expect(windEl.textContent).toContain('10');
      expect(windEl.textContent).toContain('mph');
    });

    it('does not convert a global km/h value a second time', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            temperature: 22,
            humidity: 65,
            wind_speed: 20,
          },
        },
      });
      state.setUnitSystem({ wind_speed: 'km/h' });

      ui.updateWeatherFromHA();

      expect(document.getElementById('weather-wind').textContent).toBe('20\u00a0km/h');
    });

    it('should set sunny icon for clear/sunny conditions', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
      });

      ui.updateWeatherFromHA();

      const iconEl = document.getElementById('weather-icon');
      expect(iconEl.dataset.weatherCondition).toBe('sunny');
    });

    it('should set rainy icon for rainy/pouring conditions', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'rainy',
          attributes: { temperature: 18, humidity: 85, wind_speed: 8 },
        },
      });

      ui.updateWeatherFromHA();

      const iconEl = document.getElementById('weather-icon');
      expect(iconEl.dataset.weatherCondition).toBe('rainy');
    });

    it('should set snowy icon for snowy conditions', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'snowy',
          attributes: { temperature: -2, humidity: 75, wind_speed: 10 },
        },
      });

      ui.updateWeatherFromHA();

      const iconEl = document.getElementById('weather-icon');
      expect(iconEl.dataset.weatherCondition).toBe('snowy');
    });

    it('should use selected weather entity when configured', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = 'weather.home';
      state.setConfig(config);

      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
        'weather.forecast': {
          entity_id: 'weather.forecast',
          state: 'cloudy',
          attributes: { temperature: 18, humidity: 70, wind_speed: 3 },
        },
      });

      ui.updateWeatherFromHA();

      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Sunny');
    });

    it('should fallback to alphabetically first weather entity', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = null;
      state.setConfig(config);

      state.setStates({
        'weather.forecast': {
          entity_id: 'weather.forecast',
          state: 'cloudy',
          attributes: { temperature: 18, humidity: 70, wind_speed: 3 },
        },
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
      });

      ui.updateWeatherFromHA();

      // Should use weather.forecast (alphabetically first)
      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Cloudy');
    });

    it('falls back to an available weather entity when the saved source is unavailable', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = 'weather.home';
      state.setConfig(config);

      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'unavailable',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
        'weather.forecast': {
          entity_id: 'weather.forecast',
          state: 'cloudy',
          attributes: { temperature: 18, humidity: 70, wind_speed: 3 },
        },
      });

      ui.updateWeatherFromHA();

      expect(document.getElementById('weather-condition').textContent).toBe('Cloudy');
    });

    it('keeps weather visibility target aligned with displayed fallback entity', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = null;
      config.primaryCards = ['weather', 'time'];
      state.setConfig(config);

      // Insert weather entities in reverse display-name order.
      state.setStates({
        'weather.zeta': {
          entity_id: 'weather.zeta',
          state: 'sunny',
          attributes: {
            friendly_name: 'Zeta Weather',
            temperature: 28,
            humidity: 45,
            wind_speed: 2,
          },
        },
        'weather.alpha': {
          entity_id: 'weather.alpha',
          state: 'cloudy',
          attributes: {
            friendly_name: 'Alpha Weather',
            temperature: 19,
            humidity: 60,
            wind_speed: 4,
          },
        },
      });

      ui.renderActiveTab();

      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Cloudy');
      expect(ui.isEntityVisible('weather.alpha')).toBe(true);
      expect(ui.isEntityVisible('weather.zeta')).toBe(false);
    });

    it('uses the chosen 24-hour time and numeric date formats for the primary time card', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-15T20:05:00'));
      const config = state.CONFIG;
      config.ui = {
        ...(config.ui || {}),
        use24HourClock: false,
        timeFormat: '24-hour',
        dateFormat: 'numeric',
      };
      state.setConfig(config);

      ui.updateTimeDisplay();

      expect(document.getElementById('current-time').textContent).toBe('20:05');
      expect(document.getElementById('current-date').textContent).toBe(
        new Date('2025-01-15T20:05:00').toLocaleDateString('en', {
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
        })
      );
      jest.useRealTimers();
    });

    it('uses an explicit 12-hour format instead of the system hour cycle', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-15T20:05:00'));
      const config = state.CONFIG;
      config.ui = { ...(config.ui || {}), timeFormat: '12-hour' };
      state.setConfig(config);

      ui.updateTimeDisplay();

      expect(document.getElementById('current-time').textContent).toBe(
        // A 12-hour clock has no leading zero ("8:05 PM"), like every other time label.
        new Date('2025-01-15T20:05:00').toLocaleTimeString('en', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        })
      );
      jest.useRealTimers();
    });

    it('keeps the leading zero on a 24-hour clock', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-15T07:05:00'));
      const config = state.CONFIG;
      config.ui = { ...(config.ui || {}), timeFormat: '24-hour' };
      state.setConfig(config);

      ui.updateTimeDisplay();

      expect(document.getElementById('current-time').textContent).toBe('07:05');
      jest.useRealTimers();
    });

    it('should handle missing weather entity gracefully', () => {
      state.setStates({});

      expect(() => {
        ui.updateWeatherFromHA();
      }).not.toThrow();
    });
  });

  describe('updateMediaSeekBar', () => {
    const createMediaEntityFromFixture = (attributeOverrides = {}, options = {}) => {
      const fallbackEntityId = sampleConfig.primaryMediaPlayer || 'media_player.spotify';
      const selectedEntityId = options.entity_id || options.entityId || fallbackEntityId;
      const baseEntity =
        sampleStates[selectedEntityId] ||
        sampleStates[fallbackEntityId] ||
        sampleStates['media_player.spotify'];
      const baseAttributes = { ...(baseEntity.attributes || {}) };

      // Keep edge-case expectations deterministic by avoiding elapsed-time adjustment.
      delete baseAttributes.media_position_updated_at;

      return {
        ...baseEntity,
        entity_id: options.entity_id || options.entityId || baseEntity.entity_id,
        state: options.state || 'paused',
        attributes: options.withoutAttributes
          ? undefined
          : {
              ...baseAttributes,
              ...attributeOverrides,
            },
      };
    };

    it('should calculate progress percentage', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 120,
          media_duration: 300,
        },
      };

      ui.updateMediaSeekBar(entity);

      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(seekFill.style.width).toBe('40%'); // 120/300 = 0.4
    });

    it('should format current time as mm:ss', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 125,
          media_duration: 300,
        },
      };

      ui.updateMediaSeekBar(entity);

      const currentTime = document.getElementById('media-tile-time-current');
      expect(currentTime.textContent).toBe('2:05');
    });

    it('should format total time as mm:ss', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 60,
          media_duration: 245,
        },
      };

      ui.updateMediaSeekBar(entity);

      const totalTime = document.getElementById('media-tile-time-total');
      expect(totalTime.textContent).toBe('4:05');
    });

    it('should handle missing duration gracefully', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 60,
        },
      };

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();

      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(seekFill.style.width).toBe('0%');
    });

    it('should handle NaN values gracefully', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 'invalid',
          media_duration: 'invalid',
        },
      };

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();
    });

    /**
     * Ensures missing timeline values fall back to a 0:00 position, no total and 0% seek width.
     */
    it.each([
      ['null', null, null],
      ['undefined', undefined, undefined],
      ['empty string', '', ''],
    ])(
      'should fallback to zeroed timeline when position/duration are %s',
      (_label, mediaPosition, mediaDuration) => {
        const entity = createMediaEntityFromFixture(
          {
            media_position: mediaPosition,
            media_duration: mediaDuration,
          },
          {
            entity_id: 'media_player.spotify',
            state: 'playing',
          }
        );

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const totalTime = document.getElementById('media-tile-time-total');
        const seekFill = document.getElementById('media-tile-seek-fill');

        expect(currentTime.textContent).toBe('0:00');
        expect(totalTime.textContent).toBe('--:--');
        expect(seekFill.style.width).toBe('0%');
      }
    );

    it.each([
      ['null', null],
      ['undefined', undefined],
      ['empty string', ''],
    ])('should handle %s media position/duration values from fixture entities', (_label, value) => {
      const entity = createMediaEntityFromFixture({
        media_position: value,
        media_duration: value,
      });

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();

      const currentTime = document.getElementById('media-tile-time-current');
      const totalTime = document.getElementById('media-tile-time-total');
      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(currentTime.textContent).toBe('0:00');
      expect(totalTime.textContent).toBe('--:--');
      expect(seekFill.style.width).toBe('0%');
    });

    it('should handle missing media attributes object from fixture entities', () => {
      const entity = createMediaEntityFromFixture({}, { withoutAttributes: true });

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();

      const currentTime = document.getElementById('media-tile-time-current');
      const totalTime = document.getElementById('media-tile-time-total');
      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(currentTime.textContent).toBe('0:00');
      expect(totalTime.textContent).toBe('--:--');
      expect(seekFill.style.width).toBe('0%');
    });

    /**
     * Verifies parsed current time is preserved even when duration is unavailable.
     */
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['empty string', ''],
    ])(
      'should show parsed current time and zero total when duration is %s',
      (_label, mediaDuration) => {
        const entity = createMediaEntityFromFixture(
          {
            media_position: '65:30',
            media_duration: mediaDuration,
          },
          {
            entity_id: 'media_player.spotify',
            state: 'playing',
          }
        );

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const totalTime = document.getElementById('media-tile-time-total');
        const seekFill = document.getElementById('media-tile-seek-fill');

        expect(currentTime.textContent).toBe('1:05:30');
        expect(totalTime.textContent).toBe('--:--');
        expect(seekFill.style.width).toBe('0%');
      }
    );

    it('should keep advancing current time when duration is unavailable', () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
      try {
        const entity = {
          entity_id: 'media_player.spotify',
          state: 'playing',
          attributes: {
            media_position: 60,
            media_position_updated_at: '2023-11-14T22:13:10.000Z',
          },
        };

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const totalTime = document.getElementById('media-tile-time-total');
        const seekFill = document.getElementById('media-tile-seek-fill');
        expect(currentTime.textContent).toBe('1:10');
        expect(totalTime.textContent).toBe('--:--');
        expect(seekFill.style.width).toBe('0%');
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('should ignore future media_position_updated_at timestamps', () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
      try {
        const entity = {
          entity_id: 'media_player.spotify',
          state: 'playing',
          attributes: {
            media_position: 90,
            media_duration: 300,
            media_position_updated_at: '2023-11-14T22:13:30.000Z',
          },
        };

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const seekFill = document.getElementById('media-tile-seek-fill');
        expect(currentTime.textContent).toBe('1:30');
        expect(parseFloat(seekFill.style.width)).toBeCloseTo(30, 5);
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('should parse time-formatted position and duration values', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: '0:02:05',
          media_duration: '1:05:00',
        },
      };

      ui.updateMediaSeekBar(entity);

      const currentTime = document.getElementById('media-tile-time-current');
      const totalTime = document.getElementById('media-tile-time-total');
      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(currentTime.textContent).toBe('2:05');
      expect(totalTime.textContent).toBe('1:05:00');
      expect(parseFloat(seekFill.style.width)).toBeCloseTo(3.205, 2);
    });
  });

  describe('media artwork proxy boundary', () => {
    it.each([
      [
        'Home Assistant relative artwork',
        '/api/media_player_proxy/media_player.spotify?token=abc123',
        '/api/media_player_proxy/media_player.spotify?token=abc123',
      ],
      [
        'external artwork',
        'https://cdn.example.test/album.jpg',
        'https://cdn.example.test/album.jpg',
      ],
    ])(
      'preserves %s as the protocol authentication boundary',
      (_label, artwork, expectedTarget) => {
        state.setStates({
          'media_player.spotify': {
            ...sampleStates['media_player.spotify'],
            attributes: {
              ...sampleStates['media_player.spotify'].attributes,
              entity_picture: artwork,
            },
          },
        });

        ui.updateMediaTile();

        const src = document.querySelector('#media-tile-artwork img')?.getAttribute('src');
        expect(src).toMatch(/^ha:\/\/media_artwork\//);
        const encodedTarget = src.slice('ha://media_artwork/'.length).split('?t=')[0];
        expect(Buffer.from(encodedTarget, 'base64').toString('utf8')).toBe(expectedTarget);
      }
    );
  });

  // ==============================================================================
  // GROUP 4: Rendering Functions (1 test)
  // Note: renderQuickControls, createControlElement, createUnavailableElement not exported
  // Testing renderActiveTab which orchestrates rendering
  // ==============================================================================

  describe('renderActiveTab', () => {
    it('should not throw errors when called', () => {
      const config = state.CONFIG;
      config.favoriteEntities = [];
      state.setConfig(config);
      state.setStates({});

      expect(() => {
        ui.renderActiveTab();
      }).not.toThrow();
    });

    it('should render an icon for timer entities in quick access', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['timer.kitchen'];
      config.customEntityIcons = { 'timer.kitchen': '🔥' };
      state.setConfig(config);

      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '0:10:00',
          },
        },
      });

      ui.renderActiveTab();

      const timerTile = document.querySelector(
        '.control-item.timer-entity[data-entity-id="timer.kitchen"]'
      );
      expect(timerTile).toBeTruthy();
      const timerIcon = timerTile.querySelector('.control-icon.timer-icon');
      expect(timerIcon).toBeTruthy();
      expect(timerIcon.textContent).toContain('🔥');
    });

    it('draws default tile icons as line icons and keeps custom emoji', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.kettle', 'switch.fan_plug'];
      config.customEntityIcons = { 'switch.fan_plug': '🌀' };
      state.setConfig(config);
      state.setStates({
        'switch.kettle': {
          entity_id: 'switch.kettle',
          state: 'off',
          attributes: { friendly_name: 'Kettle' },
        },
        'switch.fan_plug': {
          entity_id: 'switch.fan_plug',
          state: 'off',
          attributes: { friendly_name: 'Fan plug' },
        },
      });

      ui.renderActiveTab();

      const kettleIcon = document.querySelector(
        '.control-item[data-entity-id="switch.kettle"] .control-icon'
      );
      expect(kettleIcon.querySelector('svg.entity-line-icon').dataset.icon).toBe('plug');
      expect(kettleIcon.dataset.iconKind).toBe('line');
      const fanIcon = document.querySelector(
        '.control-item[data-entity-id="switch.fan_plug"] .control-icon'
      );
      expect(fanIcon.querySelector('svg')).toBeNull();
      expect(fanIcon.textContent).toBe('🌀');
    });

    it('gives plain tiles a state line that follows live updates', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.kettle', 'binary_sensor.front_door', 'scene.movie'];
      config.customEntityIcons = {};
      state.setConfig(config);
      const kettleOff = {
        entity_id: 'switch.kettle',
        state: 'off',
        attributes: { friendly_name: 'Kettle' },
      };
      state.setStates({
        'switch.kettle': kettleOff,
        'binary_sensor.front_door': {
          entity_id: 'binary_sensor.front_door',
          state: 'on',
          attributes: { friendly_name: 'Front door', device_class: 'door' },
        },
        'scene.movie': {
          entity_id: 'scene.movie',
          state: '2026-09-01T20:00:00+00:00',
          attributes: { friendly_name: 'Movie' },
        },
      });

      ui.renderActiveTab();

      const stateOf = (entityId) =>
        document.querySelector(`.control-item[data-entity-id="${entityId}"] .control-state`);
      expect(stateOf('switch.kettle').textContent).toBe('Off');
      expect(stateOf('binary_sensor.front_door').textContent).toBe('Open');
      expect(stateOf('scene.movie')).toBeNull();

      const kettleOn = { ...kettleOff, state: 'on' };
      state.setEntityState(kettleOn);
      ui.updateEntityInUI(kettleOn);
      expect(stateOf('switch.kettle').textContent).toBe('On');
      expect(
        document.querySelector('.control-item[data-entity-id="switch.kettle"]').dataset.active
      ).toBe('true');

      const kettleGone = { ...kettleOff, state: 'unavailable' };
      state.setEntityState(kettleGone);
      ui.updateEntityInUI(kettleGone);
      const kettleTile = document.querySelector('.control-item[data-entity-id="switch.kettle"]');
      expect(stateOf('switch.kettle').textContent).toBe('Unavailable');
      expect(kettleTile.dataset.unavailable).toBe('true');
      expect(kettleTile.dataset.active).toBeUndefined();
    });

    it('shows the Controls action as a labelled icon button', () => {
      state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: { friendly_name: 'Bedroom Light', brightness: 128 },
        },
      });
      ui.renderActiveTab();
      const details = document.querySelector(
        '[data-entity-id="light.bedroom"] .tile-details-button'
      );
      expect(details.title).toBe('Controls');
      expect(details.getAttribute('aria-label')).toContain('Controls for');
      expect(details.querySelector('svg.entity-line-icon').dataset.icon).toBe('sliders-horizontal');
    });

    it('pauses an active timer and starts an idle timer on quick-access click', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['timer.kitchen'];
      state.setConfig(config);
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: { friendly_name: 'Kitchen Timer' },
        },
      });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="timer.kitchen"]').click();
      expect(mockCallService).toHaveBeenLastCalledWith('timer', 'pause', {
        entity_id: 'timer.kitchen',
      });

      const idleTimer = {
        entity_id: 'timer.kitchen',
        state: 'idle',
        attributes: { friendly_name: 'Kitchen Timer' },
      };
      state.setEntityState(idleTimer);
      ui.updateEntityInUI(idleTimer);
      document.querySelector('[data-entity-id="timer.kitchen"]').click();
      expect(mockCallService).toHaveBeenLastCalledWith('timer', 'start', {
        entity_id: 'timer.kitchen',
      });
    });

    it('toggles media playback on short click without opening the detail modal', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['media_player.spotify'];
      state.setConfig(config);
      state.setStates({
        'media_player.spotify': sampleStates['media_player.spotify'],
      });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="media_player.spotify"]').click();

      expect(mockCallService).toHaveBeenLastCalledWith('media_player', 'media_pause', {
        entity_id: 'media_player.spotify',
      });
      expect(document.querySelector('.media-detail-modal')).toBeNull();
    });

    it('does not send a quick-access media action that the entity does not advertise', () => {
      const entity = {
        entity_id: 'media_player.status_only',
        state: 'playing',
        attributes: {
          friendly_name: 'Status-only Player',
          media_title: 'Read only',
          supported_features: 0,
        },
      };
      state.setConfig({ ...state.CONFIG, favoriteEntities: [entity.entity_id] });
      state.setStates({ [entity.entity_id]: entity });

      ui.renderActiveTab();
      document.querySelector(`[data-entity-id="${entity.entity_id}"]`).click();

      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('does not send a quick-access cover action that the entity does not advertise', () => {
      const entity = {
        entity_id: 'cover.status_only',
        state: 'open',
        attributes: {
          friendly_name: 'Status-only Cover',
          supported_features: 0,
        },
      };
      state.setConfig({ ...state.CONFIG, favoriteEntities: [entity.entity_id] });
      state.setStates({ [entity.entity_id]: entity });

      ui.renderActiveTab();
      document.querySelector(`[data-entity-id="${entity.entity_id}"]`).click();

      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('marks controllable quick access tiles as active while their entity is on', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.fan_socket', 'light.bedroom', 'sensor.temperature'];
      state.setConfig(config);
      state.setStates({
        'switch.fan_socket': {
          entity_id: 'switch.fan_socket',
          state: 'on',
          attributes: { friendly_name: 'Fan Socket' },
        },
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'off',
          attributes: { friendly_name: 'Bedroom Light' },
        },
        'sensor.temperature': sampleStates['sensor.temperature'],
      });

      ui.renderActiveTab();

      const tileFor = (entityId) =>
        document.querySelector(`#quick-controls .control-item[data-entity-id="${entityId}"]`);

      expect(tileFor('switch.fan_socket')?.dataset.active).toBe('true');
      // Off, and read-only tiles, stay unmarked so nothing glows without reason.
      expect(tileFor('light.bedroom')?.dataset.active).toBeUndefined();
      expect(tileFor('sensor.temperature')?.dataset.active).toBeUndefined();
    });

    it('clears the active marker when the entity turns off', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.fan_socket'];
      state.setConfig(config);
      state.setStates({
        'switch.fan_socket': {
          entity_id: 'switch.fan_socket',
          state: 'on',
          attributes: { friendly_name: 'Fan Socket' },
        },
      });

      ui.renderActiveTab();
      const tile = () =>
        document.querySelector('#quick-controls .control-item[data-entity-id="switch.fan_socket"]');
      expect(tile()?.dataset.active).toBe('true');

      const offState = {
        entity_id: 'switch.fan_socket',
        state: 'off',
        attributes: { friendly_name: 'Fan Socket' },
      };
      state.setEntityState(offState);
      ui.updateEntityInUI(offState);

      expect(tile()?.dataset.active).toBeUndefined();
    });

    it('keeps camera tiles on the static icon by default', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {};
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();

      const cameraTile = document.querySelector(
        '.control-item[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      expect(cameraTile.classList.contains('camera-preview-tile')).toBe(false);
      expect(cameraTile.querySelector('.camera-tile-preview-image')).toBeNull();
      expect(camera.mountCameraPreview).not.toHaveBeenCalled();
    });

    it('renders a camera snapshot preview and passes its tile into the expand action', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '10s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();

      const cameraTile = document.querySelector(
        '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      expect(cameraTile.dataset.cameraPreviewRefresh).toBe('10s');
      expect(cameraTile.querySelector('.camera-tile-preview-image')).toBeTruthy();
      expect(cameraTile.querySelector('.camera-tile-preview-status').textContent).toBe(
        'Loading snapshot...'
      );
      expect(cameraTile.querySelector('.camera-tile-preview-badge').textContent).toContain(
        'Snapshot'
      );
      expect(camera.mountCameraPreview).toHaveBeenCalledWith(
        cameraTile,
        'camera.front_door',
        '10s'
      );

      cameraTile.click();
      expect(camera.openCamera).toHaveBeenCalledWith('camera.front_door', {
        sourceTile: cameraTile,
      });
    });

    it("releases a camera tile's preview while the tile is still on the page when a page switch removes it", () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '10s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
        'light.living_room': sampleStates['light.living_room'],
      });
      ui.renderActiveTab();
      const cameraTile = document.querySelector(
        '.control-item[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      camera.disposeCameraPreview.mockClear();

      // The page the person switches to has no camera on it.
      config.favoriteEntities = ['light.living_room'];
      state.setConfig(config);
      let attachedWhenReleased = null;
      camera.disposeCameraPreview.mockImplementation((tile) => {
        if (tile === cameraTile) attachedWhenReleased = tile.isConnected;
      });
      ui.renderActiveTab();

      expect(cameraTile.isConnected).toBe(false);
      expect(camera.disposeCameraPreview).toHaveBeenCalledWith(cameraTile);
      expect(attachedWhenReleased).toBe(true);
      camera.disposeCameraPreview.mockReset();
    });

    it('labels and mounts a true live camera tile distinctly from snapshots', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: 'live' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();

      const cameraTile = document.querySelector(
        '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      expect(cameraTile.dataset.cameraPreviewRefresh).toBe('live');
      expect(cameraTile.querySelector('.camera-tile-preview-badge').textContent).toContain('Live');
      expect(cameraTile.querySelector('.camera-tile-preview-status').textContent).toBe(
        'Starting live stream...'
      );
      expect(camera.mountCameraPreview).toHaveBeenCalledWith(
        cameraTile,
        'camera.front_door',
        'live'
      );
    });

    it.each([
      ['darwin', 'Option'],
      ['win32', 'Alt'],
      ['linux', 'Alt'],
    ])('names the reorder key as a %s keyboard prints it', (platform, key) => {
      const previousPlatform = window.electronAPI.platform;
      window.electronAPI.platform = platform;
      try {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();

        expect(dialogs.showToast).toHaveBeenCalledWith(
          `Reorganize mode on. Drag or press ${key}+arrow keys to reorder. Esc to finish.`,
          'info',
          4500,
          { passive: true }
        );
      } finally {
        window.electronAPI.platform = previousPlatform;
      }
    });

    it('saves the camera snapshot cadence from Tile Settings', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {};
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="camera.front_door"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      const previewSelect = modal.querySelector('#camera-preview-refresh-select');
      expect(previewSelect.value).toBe('off');
      expect(Array.from(previewSelect.options, (option) => option.value)).toContain('live');
      expect(modal.querySelector('#tile-value-size-select')).toBeNull();
      previewSelect.value = '10s';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['camera.front_door']).toEqual({
        cameraPreviewRefresh: '10s',
      });
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          quickAccessTileOptions: {
            'camera.front_door': { cameraPreviewRefresh: '10s' },
          },
        })
      );
      expect(
        document.querySelector(
          '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
        )
      ).toBeTruthy();
    });

    it('resets an enabled camera snapshot preview to the static icon', async () => {
      // Resetting asks first, so the page's own config writes land before it. They answer with what
      // the page holds, as Home Assistant's would.
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '5s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="camera.front_door"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#camera-preview-refresh-select').value).toBe('5s');
      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('#reset-rename-btn').click();

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.quickAccessTileOptions['camera.front_door']).toBeUndefined();
      expect(
        document.querySelector(
          '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
        )
      ).toBeNull();
    });

    it('forces a camera snapshot refresh after the live viewer closes', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '30s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });
      ui.renderActiveTab();

      document.dispatchEvent(
        new CustomEvent('camera-modal-closed', {
          detail: { entityId: 'camera.front_door' },
        })
      );

      expect(camera.refreshCameraPreview).toHaveBeenCalledWith('camera.front_door', {
        force: true,
      });
    });

    it('uses the live to-do count even when cached items disagree', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['todo.shopping'];
      state.setConfig(config);
      state.setStates({
        'todo.shopping': {
          entity_id: 'todo.shopping',
          state: '0',
          attributes: {
            friendly_name: 'Shopping',
          },
        },
      });
      mockCallServiceWithResponse.mockResolvedValueOnce({
        'todo.shopping': {
          items: [
            { uid: '1', summary: '<milk>', status: 'needs_action' },
            { uid: '2', summary: 'Done', status: 'completed' },
            { uid: '3', summary: 'Eggs', status: 'needs_action' },
          ],
        },
      });

      ui.renderActiveTab();
      await Promise.resolve();
      await Promise.resolve();

      const todoTile = document.querySelector(
        '.control-item.todo-entity[data-entity-id="todo.shopping"]'
      );
      expect(todoTile).toBeTruthy();
      expect(todoTile.querySelector('.control-name').textContent).toBe('Shopping');
      expect(todoTile.querySelector('.todo-active-count').textContent).toBe('0 active');
      expect(mockCallServiceWithResponse).toHaveBeenCalledWith('todo', 'get_items', {
        entity_id: 'todo.shopping',
      });
    });

    it('queues a genuinely fresh forced todo read behind an older pending request', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['todo.race'];
      state.setConfig(config);
      state.setStates({
        'todo.race': {
          entity_id: 'todo.race',
          state: '0',
          attributes: { friendly_name: 'Shopping' },
        },
      });

      let resolveInitialRequest;
      mockCallServiceWithResponse
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveInitialRequest = resolve;
            })
        )
        .mockResolvedValueOnce({
          'todo.race': {
            items: [{ uid: 'fresh', summary: 'Fresh item', status: 'needs_action' }],
          },
        });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="todo.race"]').click();
      expect(mockCallServiceWithResponse).toHaveBeenCalledTimes(1);

      resolveInitialRequest({
        'todo.race': {
          items: [{ uid: 'stale', summary: 'Stale item', status: 'needs_action' }],
        },
      });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockCallServiceWithResponse).toHaveBeenCalledTimes(2);
      expect(document.querySelector('.todo-item-summary')?.textContent).toBe('Fresh item');
    });

    it('renders calendar tiles with next event details from attributes', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['calendar.family'];
      state.setConfig(config);
      state.setStates({
        'calendar.family': {
          entity_id: 'calendar.family',
          state: 'on',
          attributes: {
            friendly_name: 'Family Calendar',
            message: 'Dentist <checkup>',
            start_time: '2026-07-06T09:30:00',
          },
        },
      });

      ui.renderActiveTab();

      const calendarTile = document.querySelector(
        '.control-item.calendar-entity[data-entity-id="calendar.family"]'
      );
      expect(calendarTile).toBeTruthy();
      expect(calendarTile.querySelector('.control-name').textContent).toBe('Family Calendar');
      expect(calendarTile.querySelector('.calendar-next-event').textContent).toContain(
        'Dentist <checkup>'
      );
      expect(calendarTile.innerHTML).not.toContain('<checkup>');
    });

    it('presses input button helpers from quick access tiles', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['input_button.tv_rewind'];
      state.setConfig(config);
      state.setStates({
        'input_button.tv_rewind': sampleStates['input_button.tv_rewind'],
      });

      ui.renderActiveTab();

      const inputButtonTile = document.querySelector(
        '.control-item[data-entity-id="input_button.tv_rewind"]'
      );
      expect(inputButtonTile).toBeTruthy();
      expect(inputButtonTile.title).toBe('Click to press TV Rewind');

      inputButtonTile.click();

      expect(mockCallService).toHaveBeenCalledWith('input_button', 'press', {
        entity_id: 'input_button.tv_rewind',
      });
    });

    it('hides value font size controls for quick access tiles without displayed values', async () => {
      // Resetting asks first, so the page's own config writes land before it. They answer with what
      // the page holds, as Home Assistant's would.
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      const config = state.CONFIG;
      config.favoriteEntities = ['input_button.tv_rewind'];
      config.quickAccessTileOptions = {
        'input_button.tv_rewind': { valueSize: 'extra-large' },
      };
      state.setConfig(config);
      state.setStates({
        'input_button.tv_rewind': sampleStates['input_button.tv_rewind'],
      });

      ui.renderActiveTab();

      const inputButtonTile = document.querySelector(
        '.control-item[data-entity-id="input_button.tv_rewind"]'
      );
      expect(inputButtonTile).toBeTruthy();
      expect(inputButtonTile.dataset.valueSize).toBeUndefined();
      expect(inputButtonTile.querySelector('.control-state')).toBeNull();

      ui.toggleReorganizeMode();
      inputButtonTile.querySelector('.rename-btn').click();

      const modal = document.querySelector('.rename-modal');
      expect(modal).toBeTruthy();
      expect(modal.querySelector('#tile-value-size-select')).toBeNull();

      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('#reset-rename-btn').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.quickAccessTileOptions['input_button.tv_rewind']).toBeUndefined();
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          quickAccessTileOptions: {},
        })
      );
    });

    it('renders quick access temperature sensors as large rounded readouts', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.dataset.valueSize).toBe('auto');
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('29.3');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('°C');
      expect(sensorTile.title).toBe('Office Temperature: 29.3°C');
    });

    it('saves quick access tile value font size from the pencil settings modal', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.quickAccessTileOptions = {};
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      const sizeSelect = modal.querySelector('#tile-value-size-select');
      expect(sizeSelect.value).toBe('auto');
      sizeSelect.value = 'extra-large';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        valueSize: 'extra-large',
      });
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          quickAccessTileOptions: {
            'sensor.office_temperature': { valueSize: 'extra-large' },
          },
        })
      );
      expect(document.querySelector('.rename-modal')).toBeNull();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.valueSize).toBe('extra-large');
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('29.3');
    });

    function seedOfficeTemperatureTile() {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.quickAccessTileOptions = {};
      config.trayEntities = {};
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();
      return document.querySelector('.rename-modal');
    }

    describe('keyboard', () => {
      const press = (target, key, init = {}) => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        target.dispatchEvent(event);
        return event;
      };
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
      const editMode = () => document.getElementById('quick-controls').classList;

      it('is a named dialog that opens with the name selected, not on Close', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const input = modal.querySelector('#rename-input');

        expect(modal.getAttribute('role')).toBe('dialog');
        expect(modal.getAttribute('aria-modal')).toBe('true');
        expect(document.getElementById(modal.getAttribute('aria-labelledby')).textContent).toBe(
          'Tile settings'
        );
        // Typing replaces the name instead of landing in front of it.
        expect(document.activeElement).toBe(input);
        expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
      });

      it('closes on Escape without ending Reorganize mode behind it', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        expect(editMode()).toContain('reorganize-mode');

        const event = press(document.activeElement, 'Escape');
        await settle();

        expect(event.defaultPrevented).toBe(true);
        expect(document.querySelector('.rename-modal')).toBeNull();
        expect(modal.isConnected).toBe(false);
        expect(editMode()).toContain('reorganize-mode');
      });

      it('ends Reorganize mode on the next Escape, once nothing is open over it', async () => {
        seedOfficeTemperatureTile();
        await settle();
        press(document.activeElement, 'Escape');
        await settle();

        press(document.body, 'Escape');

        expect(editMode()).not.toContain('reorganize-mode');
      });

      it('ends Reorganize mode on the first Escape when a toast was already up before it began', () => {
        const actualDialogs = jest.requireActual('../../src/dialogs.js');
        document.body.insertAdjacentHTML('beforeend', '<div id="toast-container"></div>');
        // Any toast installs the toast manager's Escape handler, which then runs before the one
        // Reorganize mode adds. The mode's own notice is a toast too, and so was this.
        actualDialogs.showToast('Layout saved', 'success', 60000);
        dialogs.showToast.mockImplementationOnce(actualDialogs.showToast);
        state.CONFIG.favoriteEntities = ['sensor.office_temperature'];
        ui.renderActiveTab();

        try {
          ui.toggleReorganizeMode();
          expect(document.querySelectorAll('#toast-container .toast')).toHaveLength(2);
          const event = press(document.body, 'Escape');

          expect(event.defaultPrevented).toBe(true);
          expect(editMode()).not.toContain('reorganize-mode');
          // The key went to the mode, not to either toast.
          expect(document.querySelectorAll('#toast-container .toast-closing')).toHaveLength(0);
        } finally {
          // Their clocks are real timers, which must not outlive the test.
          document
            .querySelectorAll('#toast-container .toast')
            .forEach((toast) => actualDialogs.dismissToast(toast));
        }
      });

      it('saves on Enter in the name field', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const input = modal.querySelector('#rename-input');
        input.value = 'Desk temperature';

        const event = press(input, 'Enter');
        await settle();

        expect(event.defaultPrevented).toBe(true);
        expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBe(
          'Desk temperature'
        );
        expect(document.querySelector('.rename-modal')).toBeNull();
      });

      it('leaves Enter on a button to that button', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const cancel = modal.querySelector('#cancel-rename-btn');

        expect(press(cancel, 'Enter').defaultPrevented).toBe(false);
        expect(document.querySelector('.rename-modal')).toBe(modal);
      });

      it('keeps Tab inside the dialog and wraps at its ends', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const first = modal.querySelector('.close-btn');
        const last = modal.querySelector('#save-rename-btn');

        last.focus();
        expect(press(last, 'Tab').defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(first);
        expect(press(first, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(last);
      });

      it('closes on a click on the backdrop, and not on a click inside the dialog', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();

        modal.querySelector('.modal-body').click();
        expect(document.querySelector('.rename-modal')).toBe(modal);
        modal.click();
        await settle();

        expect(document.querySelector('.rename-modal')).toBeNull();
      });

      it('gives keyboard focus back to the control it had when a failed save puts the form back', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const save = modal.querySelector('#save-rename-btn');
        modal.querySelector('#rename-input').value = 'Desk temperature';
        mockElectronAPI.updateConfig.mockRejectedValueOnce(new Error('disk full'));
        save.focus();

        save.click();
        // Disabling the focused button drops the browser's focus to <body>.
        save.blur();
        await settle();
        await settle();

        expect(save.disabled).toBe(false);
        expect(document.activeElement).toBe(save);
      });
    });

    it('lists the Tile Settings buttons in the order they are read and tabbed through', () => {
      const modal = seedOfficeTemperatureTile();

      expect(
        [...modal.querySelectorAll('.modal-footer button')].map((button) => button.id)
      ).toEqual(['reset-rename-btn', 'cancel-rename-btn', 'save-rename-btn']);
    });

    describe('tile color', () => {
      const officeTile = () =>
        document.querySelector('.control-item[data-entity-id="sensor.office_temperature"]');
      const pickSwatch = (modal, color) => {
        const radio = modal.querySelector(`input[name="tile-color"][value="${color}"]`);
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
      };
      const save = async (modal) => {
        modal.querySelector('#save-rename-btn').click();
        await Promise.resolve();
        await Promise.resolve();
      };

      it('starts on the accent swatch, then the presets, each named for screen readers', () => {
        const modal = seedOfficeTemperatureTile();
        const radios = [...modal.querySelectorAll('input[name="tile-color"]')];

        expect(radios[0].value).toBe('');
        expect(radios[0].checked).toBe(true);
        expect(radios.map((radio) => radio.value)).toContain('#F43F5E');
        const rose = modal.querySelector('input[name="tile-color"][value="#F43F5E"]');
        expect(rose.closest('label').textContent.trim()).toBe('Rose');
        expect(modal.querySelector('#tile-color-custom').getAttribute('aria-label')).toBe(
          'Pick another color'
        );
      });

      it('saves a swatch as the tile color and dresses the tile in it', async () => {
        const modal = seedOfficeTemperatureTile();
        pickSwatch(modal, '#F43F5E');
        await save(modal);

        expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
          color: '#F43F5E',
        });
        expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            quickAccessTileOptions: { 'sensor.office_temperature': { color: '#F43F5E' } },
          })
        );
        const tile = officeTile();
        expect(tile.dataset.tileColor).toBe('#F43F5E');
        expect(tile.dataset.tileColorTone).toBe('warm');
        expect(tile.style.getPropertyValue('--tile-accent')).toBe('#F43F5E');
        expect(tile.style.getPropertyValue('--tile-accent-rgb')).toBe('244, 63, 94');
      });

      it('takes any color from the picker, and opens on it next time', async () => {
        let modal = seedOfficeTemperatureTile();
        const picker = modal.querySelector('#tile-color-custom');
        picker.value = '#123abc';
        picker.dispatchEvent(new Event('input'));

        expect([...modal.querySelectorAll('input[name="tile-color"]')].some((r) => r.checked)).toBe(
          false
        );
        expect(picker.dataset.selected).toBe('true');
        await save(modal);

        expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature'].color).toBe(
          '#123ABC'
        );
        expect(officeTile().dataset.tileColorTone).toBe('cool');

        officeTile().querySelector('.rename-btn').click();
        modal = document.querySelector('.rename-modal');
        expect(modal.querySelector('#tile-color-custom').value).toBe('#123abc');
        expect(modal.querySelector('#tile-color-custom').dataset.selected).toBe('true');
      });

      it('goes back to the accent with the accent swatch, and leaves no colour behind', async () => {
        let modal = seedOfficeTemperatureTile();
        pickSwatch(modal, '#94A3B8');
        await save(modal);
        expect(officeTile().dataset.tileColorTone).toBe('neutral');

        officeTile().querySelector('.rename-btn').click();
        modal = document.querySelector('.rename-modal');
        expect(modal.querySelector('input[name="tile-color"][value="#94A3B8"]').checked).toBe(true);
        pickSwatch(modal, '');
        await save(modal);

        expect(state.CONFIG.quickAccessTileOptions).toEqual({});
        const tile = officeTile();
        expect(tile.dataset.tileColor).toBeUndefined();
        expect(tile.dataset.tileColorTone).toBeUndefined();
        expect(tile.style.getPropertyValue('--tile-accent')).toBe('');
      });

      it('is cleared by Reset to default', async () => {
        let modal = seedOfficeTemperatureTile();
        pickSwatch(modal, '#10B981');
        await save(modal);

        officeTile().querySelector('.rename-btn').click();
        modal = document.querySelector('.rename-modal');
        dialogs.showConfirm.mockResolvedValueOnce(true);
        modal.querySelector('#reset-rename-btn').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await Promise.resolve();

        expect(state.CONFIG.quickAccessTileOptions).toEqual({});
        expect(officeTile().dataset.tileColor).toBeUndefined();
      });

      it('ignores a saved colour that is not a hex colour', () => {
        const config = state.CONFIG;
        config.favoriteEntities = ['sensor.office_temperature'];
        config.quickAccessTileOptions = { 'sensor.office_temperature': { color: 'red; x: y' } };
        state.setConfig(config);
        state.setStates({
          'sensor.office_temperature': {
            entity_id: 'sensor.office_temperature',
            state: '21',
            attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
          },
        });
        ui.renderActiveTab();

        expect(officeTile().dataset.tileColor).toBeUndefined();
        expect(officeTile().getAttribute('style') || '').not.toContain('--tile-');
      });
    });

    it('opens from the tile menu, and the menu turns Reorganize mode on without toggling it', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      const editMode = () =>
        document.getElementById('quick-controls').classList.contains('reorganize-mode');

      ui.openTileSettings('sensor.office_temperature');
      expect(document.querySelector('.rename-modal #rename-input').value).toBe(
        'Office Temperature'
      );

      ui.enterReorganizeMode();
      expect(editMode()).toBe(true);
      ui.enterReorganizeMode();
      expect(editMode()).toBe(true);
      const button = document.getElementById('reorganize-quick-controls-btn');
      expect(button.getAttribute('aria-label')).toBe('Save and exit reorganize mode (Esc)');
      ui.exitReorganizeMode();
      expect(editMode()).toBe(false);
      expect(button.getAttribute('aria-label')).toBe('Reorganize Quick Access');
    });

    it("sets the tile's desktop pin text size and hides its icon, and a reset clears both", async () => {
      const modal = seedOfficeTemperatureTile();
      const textSize = modal.querySelector('#tile-pin-text-size-select');
      const icon = modal.querySelector('#tile-pin-icon-select');
      // Unset, the pin follows Settings, and the choice says what Settings has.
      expect(textSize.value).toBe('');
      expect(textSize.selectedOptions[0].textContent).toBe('Same as all pins (Normal)');
      expect(icon.value).toBe('');
      expect(icon.selectedOptions[0].textContent).toBe('Same as all pins (Shown)');

      textSize.value = 'extra-large';
      icon.value = 'hidden';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinTextSize: 'extra-large',
        pinShowIcon: false,
      });

      ui.openTileSettings('sensor.office_temperature');
      const reopened = document.querySelector('.rename-modal');
      expect(reopened.querySelector('#tile-pin-text-size-select').value).toBe('extra-large');
      expect(reopened.querySelector('#tile-pin-icon-select').value).toBe('hidden');
      const confirm = jest.spyOn(dialogs, 'showConfirm').mockResolvedValue(true);
      reopened.querySelector('#reset-rename-btn').click();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      confirm.mockRestore();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
    });

    it('names the all-pins setting a tile follows, and keeps an explicit Normal or Shown', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, desktopPinTextSize: 'large', desktopPinIcons: false },
      });
      const modal = seedOfficeTemperatureTile();
      const textSize = modal.querySelector('#tile-pin-text-size-select');
      const icon = modal.querySelector('#tile-pin-icon-select');
      expect(textSize.selectedOptions[0].textContent).toBe('Same as all pins (Large)');
      expect(icon.selectedOptions[0].textContent).toBe('Same as all pins (Hidden)');

      // This pin stays Normal with its icon while every other pin is Large without one.
      textSize.value = 'normal';
      icon.value = 'shown';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinTextSize: 'normal',
        pinShowIcon: true,
      });
    });

    it("marks a desktop pin's window with its text size and icon, from Settings or its tile", () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="desktop-pin-app"><div id="desktop-pin-content"></div><div id="desktop-pin-empty"></div></div>'
      );
      const sensor = {
        entity_id: 'sensor.office_temperature',
        state: '21.4',
        attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      const shell = document.getElementById('desktop-pin-app');
      const render = (uiSettings, tileOptions) => {
        state.setConfig({
          ...state.CONFIG,
          ui: {
            ...state.CONFIG.ui,
            desktopPinTextSize: undefined,
            desktopPinIcons: undefined,
            ...uiSettings,
          },
          quickAccessTileOptions: tileOptions ? { [sensor.entity_id]: tileOptions } : {},
        });
        ui.renderDesktopPinnedTile(sensor.entity_id, sensor, { hasSnapshot: true });
      };
      try {
        render({});
        expect(shell.dataset.pinTextSize).toBeUndefined();
        expect(shell.dataset.pinIcon).toBeUndefined();

        render({}, { pinTextSize: 'large', pinShowIcon: false });
        expect(shell.dataset.pinTextSize).toBe('large');
        expect(shell.dataset.pinIcon).toBe('hidden');

        // Settings sets every pin; a tile's own choice wins over it, Normal and Shown included.
        render({ desktopPinTextSize: 'extra-large', desktopPinIcons: false });
        expect(shell.dataset.pinTextSize).toBe('extra-large');
        expect(shell.dataset.pinIcon).toBe('hidden');
        render(
          { desktopPinTextSize: 'extra-large', desktopPinIcons: false },
          { pinTextSize: 'normal', pinShowIcon: true }
        );
        expect(shell.dataset.pinTextSize).toBeUndefined();
        expect(shell.dataset.pinIcon).toBeUndefined();

        // An unknown size from a hand-edited config reads as the one Settings gives.
        render({ desktopPinTextSize: 'large' }, { pinTextSize: 'huge' });
        expect(shell.dataset.pinTextSize).toBe('large');
        render({ desktopPinTextSize: 'huge' });
        expect(shell.dataset.pinTextSize).toBeUndefined();
      } finally {
        shell.remove();
      }
    });

    it('offers no icon choice for a pin that draws no icon', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['climate.bedroom'];
      state.setConfig(config);
      state.setStates({
        'climate.bedroom': {
          entity_id: 'climate.bedroom',
          state: 'cool',
          attributes: {
            friendly_name: 'Bedroom',
            hvac_modes: ['off', 'cool', 'heat'],
            temperature: 21,
            current_temperature: 23.5,
            supported_features: 1,
          },
        },
      });
      ui.renderActiveTab();
      ui.openTileSettings('climate.bedroom');
      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#tile-pin-text-size-select')).not.toBeNull();
      expect(modal.querySelector('#tile-pin-name-size-select')).not.toBeNull();
      expect(modal.querySelector('#tile-pin-icon-select')).toBeNull();
    });

    it('offers no pin text, name or icon choice for a scene, whose name fills its pin', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['scene.movie_night'];
      state.setConfig(config);
      state.setStates({
        'scene.movie_night': {
          entity_id: 'scene.movie_night',
          state: 'scening',
          attributes: { friendly_name: 'Movie night' },
        },
      });
      ui.renderActiveTab();
      ui.openTileSettings('scene.movie_night');
      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#tile-pin-text-size-select')).toBeNull();
      expect(modal.querySelector('#tile-pin-name-size-select')).toBeNull();
      expect(modal.querySelector('#tile-pin-icon-select')).toBeNull();
    });

    it("sets the tile's own pin name size, says what it follows, and a reset clears it", async () => {
      const modal = seedOfficeTemperatureTile();
      const nameSize = modal.querySelector('#tile-pin-name-size-select');
      // With no name size in Settings, a pin's name follows its own text size.
      expect(nameSize.value).toBe('');
      expect(nameSize.selectedOptions[0].textContent).toBe('Same as text size');
      expect([...nameSize.options].map((option) => option.value)).toEqual([
        '',
        'normal',
        'large',
        'extra-large',
      ]);

      // A Normal reading under a Large name, as #264 asked for.
      nameSize.value = 'large';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinNameSize: 'large',
      });

      ui.openTileSettings('sensor.office_temperature');
      const reopened = document.querySelector('.rename-modal');
      expect(reopened.querySelector('#tile-pin-name-size-select').value).toBe('large');
      const confirm = jest.spyOn(dialogs, 'showConfirm').mockResolvedValue(true);
      reopened.querySelector('#reset-rename-btn').click();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      confirm.mockRestore();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
    });

    it('names the name size Settings gives every pin, and keeps an explicit Normal', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, desktopPinNameSize: 'extra-large' },
      });
      const modal = seedOfficeTemperatureTile();
      const nameSize = modal.querySelector('#tile-pin-name-size-select');
      expect(nameSize.selectedOptions[0].textContent).toBe('Same as all pins (Extra large)');

      nameSize.value = 'normal';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinNameSize: 'normal',
      });
    });

    it("marks a desktop pin's window with its name size, which follows its text size unless set", () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="desktop-pin-app"><div id="desktop-pin-content"></div><div id="desktop-pin-empty"></div></div>'
      );
      const sensor = {
        entity_id: 'sensor.office_temperature',
        state: '21.4',
        attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      const shell = document.getElementById('desktop-pin-app');
      const render = (uiSettings, tileOptions) => {
        state.setConfig({
          ...state.CONFIG,
          ui: {
            ...state.CONFIG.ui,
            desktopPinTextSize: undefined,
            desktopPinNameSize: undefined,
            ...uiSettings,
          },
          quickAccessTileOptions: tileOptions ? { [sensor.entity_id]: tileOptions } : {},
        });
        ui.renderDesktopPinnedTile(sensor.entity_id, sensor, { hasSnapshot: true });
      };
      try {
        render({});
        expect(shell.dataset.pinNameSize).toBeUndefined();

        // Unset or 'auto', the name grows with the pin's text size, from Settings or the tile.
        render({ desktopPinTextSize: 'large' });
        expect(shell.dataset.pinNameSize).toBe('large');
        render(
          { desktopPinTextSize: 'large', desktopPinNameSize: 'auto' },
          {
            pinTextSize: 'extra-large',
          }
        );
        expect(shell.dataset.pinTextSize).toBe('extra-large');
        expect(shell.dataset.pinNameSize).toBe('extra-large');

        // A name size of its own leaves the reading where it is: #264's Normal reading under a
        // Large name.
        render({ desktopPinNameSize: 'large' });
        expect(shell.dataset.pinTextSize).toBeUndefined();
        expect(shell.dataset.pinNameSize).toBe('large');
        render({ desktopPinTextSize: 'extra-large', desktopPinNameSize: 'normal' });
        expect(shell.dataset.pinTextSize).toBe('extra-large');
        expect(shell.dataset.pinNameSize).toBeUndefined();

        // The tile's own name size wins over Settings and over the text size, Normal included.
        render({ desktopPinNameSize: 'extra-large' }, { pinNameSize: 'normal' });
        expect(shell.dataset.pinNameSize).toBeUndefined();
        render({ desktopPinTextSize: 'extra-large' }, { pinNameSize: 'large' });
        expect(shell.dataset.pinNameSize).toBe('large');

        // Unknown sizes from a hand-edited config fall through to the next choice.
        render({ desktopPinNameSize: 'large' }, { pinNameSize: 'huge' });
        expect(shell.dataset.pinNameSize).toBe('large');
        render({ desktopPinTextSize: 'large', desktopPinNameSize: 'huge' });
        expect(shell.dataset.pinNameSize).toBe('large');
      } finally {
        shell.remove();
      }
    });

    describe('fitting desktop pin text', () => {
      // jsdom lays nothing out, so each text gets a box and a width for its characters at its font
      // size, as Chromium would measure them.
      const sensor = (value) => ({
        entity_id: 'sensor.solar_production',
        state: value,
        attributes: { friendly_name: 'Solar production', unit_of_measurement: 'W' },
      });
      let shell;
      let style;

      beforeEach(() => {
        document.body.insertAdjacentHTML(
          'beforeend',
          '<div id="desktop-pin-app"><div id="desktop-pin-content"></div><div id="desktop-pin-empty"></div></div>'
        );
        shell = document.getElementById('desktop-pin-app');
        style = document.createElement('style');
        style.textContent =
          '.desktop-pin-panel-value { font-size: 30px; } .desktop-pin-panel-name { font-size: 20px; }';
        document.head.appendChild(style);
        state.setConfig({ ...state.CONFIG, quickAccessTileOptions: {} });
      });

      afterEach(() => {
        shell.remove();
        style.remove();
      });

      const lay = (element, boxWidth) => {
        Object.defineProperty(element, 'clientWidth', { configurable: true, value: boxWidth });
        Object.defineProperty(element, 'scrollWidth', {
          configurable: true,
          get: () =>
            Math.max(
              boxWidth,
              Math.round(
                element.textContent.length * parseFloat(getComputedStyle(element).fontSize) * 0.6
              )
            ),
        });
      };
      const render = (entity) =>
        ui.renderDesktopPinnedTile(entity.entity_id, entity, {
          hasSnapshot: true,
        });
      const text = (selector) => document.querySelector(`#desktop-pin-content ${selector}`);

      it('shrinks a reading too wide for its pin until it fits, and lets it grow back', () => {
        render(sensor('14285.6'));
        const value = text('.desktop-pin-panel-value');
        // "14,285.6 W" needs 180px at 30px, in a 150px box: it fits at 25px.
        lay(value, 150);
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        const fitted = parseFloat(value.style.fontSize);
        expect(value.dataset.pinTextFitted).toBe('true');
        // Measured at once: the reduced-motion stylesheet's 0.01ms transition would ease each size.
        expect(value.style.transitionProperty).toBe('none');
        expect(fitted).toBeLessThan(30);
        expect(fitted).toBeGreaterThanOrEqual(22.5);
        expect(value.scrollWidth).toBeLessThanOrEqual(151);

        // A reading that fits again gets its full size back.
        value.textContent = '842 W';
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        expect(value.style.fontSize).toBe('');
        expect(value.dataset.pinTextFitted).toBeUndefined();
      });

      it('stops a reading at three quarters of its size and a name at its usual size', () => {
        render(sensor('123456789012345.6'));
        const value = text('.desktop-pin-panel-value');
        const name = text('.desktop-pin-panel-name');
        lay(value, 60);
        lay(name, 60);
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        // The reading is still too wide at its floor, so its ellipsis stays.
        expect(parseFloat(value.style.fontSize)).toBe(22.5);
        // The name is at its usual size (no name scale on this pin), so it is left as it was.
        expect(name.style.fontSize).toBe('');
        expect(name.dataset.pinTextFitted).toBeUndefined();
      });

      it('leaves alone text that is hidden or not laid out', () => {
        render(sensor('14285.6'));
        const value = text('.desktop-pin-panel-value');
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        expect(value.style.fontSize).toBe('');
        ui.fitDesktopPinTexts(null);
        ui.fitDesktopPinTexts(document);
      });
    });

    it('switches a sensor tile to a gauge with a custom range from the settings modal', async () => {
      const modal = seedOfficeTemperatureTile();
      const chartSelect = modal.querySelector('#tile-chart-type-select');
      const rangeGroup = modal.querySelector('#tile-gauge-range-group');
      expect(chartSelect.value).toBe('line');
      expect(rangeGroup.hidden).toBe(true);

      chartSelect.value = 'gauge';
      chartSelect.dispatchEvent(new Event('change'));
      expect(rangeGroup.hidden).toBe(false);
      modal.querySelector('#tile-gauge-min-input').value = '10';
      modal.querySelector('#tile-gauge-max-input').value = '40';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        chartType: 'gauge',
        gaugeMin: 10,
        gaugeMax: 40,
      });
      expect(document.querySelector('.rename-modal')).toBeNull();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.chartType).toBe('gauge');
      expect(sensorTile.querySelector('.control-sensor-sparkline')).toBeNull();
      const gaugeSvg = sensorTile.querySelector('.control-sensor-gauge-svg');
      expect(gaugeSvg).not.toBeNull();
      expect(gaugeSvg.getAttribute('data-gauge-source')).toBe('custom');
      expect(gaugeSvg.getAttribute('data-gauge-min')).toBe('10');
      expect(gaugeSvg.getAttribute('data-gauge-max')).toBe('40');
      const bounds = Array.from(gaugeSvg.querySelectorAll('.control-sensor-gauge-bound')).map(
        (node) => node.textContent
      );
      expect(bounds).toEqual(['10', '40']);
      expect(gaugeSvg.querySelector('.control-sensor-gauge-value')).not.toBeNull();
      // The bound labels are anchored by the writing direction, so the gauge always reads left to
      // right, in a right-to-left language too.
      expect(gaugeSvg.style.direction).toBe('ltr');
    });

    it('rejects a gauge range whose minimum is not below its maximum', async () => {
      const modal = seedOfficeTemperatureTile();
      const chartSelect = modal.querySelector('#tile-chart-type-select');
      chartSelect.value = 'gauge';
      chartSelect.dispatchEvent(new Event('change'));
      modal.querySelector('#tile-gauge-min-input').value = '50';
      modal.querySelector('#tile-gauge-max-input').value = '40';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(document.querySelector('.rename-modal')).not.toBeNull();
      expect(state.CONFIG.quickAccessTileOptions).toEqual({});
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalledWith(
        expect.objectContaining({ quickAccessTileOptions: expect.anything() })
      );
    });

    it('drops the chart band entirely when the chart type is none', async () => {
      const modal = seedOfficeTemperatureTile();
      modal.querySelector('#tile-chart-type-select').value = 'none';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        chartType: 'none',
      });
      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.chartType).toBe('none');
      expect(sensorTile.querySelector('.control-sensor-sparkline')).toBeNull();
      expect(sensorTile.querySelector('.control-sensor-gauge')).toBeNull();
    });

    it('toggles tray membership from the settings modal when the host has a tray', async () => {
      const previousHost = getRendererHost();
      setRendererHost(createElectronHost(mockElectronAPI, '3.11.0-beta.1'));
      try {
        const modal = seedOfficeTemperatureTile();
        const trayCheckbox = modal.querySelector('#tile-tray-checkbox');
        expect(trayCheckbox).not.toBeNull();
        expect(trayCheckbox.checked).toBe(false);
        expect(ui.isEntityInTray('sensor.office_temperature')).toBe(false);

        trayCheckbox.checked = true;
        modal.querySelector('#save-rename-btn').click();

        await Promise.resolve();
        await Promise.resolve();

        expect(state.CONFIG.trayEntities).toEqual({ 'sensor.office_temperature': {} });
        expect(ui.isEntityInTray('sensor.office_temperature')).toBe(true);
        expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            trayEntities: { 'sensor.office_temperature': {} },
          })
        );
        expect(document.querySelector('.rename-modal')).toBeNull();
      } finally {
        setRendererHost(previousHost);
      }
    });

    it('saves tray identification options and resets them without removing the tray icon', async () => {
      const previousHost = getRendererHost();
      setRendererHost(createElectronHost(mockElectronAPI, '3.11.0-beta.1'));
      try {
        const modal = seedOfficeTemperatureTile();
        const checkbox = modal.querySelector('#tile-tray-checkbox');
        expect(modal.querySelector('#tile-tray-options').hidden).toBe(true);
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change'));
        expect(modal.querySelector('#tile-tray-options').hidden).toBe(false);
        modal.querySelector('#tile-tray-label').value = ' Office ';
        modal.querySelector('#tile-tray-color').value = 'purple';
        modal.querySelector('#save-rename-btn').click();
        await Promise.resolve();
        await Promise.resolve();
        expect(state.CONFIG.trayEntities['sensor.office_temperature']).toEqual({
          label: 'Office',
          color: 'purple',
        });

        document.querySelector('[data-entity-id="sensor.office_temperature"] .rename-btn').click();
        const reopened = document.querySelector('.rename-modal');
        expect(reopened.querySelector('#tile-tray-label').value).toBe('Office');
        expect(reopened.querySelector('#tile-tray-color').value).toBe('purple');
        dialogs.showConfirm.mockResolvedValueOnce(true);
        reopened.querySelector('#reset-rename-btn').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(state.CONFIG.trayEntities['sensor.office_temperature']).toEqual({});
      } finally {
        setRendererHost(previousHost);
      }
    });

    it('keeps tile settings and the editor intact when a narrow save is rejected', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.customEntityNames = {};
      config.quickAccessTileOptions = {};
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      const nameInput = modal.querySelector('#rename-input');
      const sizeSelect = modal.querySelector('#tile-value-size-select');
      nameInput.value = 'Desk Temperature';
      sizeSelect.value = 'extra-large';

      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'disk full',
        config: authoritativeBefore,
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        modal.querySelector('#save-rename-btn').click();
        await Promise.resolve();
        await Promise.resolve();
      } finally {
        consoleError.mockRestore();
      }

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith({
        customEntityNames: {
          'sensor.office_temperature': 'Desk Temperature',
        },
        quickAccessTileOptions: {
          'sensor.office_temperature': { valueSize: 'extra-large' },
        },
      });
      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBeUndefined();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
      expect(document.querySelector('.rename-modal')).toBe(modal);
      expect(nameInput.value).toBe('Desk Temperature');
      expect(sizeSelect.value).toBe('extra-large');
      expect(modal.querySelector('#save-rename-btn').disabled).toBe(false);
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('disk full'),
        'error',
        4000
      );
      expect(dialogs.showToast.mock.calls.some((call) => call[1] === 'success')).toBe(false);
    });

    it('locks every Tile Settings action until a deferred save settles', async () => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['sensor.office_temperature'],
        customTabs: [
          {
            id: 'default',
            name: 'All',
            entityIds: ['sensor.office_temperature'],
          },
        ],
        activeTabId: 'default',
        customEntityNames: {},
        quickAccessTileOptions: {},
      });
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21.5',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      modal.querySelector('#rename-input').value = 'Desk Temperature';
      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      let resolveSave;
      let submittedPatch;
      mockElectronAPI.updateConfig.mockImplementationOnce(
        (patch) =>
          new Promise((resolve) => {
            submittedPatch = patch;
            resolveSave = resolve;
          })
      );

      modal.querySelector('#save-rename-btn').click();

      expect(modal.querySelector('#save-rename-btn').disabled).toBe(true);
      expect(modal.querySelector('#reset-rename-btn').disabled).toBe(true);
      expect(modal.querySelector('#cancel-rename-btn').disabled).toBe(true);
      expect(modal.querySelector('.close-btn').disabled).toBe(true);
      modal.querySelector('#cancel-rename-btn').click();
      modal.querySelector('#reset-rename-btn').click();
      modal.querySelector('.close-btn').click();
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(document.querySelector('.rename-modal')).toBe(modal);
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);

      resolveSave({
        ...authoritativeBefore,
        ...submittedPatch,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(document.querySelector('.rename-modal')).toBeNull();
      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBe('Desk Temperature');
    });

    it('resets quick access tile name and value font size from the pencil settings modal', async () => {
      // Resetting asks first, so the page's own config writes land before it. They answer with what
      // the page holds, as Home Assistant's would.
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.customEntityNames = {
        'sensor.office_temperature': 'Desk "Temp"',
      };
      config.quickAccessTileOptions = {
        'sensor.office_temperature': { valueSize: 'large' },
      };
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#rename-input').value).toBe('Desk "Temp"');
      expect(modal.querySelector('#tile-value-size-select').value).toBe('large');
      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('#reset-rename-btn').click();

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBeUndefined();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          customEntityNames: {},
          quickAccessTileOptions: {},
        })
      );

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.valueSize).toBe('auto');
      expect(sensorTile.querySelector('.control-name').textContent).toBe('Office Temperature');
    });

    it.each([
      ['an empty field', ''],
      ['the Home Assistant name typed back', 'Office Temperature'],
    ])('gives the tile its own name back when the Display Name is %s', async (_label, typed) => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.customEntityNames = { 'sensor.office_temperature': 'Desk' };
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#rename-input').value).toBe('Desk');
      modal.querySelector('#rename-input').value = typed;
      modal.querySelector('#save-rename-btn').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBeUndefined();
      expect(
        document.querySelector(
          '.control-item[data-entity-id="sensor.office_temperature"] .control-name'
        ).textContent
      ).toBe('Office Temperature');
    });

    it('draws the Reorganize chips with line icons and names them', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature' },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      const tile = document.querySelector(
        '.control-item[data-entity-id="sensor.office_temperature"]'
      );
      expect(tile.querySelector('.rename-btn svg').dataset.icon).toBe('pencil');
      expect(tile.querySelector('.remove-btn svg').dataset.icon).toBe('x');
      // The icons are hidden from screen readers; the buttons keep their own names.
      expect(tile.querySelector('.rename-btn').getAttribute('aria-label')).toContain(
        'Office Temperature'
      );
      expect(tile.querySelector('.remove-btn').getAttribute('aria-label')).toContain(
        'Office Temperature'
      );
    });

    it('limits a tile display name to what a settings file can carry', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature' },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      // The settings file holds at most 256 characters of text, so the field stops well short.
      expect(document.querySelector('#rename-input').maxLength).toBe(64);
    });

    it('trims trailing zeros for quick access humidity readouts', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_humidity'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_humidity': {
          entity_id: 'sensor.office_humidity',
          state: '37.0',
          attributes: {
            friendly_name: 'Office Humidity',
            unit_of_measurement: '%',
            device_class: 'humidity',
          },
        },
      });

      ui.renderActiveTab();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_humidity"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('37');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('%');
    });

    it.each([
      ['02134', 'a code with a leading zero'],
      ['1e3', 'an exponent'],
      ['0x10', 'a hex number'],
    ])('shows %s (%s) as text, with no readout or chart', (reading) => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.zip'];
      state.setConfig(config);
      state.setStates({
        'sensor.zip': {
          entity_id: 'sensor.zip',
          state: reading,
          attributes: { friendly_name: 'Zip code' },
        },
      });

      ui.renderActiveTab();

      const tile = document.querySelector('.control-item[data-entity-id="sensor.zip"]');
      expect(tile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(tile.querySelector('.control-state').textContent).toBe(reading);
    });

    it('keeps a value just below zero from reading "-0"', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.cold_room'];
      state.setConfig(config);
      state.setStates({
        'sensor.cold_room': {
          entity_id: 'sensor.cold_room',
          state: '-0.04',
          attributes: {
            friendly_name: 'Cold room',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();

      const tile = document.querySelector('.control-item[data-entity-id="sensor.cold_room"]');
      expect(tile.querySelector('.control-sensor-value').textContent).toBe('-0.04');
    });

    it('caps other quick access numeric sensor readouts at two decimals', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_power'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_power': {
          entity_id: 'sensor.office_power',
          state: '123.4567',
          attributes: {
            friendly_name: 'Office Power',
            unit_of_measurement: 'W',
            device_class: 'power',
          },
        },
      });

      ui.renderActiveTab();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_power"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('123.46');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('W');
    });

    it('measures a reading for its fit at the stylesheet size, with no transition running', () => {
      // Under reduced motion every property eases over 0.01ms. A refit that cleared the fitted size
      // and measured at once read the old, smaller size as the natural one, judged the number to fit
      // and left it cut at full size once the size settled ('1,234,567,8... Wh').
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.energy_total'];
      state.setConfig(config);
      const reading = (value) => ({
        entity_id: 'sensor.energy_total',
        state: value,
        attributes: { friendly_name: 'Energy', unit_of_measurement: 'Wh' },
      });
      state.setStates({ 'sensor.energy_total': reading('1234567890.12') });
      ui.renderActiveTab();
      const value = document.querySelector(
        '[data-entity-id="sensor.energy_total"] .control-sensor-value'
      );
      Object.defineProperty(value, 'scrollWidth', { configurable: true, get: () => 145 });
      Object.defineProperty(value, 'clientWidth', { configurable: true, get: () => 119 });
      const measured = [];
      const realGetComputedStyle = window.getComputedStyle;
      const spy = jest.spyOn(window, 'getComputedStyle').mockImplementation((element, ...rest) => {
        if (element !== value) return realGetComputedStyle(element, ...rest);
        measured.push({ transition: value.style.transition, fontSize: value.style.fontSize });
        return { fontSize: '18px' };
      });
      try {
        value.style.fontSize = '13.5px';
        ui.updateEntityInUI(reading('1234567891.12'));
      } finally {
        spy.mockRestore();
      }

      expect(measured).toEqual([{ transition: 'none', fontSize: '' }]);
      expect(value.style.fontSize).toBe('14.5px');
      expect(value.style.transition).toBe('');
    });

    it('keeps quick access numeric sensor formatting after live entity updates', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.updateEntityInUI({
        entity_id: 'sensor.office_temperature',
        state: '30.5999988132053',
        attributes: {
          friendly_name: 'Office Temperature',
          unit_of_measurement: '°C',
          device_class: 'temperature',
        },
      });

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('30.6');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('°C');
    });

    it('leaves non-numeric quick access sensors on the standard state path', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.window_status'];
      state.setConfig(config);
      state.setStates({
        'sensor.window_status': {
          entity_id: 'sensor.window_status',
          state: 'open',
          attributes: {
            friendly_name: 'Window Status',
          },
        },
      });

      ui.renderActiveTab();

      const sensorTile = document.querySelector(
        '.control-item[data-entity-id="sensor.window_status"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(sensorTile.querySelector('.control-sensor-value')).toBeNull();
      expect(sensorTile.querySelector('.control-state').textContent).toBe('open');
    });

    it('keeps timer-like quick access sensors on the timer tile path', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.kitchen_timer'];
      state.setConfig(config);
      state.setStates({
        'sensor.kitchen_timer': {
          entity_id: 'sensor.kitchen_timer',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            duration: '00:10:00',
          },
        },
      });

      ui.renderActiveTab();

      const timerTile = document.querySelector(
        '.control-item.timer-entity[data-entity-id="sensor.kitchen_timer"]'
      );
      expect(timerTile).toBeTruthy();
      expect(timerTile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(timerTile.querySelector('.control-sensor-value')).toBeNull();
    });

    it('does not cache a success:false history response as fresh empty data', async () => {
      const warningSpy = jest.spyOn(console, 'warn').mockImplementation();
      const entity = {
        entity_id: 'sensor.audit_history',
        state: '21.5',
        attributes: {
          friendly_name: 'Audit History',
          unit_of_measurement: '°C',
          device_class: 'temperature',
        },
      };
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: [entity.entity_id],
      });
      state.setStates({ [entity.entity_id]: entity });
      mockRequest.mockResolvedValue({
        success: false,
        error: { message: 'Recorder unavailable' },
      });

      ui.renderActiveTab();
      await Promise.resolve();
      await Promise.resolve();
      document.querySelector(`[data-entity-id="${entity.entity_id}"]`).click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockRequest).toHaveBeenCalledTimes(2);
      expect(warningSpy).toHaveBeenCalledWith(
        'Sensor history request failed:',
        expect.objectContaining({ message: 'Recorder unavailable' })
      );
      warningSpy.mockRestore();
    });

    it('does not apply quick access sensor readout formatting to primary entity cards', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="time-card"></div>');
      const config = state.CONFIG;
      config.favoriteEntities = [];
      config.primaryCards = ['sensor.office_temperature', 'none'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();

      const primarySensorTile = document.querySelector(
        '#weather-card .control-item[data-entity-id="sensor.office_temperature"]'
      );
      expect(primarySensorTile).toBeTruthy();
      expect(primarySensorTile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(primarySensorTile.querySelector('.control-sensor-value')).toBeNull();
      // The text is rounded like the tile's readout, not printed with every digit Home Assistant sends.
      expect(primarySensorTile.querySelector('.control-state').textContent).toBe('29.3°C');
    });

    it('re-renders climate tiles when temperature attributes change', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['climate.living_room'];
      state.setConfig(config);

      state.setStates({
        'climate.living_room': {
          entity_id: 'climate.living_room',
          state: 'heat',
          attributes: {
            friendly_name: 'Living Room',
            current_temperature: 70,
            temperature: 72,
          },
        },
      });

      ui.renderActiveTab();

      let climateState = document.querySelector(
        '.control-item[data-entity-id="climate.living_room"] .control-state'
      );
      expect(climateState).toBeTruthy();
      expect(climateState.textContent).toContain('70');

      state.setStates({
        'climate.living_room': {
          entity_id: 'climate.living_room',
          state: 'heat',
          attributes: {
            friendly_name: 'Living Room',
            current_temperature: 71,
            temperature: 72,
          },
        },
      });

      ui.renderActiveTab();

      climateState = document.querySelector(
        '.control-item[data-entity-id="climate.living_room"] .control-state'
      );
      expect(climateState).toBeTruthy();
      expect(climateState.textContent).toContain('71');
    });

    it('discovers climate entities in the Quick Access picker', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<input id="quick-controls-search" /><div id="quick-controls-list"></div>'
      );
      state.setStates({
        'sensor.bedroom_temperature': {
          entity_id: 'sensor.bedroom_temperature',
          state: '24',
          attributes: { friendly_name: 'Bedroom Temperature' },
        },
        'climate.bedroom_air_conditioner': sampleStates['climate.bedroom_air_conditioner'],
      });

      ui.populateQuickControlsList();

      expect(
        document.querySelector(
          '.entity-selector-btn[data-entity-id="climate.bedroom_air_conditioner"]'
        )
      ).toBeTruthy();
    });

    it("renders only an air conditioner's advertised climate controls", () => {
      jest.useFakeTimers();
      const airConditioner = sampleStates['climate.bedroom_air_conditioner'];

      ui.executeEntityPrimaryAction(airConditioner);

      const modal = document.querySelector('.climate-modal');
      expect(modal).toBeTruthy();
      expect(modal.querySelector('#climate-slider').step).toBe('1');
      expect(
        [...modal.querySelectorAll('.climate-mode-btn')].map((button) => button.dataset.mode)
      ).toEqual(['off', 'cool', 'dry', 'fan_only']);
      expect(
        [...modal.querySelectorAll('.climate-fan-mode-btn')].map((button) => button.dataset.mode)
      ).toEqual(['low', 'medium', 'high']);

      const slider = modal.querySelector('#climate-slider');
      slider.value = '23';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      jest.advanceTimersByTime(300);

      expect(mockCallService).toHaveBeenCalledWith('climate', 'set_temperature', {
        entity_id: 'climate.bedroom_air_conditioner',
        temperature: 23,
      });
      jest.useRealTimers();
    });

    it('tells assistive technology which climate mode and fan mode is on', () => {
      ui.executeEntityPrimaryAction(sampleStates['climate.bedroom_air_conditioner']);

      const modal = document.querySelector('.climate-modal');
      const pressed = (selector) =>
        [...modal.querySelectorAll(selector)].map((button) => [
          button.classList.contains('active'),
          button.getAttribute('aria-pressed'),
        ]);
      for (const selector of ['.climate-mode-btn', '.climate-fan-mode-btn']) {
        const buttons = pressed(selector);
        expect(buttons.filter(([active]) => active)).toHaveLength(1);
        for (const [active, ariaPressed] of buttons) expect(ariaPressed).toBe(String(active));
      }

      // Choosing another one moves the state with the highlight.
      const other = [...modal.querySelectorAll('.climate-mode-btn')].find(
        (button) => !button.classList.contains('active')
      );
      other.click();
      expect(other.getAttribute('aria-pressed')).toBe('true');
      expect(modal.querySelectorAll('.climate-mode-btn[aria-pressed="true"]')).toHaveLength(1);
    });

    // A heat pump's five modes take two rows, and in the default window the one that was on,
    // Heat/Cool, began under the fold: only the top of its icon showed.
    describe('the mode that is on when the climate dialog opens', () => {
      const heatPump = {
        entity_id: 'climate.heat_pump',
        state: 'heat_cool',
        attributes: {
          friendly_name: 'Heat pump',
          current_temperature: 21.5,
          target_temp_low: 19.5,
          target_temp_high: 24.5,
          hvac_modes: ['off', 'heat', 'cool', 'heat_cool', 'fan_only'],
          min_temp: 7,
          max_temp: 30,
          supported_features: 2,
        },
      };
      // jsdom scrolls nothing, so the reveal stands in for the browser's: it scrolls the body down
      // by `scrolled` px, which moves the readings up by as much.
      let revealed;
      const reveal = (scrolled, readingsTop) =>
        jest.fn(function revealMode() {
          revealed.push(this);
          const body = this.closest('.modal-body');
          body.scrollTop = scrolled;
          body.getBoundingClientRect = () => ({ top: 70, bottom: 536 });
          body.querySelector('.climate-temp-display').getBoundingClientRect = () => ({
            top: readingsTop - scrolled,
          });
        });
      beforeEach(() => {
        revealed = [];
        state.setStates({ [heatPump.entity_id]: heatPump });
      });
      afterEach(() => {
        delete HTMLElement.prototype.scrollIntoView;
      });

      it('scrolls the body just far enough to show it', () => {
        HTMLElement.prototype.scrollIntoView = reveal(35, 110);

        ui.executeEntityPrimaryAction(heatPump);

        const body = document.querySelector('.climate-modal .modal-body');
        expect(revealed).toEqual([body.querySelector('.climate-mode-btn[data-mode="heat_cool"]')]);
        expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
        expect(body.scrollTop).toBe(35);
      });

      it('opens at the top where showing it would scroll the readings away', () => {
        HTMLElement.prototype.scrollIntoView = reveal(120, 110);

        ui.executeEntityPrimaryAction(heatPump);

        expect(revealed).toHaveLength(1);
        expect(document.querySelector('.climate-modal .modal-body').scrollTop).toBe(0);
      });

      it('leaves a dialog rebuilt in place where the one it replaces was scrolled', () => {
        HTMLElement.prototype.scrollIntoView = reveal(35, 110);
        ui.executeEntityPrimaryAction(heatPump);
        revealed = [];

        // A new control (a humidity reading) rebuilds the dialog.
        state.setStates({
          [heatPump.entity_id]: {
            ...heatPump,
            attributes: { ...heatPump.attributes, current_humidity: 40 },
          },
        });

        expect(document.querySelectorAll('.climate-modal')).toHaveLength(1);
        expect(document.getElementById('climate-humidity-value')).toBeTruthy();
        expect(revealed).toEqual([]);
      });
    });

    it('rolls back an optimistic climate temperature when the service rejects', async () => {
      jest.useFakeTimers();
      try {
        const airConditioner = sampleStates['climate.bedroom_air_conditioner'];
        mockCallService.mockRejectedValueOnce(new Error('Permission denied'));

        ui.executeEntityPrimaryAction(airConditioner);
        const slider = document.querySelector('.climate-modal #climate-slider');
        slider.value = '23';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        jest.advanceTimersByTime(300);
        await Promise.resolve();
        await Promise.resolve();

        expect(slider.value).toBe('22');
        expect(dialogs.showToast).toHaveBeenCalledWith(
          expect.stringContaining('Permission denied'),
          'error',
          4000
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not invent climate controls that an entity does not advertise', () => {
      ui.executeEntityPrimaryAction({
        entity_id: 'climate.read_only_air_conditioner',
        state: 'cool',
        attributes: {
          friendly_name: 'Read-only Air Conditioner',
          current_temperature: 24,
        },
      });

      const modal = document.querySelector('.climate-modal');
      expect(modal.querySelector('#climate-slider')).toBeNull();
      expect(modal.querySelectorAll('.climate-mode-btn')).toHaveLength(0);
      expect(modal.querySelector('.climate-controls-unavailable')).toBeTruthy();
    });

    it('treats null and blank climate numeric attributes as unadvertised', () => {
      ui.executeEntityPrimaryAction({
        entity_id: 'climate.null_target',
        state: 'heat',
        attributes: {
          friendly_name: 'Null Target Climate',
          current_temperature: 24,
          temperature: null,
          min_temp: 7,
          max_temp: 35,
          target_temp_step: '',
        },
      });

      const modal = document.querySelector('.climate-modal');
      expect(modal.querySelector('#climate-slider')).toBeNull();
      expect(modal.querySelector('#climate-target-value').textContent).toBe('—');
    });

    it('updates timer tick targets when a visible sensor becomes timer-like', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.kitchen_status'];
      state.setConfig(config);

      state.setStates({
        'sensor.kitchen_status': {
          entity_id: 'sensor.kitchen_status',
          state: 'idle',
          attributes: {
            friendly_name: 'Kitchen Status',
          },
        },
      });

      ui.renderActiveTab();
      expect(ui.getTickTargets().hasVisibleTimers).toBe(false);

      const finishesAt = new Date(Date.now() + 60_000).toISOString();
      const timerLikeEntity = {
        entity_id: 'sensor.kitchen_status',
        state: 'active',
        attributes: {
          friendly_name: 'Kitchen Status',
          finishes_at: finishesAt,
        },
      };

      state.setEntityState(timerLikeEntity);
      ui.updateEntityInUI(timerLikeEntity);

      expect(ui.getTickTargets().hasVisibleTimers).toBe(true);
    });

    it('shows the pin button only in reorganize mode and pins directly from the tile', async () => {
      const config = {
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
        desktopPins: {},
      };
      state.setConfig(config);
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'off',
          attributes: {
            friendly_name: 'Bedroom Light',
          },
        },
      });

      ui.renderActiveTab();

      expect(
        document.querySelector(
          '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
        )
      ).toBeNull();

      ui.toggleReorganizeMode();
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenCalledWith(true);

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
      );
      expect(pinButton).toBeTruthy();
      // The name is the same whatever the state; aria-pressed carries whether it is pinned.
      expect(pinButton.getAttribute('aria-label')).toBe('Pin Bedroom Light to desktop');
      expect(pinButton.getAttribute('aria-pressed')).toBe('false');

      pinButton.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockElectronAPI.pinEntityToDesktop).toHaveBeenCalledWith(
        'light.bedroom',
        expect.objectContaining({
          entityId: 'light.bedroom',
          family: 'light',
          supported: true,
        })
      );
      expect(state.CONFIG.desktopPins).toEqual(
        expect.objectContaining({
          'light.bedroom': expect.any(Object),
        })
      );
    });

    describe('saying where a new pin opened', () => {
      const pinBedroomLight = async (placement) => {
        state.setConfig({
          ...state.CONFIG,
          favoriteEntities: ['light.bedroom'],
          customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
          activeTabId: 'default',
          desktopPins: {},
        });
        state.setStates({
          'light.bedroom': {
            entity_id: 'light.bedroom',
            state: 'off',
            attributes: { friendly_name: 'Bedroom Light' },
          },
        });
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        mockElectronAPI.pinEntityToDesktop.mockResolvedValueOnce({
          success: true,
          pinned: true,
          pinBounds: { x: 1, y: 2, width: 168, height: 148 },
          ...(placement ? { placement } : {}),
        });
        dialogs.showToast.mockClear();
        document
          .querySelector('.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle')
          .click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };

      it('only says it is pinned when the pin opened beside the widget', async () => {
        await pinBedroomLight('beside-widget');
        expect(dialogs.showToast).toHaveBeenCalledWith('Pinned to desktop', 'success', 1800);
      });

      it('says the pin is in the top-right of the screen when it opened in that corner', async () => {
        await pinBedroomLight('top-right');
        expect(dialogs.showToast).toHaveBeenCalledWith(
          'Pinned to the top-right of your screen',
          'success',
          3200
        );
      });

      it('says the desktop chose the place, and to look for the highlighted tile, where it did', async () => {
        await pinBedroomLight('desktop');
        expect(dialogs.showToast).toHaveBeenCalledWith(
          'Pinned. Your desktop environment chose the place: look for the highlighted tile.',
          'success',
          4200
        );
      });

      it.each(['elsewhere', undefined])(
        'keeps the short message for a pin that opened elsewhere (%s)',
        async (placement) => {
          await pinBedroomLight(placement);
          expect(dialogs.showToast).toHaveBeenCalledWith('Pinned to desktop', 'success', 1800);
        }
      );
    });

    it('shows pinned state in reorganize mode and allows unpinning directly', async () => {
      const config = {
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
        desktopPins: {
          'light.bedroom': { x: 10, y: 20, width: 168, height: 148 },
        },
      };
      state.setConfig(config);
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
            brightness: 180,
          },
        },
      });

      ui.renderActiveTab();

      expect(
        document.querySelector(
          '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
        )
      ).toBeNull();

      ui.toggleReorganizeMode();
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenCalledWith(true);

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
      );
      expect(pinButton).toBeTruthy();
      expect(pinButton.getAttribute('aria-label')).toBe('Pin Bedroom Light to desktop');
      expect(pinButton.getAttribute('aria-pressed')).toBe('true');

      pinButton.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockElectronAPI.unpinEntityFromDesktop).toHaveBeenCalledWith('light.bedroom');
      expect(state.CONFIG.desktopPins?.['light.bedroom']).toBeUndefined();

      ui.toggleReorganizeMode();
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenLastCalledWith(false);
    });

    it('leaves Reorganize mode when main ends the pins edit mode, and does nothing when it is off', () => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
      });
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });
      ui.renderActiveTab();
      const quickControls = document.getElementById('quick-controls');

      // Not reorganizing: no toggle, so a hide from the tray does not switch it on.
      ui.exitReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(false);
      expect(mockElectronAPI.setDesktopPinEditMode).not.toHaveBeenCalled();

      ui.toggleReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(true);

      // Main hid the window and ended the pins' edit mode: the dashboard follows it out, so the
      // Reorganize button is back to starting the mode instead of needing two presses.
      ui.exitReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(false);
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenLastCalledWith(false);
      ui.toggleReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(true);
      ui.toggleReorganizeMode();
    });

    it.each([
      [{}, 'true'],
      [{ 'light.bedroom': { x: 10, y: 20, width: 168, height: 148 } }, 'false'],
    ])('keeps keyboard focus on the Pin button after the tiles rebuild', async (pins, pressed) => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
        desktopPins: pins,
      });
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'off',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
      );
      pinButton.focus();
      pinButton.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(pinButton.isConnected).toBe(false);
      expect(document.activeElement.dataset.desktopPinQuickToggle).toBe('light.bedroom');
      // The button shows a pin icon; whether it is pinned is carried by aria-pressed.
      expect(document.activeElement.getAttribute('aria-pressed')).toBe(pressed);

      ui.toggleReorganizeMode();
    });

    it('disables the reorganize-mode pin button for unsupported domains', () => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['update.core'],
        desktopPins: {},
      });
      state.setStates({
        'update.core': {
          entity_id: 'update.core',
          state: 'off',
          attributes: {
            friendly_name: 'Core Update',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="update.core"] .desktop-pin-quick-toggle'
      );
      expect(pinButton).toBeTruthy();
      expect(pinButton.getAttribute('aria-label')).toBe('Pin Core Update to desktop');
      expect(pinButton.disabled).toBe(true);
      expect(pinButton.title).toContain('does not have a desktop-pin profile yet');
    });

    it('resolves desktop-pin support families through the shared profile helper', () => {
      const cases = [
        { entity: sampleStates['button.refresh_router'], family: 'action', supported: true },
        { entity: sampleStates['input_button.tv_rewind'], family: 'action', supported: true },
        { entity: sampleStates['number.water_heater_target'], family: 'numeric', supported: true },
        { entity: sampleStates['select.air_purifier_mode'], family: 'enum', supported: true },
        { entity: sampleStates['person.robert'], family: 'presence', supported: true },
        { entity: sampleStates['weather.home'], family: 'weather', supported: true },
        { entity: sampleStates['vacuum.roomba'], family: 'vacuum', supported: true },
        {
          entity: {
            entity_id: 'calendar.family',
            state: 'on',
            attributes: { friendly_name: 'Family Calendar' },
          },
          family: 'presence',
          supported: true,
        },
        {
          entity: {
            entity_id: 'update.core',
            state: 'off',
            attributes: { friendly_name: 'Core Update' },
          },
          family: 'unsupported',
          supported: false,
        },
      ];

      cases.forEach(({ entity, family, supported }) => {
        expect(desktopPinSupport.resolveDesktopPinProfile(entity)).toEqual(
          expect.objectContaining({
            entityId: entity.entity_id,
            family,
            supported,
          })
        );
      });
    });

    const setDesktopPinViewport = (width, height) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    };

    const flushDesktopPinSceneMinSync = async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(20);
      await Promise.resolve();
      jest.advanceTimersByTime(20);
      await Promise.resolve();
    };

    it('keeps Focus Main available while waiting for the first live update', () => {
      ui.renderDesktopPinnedTile('light.bedroom', null, { hasSnapshot: false });

      const emptyState = document.getElementById('desktop-pin-empty');
      const content = document.getElementById('desktop-pin-content');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('waiting');
      expect(emptyState?.classList.contains('hidden')).toBe(false);
      expect(content?.classList.contains('hidden')).toBe(true);
      expect(content?.getAttribute('aria-hidden')).toBe('true');
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe(
        'Waiting for first live update'
      );
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it('removes Focus Main for a live pinned entity', () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
            brightness: 180,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const emptyState = document.getElementById('desktop-pin-empty');
      const content = document.getElementById('desktop-pin-content');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.classList.contains('hidden')).toBe(true);
      expect(content?.classList.contains('hidden')).toBe(false);
      expect(content?.getAttribute('aria-hidden')).toBe(null);
      expect(
        document.querySelector('#desktop-pin-content .desktop-pin-light-control')
      ).toBeTruthy();
      expect(focusActions?.classList.contains('hidden')).toBe(true);
      expect(focusBtn?.disabled).toBe(true);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('true');
    });

    it('shows the missing-entity fallback after a snapshot with the right copy', () => {
      ui.renderDesktopPinnedTile('light.bedroom', null, { hasSnapshot: true });

      const emptyState = document.getElementById('desktop-pin-empty');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('missing');
      expect(document.getElementById('desktop-pin-empty-kicker')?.textContent).toBe(
        'Missing entity'
      );
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe(
        'Pinned entity not found'
      );
      expect(document.getElementById('desktop-pin-empty-copy')?.textContent).toBe(
        'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
      );
      // Small pins clamp the copy, so the full text stays available on hover.
      expect(document.getElementById('desktop-pin-empty-copy')?.title).toBe(
        'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
      );
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it('shows the unavailable fallback with the same focus behavior as other non-live states', () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'unavailable',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom'], {
        hasSnapshot: true,
      });

      const emptyState = document.getElementById('desktop-pin-empty');
      const content = document.getElementById('desktop-pin-content');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('unavailable');
      expect(content?.classList.contains('hidden')).toBe(true);
      expect(document.getElementById('desktop-pin-empty-kicker')?.textContent).toBe('Unavailable');
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe('Bedroom Light');
      expect(document.getElementById('desktop-pin-empty-copy')?.textContent).toBe(
        "Home Assistant can't reach it right now."
      );
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it.each([
      ['waiting', null, { hasSnapshot: false }],
      ['missing', null, { hasSnapshot: true }],
      [
        'unavailable',
        {
          ...sampleStates['light.bedroom'],
          state: 'unavailable',
        },
        { hasSnapshot: true },
      ],
    ])(
      'removes live content from layout for the %s fallback at minimum tile bounds',
      (expectedState, entity, options) => {
        setDesktopPinViewport(140, 110);

        ui.renderDesktopPinnedTile('light.bedroom', entity, options);

        const content = document.getElementById('desktop-pin-content');
        const emptyState = document.getElementById('desktop-pin-empty');
        const contentStyles = window.getComputedStyle(content);
        const emptyStyles = window.getComputedStyle(emptyState);

        expect(emptyState?.dataset.state).toBe(expectedState);
        expect(content?.classList.contains('hidden')).toBe(true);
        expect(content?.getAttribute('aria-hidden')).toBe('true');
        expect(contentStyles.display).toBe('none');
        expect(emptyStyles.flexGrow).toBe('1');
        expect(emptyStyles.minHeight).toMatch(/^0(?:px)?$/);
      }
    );

    it('restores live content to layout again when real data returns at minimum tile bounds', () => {
      setDesktopPinViewport(140, 110);

      ui.renderDesktopPinnedTile('light.bedroom', null, { hasSnapshot: false });

      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
            brightness: 160,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const content = document.getElementById('desktop-pin-content');
      const emptyState = document.getElementById('desktop-pin-empty');

      expect(content?.classList.contains('hidden')).toBe(false);
      expect(content?.hasAttribute('aria-hidden')).toBe(false);
      expect(window.getComputedStyle(content).display).toBe('flex');
      expect(emptyState?.classList.contains('hidden')).toBe(true);
      expect(
        document.querySelector('#desktop-pin-content .desktop-pin-light-control')
      ).toBeTruthy();
    });

    it('shows a disconnected fallback when a connection issue is present', () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom'], {
        hasSnapshot: true,
        connectionIssue:
          'Unable to reach Home Assistant. Check your network or Home Assistant URL.',
      });

      const content = document.getElementById('desktop-pin-content');
      const emptyState = document.getElementById('desktop-pin-empty');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('disconnected');
      expect(emptyState?.classList.contains('hidden')).toBe(false);
      expect(content?.classList.contains('hidden')).toBe(true);
      expect(content?.getAttribute('aria-hidden')).toBe('true');
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe(
        'Home Assistant unavailable'
      );
      expect(document.getElementById('desktop-pin-empty-copy')?.textContent).toBe(
        'Unable to reach Home Assistant. Check your network or Home Assistant URL.'
      );
      expect(content?.childElementCount).toBe(0);
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it('translates every fallback state of a desktop pin', () => {
      const i18n = require('../../src/i18n.js');
      const keys = [
        'Pin setup',
        'No entity selected',
        'Choose an entity in the main widget and pin it again.',
        'Connection issue',
        'Home Assistant unavailable',
        'Unsupported',
        'Desktop pin not supported yet',
        'The “{{domain}}” domain does not have a desktop-pin profile yet.',
        'Missing entity',
        'Pinned entity not found',
        'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.',
        'Connecting',
        'Waiting for first live update',
        'Waiting for live Home Assistant data...',
        'Unavailable',
        "Home Assistant can't reach it right now.",
      ];
      const text = (part) => document.getElementById(`desktop-pin-empty-${part}`)?.textContent;
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'unavailable',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });
      i18n.setLocaleBootstrap({
        messages: Object.fromEntries(keys.map((key) => [key, `[xx] ${key}`])),
      });

      try {
        ui.renderDesktopPinnedTile('', null);
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Pin setup',
          '[xx] No entity selected',
          '[xx] Choose an entity in the main widget and pin it again.',
        ]);

        ui.renderDesktopPinnedTile('light.bedroom', null, { connectionIssue: 'Offline' });
        expect([text('kicker'), text('title')]).toEqual([
          '[xx] Connection issue',
          '[xx] Home Assistant unavailable',
        ]);

        ui.renderDesktopPinnedTile('update.core', null, { hasSnapshot: true });
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Unsupported',
          '[xx] Desktop pin not supported yet',
          '[xx] The “update” domain does not have a desktop-pin profile yet.',
        ]);

        ui.renderDesktopPinnedTile('light.missing', null, { hasSnapshot: true });
        expect([text('kicker'), text('title')]).toEqual([
          '[xx] Missing entity',
          '[xx] Pinned entity not found',
        ]);
        expect(text('copy')).toMatch(/^\[xx\] This tile could not find its entity/);

        ui.renderDesktopPinnedTile('light.missing', null);
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Connecting',
          '[xx] Waiting for first live update',
          '[xx] Waiting for live Home Assistant data...',
        ]);

        ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom'], {
          hasSnapshot: true,
        });
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Unavailable',
          // The kicker already says "Unavailable", so the title is just the entity's name.
          'Bedroom Light',
          "[xx] Home Assistant can't reach it right now.",
        ]);
      } finally {
        i18n.setLocaleBootstrap({ messages: {} });
      }
    });

    it('keeps dense tiles in compact mode when only one axis clears the old promotion threshold', () => {
      setDesktopPinViewport(260, 148);
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('compact');
    });

    it('allows wide media tiles to promote once width clears the media override floor', () => {
      setDesktopPinViewport(260, 148);
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('balanced');
    });

    it('keeps the default wide media pin in roomy mode without promoting shallow dense tiles the same way', () => {
      setDesktopPinViewport(328, 156);
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('roomy');
    });

    it('labels sensor-backed timer pins without surfacing the raw timestamp state', () => {
      const finishesAt = new Date(Date.now() + 60000).toISOString();
      state.setStates({
        'sensor.kitchen_timer': {
          entity_id: 'sensor.kitchen_timer',
          state: finishesAt,
          attributes: {
            friendly_name: 'Kitchen Timer',
          },
        },
      });

      ui.renderDesktopPinnedTile('sensor.kitchen_timer', state.STATES['sensor.kitchen_timer']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-timer-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-timer-name')?.textContent).toBe('Kitchen Timer');
      expect(control.textContent).not.toContain(finishesAt);
      expect(control.title).toBe('Kitchen Timer · Timer');
      // A running timer speaks for itself: pulse dot on, status badge off.
      expect(control.querySelector('.desktop-pin-timer-pulse')?.classList.contains('hidden')).toBe(
        false
      );
      expect(control.querySelector('.desktop-pin-timer-badge')?.classList.contains('hidden')).toBe(
        true
      );
      expect(control.querySelector('.desktop-pin-timer-endsat')?.textContent).toMatch(/^Ends /);
      // No total duration is known, so there is nothing honest to fill a bar with.
      expect(
        control.querySelector('.desktop-pin-timer-progress')?.classList.contains('hidden')
      ).toBe(true);
    });

    it('badges a pinned timer that is not running instead of pulsing it', () => {
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'paused',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '00:02:30',
          },
        },
      });

      ui.renderDesktopPinnedTile('timer.kitchen', state.STATES['timer.kitchen']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-timer-control');
      const badge = control?.querySelector('.desktop-pin-timer-badge');
      expect(badge?.textContent).toBe('Paused');
      expect(badge?.classList.contains('hidden')).toBe(false);
      // The badge says paused, so the readout stays a plain countdown.
      expect(control?.querySelector('.desktop-pin-timer-readout')?.textContent).toBe('2:30');
      expect(control?.querySelector('.desktop-pin-timer-pulse')?.classList.contains('hidden')).toBe(
        true
      );
      expect(
        control?.querySelector('.desktop-pin-timer-endsat')?.classList.contains('hidden')
      ).toBe(true);
    });

    it('warms a pinned timer up in its final minute', () => {
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            finishes_at: new Date(Date.now() + 45000).toISOString(),
          },
        },
      });

      ui.renderDesktopPinnedTile('timer.kitchen', state.STATES['timer.kitchen']);

      expect(
        document.querySelector('#desktop-pin-content .desktop-pin-timer-control')?.dataset.urgent
      ).toBe('true');
    });

    it('shows how much of a pinned timer is left when the duration is known', () => {
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            duration: '0:10:00',
            finishes_at: new Date(Date.now() + 300000).toISOString(),
          },
        },
      });

      ui.renderDesktopPinnedTile('timer.kitchen', state.STATES['timer.kitchen']);

      const progress = document.querySelector('#desktop-pin-content .desktop-pin-timer-progress');
      expect(progress?.classList.contains('hidden')).toBe(false);
      expect(progress?.querySelector('.desktop-pin-timer-progress-fill')?.style.width).toBe('50%');
    });

    it('keeps a pinned timer counting down between entity updates', () => {
      const now = Date.now();
      jest.useFakeTimers({ now });

      try {
        state.setStates({
          'sensor.kitchen_timer': {
            entity_id: 'sensor.kitchen_timer',
            state: new Date(now + 120000).toISOString(),
            attributes: {
              friendly_name: 'Kitchen Timer',
            },
          },
        });

        ui.renderDesktopPinnedTile('sensor.kitchen_timer', state.STATES['sensor.kitchen_timer']);

        const readValue = () =>
          document.querySelector('#desktop-pin-content .desktop-pin-timer-readout')?.textContent;
        expect(readValue()).toBe('2:00');

        expect(ui.getDesktopPinTickTargets('sensor.kitchen_timer')).toMatchObject({
          hasVisibleTimers: true,
          hasLiveDisplays: true,
        });

        jest.advanceTimersByTime(35000);
        ui.updateDesktopPinLiveDisplays();

        expect(readValue()).toBe('1:25');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not ask a static pinned tile to tick', () => {
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      expect(ui.getDesktopPinTickTargets('light.bedroom')).toMatchObject({
        hasVisibleTimers: false,
        mediaEntity: null,
        hasLiveDisplays: false,
      });
    });

    it('does not render desktop-pin controls that entities do not advertise', () => {
      const light = {
        entity_id: 'light.on_off_only',
        state: 'on',
        attributes: { friendly_name: 'On/off Light', supported_color_modes: ['onoff'] },
      };
      state.setStates({ [light.entity_id]: light });
      ui.renderDesktopPinnedTile(light.entity_id, light);
      expect(document.querySelector('.desktop-pin-light-power')).toBeTruthy();
      expect(document.querySelector('.desktop-pin-light-slider')).toBeNull();
      expect(document.querySelector('.desktop-pin-light-preset')).toBeNull();

      const climate = {
        entity_id: 'climate.read_only',
        state: 'heat',
        attributes: {
          friendly_name: 'Read-only Climate',
          current_temperature: 21,
          temperature: null,
          min_temp: 7,
          max_temp: 35,
        },
      };
      state.setStates({ [climate.entity_id]: climate });
      ui.renderDesktopPinnedTile(climate.entity_id, climate);
      expect(document.querySelector('.desktop-pin-climate-slider')).toBeNull();
      expect(document.querySelector('.desktop-pin-climate-mode')).toBeNull();
      expect(document.querySelector('.desktop-pin-climate-target-value')?.textContent).toBe('--');

      const cover = {
        entity_id: 'cover.read_only_position',
        state: 'open',
        attributes: {
          friendly_name: 'Read-only Position Cover',
          current_position: 55,
          supported_features: 0,
        },
      };
      state.setStates({ [cover.entity_id]: cover });
      ui.renderDesktopPinnedTile(cover.entity_id, cover);
      expect(document.querySelector('.desktop-pin-cover-slider')).toBeNull();
      expect(document.querySelector('.desktop-pin-cover-action')).toBeNull();

      const media = {
        entity_id: 'media_player.status_only',
        state: 'playing',
        attributes: { friendly_name: 'Status-only Player', supported_features: 0 },
      };
      state.setStates({ [media.entity_id]: media });
      ui.renderDesktopPinnedTile(media.entity_id, media);
      expect(document.querySelector('.desktop-pin-media-action')).toBeNull();
    });

    it('renders compact desktop light controls with inline presets', async () => {
      jest.useFakeTimers();

      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
            brightness: 128,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-light-slider')).toBeTruthy();
      expect(control.querySelector('.desktop-pin-light-preset[data-brightness="75"]')).toBeTruthy();

      control.querySelector('.desktop-pin-light-preset[data-brightness="75"]').click();
      jest.advanceTimersByTime(120);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.bedroom',
        brightness_pct: 75,
      });

      jest.useRealTimers();
    });

    it('keeps desktop light slider value stable during rerenders while dragging', () => {
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
            brightness: 128,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const slider = document.querySelector('#desktop-pin-content .desktop-pin-light-slider');
      expect(slider).toBeTruthy();

      slider.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      slider.value = '82';
      slider.dispatchEvent(new Event('input', { bubbles: true }));

      ui.renderDesktopPinnedTile('light.bedroom', {
        entity_id: 'light.bedroom',
        state: 'on',
        attributes: {
          friendly_name: 'Bedroom Light',
          brightness: 128,
        },
      });

      const rerenderedSlider = document.querySelector(
        '#desktop-pin-content .desktop-pin-light-slider'
      );
      expect(rerenderedSlider.value).toBe('82');
    });

    it('toggles desktop light tiles when clicking the non-control surface', () => {
      state.setStates({
        'light.living_room': {
          entity_id: 'light.living_room',
          state: 'on',
          attributes: {
            friendly_name: 'Living Room Light',
            brightness: 140,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.living_room', state.STATES['light.living_room']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      const name = control?.querySelector('.desktop-pin-light-name');

      expect(control).toBeTruthy();
      expect(name).toBeTruthy();

      name.click();

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.living_room',
      });
    });

    it('keeps desktop pin optimistic light toggles in place without dropping focus', async () => {
      state.setStates({
        'light.office': {
          entity_id: 'light.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Light',
            brightness: 180,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.office', state.STATES['light.office'], {
        hasSnapshot: true,
      });

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-light-control'
      );
      const originalPowerButton = originalControl?.querySelector('.desktop-pin-light-power');

      expect(originalControl).toBeTruthy();
      expect(originalPowerButton).toBeTruthy();

      originalPowerButton.focus();
      expect(document.activeElement).toBe(originalPowerButton);

      originalPowerButton.click();
      await Promise.resolve();

      const updatedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-light-control'
      );
      const updatedPowerButton = updatedControl?.querySelector('.desktop-pin-light-power');

      expect(updatedControl).toBe(originalControl);
      expect(updatedPowerButton).toBe(originalPowerButton);
      expect(document.activeElement).toBe(updatedPowerButton);
      expect(updatedControl?.dataset.state).toBe('off');
      // An icon button: its label and tooltip name the state, and it is not also "pressed".
      expect(updatedPowerButton?.getAttribute('aria-label')).toBe('Off');
      expect(updatedPowerButton?.title).toBe('Off');
      expect(updatedPowerButton?.hasAttribute('aria-pressed')).toBe(false);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.office',
      });
    });

    it('draws the light power button as an icon that names the state, with percent presets', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 204 },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      const power = control.querySelector('.desktop-pin-light-power');
      // The word stays as the button's name and tooltip, so it takes no room from the entity name.
      expect(power.textContent.trim()).toBe('');
      expect(power.querySelector('svg[data-icon="power"]')).toBeTruthy();
      expect(power.getAttribute('aria-label')).toBe('On');
      expect(power.title).toBe('On');
      expect(power.dataset.active).toBe('true');

      const presets = [...control.querySelectorAll('.desktop-pin-light-preset')];
      expect(presets.map((preset) => preset.textContent)).toEqual(['25%', '50%', '75%', '100%']);
      expect(presets.map((preset) => preset.getAttribute('aria-label'))).toEqual([
        '25% brightness',
        '50% brightness',
        '75% brightness',
        '100% brightness',
      ]);
      expect(control.querySelector('.desktop-pin-light-meter-value').textContent).toBe('80%');
    });

    it('shows an unlit lamp as 0% instead of repeating Off', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'off',
          attributes: {
            friendly_name: 'Desk lamp',
            brightness: null,
            supported_color_modes: ['brightness'],
          },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      expect(control.querySelector('.desktop-pin-light-meter-value').textContent).toBe('0%');
      expect(control.querySelector('.desktop-pin-light-power').getAttribute('aria-label')).toBe(
        'Off'
      );
      expect(control.dataset.state).toBe('off');
    });

    it('fills an on/off lamp pin with its state, since it has no brightness to show', () => {
      const porch = {
        entity_id: 'light.porch',
        state: 'on',
        attributes: { friendly_name: 'Porch light', supported_color_modes: ['onoff'] },
      };
      state.setStates({ [porch.entity_id]: porch });
      ui.renderDesktopPinnedTile(porch.entity_id, porch);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      // The body is not left empty: the state is its meter, and the caption under the name, which
      // the default pin hides, is not the only place it is written.
      expect(
        control.querySelector('.desktop-pin-light-state .desktop-pin-light-state-value')
          ?.textContent
      ).toBe('On');
      expect(control.querySelector('.desktop-pin-light-status')).toBeNull();

      const off = { ...porch, state: 'off' };
      state.setStates({ [porch.entity_id]: off });
      ui.renderDesktopPinnedTile(porch.entity_id, off);
      expect(document.querySelector('#desktop-pin-content .desktop-pin-light-control')).toBe(
        control
      );
      expect(control.querySelector('.desktop-pin-light-state-value').textContent).toBe('Off');
      expect(control.dataset.state).toBe('off');
    });

    it('says whether a dimmable lamp is on under its name, not the level its meter shows', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 204 },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      expect(control.querySelector('.desktop-pin-light-status').textContent).toBe('On');
      expect(control.querySelector('.desktop-pin-light-meter-value').textContent).toBe('80%');
      expect(control.querySelector('.desktop-pin-light-state')).toBeNull();
    });

    it('marks the preset chip that matches the lamp brightness and the fan speed', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 191 },
        },
        'fan.office': {
          entity_id: 'fan.office',
          state: 'on',
          attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
        },
      });
      const marked = (selector) =>
        [...document.querySelectorAll(selector)].map((chip) => [
          chip.textContent.trim(),
          chip.dataset.active,
          chip.getAttribute('aria-pressed'),
        ]);

      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);
      expect(marked('.desktop-pin-light-preset')).toEqual([
        ['25%', 'false', 'false'],
        ['50%', 'false', 'false'],
        ['75%', 'true', 'true'],
        ['100%', 'false', 'false'],
      ]);

      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);
      expect(marked('.desktop-pin-fan-preset')).toEqual([
        ['Off', 'false', 'false'],
        ['Mid', 'true', 'true'],
        ['High', 'false', 'false'],
      ]);

      // A fan that is off is at the Off chip, whatever speed it last ran at.
      state.setStates({
        'fan.office': {
          entity_id: 'fan.office',
          state: 'off',
          attributes: { friendly_name: 'Office fan', percentage: 0, supported_features: 1 },
        },
      });
      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);
      expect(marked('.desktop-pin-fan-preset').map(([label, active]) => [label, active])).toEqual([
        ['Off', 'true'],
        ['Mid', 'false'],
        ['High', 'false'],
      ]);
    });

    it('marks no speed on a fan that runs at a speed Home Assistant does not report', () => {
      // A fan running in a preset mode reports no percentage. It is on, so its level is not Off.
      const fan = {
        entity_id: 'fan.office',
        state: 'on',
        attributes: {
          friendly_name: 'Office fan',
          percentage: null,
          preset_mode: 'auto',
          supported_features: 1,
        },
      };
      state.setStates({ [fan.entity_id]: fan });
      ui.renderDesktopPinnedTile(fan.entity_id, fan);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      const chips = [...control.querySelectorAll('.desktop-pin-fan-preset')];
      expect(chips.map((chip) => chip.textContent.trim())).toEqual(['Off', 'Mid', 'High']);
      expect(chips.map((chip) => chip.dataset.active)).toEqual(['false', 'false', 'false']);
      expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual([
        'false',
        'false',
        'false',
      ]);
      expect(control.querySelector('.desktop-pin-fan-value').textContent).toBe('On');
    });

    it('does not switch a light off when the click lands beside the brightness track', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 204 },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);
      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');

      control.querySelector('.desktop-pin-light-brightness').click();
      control.querySelector('.desktop-pin-light-brightness-label').click();
      control.querySelector('.desktop-pin-light-presets').click();
      expect(mockCallService).not.toHaveBeenCalled();

      control.querySelector('.desktop-pin-light-glyph').click();
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.desk',
      });
    });

    it('titles a pin with the entity name and keeps the title current', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Upstairs hallway ceiling light', brightness: 100 },
        },
        'sensor.office': {
          entity_id: 'sensor.office',
          state: '21.4',
          attributes: { friendly_name: 'Office temperature', unit_of_measurement: '°C' },
        },
      });

      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);
      expect(document.querySelector('.desktop-pin-light-control').title).toBe(
        'Upstairs hallway ceiling light'
      );
      ui.renderDesktopPinnedTile('light.desk', {
        ...state.STATES['light.desk'],
        attributes: { friendly_name: 'Landing light', brightness: 100 },
      });
      expect(document.querySelector('.desktop-pin-light-control').title).toBe('Landing light');

      ui.renderDesktopPinnedTile('sensor.office', state.STATES['sensor.office']);
      expect(document.querySelector('.desktop-pin-sensor-control').title).toBe(
        'Office temperature'
      );
    });

    it('rounds a long sensor reading like its Quick Access tile', () => {
      const sensor = {
        entity_id: 'sensor.grid',
        state: '0.7160215353965759',
        attributes: {
          friendly_name: 'Grid power',
          unit_of_measurement: 'W',
          state_class: 'measurement',
        },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      ui.renderDesktopPinnedTile(sensor.entity_id, sensor);

      const value = document.querySelector('.desktop-pin-sensor-control .desktop-pin-panel-value');
      expect(value.textContent).toBe('0.72\u00a0W');
      expect(value.title).toBe('0.72\u00a0W');

      ui.renderDesktopPinnedTile(sensor.entity_id, { ...sensor, state: '1234.5678901' });
      expect(
        document.querySelector('.desktop-pin-sensor-control .desktop-pin-panel-value').textContent
      ).not.toContain('5678901');
    });

    it('captions a sensor pin with what it measures instead of the word Sensor', () => {
      const sensor = {
        entity_id: 'sensor.office',
        state: '21.4',
        attributes: {
          friendly_name: 'Office',
          unit_of_measurement: '°C',
          device_class: 'temperature',
        },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      ui.renderDesktopPinnedTile(sensor.entity_id, sensor);
      const status = () =>
        document.querySelector('.desktop-pin-sensor-control .desktop-pin-panel-status');
      expect(status().textContent).toBe('Temperature');

      // A class without a caption keeps the domain name.
      ui.renderDesktopPinnedTile(sensor.entity_id, {
        ...sensor,
        attributes: { ...sensor.attributes, device_class: 'timestamp' },
      });
      expect(status().textContent).toBe('Sensor');
    });

    it('offers a docked vacuum Start when the pin window has no service list', () => {
      state.setServices({});
      state.setStates({ 'vacuum.roomba': sampleStates['vacuum.roomba'] });
      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba']);

      const buttons = () => [
        ...document.querySelectorAll('.desktop-pin-vacuum-control .desktop-pin-vacuum-action'),
      ];
      expect(buttons().map((button) => button.textContent.trim())).toEqual(['Start']);
      buttons()[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'start', {
        entity_id: 'vacuum.roomba',
      });

      state.setStates({
        'vacuum.roomba': { ...sampleStates['vacuum.roomba'], state: 'cleaning' },
      });
      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba']);
      expect(buttons().map((button) => button.textContent.trim())).toEqual(['Pause', 'Return']);
    });

    it('asks the main window to open the camera viewer instead of drawing it in the pin', () => {
      const camera = require('../../src/camera.js');
      camera.openCamera.mockClear();
      state.setStates({ 'camera.front_door': sampleStates['camera.front_door'] });
      ui.renderDesktopPinnedTile('camera.front_door', state.STATES['camera.front_door']);

      document.querySelector('.desktop-pin-camera-open').click();

      expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
        'camera.front_door',
        'open-details'
      );
      expect(camera.openCamera).not.toHaveBeenCalled();
    });

    it('says what an idle media player is instead of calling it paused', () => {
      const player = {
        entity_id: 'media_player.hall',
        state: 'idle',
        attributes: { friendly_name: 'Hall speaker', supported_features: 16384 },
      };
      state.setStates({ [player.entity_id]: player });
      ui.renderDesktopPinnedTile(player.entity_id, player);

      const control = document.querySelector('.desktop-pin-media-control');
      expect(control.querySelector('.desktop-pin-panel-status').textContent).toBe('Idle');
      expect(control.querySelector('.desktop-pin-media-title').textContent).toBe('Nothing playing');

      ui.renderDesktopPinnedTile(player.entity_id, {
        ...player,
        state: 'paused',
        attributes: { ...player.attributes, media_title: 'Weightless' },
      });
      const paused = document.querySelector('.desktop-pin-media-control');
      expect(paused.querySelector('.desktop-pin-panel-status').textContent).toBe('Paused');
      expect(paused.querySelector('.desktop-pin-media-title').textContent).toBe('Weightless');
    });

    it('runs a scene pin from the keyboard', () => {
      state.setStates({
        'scene.movie': sampleStates['scene.movie'] || {
          entity_id: 'scene.movie',
          state: 'scening',
          attributes: { friendly_name: 'Movie time' },
        },
      });
      ui.renderDesktopPinnedTile('scene.movie', state.STATES['scene.movie']);

      const control = document.querySelector('.desktop-pin-scene-control');
      expect(control.getAttribute('role')).toBe('button');
      expect(control.tabIndex).toBe(0);
      expect(control.getAttribute('aria-label')).toBe(
        state.STATES['scene.movie'].attributes.friendly_name
      );

      control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', {
        entity_id: 'scene.movie',
      });
    });

    it('runs a scene pin once for a held key', () => {
      state.setStates({
        'scene.movie': {
          entity_id: 'scene.movie',
          state: 'scening',
          attributes: { friendly_name: 'Movie time' },
        },
      });
      ui.renderDesktopPinnedTile('scene.movie', state.STATES['scene.movie']);
      const control = document.querySelector('.desktop-pin-scene-control');

      [false, true, true].forEach((repeat) =>
        control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true }))
      );
      expect(mockCallService).toHaveBeenCalledTimes(1);
    });

    it('does not run a scene pin from the keyboard while the pin is being arranged', () => {
      state.setStates({
        'scene.movie': sampleStates['scene.movie'] || {
          entity_id: 'scene.movie',
          state: 'scening',
          attributes: { friendly_name: 'Movie time' },
        },
      });
      ui.renderDesktopPinnedTile('scene.movie', state.STATES['scene.movie']);
      const control = document.querySelector('.desktop-pin-scene-control');

      document.body.classList.add('desktop-pin-edit-mode');
      try {
        for (const key of ['Enter', ' ']) {
          control.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        }
        expect(mockCallService).not.toHaveBeenCalled();
      } finally {
        document.body.classList.remove('desktop-pin-edit-mode');
      }
    });

    it('keeps momentary pin buttons out of aria-pressed', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            hvac_modes: ['off', 'heat'],
          },
        },
        'weather.home': sampleStates['weather.home'],
        'input_number.target': sampleStates['input_number.target'] || {
          entity_id: 'input_number.target',
          state: '5',
          attributes: { friendly_name: 'Target' },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);
      for (const mode of document.querySelectorAll('.desktop-pin-climate-mode')) {
        // A mode is one of several states of the same switch.
        expect(['true', 'false']).toContain(mode.getAttribute('aria-pressed'));
      }

      ui.renderDesktopPinnedTile('weather.home', state.STATES['weather.home']);
      expect(
        document.querySelector('.desktop-pin-weather-focus').hasAttribute('aria-pressed')
      ).toBe(false);

      ui.renderDesktopPinnedTile('input_number.target', state.STATES['input_number.target']);
      for (const step of document.querySelectorAll('.desktop-pin-numeric-step')) {
        expect(step.hasAttribute('aria-pressed')).toBe(false);
      }
    });

    it('draws a weather pin with the current condition, or the icon the user chose', () => {
      const weather = { ...sampleStates['weather.home'], state: 'cloudy' };
      state.setStates({ 'weather.home': weather });
      ui.renderDesktopPinnedTile('weather.home', weather);

      const glyph = () =>
        document.querySelector('.desktop-pin-weather-control .desktop-pin-panel-glyph');
      // The weather domain's own icon is a sun behind a cloud, which was wrong on a cloudy day.
      expect(glyph().dataset.weatherCondition).toBe('cloudy');
      expect(glyph().querySelector('[data-icon="cloud-sun"]')).toBeNull();
      expect(glyph().classList.contains('weather-icon-cloudy')).toBe(true);

      const night = { ...weather, state: 'clear-night' };
      state.setStates({ 'weather.home': night });
      ui.renderDesktopPinnedTile('weather.home', night);
      expect(glyph().dataset.weatherCondition).toBe('clear-night');
      expect(glyph().classList.contains('weather-icon-cloudy')).toBe(false);
      expect(glyph().classList.contains('weather-icon-clear-night')).toBe(true);

      state.setConfig({ ...state.CONFIG, customEntityIcons: { 'weather.home': '☔' } });
      ui.renderDesktopPinnedTile('weather.home', night);
      expect(glyph().textContent).toBe('☔');
      expect(glyph().dataset.weatherCondition).toBeUndefined();
      expect(glyph().classList.contains('weather-icon')).toBe(false);
    });

    it('lights a lock pin only by its state, never its Unlock verb, and says the state once', () => {
      const lock = {
        entity_id: 'lock.back_door',
        state: 'locked',
        attributes: { friendly_name: 'Back door' },
      };
      state.setStates({ [lock.entity_id]: lock });
      ui.renderDesktopPinnedTile(lock.entity_id, lock);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-toggle-control');
      const action = control.querySelector('.desktop-pin-toggle-action');
      expect(action.textContent.trim()).toBe('Unlock');
      // The selected look on "Unlock" read as if the door were unlocked.
      expect(action.dataset.active).toBe('false');
      expect(control.querySelector('.desktop-pin-panel-meter').textContent.trim()).toBe('Locked');
      expect(control.querySelector('.desktop-pin-panel-status')).toBeNull();

      const unlocked = { ...lock, state: 'unlocked' };
      state.setStates({ [lock.entity_id]: unlocked });
      ui.renderDesktopPinnedTile(lock.entity_id, unlocked);
      expect(action.textContent.trim()).toBe('Lock');
      expect(action.dataset.active).toBe('false');
    });

    it('lights a valve pin while it is open and a water heater pin while it heats', () => {
      const active = (entity) => {
        state.setStates({ [entity.entity_id]: entity });
        ui.renderDesktopPinnedTile(entity.entity_id, entity);
        return document.querySelector('#desktop-pin-content .desktop-pin-toggle-action').dataset
          .active;
      };
      const valve = { entity_id: 'valve.garden', attributes: { supported_features: 3 } };
      expect(active({ ...valve, state: 'open' })).toBe('true');
      expect(active({ ...valve, state: 'closed' })).toBe('false');
      // A water heater reports its operation mode, never "on".
      const heater = { entity_id: 'water_heater.boiler', attributes: {} };
      expect(active({ ...heater, state: 'eco' })).toBe('true');
      expect(active({ ...heater, state: 'off' })).toBe('false');
    });

    it('switches a water heater pin off and on by name, as it has no toggle', async () => {
      const heater = { entity_id: 'water_heater.boiler', state: 'eco', attributes: {} };
      state.setStates({ [heater.entity_id]: heater });
      ui.renderDesktopPinnedTile(heater.entity_id, heater);
      mockCallService.mockClear();
      document.querySelector('#desktop-pin-content .desktop-pin-toggle-action').click();
      await Promise.resolve();
      expect(mockCallService).toHaveBeenCalledWith('water_heater', 'turn_off', {
        entity_id: 'water_heater.boiler',
      });
    });

    it('switches a switch pin with the power icon, which names the state, not a third "Off"', () => {
      const plug = {
        entity_id: 'switch.coffee_maker',
        state: 'on',
        attributes: { friendly_name: 'Coffee maker' },
      };
      state.setStates({ [plug.entity_id]: plug });
      ui.renderDesktopPinnedTile(plug.entity_id, plug);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-toggle-control');
      const action = control.querySelector('.desktop-pin-toggle-action');
      expect(action.querySelector('svg[data-icon="power"]')).toBeTruthy();
      expect(action.textContent.trim()).toBe('');
      expect([action.getAttribute('aria-label'), action.title, action.dataset.active]).toEqual([
        'On',
        'On',
        'true',
      ]);
      expect(control.querySelector('.desktop-pin-panel-status')).toBeNull();
      expect(control.textContent.match(/\bOn\b/g)).toEqual(['On']);

      action.click();
      expect(mockCallService).toHaveBeenCalledWith('switch', 'turn_off', {
        entity_id: 'switch.coffee_maker',
      });
    });

    it.each([
      ['weather', sampleStates['weather.home']],
      ['numeric', sampleStates['input_number.night_brightness']],
      ['enum', sampleStates['input_select.bedtime_scene']],
      ['vacuum', sampleStates['vacuum.roomba']],
      ['presence', sampleStates['person.robert']],
      [
        'fan',
        {
          entity_id: 'fan.office',
          state: 'on',
          attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
        },
      ],
      ['climate', sampleStates['climate.bedroom_air_conditioner']],
    ])(
      'leaves the %s pin header to the name at every size, since the body prints the value',
      (_family, entity) => {
        state.setStates({ [entity.entity_id]: entity });
        for (const [width, height] of [
          [168, 148],
          [200, 170],
          [280, 200],
        ]) {
          setDesktopPinViewport(width, height);
          document.getElementById('desktop-pin-content').innerHTML = '';
          ui.renderDesktopPinnedTile(entity.entity_id, entity);
          expect({
            width,
            header: document.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi'),
          }).toEqual({ width, header: null });
        }
      }
    );

    it('shows a heat/cool range in the header of a pin bigger than the default, not in boxes', () => {
      const range = {
        entity_id: 'climate.hall',
        state: 'heat_cool',
        attributes: {
          friendly_name: 'Hall',
          current_temperature: 21,
          target_temp_low: 19,
          target_temp_high: 24,
          min_temp: 7,
          max_temp: 30,
          hvac_modes: ['off', 'heat_cool'],
          supported_features: 2,
        },
      };
      state.setStates({ [range.entity_id]: range });
      const render = (width, height) => {
        setDesktopPinViewport(width, height);
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(range.entity_id, range);
        const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
        return {
          layout: control.dataset.layout,
          header: control.querySelector('.desktop-pin-climate-kpi')?.textContent ?? null,
          status: control.querySelector('.desktop-pin-panel-status')?.textContent ?? null,
          boxes: control.querySelectorAll('.desktop-pin-panel-stat').length,
          current: control.querySelector('.desktop-pin-climate-inline-copy')?.textContent ?? null,
          sliders: control.querySelectorAll('[data-climate-range]').length,
        };
      };

      // The default pin leaves the range to its sliders: beside it the name had a few letters. So
      // does a smaller one, whose name has less room still.
      for (const [width, height, layout] of [
        [168, 148, 'compact'],
        [150, 140, 'micro'],
      ]) {
        expect(render(width, height)).toEqual({
          layout,
          header: null,
          status: 'Heat/Cool',
          boxes: 0,
          current: 'Now 21°C',
          sliders: 2,
        });
      }
      // Bigger, the Current and Target boxes beside two sliders pushed the mode row off the tile.
      // Beside the range, the line under the name says the mode alone: "Modus: Heizen/Kühlen" and
      // "Mode Chaud/Froid" were cut there at 200x170.
      for (const [width, height, layout] of [
        [200, 170, 'balanced'],
        [280, 200, 'roomy'],
      ]) {
        expect(render(width, height)).toEqual({
          layout,
          header: expect.stringMatching(/^19.*24/),
          status: 'Heat/Cool',
          boxes: 0,
          current: 'Now 21°C',
          sliders: 2,
        });
      }

      // A single target has its box in the body and nothing beside the name, so it keeps the mode
      // line in full, through a state change too.
      const single = {
        entity_id: 'climate.study',
        state: 'heat',
        attributes: {
          friendly_name: 'Study',
          current_temperature: 20,
          temperature: 21,
          min_temp: 7,
          max_temp: 30,
          hvac_modes: ['off', 'heat'],
          supported_features: 1,
        },
      };
      state.setStates({ [single.entity_id]: single });
      setDesktopPinViewport(200, 170);
      document.getElementById('desktop-pin-content').innerHTML = '';
      ui.renderDesktopPinnedTile(single.entity_id, single);
      const status = () =>
        document.querySelector('#desktop-pin-content .desktop-pin-panel-status').textContent;
      expect(status()).toBe('Heat mode');
      ui.renderDesktopPinnedTile(single.entity_id, { ...single, state: 'off' });
      expect(status()).toBe('Off mode');
    });

    // Each bound was a row of its own, sized to its own label, so the tracks of one range started at
    // different places: in French the cooling track began 33px after the heating one and was 43px
    // long to its 76. The labels were HVAC action states ("Refroidissement", "Calentando").
    it('lays a pin’s heat/cool range on one grid, its bounds named by their modes', () => {
      const i18n = require('../../src/i18n.js');
      const range = {
        entity_id: 'climate.hall',
        state: 'heat_cool',
        attributes: {
          friendly_name: 'Hall',
          current_temperature: 21,
          target_temp_low: 19,
          target_temp_high: 24,
          min_temp: 7,
          max_temp: 30,
          hvac_modes: ['off', 'heat_cool'],
          supported_features: 2,
        },
      };
      state.setStates({ [range.entity_id]: range });
      const bounds = () => {
        const grid = document.querySelector('#desktop-pin-content .desktop-pin-climate-range');
        return [...grid.querySelectorAll(':scope > .desktop-pin-panel-slider-row')].map((row) => [
          row.querySelector('.desktop-pin-panel-slider-label').textContent,
          row.querySelector('input').dataset.climateRange,
          row.querySelector('input').getAttribute('aria-label'),
        ]);
      };
      try {
        for (const [width, height] of [
          [168, 148],
          [200, 170],
          [280, 200],
        ]) {
          setDesktopPinViewport(width, height);
          document.getElementById('desktop-pin-content').innerHTML = '';
          ui.renderDesktopPinnedTile(range.entity_id, range);
          expect(bounds()).toEqual([
            ['Heat', 'low', 'Heating target'],
            ['Cool', 'high', 'Cooling target'],
          ]);
        }
        i18n.setLocaleBootstrap({
          activeLocale: 'fr',
          messages: { Heat: 'Chauffe', Cool: 'Froid', Heating: 'Chauffage' },
        });
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(range.entity_id, range);
        expect(bounds().map(([label]) => label)).toEqual(['Chauffe', 'Froid']);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    it('offers fewer modes where their names do not fit the pin’s row, down to two', () => {
      const i18n = require('../../src/i18n.js');
      const heatPump = {
        entity_id: 'climate.heat_pump',
        state: 'heat_cool',
        attributes: {
          friendly_name: 'Heat pump',
          current_temperature: 21.5,
          target_temp_low: 19.5,
          target_temp_high: 24.5,
          hvac_modes: ['off', 'heat', 'cool', 'heat_cool', 'fan_only'],
          min_temp: 7,
          max_temp: 30,
          supported_features: 2,
        },
      };
      state.setStates({ [heatPump.entity_id]: heatPump });
      // jsdom lays nothing out, so this does what the stylesheet does: a name is 6 px a letter and
      // its button 4 px more, 3 px apart, and a row too narrow for every button cuts each name.
      let rowWidth = 150;
      const nameWidth = (element) => element.textContent.trim().length * 6;
      const rowHolds = (row) => {
        const shown = [...row.querySelectorAll('.desktop-pin-climate-mode')].filter(
          (button) => !button.hidden
        );
        const widths = shown.map((button) => nameWidth(button) + 4);
        return widths.reduce((sum, width) => sum + width, 3 * (shown.length - 1)) <= rowWidth;
      };
      const isName = (element) => element.classList.contains('desktop-pin-panel-button-label');
      const scrollWidth = jest
        .spyOn(Element.prototype, 'scrollWidth', 'get')
        .mockImplementation(function () {
          return isName(this) ? nameWidth(this) : 0;
        });
      const clientWidth = jest
        .spyOn(Element.prototype, 'clientWidth', 'get')
        .mockImplementation(function () {
          if (this.classList.contains('desktop-pin-climate-modes')) return rowWidth;
          if (!isName(this)) return 0;
          return rowHolds(this.closest('.desktop-pin-climate-modes'))
            ? nameWidth(this)
            : nameWidth(this) - 1;
        });
      const modes = () =>
        [...document.querySelectorAll('#desktop-pin-content .desktop-pin-climate-mode')]
          .filter((button) => !button.hidden)
          .map((button) => button.dataset.action);
      const render = () => ui.renderDesktopPinnedTile(heatPump.entity_id, heatPump);
      try {
        setDesktopPinViewport(168, 148);
        document.getElementById('desktop-pin-content').innerHTML = '';
        render();
        // "Heat/Cool", "Off" and "Heat" fit the default pin.
        expect(modes()).toEqual(['heat_cool', 'off', 'heat']);

        // "Chaud/Froid", "Désactivé" and "Chauffe" do not, and the active mode stays.
        i18n.setLocaleBootstrap({
          activeLocale: 'fr',
          messages: { 'Heat/Cool': 'Chaud/Froid', Off: 'Désactivé', Heat: 'Chauffe' },
        });
        render();
        expect(modes()).toEqual(['heat_cool', 'off']);

        // Drawn again in a wider row (a resize), the third comes back.
        rowWidth = 190;
        render();
        expect(modes()).toEqual(['heat_cool', 'off', 'heat']);

        // A pin is drawn for its new size before its window has that size, so a row that widens
        // after it was drawn is fitted again: dragged bigger, a pin kept the modes of the old row.
        rowWidth = 150;
        render();
        expect(modes()).toEqual(['heat_cool', 'off']);
        rowWidth = 190;
        const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
          callback(0);
          return 0;
        });
        try {
          reportResize(document.querySelector('#desktop-pin-content .desktop-pin-climate-modes'));
        } finally {
          frame.mockRestore();
        }
        expect(modes()).toEqual(['heat_cool', 'off', 'heat']);

        // Never fewer than two, however narrow the row.
        rowWidth = 60;
        render();
        expect(modes()).toEqual(['heat_cool', 'off']);

        // A row the pin no longer shows is reported as it leaves, and is not watched any more.
        const row = document.querySelector('#desktop-pin-content .desktop-pin-climate-modes');
        const watched = () => resizeObservers.some((observer) => observer.targets.has(row));
        expect(watched()).toBe(true);
        document.getElementById('desktop-pin-content').innerHTML = '';
        const lastFrame = jest
          .spyOn(window, 'requestAnimationFrame')
          .mockImplementation((callback) => {
            callback(0);
            return 0;
          });
        try {
          reportResize(row);
        } finally {
          lastFrame.mockRestore();
        }
        expect(watched()).toBe(false);
      } finally {
        scrollWidth.mockRestore();
        clientWidth.mockRestore();
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    it('stops a pinned fan when Home Assistant remembers its speed while off', () => {
      setDesktopPinViewport(168, 148);
      for (const power of ['off', 'on', 'off']) {
        const fan = {
          entity_id: 'fan.office',
          state: power,
          attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
        };
        state.setStates({ [fan.entity_id]: fan });
        ui.renderDesktopPinnedTile(fan.entity_id, fan);
        const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
        const running = power === 'on';
        expect(control.dataset.state).toBe(power);
        expect(control.querySelector('.desktop-pin-fan-glyph').dataset.active).toBe(
          String(running)
        );
        expect(control.querySelector('.desktop-pin-fan-value').textContent).toBe(
          running ? '66%' : 'Off'
        );
        expect(control.querySelector('.desktop-pin-fan-slider').value).toBe(running ? '66' : '0');
      }
    });

    it('says whether a fan runs under its name, not the speed its meter shows', () => {
      const fan = {
        entity_id: 'fan.office',
        state: 'on',
        attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
      };
      state.setStates({ [fan.entity_id]: fan });
      for (const [width, height] of [
        [168, 148],
        [200, 170],
      ]) {
        setDesktopPinViewport(width, height);
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(fan.entity_id, fan);
        const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
        expect([
          control.querySelector('.desktop-pin-panel-status').textContent,
          control.querySelector('.desktop-pin-fan-value').textContent,
        ]).toEqual(['On', '66%']);
      }

      // Dragging the slider keeps the line to whether it runs.
      jest.useFakeTimers();
      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      const slider = control.querySelector('.desktop-pin-fan-slider');
      slider.value = '33';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(control.querySelector('.desktop-pin-panel-status').textContent).toBe('On');
      expect(control.querySelector('.desktop-pin-fan-value').textContent).toBe('33%');
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      jest.advanceTimersByTime(1000);
      jest.useRealTimers();
    });

    // Home Assistant reports no speed for a fan in a preset mode, or one with no speeds at all. Its
    // meter says On, and the line under the name said On as well.
    it('says On once on a fan pin that has no speed to show', () => {
      const presetFan = {
        entity_id: 'fan.office',
        state: 'on',
        attributes: {
          friendly_name: 'Office fan',
          percentage: null,
          preset_modes: ['auto', 'sleep'],
          preset_mode: 'auto',
          supported_features: 9,
        },
      };
      const plainFan = {
        entity_id: 'fan.attic',
        state: 'on',
        attributes: { friendly_name: 'Attic fan', supported_features: 0 },
      };
      state.setStates({ [presetFan.entity_id]: presetFan, [plainFan.entity_id]: plainFan });
      const read = () => {
        const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
        const status = control.querySelector('.desktop-pin-panel-status');
        return {
          status: status.hidden ? null : status.textContent,
          meter: control.querySelector('.desktop-pin-fan-value').textContent,
        };
      };
      setDesktopPinViewport(168, 148);
      for (const fan of [presetFan, plainFan]) {
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(fan.entity_id, fan);
        expect(read()).toEqual({ status: null, meter: 'On' });
      }

      // The line comes back with a speed, and when the fan stops.
      ui.renderDesktopPinnedTile(presetFan.entity_id, presetFan);
      ui.renderDesktopPinnedTile(presetFan.entity_id, {
        ...presetFan,
        attributes: { ...presetFan.attributes, percentage: 33, preset_mode: null },
      });
      expect(read()).toEqual({ status: 'On', meter: '33%' });
      ui.renderDesktopPinnedTile(presetFan.entity_id, {
        ...presetFan,
        state: 'off',
        attributes: { ...presetFan.attributes, percentage: 0, preset_mode: null },
      });
      expect(read()).toEqual({ status: 'Ready', meter: 'Off' });
    });

    it.each([
      ['zero', 0, 0.5, -10, 35],
      ['quarter degree', 20.25, 0.25, -10, 35],
      ['hundredth degree', 20.01, 0.01, -10, 35],
      ['negative quarter degree', -0.25, 0.25, -10, 35],
      ['minimum', -10.25, 0.25, -10.25, 35.25],
      ['maximum', 35.25, 0.25, -10.25, 35.25],
    ])(
      'sends the selected %s climate pin setpoint without changing its precision',
      async (_label, requested, step, minTemp, maxTemp) => {
        jest.useFakeTimers();
        try {
          const entity = {
            ...sampleStates['climate.thermostat'],
            attributes: {
              ...sampleStates['climate.thermostat'].attributes,
              temperature: 20,
              min_temp: minTemp,
              max_temp: maxTemp,
              target_temp_step: step,
              supported_features: 1,
            },
          };
          state.setStates({ [entity.entity_id]: entity });
          ui.renderDesktopPinnedTile(entity.entity_id, entity);

          const slider = document.querySelector('.desktop-pin-climate-slider');
          expect(slider).not.toBeNull();
          slider.value = String(requested);
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          await jest.advanceTimersByTimeAsync(1000);

          expect(mockCallService).toHaveBeenCalledTimes(1);
          expect(mockCallService).toHaveBeenCalledWith('climate', 'set_temperature', {
            entity_id: entity.entity_id,
            temperature: requested,
          });
          expect(slider.value).toBe(String(requested));
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      }
    );

    it('renders compact climate controls and sends hvac mode changes', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-climate-slider')).toBeTruthy();

      // The current mode stays highlighted after the pin's first live-state pass.
      const currentMode = state.STATES['climate.thermostat'].state;
      const activeModes = [
        ...control.querySelectorAll('.desktop-pin-climate-mode[data-active="true"]'),
      ].map((button) => button.dataset.action);
      expect(activeModes).toEqual([currentMode]);

      control.querySelector('.desktop-pin-climate-mode[data-action="cool"]').click();

      expect(mockCallService).toHaveBeenCalledWith('climate', 'set_hvac_mode', {
        entity_id: 'climate.thermostat',
        hvac_mode: 'cool',
      });
    });

    it('names a heat/cool mode and an auto mode apart, in the words the dialog uses', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          state: 'heat_cool',
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            hvac_modes: ['heat_cool', 'auto'],
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const titles = Object.fromEntries(
        [...document.querySelectorAll('.desktop-pin-climate-mode')].map((button) => [
          button.dataset.action,
          button.title,
        ])
      );
      expect(titles).toEqual({ heat_cool: 'Heat/Cool', auto: 'Auto' });
    });

    it('collapses climate desktop pins into the Stage 4 tight variant near the minimum size', () => {
      setDesktopPinViewport(168, 148);
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('compact');
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-climate-summary')).toBeNull();
      expect(control?.querySelector('.desktop-pin-climate-inline-copy')?.textContent).toContain(
        'Now 21'
      );
      expect(control?.querySelectorAll('.desktop-pin-climate-mode')).toHaveLength(3);
    });

    it('renders compact fan controls and sends preset percentages', async () => {
      jest.useFakeTimers();

      state.setStates({
        'fan.office': {
          entity_id: 'fan.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Fan',
            percentage: 33,
          },
        },
      });

      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-fan-slider')).toBeTruthy();

      control.querySelector('.desktop-pin-fan-preset[data-speed="66"]').click();
      jest.advanceTimersByTime(140);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('fan', 'set_percentage', {
        entity_id: 'fan.office',
        percentage: 66,
      });

      jest.useRealTimers();
    });

    it('collapses fan desktop pins into the Stage 4 tight variant near the minimum size', () => {
      setDesktopPinViewport(168, 148);
      state.setStates({
        'fan.office': {
          entity_id: 'fan.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Fan',
            percentage: 33,
          },
        },
      });

      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-fan-kpi')).toBeNull();
      expect(control?.querySelectorAll('.desktop-pin-fan-preset')).toHaveLength(3);
      expect(control?.querySelector('.desktop-pin-fan-preset[data-speed="33"]')).toBeNull();
    });

    it('gives each pinned slider a spoken value with its unit, kept current as it moves', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            temperature: 21,
            target_temp_step: 0.5,
          },
        },
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 55,
            supported_features: 15,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);
      const climate = document.querySelector('#desktop-pin-content .desktop-pin-climate-slider');
      expect(climate.getAttribute('aria-valuetext')).toMatch(/^21(?:[.,]0)?\s?°/);
      climate.value = '22.5';
      climate.dispatchEvent(new Event('input', { bubbles: true }));
      expect(climate.getAttribute('aria-valuetext')).toMatch(/^22[.,]5\s?°/);

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);
      const cover = document.querySelector('#desktop-pin-content .desktop-pin-cover-slider');
      expect(cover.getAttribute('aria-valuetext')).toBe('55%');
      cover.value = '80';
      cover.dispatchEvent(new Event('input', { bubbles: true }));
      expect(cover.getAttribute('aria-valuetext')).toBe('80%');

      // A new reading from Home Assistant moves the text with the thumb.
      const shade = {
        entity_id: 'cover.shade',
        state: 'open',
        attributes: { friendly_name: 'Shade', current_position: 35, supported_features: 15 },
      };
      state.setStates({ 'cover.shade': shade });
      ui.renderDesktopPinnedTile('cover.shade', shade);
      const shadeSlider = () =>
        document.querySelector('#desktop-pin-content .desktop-pin-cover-slider');
      expect(shadeSlider().getAttribute('aria-valuetext')).toBe('35%');
      const moved = { ...shade, attributes: { ...shade.attributes, current_position: 20 } };
      state.setStates({ 'cover.shade': moved });
      ui.renderDesktopPinnedTile('cover.shade', moved);
      expect(shadeSlider().getAttribute('aria-valuetext')).toBe('20%');
    });

    it('speaks a pinned slider in the number format the readout is written in', () => {
      const i18n = require('../../src/i18n.js');
      i18n.setLocaleBootstrap({
        languageSetting: 'fr',
        requestedLocale: 'fr',
        activeLocale: 'fr',
        messages: {},
      });
      try {
        state.setStates({
          'cover.blinds': {
            entity_id: 'cover.blinds',
            state: 'open',
            attributes: {
              friendly_name: 'Living Room Blinds',
              current_position: 55,
              supported_features: 15,
            },
          },
        });
        ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);
        const slider = document.querySelector('#desktop-pin-content .desktop-pin-cover-slider');
        const readout = document.querySelector('#desktop-pin-content .desktop-pin-cover-position');
        // French writes "55 %" with a space, and the spoken text must agree with what is shown.
        expect(slider.getAttribute('aria-valuetext')).toMatch(/^55\s%$/);
        expect(slider.getAttribute('aria-valuetext')).toBe(readout.textContent);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    it('renders compact cover controls and sends cover actions', () => {
      state.setStates({
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 55,
            supported_features: 15,
          },
        },
      });

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-cover-control');
      expect(control).toBeTruthy();

      control.querySelector('.desktop-pin-cover-action[data-action="close_cover"]').click();

      expect(mockCallService).toHaveBeenCalledWith('cover', 'close_cover', {
        entity_id: 'cover.blinds',
      });
    });

    it('collapses cover desktop pins into the Stage 4 tight variant near the minimum size', () => {
      setDesktopPinViewport(168, 148);
      state.setStates({
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 55,
          },
        },
      });

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-cover-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-cover-visual')).toBeNull();
      expect(control?.querySelector('.desktop-pin-cover-slider')).toBeTruthy();
      // The position is the meter's value, so the header does not repeat it.
      expect(
        control?.querySelector('.desktop-pin-panel-meter .desktop-pin-cover-position')?.textContent
      ).toBe('55%');
      expect(control?.querySelectorAll('.desktop-pin-cover-position')).toHaveLength(1);
      expect(
        control?.querySelector('.desktop-pin-panel-topline .desktop-pin-cover-position')
      ).toBeNull();

      state.setStates({
        'cover.blinds': { ...state.STATES['cover.blinds'], attributes: { current_position: 20 } },
      });
      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);
      expect(document.querySelector('.desktop-pin-cover-position')?.textContent).toBe('20%');
    });

    it('keeps the cover position in the header of a pin big enough for the blind', () => {
      setDesktopPinViewport(320, 260);
      state.setStates({
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: { friendly_name: 'Living Room Blinds', current_position: 55 },
        },
      });

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-cover-control');
      expect(control?.querySelector('.desktop-pin-cover-visual')).toBeTruthy();
      expect(control?.querySelector('.desktop-pin-panel-meter')).toBeNull();
      expect(
        control?.querySelector('.desktop-pin-panel-topline .desktop-pin-cover-position')
          ?.textContent
      ).toBe('55%');
    });

    it('renders compact media controls and routes play pause actions', () => {
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();

      control.querySelector('.desktop-pin-media-play').click();

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_pause', {
        entity_id: 'media_player.spotify',
      });
    });

    it('collapses media desktop pins into the Stage 4 tight variant at the minimum wide size', () => {
      setDesktopPinViewport(260, 148);
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('balanced');
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-media-artist')).toBeNull();
      expect(control?.querySelectorAll('.desktop-pin-media-action')).toHaveLength(1);
      expect(control?.querySelector('.desktop-pin-media-play')).toBeTruthy();
      expect(
        control?.querySelector('.desktop-pin-media-action[data-action="previous_track"]')
      ).toBeNull();
      expect(
        control?.querySelector('.desktop-pin-media-action[data-action="next_track"]')
      ).toBeNull();
    });

    it.each([
      ['climate', 'climate.thermostat', '.desktop-pin-climate-mode'],
      ['fan', 'fan.office', '.desktop-pin-fan-preset'],
    ])(
      'keeps a compact %s pin to three buttons until the balanced layout has room for four',
      (_family, entityId, buttonSelector) => {
        state.setStates({
          'climate.thermostat': {
            ...sampleStates['climate.thermostat'],
            attributes: {
              ...sampleStates['climate.thermostat'].attributes,
              hvac_modes: ['off', 'heat', 'cool', 'auto'],
            },
          },
          'fan.office': {
            entity_id: 'fan.office',
            state: 'on',
            attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
          },
        });
        const render = (width, height) => {
          setDesktopPinViewport(width, height);
          document.getElementById('desktop-pin-content').innerHTML = '';
          ui.renderDesktopPinnedTile(entityId, state.STATES[entityId]);
          const control = document.querySelector('#desktop-pin-content .desktop-pin-control');
          return [
            control.dataset.layout,
            control.dataset.denseVariant,
            control.querySelectorAll(buttonSelector).length,
          ];
        };

        // A little past the default size the fourth button came back, and German cut its row to
        // "Kü...", "Hei...". Wide but short, the default pin's three fit as well.
        expect(render(180, 156)).toEqual(['compact', 'tight', 3]);
        expect(render(190, 160)).toEqual(['compact', 'tight', 3]);
        expect(render(300, 155)).toEqual(['compact', 'tight', 3]);
        expect(render(195, 160)).toEqual(['balanced', 'standard', 4]);
      }
    );

    it('replaces dense desktop pin markup when the viewport crosses the Stage 4 tight threshold', () => {
      setDesktopPinViewport(195, 160);
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      expect(originalControl).toBeTruthy();
      expect(originalControl?.dataset.layout).toBe('balanced');
      expect(originalControl?.dataset.denseVariant).toBe('standard');
      expect(originalControl?.querySelector('.desktop-pin-climate-summary')).toBeTruthy();

      setDesktopPinViewport(168, 148);
      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const rerenderedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      expect(rerenderedControl).toBeTruthy();
      expect(rerenderedControl).not.toBe(originalControl);
      expect(rerenderedControl?.dataset.layout).toBe('compact');
      expect(rerenderedControl?.dataset.denseVariant).toBe('tight');
      expect(rerenderedControl?.querySelector('.desktop-pin-climate-summary')).toBeNull();
      expect(rerenderedControl?.querySelector('.desktop-pin-climate-inline-copy')).toBeTruthy();
    });

    it('renders scene desktop tiles with a centered name, syncs the minimum floor, and triggers on tile click', async () => {
      jest.useFakeTimers();
      state.setStates({
        'scene.red_blue': {
          entity_id: 'scene.red_blue',
          state: 'scening',
          attributes: {
            friendly_name: 'Red & Blue',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.red_blue', state.STATES['scene.red_blue']);
      await flushDesktopPinSceneMinSync();

      const control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-scene-name')?.textContent).toBe('Red & Blue');
      expect(control.textContent).not.toContain('Ready');
      expect(control.textContent).not.toContain('Run');
      expect(control?.dataset.layout).toBe('compact');
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalledWith(
        'scene.red_blue',
        {
          width: 97,
          height: 83,
        }
      );

      control.click();

      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', {
        entity_id: 'scene.red_blue',
      });
      jest.useRealTimers();
    });

    it('keeps pinned scene tiles interactive when Home Assistant reports an unknown state', () => {
      state.setStates({
        'scene.red_blue': {
          entity_id: 'scene.red_blue',
          state: 'unknown',
          attributes: {
            friendly_name: 'Red & Blue',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.red_blue', state.STATES['scene.red_blue']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control).toBeTruthy();
      expect(document.getElementById('desktop-pin-empty')?.classList.contains('hidden')).toBe(true);
      expect(document.querySelector('#desktop-pin-empty[data-state="unavailable"]')).toBeNull();

      control.click();

      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', {
        entity_id: 'scene.red_blue',
      });
    });

    it('renders script desktop tiles with the centered action layout and keeps Open available', () => {
      state.setStates({
        'script.goodnight': {
          entity_id: 'script.goodnight',
          state: 'off',
          attributes: {
            friendly_name: 'Goodnight',
          },
        },
      });

      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(control).toBeTruthy();
      expect(control?.dataset.domain).toBe('script');
      expect(control?.querySelector('.desktop-pin-scene-name')?.textContent).toBe('Goodnight');
      expect(document.getElementById('desktop-pin-empty')?.classList.contains('hidden')).toBe(true);
      expect(focusActions?.classList.contains('hidden')).toBe(true);
      expect(focusBtn?.disabled).toBe(true);

      control.click();

      expect(mockCallService).toHaveBeenCalledWith('script', 'turn_on', {
        entity_id: 'script.goodnight',
      });
    });

    it.each([
      {
        entityId: 'automation.morning_routine',
        entity: {
          entity_id: 'automation.morning_routine',
          state: 'on',
          attributes: { friendly_name: 'Morning Routine' },
        },
        expectedLabel: 'Trigger',
        expectedState: 'On',
        expectedService: 'trigger',
      },
      {
        entityId: 'button.refresh_router',
        entity: sampleStates['button.refresh_router'],
        expectedLabel: 'Press',
        expectedState: 'Ready',
        expectedService: 'press',
      },
      {
        entityId: 'input_button.tv_rewind',
        entity: sampleStates['input_button.tv_rewind'],
        expectedLabel: 'Press',
        expectedState: 'Ready',
        expectedService: 'press',
      },
    ])(
      'renders $entityId desktop action tiles and triggers the primary service',
      ({ entityId, entity, expectedLabel, expectedState, expectedService }) => {
        state.setStates({ [entityId]: entity });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const control = document.querySelector('#desktop-pin-content .desktop-pin-action-control');
        expect(control).toBeTruthy();
        // The meter says the entity's state; only the button names the action.
        expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe(expectedState);
        expect(control?.querySelector('.desktop-pin-action-primary')?.textContent.trim()).toBe(
          expectedLabel
        );
        expect(
          control?.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi')
        ).toBeNull();

        control.querySelector('.desktop-pin-action-primary').click();

        expect(mockCallService).toHaveBeenCalledWith(entityId.split('.')[0], expectedService, {
          entity_id: entityId,
        });
      }
    );

    it('renders numeric desktop tiles with a slider when bounds are available', async () => {
      jest.useFakeTimers();
      const entity = {
        ...sampleStates['number.water_heater_target'],
        entity_id: 'number.water_heater_target_slider',
      };
      state.setStates({
        'number.water_heater_target_slider': entity,
      });

      ui.renderDesktopPinnedTile(
        'number.water_heater_target_slider',
        state.STATES['number.water_heater_target_slider'],
        { hasSnapshot: true }
      );

      const control = document.querySelector('#desktop-pin-content .desktop-pin-numeric-control');
      const slider = control?.querySelector('.desktop-pin-numeric-slider');
      expect(control).toBeTruthy();
      expect(slider).toBeTruthy();

      slider.value = '52';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      jest.advanceTimersByTime(160);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('number', 'set_value', {
        entity_id: 'number.water_heater_target_slider',
        value: 52,
      });
      jest.useRealTimers();
    });

    it('renders input_number desktop tiles with +/- controls when bounds are missing', async () => {
      jest.useFakeTimers();
      state.setStates({
        'input_number.night_brightness': sampleStates['input_number.night_brightness'],
      });

      ui.renderDesktopPinnedTile(
        'input_number.night_brightness',
        state.STATES['input_number.night_brightness'],
        { hasSnapshot: true }
      );

      const control = document.querySelector('#desktop-pin-content .desktop-pin-numeric-control');
      expect(control).toBeTruthy();
      expect(control?.querySelector('.desktop-pin-numeric-slider')).toBeNull();

      control.querySelector('.desktop-pin-numeric-step[data-action="increase"]').click();
      jest.advanceTimersByTime(160);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('input_number', 'set_value', {
        entity_id: 'input_number.night_brightness',
        value: 3,
      });
      jest.useRealTimers();
    });

    it.each([
      {
        entityId: 'select.air_purifier_mode',
        expectedService: 'select_next',
        expectedPayload: { entity_id: 'select.air_purifier_mode' },
      },
      {
        entityId: 'input_select.bedtime_scene',
        expectedService: 'select_option',
        expectedPayload: { entity_id: 'input_select.bedtime_scene', option: 'Relax' },
      },
    ])(
      'renders $entityId desktop enum tiles and advances options',
      async ({ entityId, expectedService, expectedPayload }) => {
        jest.useFakeTimers();
        const baseEntity = sampleStates[entityId];
        const nextServices = {
          ...sampleServices,
          input_select: {
            ...(sampleServices.input_select || {}),
          },
        };
        if (entityId === 'input_select.bedtime_scene') {
          delete nextServices.input_select.select_next;
        }

        state.setServices(nextServices);
        state.setStates({ [entityId]: baseEntity });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const control = document.querySelector('#desktop-pin-content .desktop-pin-enum-control');
        expect(control).toBeTruthy();

        control.querySelector('.desktop-pin-enum-step[data-action="next"]').click();
        jest.advanceTimersByTime(140);
        await Promise.resolve();

        expect(mockCallService).toHaveBeenCalledWith(
          entityId.split('.')[0],
          expectedService,
          expectedPayload
        );
        jest.useRealTimers();
      }
    );

    it.each([
      {
        entityId: 'person.robert',
        selector: '.desktop-pin-presence-control',
      },
      {
        entityId: 'device_tracker.robert_phone',
        selector: '.desktop-pin-presence-control',
      },
      {
        entityId: 'weather.home',
        selector: '.desktop-pin-weather-control',
      },
    ])(
      'renders $entityId informational desktop tiles with Focus Main',
      ({ entityId, selector }) => {
        state.setStates({ [entityId]: sampleStates[entityId] });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const control = document.querySelector(`#desktop-pin-content ${selector}`);
        const focusButton = control?.querySelector('.desktop-pin-panel-button');
        expect(control).toBeTruthy();
        expect(focusButton).toBeTruthy();

        focusButton.click();

        expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
          entityId,
          'focus-main'
        );
      }
    );

    it('renders vacuum desktop tiles with state-driven actions', () => {
      state.setStates({
        'vacuum.roomba': sampleStates['vacuum.roomba'],
      });

      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
        hasSnapshot: true,
      });

      let control = document.querySelector('#desktop-pin-content .desktop-pin-vacuum-control');
      expect(control).toBeTruthy();

      control.querySelector('.desktop-pin-vacuum-action[data-action="primary"]').click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'start', {
        entity_id: 'vacuum.roomba',
      });

      mockCallService.mockClear();
      state.setStates({
        'vacuum.roomba': {
          ...sampleStates['vacuum.roomba'],
          state: 'cleaning',
        },
      });

      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
        hasSnapshot: true,
      });
      control = document.querySelector('#desktop-pin-content .desktop-pin-vacuum-control');
      control.querySelector('.desktop-pin-vacuum-action[data-action="primary"]').click();
      control.querySelector('.desktop-pin-vacuum-action[data-action="secondary"]').click();

      expect(mockCallService).toHaveBeenNthCalledWith(1, 'vacuum', 'pause', {
        entity_id: 'vacuum.roomba',
      });
      expect(mockCallService).toHaveBeenNthCalledWith(2, 'vacuum', 'return_to_base', {
        entity_id: 'vacuum.roomba',
      });
    });

    it('starts, stops and resumes a vacuum that only advertises the legacy on/off features', () => {
      // TURN_ON (1) + TURN_OFF (2) + RETURN_HOME (16): no START, STOP or PAUSE.
      const legacy = (vacuumState) => ({
        ...sampleStates['vacuum.roomba'],
        state: vacuumState,
        attributes: { ...sampleStates['vacuum.roomba'].attributes, supported_features: 1 + 2 + 16 },
      });
      const actions = () => [
        ...document.querySelectorAll('#desktop-pin-content .desktop-pin-vacuum-action'),
      ];
      const render = (vacuumState) => {
        state.setServices({});
        state.setStates({ 'vacuum.roomba': legacy(vacuumState) });
        ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
          hasSnapshot: true,
        });
      };

      // Off, or docked: Start is vacuum.turn_on rather than "Open widget".
      for (const vacuumState of ['off', 'docked']) {
        mockCallService.mockClear();
        render(vacuumState);
        expect(actions().map((button) => button.textContent.trim())).toEqual(['Start']);
        actions()[0].click();
        expect(mockCallService).toHaveBeenCalledWith('vacuum', 'turn_on', {
          entity_id: 'vacuum.roomba',
        });
      }

      // On, while it works: Stop is vacuum.turn_off, with Return beside it.
      mockCallService.mockClear();
      render('on');
      expect(actions().map((button) => button.textContent.trim())).toEqual(['Stop', 'Return']);
      actions()[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'turn_off', {
        entity_id: 'vacuum.roomba',
      });

      mockCallService.mockClear();
      render('paused');
      expect(actions().map((button) => button.textContent.trim())).toEqual(['Resume', 'Return']);
      actions()[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'turn_on', {
        entity_id: 'vacuum.roomba',
      });
    });

    it('offers Stop while a vacuum without Pause is cleaning', () => {
      // START (8192) + STOP (8) + RETURN_HOME (16)
      state.setServices({});
      state.setStates({
        'vacuum.roomba': {
          ...sampleStates['vacuum.roomba'],
          state: 'cleaning',
          attributes: {
            ...sampleStates['vacuum.roomba'].attributes,
            supported_features: 8192 + 8 + 16,
          },
        },
      });
      mockCallService.mockClear();
      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
        hasSnapshot: true,
      });
      const actions = [
        ...document.querySelectorAll('#desktop-pin-content .desktop-pin-vacuum-action'),
      ];
      expect(actions.map((button) => button.textContent.trim())).toEqual(['Stop', 'Return']);
      actions[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'stop', {
        entity_id: 'vacuum.roomba',
      });
    });

    it('keeps scenes and scripts on micro layout at the minimum floor without using nano', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.setStates({
        'scene.relax': {
          entity_id: 'scene.relax',
          state: 'scening',
          attributes: {
            friendly_name: 'Relax',
          },
        },
        'script.goodnight': {
          entity_id: 'script.goodnight',
          state: 'off',
          attributes: {
            friendly_name: 'Goodnight',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.relax', state.STATES['scene.relax']);
      await flushDesktopPinSceneMinSync();
      let control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control?.dataset.domain).toBe('scene');
      expect(control?.dataset.layout).toBe('micro');
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalledWith('scene.relax', {
        width: 97,
        height: 83,
      });

      mockElectronAPI.syncDesktopPinContentMinBounds.mockClear();
      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight']);
      control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control?.dataset.domain).toBe('script');
      expect(control?.dataset.layout).toBe('micro');
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).not.toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('reports scene minimum sizes at 100% for main to scale at increased interface scale', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.CONFIG.ui = { ...state.CONFIG.ui, scale: 1.5 };
      const scene = {
        entity_id: 'scene.relax',
        state: 'scening',
        attributes: { friendly_name: 'Relax' },
      };
      state.setStates({ 'scene.relax': scene });
      ui.renderDesktopPinnedTile('scene.relax', scene);
      await flushDesktopPinSceneMinSync();
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalledWith('scene.relax', {
        width: 97,
        height: 83,
      });
      jest.useRealTimers();
    });

    it('grows the synced scene minimum width-first and then height for long names', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.setStates({
        'scene.movie_night_everywhere': {
          entity_id: 'scene.movie_night_everywhere',
          state: 'scening',
          attributes: {
            friendly_name: 'Movie Night In The Living Room And Dining Area',
          },
        },
      });

      ui.renderDesktopPinnedTile(
        'scene.movie_night_everywhere',
        state.STATES['scene.movie_night_everywhere']
      );
      await flushDesktopPinSceneMinSync();

      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalled();
      const [, minBounds] = mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1);
      expect(minBounds.width).toBeGreaterThanOrEqual(97);
      expect(minBounds.width).toBeLessThanOrEqual(168);
      expect(minBounds.height).toBeGreaterThanOrEqual(83);
      expect(minBounds.width === 168 || minBounds.height === 83).toBe(true);
      jest.useRealTimers();
    });

    it('sizes a scene named in Chinese for characters that are a full em wide', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      const syncedMinFor = async (id, name) => {
        mockElectronAPI.syncDesktopPinContentMinBounds.mockClear();
        state.setStates({
          [id]: { entity_id: id, state: 'scening', attributes: { friendly_name: name } },
        });
        ui.renderDesktopPinnedTile(id, state.STATES[id]);
        await flushDesktopPinSceneMinSync();
        return mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1)[1];
      };

      // Forty-five characters each: the Latin one sets at about 0.6em a character, the Chinese at 1em.
      const latin = await syncedMinFor(
        'scene.latin',
        'Movie Night Livingroom Dining Area Hallway Li'
      );
      const chinese = await syncedMinFor(
        'scene.chinese',
        '客厅电影之夜和晚餐灯光场景再加走廊夜灯客厅电影之夜和晚餐灯光场景再加走廊夜灯客厅电影之夜和'
      );

      const area = ({ width, height }) => width * height;
      expect(area(chinese)).toBeGreaterThan(area(latin));
      jest.useRealTimers();
    });

    it('recalculates the synced scene minimum when the friendly name gets longer', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.setStates({
        'scene.calm_evening': {
          entity_id: 'scene.calm_evening',
          state: 'scening',
          attributes: {
            friendly_name: 'Relax',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.calm_evening', state.STATES['scene.calm_evening']);
      await flushDesktopPinSceneMinSync();
      const [, initialMinBounds] = mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1);

      mockElectronAPI.syncDesktopPinContentMinBounds.mockClear();
      state.setStates({
        'scene.calm_evening': {
          entity_id: 'scene.calm_evening',
          state: 'scening',
          attributes: {
            friendly_name:
              'Relax Through The Entire Upstairs Bedroom Hallway And Guest Room Entryway Before Bedtime',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.calm_evening', state.STATES['scene.calm_evening']);
      await flushDesktopPinSceneMinSync();

      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalled();
      const [, updatedMinBounds] = mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1);
      expect(updatedMinBounds.width >= initialMinBounds.width).toBe(true);
      expect(updatedMinBounds.height >= initialMinBounds.height).toBe(true);
      jest.useRealTimers();
    });

    it.each([
      {
        label: 'scene',
        entityId: 'scene.red_blue',
        initial: {
          entity_id: 'scene.red_blue',
          state: 'scening',
          attributes: {
            friendly_name: 'Red & Blue',
          },
        },
        updated: {
          entity_id: 'scene.red_blue',
          state: 'scening',
          attributes: {
            friendly_name: 'Movie Time',
          },
        },
        selector: '.desktop-pin-scene-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-scene-name')?.textContent).toBe('Movie Time');
        },
      },
      {
        label: 'toggle',
        entityId: 'switch.bedroom',
        initial: {
          ...sampleStates['switch.bedroom'],
        },
        updated: {
          ...sampleStates['switch.bedroom'],
          state: 'off',
        },
        selector: '.desktop-pin-toggle-control',
        assertUpdated: (control) => {
          const action = control?.querySelector('.desktop-pin-toggle-action');
          expect(control?.dataset.state).toBe('off');
          expect(control?.querySelector('.desktop-pin-panel-meter')?.textContent.trim()).toBe(
            'Off'
          );
          // The power icon names the state in its label, as the light and fan pins' does.
          expect(action?.getAttribute('aria-label')).toBe('Off');
          expect(action?.dataset.active).toBe('false');
          expect(action?.hasAttribute('aria-pressed')).toBe(false);
        },
      },
      {
        label: 'camera',
        entityId: 'camera.front_door',
        initial: {
          ...sampleStates['camera.front_door'],
        },
        updated: {
          ...sampleStates['camera.front_door'],
          state: 'streaming',
        },
        selector: '.desktop-pin-camera-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('streaming');
          expect(control?.querySelector('.desktop-pin-panel-status')?.textContent).toBe(
            'Streaming'
          );
        },
      },
      {
        label: 'sensor',
        entityId: 'sensor.temperature',
        initial: {
          ...sampleStates['sensor.temperature'],
        },
        updated: {
          ...sampleStates['sensor.temperature'],
          state: '23.1',
        },
        selector: '.desktop-pin-sensor-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('23.1°C');
        },
      },
      {
        label: 'binary sensor',
        entityId: 'binary_sensor.motion',
        initial: {
          ...sampleStates['binary_sensor.motion'],
        },
        updated: {
          ...sampleStates['binary_sensor.motion'],
          state: 'on',
        },
        selector: '.desktop-pin-sensor-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('on');
          // The value reads the motion sensor's own word; the raw "on" no longer repeats it.
          expect(
            control?.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi')
          ).toBeNull();
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Motion');
        },
      },
      {
        label: 'timer',
        entityId: 'timer.kitchen',
        initial: {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '00:05:00',
          },
        },
        updated: {
          entity_id: 'timer.kitchen',
          state: 'paused',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '00:02:30',
          },
        },
        selector: '.desktop-pin-timer-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('paused');
          expect(control?.querySelector('.desktop-pin-timer-name')?.textContent).toBe(
            'Kitchen Timer'
          );
          expect(control?.querySelector('.desktop-pin-timer-badge')?.textContent).toBe('Paused');
          expect(control?.querySelector('.desktop-pin-timer-readout')?.textContent).toBe('2:30');
        },
      },
      {
        label: 'action',
        entityId: 'button.refresh_router',
        initial: {
          ...sampleStates['button.refresh_router'],
        },
        updated: {
          ...sampleStates['button.refresh_router'],
          attributes: {
            friendly_name: 'Restart Router',
          },
        },
        selector: '.desktop-pin-action-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-name')?.textContent).toBe(
            'Restart Router'
          );
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Ready');
        },
      },
      {
        label: 'numeric',
        entityId: 'number.pool_target',
        initial: {
          ...sampleStates['number.water_heater_target'],
          entity_id: 'number.pool_target',
        },
        updated: {
          ...sampleStates['number.water_heater_target'],
          entity_id: 'number.pool_target',
          state: '50',
        },
        selector: '.desktop-pin-numeric-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('50°C');
        },
      },
      {
        label: 'enum',
        entityId: 'select.air_purifier_mode',
        initial: {
          ...sampleStates['select.air_purifier_mode'],
        },
        updated: {
          ...sampleStates['select.air_purifier_mode'],
          state: 'boost',
        },
        selector: '.desktop-pin-enum-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('boost');
        },
      },
      {
        label: 'presence',
        entityId: 'person.robert',
        initial: {
          ...sampleStates['person.robert'],
        },
        updated: {
          ...sampleStates['person.robert'],
          state: 'not_home',
        },
        selector: '.desktop-pin-presence-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('not_home');
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Away');
        },
      },
      {
        label: 'weather',
        entityId: 'weather.home',
        initial: {
          ...sampleStates['weather.home'],
        },
        updated: {
          ...sampleStates['weather.home'],
          state: 'cloudy',
          attributes: {
            ...sampleStates['weather.home'].attributes,
            temperature: 19,
          },
        },
        selector: '.desktop-pin-weather-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('cloudy');
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('19°C');
        },
      },
      {
        label: 'vacuum',
        entityId: 'vacuum.roomba',
        initial: {
          entity_id: 'vacuum.roomba',
          state: 'docked',
          attributes: {
            friendly_name: 'Robot Vacuum',
          },
        },
        updated: {
          entity_id: 'vacuum.roomba',
          state: 'cleaning',
          attributes: {
            friendly_name: 'Robot Vacuum',
          },
        },
        selector: '.desktop-pin-vacuum-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('cleaning');
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Cleaning');
        },
      },
    ])(
      'updates $label desktop pins in place when live data changes',
      ({ entityId, initial, updated, selector, assertUpdated }) => {
        state.setStates({
          [entityId]: initial,
        });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const originalControl = document.querySelector(`#desktop-pin-content ${selector}`);
        expect(originalControl).toBeTruthy();

        state.setStates({
          [entityId]: updated,
        });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const updatedControl = document.querySelector(`#desktop-pin-content ${selector}`);
        expect(updatedControl).toBe(originalControl);
        assertUpdated(updatedControl);
      }
    );

    it('updates script desktop pin layout in place after resize', () => {
      setDesktopPinViewport(96, 82);
      state.setStates({
        'script.goodnight': {
          entity_id: 'script.goodnight',
          state: 'off',
          attributes: {
            friendly_name: 'Goodnight',
          },
        },
      });

      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight'], {
        hasSnapshot: true,
      });

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-scene-control'
      );
      expect(originalControl).toBeTruthy();
      expect(originalControl?.dataset.layout).toBe('micro');

      setDesktopPinViewport(168, 148);
      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight'], {
        hasSnapshot: true,
      });

      const updatedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-scene-control'
      );
      expect(updatedControl).toBe(originalControl);
      expect(updatedControl?.dataset.layout).toBe('compact');
    });

    it('keeps desktop pin control focus and slider state stable during updateEntityInUI refreshes', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat'], {
        hasSnapshot: true,
      });

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      const originalSlider = originalControl?.querySelector('.desktop-pin-climate-slider');
      const originalCoolButton = originalControl?.querySelector(
        '.desktop-pin-climate-mode[data-action="cool"]'
      );

      expect(originalControl).toBeTruthy();
      expect(originalSlider).toBeTruthy();
      expect(originalCoolButton).toBeTruthy();

      originalSlider.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      originalSlider.value = '25.5';
      originalSlider.dispatchEvent(new Event('input', { bubbles: true }));
      originalCoolButton.focus();
      expect(document.activeElement).toBe(originalCoolButton);

      const refreshedEntity = {
        ...sampleStates['climate.thermostat'],
        state: 'cool',
        attributes: {
          ...sampleStates['climate.thermostat'].attributes,
          current_temperature: 22,
          temperature: 23,
          min_temp: 10,
          max_temp: 30,
          target_temp_step: 0.5,
        },
      };

      state.setStates({
        'climate.thermostat': refreshedEntity,
      });
      ui.updateEntityInUI(refreshedEntity);

      const updatedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      const updatedSlider = updatedControl?.querySelector('.desktop-pin-climate-slider');
      const updatedCoolButton = updatedControl?.querySelector(
        '.desktop-pin-climate-mode[data-action="cool"]'
      );

      expect(updatedControl).toBe(originalControl);
      expect(updatedSlider).toBe(originalSlider);
      expect(updatedCoolButton).toBe(originalCoolButton);
      expect(updatedSlider?.value).toBe('25.5');
      expect(updatedControl?.dataset.state).toBe('cool');
      expect(updatedCoolButton?.getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(updatedCoolButton);
    });

    it('keeps desktop pin fallback transitions correct when a live tile becomes unavailable and then recovers', () => {
      state.setStates({
        'sensor.temperature': {
          ...sampleStates['sensor.temperature'],
        },
      });

      ui.renderDesktopPinnedTile('sensor.temperature', state.STATES['sensor.temperature'], {
        hasSnapshot: true,
      });

      const firstControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-sensor-control'
      );
      expect(firstControl).toBeTruthy();

      state.setStates({
        'sensor.temperature': {
          ...sampleStates['sensor.temperature'],
          state: 'unavailable',
        },
      });

      ui.renderDesktopPinnedTile('sensor.temperature', state.STATES['sensor.temperature'], {
        hasSnapshot: true,
      });

      expect(document.getElementById('desktop-pin-empty')?.dataset.state).toBe('unavailable');
      expect(document.getElementById('desktop-pin-content')?.classList.contains('hidden')).toBe(
        true
      );
      expect(document.querySelector('#desktop-pin-content .desktop-pin-sensor-control')).toBeNull();

      state.setStates({
        'sensor.temperature': {
          ...sampleStates['sensor.temperature'],
          state: '24.0',
        },
      });

      ui.renderDesktopPinnedTile('sensor.temperature', state.STATES['sensor.temperature'], {
        hasSnapshot: true,
      });

      const recoveredControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-sensor-control'
      );
      expect(recoveredControl).toBeTruthy();
      expect(recoveredControl).not.toBe(firstControl);
      expect(document.getElementById('desktop-pin-empty')?.classList.contains('hidden')).toBe(true);
      expect(document.getElementById('desktop-pin-content')?.classList.contains('hidden')).toBe(
        false
      );
      // Rounded like the Quick Access tile, not printed with every digit Home Assistant sends.
      expect(recoveredControl?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('24°C');
    });
  });

  describe('handleDesktopPinActionRequest', () => {
    const flushMicrotasks = async () => {
      await Promise.resolve();
      await Promise.resolve();
    };

    it('responds to correlated service-call requests after the service resolves', async () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
          },
        },
      });
      mockCallService.mockResolvedValueOnce({
        success: true,
        result: { context: { id: 'service-context' } },
      });

      ui.handleDesktopPinActionRequest({
        entityId: 'light.bedroom',
        action: 'service-call',
        requestId: 'desktop-pin-action-1',
        payload: {
          domain: 'light',
          service: 'turn_on',
          serviceData: { brightness: 180 },
        },
      });

      await flushMicrotasks();

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.bedroom',
        brightness: 180,
      });
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith(
        'desktop-pin-action-1',
        {
          success: true,
          result: { context: { id: 'service-context' } },
        }
      );
    });

    it('responds with failure and keeps existing toast feedback when a correlated service-call fails', async () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
          },
        },
      });
      const serviceError = new Error('Service failed');
      serviceError.code = 'service_error';
      serviceError.details = { domain: 'light', service: 'turn_on' };
      mockCallService.mockRejectedValueOnce(serviceError);

      ui.handleDesktopPinActionRequest({
        entityId: 'light.bedroom',
        action: 'service-call',
        requestId: 'desktop-pin-action-2',
        payload: {
          domain: 'light',
          service: 'turn_on',
        },
      });

      await flushMicrotasks();

      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Service failed'),
        'error',
        4000
      );
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith(
        'desktop-pin-action-2',
        {
          success: false,
          error: {
            message: 'Service failed',
            code: 'service_error',
            details: { domain: 'light', service: 'turn_on' },
          },
        }
      );
    });

    it("runs a pop-up card's button through Entity Actions and answers once it is done", async () => {
      state.setStates({
        'lock.front_door': {
          entity_id: 'lock.front_door',
          state: 'locked',
          attributes: { friendly_name: 'Front Door' },
        },
      });
      mockCallService.mockResolvedValueOnce({ success: true });

      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'entity-action',
        requestId: 'alert-popup-1',
        payload: { action: 'unlock' },
      });
      await flushMicrotasks();
      await flushMicrotasks();

      expect(mockCallService).toHaveBeenCalledWith('lock', 'unlock', {
        entity_id: 'lock.front_door',
      });
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith('alert-popup-1', {
        success: true,
      });
    });

    it("answers a pop-up card's button that ran nothing, or failed", async () => {
      state.setStates({
        'lock.front_door': {
          entity_id: 'lock.front_door',
          state: 'locked',
          attributes: { friendly_name: 'Front Door' },
        },
      });

      // A lock cannot be opened like a cover, so nothing is called.
      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'entity-action',
        requestId: 'alert-popup-2',
        payload: { action: 'open' },
      });
      await flushMicrotasks();
      expect(mockCallService).not.toHaveBeenCalled();
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith('alert-popup-2', {
        success: false,
        error: { message: 'Entity is not available' },
      });

      mockCallService.mockRejectedValueOnce(new Error('Lock jammed'));
      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'entity-action',
        requestId: 'alert-popup-3',
        payload: { action: 'unlock' },
      });
      await flushMicrotasks();
      await flushMicrotasks();
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith('alert-popup-3', {
        success: false,
        error: { message: 'Lock jammed' },
      });
    });

    it('routes action trigger requests to input_button.press', () => {
      state.setStates({
        'input_button.tv_rewind': sampleStates['input_button.tv_rewind'],
      });

      ui.handleDesktopPinActionRequest({
        entityId: 'input_button.tv_rewind',
        action: 'trigger',
      });

      expect(mockCallService).toHaveBeenCalledWith('input_button', 'press', {
        entity_id: 'input_button.tv_rewind',
      });
    });

    it('does not toggle unsupported entities for open-details requests', () => {
      state.setStates({
        'lock.front_door': {
          entity_id: 'lock.front_door',
          state: 'locked',
          attributes: {
            friendly_name: 'Front Door',
          },
        },
      });

      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'open-details',
      });

      expect(mockCallService).not.toHaveBeenCalled();
      expect(camera.openCamera).not.toHaveBeenCalled();
    });
  });

  describe('updateWeatherEffects', () => {
    let mockWeatherEffects;

    beforeEach(() => {
      mockWeatherEffects = {
        setEffect: jest.fn(),
      };
      window.weatherEffects = mockWeatherEffects;
    });

    afterEach(() => {
      delete window.weatherEffects;
    });

    it('should set effect to null if disabled', () => {
      state.setConfig({
        ...sampleConfig,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: false,
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });

    it('should keep weather effects off when the setting is omitted', () => {
      const {
        weatherEffectsEnabled: _weatherEffectsEnabled,
        weatherOverride: _weatherOverride,
        ...uiConfigWithoutWeatherEffects
      } = sampleConfig.ui;
      state.setConfig({
        ...sampleConfig,
        ui: uiConfigWithoutWeatherEffects,
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });

    it('should use override if enabled and override is not auto', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'rainy',
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith('rainy');
    });

    it('should use HA state if override is auto', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        selectedWeatherEntity: 'weather.home',
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'auto',
        },
      });

      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'pouring',
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith('rainy');
    });

    it('should map all Home Assistant weather states to correct effects', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        selectedWeatherEntity: 'weather.home',
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'auto',
        },
      });

      const mappings = [
        // The sun scene is a day sky: a clear night, an offline entity and a state nobody knows get
        // no effect, not a warm glow.
        { haState: 'clear-night', expected: null },
        { haState: 'sunny', expected: 'sunny' },
        { haState: 'stable', expected: 'sunny' },
        { haState: 'pouring', expected: 'rainy' },
        { haState: 'rainy', expected: 'rainy' },
        { haState: 'drizzle', expected: 'rainy' },
        { haState: 'snowy', expected: 'snowy' },
        { haState: 'snowy-rainy', expected: 'snowy' },
        { haState: 'hail', expected: 'snowy' },
        { haState: 'sleet', expected: 'snowy' },
        { haState: 'cloudy', expected: 'cloudy' },
        { haState: 'partlycloudy', expected: 'cloudy' },
        { haState: 'fog', expected: 'cloudy' },
        { haState: 'mist', expected: 'cloudy' },
        { haState: 'haze', expected: 'cloudy' },
        { haState: 'windy', expected: 'cloudy' },
        { haState: 'windy-variant', expected: 'cloudy' },
        { haState: 'exceptional', expected: 'cloudy' },
        { haState: 'lightning', expected: 'stormy' },
        { haState: 'lightning-rainy', expected: 'stormy' },
        { haState: 'unavailable', expected: null },
        { haState: 'unknown', expected: null },
        { haState: 'unknown-weird-state', expected: null },
      ];

      for (const { haState, expected } of mappings) {
        state.setStates({
          'weather.home': {
            entity_id: 'weather.home',
            state: haState,
          },
        });
        mockWeatherEffects.setEffect.mockClear();
        ui.updateWeatherEffects();
        expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(expected);
      }
    });

    it('should accept preview parameters overriding config values', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: false,
        },
      });

      ui.updateWeatherEffects(true, 'stormy');
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith('stormy');
    });

    it('should keep weather effects off when frosted glass is disabled', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: false,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'rainy',
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });

    it('should keep weather effects off where the window cannot draw frosted glass', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        desktopCapabilities: { nativeGlassSupported: false },
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'rainy',
        },
      });
      uiUtils.isFrostedGlassAvailable.mockReturnValueOnce(false);

      ui.updateWeatherEffects();

      expect(uiUtils.isFrostedGlassAvailable).toHaveBeenCalledWith(state.CONFIG);
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });
  });

  // ==============================================================================
  // Quick Access page management (reorganize mode)
  // ==============================================================================

  describe('Right now page', () => {
    let tabBar;
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    const homeStates = () => ({
      'light.desk': {
        entity_id: 'light.desk',
        state: 'on',
        attributes: { friendly_name: 'Desk lamp' },
      },
      'light.hall': {
        entity_id: 'light.hall',
        state: 'on',
        attributes: { friendly_name: 'Hall light' },
      },
      'light.porch': {
        entity_id: 'light.porch',
        state: 'off',
        attributes: { friendly_name: 'Porch light' },
      },
      'binary_sensor.back_door': {
        entity_id: 'binary_sensor.back_door',
        state: 'on',
        attributes: { friendly_name: 'Back door', device_class: 'door' },
      },
      'sensor.remote_battery': {
        entity_id: 'sensor.remote_battery',
        state: '8',
        attributes: { friendly_name: 'Remote battery', device_class: 'battery' },
      },
    });
    const tileIds = () =>
      [...document.querySelectorAll('#quick-controls .control-item')].map(
        (tile) => tile.dataset.entityId
      );
    const rightNowTab = () => tabBar.querySelector('.quick-access-tab-link[data-tab="right-now"]');

    beforeEach(() => {
      const header = document.createElement('div');
      header.className = 'section-header quick-access-header';
      tabBar = document.createElement('div');
      tabBar.id = 'quick-access-tabs';
      tabBar.className = 'quick-access-tabs hidden';
      header.appendChild(tabBar);
      document.body.prepend(header);
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, rightNowPage: true },
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.porch'] }],
        activeTabId: 'default',
        favoriteEntities: ['light.porch'],
      });
      state.setStates(homeStates());
      // The registry is read when the page is first shown; an empty one leaves the states to say.
      mockRequest.mockImplementation(async ({ type }) =>
        type.startsWith('config/') ? { success: true, result: [] } : {}
      );
    });

    afterEach(() => {
      ui.leaveRightNowPage();
    });

    it('adds a Right now tab after the pages, beside a single page too', () => {
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(false);
      const tabs = [...tabBar.querySelectorAll('.quick-access-tab-link')];
      expect(tabs.map((tab) => tab.dataset.tab)).toEqual(['default', 'right-now']);
      expect(rightNowTab().textContent).toBe('Right now');
      expect(rightNowTab().getAttribute('aria-selected')).toBe('false');
      expect(tileIds()).toEqual(['light.porch']);
      expect(document.getElementById('right-now-summary')).toBeNull();
    });

    it('is left out when turned off in Settings', () => {
      state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, rightNowPage: false } });
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(true);
      expect(rightNowTab()).toBeNull();
    });

    it('shows what is on or needs attention, without saving anything', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(ui.isRightNowPageShowing()).toBe(true);
      expect(rightNowTab().getAttribute('aria-selected')).toBe('true');
      expect(
        tabBar
          .querySelector('.quick-access-tab-link[data-tab="default"]')
          .classList.contains('active')
      ).toBe(false);
      expect(tileIds()).toEqual([
        'light.desk',
        'light.hall',
        'binary_sensor.back_door',
        'sensor.remote_battery',
      ]);
      const chips = [...document.querySelectorAll('#right-now-summary .right-now-chip')].map(
        (chip) => [chip.dataset.group, chip.querySelector('.right-now-chip-count').textContent]
      );
      expect(chips).toEqual([
        ['on', '2'],
        ['open', '1'],
        ['battery', '1'],
      ]);
      expect(mockRequest).toHaveBeenCalledWith({ type: 'config/entity_registry/list' });
    });

    it('goes back to the page that was chosen, still without saving', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();
      tabBar.querySelector('.quick-access-tab-link[data-tab="default"]').click();
      await flush();

      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(ui.isRightNowPageShowing()).toBe(false);
      expect(tileIds()).toEqual(['light.porch']);
      expect(document.getElementById('right-now-summary')).toBeNull();
    });

    it('switches every light that is on off with one button', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();
      document.querySelector('#right-now-summary .right-now-all-off').click();
      await flush();

      // Each through the action runner, as a tile click is.
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.desk',
      });
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.hall',
      });
    });

    it('leaves switches, thermostats and vacuums on, however many of them there are', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, rightNowIncludeSwitches: true },
      });
      state.setStates({
        ...homeStates(),
        'switch.fridge_plug': { entity_id: 'switch.fridge_plug', state: 'on', attributes: {} },
        'switch.router': { entity_id: 'switch.router', state: 'on', attributes: {} },
        'climate.hall': {
          entity_id: 'climate.hall',
          state: 'heat',
          attributes: { hvac_action: 'heating' },
        },
        'vacuum.robot': { entity_id: 'vacuum.robot', state: 'cleaning', attributes: {} },
      });
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();
      document.querySelector('#right-now-summary .right-now-all-off').click();
      await flush();

      const switchedOff = mockCallService.mock.calls
        .filter(([, service]) => service === 'turn_off')
        .map(([, , data]) => data.entity_id)
        .sort();
      expect(switchedOff).toEqual(['light.desk', 'light.hall']);
    });

    it('offers no button when only switches and thermostats are on', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, rightNowIncludeSwitches: true },
      });
      state.setStates({
        'switch.fridge_plug': { entity_id: 'switch.fridge_plug', state: 'on', attributes: {} },
        'switch.router': { entity_id: 'switch.router', state: 'on', attributes: {} },
        'climate.hall': {
          entity_id: 'climate.hall',
          state: 'heat',
          attributes: { hvac_action: 'heating' },
        },
      });
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      expect(
        document.querySelector('#right-now-summary .right-now-chip[data-group="on"]')
      ).not.toBeNull();
      expect(document.querySelector('#right-now-summary .right-now-all-off')).toBeNull();
    });

    it('says so when nothing needs attention', async () => {
      state.setStates({
        'light.porch': homeStates()['light.porch'],
      });
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      const summary = document.getElementById('right-now-summary');
      expect(summary.classList.contains('is-empty')).toBe(true);
      expect(summary.textContent).toContain('Nothing needs you right now');
      expect(tileIds()).toEqual([]);
    });

    it('keeps a light just switched off for a moment, then lets it go', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      jest.useFakeTimers();
      try {
        state.setEntityState({ ...homeStates()['light.desk'], state: 'off' });
        ui.refreshRightNowPage(['light.desk']);
        jest.advanceTimersByTime(200);
        // Still drawn, in its place, now off.
        expect(tileIds()).toContain('light.desk');
        expect(
          document.querySelector('#right-now-summary .right-now-chip[data-group="on"]')
        ).not.toBeNull();
        expect(
          document.querySelector(
            '#right-now-summary .right-now-chip[data-group="on"] .right-now-chip-count'
          ).textContent
        ).toBe('1');

        jest.advanceTimersByTime(5100);
        expect(tileIds()).not.toContain('light.desk');
        expect(tileIds()).toContain('light.hall');
      } finally {
        jest.useRealTimers();
      }
    });

    it('adds what newly turns on', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      jest.useFakeTimers();
      try {
        state.setEntityState({ ...homeStates()['light.porch'], state: 'on' });
        ui.refreshRightNowPage(['light.porch']);
        jest.advanceTimersByTime(200);
        expect(tileIds()).toContain('light.porch');
      } finally {
        jest.useRealTimers();
      }
    });

    const smoke = (stateValue) => ({
      entity_id: 'binary_sensor.hall_smoke',
      state: stateValue,
      attributes: { friendly_name: 'Hall smoke', device_class: 'smoke' },
    });
    const alarmDot = () => rightNowTab().querySelector('.right-now-alarm-dot');

    it('puts alarms first in red and problems beside the batteries', async () => {
      state.setStates({
        ...homeStates(),
        'binary_sensor.hall_smoke': smoke('on'),
        'binary_sensor.printer_problem': {
          entity_id: 'binary_sensor.printer_problem',
          state: 'on',
          attributes: { friendly_name: 'Printer', device_class: 'problem' },
        },
      });
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      expect(tileIds()[0]).toBe('binary_sensor.hall_smoke');
      const chips = [...document.querySelectorAll('#right-now-summary .right-now-chip')].map(
        (chip) => [chip.dataset.group, chip.querySelector('.right-now-chip-label').textContent]
      );
      expect(chips).toEqual([
        ['alarms', 'Alarms'],
        ['on', 'On'],
        ['open', 'Open'],
        ['problems', 'Problems'],
        ['battery', 'Low battery'],
      ]);
    });

    it('lights a red dot on its tab while an alarm goes off, on any page', () => {
      state.setStates({ ...homeStates(), 'binary_sensor.hall_smoke': smoke('on') });
      ui.renderActiveTab();

      expect(ui.isRightNowPageShowing()).toBe(false);
      expect(alarmDot().textContent).toContain('1');
      expect(alarmDot().querySelector('.sr-only').textContent).toBe('Alarms going off: 1');
      expect(rightNowTab().title).toBe('Alarms going off: 1');
      expect(rightNowTab().classList.contains('has-alarms')).toBe(true);
    });

    it('lights and clears the dot as alarms start and stop, without switching pages', () => {
      ui.renderActiveTab();
      expect(alarmDot()).toBeNull();

      jest.useFakeTimers();
      try {
        state.setEntityState(smoke('on'));
        ui.refreshRightNowPage(['binary_sensor.hall_smoke']);
        jest.advanceTimersByTime(200);
        expect(alarmDot()).not.toBeNull();
        expect(ui.isRightNowPageShowing()).toBe(false);
        expect(tileIds()).toEqual(['light.porch']);

        state.setEntityState(smoke('off'));
        ui.refreshRightNowPage(['binary_sensor.hall_smoke']);
        jest.advanceTimersByTime(200);
        expect(alarmDot()).toBeNull();
        expect(rightNowTab().title).toBe('What is on, open or needs attention right now');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not light the dot for a problem', () => {
      state.setStates({
        ...homeStates(),
        'binary_sensor.printer_problem': {
          entity_id: 'binary_sensor.printer_problem',
          state: 'on',
          attributes: { device_class: 'problem' },
        },
      });
      ui.renderActiveTab();
      expect(alarmDot()).toBeNull();
    });

    it("hands reorganizing to the person's own page", async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();
      ui.toggleReorganizeMode();

      expect(ui.isRightNowPageShowing()).toBe(false);
      // Still on the strip, to be moved, but not a page to open while reorganizing.
      expect(rightNowTab().getAttribute('role')).toBeNull();
      expect(rightNowTab().getAttribute('aria-disabled')).toBe('true');
      expect(rightNowTab().title).toBe('Right now\nDrag to move');
      rightNowTab().click();
      await flush();
      expect(ui.isRightNowPageShowing()).toBe(false);
      expect(tileIds()).toEqual(['light.porch']);
      ui.toggleReorganizeMode();
    });

    describe('at its own place among the pages', () => {
      const stripIds = () =>
        [...tabBar.querySelectorAll('.quick-access-tab-link')].map((tab) => tab.dataset.tab);
      const altArrow = (target, key) =>
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true })
        );

      beforeEach(() => {
        mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        state.setConfig({
          ...state.CONFIG,
          customTabs: [
            { id: 'a', name: 'A', entityIds: ['light.porch'] },
            { id: 'b', name: 'B', entityIds: [] },
          ],
          activeTabId: 'a',
          rightNowPageAfter: '',
        });
      });

      it('is drawn where it was put, first included', () => {
        ui.renderActiveTab();
        expect(stripIds()).toEqual(['right-now', 'a', 'b']);
        state.setConfig({ ...state.CONFIG, rightNowPageAfter: 'a' });
        ui.renderActiveTab();
        expect(stripIds()).toEqual(['a', 'right-now', 'b']);
        // A page that is gone puts it back at the end.
        state.setConfig({ ...state.CONFIG, rightNowPageAfter: 'gone' });
        ui.renderActiveTab();
        expect(stripIds()).toEqual(['a', 'b', 'right-now']);
      });

      it('moves with Alt and the arrow keys while reorganizing, and saves its place', async () => {
        ui.toggleReorganizeMode();
        try {
          rightNowTab().focus();
          altArrow(rightNowTab(), 'ArrowRight');
          await flush();
          expect(stripIds()).toEqual(['a', 'right-now', 'b']);
          expect(state.CONFIG.rightNowPageAfter).toBe('a');
          expect(document.activeElement).toBe(rightNowTab());
          altArrow(rightNowTab(), 'ArrowRight');
          await flush();
          expect(stripIds()).toEqual(['a', 'b', 'right-now']);
          // At the end its place is saved as none, so it is sent as null to clear the old one.
          expect(mockElectronAPI.updateConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ rightNowPageAfter: null })
          );
        } finally {
          ui.toggleReorganizeMode();
        }
      });

      it('lets a page be moved past it, keeping its own place on the strip', async () => {
        ui.toggleReorganizeMode();
        try {
          altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="a"]'), 'ArrowLeft');
          await flush();
          expect(stripIds()).toEqual(['a', 'right-now', 'b']);
          expect(state.CONFIG.customTabs.map((tab) => tab.id)).toEqual(['a', 'b']);
        } finally {
          ui.toggleReorganizeMode();
        }
      });

      it('saves the place a drag leaves it', async () => {
        const Sortable = require('sortablejs');
        Sortable.create.mockClear();
        ui.toggleReorganizeMode();
        try {
          const [, options] = Sortable.create.mock.calls.find(([element]) =>
            element.classList.contains('quick-access-tab-scroll')
          );
          options.onEnd({
            item: rightNowTab().closest('.quick-access-tab'),
            oldDraggableIndex: 0,
            newDraggableIndex: 2,
          });
          await flush();
          expect(stripIds()).toEqual(['a', 'b', 'right-now']);
          expect(state.CONFIG.rightNowPageAfter).toBeNull();
        } finally {
          ui.toggleReorganizeMode();
        }
      });
    });
  });

  describe('Quick Access page management', () => {
    let tabBar;

    beforeEach(() => {
      // These are about the person's own pages; the Right now page has tests of its own.
      state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, rightNowPage: false } });
      // Saves answer with the main process's config, which has the page off too.
      defaultUpdateConfigImplementation(state.CONFIG);
      // As in the page: the bar sits in the section header, where Add page is placed beside it.
      const header = document.createElement('div');
      header.className = 'section-header quick-access-header';
      tabBar = document.createElement('div');
      tabBar.id = 'quick-access-tabs';
      tabBar.className = 'quick-access-tabs hidden';
      header.appendChild(tabBar);
      document.body.appendChild(header);
    });

    const setPages = (pages, activeTabId) => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: pages,
        activeTabId: activeTabId || pages[0].id,
        favoriteEntities: [],
      });
    };

    it('hides the tab bar in normal mode with a single page', () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(true);
      expect(tabBar.classList.contains('reorganize')).toBe(false);
    });

    it('shows plain switch tabs in normal mode with multiple pages', () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'default'
      );
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(false);
      expect(tabBar.querySelectorAll('.quick-access-tab-link')).toHaveLength(2);
      // The active tab's .tab-link carries .active so the highlight/glow CSS applies.
      const activeLinks = tabBar.querySelectorAll('.quick-access-tab-link.active');
      expect(activeLinks).toHaveLength(1);
      expect(activeLinks[0].dataset.tab).toBe('default');
      // Renaming and deleting wait for reorganize mode. Adding a page does not.
      expect(tabBar.querySelector('.qa-tab-rename')).toBeNull();
      expect(document.querySelector('.qa-tab-add')).not.toBeNull();
    });

    describe('Add page outside reorganize mode', () => {
      const flush = async () => {
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };

      it('is beside the bar, named, whether or not the bar shows', () => {
        setPages([{ id: 'default', name: 'Home', entityIds: ['light.desk'] }]);
        ui.renderActiveTab();

        // One page and no Right now page: no tabs, and still a way to a second page.
        expect(tabBar.classList.contains('hidden')).toBe(true);
        const add = document.querySelector('.qa-tab-add');
        expect(tabBar.nextElementSibling).toBe(add);
        expect(add.getAttribute('aria-label')).toBe('Add page');
        expect(add.textContent).toBe('Add page');
      });

      it('adds a page beside the ones that hold something', async () => {
        setPages([{ id: 'default', name: 'Home', entityIds: ['light.desk'] }]);
        ui.renderActiveTab();

        document.querySelector('.qa-tab-add').click();
        const modal = document.getElementById('add-page-modal');
        expect(modal.querySelector('h2').textContent).toBe('Add page');
        // The ordinary dialog: likely names, and an empty page unless a room is chosen.
        expect(modal.querySelectorAll('.qa-add-chip')).toHaveLength(6);
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await flush();

        expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual(['Home', 'Bedroom']);
        expect(state.CONFIG.activeTabId).toBe(state.CONFIG.customTabs[1].id);
        expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
      });

      it('fills the only page while that page is empty, as the first page of the home', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        ui.renderActiveTab();
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve({
            success: true,
            result: {
              get_states: [
                { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk' } },
              ],
              'config/area_registry/list': [],
              'config/entity_registry/list': [],
              'config/device_registry/list': [],
            }[type],
          })
        );

        document.querySelector('.qa-tab-add').click();
        await flush();
        document.querySelector('#add-page-save-btn').click();
        await flush();

        // The Starter, which fills the page on screen: a second page beside an empty first one
        // would leave the empty one in front.
        expect(state.CONFIG.customTabs).toEqual([
          { id: 'default', name: 'My entities', entityIds: ['light.desk'] },
        ]);
        expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
      });

      const oneLampHome = () =>
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve({
            success: true,
            result: {
              get_states: [
                { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk' } },
              ],
              'config/area_registry/list': [],
              'config/entity_registry/list': [],
              'config/device_registry/list': [],
            }[type],
          })
        );

      const withRightNowPage = () => {
        state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, rightNowPage: true } });
        // Saves answer with the main process's config: it has the page on too.
        defaultUpdateConfigImplementation(state.CONFIG);
      };

      it('shows the page it filled when it was pressed on the Right now page', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        withRightNowPage();
        ui.renderActiveTab();
        oneLampHome();
        tabBar.querySelector('.quick-access-tab-link[data-tab="right-now"]').click();
        await flush();
        expect(ui.isRightNowPageShowing()).toBe(true);

        document.querySelector('.qa-tab-add').click();
        await flush();
        document.querySelector('#add-page-save-btn').click();
        await flush();

        // The page is filled under the id it had, so nothing else says to leave Right now.
        expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.desk']);
        expect(ui.isRightNowPageShowing()).toBe(false);
        expect(
          tabBar
            .querySelector('.quick-access-tab-link[data-tab="default"]')
            .getAttribute('aria-selected')
        ).toBe('true');
      });

      it('opens the ordinary dialog without a connection, where the Starter could only wait', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        ui.renderActiveTab();
        require('../../src/websocket.js').isConnected.mockReturnValue(false);

        document.querySelector('.qa-tab-add').click();
        const modal = document.getElementById('add-page-modal');

        // Likely names at once and a Save that works: a page can be added with nothing loaded.
        expect(modal.querySelectorAll('.qa-add-chip')).toHaveLength(6);
        expect(modal.querySelector('#add-page-save-btn').disabled).toBe(false);
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await flush();
        expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual(['Home', 'Bedroom']);
      });

      it('puts the keyboard on the page it filled, not back on Add page', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        withRightNowPage();
        ui.renderActiveTab();
        oneLampHome();
        // As the empty dashboard's own button does: a launcher that is gone once the page fills.
        const launcher = document.body.appendChild(document.createElement('button'));
        launcher.focus();
        ui.showAddPageModal({ starter: true });
        await flush();
        launcher.remove();
        document.querySelector('#add-page-save-btn').click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 350));

        expect(document.querySelector('.qa-tab-add')).not.toBeNull();
        expect(document.activeElement).not.toBe(document.querySelector('.qa-tab-add'));
        expect(document.activeElement.closest('.quick-access-tab')?.dataset.tab).toBe('default');
      });

      it('still adds an empty page beside an empty one while reorganizing', async () => {
        setPages([{ id: 'default', name: 'Home', entityIds: [] }]);
        ui.toggleReorganizeMode();

        document.querySelector('.qa-tab-add').click();
        const modal = document.getElementById('add-page-modal');
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await flush();

        expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual(['Home', 'Bedroom']);
      });
    });

    it('always shows the bar with an add-page control in reorganize mode', () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      // Entering reorganize mode alone must reveal the page bar (no extra render).
      ui.toggleReorganizeMode();

      expect(tabBar.classList.contains('hidden')).toBe(false);
      expect(tabBar.classList.contains('reorganize')).toBe(true);
      expect(document.querySelector('.qa-tab-add')).not.toBeNull();

      // Active page exposes rename; delete is hidden while only one page exists.
      const activeTab = tabBar.querySelector('.quick-access-tab.active');
      expect(activeTab).not.toBeNull();
      expect(activeTab.querySelector('.qa-tab-rename')).not.toBeNull();
      expect(activeTab.querySelector('.qa-tab-delete')).toBeNull();
    });

    it('exposes a delete control on the active page when multiple pages exist', () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'bedroom'
      );
      ui.toggleReorganizeMode();

      const activeTab = tabBar.querySelector('.quick-access-tab.active');
      expect(activeTab.dataset.tab).toBe('bedroom');
      expect(activeTab.querySelector('.qa-tab-delete')).not.toBeNull();
      // Inactive pages carry no per-page controls.
      const inactive = tabBar.querySelector('.quick-access-tab:not(.active)');
      expect(inactive.querySelector('.qa-tab-rename')).toBeNull();
    });

    describe('moving pages in reorganize mode', () => {
      const threePages = [
        { id: 'a', name: 'A', entityIds: [] },
        { id: 'b', name: 'B', entityIds: [] },
        { id: 'c', name: 'C', entityIds: [] },
      ];
      const order = () => state.CONFIG.customTabs.map((tab) => tab.id);
      const pageSortable = () => {
        const Sortable = require('sortablejs');
        const call = [...Sortable.create.mock.calls]
          .reverse()
          .find(([element]) => element.classList.contains('quick-access-tab-scroll'));
        return call && { element: call[0], options: call[1] };
      };
      const altArrow = (target, key) =>
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true })
        );

      beforeEach(() => {
        window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        require('sortablejs').create.mockClear();
      });

      it('makes the page tabs draggable only while reorganizing', () => {
        setPages(threePages, 'b');
        ui.renderActiveTab();
        expect(pageSortable()).toBeUndefined();

        ui.toggleReorganizeMode();
        const sortable = pageSortable();
        expect(sortable.options).toEqual(
          expect.objectContaining({ draggable: '.quick-access-tab', direction: 'horizontal' })
        );
        // The edit buttons and the rename field are not drag handles.
        expect(sortable.options.filter).toContain('.qa-tab-btn');
        expect(sortable.options.filter).toContain('.qa-tab-rename-input');
        const instance = require('sortablejs').create.mock.results.find(
          (result, index) => require('sortablejs').create.mock.calls[index][0] === sortable.element
        ).value;

        ui.toggleReorganizeMode();
        expect(instance.destroy).toHaveBeenCalled();
      });

      it('saves the order a drag leaves and keeps the page on screen', async () => {
        setPages(threePages, 'b');
        ui.toggleReorganizeMode();
        const tabC = tabBar.querySelector('.quick-access-tab[data-tab="c"]');
        pageSortable().options.onEnd({ item: tabC, oldDraggableIndex: 2, newDraggableIndex: 0 });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(order()).toEqual(['c', 'a', 'b']);
        expect(state.CONFIG.activeTabId).toBe('b');
        expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({ customTabs: state.CONFIG.customTabs })
        );
        expect(
          [...tabBar.querySelectorAll('.quick-access-tab-link')].map((tab) => tab.dataset.tab)
        ).toEqual(['c', 'a', 'b']);
        expect(document.getElementById('quick-access-announcer').textContent).toBe(
          'Moved to position 1 of 3'
        );
      });

      it('saves nothing when a drag ends where it started', () => {
        setPages(threePages, 'b');
        ui.toggleReorganizeMode();
        window.electronAPI.updateConfig.mockClear();
        const tabB = tabBar.querySelector('.quick-access-tab[data-tab="b"]');
        pageSortable().options.onEnd({ item: tabB, oldDraggableIndex: 1, newDraggableIndex: 1 });
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });

      it('moves the focused page one place with Alt and the arrow keys, keeping focus', async () => {
        setPages(threePages, 'b');
        ui.toggleReorganizeMode();
        const link = tabBar.querySelector('.quick-access-tab-link[data-tab="a"]');
        link.focus();
        altArrow(link, 'ArrowRight');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(order()).toEqual(['b', 'a', 'c']);
        expect(document.activeElement.dataset.tab).toBe('a');

        // From the page's own edit buttons too, and not past the first place.
        setPages(threePages, 'b');
        ui.renderActiveTab();
        const rename = tabBar.querySelector('.quick-access-tab[data-tab="b"] .qa-tab-rename');
        altArrow(rename, 'ArrowLeft');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(order()).toEqual(['b', 'a', 'c']);
        window.electronAPI.updateConfig.mockClear();
        altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="b"]'), 'ArrowLeft');
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });

      it('follows the text direction: Alt+Left moves a page later right to left', async () => {
        setPages(threePages, 'b');
        document.documentElement.dir = 'rtl';
        try {
          ui.toggleReorganizeMode();
          altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="a"]'), 'ArrowLeft');
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(order()).toEqual(['b', 'a', 'c']);
        } finally {
          document.documentElement.dir = '';
        }
      });

      it('leaves Alt and the arrow keys alone outside reorganize mode', () => {
        setPages(threePages, 'b');
        ui.renderActiveTab();
        window.electronAPI.updateConfig.mockClear();
        altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="a"]'), 'ArrowRight');
        expect(order()).toEqual(['a', 'b', 'c']);
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });
    });

    describe('moving a tile to another page', () => {
      const pagesWithTiles = () => [
        { id: 'a', name: 'A', entityIds: ['light.living_room', 'light.bedroom'] },
        { id: 'b', name: 'Bedroom', entityIds: ['switch.bedroom'] },
      ];
      const tile = (entityId) =>
        document.querySelector(`#quick-controls [data-entity-id="${entityId}"]`);
      const tileSortable = () => {
        const Sortable = require('sortablejs');
        return [...Sortable.create.mock.calls]
          .reverse()
          .find(([element]) => element.id === 'quick-controls')[1];
      };
      const settle = async () => {
        for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      let elementFromPoint;

      beforeEach(() => {
        window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        state.setStates({
          'light.living_room': sampleStates['light.living_room'],
          'light.bedroom': sampleStates['light.bedroom'],
          'switch.bedroom': sampleStates['switch.bedroom'],
        });
        setPages(pagesWithTiles(), 'a');
        elementFromPoint = document.elementFromPoint;
        document.elementFromPoint = jest.fn(() => null);
        dialogs.showToast.mockClear();
      });

      afterEach(() => {
        document.elementFromPoint = elementFromPoint;
        ui.exitReorganizeMode();
      });

      it('moves a tile dropped on another page tab there, staying on this page', async () => {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const target = tabBar.querySelector('.quick-access-tab-link[data-tab="b"]');
        document.elementFromPoint.mockImplementation(() => target);

        const options = tileSortable();
        options.onStart();
        document.dispatchEvent(
          new MouseEvent('dragover', { clientX: 40, clientY: 10, bubbles: true, cancelable: true })
        );
        const tab = target.closest('.quick-access-tab');
        expect(tab.classList.contains('tile-drop-target')).toBe(true);
        options.onEnd({ item: tile('light.living_room'), originalEvent: {} });
        await settle();

        expect(tab.classList.contains('tile-drop-target')).toBe(false);
        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([
          ['light.bedroom'],
          ['switch.bedroom', 'light.living_room'],
        ]);
        expect(state.CONFIG.activeTabId).toBe('a');
        expect(tile('light.living_room')).toBeNull();
        expect(dialogs.showToast).toHaveBeenCalledWith('Moved to Bedroom', 'success', 1600);
      });

      it("saves the order as usual when the drop is on this page's own tab or no tab", async () => {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const own = tabBar.querySelector('.quick-access-tab-link[data-tab="a"]');
        document.elementFromPoint.mockImplementation(() => own);
        const options = tileSortable();
        options.onStart();
        document.dispatchEvent(
          new MouseEvent('dragover', { clientX: 5, clientY: 5, bubbles: true, cancelable: true })
        );
        expect(tabBar.querySelector('.tile-drop-target')).toBeNull();
        const grid = document.getElementById('quick-controls');
        grid.insertBefore(tile('light.bedroom'), tile('light.living_room'));
        options.onEnd({ item: tile('light.bedroom'), originalEvent: {} });
        await settle();

        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([
          ['light.bedroom', 'light.living_room'],
          ['switch.bedroom'],
        ]);
        expect(dialogs.showToast).not.toHaveBeenCalledWith(
          expect.stringContaining('Moved to'),
          expect.anything(),
          expect.anything()
        );
      });

      it('finds the tab under a touch drag that ends there', async () => {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const target = tabBar.querySelector('.quick-access-tab-link[data-tab="b"]');
        document.elementFromPoint.mockImplementation((x) => (x === 70 ? target : null));
        const options = tileSortable();
        options.onStart();
        options.onEnd({
          item: tile('light.bedroom'),
          originalEvent: { changedTouches: [{ clientX: 70, clientY: 12 }] },
        });
        await settle();
        expect(state.CONFIG.customTabs[1].entityIds).toEqual(['switch.bedroom', 'light.bedroom']);
      });

      it("offers the other pages in the tile's menu, and moves the tile to the one chosen", async () => {
        ui.renderActiveTab();
        tile('light.bedroom').dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        );
        expect(window.electronAPI.showEntityTileMenu).toHaveBeenLastCalledWith(
          'light.bedroom',
          expect.anything(),
          [{ id: 'b', name: 'Bedroom' }]
        );

        await ui.moveQuickAccessTileToPage('light.bedroom', 'b');
        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([
          ['light.living_room'],
          ['switch.bedroom', 'light.bedroom'],
        ]);
        expect(dialogs.showToast).toHaveBeenCalledWith('Moved to Bedroom', 'success', 1600);
      });

      it('offers no pages, and moves nothing, with only one page', async () => {
        setPages([pagesWithTiles()[0]], 'a');
        ui.renderActiveTab();
        tile('light.bedroom').dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        );
        expect(window.electronAPI.showEntityTileMenu).toHaveBeenLastCalledWith(
          'light.bedroom',
          expect.anything(),
          []
        );
        window.electronAPI.updateConfig.mockClear();
        expect(await ui.moveQuickAccessTileToPage('light.bedroom', 'nowhere')).toBeNull();
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });
    });

    it('duplicates the active page, saves it, and focuses the new page', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      setPages([{ id: 'home', name: 'Home', entityIds: ['light.living_room'] }]);
      state.setConfig({ ...state.CONFIG, favoriteEntities: ['light.living_room'] });
      ui.toggleReorganizeMode();
      const button = tabBar.querySelector('.qa-tab-duplicate');
      expect(button.getAttribute('aria-label')).toBe('Duplicate page');
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(state.CONFIG.customTabs).toHaveLength(2);
      expect(state.CONFIG.customTabs[1].name).toBe('Home copy');
      expect(state.CONFIG.customTabs[1].entityIds).toEqual(['light.living_room']);
      expect(document.activeElement.dataset.tab).toBe(state.CONFIG.customTabs[1].id);
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({ customTabs: state.CONFIG.customTabs })
      );
    });

    it('tells the companion when a page is duplicated', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      setPages([{ id: 'home', name: 'Home', entityIds: ['light.living_room'] }]);
      state.setConfig({ ...state.CONFIG, favoriteEntities: ['light.living_room'] });
      const changed = jest.fn();
      window.addEventListener('desktop-companion-page-changed', changed);
      try {
        ui.toggleReorganizeMode();
        tabBar.querySelector('.qa-tab-duplicate').click();
        for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(changed).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener('desktop-companion-page-changed', changed);
      }
    });

    it('removes a tile from a duplicated page only, leaving the original untouched', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });
      state.setConfig({
        ...state.CONFIG,
        customTabs: [
          { id: 'home', name: 'Home', entityIds: ['light.bedroom'] },
          { id: 'copy', name: 'Home copy', entityIds: ['light.bedroom'] },
        ],
        activeTabId: 'copy',
        favoriteEntities: ['light.bedroom'],
        tileSpans: { 'light.bedroom': { cols: 2 } },
        quickAccessTileOptions: { 'light.bedroom': { valueSize: 'large' } },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(true);
      document
        .querySelector('#quick-controls [data-entity-id="light.bedroom"] .remove-btn')
        .click();
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customTabs.find((page) => page.id === 'copy').entityIds).toEqual([]);
      expect(state.CONFIG.customTabs.find((page) => page.id === 'home').entityIds).toEqual([
        'light.bedroom',
      ]);
      expect(state.CONFIG.favoriteEntities).toEqual(['light.bedroom']);
      expect(state.CONFIG.tileSpans).toEqual({ 'light.bedroom': { cols: 2 } });
      expect(state.CONFIG.quickAccessTileOptions).toEqual({
        'light.bedroom': { valueSize: 'large' },
      });
    });

    it('asks to delete the page and its tiles, not just "its entities"', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'bedroom'
      );
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(false);

      tabBar.querySelector('.qa-tab-delete').click();
      await Promise.resolve();

      expect(dialogs.showConfirm).toHaveBeenLastCalledWith(
        'Delete page',
        'Delete “Bedroom” and its tiles?',
        expect.objectContaining({ confirmText: 'Delete' })
      );
    });

    it('says a removed tile leaves its page, in the confirmation and the toast', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });
      state.setConfig({
        ...state.CONFIG,
        customTabs: [
          { id: 'home', name: 'Home', entityIds: ['light.bedroom'] },
          { id: 'night', name: 'Night', entityIds: ['light.bedroom'] },
        ],
        activeTabId: 'night',
        favoriteEntities: ['light.bedroom'],
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(true);
      dialogs.showToast.mockClear();

      document
        .querySelector('#quick-controls [data-entity-id="light.bedroom"] .remove-btn')
        .click();
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const [, message] = dialogs.showConfirm.mock.calls.at(-1);
      expect(message).toMatch(/^Remove “.+” from “Night”\?$/);
      expect(dialogs.showToast).toHaveBeenCalledWith('Removed from “Night”', 'success', 2000);
    });

    it('moves focus to the page now shown after deleting a page', async () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'bedroom'
      );
      ui.toggleReorganizeMode();
      // Like the real confirmation, it is still animating out, with focus on its Delete button.
      const confirmation = document.createElement('div');
      confirmation.className = 'modal modal-closing';
      confirmation.innerHTML = '<button>Delete</button>';
      dialogs.showConfirm.mockImplementationOnce(async () => {
        document.body.appendChild(confirmation);
        confirmation.querySelector('button').focus();
        return true;
      });
      const deleteButton = tabBar.querySelector('.qa-tab-delete');
      deleteButton.focus();
      deleteButton.click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customTabs.map((page) => page.id)).toEqual(['default']);
      expect(document.activeElement).toBe(
        tabBar.querySelector('.quick-access-tab-link[data-tab="default"]')
      );
      confirmation.remove();
    });

    it('removes the graph cloned onto a duplicated page when that page is deleted', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      const graph = { id: 'graph:temps', name: 'Temps', span: 3, entityIds: ['sensor.indoor'] };
      setPages(
        [
          { id: 'home', name: 'Home', entityIds: ['graph:temps'] },
          { id: 'copy', name: 'Home copy', entityIds: ['graph:temps-copy'] },
        ],
        'copy'
      );
      const before = {
        ...state.CONFIG,
        comparisonGraphs: [graph, { ...graph, id: 'graph:temps-copy' }],
      };
      state.setConfig(before);
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(true);
      tabBar.querySelector('.qa-tab-delete').click();
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customTabs.map((page) => page.id)).toEqual(['home']);
      expect(state.CONFIG.comparisonGraphs.map((entry) => entry.id)).toEqual(['graph:temps']);
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({ comparisonGraphs: [graph] })
      );
      // Undo reads the saved layout, which still holds the deleted page and its graph.
      const { readDashboardHistory } = require('../../src/dashboard-history.js');
      const [saved] = readDashboardHistory(state.CONFIG);
      expect(saved.layout.customTabs.map((page) => page.id)).toEqual(['home', 'copy']);
      expect(saved.layout.comparisonGraphs.map((entry) => entry.id)).toEqual([
        'graph:temps',
        'graph:temps-copy',
      ]);
    });

    it('keeps one restore point for pages deleted in a row, and an Undo step for each', async () => {
      const { readDashboardHistory, readRestorePoints } = require('../../src/dashboard-history.js');
      const { toStoredPages } = require('../../src/page-names.cjs');
      // Edits less than 30 s apart share a restore point. Only Date is faked.
      jest.useFakeTimers({
        now: new Date('2030-01-01T10:00:00Z'),
        doNotFake: [
          'nextTick',
          'setImmediate',
          'clearImmediate',
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'queueMicrotask',
          'requestAnimationFrame',
          'cancelAnimationFrame',
          'requestIdleCallback',
          'cancelIdleCallback',
          'performance',
          'hrtime',
        ],
      });
      try {
        // An earlier test's last edit still waits to become a restore point. Let it settle, as
        // closing the app does, before starting from an empty list.
        window.dispatchEvent(new Event('pagehide'));
        localStorage.clear();
        // As the main process does, the save comes back with an unnamed page stored unnamed.
        window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
          homeAssistant: {},
          ...state.CONFIG,
          ...patch,
          ...(patch.customTabs ? { customTabs: toStoredPages(patch.customTabs) } : {}),
        }));
        setPages([
          { id: 'default', name: 'All', nameIsDefault: true, entityIds: [] },
          { id: 'kitchen', name: 'Kitchen', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
          { id: 'office', name: 'Office', entityIds: [] },
        ]);
        ui.toggleReorganizeMode();
        const deletePage = async (id, seconds) => {
          jest.setSystemTime(Date.now() + seconds * 1000);
          // Only the page on screen has a Delete button; going to it changes no layout.
          await ui.switchQuickAccessPage(id);
          dialogs.showConfirm.mockResolvedValueOnce(true);
          tabBar.querySelector(`.quick-access-tab[data-tab="${id}"] .qa-tab-delete`).click();
          for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
          await new Promise((resolve) => setTimeout(resolve, 0));
        };
        const ids = (entries) =>
          entries.map((entry) => entry.layout.customTabs.map((page) => page.id).join('+'));

        await deletePage('office', 0);
        await deletePage('bedroom', 5);
        expect(state.CONFIG.customTabs.map((page) => page.id)).toEqual(['default', 'kitchen']);
        expect(ids(readDashboardHistory(state.CONFIG))).toEqual([
          'default+kitchen+bedroom',
          'default+kitchen+bedroom+office',
        ]);
        expect(ids(readRestorePoints(state.CONFIG))).toEqual(['default+kitchen+bedroom+office']);

        await deletePage('kitchen', 30);
        expect(ids(readRestorePoints(state.CONFIG))).toEqual([
          'default+kitchen',
          'default+kitchen+bedroom+office',
        ]);
      } finally {
        localStorage.clear();
        jest.useRealTimers();
      }
    });

    it('opens a themed add-page modal and creates a page from a preset chip', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();

      document.querySelector('.qa-tab-add').click();

      const modal = document.getElementById('add-page-modal');
      expect(modal).not.toBeNull();
      expect(modal.classList.contains('modal')).toBe(true);
      expect(modal.querySelector('.modal-header h2').textContent).toContain('Add page');

      const chipLabels = Array.from(modal.querySelectorAll('.qa-add-chip')).map(
        (c) => c.textContent
      );
      expect(chipLabels).toEqual(expect.arrayContaining(['Living Room', 'Bedroom', 'Kitchen']));

      // Clicking a preset chip fills the name input rather than instantly saving.
      const input = modal.querySelector('#add-page-name');
      Array.from(modal.querySelectorAll('.qa-add-chip'))
        .find((c) => c.textContent === 'Bedroom')
        .click();
      expect(input.value).toBe('Bedroom');
      expect(document.getElementById('add-page-modal')).not.toBeNull();

      // Saving creates the page and closes the modal.
      modal.querySelector('#add-page-save-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.getElementById('add-page-modal')).toBeNull();
      expect((state.CONFIG.customTabs || []).map((p) => p.name)).toContain('Bedroom');
    });

    it('persists only Quick Access fields and applies unrelated authoritative changes', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      const before = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockImplementationOnce((patch) =>
        Promise.resolve({
          ...before,
          ...patch,
          opacity: 0.71,
          profileSync: {
            ...before.profileSync,
            lastSyncStatus: 'success',
          },
        })
      );

      document.querySelector('.qa-tab-add').click();
      const modal = document.getElementById('add-page-modal');
      modal.querySelector('#add-page-name').value = 'Bedroom';
      modal.querySelector('#add-page-save-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
      const patch = mockElectronAPI.updateConfig.mock.calls[0][0];
      expect(Object.keys(patch).sort()).toEqual([
        'activeTabId',
        'comparisonGraphs',
        'customTabs',
        'favoriteEntities',
        'rightNowPageAfter',
      ]);
      expect(patch.homeAssistant).toBeUndefined();
      expect(patch.ui).toBeUndefined();
      expect(state.CONFIG.customTabs.map((page) => page.name)).toContain('Bedroom');
      expect(state.CONFIG.opacity).toBe(0.71);
      expect(state.CONFIG.profileSync.lastSyncStatus).toBe('success');
      expect(tabBar.querySelectorAll('.quick-access-tab')).toHaveLength(2);
      expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
    });

    it('rolls page state and tabs back to the authoritative config after rejection', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      const authoritativeBefore = {
        ...JSON.parse(JSON.stringify(state.CONFIG)),
        opacity: 0.69,
      };
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'profile changed elsewhere',
        config: authoritativeBefore,
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        document.querySelector('.qa-tab-add').click();
        const modal = document.getElementById('add-page-modal');
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await Promise.resolve();
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        consoleError.mockRestore();
      }

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
      expect(Object.keys(mockElectronAPI.updateConfig.mock.calls[0][0]).sort()).toEqual([
        'activeTabId',
        'comparisonGraphs',
        'customTabs',
        'favoriteEntities',
        'rightNowPageAfter',
      ]);
      expect(state.CONFIG.customTabs).toEqual([{ id: 'default', name: 'All', entityIds: [] }]);
      expect(state.CONFIG.opacity).toBe(0.69);
      expect(tabBar.querySelectorAll('.quick-access-tab')).toHaveLength(1);
      expect(tabBar.querySelector('.quick-access-tab-link').textContent).toBe('All');
      const retainedModal = document.getElementById('add-page-modal');
      expect(retainedModal).not.toBeNull();
      expect(retainedModal.querySelector('#add-page-name').value).toBe('Bedroom');
      expect(retainedModal.querySelector('#add-page-save-btn').disabled).toBe(false);
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('profile changed elsewhere'),
        'error',
        4000
      );
      expect(dialogs.showToast.mock.calls.some((call) => call[1] === 'success')).toBe(false);
    });

    it('sends complete Quick Access slices so a later write can carry an earlier optimistic edit', async () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'default'
      );
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      let rejectFirst;
      let resolveSecond;
      const firstWrite = new Promise((_resolve, reject) => {
        rejectFirst = reject;
      });
      const secondWrite = new Promise((resolve) => {
        resolveSecond = resolve;
      });
      mockElectronAPI.updateConfig
        .mockImplementationOnce(() => firstWrite)
        .mockImplementationOnce(() => secondWrite);
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        tabBar.querySelector('.quick-access-tab.active .qa-tab-rename').click();
        const renameInput = tabBar.querySelector('.qa-tab-rename-input');
        renameInput.value = 'Whole Home';
        renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        tabBar.querySelector('.quick-access-tab-link[data-tab="bedroom"]').click();

        expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(2);
        mockElectronAPI.updateConfig.mock.calls.forEach(([patch]) => {
          expect(Object.keys(patch).sort()).toEqual([
            'activeTabId',
            'comparisonGraphs',
            'customTabs',
            'favoriteEntities',
            'rightNowPageAfter',
          ]);
        });
        const secondPatch = mockElectronAPI.updateConfig.mock.calls[1][0];
        expect(secondPatch.customTabs[0].name).toBe('Whole Home');
        expect(secondPatch.activeTabId).toBe('bedroom');

        rejectFirst(new Error('first write failed'));
        await Promise.resolve();
        resolveSecond({
          ...authoritativeBefore,
          ...secondPatch,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        consoleError.mockRestore();
      }

      expect(state.CONFIG.customTabs[0].name).toBe('Whole Home');
      expect(state.CONFIG.activeTabId).toBe('bedroom');
    });

    it('rolls overlapping failed Quick Access writes back to the pre-batch baseline', async () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'default'
      );
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      let rejectFirst;
      let rejectSecond;
      mockElectronAPI.updateConfig
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectFirst = reject;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectSecond = reject;
            })
        );
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        tabBar.querySelector('.quick-access-tab.active .qa-tab-rename').click();
        const renameInput = tabBar.querySelector('.qa-tab-rename-input');
        renameInput.value = 'Whole Home';
        renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        tabBar.querySelector('.quick-access-tab-link[data-tab="bedroom"]').click();

        rejectFirst(new Error('first write failed'));
        await Promise.resolve();
        rejectSecond(new Error('second write failed'));
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        consoleError.mockRestore();
      }

      expect(state.CONFIG.customTabs[0].name).toBe('All');
      expect(state.CONFIG.activeTabId).toBe('default');
      expect(tabBar.querySelector('.quick-access-tab-link.active').dataset.tab).toBe('default');
    });

    it('rolls an optimistic comparison graph addition back after rejection', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      mockElectronAPI.updateConfig.mockClear();

      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'graph write failed',
        config: authoritativeBefore,
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        await ui.addComparisonGraphTile();
      } finally {
        consoleError.mockRestore();
      }

      const patch = mockElectronAPI.updateConfig.mock.calls[0][0];
      expect(patch.comparisonGraphs).toHaveLength(1);
      expect(
        Object.keys(patch).every((key) =>
          [
            'activeTabId',
            'comparisonGraphs',
            'customTabs',
            'favoriteEntities',
            'rightNowPageAfter',
          ].includes(key)
        )
      ).toBe(true);
      expect(patch.homeAssistant).toBeUndefined();
      expect(patch.ui).toBeUndefined();
      expect(state.CONFIG.comparisonGraphs).toEqual([]);
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
      expect(document.querySelector('.comparison-graph-tile')).toBeNull();
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('graph write failed'),
        'error',
        4000
      );
    });

    it('lifts a showing error toast above the Done and Delete footer the editor adds after it opens', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="toast-container"><div class="toast error">Could not save</div></div>'
      );
      const container = document.getElementById('toast-container');
      // jsdom has no layout: put the footer where the editor puts it, along the window's bottom
      // edge, and the toast where the stack rests, 20px above it, over the footer.
      const isFooter = (element) => element.classList.contains('modal-footer');
      const clientRects = jest
        .spyOn(Element.prototype, 'getClientRects')
        .mockImplementation(function () {
          return isFooter(this) ? [{}] : [];
        });
      const boundingRect = jest
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(function () {
          let top = 0;
          if (isFooter(this)) top = window.innerHeight - 60;
          else if (this === container) top = window.innerHeight - 60;
          return { top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40 };
        });

      try {
        await ui.addComparisonGraphTile();
        expect(document.querySelector('.comparison-graph-modal-footer')).not.toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The editor was open and empty when it was first docked against; the footer came after.
        expect(container.style.bottom).toBe('68px');
      } finally {
        clientRects.mockRestore();
        boundingRect.mockRestore();
      }
    });

    it('unregisters a comparison graph editor that closes after its graph is deleted', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      expect(modal).not.toBeNull();

      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('.comparison-graph-modal-footer button').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();

      // A connection change closes open detail dialogs; the deleted editor must not be among them.
      const closeDialog = jest.spyOn(dialogs, 'closeDialog');
      ui.ensureEntityCacheScope({ force: true });
      expect(closeDialog).not.toHaveBeenCalledWith(modal, expect.anything());
      closeDialog.mockRestore();
    });

    describe("the comparison graph editor's guidance", () => {
      const sensors = (count) =>
        Object.fromEntries(
          Array.from({ length: count }, (_value, index) => {
            const id = `sensor.room_${index}`;
            return [
              id,
              {
                entity_id: id,
                state: String(20 + index),
                attributes: { friendly_name: `Room ${index}`, unit_of_measurement: '°C' },
              },
            ];
          })
        );
      const openEditor = async (homeSensors) => {
        setPages([{ id: 'default', name: 'All', entityIds: [] }]);
        state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
        state.setStates(homeSensors);
        ui.renderActiveTab();
        await ui.addComparisonGraphTile();
        await new Promise((resolve) => setTimeout(resolve, 0));
        const modal = document.querySelector('.comparison-graph-modal');
        return {
          modal,
          hint: modal.querySelector('.comparison-graph-hint'),
          search: modal.querySelector('input[type="text"][aria-label]'),
          list: modal.querySelector('.entity-selector-list'),
        };
      };
      const addButtons = (list) => [...list.querySelectorAll('.entity-selector-btn.add')];

      afterEach(() => {
        document.querySelector('.comparison-graph-modal .close-btn')?.click();
      });

      it('opens on the Graph name field, not on Close', async () => {
        const { modal } = await openEditor(sensors(3));

        expect(document.activeElement).toBe(
          modal.querySelector('input[id^="comparison-graph-name-"]')
        );
      });

      it('says how many sensors are chosen and what the limit is, not "3 of 7"', async () => {
        const { hint, list } = await openEditor(sensors(10));
        expect(hint.textContent).toBe('Up to 7 sensors. Selected: 0.');

        addButtons(list)[0].click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(hint.textContent).toBe('Up to 7 sensors. Selected: 1.');
      });

      it('writes the counts and the width choices in the digits of the language', async () => {
        const i18n = require('../../src/i18n.js');
        // An Arabic interface on a computer set to Egypt writes Arabic-Indic digits.
        i18n.setLocaleBootstrap({ systemLocale: 'ar-EG', activeLocale: 'ar', messages: {} });
        try {
          const { modal, hint } = await openEditor(sensors(3));
          expect(hint.textContent).toBe('Up to ٧ sensors. Selected: ٠.');
          const widths = [...modal.querySelectorAll('option')]
            .map((option) => option.textContent)
            .filter((text) => text.endsWith('tiles wide'));
          expect(widths.length).toBeGreaterThan(0);
          for (const text of widths) expect(text).toMatch(/^[٠-٩]+ tiles wide$/);
        } finally {
          i18n.setLocaleBootstrap({ systemLocale: '', activeLocale: 'en', messages: {} });
        }
      });

      it('lists mixed units with the comma of the language', async () => {
        const i18n = require('../../src/i18n.js');
        const home = {
          ...sensors(1),
          'sensor.humidity': {
            entity_id: 'sensor.humidity',
            state: '40',
            attributes: { friendly_name: 'Humidity', unit_of_measurement: '%' },
          },
        };
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: {} });
        try {
          const { modal, list } = await openEditor(home);
          for (let added = 0; added < 2; added += 1) {
            addButtons(list)[0].click();
            await new Promise((resolve) => setTimeout(resolve, 0));
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          const warning = modal.querySelector('.comparison-graph-warning');
          expect(warning.hidden).toBe(false);
          expect(warning.textContent).toMatch(/^Mixed units \((°C، %|%، °C)\)/);
        } finally {
          i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        }
      });

      it('says why every Add is disabled once the limit is reached', async () => {
        const home = sensors(10);
        const { hint, list } = await openEditor(home);
        state.setConfig({
          ...state.CONFIG,
          comparisonGraphs: [
            {
              ...state.CONFIG.comparisonGraphs[0],
              entityIds: Object.keys(home).slice(0, 7),
            },
          ],
        });
        // The editor redraws its list on a keystroke in the search field, from the stored graph.
        const search = document.querySelector('.comparison-graph-modal input[aria-label]');
        search.value = 'room';
        search.dispatchEvent(new Event('input', { bubbles: true }));

        expect(hint.textContent).toBe('Maximum reached. Remove a sensor to add another.');
        expect(addButtons(list).length).toBeGreaterThan(0);
        expect(addButtons(list).every((button) => button.disabled)).toBe(true);
      });

      it('says that nothing matches a search, not that the home has no sensors', async () => {
        const { search, list } = await openEditor(sensors(4));

        search.value = 'garage';
        search.dispatchEvent(new Event('input', { bubbles: true }));

        expect(list.textContent).toBe('No sensors match “garage”');
      });

      it('still says there are no numeric sensors in a home that has none', async () => {
        const { list } = await openEditor({
          'light.lamp': { entity_id: 'light.lamp', state: 'on', attributes: {} },
        });

        expect(list.textContent).toBe('No numeric sensors found');
      });

      it('gives the count line room above the search field', async () => {
        const { hint } = await openEditor(sensors(2));

        expect(hint.classList.contains('comparison-graph-hint')).toBe(true);
        expect(hint.classList.contains('form-help')).toBe(true);
      });
    });

    it('limits a comparison graph name like a page name', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();

      const nameInput = document.querySelector('.comparison-graph-modal input.form-control');
      expect(nameInput.maxLength).toBe(40);
    });

    it('names the comparison graph editor fields, the sensor buttons and the graph tile', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      state.setStates({
        'sensor.hall_temp': {
          entity_id: 'sensor.hall_temp',
          state: '19',
          attributes: { friendly_name: 'Hall temp', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();

      const modal = document.querySelector('.comparison-graph-modal');
      const [nameLabel, widthLabel] = modal.querySelectorAll('label');
      const nameInput = modal.querySelector('input.form-control');
      const widthSelect = modal.querySelector('select.form-control');
      expect(nameLabel.htmlFor).toBe(nameInput.id);
      expect(widthLabel.htmlFor).toBe(widthSelect.id);
      expect(nameInput.id).not.toBe('');

      const search = [...modal.querySelectorAll('input')].find((input) => input !== nameInput);
      expect(search.getAttribute('aria-label')).toBe('Search sensors...');
      expect(search.spellcheck).toBe(false);

      const row = modal.querySelector('.entity-item');
      const described = document.getElementById(
        row.querySelector('button').getAttribute('aria-describedby')
      );
      expect(described.textContent).toBe('Hall temp');

      const tile = document.querySelector('.comparison-graph-tile');
      expect(tile.getAttribute('role')).toBe('group');
      expect(tile.getAttribute('aria-label')).toBe(nameInput.value);
    });

    it('shows the kept name again when the graph name is cleared', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();

      const nameInput = document.querySelector('.comparison-graph-modal input.form-control');
      const kept = nameInput.value;
      expect(kept).not.toBe('');
      nameInput.value = '';
      nameInput.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(nameInput.value).toBe(kept);
    });

    it('serializes comparison graph editor mutations while persistence is pending', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      mockElectronAPI.updateConfig.mockClear();

      const beforeAdd = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockImplementationOnce((patch) =>
        Promise.resolve({
          ...beforeAdd,
          ...patch,
        })
      );
      await ui.addComparisonGraphTile();

      const modal = document.querySelector('.comparison-graph-modal');
      expect(modal).not.toBeNull();
      mockElectronAPI.updateConfig.mockClear();
      const beforeEdit = JSON.parse(JSON.stringify(state.CONFIG));
      let resolveEdit;
      let editPatch;
      mockElectronAPI.updateConfig.mockImplementationOnce(
        (patch) =>
          new Promise((resolve) => {
            editPatch = patch;
            resolveEdit = resolve;
          })
      );

      const nameInput = modal.querySelector('input.form-control');
      const widthSelect = modal.querySelector('select.form-control');
      nameInput.value = 'Rooms';
      nameInput.dispatchEvent(new Event('change', { bubbles: true }));

      // Nothing is disabled while the save runs: disabling the focused control drops the keyboard
      // to <body>, and Done or Close would swallow the click that follows the field's change.
      expect(nameInput.disabled).toBe(false);
      expect(widthSelect.disabled).toBe(false);
      expect(modal.querySelector('.comparison-graph-modal-footer button').disabled).toBe(false);
      expect(modal.querySelector('.close-btn').disabled).toBe(false);

      // Closing while it saves waits for the save instead of dropping the click or the Escape.
      modal.querySelector('.close-btn').click();
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(document.querySelector('.comparison-graph-modal')).toBe(modal);

      // A second change while one is saving is ignored, not queued behind it.
      widthSelect.value = '2';
      widthSelect.dispatchEvent(new Event('change', { bubbles: true }));
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);

      resolveEdit({
        ...beforeEdit,
        ...editPatch,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.comparisonGraphs[0].name).toBe('Rooms');
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
    });

    it('closes the graph editor on the first click of Done after renaming, even while the rename saves', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      const beforeEdit = JSON.parse(JSON.stringify(state.CONFIG));
      let resolveEdit;
      let editPatch;
      mockElectronAPI.updateConfig.mockImplementationOnce(
        (patch) =>
          new Promise((resolve) => {
            editPatch = patch;
            resolveEdit = resolve;
          })
      );

      const nameInput = modal.querySelector('input.form-control');
      nameInput.focus();
      nameInput.value = 'Garage';
      // Pressing Done blurs the field, which saves, and then clicks.
      nameInput.dispatchEvent(new Event('change', { bubbles: true }));
      modal.querySelector('.comparison-graph-modal-footer .btn-primary').click();
      expect(document.querySelector('.comparison-graph-modal')).toBe(modal);

      resolveEdit({ ...beforeEdit, ...editPatch });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
      expect(state.CONFIG.comparisonGraphs[0].name).toBe('Garage');
    });

    it('keeps the keyboard on a sensor row while it is added and removed, and the list where it was', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      state.setStates({
        'sensor.hall_temp': {
          entity_id: 'sensor.hall_temp',
          state: '19',
          attributes: { friendly_name: 'Hall temp', unit_of_measurement: '°C' },
        },
        'sensor.attic_temp': {
          entity_id: 'sensor.attic_temp',
          state: '21',
          attributes: { friendly_name: 'Attic temp', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      const rowButton = (entityId) =>
        modal.querySelector(`[data-focus-key="graph-sensor:${entityId}"]`);
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
      // The editor takes its own focus (the name field) as it opens; then the user tabs to a row.
      await settle();
      expect(document.activeElement).toBe(modal.querySelector('input.form-control'));

      const addAttic = rowButton('sensor.attic_temp');
      addAttic.focus();
      addAttic.click();
      await settle();
      // The row moved to the top as a selected sensor; focus moved with it, not to <body>.
      expect(rowButton('sensor.attic_temp').textContent).toBe('Remove');
      expect(document.activeElement).toBe(rowButton('sensor.attic_temp'));

      rowButton('sensor.attic_temp').click();
      await settle();
      expect(rowButton('sensor.attic_temp').textContent).toBe('Add');
      expect(document.activeElement).toBe(rowButton('sensor.attic_temp'));
    });

    it('closes the graph editor on Escape without ending Reorganize mode behind it', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      expect(modal).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.activeElement.dispatchEvent(event);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(event.defaultPrevented).toBe(true);
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
      expect(document.getElementById('quick-controls').classList).toContain('reorganize-mode');
    });

    it('closes the add-page modal when leaving reorganize mode', () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();
      document.querySelector('.qa-tab-add').click();
      expect(document.getElementById('add-page-modal')).not.toBeNull();

      ui.toggleReorganizeMode();
      expect(document.getElementById('add-page-modal')).toBeNull();
    });

    describe('page tab strip', () => {
      const pagesNamed = (count) =>
        Array.from({ length: count }, (_, index) => ({
          id: `p${index + 1}`,
          name: `Page ${index + 1}`,
          entityIds: [],
        }));
      const strip = () => tabBar.querySelector('.quick-access-tab-scroll');
      const links = () => [...tabBar.querySelectorAll('.quick-access-tab-link')];
      const press = (target, key, init = {}) => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        target.dispatchEvent(event);
        return event;
      };
      const settle = async () => {
        for (let tick = 0; tick < 6; tick += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };

      it('is a tab list whose one Tab stop is the active page', () => {
        setPages(pagesNamed(4), 'p3');
        ui.renderActiveTab();

        expect(strip().getAttribute('role')).toBe('tablist');
        expect(strip().getAttribute('aria-label')).toBe('Quick Access views');
        expect(tabBar.getAttribute('role')).toBeNull();
        expect(links().map((link) => link.getAttribute('role'))).toEqual(Array(4).fill('tab'));
        expect(links().map((link) => link.tabIndex)).toEqual([-1, -1, 0, -1]);
        expect(links().map((link) => link.getAttribute('aria-selected'))).toEqual([
          'false',
          'false',
          'true',
          'false',
        ]);
      });

      it('names the grid as the panel of the active tab, and drops that when there are no tabs', () => {
        const grid = document.getElementById('quick-controls');
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        const activeTab = links()[1];
        expect(
          links().every((link) => link.getAttribute('aria-controls') === 'quick-controls')
        ).toBe(true);
        expect(grid.getAttribute('role')).toBe('tabpanel');
        expect(grid.getAttribute('aria-labelledby')).toBe(activeTab.id);
        expect(activeTab.id).toBeTruthy();

        ui.toggleReorganizeMode();
        expect(grid.getAttribute('role')).toBeNull();
        expect(grid.getAttribute('aria-labelledby')).toBeNull();
        ui.toggleReorganizeMode();
        expect(grid.getAttribute('role')).toBe('tabpanel');

        setPages(pagesNamed(1));
        ui.renderActiveTab();
        expect(grid.getAttribute('role')).toBeNull();
      });

      it('moves to the next, previous, first and last page with the arrows, Home and End', async () => {
        setPages(pagesNamed(4), 'p2');
        ui.renderActiveTab();
        links()[1].focus();

        const right = press(links()[1], 'ArrowRight');
        await settle();
        expect(right.defaultPrevented).toBe(true);
        expect(state.CONFIG.activeTabId).toBe('p3');
        // The bar was rebuilt by the switch; focus is on the new active page's button.
        expect(document.activeElement).toBe(links()[2]);
        expect(document.activeElement.classList.contains('active')).toBe(true);

        press(document.activeElement, 'End');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p4');
        press(document.activeElement, 'ArrowRight');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p1');
        press(document.activeElement, 'ArrowLeft');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p4');
        press(document.activeElement, 'Home');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p1');
        expect(document.activeElement.dataset.tab).toBe('p1');
        expect(links().map((link) => link.tabIndex)).toEqual([0, -1, -1, -1]);
      });

      it('swaps the arrows when the text runs right to left', async () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        strip().style.direction = 'rtl';
        links()[1].focus();

        press(links()[1], 'ArrowLeft');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p3');
        press(document.activeElement, 'ArrowRight');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p2');
      });

      it('does not hijack keys with modifiers or arrows aimed at the page buttons', () => {
        setPages(pagesNamed(3), 'p1');
        ui.toggleReorganizeMode();
        const rename = tabBar.querySelector('.qa-tab-rename');
        rename.focus();
        expect(press(rename, 'ArrowRight').defaultPrevented).toBe(false);
        expect(press(links()[0], 'ArrowRight', { shiftKey: true }).defaultPrevented).toBe(false);
        expect(state.CONFIG.activeTabId).toBe('p1');
      });

      it('leaves the arrows alone while the pages are being edited', () => {
        setPages(pagesNamed(3), 'p1');
        ui.toggleReorganizeMode();
        links()[0].focus();

        // The pages are buttons in a group then, each one a Tab stop, so no arrow key is promised.
        expect(press(links()[0], 'ArrowRight').defaultPrevented).toBe(false);
        expect(press(links()[0], 'End').defaultPrevented).toBe(false);
        expect(state.CONFIG.activeTabId).toBe('p1');
      });

      it('keeps keyboard focus on a page button through rebuilds of the bar', () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        links()[2].focus();
        const before = links()[2];

        ui.renderActiveTab();
        ui.renderActiveTab();

        expect(before.isConnected).toBe(false);
        expect(document.activeElement).toBe(links()[2]);
        expect(document.activeElement.dataset.tab).toBe('p3');
      });

      it('does not redraw the pages after a save the host answers with them stored unnamed', async () => {
        // Main stores a page nobody named with an empty name, where the renderer shows it as "All"
        // or "View 2" with a marker. That is the same layout, so the bar stays as it was drawn.
        setPages([
          { id: 'p1', name: '', entityIds: [] },
          { id: 'p2', name: '', entityIds: [] },
        ]);
        ui.renderActiveTab();
        mockElectronAPI.updateConfig.mockImplementationOnce(async (patch) => ({
          ...state.CONFIG,
          ...patch,
          customTabs: patch.customTabs.map(({ nameIsDefault, ...page }) =>
            nameIsDefault ? { ...page, name: '' } : page
          ),
        }));

        links()[1].click();
        const drawn = links()[1];
        await settle();

        expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
        expect(state.CONFIG.activeTabId).toBe('p2');
        expect(drawn.isConnected).toBe(true);
      });

      it('does not steal focus the bar never had', () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        outside.focus();

        ui.renderActiveTab();

        expect(document.activeElement).toBe(outside);
      });

      it('saves nothing and tells nobody when the page already shown is chosen', async () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        const changed = jest.fn();
        window.addEventListener('desktop-companion-page-changed', changed);
        mockElectronAPI.updateConfig.mockClear();
        try {
          links()[1].click();
          await settle();
          expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
          expect(changed).not.toHaveBeenCalled();
          expect(await ui.switchQuickAccessPage('p2')).toEqual(
            expect.objectContaining({ success: true })
          );

          links()[2].click();
          await settle();
          expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
          expect(changed).toHaveBeenCalledTimes(1);
        } finally {
          window.removeEventListener('desktop-companion-page-changed', changed);
        }
      });

      it('gives a long page name an ellipsis box, its own text direction and a tooltip', () => {
        const longName = 'Donaudampfschifffahrtsgesellschaft Kapitänspatent';
        setPages([
          { id: 'a', name: 'Home', entityIds: [] },
          { id: 'b', name: longName, entityIds: [] },
        ]);
        ui.renderActiveTab();

        const [home, long] = links();
        expect(long.title).toBe(longName);
        expect(home.title).toBe('Home');
        expect(long.textContent).toBe(longName);
        const label = long.querySelector('.quick-access-tab-label');
        expect(label.dir).toBe('auto');
        expect(label.textContent).toBe(longName);

        ui.toggleReorganizeMode();
        expect(links()[1].title).toBe(`${longName}\nDouble-click to rename\nDrag to move`);
      });

      describe('with a strip that overflows', () => {
        let scrollTo;
        let scrollLeft;
        const restore = [];

        // jsdom has no layout, so the strip is given one: 300px wide, 1200px of 90px tabs placed
        // 100px apart, scrolled by `scrollLeft`.
        const mockLayout = () => {
          scrollLeft = 0;
          // As a browser keeps the offset between the start and the end of the content.
          const clamp = (value) => Math.max(0, Math.min(value, 900));
          scrollTo = jest.fn(({ left }) => {
            scrollLeft = clamp(left);
          });
          const isStrip = (element) => element.classList?.contains('quick-access-tab-scroll');
          const patch = (name, descriptor) => {
            const original = Object.getOwnPropertyDescriptor(Element.prototype, name);
            Object.defineProperty(Element.prototype, name, { configurable: true, ...descriptor });
            restore.push(() => {
              if (original) Object.defineProperty(Element.prototype, name, original);
              else delete Element.prototype[name];
            });
          };
          const fallback = (name) => Object.getOwnPropertyDescriptor(Element.prototype, name)?.get;
          const clientWidth = fallback('clientWidth');
          const scrollWidth = fallback('scrollWidth');
          const scrollLeftGetter = fallback('scrollLeft');
          patch('clientWidth', {
            get: function get() {
              return isStrip(this) ? 300 : clientWidth?.call(this);
            },
          });
          patch('scrollWidth', {
            get: function get() {
              return isStrip(this) ? 1200 : scrollWidth?.call(this);
            },
          });
          patch('scrollLeft', {
            get: function get() {
              return isStrip(this) ? scrollLeft : scrollLeftGetter?.call(this);
            },
            set: function set(value) {
              if (isStrip(this)) scrollLeft = clamp(value);
            },
          });
          patch('scrollTo', {
            value: function scroll(options) {
              if (isStrip(this)) scrollTo(options);
            },
          });
          const getBoundingClientRect = Element.prototype.getBoundingClientRect;
          patch('getBoundingClientRect', {
            value: function boundingRect() {
              const rect = (left, right) => ({
                left,
                right,
                top: 0,
                bottom: 24,
                width: right - left,
              });
              if (isStrip(this)) return rect(0, 300);
              if (this.classList?.contains('quick-access-tab')) {
                const index = [...this.parentElement.querySelectorAll('.quick-access-tab')].indexOf(
                  this
                );
                return rect(index * 100 - scrollLeft, index * 100 + 90 - scrollLeft);
              }
              return getBoundingClientRect.call(this);
            },
          });
        };

        beforeEach(() => {
          mockLayout();
          setPages(pagesNamed(12), 'p1');
          ui.renderActiveTab();
          scrollTo.mockClear();
        });

        afterEach(() => {
          restore
            .splice(0)
            .reverse()
            .forEach((undo) => undo());
        });

        it('glides the active page into view after a switch, clear of the faded edge', async () => {
          await ui.switchQuickAccessPage('p10');
          // Tab 10 is at 900..990 in a 300px strip: its right edge goes 20px inside the strip's.
          expect(scrollTo).toHaveBeenCalledWith({ left: 710, behavior: 'smooth' });
        });

        it('glides to an earlier page the same way, unless motion is reduced', async () => {
          await ui.switchQuickAccessPage('p10');
          scrollTo.mockClear();
          await ui.switchQuickAccessPage('p2');
          // Tab 2 is at 100..190, and the strip is scrolled to 710.
          expect(scrollTo).toHaveBeenLastCalledWith({ left: 80, behavior: 'smooth' });

          window.matchMedia = jest.fn(() => ({ matches: true }));
          try {
            scrollTo.mockClear();
            await ui.switchQuickAccessPage('p11');
            expect(scrollTo).toHaveBeenLastCalledWith(
              expect.objectContaining({ behavior: 'auto' })
            );
          } finally {
            delete window.matchMedia;
          }
        });

        it('leaves the strip alone when the active page is already in view', async () => {
          scrollTo.mockClear();
          await ui.switchQuickAccessPage('p2');
          expect(scrollTo).not.toHaveBeenCalled();
        });

        it('scrolls to the page that is active when the bar is first drawn', () => {
          // A restart: the saved page is the last, and nothing has been scrolled yet.
          strip().remove();
          scrollLeft = 0;
          setPages(pagesNamed(12), 'p12');
          ui.renderActiveTab();

          // Tab 12 is at 1100..1190; the browser stops at the end, 10px short of the margin.
          expect(scrollTo).toHaveBeenCalledWith({ left: 910, behavior: 'auto' });
        });

        it('keeps where the person scrolled across a rebuild when the active page is in view', async () => {
          await ui.switchQuickAccessPage('p2');
          scrollLeft = 40;
          ui.renderActiveTab();
          expect(scrollLeft).toBe(40);
        });

        it('fades the edges that have pages beyond them', () => {
          const fade = () => strip().dataset.overflow || '';
          ui.renderActiveTab();
          expect(fade()).toBe('right');

          scrollLeft = 400;
          strip().dispatchEvent(new Event('scroll'));
          expect(fade()).toBe('both');

          scrollLeft = 900;
          strip().dispatchEvent(new Event('scroll'));
          expect(fade()).toBe('left');
        });

        it('scrolls sideways with a plain wheel, and lets go at the ends', () => {
          const wheel = (init) => {
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
            strip().dispatchEvent(event);
            return event;
          };

          const down = wheel({ deltaY: 120 });
          expect(down.defaultPrevented).toBe(true);
          expect(scrollLeft).toBe(120);

          const up = wheel({ deltaY: -50 });
          expect(up.defaultPrevented).toBe(true);
          expect(scrollLeft).toBe(70);

          // Already at the start: the wheel goes on to scroll the panel.
          scrollLeft = 0;
          expect(wheel({ deltaY: -50 }).defaultPrevented).toBe(false);
          // At the end the same.
          scrollLeft = 900;
          expect(wheel({ deltaY: 50 }).defaultPrevented).toBe(false);
          expect(scrollLeft).toBe(900);
          // Sideways wheels and swipes are the browser's.
          scrollLeft = 100;
          expect(wheel({ deltaX: 80, deltaY: 10 }).defaultPrevented).toBe(false);
          expect(scrollLeft).toBe(100);
        });
      });

      describe('while reorganizing', () => {
        it('holds buttons, not tabs, and marks the current page', () => {
          setPages(pagesNamed(3), 'p2');
          ui.toggleReorganizeMode();

          expect(strip().getAttribute('role')).toBe('group');
          expect(strip().querySelectorAll('[role="tab"]')).toHaveLength(0);
          expect(links().map((link) => link.getAttribute('aria-current'))).toEqual([
            null,
            'page',
            null,
          ]);
          expect(links().map((link) => link.getAttribute('aria-selected'))).toEqual([
            null,
            null,
            null,
          ]);
          // Without a tab list's arrow keys, Tab has to reach every page, then the active page's
          // own buttons.
          expect(links().map((link) => link.tabIndex)).toEqual([0, 0, 0]);
          expect(
            [...tabBar.querySelectorAll('button')].every((button) => button.tabIndex === 0)
          ).toBe(true);
        });

        it('keeps Add page beside the strip, and the same button between renders', () => {
          setPages(pagesNamed(12), 'p12');
          ui.toggleReorganizeMode();

          const add = document.querySelector('.qa-tab-add');
          expect(add).not.toBeNull();
          expect(strip().contains(add)).toBe(false);
          expect(add.parentElement).toBe(tabBar.parentElement);
          expect(tabBar.nextElementSibling).toBe(add);

          add.focus();
          ui.renderActiveTab();
          expect(document.querySelector('.qa-tab-add')).toBe(add);
          expect(document.activeElement).toBe(add);

          // Leaving reorganize mode keeps it: a page can be added either way.
          ui.toggleReorganizeMode();
          expect(document.querySelector('.qa-tab-add')).toBe(add);
        });

        it('keeps focus on a page button such as Duplicate through a rebuild', () => {
          setPages(pagesNamed(3), 'p2');
          ui.toggleReorganizeMode();
          const duplicate = tabBar.querySelector('.qa-tab-duplicate');
          duplicate.focus();

          ui.renderActiveTab();

          expect(document.activeElement.classList.contains('qa-tab-duplicate')).toBe(true);
          expect(document.activeElement.isConnected).toBe(true);
        });
      });

      describe('renaming a page', () => {
        const startRename = () => {
          tabBar.querySelector('.qa-tab-rename').click();
          const input = tabBar.querySelector('.qa-tab-rename-input');
          expect(document.activeElement).toBe(input);
          return input;
        };

        it('puts focus back on the page after Enter', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          expect(input.dir).toBe('auto');
          input.value = 'Hall';
          press(input, 'Enter');
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Hall');
          expect(document.activeElement).toBe(links()[0]);
          expect(document.activeElement.textContent).toBe('Hall');
        });

        it('puts focus back on the page after Escape, without leaving reorganize mode', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          input.value = 'Hall';
          press(input, 'Escape');
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Page 1');
          expect(document.activeElement).toBe(links()[0]);
          expect(tabBar.classList.contains('reorganize')).toBe(true);
        });

        it('keeps renaming through the Enter that commits an input method candidate', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          input.value = '客厅';

          for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
            const event = new KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
              cancelable: true,
              ...init,
            });
            input.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
          }
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Page 1');
          expect(tabBar.querySelector('.qa-tab-rename-input')).toBe(input);
          press(input, 'Enter');
          await settle();
          expect(state.CONFIG.customTabs[0].name).toBe('客厅');
        });

        it('keeps focus where the person went when the field loses it', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          const elsewhere = document.createElement('button');
          document.body.appendChild(elsewhere);
          input.value = 'Hall';
          elsewhere.focus();
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Hall');
          expect(document.activeElement).toBe(elsewhere);
        });
      });
    });

    describe('reorganize mode tiles', () => {
      const lamp = (id, name) => ({
        entity_id: id,
        state: 'off',
        attributes: { friendly_name: name },
      });
      const tileIds = () =>
        [...document.querySelectorAll('#quick-controls .control-item')].map(
          (tile) => tile.dataset.entityId
        );
      const tile = (id) => document.querySelector(`#quick-controls [data-entity-id="${id}"]`);
      const announcement = () => document.getElementById('quick-access-announcer')?.textContent;
      const press = (target, key, init = {}) => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        target.dispatchEvent(event);
        return event;
      };

      beforeEach(() => {
        state.setStates({
          'light.a': lamp('light.a', 'Lamp A'),
          'light.b': lamp('light.b', 'Lamp B'),
          'light.c': lamp('light.c', 'Lamp C'),
        });
        setPages([{ id: 'home', name: 'Home', entityIds: ['light.a', 'light.b', 'light.c'] }]);
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
      });

      it('names the buttons of a tile for the tile, and keeps the names after a rename', () => {
        const edit = tile('light.b').querySelector('.rename-btn');
        const remove = tile('light.b').querySelector('.remove-btn');
        expect(edit.getAttribute('aria-label')).toBe('Edit settings for Lamp B');
        // The tile goes from the page it is on, as the dialog the button opens says, not from
        // every page.
        expect(remove.getAttribute('aria-label')).toBe('Remove Lamp B from Home');
        expect(remove.title).toBe('Remove tile');
        expect(
          tile('light.b').querySelector('.desktop-pin-quick-toggle').getAttribute('aria-label')
        ).toBe('Pin Lamp B to desktop');

        // Renaming the tile names its buttons again.
        state.setConfig({
          ...state.CONFIG,
          customEntityNames: { 'light.b': 'Reading lamp' },
        });
        ui.renderActiveTab();
        expect(tile('light.b').querySelector('.rename-btn').getAttribute('aria-label')).toBe(
          'Edit settings for Reading lamp'
        );
      });

      it('tabs through a tile in the order of the screen: pin, edit, remove', () => {
        const order = [...tile('light.a').querySelectorAll('button')].map((button) =>
          ['desktop-pin-quick-toggle', 'rename-btn', 'remove-btn'].find((name) =>
            button.classList.contains(name)
          )
        );
        expect(order.filter(Boolean)).toEqual([
          'desktop-pin-quick-toggle',
          'rename-btn',
          'remove-btn',
        ]);

        // Also when the buttons are made again after being removed.
        ui.toggleReorganizeMode();
        ui.toggleReorganizeMode();
        const again = [...tile('light.a').querySelectorAll('button')].map(
          (button) => button.className
        );
        expect(again.findIndex((name) => name.includes('desktop-pin'))).toBeLessThan(
          again.findIndex((name) => name.includes('rename-btn'))
        );
        expect(again.findIndex((name) => name.includes('rename-btn'))).toBeLessThan(
          again.findIndex((name) => name.includes('remove-btn'))
        );
      });

      it('offers only Remove on a placeholder for an entity Home Assistant has not reported', () => {
        setPages([{ id: 'home', name: 'Home', entityIds: ['light.a', 'light.gone'] }]);
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        ui.toggleReorganizeMode();

        const placeholder = tile('light.gone');
        expect(placeholder.classList.contains('unavailable-entity')).toBe(true);
        expect(placeholder.querySelector('.remove-btn')).not.toBeNull();
        expect(placeholder.querySelector('.rename-btn')).toBeNull();
        expect(placeholder.querySelector('.desktop-pin-quick-toggle')).toBeNull();
        expect(tile('light.a').querySelector('.rename-btn')).not.toBeNull();
      });

      describe('with the keyboard', () => {
        it('moves the focused tile along the order with Alt and the arrow keys, and saves it', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          edit.focus();

          const event = press(edit, 'ArrowRight', { altKey: true });
          expect(event.defaultPrevented).toBe(true);
          expect(tileIds()).toEqual(['light.b', 'light.a', 'light.c']);
          expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.b', 'light.a', 'light.c']);
          // The tile was moved in the page, and focus is back on the same button.
          expect(document.activeElement).toBe(edit);
          expect(announcement()).toBe('Moved to position 2 of 3');

          press(edit, 'ArrowDown', { altKey: true });
          expect(tileIds()).toEqual(['light.b', 'light.c', 'light.a']);
          press(edit, 'ArrowLeft', { altKey: true });
          press(edit, 'ArrowUp', { altKey: true });
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
          expect(announcement()).toBe('Moved to position 1 of 3');
        });

        it('stops at the ends of the page', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          expect(press(edit, 'ArrowLeft', { altKey: true }).defaultPrevented).toBe(true);
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
        });

        it('moves the other way in right-to-left text', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          document.getElementById('quick-controls').style.direction = 'rtl';
          press(edit, 'ArrowLeft', { altKey: true });
          expect(tileIds()).toEqual(['light.b', 'light.a', 'light.c']);
        });

        it('needs Alt, so the arrows alone and other combinations are left alone', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          expect(press(edit, 'ArrowRight').defaultPrevented).toBe(false);
          expect(press(edit, 'ArrowRight', { altKey: true, ctrlKey: true }).defaultPrevented).toBe(
            false
          );
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
        });
      });

      describe('without dragging', () => {
        const click = (target) =>
          target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        const picked = () =>
          [...document.querySelectorAll('.reorder-picked')].map((item) => item.dataset.entityId);

        it('selects a tile, then moves it to where the next selected tile is', () => {
          click(tile('light.a'));
          expect(picked()).toEqual(['light.a']);
          expect(announcement()).toContain('Picked up Lamp A');

          click(tile('light.c'));
          expect(picked()).toEqual([]);
          expect(tileIds()).toEqual(['light.b', 'light.c', 'light.a']);
          expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.b', 'light.c', 'light.a']);
          expect(announcement()).toBe('Moved to position 3 of 3');
        });

        it('moves a tile earlier the same way', () => {
          click(tile('light.c'));
          click(tile('light.a'));
          expect(tileIds()).toEqual(['light.c', 'light.a', 'light.b']);
        });

        it('lets go of a tile selected again, and does not count its own buttons', () => {
          click(tile('light.a'));
          click(tile('light.a').querySelector('.rename-btn'));
          expect(picked()).toEqual(['light.a']);
          click(tile('light.a'));
          expect(picked()).toEqual([]);
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
        });

        it('lets Escape cancel a selection before it leaves reorganize mode', () => {
          click(tile('light.b'));
          const escape = () =>
            document.dispatchEvent(
              new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
            );

          escape();
          expect(picked()).toEqual([]);
          expect(
            document.getElementById('quick-controls').classList.contains('reorganize-mode')
          ).toBe(true);
          escape();
          expect(
            document.getElementById('quick-controls').classList.contains('reorganize-mode')
          ).toBe(false);
        });

        it('leaves reorganize mode on the first Escape once the picked tile is gone', () => {
          click(tile('light.b'));
          tile('light.b').remove();
          document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          );
          expect(
            document.getElementById('quick-controls').classList.contains('reorganize-mode')
          ).toBe(false);
        });

        it('drops a selection when reorganize mode ends', () => {
          click(tile('light.b'));
          ui.toggleReorganizeMode();
          expect(picked()).toEqual([]);
          ui.toggleReorganizeMode();
          click(tile('light.c'));
          expect(picked()).toEqual(['light.c']);
        });

        it('does nothing when the tiles are not being reorganized', () => {
          ui.toggleReorganizeMode();
          click(tile('light.a'));
          expect(picked()).toEqual([]);
        });
      });
    });

    it('renders the active page hint in the manage modal without a per-entity view select', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <input id="quick-controls-search" />
        <div id="quick-controls-target-hint"></div>
        <div id="quick-controls-list"></div>
      `
      );
      setPages([{ id: 'default', name: 'All', entityIds: [] }], 'default');
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });

      ui.populateQuickControlsList();

      expect(document.getElementById('quick-controls-target-hint').textContent).toContain('All');
      expect(document.querySelector('.quick-access-entity-view-select')).toBeNull();
    });

    it('keeps the search and focus on the same row after Add and Remove', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div id="quick-controls-modal" class="modal" style="display: flex">
          <input id="quick-controls-search" />
          <div id="quick-controls-target-hint"></div>
          <div id="quick-controls-list"></div>
        </div>
      `
      );
      state.setStates({
        'light.bedroom': sampleStates['light.bedroom'],
        'switch.coffee': { entity_id: 'switch.coffee', state: 'off', attributes: {} },
      });
      setPages([{ id: 'default', name: 'All', entityIds: [] }], 'default');
      const search = document.getElementById('quick-controls-search');
      search.value = 'stale';
      ui.populateQuickControlsList();
      // Opening starts a fresh search, before the list is drawn.
      expect(search.value).toBe('');
      expect(document.querySelectorAll('#quick-controls-list .entity-item').length).toBe(2);

      search.value = 'coffee';
      search.dispatchEvent(new Event('input'));
      const rowButton = () =>
        document.querySelector('#quick-controls-list [data-entity-id="switch.coffee"]');
      rowButton().focus();
      rowButton().click();

      expect(state.CONFIG.customTabs[0].entityIds).toEqual(['switch.coffee']);
      expect(search.value).toBe('coffee');
      expect(document.querySelectorAll('#quick-controls-list .entity-item').length).toBe(1);
      expect(document.activeElement).toBe(rowButton());
      expect(rowButton().textContent).toBe('Remove');

      rowButton().click();
      expect(search.value).toBe('coffee');
      expect(document.activeElement).toBe(rowButton());
      expect(rowButton().textContent).toBe('Add');
      document.getElementById('quick-controls-modal').remove();
    });

    it('leaves the manage list alone while its dialog is closed', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div id="quick-controls-modal" class="modal hidden">
          <input id="quick-controls-search" />
          <div id="quick-controls-target-hint"></div>
          <div id="quick-controls-list"></div>
        </div>
      `
      );
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: ['light.bedroom'] },
        ],
        'default'
      );
      const list = document.getElementById('quick-controls-list');

      await ui.switchQuickAccessPage('bedroom');
      expect(list.children).toHaveLength(0);

      const modal = document.getElementById('quick-controls-modal');
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      await ui.switchQuickAccessPage('default');
      expect(list.children.length).toBeGreaterThan(0);
    });

    it('draws a single history sample as a flat line on to now', async () => {
      const sensor = {
        entity_id: 'sensor.outside',
        state: '15.6',
        attributes: {
          friendly_name: 'Outside',
          unit_of_measurement: '°C',
          state_class: 'measurement',
        },
      };
      state.setStates({ 'sensor.outside': sensor });
      const sampledAt = Date.now() - 3600000;
      mockRequest.mockResolvedValue({
        success: true,
        result: { 'sensor.outside': [{ s: '15.6', lu: sampledAt / 1000 }] },
      });
      ui.openEntityDetailModal(sensor);
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      const line = document.querySelector('.sensor-detail-modal polyline');
      const points = line
        .getAttribute('points')
        .split(' ')
        .map((point) => point.split(',').map(Number));
      expect(points).toHaveLength(2);
      expect(points[0][1]).toBe(points[1][1]);
      expect(points[1][0]).toBe(420);
      expect(points[0][0]).toBeLessThan(420);
      // The marker is a round-capped zero-length line, so a stretched viewBox cannot turn it into
      // an ellipse the way a <circle> would be.
      const dot = document.querySelector('.sensor-detail-modal .sensor-detail-sparkline-dot');
      expect(document.querySelector('.sensor-detail-modal circle')).toBeNull();
      expect(dot.getAttribute('d')).toBe(`M${points[0][0]} ${points[0][1]}h0`);
      expect(dot.getAttribute('stroke-linecap')).toBe('round');
      document.querySelector('.sensor-detail-modal')?.remove();
    });

    describe('a sensor that reports many times a second', () => {
      const busySensor = (value) => ({
        entity_id: 'sensor.mains_power',
        state: String(value),
        last_changed: new Date().toISOString(),
        attributes: {
          friendly_name: 'Mains power',
          unit_of_measurement: 'W',
          state_class: 'measurement',
        },
      });
      const pointsOf = () =>
        document
          .querySelector('.control-sensor-sparkline polyline')
          .getAttribute('points')
          .split(' ');

      // 130,000 rows in a day is past the ~125,000 where spreading the values into Math.min throws.
      const seedBusyTile = async (rows) => {
        const now = Date.now();
        state.setStates({ 'sensor.mains_power': busySensor(500) });
        setPages([{ id: 'default', name: 'All', entityIds: ['sensor.mains_power'] }], 'default');
        mockRequest.mockResolvedValue({
          success: true,
          result: {
            'sensor.mains_power': Array.from({ length: rows }, (_value, index) => ({
              s: String(400 + (index % 200)),
              lu: (now - 86000000 + (index * 85000000) / rows) / 1000,
            })),
          },
        });
        ui.renderActiveTab();
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      };

      it('draws the tile line from 130,000 rows without throwing, and with few points', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        await seedBusyTile(130000);

        expect(pointsOf().length).toBeLessThanOrEqual(240);
        expect(pointsOf().length).toBeGreaterThan(20);
        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
      });

      it('keeps the line the same size as readings arrive', async () => {
        await seedBusyTile(20000);

        for (let reading = 0; reading < 5; reading += 1) {
          const next = busySensor(600 + reading);
          state.setEntityState(next);
          ui.updateEntityInUI(next);
        }

        expect(pointsOf().length).toBeLessThanOrEqual(240);
        expect(document.querySelector('.control-sensor-value').textContent).toContain('604');
      });
    });

    it('fetches history for every chart tile on a page in one request', async () => {
      const makeSensor = (entityId, value) => ({
        entity_id: entityId,
        state: String(value),
        attributes: {
          friendly_name: entityId,
          unit_of_measurement: '°C',
          state_class: 'measurement',
        },
      });
      state.setStates({
        'sensor.page_a': makeSensor('sensor.page_a', 20),
        'sensor.page_b': makeSensor('sensor.page_b', 21),
      });
      setPages(
        [{ id: 'default', name: 'All', entityIds: ['sensor.page_a', 'sensor.page_b'] }],
        'default'
      );
      mockRequest.mockResolvedValue({ result: {} });

      ui.renderActiveTab();
      await Promise.resolve();
      await Promise.resolve();

      const historyCalls = mockRequest.mock.calls
        .map(([payload]) => payload)
        .filter((payload) => payload?.type === 'history/history_during_period');
      expect(historyCalls).toHaveLength(1);
      expect(historyCalls[0].entity_ids).toEqual(['sensor.page_a', 'sensor.page_b']);
    });
  });

  // ==============================================================================
  // Module Exports
  // ==============================================================================

  describe('Module exports', () => {
    it('should export all public API functions', () => {
      expect(typeof ui.renderActiveTab).toBe('function');
      expect(typeof ui.updateEntityInUI).toBe('function');
      expect(typeof ui.updateWeatherFromHA).toBe('function');
      expect(typeof ui.populateWeatherEntitiesList).toBe('function');
      expect(typeof ui.selectWeatherEntity).toBe('function');
      expect(typeof ui.initUpdateUI).toBe('function');
      expect(typeof ui.updateTimeDisplay).toBe('function');
      expect(typeof ui.updateTimerDisplays).toBe('function');
      expect(typeof ui.toggleReorganizeMode).toBe('function');
      expect(typeof ui.populateQuickControlsList).toBe('function');
      expect(typeof ui.executeHotkeyAction).toBe('function');
      expect(typeof ui.updateMediaTile).toBe('function');
      expect(typeof ui.updateMediaSeekBar).toBe('function');
      expect(typeof ui.callMediaTileService).toBe('function');
      expect(typeof ui.updateWeatherEffects).toBe('function');
    });

    it("no longer offers a clock interval of its own; the renderer's tick is the only one", () => {
      expect(ui.startTimeTicker).toBeUndefined();
      expect(ui.stopTimeTicker).toBeUndefined();
    });

    it('draws a clock card that appears without starting an interval', () => {
      jest.useFakeTimers();
      try {
        document.body.insertAdjacentHTML(
          'beforeend',
          '<div id="time-probe"><div id="current-time"></div><div id="current-date"></div></div>'
        );
        const before = jest.getTimerCount();

        ui.updateTimeDisplay();

        expect(document.getElementById('current-time').textContent).not.toBe('');
        expect(jest.getTimerCount()).toBe(before);
      } finally {
        document.getElementById('time-probe')?.remove();
        jest.useRealTimers();
      }
    });
  });

  describe('executeEntityPrimaryAction', () => {
    const entity = (id, entityState = 'on') => ({
      entity_id: id,
      state: entityState,
      attributes: { friendly_name: id },
    });

    it('runs what a click runs, and nothing for what has no action', () => {
      state.setStates({ 'switch.plug': entity('switch.plug', 'off') });
      mockCallService.mockClear();
      ui.executeEntityPrimaryAction(entity('scene.movie', 'scening'));
      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', expect.any(Object));
      // And the ones it says have none do nothing.
      mockCallService.mockClear();
      for (const id of ['sun.sun', 'person.sam', 'binary_sensor.door', 'update.core']) {
        ui.executeEntityPrimaryAction(entity(id));
      }
      expect(mockCallService).not.toHaveBeenCalled();
    });
  });

  describe('service errors', () => {
    it('tells a failed connection from Home Assistant refusing the call', () => {
      for (const message of [
        'WebSocket not connected',
        'WebSocket not authenticated',
        'WebSocket connection closed',
        'WebSocket connection replaced',
        'Home Assistant connection lost',
        'WebSocket request timeout',
      ]) {
        expect(ui.isConnectionServiceError(new Error(message))).toBe(true);
      }
      expect(ui.isConnectionServiceError(new Error('Invalid alarm code provided'))).toBe(false);
      expect(ui.isConnectionServiceError(undefined)).toBe(false);
    });

    it('says what Home Assistant said, and a plain line for an outage', () => {
      expect(ui.describeServiceErrorMessage(new Error('Invalid alarm code provided'))).toBe(
        'Invalid alarm code provided'
      );
      expect(ui.describeServiceErrorMessage(new Error('WebSocket not connected'))).toBe(
        'Not connected to Home Assistant'
      );
      expect(ui.describeServiceErrorMessage(new Error('WebSocket request timeout'))).toBe(
        'Home Assistant did not respond'
      );
      expect(ui.describeServiceErrorMessage(new Error(''))).toBe('Unknown error');
    });
  });

  describe('describeQuickAccessTile', () => {
    it("sends a glyph icon with the line icon to draw where the bar's font lacks it", () => {
      const light = { entity_id: 'light.porch', state: 'on', attributes: {} };
      state.setStates({ [light.entity_id]: light });
      state.setConfig({ ...state.CONFIG, customEntityIcons: { 'light.porch': '\u{F1C80}' } });
      try {
        expect(ui.describeQuickAccessTile(light.entity_id).icon).toEqual({
          kind: 'custom',
          glyph: '\u{F1C80}',
          fallback: 'lightbulb',
        });
        state.setConfig({ ...state.CONFIG, customEntityIcons: {} });
        expect(ui.describeQuickAccessTile(light.entity_id).icon).toEqual({
          kind: 'line',
          name: 'lightbulb',
        });
      } finally {
        state.setConfig({ ...state.CONFIG, customEntityIcons: {} });
      }
    });

    it('publishes deadlines for native timers and timer sensors, clearing them on pause or stop', () => {
      jest.useFakeTimers();
      try {
        const now = Date.parse('2026-09-30T12:00:00Z');
        jest.setSystemTime(now);
        const endsAt = now + 90000;
        const timer = {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: { finishes_at: new Date(endsAt).toISOString(), remaining: '0:01:30' },
        };
        const sensor = {
          entity_id: 'sensor.kitchen_timer',
          state: new Date(endsAt).toISOString(),
          attributes: {},
        };
        state.setStates({ [timer.entity_id]: timer, [sensor.entity_id]: sensor });
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown).toEqual({
          endsAt,
          finishedValue: '0:00',
        });
        expect(ui.describeQuickAccessTile(sensor.entity_id).countdown).toEqual({
          endsAt,
          finishedValue: 'Finished',
        });
        jest.setSystemTime(now + 15000);
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown.endsAt).toBe(endsAt);
        expect(ui.describeQuickAccessTile(sensor.entity_id).countdown.endsAt).toBe(endsAt);
        for (const timerState of ['paused', 'idle', 'unknown', 'unavailable']) {
          state.setStates({ [timer.entity_id]: { ...timer, state: timerState } });
          expect(ui.describeQuickAccessTile(timer.entity_id).countdown).toBeUndefined();
        }
        const resumedEnd = endsAt + 30000;
        state.setStates({
          [timer.entity_id]: {
            ...timer,
            attributes: { finishes_at: new Date(resumedEnd).toISOString() },
          },
        });
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown.endsAt).toBe(resumedEnd);
        state.setStates({
          [timer.entity_id]: { ...timer, attributes: { finishes_at: 'invalid' } },
        });
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown).toBeUndefined();
      } finally {
        jest.useRealTimers();
      }
    });

    it.each([
      ['scene.movie', 'scene'],
      ['button.restart', 'button'],
      ['input_button.go', 'input_button'],
      ['script.goodnight', 'script'],
    ])('does not report a never-used %s as unknown or unavailable', (entityId) => {
      state.setStates({ [entityId]: { entity_id: entityId, state: 'unknown', attributes: {} } });
      const tile = ui.describeQuickAccessTile(entityId);
      // Home Assistant says `unknown` until the first press; the bar must not dim it.
      expect(tile.available).toBe(true);
      expect(tile.value).not.toBe('Unknown');
      state.setStates({
        [entityId]: { entity_id: entityId, state: 'unavailable', attributes: {} },
      });
      expect(ui.describeQuickAccessTile(entityId).available).toBe(false);
      expect(ui.describeQuickAccessTile(entityId).value).toBe('Unavailable');
    });

    it('still reports an unknown sensor as unknown and unavailable-looking', () => {
      state.setStates({
        'sensor.flaky': { entity_id: 'sensor.flaky', state: 'unknown', attributes: {} },
      });
      const tile = ui.describeQuickAccessTile('sensor.flaky');
      expect(tile.available).toBe(false);
      expect(tile.value).toBe('Unknown');
    });

    it('words a tile the way the palette and the pin do', () => {
      state.setStates({
        'binary_sensor.router': {
          entity_id: 'binary_sensor.router',
          state: 'off',
          attributes: { device_class: 'connectivity' },
        },
        'binary_sensor.door': {
          entity_id: 'binary_sensor.door',
          state: 'off',
          attributes: { device_class: 'door' },
        },
        'sun.sun': { entity_id: 'sun.sun', state: 'below_horizon', attributes: {} },
        'input_number.offset': {
          entity_id: 'input_number.offset',
          state: '1.5',
          attributes: { unit_of_measurement: '°C', step: 0.5 },
        },
        'sensor.travel': {
          entity_id: 'sensor.travel',
          state: '23.4',
          attributes: { unit_of_measurement: 'min', duration: 1404 },
        },
      });
      const value = (id) => ui.describeQuickAccessTile(id).value;
      expect(value('binary_sensor.router')).toBe('Disconnected');
      expect(value('binary_sensor.door')).toBe('Closed');
      expect(value('sun.sun')).toBe('Below horizon');
      expect(value('input_number.offset')).toBe('1.5°C');
      // A travel time is a reading with a unit, not a countdown.
      expect(value('sensor.travel')).toBe('23.4\u00a0min');
    });

    it('anchors remaining-only timers to their state update across republication', () => {
      jest.useFakeTimers();
      try {
        const updatedAt = Date.parse('2026-09-30T12:00:00Z');
        const timer = {
          entity_id: 'timer.kitchen',
          state: 'active',
          last_updated: new Date(updatedAt).toISOString(),
          attributes: { remaining: '0:01:30' },
        };
        state.setStates({ [timer.entity_id]: timer });
        for (const elapsed of [0, 15000, 60000]) {
          jest.setSystemTime(updatedAt + elapsed);
          expect(ui.describeQuickAccessTile(timer.entity_id).countdown.endsAt).toBe(
            updatedAt + 90000
          );
        }
      } finally {
        jest.useRealTimers();
      }
    });

    it('describes a tile the way the widget draws it, for the Omarchy bar', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk', brightness: 217 },
        },
        'scene.movie': {
          entity_id: 'scene.movie',
          state: '2026-09-26T18:52:26+00:00',
          attributes: { friendly_name: 'Movie' },
        },
        'calendar.home': {
          entity_id: 'calendar.home',
          state: 'off',
          attributes: { friendly_name: 'Home', message: 'Dentist' },
        },
        'switch.gone': {
          entity_id: 'switch.gone',
          state: 'unavailable',
          attributes: { friendly_name: 'Gone' },
        },
        'binary_sensor.door': {
          entity_id: 'binary_sensor.door',
          state: 'on',
          attributes: { friendly_name: 'Door', device_class: 'door' },
        },
      });

      expect(ui.describeQuickAccessTile('light.desk')).toMatchObject({
        id: 'light.desk',
        name: 'Desk',
        value: '85%',
        icon: { kind: 'line', name: 'lightbulb' },
        active: true,
        available: true,
        action: 'toggle',
        controls: true,
      });
      // A scene runs on click and has no status line, however recently it ran.
      expect(ui.describeQuickAccessTile('scene.movie')).toMatchObject({
        value: '',
        action: 'activate',
        active: false,
        controls: false,
      });
      // A calendar opens its dialog in the widget and shows the next event.
      expect(ui.describeQuickAccessTile('calendar.home')).toMatchObject({ action: 'dialog' });
      expect(ui.describeQuickAccessTile('calendar.home').value).toContain('Dentist');
      expect(ui.describeQuickAccessTile('switch.gone')).toMatchObject({
        value: 'Unavailable',
        available: false,
        action: 'none',
        controls: false,
      });
      // Read-only tiles show their state and do nothing on click, as in the widget.
      expect(ui.describeQuickAccessTile('binary_sensor.door')).toMatchObject({
        value: 'Open',
        action: 'none',
      });
      // An entity Home Assistant no longer has keeps its tile, as the widget's repair tile does.
      expect(ui.describeQuickAccessTile('light.removed_lamp')).toMatchObject({
        name: 'removed lamp',
        missing: true,
        available: false,
        icon: { kind: 'line', name: 'triangle-alert' },
      });
    });
  });

  describe('Quick Access tile controls outside the widget', () => {
    const light = {
      entity_id: 'light.desk',
      state: 'on',
      attributes: {
        friendly_name: 'Desk',
        brightness: 128,
        supported_color_modes: ['color_temp', 'hs'],
        min_color_temp_kelvin: 2200,
        max_color_temp_kelvin: 6500,
        color_temp_kelvin: 4000,
      },
    };
    const switchEntity = {
      entity_id: 'switch.plug',
      state: 'off',
      attributes: { friendly_name: 'Plug' },
    };

    beforeEach(() => {
      jest.useFakeTimers();
      mockCallService.mockClear();
      state.setStates({ 'light.desk': light, 'switch.plug': switchEntity });
    });

    afterEach(() => jest.useRealTimers());

    it('describes what the controls popup can adjust', () => {
      expect(ui.describeQuickAccessTile('light.desk').controlState).toMatchObject({
        kind: 'light',
        on: true,
        brightness: 50,
        canSetBrightness: true,
        colorTemp: { kelvin: 4000, min: 2200, max: 6500 },
      });
      expect(ui.describeQuickAccessTile('light.desk').controlState.colors.length).toBeGreaterThan(
        0
      );
      expect(ui.describeQuickAccessTile('switch.plug').controlState).toBeNull();
    });

    it('applies popup changes with the same service calls as the widget', () => {
      expect(ui.executeQuickAccessControl(light, 'brightness', 30)).toBe(true);
      expect(ui.executeQuickAccessControl(light, 'brightness', 40)).toBe(true);
      jest.advanceTimersByTime(200);
      // Dragging sends many values; the debounce sends the last.
      expect(mockCallService).toHaveBeenCalledTimes(1);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.desk',
        brightness_pct: 40,
      });

      mockCallService.mockClear();
      expect(ui.executeQuickAccessControl(light, 'color_temp', 9000)).toBe(true);
      jest.advanceTimersByTime(200);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.desk',
        color_temp_kelvin: 6500,
      });

      mockCallService.mockClear();
      expect(ui.executeQuickAccessControl(light, 'color', '#FF6B9D')).toBe(true);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.desk',
        rgb_color: [255, 107, 157],
      });
    });

    it('refuses what the entity cannot do', () => {
      expect(ui.executeQuickAccessControl(switchEntity, 'brightness', 50)).toBe(false);
      expect(ui.executeQuickAccessControl(light, 'position', 50)).toBe(false);
      expect(ui.executeQuickAccessControl(light, 'brightness', 'bright')).toBe(false);
      expect(ui.executeQuickAccessControl(light, 'color', 'not a colour')).toBe(false);
      jest.advanceTimersByTime(500);
      expect(mockCallService).not.toHaveBeenCalled();
    });
  });

  describe('calendar event descriptions', () => {
    it('shows HTML descriptions as plain text, keeping their line breaks', () => {
      expect(
        ui.getCalendarDescriptionText(
          '<p>Montreal Canadiens 2026-27 regular-season game. Away game.</p>'
        )
      ).toBe('Montreal Canadiens 2026-27 regular-season game. Away game.');
      expect(
        ui.getCalendarDescriptionText(
          '<p>Bring&nbsp;snacks &amp; drinks</p><p>Line one<br>Line two</p><ul><li>First</li><li>Second</li></ul>'
        )
      ).toBe('Bring snacks & drinks\nLine one\nLine two\nFirst\nSecond');
      expect(
        ui.getCalendarDescriptionText('<a href="https://example.com/meet">Join the meeting</a>')
      ).toBe('Join the meeting');
    });

    it('leaves plain descriptions alone and never runs what an HTML one carries', () => {
      expect(ui.getCalendarDescriptionText('  Just text, 3 < 4\nSecond line ')).toBe(
        'Just text, 3 < 4\nSecond line'
      );
      expect(ui.getCalendarDescriptionText(undefined)).toBe('');
      window.__calendarDescriptionRan = false;
      expect(
        ui.getCalendarDescriptionText(
          '<p>Safe</p><img src=x onerror="window.__calendarDescriptionRan = true"><script>window.__calendarDescriptionRan = true</script>'
        )
      ).toBe('Safe');
      expect(window.__calendarDescriptionRan).toBe(false);
    });
  });

  describe('dynamic area, floor, and label-synced pages', () => {
    const flush = async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    };

    beforeEach(() => {
      if (!document.getElementById('quick-access-tabs')) {
        const tabBar = document.createElement('div');
        tabBar.id = 'quick-access-tabs';
        tabBar.className = 'quick-access-tabs hidden';
        document.body.prepend(tabBar);
      }
    });

    afterEach(() => {
      state.setFloors({});
      state.setLabels({});
      state.setEntityRegistry([]);
      state.setDeviceRegistry([]);
      document.getElementById('quick-access-tabs')?.remove();
      document.getElementById('dynamic-page-banner')?.remove();
      document.getElementById('add-page-modal')?.remove();
      document.getElementById('edit-page-source-modal')?.remove();
    });

    it('creates a label-synced page from the Add page modal with Keep in sync checked', async () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk Lamp' },
        },
        'switch.monitor': {
          entity_id: 'switch.monitor',
          state: 'off',
          attributes: { friendly_name: 'Monitor Plug' },
        },
      });
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            'config/area_registry/list': [{ area_id: 'office', name: 'Office', floor_id: 'up' }],
            'config/floor_registry/list': [{ floor_id: 'up', name: 'Upstairs' }],
            'config/label_registry/list': [{ label_id: 'desktop', name: 'Desktop' }],
            'config/entity_registry/list': [
              { entity_id: 'light.desk', area_id: 'office', labels: ['desktop'] },
              { entity_id: 'switch.monitor', area_id: 'office', labels: ['desktop'] },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );

      ui.showAddPageModal();
      await flush();

      const select = document.querySelector('#add-page-room');
      expect(select.querySelectorAll('optgroup')).toHaveLength(3);
      select.value = 'label:desktop';
      select.onchange();

      const syncCheckbox = document.querySelector('#add-page-sync-source');
      expect(syncCheckbox.closest('label').hidden).toBe(false);
      syncCheckbox.checked = true;
      syncCheckbox.dispatchEvent(new Event('change'));

      expect(document.querySelector('#add-page-name').value).toBe('Desktop');
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain('Desk Lamp');
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
        'Monitor Plug'
      );

      document.querySelector('#add-page-save-btn').click();
      await flush();

      const created = state.CONFIG.customTabs.find((tab) => tab.name === 'Desktop');
      expect(created).toBeDefined();
      expect(created.source).toEqual({ kind: 'label', id: 'desktop' });
      expect(created.entityIds).toEqual(['light.desk', 'switch.monitor']);

      // Synced badge appears above the tiles grid.
      const banner = document.getElementById('dynamic-page-banner');
      expect(banner).not.toBeNull();
      expect(banner.textContent).toContain('Synced with label: Desktop');
    });

    it('renders live-synced entities, allows editing source, and converts back to a manual page', async () => {
      state.setAreas({
        office: { area_id: 'office', name: 'Office', floor_id: 'up' },
        hall: { area_id: 'hall', name: 'Hall', floor_id: 'down' },
      });
      state.setFloors({
        up: { floor_id: 'up', name: 'Upstairs' },
        down: { floor_id: 'down', name: 'Downstairs' },
      });
      state.setLabels({ desktop: { label_id: 'desktop', name: 'Desktop' } });
      state.setEntityRegistry([
        { entity_id: 'light.desk', area_id: 'office', labels: ['desktop'] },
        { entity_id: 'light.new_strip', area_id: 'office', labels: ['desktop'] },
        { entity_id: 'light.hallway', area_id: 'hall', labels: [] },
      ]);
      state.setDeviceRegistry([]);
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk Lamp' },
        },
        'light.new_strip': {
          entity_id: 'light.new_strip',
          state: 'off',
          attributes: { friendly_name: 'LED Strip' },
        },
        'light.hallway': {
          entity_id: 'light.hallway',
          state: 'off',
          attributes: { friendly_name: 'Hallway Light' },
        },
      });
      state.setConfig({
        ...state.CONFIG,
        activeTabId: 'synced',
        customTabs: [
          {
            id: 'synced',
            name: 'Desktop',
            entityIds: ['light.desk'],
            source: { kind: 'label', id: 'desktop' },
          },
        ],
      });

      ui.renderActiveTab();
      const renderedIds = () =>
        [...document.querySelectorAll('#quick-controls .control-item')].map(
          (el) => el.dataset.entityId
        );
      // Newly tagged light.new_strip is rendered live alongside light.desk.
      expect(renderedIds()).toEqual(['light.desk', 'light.new_strip']);
      expect(document.getElementById('dynamic-page-banner').textContent).toContain(
        'Synced with label: Desktop'
      );

      // Reorganize mode exposes Edit source & Convert to manual and hides tile remove buttons.
      ui.toggleReorganizeMode();
      expect(document.querySelector('#quick-controls .remove-btn')).toBeNull();
      expect(document.querySelector('.qa-tab-sync')).not.toBeNull();
      expect(document.querySelector('.dynamic-page-edit-btn')).not.toBeNull();
      expect(document.querySelector('.dynamic-page-unlink-btn')).not.toBeNull();

      // Edit source via modal to switch to Downstairs floor.
      mockRequest.mockResolvedValue({ success: false });
      document.querySelector('.dynamic-page-edit-btn').click();
      await flush();
      const editSelect = document.querySelector('#edit-page-source-select');
      editSelect.value = 'floor:down';
      document.querySelector('#edit-page-source-save-btn').click();
      await flush();

      expect(state.CONFIG.customTabs[0].source).toEqual({ kind: 'floor', id: 'down' });
      expect(renderedIds()).toEqual(['light.hallway']);
      expect(document.getElementById('dynamic-page-banner').textContent).toContain(
        'Synced with floor: Downstairs'
      );

      // Convert back to manual static page preserves resolved entities and removes source.
      document.querySelector('.dynamic-page-unlink-btn').click();
      await flush();

      expect(state.CONFIG.customTabs[0]).not.toHaveProperty('source');
      expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.hallway']);
      expect(document.getElementById('dynamic-page-banner')).toBeNull();
    });
  });
});
