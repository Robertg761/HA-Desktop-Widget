const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMainConfigStore } = require('../helpers/main-config-store');
// refreshHomeAssistantOAuthSession names the addresses a refresh may try.
const haEndpoints = require('../../src/ha-endpoints.cjs');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function extractBlock(startMarker, endMarker = '\n}\n') {
  const start = mainSource.indexOf(startMarker);
  expect(start).toBeGreaterThan(-1);
  const end = mainSource.indexOf(endMarker, start);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end + endMarker.length);
}

const flushAsync = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

describe('main-process Home Assistant authorization recovery', () => {
  const staleSource = extractBlock('function isHomeAssistantOAuthSessionStale');

  function createContext(homeAssistant, now = 1_000_000) {
    const events = [];
    const handlers = {};
    const context = {
      ...haEndpoints,
      activeHomeAssistantUrl: '',
      config: { homeAssistant },
      Date: { now: () => now },
      HOME_ASSISTANT_OAUTH_REFRESH_SKEW_MS: 5 * 60 * 1000,
      powerMonitor: { on: (event, handler) => (handlers[event] = handler) },
      ipcRoutes: { handle: (channel, handler) => (handlers[channel] = handler) },
      profileSyncEngine: { requestSync: jest.fn() },
      latestHaConnectionState: 'connected',
      invalidateHaConnectionState: jest.fn(),
      scheduleHomeAssistantOAuthRefresh: jest.fn(),
      runSerializedConfigMutation: (task) => Promise.resolve().then(task),
      refreshHomeAssistantOAuthSession: jest.fn(async () => {
        events.push('refresh');
        context.config.homeAssistant = {
          ...context.config.homeAssistant,
          oauthStatus: 'connected',
        };
      }),
      mainWindow: {
        isDestroyed: () => false,
        webContents: { send: (channel, payload) => events.push([channel, payload]) },
      },
      log: { warn: jest.fn() },
    };
    vm.runInNewContext(
      `${staleSource}\n${extractBlock('function setupProfileSyncWakeTriggers')}\n` +
        'setupProfileSyncWakeTriggers();\n' +
        extractBlock("ipcRoutes.handle('refresh-home-assistant-oauth'", '\n});\n'),
      context
    );
    return { context, events, handlers };
  }

  it('refreshes an expired access token after sleep before reconnecting', async () => {
    const { context, events, handlers } = createContext({
      authMethod: 'oauth',
      oauthStatus: 'connected',
      oauthExpiresAt: 1_000_000 - 60_000,
    });
    handlers.resume();
    // The token request starts at once; it does not wait behind queued config work.
    await flushAsync();
    expect(context.refreshHomeAssistantOAuthSession).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['refresh', ['tray-entities-refresh-needed', { reconnect: true }]]);
  });

  it('reconnects at once and re-arms the refresh timer when the token is still fresh', () => {
    const { context, events, handlers } = createContext({
      authMethod: 'oauth',
      oauthStatus: 'connected',
      oauthExpiresAt: 1_000_000 + 20 * 60_000,
    });
    handlers.resume();
    expect(context.refreshHomeAssistantOAuthSession).not.toHaveBeenCalled();
    expect(context.scheduleHomeAssistantOAuthRefresh).toHaveBeenCalledWith(1_000_000 + 20 * 60_000);
    expect(events).toEqual([['tray-entities-refresh-needed', { reconnect: true }]]);
  });

  it('leaves an expired authorization waiting for the user after sleep', () => {
    const { context, events, handlers } = createContext({
      authMethod: 'oauth',
      oauthStatus: 'reauth_required',
      oauthExpiresAt: 1_000_000 + 20 * 60_000,
    });
    handlers.resume();
    expect(context.refreshHomeAssistantOAuthSession).not.toHaveBeenCalled();
    expect(context.scheduleHomeAssistantOAuthRefresh).not.toHaveBeenCalled();
    // Reconnecting would only fail on the placeholder token and bury the reconnect prompt.
    expect(events).toEqual([]);
  });

  it('does not reconnect after sleep when the refresh finds the authorization revoked', async () => {
    const { context, events, handlers } = createContext({
      authMethod: 'oauth',
      oauthStatus: 'connected',
      oauthExpiresAt: 1_000_000 - 60_000,
    });
    context.refreshHomeAssistantOAuthSession.mockImplementation(async () => {
      events.push('refresh');
      context.config.homeAssistant = {
        ...context.config.homeAssistant,
        oauthStatus: 'reauth_required',
      };
    });
    handlers.resume();
    await flushAsync();
    expect(events).toEqual(['refresh']);
  });

  it('leaves credentials Home Assistant rejected alone through a sleep', async () => {
    const { context, events, handlers } = createContext({
      authMethod: 'oauth',
      oauthStatus: 'connected',
      oauthExpiresAt: 1_000_000 - 60_000,
    });
    context.latestHaConnectionState = 'auth-failed';
    handlers.suspend();
    handlers.resume();
    await flushAsync();
    // Pins and the tray keep saying why; nothing logs in again or refreshes the token.
    expect(context.invalidateHaConnectionState).not.toHaveBeenCalled();
    expect(context.refreshHomeAssistantOAuthSession).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(context.profileSyncEngine.requestSync).toHaveBeenCalledWith('resume');
  });

  it('marks a working connection disconnected on sleep and connecting on wake', () => {
    const { context, handlers } = createContext({ authMethod: 'token' });
    handlers.suspend();
    handlers.resume();
    expect(context.invalidateHaConnectionState.mock.calls).toEqual([
      ['disconnected'],
      ['connecting'],
    ]);
  });

  it.each([
    [
      'an invalid grant',
      () =>
        Promise.reject(Object.assign(new Error('invalid_grant'), { code: 'OAUTH_INVALID_GRANT' })),
    ],
    ['missing saved credentials', () => Promise.resolve(null)],
    ...[
      'OAUTH_STORE_READ',
      'OAUTH_STORE_INVALID',
      'OAUTH_STORE_DECRYPT',
      'OAUTH_SECURE_STORAGE_UNAVAILABLE',
    ].map((code) => [
      `an unreadable saved authorization (${code})`,
      () => Promise.reject(Object.assign(new Error('unreadable'), { code })),
    ]),
  ])('requires reauthorization after %s and stops retrying', async (_label, refresh) => {
    const config = {
      homeAssistant: {
        authMethod: 'oauth',
        oauthStatus: 'connected',
        token: 'access',
        oauthAuthorizationId: 'authorization-1',
        oauthExpiresAt: 123,
      },
    };
    const pushConfigToRenderer = jest.fn();
    const broadcastDesktopPinConfigUpdate = jest.fn();
    const store = createMainConfigStore(config, {
      pushConfigToRenderer,
      broadcastDesktopPinConfigUpdate,
    });
    const context = {
      ...haEndpoints,
      activeHomeAssistantUrl: '',
      config,
      configStore: store.configStore,
      runSerializedConfigMutation: (task) => store.configStore.serialize(task),
      HOME_ASSISTANT_TOKEN_PLACEHOLDER: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
      HOME_ASSISTANT_OAUTH_RETRY_MS: 60_000,
      getHomeAssistantOAuthClient: () => ({ refresh }),
      applyHomeAssistantOAuthSession: jest.fn(),
      clearHomeAssistantOAuthRefreshTimer: jest.fn(),
      scheduleHomeAssistantOAuthRefresh: jest.fn(),
      pushConfigToRenderer,
      broadcastDesktopPinConfigUpdate,
    };
    vm.runInNewContext(
      `const process = { platform: 'linux' };\n` +
        extractBlock('function describeLinuxKeyringOAuthError') +
        extractBlock('async function refreshHomeAssistantOAuthSession') +
        extractBlock('async function recordHomeAssistantOAuthRefreshFailure'),
      context
    );
    await vm.runInNewContext('refreshHomeAssistantOAuthSession()', context);

    expect(context.config.homeAssistant.oauthStatus).toBe('reauth_required');
    // Linux reports an unusable keyring separately so the renderer can offer a restart.
    const code = context.config.homeAssistant.oauthLastErrorCode;
    if (_label.includes('SECURE_STORAGE')) {
      expect(code).toBe('OAUTH_KEYRING_UNAVAILABLE');
    } else {
      expect(code).not.toBe('OAUTH_KEYRING_UNAVAILABLE');
    }
    expect(context.config.homeAssistant.token).toBe('YOUR_LONG_LIVED_ACCESS_TOKEN');
    expect(context.config.homeAssistant.oauthExpiresAt).toBeUndefined();
    expect(context.config.homeAssistant.oauthAuthorizationId).toBeUndefined();
    expect(context.scheduleHomeAssistantOAuthRefresh).not.toHaveBeenCalled();
    expect(context.clearHomeAssistantOAuthRefreshTimer).toHaveBeenCalled();
    expect(context.broadcastDesktopPinConfigUpdate).toHaveBeenCalled();
    // The connection state reaches the windows, not config.json.
    expect(store.writeCount()).toBe(0);
  });

  it('keeps the failure code for the renderer when a refresh fails while offline', async () => {
    const config = { homeAssistant: { authMethod: 'oauth', oauthStatus: 'connected' } };
    const { configStore } = createMainConfigStore(config);
    const context = {
      ...haEndpoints,
      activeHomeAssistantUrl: '',
      config,
      configStore,
      runSerializedConfigMutation: (task) => configStore.serialize(task),
      HOME_ASSISTANT_OAUTH_RETRY_MS: 60_000,
      getHomeAssistantOAuthClient: () => ({
        refresh: () =>
          Promise.reject(
            Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8123'), {
              code: 'OAUTH_TOKEN_NETWORK',
            })
          ),
      }),
      scheduleHomeAssistantOAuthRefresh: jest.fn(),
    };
    vm.runInNewContext(
      `const process = { platform: 'linux' };\n` +
        extractBlock('function describeLinuxKeyringOAuthError') +
        extractBlock('async function refreshHomeAssistantOAuthSession') +
        extractBlock('async function recordHomeAssistantOAuthRefreshFailure'),
      context
    );
    await vm.runInNewContext('refreshHomeAssistantOAuthSession()', context);

    expect(context.config.homeAssistant).toMatchObject({
      oauthStatus: 'offline',
      oauthLastError: 'connect ECONNREFUSED 127.0.0.1:8123',
      oauthLastErrorCode: 'OAUTH_TOKEN_NETWORK',
    });
    expect(context.scheduleHomeAssistantOAuthRefresh).toHaveBeenCalledWith(null, 60_000);
  });

  describe('a refresh Home Assistant is slow to answer', () => {
    // A Home Assistant that silently drops packets holds the request for its full timeout.
    function slowRefresh(homeAssistant = {}) {
      const config = {
        homeAssistant: {
          authMethod: 'oauth',
          oauthStatus: 'connected',
          oauthAuthorizationId: 'authorization-1',
          ...homeAssistant,
        },
        opacity: 0.9,
      };
      const store = createMainConfigStore(config);
      let answer;
      const context = {
        ...haEndpoints,
        activeHomeAssistantUrl: '',
        config,
        configStore: store.configStore,
        runSerializedConfigMutation: (task) => store.configStore.serialize(task),
        HOME_ASSISTANT_TOKEN_PLACEHOLDER: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        HOME_ASSISTANT_OAUTH_RETRY_MS: 60_000,
        getHomeAssistantOAuthClient: () => ({
          refresh: () =>
            new Promise((resolve, reject) => {
              answer = { resolve, reject };
            }),
        }),
        applyHomeAssistantOAuthSession: jest.fn(async () => 'applied'),
        clearHomeAssistantOAuthRefreshTimer: jest.fn(),
        scheduleHomeAssistantOAuthRefresh: jest.fn(),
      };
      vm.runInNewContext(
        `const process = { platform: 'linux' };\n` +
          extractBlock('function describeLinuxKeyringOAuthError') +
          extractBlock('async function refreshHomeAssistantOAuthSession') +
          extractBlock('async function recordHomeAssistantOAuthRefreshFailure'),
        context
      );
      const refreshing = vm.runInNewContext('refreshHomeAssistantOAuthSession()', context);
      return { context, store, refreshing, answer: () => answer };
    }

    it('does not hold up a settings change while it waits, however it was asked for', async () => {
      const { createSerializedTaskRunner } = require('../../src/serialized-task-runner.cjs');
      const { context, handlers } = createContext({
        authMethod: 'oauth',
        oauthStatus: 'connected',
        oauthExpiresAt: 1_000_000 - 60_000,
      });
      context.runSerializedConfigMutation = createSerializedTaskRunner();
      const answers = [];
      context.refreshHomeAssistantOAuthSession.mockImplementation(
        () => new Promise((resolve) => answers.push(resolve))
      );
      // The renderer asks after Home Assistant rejected the token; the computer wakes.
      const asked = handlers['refresh-home-assistant-oauth']({});
      handlers.resume();
      await flushAsync();
      expect(answers).toHaveLength(2);

      await expect(context.runSerializedConfigMutation(async () => 'saved')).resolves.toBe('saved');
      answers.forEach((resolve) => resolve());
      await expect(asked).resolves.toMatchObject({ success: true });
    });

    it('is not queued behind config work by its timer or at startup', () => {
      expect(mainSource).not.toMatch(
        /run(Serialized|Background)ConfigMutation\(\s*\(\) => refreshHomeAssistantOAuthSession\(\)/
      );
      const timer = extractBlock('function scheduleHomeAssistantOAuthRefresh');
      expect(timer).toContain('refreshHomeAssistantOAuthSession().catch(');
      const startup = extractBlock('function schedulePostWindowStartupTasks');
      expect(startup).toContain('startHomeAssistantOAuthRestore();');
      const restore = extractBlock('function startHomeAssistantOAuthRestore');
      expect(restore).toContain('void refreshHomeAssistantOAuthSession().catch(');
      expect(restore).not.toContain('await refreshHomeAssistantOAuthSession');
    });

    it('lets update-config, run through the IPC config queue, save while it waits', async () => {
      const { createIpcRoutes } = require('../../src/ipc-routes.cjs');
      const { context, store, refreshing, answer } = slowRefresh();
      // The queue update-config runs in, as main.js builds it.
      vm.runInNewContext(
        'let quitFinalizationStarted = false;\n' +
          extractBlock('const serializeConfigMutationHandler =', '\n  };\n') +
          'this.serializeConfigMutationHandler = serializeConfigMutationHandler;',
        context
      );
      const handlers = {};
      const mainWebContents = {};
      const mainWindow = { webContents: mainWebContents, isDestroyed: () => false };
      const routes = createIpcRoutes({
        ipcMain: { handle: (channel, handler) => (handlers[channel] = handler) },
        BrowserWindow: { fromWebContents: () => mainWindow },
        log: { warn: jest.fn() },
        roles: {
          main: () => [{ window: mainWindow }],
          'desktop-pin': () => [],
          'alert-popup': () => [],
        },
        queues: { config: context.serializeConfigMutationHandler },
      });
      routes.handle('update-config', async (_sender, patch) => {
        await context.configStore.apply((current) => Object.assign(current, patch));
        return { success: true };
      });
      await flushAsync();

      // The refresh is still out; the opacity change goes through and is saved.
      await expect(
        handlers['update-config']({ sender: mainWebContents, senderFrame: null }, { opacity: 0.5 })
      ).resolves.toEqual({ success: true });
      expect(store.written()?.opacity).toBe(0.5);

      answer().resolve({ accessToken: 'access-2', authorizationId: 'authorization-1' });
      await expect(refreshing).resolves.toBe('applied');
    });

    it('applies the new token once it comes', async () => {
      const { context, refreshing, answer } = slowRefresh();
      await flushAsync();
      const session = { accessToken: 'access-2', authorizationId: 'authorization-1' };
      answer().resolve(session);
      await expect(refreshing).resolves.toBe('applied');
      expect(context.applyHomeAssistantOAuthSession).toHaveBeenCalledWith(session);
    });

    it('drops its outcome when a new authorization replaced the one it was for', async () => {
      const { context, refreshing, answer } = slowRefresh();
      await flushAsync();
      context.config.homeAssistant.oauthAuthorizationId = 'authorization-2';
      answer().reject(Object.assign(new Error('invalid_grant'), { code: 'OAUTH_INVALID_GRANT' }));
      await expect(refreshing).resolves.toBeNull();

      expect(context.config.homeAssistant.oauthStatus).toBe('connected');
      expect(context.config.homeAssistant.oauthAuthorizationId).toBe('authorization-2');
      expect(context.applyHomeAssistantOAuthSession).not.toHaveBeenCalled();
    });

    it('drops its outcome when the user disconnected meanwhile', async () => {
      const { context, refreshing, answer } = slowRefresh();
      await flushAsync();
      context.config.homeAssistant = { authMethod: 'token', token: 'YOUR_LONG_LIVED_ACCESS_TOKEN' };
      answer().resolve({ accessToken: 'access-2', authorizationId: 'authorization-1' });
      await expect(refreshing).resolves.toBeNull();
      expect(context.applyHomeAssistantOAuthSession).not.toHaveBeenCalled();
    });
  });

  it('never saves the runtime authorization error fields', () => {
    const saveSource = mainSource.slice(
      mainSource.indexOf('const configToSave = JSON.parse(JSON.stringify(currentConfig));'),
      mainSource.indexOf('if (preserveRecoveryToken) {')
    );
    expect(saveSource).toContain('delete configToSave.homeAssistant.oauthLastError;');
    expect(saveSource).toContain('delete configToSave.homeAssistant.oauthLastErrorCode;');
  });

  it('refreshes on request when Home Assistant rejects the access token', async () => {
    const { context, handlers } = createContext({ authMethod: 'oauth', oauthStatus: 'connected' });
    await expect(handlers['refresh-home-assistant-oauth']({})).resolves.toEqual({
      success: true,
      oauthStatus: 'connected',
    });
    expect(context.refreshHomeAssistantOAuthSession).toHaveBeenCalledTimes(1);
  });

  it('does not refresh an authorization that is already known to be revoked', async () => {
    const { context, handlers } = createContext({
      authMethod: 'oauth',
      oauthStatus: 'reauth_required',
    });
    await expect(handlers['refresh-home-assistant-oauth']({})).resolves.toEqual({
      success: true,
      oauthStatus: 'reauth_required',
    });
    expect(context.refreshHomeAssistantOAuthSession).not.toHaveBeenCalled();
  });

  describe('credential store failures on Linux', () => {
    const context = {};
    vm.runInNewContext(extractBlock('function describeLinuxKeyringOAuthError'), context);
    const describeCode = context.describeLinuxKeyringOAuthError;

    it('reports an unavailable Linux keyring as a keyring problem', () => {
      expect(describeCode('OAUTH_SECURE_STORAGE_UNAVAILABLE', 'linux')).toBe(
        'OAUTH_KEYRING_UNAVAILABLE'
      );
      // An available store that cannot decrypt the saved authorization needs a reconnect.
      expect(describeCode('OAUTH_STORE_DECRYPT', 'linux')).toBe('OAUTH_STORE_DECRYPT');
      expect(describeCode('OAUTH_INVALID_GRANT', 'linux')).toBe('OAUTH_INVALID_GRANT');
    });

    it('keeps the original codes on Windows and macOS', () => {
      expect(describeCode('OAUTH_SECURE_STORAGE_UNAVAILABLE', 'win32')).toBe(
        'OAUTH_SECURE_STORAGE_UNAVAILABLE'
      );
      expect(describeCode('OAUTH_STORE_DECRYPT', 'darwin')).toBe('OAUTH_STORE_DECRYPT');
      expect(describeCode(undefined, 'linux')).toBe('');
    });

    // The real pairing handler, against a credential store with no keyring behind it.
    async function pairWithoutKeyring(platform) {
      const handlers = {};
      const context = {
        ...haEndpoints,
        activeHomeAssistantUrl: '',
        ipcRoutes: { handle: (channel, handler) => (handlers[channel] = handler) },
        windowAutoHide: { suspend: () => () => {} },
        suspendAlwaysOnTop: () => () => {},
        showMainWindowFromTray: () => {},
        getHomeAssistantOAuthClient: () => ({
          pair: () =>
            Promise.reject(
              Object.assign(new Error('Secure credential storage is unavailable on this system'), {
                code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE',
              })
            ),
        }),
        log: { warn: () => {} },
      };
      vm.runInNewContext(
        `const process = { platform: ${JSON.stringify(platform)} };\n` +
          extractBlock('function describeLinuxKeyringOAuthError') +
          extractBlock('function describeLinuxKeyringPairingError') +
          extractBlock("ipcRoutes.handle('start-home-assistant-oauth'", '\n});\n'),
        context
      );
      return handlers['start-home-assistant-oauth']({}, 'http://ha.local:8123');
    }

    it('tells a new pairing the keyring is why it cannot be saved, not that a saved one is unreadable', async () => {
      // A first run has nothing saved: "cannot be read" would send it looking for one.
      await expect(pairWithoutKeyring('linux')).resolves.toMatchObject({
        success: false,
        code: 'OAUTH_KEYRING_CANNOT_SAVE',
      });
      await expect(pairWithoutKeyring('win32')).resolves.toMatchObject({
        code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE',
      });
    });
  });
});
