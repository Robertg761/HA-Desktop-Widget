/**
 * @jest-environment jsdom
 */

const { triggerMockEvent } = require('../mocks/electron.js');
const { createRendererHarness, warmUpRenderer } = require('../helpers/renderer-harness');

describe('Renderer Home Assistant connection lifecycle', () => {
  const harness = createRendererHarness();
  const { baseConfig, oauthConfig, tokenConfig, flushAsync, panelText, findButton } = harness;
  let mockElectronAPI;
  let mockState;
  let mockWebsocket;
  let mockUiUtils;
  let mockDialogs;
  let mockAlerts;
  let mockLog;
  let mockUi;

  // Fixed ids for the four startup requests, whatever order they go out in; others count from 20.
  const STARTUP_REQUEST_IDS = {
    get_states: 10,
    get_services: 11,
    'config/area_registry/list': 12,
    get_config: 13,
  };
  const connectSuccessfully = () => {
    let requestId = 20;
    mockWebsocket.request.mockImplementation((payload) => {
      const request = new Promise(() => {});
      request.id = STARTUP_REQUEST_IDS[payload.type] ?? requestId++;
      return request;
    });
    mockWebsocket.emit('message', { type: 'auth_ok' });
    mockWebsocket.emit('message', { type: 'result', id: 10, success: true, result: [] });
    mockWebsocket.connected = true;
  };

  const loadRenderer = async ({ config = oauthConfig(), configureApi } = {}) => {
    await harness.load({
      config,
      configureApi,
      settings: { revealUpdateStatus: jest.fn() },
      constants: { WS_INITIAL_STATES_TIMEOUT_MS: 90000 },
    });
    ({
      electronAPI: mockElectronAPI,
      state: mockState,
      websocket: mockWebsocket,
      uiUtils: mockUiUtils,
      dialogs: mockDialogs,
      alerts: mockAlerts,
      log: mockLog,
      ui: mockUi,
    } = harness);
  };

  warmUpRenderer(loadRenderer, () => harness.cleanup());
  // A renderer a test has finished with stays on the window: a timer or listener it left (Retry's
  // "Retrying..." moment, the network coming back) would act on the next test's page and draw its
  // own, older, state there. cleanup() stops everything the test's renderer started.
  afterEach(() => harness.cleanup());

  describe('rejected or expired Home Assistant authorization', () => {
    const reauthConfig = () =>
      oauthConfig({
        token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        oauthStatus: 'reauth_required',
        oauthAuthorizationId: undefined,
      });

    it('refreshes the authorization instead of blaming a token when Home Assistant rejects it', async () => {
      await loadRenderer({
        configureApi(api) {
          api.refreshHomeAssistantOAuth.mockImplementation(async () => {
            // Main's config broadcast arrives as its own IPC event, after the call was made.
            await Promise.resolve();
            triggerMockEvent('configUpdated', oauthConfig({ token: 'access-token-2' }));
            return { success: true, oauthStatus: 'connected' };
          });
        },
      });
      connectSuccessfully();
      mockWebsocket.connected = false;

      mockWebsocket.emit('message', { type: 'auth_invalid' });
      expect(panelText()).toContain('Refreshing Home Assistant authorization...');
      await flushAsync();

      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(mockDialogs.showToast.mock.calls)).not.toMatch(/token/i);
    });

    it('closes the connection when main says the authorization is gone while connected', async () => {
      await loadRenderer();
      connectSuccessfully();
      mockWebsocket.close.mockClear();

      triggerMockEvent('configUpdated', reauthConfig());
      await flushAsync();

      expect(mockWebsocket.close).toHaveBeenCalled();
      expect(panelText()).toContain('Home Assistant authorization expired');
    });

    it('asks to reconnect when Home Assistant revoked the authorization', async () => {
      Element.prototype.scrollIntoView = jest.fn();
      await loadRenderer({
        configureApi(api) {
          api.refreshHomeAssistantOAuth.mockImplementation(async () => {
            triggerMockEvent('configUpdated', reauthConfig());
            return { success: true, oauthStatus: 'reauth_required' };
          });
        },
      });
      connectSuccessfully();
      mockWebsocket.connected = false;

      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();

      expect(panelText()).toContain('Home Assistant authorization expired');
      expect(panelText()).not.toMatch(/token/i);
      expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
      expect(mockUiUtils.setStatus).toHaveBeenLastCalledWith(
        false,
        'Home Assistant authorization expired. Reconnect with Home Assistant in Settings.'
      );
      expect(mockElectronAPI.publishHaConnectionState).toHaveBeenLastCalledWith('auth-failed');
      expect(document.getElementById('first-run-onboarding')).toBeNull();
      expect(
        require('../../src/settings.js').refreshHomeAssistantAuthStatus
      ).not.toHaveBeenCalled();

      // Like main, broadcast the new authorization before answering the pairing request.
      mockElectronAPI.startHomeAssistantOAuth.mockImplementation(async () => {
        const nextConfig = oauthConfig({ oauthAuthorizationId: 'authorization-2' });
        triggerMockEvent('configUpdated', nextConfig);
        return { success: true, config: nextConfig };
      });
      findButton('Reconnect with Home Assistant').click();
      await flushAsync();
      expect(mockElectronAPI.startHomeAssistantOAuth).toHaveBeenCalledWith('http://ha.local:8123');
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(2);
      expect(panelText()).not.toContain('authorization expired');
    });

    it('does not loop when Home Assistant also rejects the refreshed token', async () => {
      await loadRenderer({
        configureApi(api) {
          api.refreshHomeAssistantOAuth.mockImplementation(async () => {
            triggerMockEvent('configUpdated', oauthConfig({ token: 'access-token-2' }));
            return { success: true, oauthStatus: 'connected' };
          });
        },
      });
      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();
      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();

      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      expect(panelText()).toContain('Home Assistant rejected the authorization for this app.');
      expect(findButton('Reconnect with Home Assistant')).toBeTruthy();
      expect(panelText()).not.toMatch(/token/i);

      findButton('Retry').click();
      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();
      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(2);
    });

    it('keeps the token wording and no refresh for legacy token users', async () => {
      await loadRenderer({ config: tokenConfig() });
      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();

      expect(mockElectronAPI.refreshHomeAssistantOAuth).not.toHaveBeenCalled();
      // The title says "Authentication failed", so the paragraph under it only says what to do.
      expect(document.querySelector('.widget-state-title').textContent).toBe(
        'Authentication failed'
      );
      expect(document.querySelector('.widget-state-copy').textContent).not.toMatch(
        /^Authentication failed/
      );
      expect(panelText()).toContain('token in Settings.');
    });

    it('opens on a reconnect prompt, not the welcome wizard, after a revoke while closed', async () => {
      await loadRenderer({ config: reauthConfig() });

      expect(document.getElementById('first-run-onboarding')).toBeNull();
      expect(panelText()).toContain('Home Assistant authorization expired');
      expect(findButton('Reconnect with Home Assistant')).toBeTruthy();
      expect(mockWebsocket.connect).not.toHaveBeenCalled();

      let finishPairing;
      mockElectronAPI.startHomeAssistantOAuth.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishPairing = resolve;
          })
      );
      findButton('Reconnect with Home Assistant').click();
      await flushAsync();
      // The bar says only what has happened: nothing is waited for before the browser opened.
      expect(panelText()).toContain('Checking the address...');
      triggerMockEvent('homeAssistantOAuthProgress', { stage: 'waiting-for-approval' });
      expect(panelText()).toContain('Waiting for you to approve in your browser...');
      triggerMockEvent('homeAssistantOAuthProgress', { stage: 'finishing' });
      expect(panelText()).toContain('Finishing sign-in...');
      findButton('Cancel').click();
      expect(mockElectronAPI.cancelHomeAssistantOAuth).toHaveBeenCalled();

      finishPairing({ success: true, config: oauthConfig({ oauthAuthorizationId: 'auth-2' }) });
      await flushAsync();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
      expect(document.getElementById('first-run-onboarding')).toBeNull();
    });

    it('explains an unreachable server in the reconnect prompt', async () => {
      await loadRenderer({ config: reauthConfig() });
      // The shape main returns through the preload bridge.
      mockElectronAPI.startHomeAssistantOAuth.mockResolvedValue({
        success: false,
        code: 'OAUTH_SERVER_UNREACHABLE',
        error: 'Could not reach Home Assistant at that URL',
      });

      findButton('Reconnect with Home Assistant').click();
      await flushAsync();

      expect(panelText()).toContain('Could not reach Home Assistant at that URL.');
      expect(findButton('Reconnect with Home Assistant')).toBeTruthy();
      // An unreachable server is an outcome to report, not a fault in the widget.
      const logged = (spy) =>
        spy.mock.calls.some(
          ([label]) => label === 'Failed to reconnect Home Assistant authorization:'
        );
      expect(logged(mockLog.warn)).toBe(true);
      expect(logged(mockLog.error)).toBe(false);
    });

    it('records an authorization that could not be restored at launch in diagnostics', async () => {
      await loadRenderer({
        config: oauthConfig({
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          oauthStatus: 'offline',
          oauthAuthorizationId: undefined,
          oauthLastErrorCode: 'OAUTH_TOKEN_NETWORK',
          oauthLastError: 'connect ECONNREFUSED',
        }),
      });
      const { diagnosticsReport } = require('../../src/dashboard-tools.js');
      expect(diagnosticsReport().recentIssues).toEqual([
        expect.objectContaining({ reason: 'authorization_unavailable', recoveredAt: null }),
      ]);
    });

    it('shows a configured but unreachable server as disconnected, not as setup', async () => {
      await loadRenderer({
        config: oauthConfig({
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          oauthStatus: 'offline',
          oauthAuthorizationId: undefined,
        }),
      });

      expect(document.getElementById('first-run-onboarding')).toBeNull();
      expect(panelText()).toContain('Home Assistant is disconnected');
      expect(panelText()).toContain(
        'Home Assistant is offline. Authorization will retry automatically.'
      );
      findButton('Retry').click();
      await flushAsync();
      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(1);
    });
  });

  describe('a saved authorization this system cannot read', () => {
    it('asks to reconnect and explains why instead of retrying forever', async () => {
      await loadRenderer({
        config: oauthConfig({
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          oauthStatus: 'reauth_required',
          oauthAuthorizationId: undefined,
          oauthLastError: 'Saved Home Assistant authorization could not be decrypted',
          oauthLastErrorCode: 'OAUTH_STORE_DECRYPT',
        }),
      });
      const message =
        'The saved Home Assistant authorization could not be read. Reconnect with Home Assistant.';
      expect(panelText()).toContain(message);
      expect(panelText()).not.toContain('offline');
      expect(findButton('Reconnect with Home Assistant')).toBeTruthy();
      expect(mockUiUtils.setStatus).toHaveBeenLastCalledWith(false, message);
    });

    it('explains a refresh failure that is not an outage in the offline panel', async () => {
      await loadRenderer({
        config: oauthConfig({
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          oauthStatus: 'offline',
          oauthAuthorizationId: undefined,
          oauthLastError: 'bad response',
          oauthLastErrorCode: 'OAUTH_TOKEN_RESPONSE',
        }),
      });
      expect(panelText()).toContain(
        'Home Assistant could not complete the authorization. Try again.'
      );
      expect(panelText()).not.toContain('Authorization will retry automatically');
    });
  });

  describe('an access token that expired while the computer slept', () => {
    // Home Assistant reports every login with an expired token as a failed login attempt (#211).
    const expiredConfig = (overrides = {}) =>
      oauthConfig({ oauthExpiresAt: Date.now() - 60 * 60 * 1000, ...overrides });
    const freshConfig = () =>
      oauthConfig({ token: 'access-token-2', oauthExpiresAt: Date.now() + 30 * 60 * 1000 });

    it('refreshes the authorization before reconnecting after sleep', async () => {
      await loadRenderer({
        config: oauthConfig({ oauthExpiresAt: Date.now() + 30 * 60 * 1000 }),
        configureApi(api) {
          api.refreshHomeAssistantOAuth.mockImplementation(async () => {
            await Promise.resolve();
            triggerMockEvent('configUpdated', freshConfig());
            return { success: true, oauthStatus: 'connected' };
          });
        },
      });
      connectSuccessfully();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
      mockWebsocket.connect.mockClear();

      // The token expired during the sleep; main's refresh timer did not run.
      triggerMockEvent('configUpdated', expiredConfig());
      await flushAsync();
      mockElectronAPI.refreshHomeAssistantOAuth.mockClear();
      triggerMockEvent('trayEntitiesRefreshNeeded', { reconnect: true });
      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      expect(panelText()).toContain('Refreshing Home Assistant authorization...');
      await flushAsync();

      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
      expect(mockState.CONFIG.homeAssistant.token).toBe('access-token-2');
    });

    it('does not log in with it when the network comes back first', async () => {
      await loadRenderer({
        config: expiredConfig(),
        configureApi(api) {
          // Waking, the network is not up yet: main could not refresh and retries on its own.
          api.refreshHomeAssistantOAuth.mockResolvedValue({
            success: true,
            oauthStatus: 'offline',
          });
        },
      });
      await flushAsync();
      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('online'));
      await flushAsync();
      expect(mockWebsocket.connect).not.toHaveBeenCalled();

      // Main's retry succeeded; its new token connects.
      triggerMockEvent('configUpdated', freshConfig());
      await flushAsync();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
    });

    it('does not log in with it when a retry after an outage comes due', async () => {
      // Home Assistant was down longer than the token lives, so main's refresh could not run.
      await loadRenderer({
        config: oauthConfig({ oauthExpiresAt: Date.now() + 30 * 60 * 1000 }),
        configureApi(api) {
          api.refreshHomeAssistantOAuth.mockResolvedValue({
            success: true,
            oauthStatus: 'offline',
          });
        },
      });
      connectSuccessfully();
      mockWebsocket.connect.mockClear();
      triggerMockEvent('configUpdated', expiredConfig());
      await flushAsync();

      jest.useFakeTimers();
      try {
        mockWebsocket.emit('close', {});
        jest.advanceTimersByTime(60 * 1000);
      } finally {
        jest.useRealTimers();
      }
      await flushAsync();

      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(1);
    });

    it('connects with a legacy token whatever its expiry says', async () => {
      await loadRenderer({ config: tokenConfig({ oauthExpiresAt: Date.now() - 1000 }) });

      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
      expect(mockElectronAPI.refreshHomeAssistantOAuth).not.toHaveBeenCalled();
    });
  });

  describe('reconnect requests without a usable authorization', () => {
    const tokenToasts = () =>
      mockDialogs.showToast.mock.calls.filter(([message]) => /token/i.test(String(message)));

    it('keeps the reconnect prompt when main asks to reconnect after sleep', async () => {
      await loadRenderer({
        config: oauthConfig({
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          oauthStatus: 'reauth_required',
          oauthAuthorizationId: undefined,
        }),
      });
      triggerMockEvent('trayEntitiesRefreshNeeded', { reconnect: true });
      await flushAsync();

      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      expect(tokenToasts()).toEqual([]);
      expect(panelText()).toContain('Home Assistant authorization expired');
      expect(mockUiUtils.setStatus).toHaveBeenLastCalledWith(
        false,
        'Home Assistant authorization expired. Reconnect with Home Assistant in Settings.'
      );
    });

    it('keeps the offline authorization state when the network comes back', async () => {
      await loadRenderer({
        config: oauthConfig({
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          oauthStatus: 'offline',
          oauthAuthorizationId: undefined,
        }),
      });
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
      await flushAsync();

      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      expect(tokenToasts()).toEqual([]);
      expect(panelText()).toContain(
        'Home Assistant is offline. Authorization will retry automatically.'
      );
      expect(mockUiUtils.setStatus).toHaveBeenLastCalledWith(
        false,
        'Home Assistant is offline. Authorization will retry automatically.'
      );
    });
  });

  // Home Assistant logs every rejected login as a failed attempt from this computer, notifies the
  // owner, and can ban the address, so a rejected token waits for the user.
  describe('a token Home Assistant rejected', () => {
    const rejectToken = async () => {
      await loadRenderer({ config: tokenConfig() });
      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();
      mockWebsocket.connect.mockClear();
      mockElectronAPI.publishHaConnectionState.mockClear();
    };

    it('is not sent again when the computer wakes', async () => {
      await rejectToken();
      triggerMockEvent('trayEntitiesRefreshNeeded', { reconnect: true });
      await flushAsync();

      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      expect(panelText()).toContain('token in Settings.');
      // Main marked pins and tray as connecting when it woke; they hear why not.
      expect(mockElectronAPI.publishHaConnectionState).toHaveBeenLastCalledWith('auth-failed');
    });

    it('is not sent again when the network comes back', async () => {
      await rejectToken();
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
      await flushAsync();

      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      // Going offline said "no network"; the panel goes back to what needs doing.
      expect(panelText()).toContain('token in Settings.');
      expect(mockElectronAPI.publishHaConnectionState).toHaveBeenLastCalledWith('auth-failed');
    });

    it('is tried again when the user presses Retry', async () => {
      await rejectToken();
      findButton('Retry').click();
      await flushAsync();

      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
    });

    it('is not tried again with an OAuth token refreshed after Home Assistant rejected it', async () => {
      await loadRenderer({
        configureApi(api) {
          api.refreshHomeAssistantOAuth.mockImplementation(async () => {
            await Promise.resolve();
            triggerMockEvent('configUpdated', oauthConfig({ token: 'access-token-2' }));
            return { success: true, oauthStatus: 'connected' };
          });
        },
      });
      connectSuccessfully();
      mockWebsocket.connected = false;
      // The first rejection refreshes the token once; Home Assistant rejects that one too.
      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();
      mockWebsocket.emit('message', { type: 'auth_invalid' });
      await flushAsync();
      mockWebsocket.connect.mockClear();

      // A later refresh (the timer, or a wake) brings yet another token.
      triggerMockEvent('configUpdated', oauthConfig({ token: 'access-token-3' }));
      await flushAsync();

      expect(mockWebsocket.connect).not.toHaveBeenCalled();
      expect(mockElectronAPI.publishHaConnectionState).toHaveBeenLastCalledWith('auth-failed');
    });

    it('is replaced by a new token from Settings', async () => {
      await rejectToken();
      triggerMockEvent('configUpdated', tokenConfig({ token: 'new-token' }));
      await flushAsync();

      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe('first-run wizard for an existing dashboard', () => {
    it('skips choosing rooms and devices when pages already exist', async () => {
      await loadRenderer({
        config: {
          ...baseConfig(),
          homeAssistant: { url: '', token: 'YOUR_LONG_LIVED_ACCESS_TOKEN' },
          customTabs: [{ id: 'kitchen', name: 'Kitchen', entityIds: ['light.kitchen'] }],
          activeTabId: 'kitchen',
        },
      });
      expect(document.getElementById('first-run-onboarding').classList).not.toContain('hidden');
      findButton('Next').click();
      await flushAsync();
      const input = document.getElementById('first-run-ha-url');
      input.value = 'http://ha.local:8123';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      findButton('Next').click();
      await flushAsync();
      findButton('Connect').click();
      await flushAsync();

      expect(mockElectronAPI.startHomeAssistantOAuth).toHaveBeenCalledWith('http://ha.local:8123');
      expect(document.getElementById('first-run-onboarding').classList).toContain('hidden');
      expect(findButton('Add page')).toBeUndefined();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe('leaving the wizard during authorization', () => {
    it('cancels the waiting pairing and carries its URL into Settings', async () => {
      await loadRenderer({
        config: {
          ...baseConfig(),
          homeAssistant: { url: '', token: 'YOUR_LONG_LIVED_ACCESS_TOKEN' },
        },
      });
      let rejectPairing;
      mockElectronAPI.startHomeAssistantOAuth.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            rejectPairing = reject;
          })
      );
      mockElectronAPI.cancelHomeAssistantOAuth.mockImplementation(async () => {
        const error = new Error('Home Assistant authorization was canceled');
        error.result = { success: false, code: 'OAUTH_AUTHORIZATION_CANCELED' };
        rejectPairing(error);
        return { success: true, canceled: true };
      });
      findButton('Next').click();
      await flushAsync();
      const input = document.getElementById('first-run-ha-url');
      input.value = 'ha.local:8123';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      findButton('Next').click();
      await flushAsync();
      findButton('Connect').click();
      await flushAsync();

      findButton('Full settings').click();
      await flushAsync();

      expect(mockElectronAPI.cancelHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      expect(document.getElementById('settings-modal').classList).not.toContain('hidden');
      expect(document.getElementById('ha-url').value).toBe('http://ha.local:8123');
      expect(mockDialogs.showToast).not.toHaveBeenCalled();
    });
  });

  describe('pending duration alerts when the connection is closed on purpose', () => {
    // websocket.close() never emits "close", so alerts have to be told. Otherwise "front door open
    // for 10 minutes" keeps counting through an outage and notifies about a door that has closed.
    it('are suspended when the browser reports the network is offline', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      mockAlerts.suspendEntityAlerts.mockClear();

      window.dispatchEvent(new Event('offline'));

      expect(mockWebsocket.close).toHaveBeenCalledTimes(1);
      expect(mockAlerts.suspendEntityAlerts).toHaveBeenCalledTimes(1);
      // Suspended before the socket goes, so no timer can fire between the two.
      expect(mockAlerts.suspendEntityAlerts.mock.invocationCallOrder[0]).toBeLessThan(
        mockWebsocket.close.mock.invocationCallOrder[0]
      );
    });

    it('are suspended when Home Assistant rejects the token', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      mockAlerts.suspendEntityAlerts.mockClear();

      mockWebsocket.emit('message', { type: 'auth_invalid' });

      expect(mockWebsocket.close).toHaveBeenCalled();
      expect(mockAlerts.suspendEntityAlerts).toHaveBeenCalled();
    });

    it('are suspended when the connection is replaced after the server address changes', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      mockAlerts.suspendEntityAlerts.mockClear();
      mockWebsocket.close.mockClear();

      triggerMockEvent('configUpdated', {
        ...tokenConfig(),
        homeAssistant: { url: 'http://other.local:8123', token: 'legacy-token' },
      });
      await flushAsync();

      expect(mockWebsocket.close).toHaveBeenCalled();
      expect(mockAlerts.suspendEntityAlerts).toHaveBeenCalled();
    });

    it('are suspended when the socket drops by itself, as before', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      mockAlerts.suspendEntityAlerts.mockClear();

      mockWebsocket.emit('close', { intentional: false });

      expect(mockAlerts.suspendEntityAlerts).toHaveBeenCalledTimes(1);
    });
  });

  describe('an outage', () => {
    const failAttempt = () => {
      mockWebsocket.emit('error', new Error('Could not establish WebSocket connection'));
      mockWebsocket.emit('close', { intentional: false });
    };
    const unreachableToasts = () =>
      mockDialogs.showToast.mock.calls.filter(([message]) =>
        message.startsWith('Unable to reach Home Assistant')
      );

    it('keeps controls read-only through login, including a retry from the device dialog', async () => {
      await loadRenderer({ config: tokenConfig() });
      const connection = require('../../src/device-connection.js');
      const id = 'light.desk';
      expect(connection.hasLiveState(id)).toBe(false);
      expect(connection.hasLiveServices()).toBe(false);
      connectSuccessfully();
      expect(connection.hasLiveState()).toBe(true);
      expect(connection.hasLiveServices()).toBe(false);
      const reportServices = () =>
        mockWebsocket.emit('message', {
          type: 'result',
          id: 11,
          success: true,
          result: { light: {} },
        });
      reportServices();
      expect(connection.hasLiveServices()).toBe(true);

      mockWebsocket.connected = false;
      failAttempt();
      expect(connection.hasLiveState()).toBe(false);
      const modal = document.createElement('div');
      modal.innerHTML = '<div class="modal-header"></div>';
      document.body.appendChild(modal);
      connection.showDeviceConnection(modal, id, () => null);
      const retry = modal.querySelector('.device-offline-retry');
      expect(retry.hidden).toBe(false);
      expect(retry.textContent).toBe('Retry');
      mockWebsocket.connect.mockClear();
      retry.click();
      retry.click();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
      expect(retry.getAttribute('aria-disabled')).toBe('true');
      mockWebsocket.emit('message', { type: 'auth_ok' });
      reportServices();
      expect(connection.hasLiveState()).toBe(false);
      expect(connection.hasLiveServices()).toBe(false);
      mockWebsocket.emit('message', {
        type: 'result',
        id: 10,
        success: true,
        result: [{ entity_id: id, state: 'off', attributes: {} }],
      });
      expect(connection.hasLiveState(id)).toBe(true);
      expect(connection.hasLiveServices()).toBe(true);
      expect(mockWebsocket.callService).not.toHaveBeenCalled();
      window.dispatchEvent(new Event('offline'));
      expect(connection.hasLiveState()).toBe(false);
      expect(connection.hasLiveServices()).toBe(false);
    });

    it('distinguishes restored favorites from those Home Assistant actually reported', async () => {
      const lamp = { entity_id: 'light.desk', state: 'on', attributes: { brightness: 204 } };
      await loadRenderer({ config: { ...tokenConfig(), favoriteEntities: [lamp.entity_id] } });
      const connection = require('../../src/device-connection.js');
      connectSuccessfully();
      mockState.setEntityState(lamp);
      failAttempt();
      connectSuccessfully();
      expect(mockState.STATES[lamp.entity_id]).toEqual(lamp);
      expect(connection.hasLiveState()).toBe(true);
      expect(connection.hasLiveState(lamp.entity_id)).toBe(false);
      mockWebsocket.emit('message', {
        type: 'event',
        event: {
          event_type: 'state_changed',
          data: { entity_id: lamp.entity_id, new_state: { ...lamp, state: 'off' } },
        },
      });
      expect(connection.hasLiveState(lamp.entity_id)).toBe(true);
      expect(mockState.STATES[lamp.entity_id].state).toBe('off');
    });

    it('says the failure in the connection panel, and logs it once, however many retries it takes', async () => {
      await loadRenderer({ config: tokenConfig() });
      // A retry roughly every minute for seven minutes.
      const now = jest.spyOn(Date, 'now');
      for (let attempt = 0; attempt < 7; attempt += 1) {
        now.mockReturnValue(1_000_000 + attempt * 61_000);
        failAttempt();
      }
      now.mockRestore();

      // The panel is on screen with Retry and Open Settings; a toast on the same spot would cover
      // them and swallow the first click, so the reason is in the panel's copy instead.
      expect(unreachableToasts()).toHaveLength(0);
      expect(document.querySelector('#widget-state-panel .widget-state-copy').textContent).toMatch(
        /^Unable to reach Home Assistant/
      );
      expect(
        mockLog.error.mock.calls.filter(([label]) => label === 'WebSocket error:')
      ).toHaveLength(1);
      expect(mockLog.debug).toHaveBeenCalledWith(
        'WebSocket error (still retrying):',
        'Could not establish WebSocket connection'
      );
    });

    it('does not say its title again under it when Home Assistant closes the connection', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();

      // Home Assistant restarting: the socket closes with no error first.
      mockWebsocket.emit('close', { intentional: false });

      expect(document.querySelector('#widget-state-panel .widget-state-title').textContent).toBe(
        'Home Assistant is disconnected'
      );
      expect(document.querySelector('#widget-state-panel .widget-state-copy').textContent).toBe(
        'The connection was lost. Retrying automatically.'
      );
      // The indicator has no title of its own, so it keeps the whole sentence.
      expect(mockUiUtils.setStatus).toHaveBeenLastCalledWith(
        false,
        'Disconnected from Home Assistant. Retrying automatically.'
      );
    });

    it('toasts the failure once per outage where there is no connection panel to say it', async () => {
      await loadRenderer({ config: tokenConfig() });
      const now = jest.spyOn(Date, 'now');
      for (let attempt = 0; attempt < 7; attempt += 1) {
        now.mockReturnValue(1_000_000 + attempt * 61_000);
        document.body.classList.remove('widget-state-active');
        failAttempt();
      }
      now.mockRestore();

      expect(unreachableToasts()).toHaveLength(1);
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        expect.stringMatching(/^Unable to reach Home Assistant/),
        'error',
        15000,
        { source: 'connection' }
      );

      connectSuccessfully();
      document.body.classList.remove('widget-state-active');
      failAttempt();
      expect(unreachableToasts()).toHaveLength(2);
    });

    it('takes the connection toasts down when Settings opens so the Save button is reachable', async () => {
      await loadRenderer({ config: tokenConfig() });
      failAttempt();

      findButton('Open Settings').click();
      await flushAsync();

      expect(mockDialogs.dismissToasts).toHaveBeenCalledWith('connection');
      expect(mockDialogs.dismissToasts).toHaveBeenCalledWith('startup-warning');
      expect(document.getElementById('settings-modal').classList).not.toContain('hidden');
    });

    it('takes the connection toasts down once the connection is back, so none outlives the recovery', async () => {
      await loadRenderer({ config: tokenConfig() });
      failAttempt();
      mockDialogs.dismissToasts.mockClear();

      connectSuccessfully();

      expect(mockDialogs.dismissToasts).toHaveBeenCalledWith('connection');
      expect(mockDialogs.dismissToasts).not.toHaveBeenCalledWith('startup-warning');
    });

    it('says an authentication failure once, however many times Home Assistant rejects the token', async () => {
      await loadRenderer({ config: tokenConfig() });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        document.body.classList.remove('widget-state-active');
        mockWebsocket.emit('message', { type: 'auth_invalid' });
      }

      expect(
        mockDialogs.showToast.mock.calls.filter(([message]) =>
          /authentication failed/i.test(message)
        )
      ).toHaveLength(1);
    });

    it('keeps one panel, and the keyboard on Retry, however often the retries redraw it', async () => {
      await loadRenderer({ config: tokenConfig() });
      failAttempt();
      const panel = document.getElementById('widget-state-panel');
      const retry = findButton('Retry');
      retry.focus();

      // Each attempt reports connecting, then the error, then the close.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        mockWebsocket.emit('connect-attempt');
        failAttempt();
      }

      expect(document.getElementById('widget-state-panel')).toBe(panel);
      expect(document.querySelectorAll('#widget-state-panel')).toHaveLength(1);
      expect(findButton('Retry')).toBe(retry);
      expect(document.activeElement).toBe(retry);
    });

    it('announces a problem once, not on every retry, through one live region', async () => {
      await loadRenderer({ config: tokenConfig() });
      const live = document.getElementById('widget-state-live');
      const changes = [];
      new MutationObserver(() => changes.push(live.textContent)).observe(live, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      const settleAnnouncement = () => new Promise((resolve) => setTimeout(resolve, 80));

      failAttempt();
      await settleAnnouncement();
      expect(live.textContent).toMatch(/^Home Assistant is disconnected\. Unable to reach/);
      const announcements = changes.filter(Boolean).length;
      expect(announcements).toBe(1);
      expect(document.getElementById('widget-state-panel').getAttribute('role')).toBeNull();

      for (let attempt = 0; attempt < 3; attempt += 1) {
        mockWebsocket.emit('connect-attempt');
        failAttempt();
      }
      await settleAnnouncement();
      expect(changes.filter(Boolean)).toHaveLength(announcements);
    });

    // The panel used to be appended below every tile and scrolled into view, which threw the
    // dashboard to the bottom at each restart of Home Assistant.
    it('puts the panel above Quick Access and leaves the scroll where it was', async () => {
      await loadRenderer({ config: tokenConfig() });
      const content = document.querySelector('.widget-content');
      content.insertAdjacentHTML('beforeend', '<section class="controls-section"></section>');
      const scrollIntoView = jest.fn();
      Element.prototype.scrollIntoView = scrollIntoView;

      failAttempt();

      const panel = document.getElementById('widget-state-panel');
      expect(panel.nextElementSibling).toBe(content.querySelector('.controls-section'));
      expect(scrollIntoView).not.toHaveBeenCalled();
      delete Element.prototype.scrollIntoView;
    });

    it('dims the tiles while Home Assistant cannot be reached', async () => {
      await loadRenderer({ config: tokenConfig() });
      failAttempt();
      expect(document.body.classList).toContain('ha-offline');

      connectSuccessfully();
      await flushAsync();
      expect(document.body.classList).not.toContain('ha-offline');
    });

    // Every retry reports a connection attempt, and login is followed by a wait for the state
    // snapshot; the tiles are as stale then as after the failure, so they must not flash bright.
    it('keeps the tiles dimmed through each retry and until the states arrive', async () => {
      await loadRenderer({ config: tokenConfig() });
      failAttempt();
      mockWebsocket.emit('connect-attempt');
      expect(document.body.classList).toContain('ha-offline');
      failAttempt();
      expect(document.body.classList).toContain('ha-offline');

      mockWebsocket.emit('connect-attempt');
      mockWebsocket.emit('message', { type: 'auth_ok' });
      expect(document.body.classList).toContain('ha-offline');

      connectSuccessfully();
      await flushAsync();
      expect(document.body.classList).not.toContain('ha-offline');
    });

    it('leaves the scroll alone for an empty page too, and ends the page with its panel', async () => {
      await loadRenderer({ config: tokenConfig() });
      const content = document.querySelector('.widget-content');
      content.insertAdjacentHTML('beforeend', '<section class="controls-section"></section>');
      const scrollIntoView = jest.fn();
      Element.prototype.scrollIntoView = scrollIntoView;

      connectSuccessfully();
      await flushAsync();

      const panel = document.getElementById('widget-state-panel');
      expect(panel.textContent).toContain('No Quick Access entities yet');
      expect(content.lastElementChild).toBe(panel);
      expect(scrollIntoView).not.toHaveBeenCalled();
      delete Element.prototype.scrollIntoView;
    });

    it('shows one connection state instead of a placeholder beside the panel', async () => {
      const styles = require('fs').readFileSync(
        require('path').resolve(__dirname, '../../styles.css'),
        'utf8'
      );
      expect(styles).toMatch(
        /body\.widget-state-active #quick-controls \.status-message \{\s*display: none;/
      );
      await loadRenderer({ config: tokenConfig() });
      failAttempt();
      expect(document.body.classList).toContain('widget-state-active');
    });
  });

  describe('the Home Assistant unit system', () => {
    // connectSuccessfully() numbers the startup requests 10-13: states, services, areas, config.
    const GET_CONFIG_ID = 13;

    it('is relayed to main for the desktop pin windows once the config arrives', async () => {
      await loadRenderer({ config: tokenConfig() });
      mockState.setTimeZone = jest.fn();
      connectSuccessfully();

      mockWebsocket.emit('message', {
        type: 'result',
        id: GET_CONFIG_ID,
        success: true,
        result: { unit_system: { temperature: '°F', wind_speed: 'mph' } },
      });

      expect(mockState.setUnitSystem).toHaveBeenCalledWith({
        temperature: '°F',
        wind_speed: 'mph',
      });
      expect(mockElectronAPI.publishHaUnitSystem).toHaveBeenCalledWith({
        temperature: '°F',
        wind_speed: 'mph',
      });
    });

    it('is not relayed when the config response has none', async () => {
      await loadRenderer({ config: tokenConfig() });
      mockState.setTimeZone = jest.fn();
      connectSuccessfully();

      mockWebsocket.emit('message', {
        type: 'result',
        id: GET_CONFIG_ID,
        success: true,
        result: { time_zone: 'America/Halifax' },
      });

      expect(mockElectronAPI.publishHaUnitSystem).not.toHaveBeenCalled();
    });
  });

  describe('connection indicator language', () => {
    it('rewrites the indicator label in the new language after a language change', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      expect(mockUiUtils.setStatus).toHaveBeenLastCalledWith(true, 'Real-time updates active.');

      const i18n = require('../../src/i18n.js');
      i18n.t.mockImplementation((key) => `[de] ${key}`);
      mockElectronAPI.getLocaleBootstrap.mockResolvedValue({ activeLocale: 'de', messages: {} });
      triggerMockEvent('configUpdated', { ...tokenConfig(), ui: { language: 'de' } });
      await flushAsync();

      expect(mockUiUtils.setStatus).toHaveBeenLastCalledWith(
        true,
        '[de] Real-time updates active.'
      );
    });
  });

  describe('Check for Updates from the tray', () => {
    const settingsModule = () => require('../../src/settings.js');

    it('opens Settings on the Updates row, which says a check is running', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      const updateStatus = require('../../src/update-status.js');

      triggerMockEvent('autoUpdate', { status: 'checking', reveal: true });
      await flushAsync();

      expect(settingsModule().openSettings).toHaveBeenCalledTimes(1);
      expect(settingsModule().revealUpdateStatus).toHaveBeenCalledTimes(1);
      expect(updateStatus.getUpdateState()).toEqual({ status: 'checking' });
    });

    it('does not open Settings a second time when it is already open, but still shows the row', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      document.getElementById('settings-modal').classList.remove('hidden');

      triggerMockEvent('autoUpdate', { status: 'none', reveal: true });
      await flushAsync();

      expect(settingsModule().openSettings).not.toHaveBeenCalled();
      expect(settingsModule().revealUpdateStatus).toHaveBeenCalledTimes(1);
    });

    it('keeps what a background check found without opening anything', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      const updateStatus = require('../../src/update-status.js');

      // Nothing has opened Settings: the 30-second check after launch found an update.
      triggerMockEvent('autoUpdate', { status: 'available', info: { version: '4.0.1' } });
      triggerMockEvent('autoUpdate', { status: 'downloaded', info: { version: '4.0.1' } });
      await flushAsync();

      expect(settingsModule().openSettings).not.toHaveBeenCalled();
      expect(updateStatus.getUpdateState()).toEqual({ status: 'downloaded', version: '4.0.1' });
    });
  });

  describe('waking from suspend', () => {
    it('runs the clock tick at once, since the timer armed before the sleep is late', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      mockUi.getTickTargets.mockClear();

      triggerMockEvent('trayEntitiesRefreshNeeded', { reconnect: true });

      expect(mockUi.getTickTargets).toHaveBeenCalled();
    });

    it('leaves the tick alone for a refresh that is not a wake', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      mockUi.getTickTargets.mockClear();

      triggerMockEvent('trayEntitiesRefreshNeeded', {});

      expect(mockUi.getTickTargets).not.toHaveBeenCalled();
    });
  });

  // How long each snapshot is given, and the 'snapshot-timeout' close it ends in, are the session's
  // (tests/unit/ha-session.test.js); what the widget says and when it retries are wired here.
  describe('a first snapshot that runs out of time', () => {
    // The reconnect backoff in this test's constants: 1 s doubling to 8 s, with no jitter.
    const reconnectDelays = () =>
      timerSpy.mock.calls
        .map(([, delay]) => delay)
        .filter((delay) => [1000, 2000, 4000, 8000].includes(delay));

    // Home Assistant accepts the login every time, then does not send its states in time.
    const loginThenTimeOut = async () => {
      let failSnapshot;
      mockWebsocket.request.mockImplementation((payload) => {
        const request = new Promise((resolve, reject) => {
          if (payload.type === 'get_states') {
            failSnapshot = () =>
              reject(Object.assign(new Error('WebSocket request timeout'), { code: 'timeout' }));
          }
        });
        request.id = payload.type === 'get_states' ? 10 : 11;
        request.catch(() => {});
        return request;
      });
      mockWebsocket.emit('message', { type: 'auth_ok' });
      failSnapshot();
      await flushAsync();
      mockWebsocket.emit('close', { intentional: false, reason: 'snapshot-timeout' });
    };

    // The renderer schedules each retry with setTimeout, which the harness tracks through whatever
    // window.setTimeout is when the renderer loads: this spy, so it sees every delay.
    let timerSpy;
    beforeEach(() => {
      jest.spyOn(Math, 'random').mockReturnValue(0);
      timerSpy = jest.spyOn(window, 'setTimeout');
    });
    afterEach(() => {
      Math.random.mockRestore();
      timerSpy.mockRestore();
    });

    it('says Home Assistant is slow, not that it did not answer or that the URL is wrong', async () => {
      await loadRenderer({ config: tokenConfig() });
      mockWebsocket.ws = {};
      mockWebsocket.failConnection = jest.fn();

      await loginThenTimeOut();

      const copy = document.querySelector('#widget-state-panel .widget-state-copy').textContent;
      expect(copy).toBe('Home Assistant is slow to send its states. Retrying automatically.');
      expect(copy).not.toMatch(/URL/);
    });

    it('backs off between attempts, though each login succeeds, until the states arrive', async () => {
      await loadRenderer({ config: tokenConfig() });
      mockWebsocket.ws = {};
      mockWebsocket.failConnection = jest.fn();

      for (let attempt = 0; attempt < 4; attempt += 1) await loginThenTimeOut();

      // The login succeeding each time does not put the retry back to its shortest delay.
      expect(reconnectDelays()).toEqual([1000, 2000, 4000, 8000]);

      // Once the states arrive, it starts over.
      connectSuccessfully();
      mockWebsocket.emit('close', { intentional: false });
      expect(reconnectDelays().at(-1)).toBe(1000);
    });
  });

  describe('the secure storage push at startup', () => {
    const pendingConfig = (pending) => ({ ...tokenConfig(), secureStoragePending: pending });

    it('leaves an open connection alone when the push repeats the same sign-in', async () => {
      await loadRenderer({ config: pendingConfig(true) });
      connectSuccessfully();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);

      triggerMockEvent('configUpdated', pendingConfig(false));
      await flushAsync();

      expect(mockWebsocket.close).not.toHaveBeenCalled();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
    });

    it('still connects when nothing came up while the storage was pending', async () => {
      await loadRenderer({ config: pendingConfig(true) });
      connectSuccessfully();
      mockWebsocket.connected = false;
      mockWebsocket.ws = null;

      triggerMockEvent('configUpdated', pendingConfig(false));
      await flushAsync();

      expect(mockWebsocket.connect).toHaveBeenCalledTimes(2);
    });

    it('connects once the encrypted token it was waiting for arrives', async () => {
      const waiting = pendingConfig(true);
      waiting.homeAssistant.token = '';
      await loadRenderer({ config: waiting });
      expect(mockWebsocket.connect).not.toHaveBeenCalled();

      triggerMockEvent('configUpdated', pendingConfig(false));
      await flushAsync();

      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe('OAuth access token refresh', () => {
    it('keeps a healthy socket when only the access token rotates', async () => {
      await loadRenderer();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
      connectSuccessfully();

      triggerMockEvent('configUpdated', oauthConfig({ token: 'access-token-2' }));
      await flushAsync();

      expect(mockWebsocket.close).not.toHaveBeenCalled();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(1);
    });

    it('skips the appearance pass when only the access token rotates', async () => {
      await loadRenderer();
      connectSuccessfully();
      const appearanceCalls = () =>
        ['applyTheme', 'applyAccentTheme', 'applyUiPreferences', 'applyWindowEffects'].map(
          (name) => mockUiUtils[name].mock.calls.length
        );
      const before = appearanceCalls();

      triggerMockEvent(
        'configUpdated',
        oauthConfig({ token: 'access-token-2', oauthExpiresAt: Date.now() + 30 * 60_000 })
      );
      await flushAsync();
      expect(appearanceCalls()).toEqual(before);

      // A real appearance change in the same kind of echo still repaints.
      triggerMockEvent('configUpdated', {
        ...oauthConfig({ token: 'access-token-3' }),
        ui: { theme: 'light' },
      });
      await flushAsync();
      expect(mockUiUtils.applyTheme).toHaveBeenLastCalledWith('light');
      expect(mockUiUtils.applyWindowEffects.mock.calls.length).toBe(before[3] + 1);
    });

    it('reconnects a socket that is down as soon as a new access token arrives', async () => {
      await loadRenderer();
      connectSuccessfully();
      mockWebsocket.connected = false;
      mockWebsocket.ws = null;
      mockWebsocket.emit('close', { intentional: false });

      triggerMockEvent('configUpdated', oauthConfig({ token: 'access-token-2' }));
      await flushAsync();

      expect(mockWebsocket.connect).toHaveBeenCalledTimes(2);
    });

    it('treats a new authorization as a new connection', async () => {
      await loadRenderer();
      connectSuccessfully();

      triggerMockEvent(
        'configUpdated',
        oauthConfig({ token: 'access-token-2', oauthAuthorizationId: 'authorization-2' })
      );
      await flushAsync();

      expect(mockWebsocket.close).toHaveBeenCalled();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(2);
    });

    it('still reconnects when a legacy token changes', async () => {
      await loadRenderer({ config: tokenConfig() });
      connectSuccessfully();
      const nextConfig = tokenConfig();
      nextConfig.homeAssistant.token = 'another-legacy-token';

      triggerMockEvent('configUpdated', nextConfig);
      await flushAsync();

      expect(mockWebsocket.close).toHaveBeenCalled();
      expect(mockWebsocket.connect).toHaveBeenCalledTimes(2);
    });
  });

  // Every test boots its own renderer into the same window. This file's own loader used to stop
  // only the timeouts a test started, so the window listeners of every earlier renderer kept
  // answering, each with its own websocket and config.
  describe('the renderer of an earlier test', () => {
    it('does not answer the network coming back once its test is over', async () => {
      await loadRenderer({ config: tokenConfig() });
      const earlierWebsocket = mockWebsocket;
      const earlierConnects = earlierWebsocket.connect.mock.calls.length;
      harness.cleanup();

      await loadRenderer({ config: tokenConfig() });
      const connects = mockWebsocket.connect.mock.calls.length;
      window.dispatchEvent(new Event('online'));
      await flushAsync();

      expect(earlierWebsocket.connect).toHaveBeenCalledTimes(earlierConnects);
      expect(mockWebsocket.connect.mock.calls.length).toBeGreaterThan(connects);
    });
  });
});
