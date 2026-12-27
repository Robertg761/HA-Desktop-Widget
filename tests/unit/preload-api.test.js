/**
 * @jest-environment node
 */

const { EventEmitter } = require('events');

const { createElectronApi } = require('../../src/preload-api.cjs');

describe('preload Electron API', () => {
  function createIpcRenderer() {
    const ipcRenderer = new EventEmitter();
    ipcRenderer.invoke = jest.fn(async (channel, ...args) => ({ channel, args }));
    jest.spyOn(ipcRenderer, 'on');
    jest.spyOn(ipcRenderer, 'removeListener');
    return ipcRenderer;
  }

  it('maps renderer methods to the intended IPC channels and arguments', async () => {
    const ipcRenderer = createIpcRenderer();
    const api = createElectronApi(ipcRenderer, 'test-platform');
    const objectArg = { value: true };
    const cases = [
      ['beginLayerDrag', [], 'begin-layer-drag', []],
      ['endLayerDrag', [], 'end-layer-drag', []],
      ['getDesktopInfo', [], 'get-desktop-info', []],
      ['getDesktopIntegration', [], 'get-desktop-integration', []],
      ['getDesktopBlurStatus', [], 'get-desktop-blur-status', []],
      ['setDesktopBlur', [true], 'set-desktop-blur', [true]],
      ['signalRendererReady', [], 'renderer-ready', []],
      ['startRoomCapture', ['192.168.1.3', true], 'start-room-capture', ['192.168.1.3', true]],
      ['revealRoomCertificate', ['id'], 'reveal-room-certificate', ['id']],
      ['readRoomCapture', ['id'], 'read-room-capture', ['id']],
      ['stopRoomCapture', ['id'], 'stop-room-capture', ['id']],
      ['roomEngineReady', [], 'room-engine-ready', []],
      ['roomEngineStatus', [], 'room-engine-status', []],
      ['installRoomEngine', [], 'install-room-engine', []],
      ['cancelRoomEngineInstall', [], 'cancel-room-engine-install', []],
      ['reconstructRoom', [objectArg], 'reconstruct-room', [objectArg]],
      ['cancelRoomReconstruction', [], 'cancel-room-reconstruction', []],
      ['getConfig', [], 'get-config', []],
      ['getLocaleBootstrap', [], 'get-locale-bootstrap', []],
      ['getLocalePacks', [], 'get-locale-packs', [false]],
      ['getLocalePacks', [true], 'get-locale-packs', [true]],
      ['downloadLocalePack', ['fr'], 'download-locale-pack', ['fr']],
      ['removeLocalePack', ['fr'], 'remove-locale-pack', ['fr']],
      ['updateConfig', [objectArg], 'update-config', [objectArg]],
      [
        'replaceConfigEntityId',
        ['light.old', 'light.new'],
        'replace-config-entity-id',
        ['light.old', 'light.new'],
      ],
      ['clearTokenResetReason', [], 'clear-token-reset-reason', []],
      ['saveConfig', [objectArg], 'save-config', [objectArg]],
      ['pinEntityToDesktop', ['light.office'], 'pin-entity-to-desktop', ['light.office', null]],
      ['unpinEntityFromDesktop', ['light.office'], 'unpin-entity-from-desktop', ['light.office']],
      ['setDesktopPinEditMode', [true], 'set-desktop-pin-edit-mode', [true]],
      [
        'updateDesktopPinBounds',
        ['light.office', objectArg],
        'update-desktop-pin-bounds',
        ['light.office', objectArg],
      ],
      [
        'nudgeDesktopPin',
        ['light.office', objectArg],
        'nudge-desktop-pin',
        ['light.office', objectArg],
      ],
      [
        'syncDesktopPinContentMinBounds',
        ['light.office', objectArg],
        'sync-desktop-pin-content-min-bounds',
        ['light.office', objectArg],
      ],
      ['getDesktopPinBootstrap', ['light.office'], 'get-desktop-pin-bootstrap', ['light.office']],
      ['showAlertPopup', [objectArg], 'show-alert-popup', [objectArg]],
      ['getAlertPopupBootstrap', [], 'get-alert-popup-bootstrap', []],
      ['alertPopupAction', [0, 'camera'], 'alert-popup-action', [0, 'camera']],
      ['publishHaConnectionState', ['connected'], 'publish-ha-connection-state', ['connected']],
      ['publishHaUnitSystem', [objectArg], 'publish-ha-unit-system', [objectArg]],
      ['publishHaSnapshot', [objectArg], 'publish-ha-snapshot', [objectArg]],
      ['publishHaEntityUpdate', [objectArg], 'publish-ha-entity-update', [objectArg]],
      [
        'requestDesktopPinAction',
        ['light.office', 'focus-main', objectArg],
        'request-desktop-pin-action',
        ['light.office', 'focus-main', objectArg],
      ],
      [
        'respondDesktopPinActionRequest',
        ['request-1', objectArg],
        'desktop-pin-action-response',
        ['request-1', objectArg],
      ],
      [
        'showEntityTileMenu',
        ['light.office'],
        'show-entity-tile-menu',
        ['light.office', null, null],
      ],
      [
        'showEntityTileMenu',
        ['light.office', null, [{ id: 'b', name: 'B' }]],
        'show-entity-tile-menu',
        ['light.office', null, [{ id: 'b', name: 'B' }]],
      ],
      ['updateTrayEntityIcon', [objectArg], 'update-tray-entity-icon', [objectArg]],
      ['chooseProfileSyncFolder', ['cloudFile'], 'choose-profile-sync-folder', ['cloudFile', '']],
      [
        'chooseProfileSyncFolder',
        ['dropbox', '/tmp/shared'],
        'choose-profile-sync-folder',
        ['dropbox', '/tmp/shared'],
      ],
      ['copyProfileSyncFile', ['/a', '/b'], 'copy-profile-sync-file', ['/a', '/b']],
      ['getProfileSyncStatus', [], 'get-profile-sync-status', []],
      ['exportSettingsFile', [], 'export-settings-file', []],
      ['previewSettingsImport', [], 'preview-settings-import', []],
      ['applySettingsImport', ['import-id'], 'apply-settings-import', ['import-id']],
      ['runProfileSync', ['push'], 'run-profile-sync', ['push']],
      [
        'setProfileSyncPassphrase',
        ['secret', true, true],
        'set-profile-sync-passphrase',
        ['secret', true, true],
      ],
      [
        'setProfileSyncPassphrase',
        ['secret', true],
        'set-profile-sync-passphrase',
        ['secret', true, null],
      ],
      ['clearProfileSyncPassphrase', [], 'clear-profile-sync-passphrase', []],
      ['resolveProfileSyncFirstEnable', ['merge'], 'resolve-profile-sync-first-enable', ['merge']],
      ['listProfileSyncBackups', [], 'list-profile-sync-backups', []],
      ['getCloudSyncAccount', [], 'get-cloud-sync-account', []],
      ['signInToCloudSync', ['google'], 'cloud-sync-sign-in', ['google']],
      ['cancelCloudSyncSignIn', [], 'cloud-sync-cancel-sign-in', []],
      ['signOutOfCloudSync', [], 'cloud-sync-sign-out', []],
      ['openCloudSyncBilling', [], 'cloud-sync-open-billing', []],
      ['deleteCloudSyncAccount', [], 'cloud-sync-delete-account', []],
      ['listCloudSyncDevices', [], 'cloud-sync-list-devices', []],
      ['signOutCloudSyncDevice', ['device-1'], 'cloud-sync-sign-out-device', ['device-1']],
      ['signOutOtherCloudSyncDevices', [], 'cloud-sync-sign-out-other-devices', []],
      [
        'restoreProfileSyncBackup',
        ['local-profile-1.json'],
        'restore-profile-sync-backup',
        ['local-profile-1.json'],
      ],
      ['setOpacity', [0.8], 'set-opacity', [0.8]],
      ['previewWindowEffects', [objectArg], 'preview-window-effects', [objectArg]],
      ['setAlwaysOnTop', [true], 'set-always-on-top', [true]],
      ['getWindowState', [], 'get-window-state', []],
      ['getWindowDisplays', [], 'get-window-displays', []],
      ['getLoginItemSettings', [], 'get-login-item-settings', []],
      ['setLoginItemSettings', [true], 'set-login-item-settings', [true]],
      ['minimizeWindow', [], 'minimize-window', []],
      ['closeWindow', [], 'close-window', []],
      ['focusWindow', [], 'focus-window', []],
      ['showWindow', [], 'show-window', []],
      ['publishOmarchyBarTiles', [objectArg], 'publish-omarchy-bar-tiles', [objectArg]],
      ['publishTrayQuickAccess', [[objectArg]], 'publish-tray-quick-access', [[objectArg]]],
      ['restartApp', [], 'restart-app', []],
      [
        'registerHotkey',
        ['light.office', 'Ctrl+1', 'toggle'],
        'register-hotkey',
        ['light.office', 'Ctrl+1', 'toggle'],
      ],
      ['unregisterHotkey', ['light.office'], 'unregister-hotkey', ['light.office']],
      ['registerHotkeys', [], 'register-hotkeys', []],
      ['toggleHotkeys', [true], 'toggle-hotkeys', [true]],
      ['validateHotkey', ['Ctrl+1'], 'validate-hotkey', ['Ctrl+1']],
      ['registerPopupHotkey', ['Ctrl+Space'], 'register-popup-hotkey', ['Ctrl+Space']],
      ['unregisterPopupHotkey', [], 'unregister-popup-hotkey', []],
      ['getPopupHotkey', [], 'get-popup-hotkey', []],
      ['isPopupHotkeyAvailable', [], 'is-popup-hotkey-available', []],
      ['setHotkeyRecording', [true], 'set-hotkey-recording', [true]],
      ['toggleAlerts', [true], 'toggle-alerts', [true]],
      ['setPersistentNotificationToasts', [false], 'set-persistent-notification-toasts', [false]],
      [
        'checkForUpdates',
        [{ allowPrerelease: true }],
        'check-for-updates',
        [{ allowPrerelease: true }],
      ],
      ['quitAndInstall', [], 'quit-and-install', []],
      ['getAppVersion', [], 'get-app-version', []],
      ['getOsInfo', [], 'get-os-info', []],
      ['openLogs', [], 'open-logs', []],
      ['openExternal', ['https://example.test'], 'open-external', ['https://example.test']],
      ['startCardDonation', [5], 'start-card-donation', [{ amount: 5 }]],
      ['writeClipboardText', ['report'], 'write-clipboard-text', ['report']],
      [
        'testHaConnection',
        ['https://ha.test', 'token'],
        'test-ha-connection',
        ['https://ha.test', 'token'],
      ],
      [
        'setActiveHomeAssistantUrl',
        ['https://remote.ha.test'],
        'set-active-ha-url',
        ['https://remote.ha.test'],
      ],
      ['discoverHomeAssistant', [], 'discover-home-assistant', []],
      [
        'startHomeAssistantOAuth',
        ['https://ha.test'],
        'start-home-assistant-oauth',
        ['https://ha.test'],
      ],
      ['cancelHomeAssistantOAuth', [], 'cancel-home-assistant-oauth', []],
      ['reopenHomeAssistantOAuth', [], 'reopen-home-assistant-oauth', []],
      ['setKeepSignInWithoutKeyring', [true], 'set-keep-sign-in-without-keyring', [true]],
      ['refreshHomeAssistantOAuth', [], 'refresh-home-assistant-oauth', []],
      ['disconnectHomeAssistantOAuth', [], 'disconnect-home-assistant-oauth', []],
      ['getDesktopCompanionRegistration', [], 'get-desktop-companion-registration', []],
      ['getDesktopCompanionState', [], 'get-desktop-companion-state', []],
      ['applyDesktopCompanionCommand', ['toggle'], 'apply-desktop-companion-command', ['toggle']],
      ['debugLog', [objectArg], 'debug-log', [objectArg]],
    ];

    expect(api.platform).toBe('test-platform');
    for (const [method, callArgs, channel, ipcArgs] of cases) {
      ipcRenderer.invoke.mockClear();
      await api[method](...callArgs);
      expect(ipcRenderer.invoke).toHaveBeenCalledWith(channel, ...ipcArgs);
    }
  });

  it('forwards event data and removes exactly the registered listener', () => {
    const ipcRenderer = createIpcRenderer();
    const api = createElectronApi(ipcRenderer, 'test-platform');
    const listeners = [
      ['onHotkeyTriggered', 'hotkey-triggered'],
      ['onOmarchyBarEntityAction', 'omarchy-bar-entity-action'],
      ['onHotkeyRegistrationFailed', 'hotkey-registration-failed'],
      ['onAutoUpdate', 'auto-update'],
      ['onProfileSyncStatus', 'profile-sync-status'],
      ['onHomeAssistantOAuthProgress', 'home-assistant-oauth-progress'],
      ['onConfigUpdated', 'config-updated'],
      ['onConfigPersistenceWarning', 'config-persistence-warning'],
      ['onDesktopPinUpdate', 'desktop-pin-update'],
      ['onDesktopPinSnapshotNeeded', 'desktop-pin-snapshot-needed'],
      ['onTrayEntitiesRefreshNeeded', 'tray-entities-refresh-needed'],
      ['onDesktopPinActionRequested', 'desktop-pin-action-requested'],
      ['onDesktopPinEditModeEnded', 'desktop-pin-edit-mode-ended'],
      ['onDesktopPinOpened', 'desktop-pin-opened'],
      ['onAlertPopupUpdate', 'alert-popup-update'],
      ['onEntityTileHotkeyRequested', 'entity-tile-hotkey-requested'],
      ['onEntityTileActionRequested', 'entity-tile-action-requested'],
      ['onTrayQuickAccessAction', 'tray-quick-access-action'],
      ['onDesktopCompanionStateChanged', 'desktop-companion-state-changed'],
      ['onLocalePacksUpdated', 'locale-packs-updated'],
    ];

    for (const [method, channel] of listeners) {
      const callback = jest.fn();
      const cleanup = api[method](callback);
      const handler = ipcRenderer.on.mock.calls.at(-1)[1];

      ipcRenderer.emit(channel, {}, { channel });
      expect(callback).toHaveBeenCalledWith({ channel });

      cleanup();
      expect(ipcRenderer.removeListener).toHaveBeenCalledWith(channel, handler);
      callback.mockClear();
      ipcRenderer.emit(channel, {}, { channel });
      expect(callback).not.toHaveBeenCalled();
    }
  });

  it('supports payload-free events and rejects invalid callbacks', () => {
    const ipcRenderer = createIpcRenderer();
    const api = createElectronApi(ipcRenderer, 'test-platform');
    const callback = jest.fn();
    const cleanup = api.onOpenSettings(callback);

    ipcRenderer.emit('open-settings', { ignored: true }, { ignored: true });
    expect(callback).toHaveBeenCalledWith();
    cleanup();

    const supportCallback = jest.fn();
    const supportCleanup = api.onOpenSupportDevelopment(supportCallback);
    ipcRenderer.emit('open-support-development', { ignored: true }, { ignored: true });
    expect(supportCallback).toHaveBeenCalledWith();
    supportCleanup();

    expect(() => api.onHotkeyTriggered(null)).toThrow(
      'hotkey-triggered listener requires a callback'
    );
    expect(() => api.onConfigUpdated(null)).toThrow('config-updated listener requires a callback');
  });

  it('shares one config listener across subscribers and removes it after the last cleanup', () => {
    const ipcRenderer = createIpcRenderer();
    const api = createElectronApi(ipcRenderer, 'test-platform');
    const firstCallback = jest.fn();
    const secondCallback = jest.fn();

    const cleanupFirst = api.onConfigUpdated(firstCallback);
    const cleanupSecond = api.onConfigUpdated(secondCallback);
    expect(ipcRenderer.on).toHaveBeenCalledTimes(1);

    ipcRenderer.emit('config-updated', {}, { configRevision: 1 });
    expect(firstCallback).toHaveBeenCalledTimes(1);
    expect(secondCallback).toHaveBeenCalledTimes(1);

    cleanupFirst();
    expect(ipcRenderer.removeListener).not.toHaveBeenCalled();
    ipcRenderer.emit('config-updated', {}, { configRevision: 2 });
    expect(firstCallback).toHaveBeenCalledTimes(1);
    expect(secondCallback).toHaveBeenCalledTimes(2);

    cleanupSecond();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith('config-updated', expect.any(Function));
  });

  it('buffers config echoes until concurrent renderer mutations settle and drops stale revisions', async () => {
    const ipcRenderer = createIpcRenderer();
    const resolvers = [];
    ipcRenderer.invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    const api = createElectronApi(ipcRenderer, 'test-platform');
    const callback = jest.fn();
    api.onConfigUpdated(callback);

    const firstUpdate = api.updateConfig({ favoriteEntities: ['light.first'] });
    const secondUpdate = api.updateConfig({ favoriteEntities: ['light.second'] });
    ipcRenderer.emit('config-updated', {}, { homeAssistant: {}, configRevision: 2 });
    ipcRenderer.emit('config-updated', {}, { homeAssistant: {}, configRevision: 1 });
    expect(callback).not.toHaveBeenCalled();

    resolvers[0]({ homeAssistant: {}, configRevision: 1 });
    await firstUpdate;
    expect(callback).not.toHaveBeenCalled();

    resolvers[1]({ homeAssistant: {}, configRevision: 2 });
    await secondUpdate;
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenLastCalledWith(expect.objectContaining({ configRevision: 2 }));

    ipcRenderer.emit('config-updated', {}, { homeAssistant: {}, configRevision: 1 });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('tells main which config revision each update was built from', async () => {
    const ipcRenderer = createIpcRenderer();
    ipcRenderer.invoke.mockImplementation(async (channel) =>
      channel === 'get-config' ? { homeAssistant: {}, configRevision: 3 } : { configRevision: 9 }
    );
    const api = createElectronApi(ipcRenderer, 'test-platform');
    api.onConfigUpdated(jest.fn());

    await api.getConfig();
    await api.updateConfig({ opacity: 0.5 });
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('update-config', {
      opacity: 0.5,
      configBaseRevision: 3,
    });

    // A delivered update (such as a profile sync pull) moves the base forward.
    ipcRenderer.emit('config-updated', {}, { homeAssistant: {}, configRevision: 12 });
    await api.updateConfig({ opacity: 0.6 });
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('update-config', {
      opacity: 0.6,
      configBaseRevision: 12,
    });
  });

  it('stamps a kept snapshot with the revision it was taken at, not the latest', async () => {
    const ipcRenderer = createIpcRenderer();
    ipcRenderer.invoke.mockImplementation(async (channel) =>
      channel === 'get-config' ? { homeAssistant: {}, configRevision: 3 } : { configRevision: 4 }
    );
    const api = createElectronApi(ipcRenderer, 'test-platform');
    api.onConfigUpdated(jest.fn());

    expect(api.getConfigRevision()).toBeNull();
    await api.getConfig();
    expect(api.getConfigRevision()).toBe(3);
    const rollback = { opacity: 0.5, configRevision: api.getConfigRevision() };

    // A profile sync pull lands before the rollback is sent.
    ipcRenderer.emit('config-updated', {}, { homeAssistant: {}, configRevision: 12 });
    expect(api.getConfigRevision()).toBe(12);
    await api.updateConfig(rollback);
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('update-config', {
      opacity: 0.5,
      configBaseRevision: 3,
    });

    // Anything that is not a config object goes to main untouched, for it to reject.
    await api.updateConfig(null);
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('update-config', null);
    await api.updateConfig(['not', 'a', 'config']);
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('update-config', ['not', 'a', 'config']);
  });

  it('tracks the authoritative revision returned by an atomic entity replacement', async () => {
    const ipcRenderer = createIpcRenderer();
    let resolveReplacement;
    ipcRenderer.invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveReplacement = resolve;
        })
    );
    const api = createElectronApi(ipcRenderer, 'test-platform');
    const callback = jest.fn();
    api.onConfigUpdated(callback);

    const replacement = api.replaceConfigEntityId('light.old', 'light.new');
    ipcRenderer.emit('config-updated', {}, { homeAssistant: {}, configRevision: 8 });
    expect(callback).not.toHaveBeenCalled();

    resolveReplacement({
      success: true,
      changed: true,
      config: { homeAssistant: {}, configRevision: 8 },
    });
    await expect(replacement).resolves.toMatchObject({ changed: true });
    expect(callback).toHaveBeenCalledWith({ homeAssistant: {}, configRevision: 8 });

    ipcRenderer.emit('config-updated', {}, { homeAssistant: {}, configRevision: 7 });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('drops a deferred config echo older than the authoritative failed-write revision', async () => {
    const ipcRenderer = createIpcRenderer();
    let rejectUpdate;
    ipcRenderer.invoke.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectUpdate = reject;
        })
    );
    const api = createElectronApi(ipcRenderer, 'test-platform');
    const callback = jest.fn();
    api.onConfigUpdated(callback);

    const update = api.updateConfig({ theme: 'dark' });
    ipcRenderer.emit('config-updated', {}, { theme: 'light', configRevision: 4 });

    const error = new Error('disk unavailable');
    error.result = { config: { theme: 'dark', configRevision: 5 } };
    rejectUpdate(error);

    await expect(update).rejects.toBe(error);
    expect(callback).not.toHaveBeenCalled();

    ipcRenderer.emit('config-updated', {}, { theme: 'dark', configRevision: 6 });
    expect(callback).toHaveBeenCalledWith({ theme: 'dark', configRevision: 6 });
  });

  it('resolves a failed Home Assistant pairing with its code instead of throwing it', async () => {
    // A thrown error crosses the context bridge with its message only, losing the code.
    const ipcRenderer = createIpcRenderer();
    const failure = { success: false, code: 'OAUTH_SERVER_UNREACHABLE', error: 'unreachable' };
    ipcRenderer.invoke.mockResolvedValue(failure);
    const api = createElectronApi(ipcRenderer, 'test-platform');

    await expect(api.startHomeAssistantOAuth('https://ha.test')).resolves.toEqual(failure);
  });

  it('uses an IPC channel fallback when a checked failure has no message', async () => {
    const ipcRenderer = createIpcRenderer();
    ipcRenderer.invoke.mockResolvedValue({ success: false });
    const api = createElectronApi(ipcRenderer, 'test-platform');

    await expect(api.setOpacity(0.5)).rejects.toMatchObject({
      message: 'set-opacity failed',
      result: { success: false },
    });
  });

  it.each([
    ['updateConfig', [{ theme: 'dark' }], 'update-config'],
    ['replaceConfigEntityId', ['light.old', 'light.new'], 'replace-config-entity-id'],
    ['clearTokenResetReason', [], 'clear-token-reset-reason'],
    ['saveConfig', [{ theme: 'dark' }], 'save-config'],
    ['clearProfileSyncPassphrase', [], 'clear-profile-sync-passphrase'],
    ['cancelHomeAssistantOAuth', [], 'cancel-home-assistant-oauth'],
    ['disconnectHomeAssistantOAuth', [], 'disconnect-home-assistant-oauth'],
    ['getDesktopCompanionRegistration', [], 'get-desktop-companion-registration'],
    ['applyDesktopCompanionCommand', ['show'], 'apply-desktop-companion-command'],
    ['restartApp', [], 'restart-app'],
    ['writeClipboardText', ['report'], 'write-clipboard-text'],
  ])(
    'rejects %s when the main-process persistence contract reports failure',
    async (method, args, channel) => {
      const ipcRenderer = createIpcRenderer();
      ipcRenderer.invoke.mockResolvedValue({
        success: false,
        error: 'disk unavailable',
        config: { homeAssistant: {} },
      });
      const api = createElectronApi(ipcRenderer, 'test-platform');

      await expect(api[method](...args)).rejects.toMatchObject({
        message: 'disk unavailable',
        result: expect.objectContaining({ success: false }),
      });
      expect(ipcRenderer.invoke).toHaveBeenCalledWith(channel, ...args);
    }
  );
});

describe('preload bootstrap', () => {
  it('exposes the created API through contextBridge', () => {
    jest.resetModules();
    const contextBridge = { exposeInMainWorld: jest.fn() };
    const ipcRenderer = { invoke: jest.fn(), on: jest.fn(), removeListener: jest.fn() };
    jest.doMock('electron', () => ({ contextBridge, ipcRenderer }));

    require('../../preload.js');

    expect(contextBridge.exposeInMainWorld).toHaveBeenCalledWith(
      'electronAPI',
      expect.objectContaining({ platform: process.platform, getConfig: expect.any(Function) })
    );
  });
});
