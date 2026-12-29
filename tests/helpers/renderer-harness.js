/**
 * Boots renderer.js in jsdom against a mocked websocket, state and electron bridge, for tests of
 * what the main window says and does (the connection panel, first run, toasts, language changes).
 *
 * A test file calls `load()` per test and gets the mocks back to drive and inspect:
 *
 *   const harness = createRendererHarness();
 *   warmUpRenderer(() => harness.load(), () => harness.cleanup());
 *   afterEach(() => harness.cleanup());
 *
 *   const { websocket, electronAPI } = await harness.load({ config });
 *   websocket.emit('error', new Error('...'));
 *
 * `harness.cleanup()` also stops the renderer the test booted; see createRendererLifetime. A file
 * whose renderer cannot boot through load() (a desktop pin, fake timers from the start) keeps its
 * own mocks but starts and stops a createRendererLifetime() around each load all the same.
 */
const EventEmitter = require('events');
const {
  createMockElectronAPI,
  resetMockElectronAPI,
  triggerMockEvent,
} = require('../mocks/electron.js');

const baseConfig = () => ({
  favoriteEntities: [],
  entityAlerts: { enabled: false, alerts: {} },
  globalHotkeys: { enabled: false, hotkeys: {} },
  ui: { theme: 'auto', enableInteractionDebugLogs: false },
});

const tokenConfig = (overrides = {}) => ({
  ...baseConfig(),
  homeAssistant: {
    url: 'http://ha.local:8123',
    token: 'legacy-token',
    authMethod: 'token',
    ...overrides,
  },
});

const oauthConfig = (overrides = {}) => ({
  ...baseConfig(),
  homeAssistant: {
    url: 'http://ha.local:8123',
    token: 'access-token-1',
    authMethod: 'oauth',
    oauthStatus: 'connected',
    oauthAuthorizationId: 'authorization-1',
    ...overrides,
  },
});

const flushAsync = async () => {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
};

// Every load() boots a fresh renderer.js into the same jsdom window, and a renderer has no way to
// be shut down. The timers and window/document listeners started while a test's renderer is loaded
// are recorded here so cleanup() can stop them. Left running, they act on the next test's page: a
// reconnect timer from one test's failed attempt fires during the next test and redraws its
// connection panel from the old renderer's config.
function createRendererLifetime() {
  let stops = [];

  // Replaces target[name] until stop(), putting back exactly what was there before.
  const replace = (target, name, makeReplacement) => {
    const original = target[name];
    if (typeof original !== 'function') return;
    const hadOwn = Object.prototype.hasOwnProperty.call(target, name);
    const replacement = makeReplacement(original);
    target[name] = replacement;
    stops.push(() => {
      if (target[name] !== replacement) return;
      if (hadOwn) target[name] = original;
      else delete target[name];
    });
  };

  // A one-shot timer forgets its id once it has run; a repeating one stays until stop().
  const trackTimer = (setName, clearName, { repeats = false } = {}) => {
    const clear = window[clearName];
    const pending = new Set();
    replace(
      window,
      setName,
      (set) =>
        function trackedTimer(callback, ...rest) {
          if (typeof callback !== 'function') return set.call(window, callback, ...rest);
          const id = set.call(
            window,
            (...args) => {
              if (!repeats) pending.delete(id);
              callback(...args);
            },
            ...rest
          );
          pending.add(id);
          return id;
        }
    );
    stops.push(() => {
      pending.forEach((id) => clear.call(window, id));
      pending.clear();
    });
  };

  const trackListeners = (target) => {
    const added = [];
    replace(
      target,
      'addEventListener',
      (add) =>
        function trackedAddEventListener(type, listener, options) {
          added.push({ type, listener, options });
          return add.call(this, type, listener, options);
        }
    );
    stops.push(() => {
      added.forEach(({ type, listener, options }) =>
        target.removeEventListener(type, listener, options)
      );
    });
  };

  return {
    start() {
      this.stop();
      trackTimer('setTimeout', 'clearTimeout');
      trackTimer('setInterval', 'clearInterval', { repeats: true });
      trackTimer('requestAnimationFrame', 'cancelAnimationFrame');
      trackListeners(window);
      trackListeners(document);
    },
    stop() {
      // Undone last-first, so a property replaced twice ends up as it was before start().
      const current = stops;
      stops = [];
      current.reverse().forEach((stop) => stop());
    },
  };
}

