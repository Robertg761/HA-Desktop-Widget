/**
 * @jest-environment jsdom
 */

const EventEmitter = require('events');
const {
  createMockElectronAPI,
  resetMockElectronAPI,
  triggerMockEvent,
} = require('../mocks/electron.js');
const { createRendererLifetime, warmUpRenderer } = require('../helpers/renderer-harness');

describe('Renderer desktop pin waiting escape hatch', () => {
  // Stops what each test's renderer started (its timers and window and document listeners), so it
  // does not act on the next test's page. See tests/helpers/renderer-harness.js.
  const lifetime = createRendererLifetime();
  let mockElectronAPI;
  let mockLogger;
  let mockUi;
  let mockUiUtils;
  let mockWebsocket;

  const flushAsync = async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  const setDesktopPinDom = () => {
    document.body.innerHTML = `
      <div id="desktop-pin-content"></div>
      <div id="desktop-pin-empty" class="hidden">
        <div id="desktop-pin-empty-kicker"></div>
        <div id="desktop-pin-empty-title"></div>
        <div id="desktop-pin-empty-copy"></div>
      <div id="desktop-pin-empty-actions" class="hidden">
          <button id="desktop-pin-focus-btn" type="button">Focus Main</button>
        </div>
      </div>
      <div class="desktop-pin-resize-handle" data-corner="top-left" tabindex="0"></div>
      <div class="desktop-pin-resize-handle" data-corner="bottom-right" tabindex="0"></div>
    `;
  };

  const createUiMock = () => ({
    loadCameraPlayback: jest.fn(),
    initUpdateUI: jest.fn(),
    ensureEntityCacheScope: jest.fn(),
    renderActiveTab: jest.fn(() => {
      document.body.dataset.renderedMode = 'main';
      document.getElementById('desktop-pin-empty-actions')?.classList.add('hidden');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      if (focusBtn) focusBtn.disabled = true;
    }),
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
    getTickTargets: jest.fn(() => ({ hasVisibleTimers: false })),
    getDesktopPinTickTargets: jest.fn(() => ({
      timeVisible: false,
      hasVisibleTimers: false,
      mediaEntity: null,
      hasLiveDisplays: false,
    })),
    updateDesktopPinLiveDisplays: jest.fn(),
    refreshVisibleEntityCache: jest.fn(),
    executeHotkeyAction: jest.fn(),
    handleDesktopPinActionRequest: jest.fn(),
    updateMediaSeekBar: jest.fn(),
    callMediaTileService: jest.fn(),
    renderDesktopStrip: jest.fn(),
    renderDesktopPinnedTile: jest.fn((_entityId, entity, options = {}) => {
      document.body.dataset.renderedMode = 'desktop-pin';
      const emptyState = document.getElementById('desktop-pin-empty');
      const title = document.getElementById('desktop-pin-empty-title');
      const copy = document.getElementById('desktop-pin-empty-copy');
      const focusActions = document.getElementById('desktop-pin-empty-actions');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const hasConnectionIssue = !!options.connectionIssue;
      const normalizedState =
        typeof entity?.state === 'string' ? entity.state.trim().toLowerCase() : '';
      const entityDomain =
        typeof entity?.entity_id === 'string'
          ? entity.entity_id.split('.')[0]
          : typeof _entityId === 'string'
            ? _entityId.split('.')[0]
            : '';
      const supportedDomains = new Set([
        'light',
        'climate',
        'fan',
        'cover',
        'media_player',
        'camera',
        'timer',
        'sensor',
        'binary_sensor',
        'scene',
        'script',
        'switch',
        'input_boolean',
        'lock',
        'automation',
        'button',
        'number',
        'input_number',
        'select',
        'input_select',
        'person',
        'device_tracker',
        'weather',
        'vacuum',
      ]);
      const showWaitingState = !entity && !hasConnectionIssue;
      const showMissingState = !entity && !!options.hasSnapshot && !hasConnectionIssue;
      const showUnsupportedState =
        !!entityDomain && !supportedDomains.has(entityDomain) && !hasConnectionIssue;
      const showUnavailableState =
        !!entity &&
        (normalizedState === 'unavailable' ||
          (normalizedState === 'unknown' && entityDomain !== 'scene' && entityDomain !== 'script'));
      const showFallbackState =
        hasConnectionIssue || showUnsupportedState || showWaitingState || showUnavailableState;

      if (emptyState) {
        emptyState.classList.toggle('hidden', !showFallbackState);
        emptyState.dataset.state = hasConnectionIssue
          ? 'disconnected'
          : showUnsupportedState
            ? 'unsupported'
            : showUnavailableState
              ? 'unavailable'
              : showMissingState
                ? 'missing'
                : showWaitingState
                  ? 'waiting'
                  : 'ready';
      }
      if (title) {
        title.textContent = hasConnectionIssue
          ? 'Home Assistant unavailable'
          : showUnsupportedState
            ? 'Desktop pin not supported yet'
            : showUnavailableState
              ? 'Bedroom Light'
              : showMissingState
                ? 'Pinned entity not found'
                : showWaitingState
                  ? 'Waiting for first live update'
                  : 'Ready';
      }
      if (copy) {
        copy.textContent = hasConnectionIssue
          ? options.connectionIssue
          : showUnsupportedState
            ? `The ${entityDomain} domain does not have a desktop-pin profile yet.`
            : showUnavailableState
              ? "Home Assistant can't reach it right now."
              : showMissingState
                ? 'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
                : showWaitingState
                  ? 'Waiting for live Home Assistant data...'
                  : 'Live data available.';
      }
      if (focusActions) {
        focusActions.classList.toggle('hidden', !showFallbackState);
      }
      if (focusBtn) {
        focusBtn.disabled = !showFallbackState;
      }
    }),
  });

  const secondaryModule = jest.fn(() => ({}));
  const loadRenderer = async ({ bootstrapOverrides = {}, entityId = 'light.bedroom' } = {}) => {
    jest.resetModules();
    lifetime.start();
    setDesktopPinDom();

    resetMockElectronAPI();
    mockElectronAPI = createMockElectronAPI();
    mockElectronAPI.getDesktopPinBootstrap.mockResolvedValue({
      config: {
        homeAssistant: {
          url: 'http://homeassistant.local:8123',
        },
        ui: {},
      },
      connection: {
        hasUrl: true,
        hasToken: true,
        secureStoragePending: false,
      },
      entity: null,
      hasSnapshot: false,
      ...bootstrapOverrides,
    });
    window.electronAPI = mockElectronAPI;

    mockLogger = {
      errorHandler: { startCatching: jest.fn() },
      transports: { console: {} },
      info: jest.fn(),
      debug: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    mockUi = createUiMock();
    mockUiUtils = {
      showLoading: jest.fn(),
      setStatus: jest.fn(),
      initializeConnectionStatusTooltip: jest.fn(),
      applyTheme: jest.fn(),
      setCustomThemes: jest.fn(),
      applyAccentTheme: jest.fn(),
      applyBackgroundTheme: jest.fn(),
      applyUiPreferences: jest.fn(),
      applyWindowEffects: jest.fn(),
    };
    mockWebsocket = new EventEmitter();
    mockWebsocket.connect = jest.fn();
    mockWebsocket.request = jest.fn(() => ({ id: 1, catch: jest.fn() }));
    mockWebsocket.callService = jest.fn();
    mockWebsocket.close = jest.fn();
    mockWebsocket.ws = null;

    jest.doMock('../../src/logger.js', () => ({ __esModule: true, default: mockLogger }));
    jest.doMock('../../src/state.js', () => ({
      __esModule: true,
      default: {
        CONFIG: {},
        STATES: {},
        setConfig(nextConfig) {
          this.CONFIG = nextConfig;
        },
        setStates(nextStates) {
          this.STATES = nextStates;
        },
        setEntityState(entity) {
          this.STATES = {
            ...(this.STATES || {}),
            [entity.entity_id]: entity,
          };
        },
        setServices: jest.fn(),
        setAreas: jest.fn(),
        setUnitSystem: jest.fn(),
      },
    }));
    jest.doMock('../../src/websocket.js', () => ({ __esModule: true, default: mockWebsocket }));
    jest.doMock('../../src/hotkeys.js', () => ({ __esModule: true, renderHotkeysTab: jest.fn() }));
    jest.doMock('../../src/alerts.js', () => ({
      __esModule: true,
      checkEntityAlerts: jest.fn(),
      initializeEntityAlerts: jest.fn(),
    }));
    jest.doMock('../../src/ui.js', () => mockUi);
    for (const name of ['settings', 'settings-dialog', 'seasonal-effects', 'command-palette']) {
      jest.doMock(`../../src/${name}.js`, secondaryModule);
    }
    jest.doMock('../../src/ui-utils.js', () => mockUiUtils);
    jest.doMock('../../src/dialogs.js', () => ({ __esModule: true, showToast: jest.fn() }));
    jest.doMock('../../src/utils.js', () => ({
      __esModule: true,
      reconcileConfigEntityIds: jest.fn((config) => ({ changed: false, config })),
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
    }));

    window.history.replaceState(
      {},
      '',
      `http://localhost/?mode=desktop-pin&entityId=${bootstrapOverrides.strip ? 'strip:desk' : entityId}`
    );
    require('../../renderer.js');
    window.dispatchEvent(new Event('DOMContentLoaded'));
    await flushAsync();
  };

  const cleanup = () => lifetime.stop();

  warmUpRenderer(loadRenderer, cleanup);
  beforeEach(() => {
    jest.clearAllMocks();
  });
  afterEach(cleanup);

  it('never imports main-window dialogs or scenes, even on a tray request', async () => {
    await loadRenderer();
    triggerMockEvent('openSettings');
    await flushAsync();
    expect(secondaryModule).not.toHaveBeenCalled();
  });

  it('gives the pin the Home Assistant unit system from the bootstrap and from later updates', async () => {
    await loadRenderer({ bootstrapOverrides: { unitSystem: { temperature: '°F' } } });
    const state = require('../../src/state.js').default;

    expect(state.setUnitSystem).toHaveBeenLastCalledWith({ temperature: '°F' });

    triggerMockEvent('desktopPinUpdate', { unitSystem: { temperature: '°C', wind_speed: 'km/h' } });
    await flushAsync();

    expect(state.setUnitSystem).toHaveBeenLastCalledWith({
      temperature: '°C',
      wind_speed: 'km/h',
    });
  });

  it('shows bare degrees instead of the metric defaults until main has the unit system', async () => {
    await loadRenderer();
    const state = require('../../src/state.js').default;

    expect(state.setUnitSystem).toHaveBeenLastCalledWith({});

    state.setUnitSystem.mockClear();
    triggerMockEvent('desktopPinUpdate', { unitSystem: null });
    await flushAsync();
    expect(state.setUnitSystem).toHaveBeenLastCalledWith({});

    // An update that does not mention the unit system leaves what the pin already has.
    state.setUnitSystem.mockClear();
    triggerMockEvent('desktopPinUpdate', { hasSnapshot: true });
    await flushAsync();
    expect(state.setUnitSystem).not.toHaveBeenCalled();
  });

  it('replaces the strip snapshot on layout changes and never opens a separate connection', async () => {
    const light = { entity_id: 'light.bedroom', state: 'on', attributes: {} };
    const strip = {
      orientation: 'horizontal',
      entityIds: ['light.bedroom', 'switch.desk'],
      states: { 'light.bedroom': light },
    };
    await loadRenderer({ bootstrapOverrides: { strip, hasSnapshot: true } });
    const state = require('../../src/state.js').default;
    expect(state.STATES).toEqual(strip.states);
    expect(mockUi.renderDesktopStrip).toHaveBeenCalledWith(strip, {
      hasSnapshot: true,
      connectionIssue: '',
    });
    const next = { ...strip, orientation: 'vertical', states: {} };
    triggerMockEvent('desktopPinUpdate', { entityId: 'strip:desk', strip: next, editMode: true });
    await flushAsync();
    expect(state.STATES).toEqual({});
    expect(mockUi.renderDesktopStrip).toHaveBeenLastCalledWith(next, expect.anything());
    expect(document.getElementById('desktop-pin-content').hasAttribute('inert')).toBe(true);
    expect(mockWebsocket.connect).not.toHaveBeenCalled();
    expect(mockUi.renderDesktopPinnedTile).not.toHaveBeenCalled();
  });

  it('keeps Focus Main visible and wired during a cold desktop-pin start', async () => {
    await loadRenderer();

    const focusActions = document.getElementById('desktop-pin-empty-actions');
    const focusBtn = document.getElementById('desktop-pin-focus-btn');

    expect(mockUi.renderDesktopPinnedTile).toHaveBeenCalledWith('light.bedroom', null, {
      hasSnapshot: false,
      connectionIssue: '',
    });
    expect(document.body.dataset.renderedMode).toBe('desktop-pin');
    expect(focusActions?.classList.contains('hidden')).toBe(false);
    expect(focusBtn?.disabled).toBe(false);
    expect(mockWebsocket.connect).not.toHaveBeenCalled();
    expect(mockElectronAPI.getConfig).not.toHaveBeenCalled();
    expect(mockElectronAPI.signalRendererReady).not.toHaveBeenCalled();

    focusBtn.click();

    expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
      'light.bedroom',
      'focus-main'
    );
  });

  it('replaces cached controls when runtime connection health changes and restores them on recovery', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        hasSnapshot: true,
        entity: { entity_id: 'light.bedroom', state: 'on', attributes: {} },
      },
    });
    for (const runtimeState of ['disconnected', 'connecting', 'auth-failed']) {
      triggerMockEvent('desktopPinUpdate', {
        connection: { hasUrl: true, hasToken: true, runtimeState },
      });
      await flushAsync();
      expect(mockUi.renderDesktopPinnedTile).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.anything(),
        expect.objectContaining({
          connectionIssue: expect.stringMatching(
            runtimeState === 'auth-failed' ? /Authentication failed/ : /Disconnected/
          ),
        })
      );
    }
    triggerMockEvent('desktopPinUpdate', {
      connection: { hasUrl: true, hasToken: true, runtimeState: 'connected' },
    });
    await flushAsync();
    expect(mockUi.renderDesktopPinnedTile).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.anything(),
      expect.objectContaining({ connectionIssue: '' })
    );
  });

  it('uses connection flags instead of requiring a token in renderer config', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        connection: {
          hasUrl: true,
          hasToken: false,
          secureStoragePending: false,
        },
      },
    });

    expect(mockUi.renderDesktopPinnedTile).toHaveBeenLastCalledWith('light.bedroom', null, {
      hasSnapshot: false,
      // A pin has no Settings button; it sends the person to the widget.
      connectionIssue: 'No access token is saved. Open the widget to enter one.',
    });
    expect(mockElectronAPI.getConfig).not.toHaveBeenCalled();
  });

  it.each([
    ['offline', 'disconnected', /^Disconnected from Home Assistant/],
    ['reauth_required', 'disconnected', /authorization expired\. Reconnect with Home Assistant/],
    ['connected', 'auth-failed', /rejected the authorization for this app/],
  ])(
    'never asks a Home Assistant authorization user for a token (%s, %s)',
    async (oauthStatus, runtimeState, expected) => {
      await loadRenderer({
        bootstrapOverrides: {
          connection: {
            hasUrl: true,
            hasToken: oauthStatus === 'connected',
            secureStoragePending: false,
            runtimeState,
            authMethod: 'oauth',
            oauthStatus,
          },
        },
      });

      const { connectionIssue } = mockUi.renderDesktopPinnedTile.mock.calls.at(-1)[2];
      expect(connectionIssue).toMatch(expected);
      expect(connectionIssue).not.toMatch(/token/i);
    }
  );

  it('clears the connection warning when main reports that credentials are ready', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        connection: {
          hasUrl: true,
          hasToken: false,
          secureStoragePending: false,
        },
      },
    });

    triggerMockEvent('desktopPinUpdate', {
      entityId: 'light.bedroom',
      connection: {
        hasUrl: true,
        hasToken: true,
        secureStoragePending: false,
      },
    });
    await flushAsync();

    expect(mockUi.renderDesktopPinnedTile).toHaveBeenLastCalledWith('light.bedroom', null, {
      hasSnapshot: false,
      connectionIssue: '',
    });
  });

  it('hides Focus Main once live entity data is available', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        entity: {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
          },
        },
        hasSnapshot: true,
      },
    });

    const emptyState = document.getElementById('desktop-pin-empty');
    const focusActions = document.getElementById('desktop-pin-empty-actions');
    const focusBtn = document.getElementById('desktop-pin-focus-btn');

    expect(document.body.dataset.renderedMode).toBe('desktop-pin');
    expect(emptyState?.classList.contains('hidden')).toBe(true);
    expect(focusActions?.classList.contains('hidden')).toBe(true);
    expect(focusBtn?.disabled).toBe(true);
  });

  it('shows the missing-entity fallback after a snapshot no longer includes the pin target', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        entity: null,
        hasSnapshot: true,
      },
    });

    const emptyState = document.getElementById('desktop-pin-empty');
    const title = document.getElementById('desktop-pin-empty-title');
    const copy = document.getElementById('desktop-pin-empty-copy');
    const focusActions = document.getElementById('desktop-pin-empty-actions');
    const focusBtn = document.getElementById('desktop-pin-focus-btn');

    expect(emptyState?.dataset.state).toBe('missing');
    expect(title?.textContent).toBe('Pinned entity not found');
    expect(copy?.textContent).toBe(
      'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
    );
    expect(focusActions?.classList.contains('hidden')).toBe(false);
    expect(focusBtn?.disabled).toBe(false);

    focusBtn.click();

    expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
      'light.bedroom',
      'focus-main'
    );
  });

  it('keeps unavailable entities on the fallback surface with Focus Main available', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        entity: {
          entity_id: 'light.bedroom',
          state: 'unavailable',
          attributes: {
            friendly_name: 'Bedroom Light',
          },
        },
        hasSnapshot: true,
      },
    });

    const emptyState = document.getElementById('desktop-pin-empty');
    const title = document.getElementById('desktop-pin-empty-title');
    const copy = document.getElementById('desktop-pin-empty-copy');
    const focusActions = document.getElementById('desktop-pin-empty-actions');
    const focusBtn = document.getElementById('desktop-pin-focus-btn');

    expect(emptyState?.dataset.state).toBe('unavailable');
    expect(title?.textContent).toBe('Bedroom Light');
    expect(copy?.textContent).toBe("Home Assistant can't reach it right now.");
    expect(focusActions?.classList.contains('hidden')).toBe(false);
    expect(focusBtn?.disabled).toBe(false);
  });

  it('shows an explicit unsupported fallback for unsupported desktop-pin domains', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        entity: {
          entity_id: 'calendar.family',
          state: 'on',
          attributes: {
            friendly_name: 'Family Calendar',
          },
        },
        hasSnapshot: true,
      },
    });

    const emptyState = document.getElementById('desktop-pin-empty');
    const title = document.getElementById('desktop-pin-empty-title');
    const copy = document.getElementById('desktop-pin-empty-copy');
    const focusActions = document.getElementById('desktop-pin-empty-actions');
    const focusBtn = document.getElementById('desktop-pin-focus-btn');

    expect(emptyState?.dataset.state).toBe('unsupported');
    expect(title?.textContent).toBe('Desktop pin not supported yet');
    expect(copy?.textContent).toBe('The calendar domain does not have a desktop-pin profile yet.');
    expect(focusActions?.classList.contains('hidden')).toBe(false);
    expect(focusBtn?.disabled).toBe(false);
  });

  it('shows a disconnected fallback after a cold-start connection failure', async () => {
    await loadRenderer();

    mockWebsocket.emit('error', new Error('Could not establish WebSocket connection'));
    await flushAsync();

    const focusActions = document.getElementById('desktop-pin-empty-actions');
    const focusBtn = document.getElementById('desktop-pin-focus-btn');
    const emptyState = document.getElementById('desktop-pin-empty');
    const copy = document.getElementById('desktop-pin-empty-copy');

    expect(mockUi.renderDesktopPinnedTile).toHaveBeenCalledTimes(2);
    expect(mockUi.renderActiveTab).not.toHaveBeenCalled();
    expect(document.body.dataset.renderedMode).toBe('desktop-pin');
    expect(emptyState?.dataset.state).toBe('disconnected');
    expect(copy?.textContent).toBe(
      'Unable to reach Home Assistant. Check your network or Home Assistant URL.'
    );
    expect(focusActions?.classList.contains('hidden')).toBe(false);
    expect(focusBtn?.disabled).toBe(false);

    focusBtn.click();

    expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
      'light.bedroom',
      'focus-main'
    );
  });

  it('replaces cached live controls with the disconnected fallback after a connection failure', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        entity: {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
          },
        },
        hasSnapshot: true,
      },
    });

    mockWebsocket.emit('error', new Error('Could not establish WebSocket connection'));
    await flushAsync();

    const emptyState = document.getElementById('desktop-pin-empty');
    const title = document.getElementById('desktop-pin-empty-title');
    const copy = document.getElementById('desktop-pin-empty-copy');
    const focusActions = document.getElementById('desktop-pin-empty-actions');
    const focusBtn = document.getElementById('desktop-pin-focus-btn');

    expect(mockUi.renderDesktopPinnedTile).toHaveBeenLastCalledWith(
      'light.bedroom',
      expect.objectContaining({
        entity_id: 'light.bedroom',
      }),
      {
        hasSnapshot: true,
        connectionIssue:
          'Unable to reach Home Assistant. Check your network or Home Assistant URL.',
      }
    );
    expect(emptyState?.dataset.state).toBe('disconnected');
    expect(title?.textContent).toBe('Home Assistant unavailable');
    expect(copy?.textContent).toBe(
      'Unable to reach Home Assistant. Check your network or Home Assistant URL.'
    );
    expect(focusActions?.classList.contains('hidden')).toBe(false);
    expect(focusBtn?.disabled).toBe(false);
  });

  it('runs a local tick so pinned countdowns stay live without entity updates', async () => {
    await loadRenderer({
      bootstrapOverrides: {
        entity: {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
          },
        },
        hasSnapshot: true,
      },
    });

    // A static tile is ticked over but never repainted.
    expect(mockUi.getDesktopPinTickTargets).toHaveBeenCalledWith('light.bedroom');
    expect(mockUi.updateDesktopPinLiveDisplays).not.toHaveBeenCalled();
    expect(mockUi.updateTimerDisplays).not.toHaveBeenCalled();

    mockUi.getDesktopPinTickTargets.mockReturnValue({
      timeVisible: false,
      hasVisibleTimers: true,
      mediaEntity: null,
      hasLiveDisplays: true,
    });

    triggerMockEvent('desktopPinUpdate', {
      entityId: 'light.bedroom',
      entity: {
        entity_id: 'light.bedroom',
        state: 'on',
        attributes: { friendly_name: 'Bedroom Light' },
      },
    });
    await flushAsync();

    expect(mockUi.updateDesktopPinLiveDisplays).toHaveBeenCalled();
  });
  it('labels the edit-mode hint in the active language', async () => {
    await loadRenderer();
    const content = document.getElementById('desktop-pin-content');
    expect(content.getAttribute('data-edit-hint')).toBe('Drag or resize');

    require('../../src/i18n.js').setLocaleBootstrap({
      activeLocale: 'de',
      messages: { 'Drag or resize': 'Ziehen oder Größe ändern' },
    });
    triggerMockEvent('desktopPinUpdate', {
      entityId: 'light.bedroom',
      entity: { entity_id: 'light.bedroom', state: 'on', attributes: {} },
    });
    await flushAsync();

    expect(content.getAttribute('data-edit-hint')).toBe('Ziehen oder Größe ändern');
    const styles = require('fs').readFileSync(
      require('path').join(__dirname, '../../styles.css'),
      'utf8'
    );
    expect(styles).toMatch(
      /\.desktop-pin-edit-mode \.desktop-pin-content::after \{[^}]*content: attr\(data-edit-hint\);/
    );
  });
  describe('a pin that was just made', () => {
    const update = (extra = {}) =>
      triggerMockEvent('desktopPinUpdate', {
        entityId: 'light.bedroom',
        entity: { entity_id: 'light.bedroom', state: 'on', attributes: {} },
        ...extra,
      });

    it('wears a ring for a moment when main says it is new, then loses it', async () => {
      await loadRenderer();
      expect(document.body.classList.contains('desktop-pin-new')).toBe(false);
      jest.useFakeTimers();
      try {
        update({ type: 'bootstrap', highlight: true });
        await Promise.resolve();
        expect(document.body.classList.contains('desktop-pin-new')).toBe(true);

        // Later updates (its state, its place) do not end it early or start it again, and it
        // is still there when the longest toast about it (4.2 s) has gone.
        jest.advanceTimersByTime(4300);
        update({ type: 'entity' });
        await Promise.resolve();
        expect(document.body.classList.contains('desktop-pin-new')).toBe(true);

        jest.advanceTimersByTime(800);
        expect(document.body.classList.contains('desktop-pin-new')).toBe(false);
      } finally {
        jest.useRealTimers();
      }
    });

    it('wears none when it is an old pin starting with the app', async () => {
      await loadRenderer();
      update({ type: 'bootstrap' });
      await flushAsync();
      expect(document.body.classList.contains('desktop-pin-new')).toBe(false);
    });

    it('draws the ring over the pin without taking its clicks, and holds it still for reduced motion', () => {
      const styles = require('fs').readFileSync(
        require('path').join(__dirname, '../../styles.css'),
        'utf8'
      );
      const rule = styles.match(
        /body\.desktop-pin-mode\.desktop-pin-new \.desktop-pin-shell::after \{([^}]*)\}/
      )?.[1];
      expect(rule).toMatch(/border: 3px solid var\(--accent\);/);
      expect(rule).toMatch(/pointer-events: none;/);
      // The pulse ends on a full ring, which is what a zero-length animation leaves showing.
      expect(styles).toMatch(
        /@keyframes desktop-pin-new-ring \{\s*0%,\s*100% \{\s*opacity: 1;\s*\}/
      );
    });
  });

  it('reloads its translations when the language setting changes', async () => {
    await loadRenderer();
    const content = document.getElementById('desktop-pin-content');
    expect(content.getAttribute('data-edit-hint')).toBe('Drag or resize');

    mockElectronAPI.getLocaleBootstrap.mockResolvedValue({
      languageSetting: 'de',
      activeLocale: 'de',
      messages: { 'Drag or resize': 'Ziehen oder Größe ändern' },
    });
    triggerMockEvent('desktopPinUpdate', {
      type: 'config',
      entityId: 'light.bedroom',
      config: {
        homeAssistant: { url: 'http://homeassistant.local:8123' },
        ui: { language: 'de' },
      },
    });
    await flushAsync();

    expect(content.getAttribute('data-edit-hint')).toBe('Ziehen oder Größe ändern');
  });

  describe('the notice that the desktop decides where a tile sits', () => {
    const bootstrap = (supportsWindowPositioning, canDrag) => ({
      editMode: true,
      supportsWindowPositioning,
      config: {
        homeAssistant: { url: 'http://homeassistant.local:8123' },
        ui: {},
        desktopCapabilities: { layerMode: !supportsWindowPositioning, canDrag },
      },
    });

    it.each([
      ['shows it on native Wayland or a layer surface the app cannot drag', false, false, true],
      ['hides it on a layer surface on Hyprland, which the app drags itself', false, true, false],
      ['hides it where the app places windows', true, false, false],
    ])('%s', async (_, supportsWindowPositioning, canDrag, shown) => {
      await loadRenderer({ bootstrapOverrides: bootstrap(supportsWindowPositioning, canDrag) });
      expect(document.body.classList.contains('desktop-pin-compositor-placement')).toBe(shown);
    });

    // The notice itself only fits a pin 240px wide, so the default pin says it with its hint: a
    // drag there looks as if it works and is gone at the next start.
    it('swaps "Drag or resize" for a hint that does not invite a drag, at every size', async () => {
      await loadRenderer({ bootstrapOverrides: bootstrap(false, false) });
      const content = document.getElementById('desktop-pin-content');
      expect(content.getAttribute('data-resize-hint')).toBe('Resize only');

      const styles = require('fs').readFileSync(
        require('path').join(__dirname, '../../styles.css'),
        'utf8'
      );
      const rule = styles.match(
        /body\.desktop-pin-mode\.desktop-pin-edit-mode\.desktop-pin-compositor-placement\s+\.desktop-pin-content::after \{([^}]*)\}/
      );
      expect(rule?.[1]).toMatch(/content: attr\(data-resize-hint\);/);
      // At the top level (a rule in a media query is indented), so the default 168x148 pin has it.
      expect(styles[rule.index - 1]).toBe('\n');
    });
  });

  it('takes the tile out of the focus order while it is being arranged', async () => {
    await loadRenderer({ bootstrapOverrides: { editMode: true } });
    const content = document.getElementById('desktop-pin-content');
    const empty = document.getElementById('desktop-pin-empty');
    // pointer-events: none stops the mouse; inert is what stops Tab, Enter and Space.
    expect(content.hasAttribute('inert')).toBe(true);
    expect(empty.hasAttribute('inert')).toBe(true);

    triggerMockEvent('desktopPinUpdate', { entityId: 'light.bedroom', editMode: false });
    await flushAsync();

    expect(content.hasAttribute('inert')).toBe(false);
    expect(empty.hasAttribute('inert')).toBe(false);
  });

  describe('resizing from a corner handle', () => {
    const bounds = { x: 100, y: 100, width: 168, height: 148 };
    const pointer = (type, screenX, screenY) =>
      new MouseEvent(type, { screenX, screenY, bubbles: true, cancelable: true });
    const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 40));

    it('sends the size the drag asks for while it moves, then once more to finish it', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true, pinBounds: bounds } });
      const handle = document.querySelector('[data-corner="bottom-right"]');

      handle.dispatchEvent(pointer('pointerdown', 500, 400));
      window.dispatchEvent(pointer('pointermove', 540, 420));
      await nextFrame();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenLastCalledWith('light.bedroom', {
        width: 208,
        height: 168,
        resize: { corner: 'bottom-right', final: false },
      });

      window.dispatchEvent(pointer('pointerup', 540, 420));
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenLastCalledWith('light.bedroom', {
        width: 208,
        height: 168,
        resize: { corner: 'bottom-right', final: true },
      });
    });

    it('measures a left-handle drag as shrinking and does not send a position', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true, pinBounds: bounds } });
      const handle = document.querySelector('[data-corner="top-left"]');

      handle.dispatchEvent(pointer('pointerdown', 500, 400));
      window.dispatchEvent(pointer('pointermove', 530, 410));
      await nextFrame();
      window.dispatchEvent(pointer('pointerup', 530, 410));
      await flushAsync();

      const [, sent] = mockElectronAPI.updateDesktopPinBounds.mock.calls[0];
      expect(sent).toEqual({
        width: 138,
        height: 138,
        resize: { corner: 'top-left', final: false },
      });
    });

    it('finishes nothing when the handle was only pressed', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true, pinBounds: bounds } });
      const handle = document.querySelector('[data-corner="bottom-right"]');
      handle.dispatchEvent(pointer('pointerdown', 500, 400));
      window.dispatchEvent(pointer('pointerup', 500, 400));
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).not.toHaveBeenCalled();
    });

    it('resizes a step per arrow key and a larger one with Shift', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true, pinBounds: bounds } });
      const handle = document.querySelector('[data-corner="bottom-right"]');

      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenLastCalledWith('light.bedroom', {
        width: 176,
        height: 148,
        resize: { corner: 'bottom-right', final: true },
      });

      mockElectronAPI.updateDesktopPinBounds.mockClear();
      handle.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true })
      );
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenLastCalledWith('light.bedroom', {
        width: 176,
        height: 180,
        resize: { corner: 'bottom-right', final: true },
      });
    });

    it('builds each arrow press on the size the one before asked for, however fast they repeat', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true, pinBounds: bounds } });
      const handle = document.querySelector('[data-corner="bottom-right"]');
      // Main answers slowly: every key repeat arrives before the first reply.
      const replies = [];
      mockElectronAPI.updateDesktopPinBounds.mockImplementation(
        (_entityId, sent) =>
          new Promise((resolve) => {
            replies.push(() => resolve({ success: true, pinBounds: { ...bounds, ...sent } }));
          })
      );

      const press = (key) =>
        handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      press('ArrowRight');
      press('ArrowRight');
      press('ArrowRight');
      await flushAsync();
      // One request is out; the other two steps wait for it and go together.
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenCalledTimes(1);
      expect(mockElectronAPI.updateDesktopPinBounds.mock.calls[0][1].width).toBe(176);

      replies.shift()();
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenCalledTimes(2);
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenLastCalledWith('light.bedroom', {
        width: 192,
        height: 148,
        resize: { corner: 'bottom-right', final: true },
      });

      // Nothing waits any more, so the next press starts from the size Main confirmed.
      replies.shift()();
      await flushAsync();
      press('ArrowDown');
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenLastCalledWith('light.bedroom', {
        width: 192,
        height: 156,
        resize: { corner: 'bottom-right', final: true },
      });
      replies.shift()();
      await flushAsync();
    });

    it('starts again from the confirmed size after a step Main could not apply', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true, pinBounds: bounds } });
      const handle = document.querySelector('[data-corner="bottom-right"]');
      mockElectronAPI.updateDesktopPinBounds.mockImplementationOnce(() =>
        Promise.reject(new Error('save failed'))
      );
      const press = (key) =>
        handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

      press('ArrowRight');
      await flushAsync();
      // The failed request left the bounds as they were.
      press('ArrowRight');
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenLastCalledWith('light.bedroom', {
        width: 176,
        height: 148,
        resize: { corner: 'bottom-right', final: true },
      });
    });

    it('loads the pin socket and allows corner resizing in normal camera mode', async () => {
      await loadRenderer({
        entityId: 'camera.door',
        bootstrapOverrides: { editMode: false, pinBounds: { width: 384, height: 216 } },
      });
      expect(mockUi.loadCameraPlayback).toHaveBeenCalledWith(
        expect.objectContaining({ subscribeMessage: expect.any(Function) })
      );
      const handle = document.querySelector('[data-corner="bottom-right"]');
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenCalledWith('camera.door', {
        width: 392,
        height: 216,
        resize: { corner: 'bottom-right', final: true },
      });
    });

    it('ignores the handles outside edit mode', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: false, pinBounds: bounds } });
      expect(mockUi.loadCameraPlayback).not.toHaveBeenCalled();
      const handle = document.querySelector('[data-corner="bottom-right"]');
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      handle.dispatchEvent(pointer('pointerdown', 500, 400));
      window.dispatchEvent(pointer('pointermove', 540, 420));
      await nextFrame();
      expect(mockElectronAPI.updateDesktopPinBounds).not.toHaveBeenCalled();
    });
  });

  describe('nudging the pin with the arrow keys', () => {
    const press = (key, options = {}) =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
      );

    it('moves the pin a pixel per press, 10 with Shift', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true } });

      press('ArrowLeft');
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).toHaveBeenLastCalledWith('light.bedroom', {
        dx: -1,
        dy: 0,
      });
      press('ArrowDown', { shiftKey: true });
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).toHaveBeenLastCalledWith('light.bedroom', {
        dx: 0,
        dy: 10,
      });
    });

    it('adds up the presses that arrive while a nudge is being saved', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true } });
      const replies = [];
      mockElectronAPI.nudgeDesktopPin.mockImplementation(
        () => new Promise((resolve) => replies.push(() => resolve({ success: true })))
      );

      press('ArrowRight');
      press('ArrowRight');
      press('ArrowUp');
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).toHaveBeenCalledTimes(1);

      replies.shift()();
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).toHaveBeenCalledTimes(2);
      expect(mockElectronAPI.nudgeDesktopPin).toHaveBeenLastCalledWith('light.bedroom', {
        dx: 1,
        dy: -1,
      });
      replies.shift()();
      await flushAsync();
    });

    it('leaves the arrow keys alone outside edit mode and with Alt, Ctrl or Command', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: false } });
      press('ArrowRight');
      triggerMockEvent('desktopPinUpdate', { entityId: 'light.bedroom', editMode: true });
      await flushAsync();
      press('ArrowRight', { altKey: true });
      press('ArrowRight', { ctrlKey: true });
      press('ArrowRight', { metaKey: true });
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).not.toHaveBeenCalled();
    });

    it('does nothing where the desktop decides where the pin sits', async () => {
      await loadRenderer({
        bootstrapOverrides: { editMode: true, supportsWindowPositioning: false },
      });
      press('ArrowRight');
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).not.toHaveBeenCalled();
    });

    it('does not nudge the pin from a handle that is not ready to resize yet', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true, pinBounds: null } });
      document
        .querySelector('[data-corner="bottom-right"]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).not.toHaveBeenCalled();
    });

    it('keeps working after a nudge that failed before it was sent', async () => {
      await loadRenderer({ bootstrapOverrides: { editMode: true } });
      mockElectronAPI.nudgeDesktopPin.mockImplementationOnce(() => {
        throw new Error('bridge gone');
      });
      press('ArrowRight');
      await flushAsync();
      press('ArrowLeft');
      await flushAsync();
      expect(mockElectronAPI.nudgeDesktopPin).toHaveBeenCalledTimes(2);
      expect(mockElectronAPI.nudgeDesktopPin).toHaveBeenLastCalledWith('light.bedroom', {
        dx: -1,
        dy: 0,
      });
    });

    it('does not nudge the pin when an arrow key resizes it from a handle', async () => {
      await loadRenderer({
        bootstrapOverrides: { editMode: true, pinBounds: { x: 0, y: 0, width: 168, height: 148 } },
      });
      document
        .querySelector('[data-corner="bottom-right"]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await flushAsync();
      expect(mockElectronAPI.updateDesktopPinBounds).toHaveBeenCalled();
      expect(mockElectronAPI.nudgeDesktopPin).not.toHaveBeenCalled();
    });
  });
});