// The first load of renderer.js is the slow one: it is when Jest transforms the file, which under
// coverage on a busy runner with a cold cache can take longer than the 5 s a test gets. Every file
// that boots the renderer loads it once in beforeAll, with this much room, so no test pays for it.
const RENDERER_WARM_UP_TIMEOUT_MS = 60000;

function warmUpRenderer(load, cleanup) {
  beforeAll(async () => {
    await load();
    cleanup();
  }, RENDERER_WARM_UP_TIMEOUT_MS);
}

// The main window's dashboard, as far as the connection panel and the toasts need it.
const DASHBOARD_SHELL =
  '<main class="widget-content"><div id="quick-controls"></div></main>' +
  '<div id="settings-modal" class="hidden"><input id="ha-url" value="" /></div>' +
  '<div id="widget-state-live" role="status"></div>';

function createRendererHarness() {
  const lifetime = createRendererLifetime();
  const harness = {
    baseConfig,
    tokenConfig,
    oauthConfig,
    flushAsync,
    triggerMockEvent,
    panelText: () => document.getElementById('widget-state-panel')?.textContent || '',
    findButton: (label) =>
      Array.from(document.querySelectorAll('button')).find(
        (candidate) => candidate.textContent === label
      ),

    /**
     * @param {Object} [options]
     * @param {Object} [options.config] - What getConfig resolves with.
     * @param {Function} [options.configureApi] - Adjust the electron bridge before the renderer loads.
     * @param {Object} [options.messages] - Translations t() should answer with.
     * @param {Object} [options.ui] - Extra members for the mocked src/ui.js.
     * @param {Object} [options.uiUtils] - Extra members for the mocked src/ui-utils.js.
     * @param {Object} [options.dialogs] - Extra members for src/dialogs.js, whose dialogs are real.
     * @param {Object} [options.settings] - Extra members for the mocked src/settings.js.
     * @param {Object} [options.utils] - Extra members for the mocked src/utils.js.
     * @param {string} [options.shellHtml] - The page the renderer boots into, in place of the
     *   dashboard (Quick Access, a hidden Settings dialog and the status region).
     * @param {string} [options.bodyHtml] - Extra markup in the document body.
     * @param {Object} [options.constants] - Values that replace the mocked src/constants.js ones.
     */
    async load({
      config = oauthConfig(),
      configureApi,
      messages = {},
      ui = {},
      uiUtils = {},
      dialogs = {},
      settings = {},
      utils = {},
      shellHtml = DASHBOARD_SHELL,
      bodyHtml = '',
      constants = {},
    } = {}) {
      lifetime.stop();
      jest.resetModules();
      resetMockElectronAPI();
      lifetime.start();
      document.body.innerHTML = shellHtml + bodyHtml;
      document.body.className = '';
      window.history.replaceState({}, '', 'http://localhost/');

      const electronAPI = createMockElectronAPI();
      electronAPI.getConfig.mockResolvedValue(config);
      electronAPI.publishHaConnectionState = jest.fn().mockResolvedValue({ success: true });
      configureApi?.(electronAPI);
      window.electronAPI = electronAPI;

      const state = {
        CONFIG: {},
        STATES: {},
        setConfig(nextConfig) {
          this.CONFIG = nextConfig;
        },
        setStates(nextStates) {
          this.STATES = nextStates;
        },
        setEntityState(entity) {
          this.STATES[entity.entity_id] = entity;
        },
        deleteEntityState(entityId) {
          return delete this.STATES[entityId];
        },
        setServices: jest.fn(),
        setAreas: jest.fn(),
        setFloors: jest.fn(),
        setLabels: jest.fn(),
        setEntityRegistry: jest.fn(),
        setDeviceRegistry: jest.fn(),
        setUnitSystem: jest.fn(),
      };

      const websocket = new EventEmitter();
      websocket.connected = false;
      websocket.connect = jest.fn(() => {
        websocket.connected = false;
        websocket.ws = {};
      });
      websocket.isConnected = jest.fn(() => websocket.connected);
      websocket.request = jest.fn(() => ({ id: 1, catch: jest.fn() }));
      websocket.callService = jest.fn();
      websocket.close = jest.fn(() => {
        websocket.connected = false;
        websocket.ws = null;
      });
      websocket.ws = null;

      const log = {
        errorHandler: { startCatching: jest.fn() },
        transports: { console: {} },
        info: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      jest.doMock('../../src/logger.js', () => ({ __esModule: true, default: log }));
      jest.doMock('../../src/state.js', () => ({ __esModule: true, default: state }));
      jest.doMock('../../src/websocket.js', () => ({ __esModule: true, default: websocket }));
      const mockHotkeys = {
        __esModule: true,
        setupHotkeyEventListeners: jest.fn(),
        renderHotkeysTab: jest.fn(),
        assignHotkeyToEntity: jest.fn(),
        clearEntityHotkey: jest.fn(async () => true),
        removeEntityHotkey: jest.fn(async () => true),
        toggleHotkeys: jest.fn(),
        captureHotkey: jest.fn(),
        cleanupHotkeyEventListeners: jest.fn(),
        formatHotkey: (accelerator) => accelerator,
        describeHotkeyFailure: (result, fallback) => result?.error || fallback,
      };
      jest.doMock('../../src/hotkeys.js', () => mockHotkeys);
      const mockAlerts = {
        __esModule: true,
        initializeEntityAlerts: jest.fn(),
        startQuietHoursSummary: jest.fn(),
        suspendEntityAlerts: jest.fn(),
        resetEntityAlerts: jest.fn(),
        checkEntityAlerts: jest.fn(),
        toggleAlerts: jest.fn(),
      };
      jest.doMock('../../src/alerts.js', () => mockAlerts);
      jest.doMock('../../src/notifications.js', () => ({
        __esModule: true,
        initializePersistentNotifications: jest.fn(),
      }));
      const mockUi = {
        initUpdateUI: jest.fn(),
        renderActiveTab: jest.fn(),
        ensureEntityCacheScope: jest.fn(),
        updateMediaTile: jest.fn(),
        renderPrimaryCards: jest.fn(),
        toggleReorganizeMode: jest.fn(),
        populateQuickControlsList: jest.fn(),
        isEntityVisible: jest.fn(() => false),
        updateEntityInUI: jest.fn(),
        updateWeatherFromHA: jest.fn(),
        populateWeatherEntitiesList: jest.fn(),
        selectWeatherEntity: jest.fn(),
        updateTimeDisplay: jest.fn(),
        updateTimerDisplays: jest.fn(),
        updateMediaSeekBar: jest.fn(),
        refreshVisibleEntityCache: jest.fn(),
        executeHotkeyAction: jest.fn(),
        handleDesktopPinActionRequest: jest.fn(),
        callMediaTileService: jest.fn(),
        getTickTargets: jest.fn(() => ({ hasVisibleTimers: false })),
        switchQuickAccessPage: jest.fn(),
        showAddPageModal: jest.fn(),
        ...ui,
      };
      jest.doMock('../../src/ui.js', () => mockUi);
      const mockSettings = {
        __esModule: true,
        openSettings: jest.fn(() => {
          document.getElementById('settings-modal')?.classList.remove('hidden');
        }),
        closeSettings: jest.fn(),
        saveSettings: jest.fn(),
        renderAlertsListInline: jest.fn(),
        refreshHomeAssistantAuthStatus: jest.fn(),
        ...settings,
      };
      jest.doMock('../../src/settings.js', () => mockSettings);
      const mockUiUtils = {
        __esModule: true,
        showLoading: jest.fn(),
        setStatus: jest.fn(),
        initializeConnectionStatusTooltip: jest.fn(),
        applyTheme: jest.fn(),
        setCustomThemes: jest.fn(),
        applyAccentTheme: jest.fn(),
        applyBackgroundTheme: jest.fn(),
        applyUiPreferences: jest.fn(),
        setUiPreferencesObserver: jest.fn(),
        applyWindowEffects: jest.fn(),
        // The seasonal theme asks to swap colours in or out whenever the config changes.
        setSeasonalColors: jest.fn(() => false),
        copyTextToClipboard: jest.fn(async () => true),
        ...uiUtils,
      };
      jest.doMock('../../src/ui-utils.js', () => mockUiUtils);
      // The real dialogs, so a test sees what a person opening and closing one gets; the toasts
      // are watched instead of shown.
      const mockDialogs = {
        __esModule: true,
        ...jest.requireActual('../../src/dialogs.js'),
        showToast: jest.fn(() => ({ dismiss: jest.fn() })),
        dismissToast: jest.fn(),
        dismissToasts: jest.fn(),
        ...dialogs,
      };
      jest.doMock('../../src/dialogs.js', () => mockDialogs);
      jest.doMock('../../src/utils.js', () => ({
        __esModule: true,
        reconcileConfigEntityIds: jest.fn((nextConfig) => ({ changed: false, config: nextConfig })),
        resolveEntityId: jest.fn((entityId) => entityId),
        ...utils,
      }));
      // The language state is what the renderer last set from main's bootstrap, as in i18n.js.
      let localeState = {};
      jest.doMock('../../src/i18n.js', () => ({
        __esModule: true,
        setLocaleBootstrap: jest.fn((bootstrap) => {
          localeState = { ...bootstrap };
          return localeState;
        }),
        getLocaleState: () => localeState,
        t: jest.fn((key, vars = {}) =>
          String(messages[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name) =>
            Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : `{{${name}}}`
          )
        ),
        translateDocument: jest.fn(),
        // The marks are added only in a right-to-left language, which these tests do not run in.
        isolateLtr: jest.fn((text) => String(text ?? '')),
        formatNumber: jest.fn((value) => String(value)),
        formatTime: jest.fn(
          (date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
        ),
      }));
      jest.doMock('../../src/icons.js', () => ({
        __esModule: true,
        setIconContent: jest.fn(),
        applyCloseButtonIcons: jest.fn(),
      }));
      jest.doMock('../../src/constants.js', () => ({
        __esModule: true,
        BASE_RECONNECT_DELAY_MS: 1000,
        MAX_RECONNECT_DELAY_MS: 8000,
        ...constants,
      }));

      // The renderer tells main it is ready when init() is done; until then the panel, the toasts
      // and the status are still being drawn. If init() fails instead, the renderer logs why.
      // The bridge is wrapped, not given a new implementation, so whatever configureApi set up for
      // it still answers, a one-off answer included, and the call is still seen.
      const initDone = new Promise((resolve, reject) => {
        const signalReady = electronAPI.signalRendererReady;
        if (typeof signalReady === 'function') {
          electronAPI.signalRendererReady = jest.fn((...args) => {
            resolve();
            return signalReady(...args);
          });
        }
        log.error.mockImplementation((message, error) => {
          if (message === 'Error in DOMContentLoaded handler:') reject(error);
        });
      });

      require('../../renderer.js');
      window.dispatchEvent(new Event('DOMContentLoaded'));
      await initDone;
      await flushAsync();
      Object.assign(harness, {
        electronAPI,
        websocket,
        state,
        log,
        ui: mockUi,
        uiUtils: mockUiUtils,
        dialogs: mockDialogs,
        settings: mockSettings,
        alerts: mockAlerts,
        hotkeys: mockHotkeys,
      });
      return harness;
    },

    cleanup() {
      jest.useRealTimers();
      lifetime.stop();
      jest.resetModules();
      delete window.electronAPI;
      document.body.innerHTML = '';
      // The wizard offers the Next card on this computer (src/next-steps-card.js); one test's
      // first run is not the next test's.
      try {
        window.localStorage.removeItem('ha-widget:next-steps');
      } catch {
        // A test that replaced the storage with one that throws.
      }
    },
  };
  return harness;
}

module.exports = {
  createRendererHarness,
  createRendererLifetime,
  warmUpRenderer,
  tokenConfig,
  oauthConfig,
  baseConfig,
  flushAsync,
};
