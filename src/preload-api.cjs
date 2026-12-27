function createElectronApi(ipcRenderer, platform) {
  const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
  const invokeChecked = async (channel, ...args) => {
    const result = await invoke(channel, ...args);
    if (result && typeof result === 'object' && result.success === false) {
      const error = new Error(result.error || `${channel} failed`);
      error.result = result;
      throw error;
    }
    return result;
  };
  const subscribe = (channel, callback, { includeData = true } = {}) => {
    if (typeof callback !== 'function') {
      throw new TypeError(`${channel} listener requires a callback`);
    }
    const handler = includeData ? (_event, data) => callback(data) : () => callback();
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  };
  let pendingConfigMutations = 0;
  let latestSettledConfigRevision = -1;
  let latestDeliveredConfigRevision = -1;
  let deferredConfigUpdate = null;
  const configUpdatedSubscribers = new Set();
  let configUpdatedHandler = null;

  const getConfigRevision = (value) => {
    const revision = Number(value?.configRevision);
    return Number.isFinite(revision) ? revision : null;
  };
  const deliverConfigUpdate = (nextConfig) => {
    const revision = getConfigRevision(nextConfig);
    if (
      revision !== null &&
      (revision < latestSettledConfigRevision || revision < latestDeliveredConfigRevision)
    ) {
      return;
    }
    if (revision !== null) {
      latestDeliveredConfigRevision = Math.max(latestDeliveredConfigRevision, revision);
    }
    configUpdatedSubscribers.forEach((callback) => callback(nextConfig));
  };
  const flushDeferredConfigUpdate = () => {
    if (pendingConfigMutations || !deferredConfigUpdate) return;
    const nextConfig = deferredConfigUpdate;
    deferredConfigUpdate = null;
    deliverConfigUpdate(nextConfig);
  };
  const invokeConfigMutation = async (channel, ...args) => {
    pendingConfigMutations += 1;
    try {
      const result = await invokeChecked(channel, ...args);
      const revision = getConfigRevision(result?.config || result);
      if (revision !== null) {
        latestSettledConfigRevision = Math.max(latestSettledConfigRevision, revision);
      }
      return result;
    } catch (error) {
      const revision = getConfigRevision(error?.result?.config);
      if (revision !== null) {
        latestSettledConfigRevision = Math.max(latestSettledConfigRevision, revision);
      }
      throw error;
    } finally {
      pendingConfigMutations = Math.max(0, pendingConfigMutations - 1);
      flushDeferredConfigUpdate();
    }
  };
  const getLatestConfigRevision = () =>
    Math.max(latestSettledConfigRevision, latestDeliveredConfigRevision);
  // Every update says which config revision it was built from, so main can tell
  // a snapshot taken before a profile sync pull from a change made after it. A
  // snapshot that carries its own configRevision (one kept for a later rollback)
  // is stamped with that; anything else is taken to be built from the latest.
  const updateConfig = (config) => {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return invokeConfigMutation('update-config', config);
    }
    const { configRevision: _snapshotRevision, ...payload } = config;
    const snapshotRevision = getConfigRevision(config);
    const baseRevision = snapshotRevision ?? getLatestConfigRevision();
    if (baseRevision >= 0) payload.configBaseRevision = baseRevision;
    return invokeConfigMutation('update-config', payload);
  };
  const replaceConfigEntityId = (oldEntityId, newEntityId) =>
    invokeConfigMutation('replace-config-entity-id', oldEntityId, newEntityId);
  const subscribeConfigUpdated = (callback) => {
    if (typeof callback !== 'function') {
      throw new TypeError('config-updated listener requires a callback');
    }
    configUpdatedSubscribers.add(callback);
    if (!configUpdatedHandler) {
      configUpdatedHandler = (_event, nextConfig) => {
        if (pendingConfigMutations) {
          const deferredRevision = getConfigRevision(deferredConfigUpdate);
          const nextRevision = getConfigRevision(nextConfig);
          if (
            !deferredConfigUpdate ||
            nextRevision === null ||
            deferredRevision === null ||
            nextRevision >= deferredRevision
          ) {
            deferredConfigUpdate = nextConfig;
          }
          return;
        }
        deliverConfigUpdate(nextConfig);
      };
      ipcRenderer.on('config-updated', configUpdatedHandler);
    }
    return () => {
      configUpdatedSubscribers.delete(callback);
      if (!configUpdatedSubscribers.size && configUpdatedHandler) {
        ipcRenderer.removeListener('config-updated', configUpdatedHandler);
        configUpdatedHandler = null;
        deferredConfigUpdate = null;
      }
    };
  };

  return {
    platform,

    signalRendererReady: () => invoke('renderer-ready'),
    startRoomCapture: (address, temporary) => invoke('start-room-capture', address, temporary),
    revealRoomCertificate: (id) => invoke('reveal-room-certificate', id),
    readRoomCapture: (id) => invoke('read-room-capture', id),
    stopRoomCapture: (id) => invoke('stop-room-capture', id),
    roomEngineReady: () => invoke('room-engine-ready'),
    roomEngineStatus: () => invoke('room-engine-status'),
    installRoomEngine: () => invoke('install-room-engine'),
    cancelRoomEngineInstall: () => invoke('cancel-room-engine-install'),
    reconstructRoom: (frames) => invoke('reconstruct-room', frames),
    cancelRoomReconstruction: () => invoke('cancel-room-reconstruction'),
    getConfig: async () => {
      const result = await invoke('get-config');
      const revision = getConfigRevision(result);
      if (revision !== null) {
        latestDeliveredConfigRevision = Math.max(latestDeliveredConfigRevision, revision);
      }
      return result;
    },
    getLocaleBootstrap: () => invoke('get-locale-bootstrap'),
    getLocalePacks: (forceRefresh = false) => invoke('get-locale-packs', forceRefresh),
    downloadLocalePack: (locale) => invoke('download-locale-pack', locale),
    removeLocalePack: (locale) => invoke('remove-locale-pack', locale),
    updateConfig,
    getConfigRevision: () => {
      const revision = getLatestConfigRevision();
      return revision >= 0 ? revision : null;
    },
    replaceConfigEntityId,
    clearTokenResetReason: () => invokeChecked('clear-token-reset-reason'),
    saveConfig: (config) => invokeChecked('save-config', config),
    pinEntityToDesktop: (entityId, supportInfo = null) =>
      invoke('pin-entity-to-desktop', entityId, supportInfo),
    unpinEntityFromDesktop: (entityId) => invoke('unpin-entity-from-desktop', entityId),
    setDesktopPinEditMode: (enabled) => invoke('set-desktop-pin-edit-mode', enabled),
    updateDesktopPinBounds: (entityId, bounds) =>
      invoke('update-desktop-pin-bounds', entityId, bounds),
    nudgeDesktopPin: (entityId, delta) => invoke('nudge-desktop-pin', entityId, delta),
    syncDesktopPinContentMinBounds: (entityId, minBounds) =>
      invoke('sync-desktop-pin-content-min-bounds', entityId, minBounds),
    getDesktopPinBootstrap: (entityId) => invoke('get-desktop-pin-bootstrap', entityId),
    publishHaConnectionState: (status) => invoke('publish-ha-connection-state', status),
    publishHaUnitSystem: (unitSystem) => invoke('publish-ha-unit-system', unitSystem),
    publishHaSnapshot: (states) => invoke('publish-ha-snapshot', states),
    publishHaEntityUpdate: (entity) => invoke('publish-ha-entity-update', entity),
    requestDesktopPinAction: (entityId, action, payload) =>
      invoke('request-desktop-pin-action', entityId, action, payload),
    respondDesktopPinActionRequest: (requestId, response) =>
      invoke('desktop-pin-action-response', requestId, response),
    showEntityTileMenu: (entityId, supportInfo = null, movePages = null) =>
      invoke('show-entity-tile-menu', entityId, supportInfo, movePages),
    updateTrayEntityIcon: (payload) => invoke('update-tray-entity-icon', payload),
    chooseProfileSyncFolder: (provider, currentFolder = '') =>
      invoke('choose-profile-sync-folder', provider, currentFolder),
    copyProfileSyncFile: (fromPath, toPath) => invoke('copy-profile-sync-file', fromPath, toPath),
    getProfileSyncStatus: () => invoke('get-profile-sync-status'),
    runProfileSync: (direction) => invoke('run-profile-sync', direction),
    setProfileSyncPassphrase: (passphrase, remember, encryptionEnabled = null) =>
      invoke('set-profile-sync-passphrase', passphrase, remember, encryptionEnabled),
    clearProfileSyncPassphrase: () => invokeChecked('clear-profile-sync-passphrase'),
    resolveProfileSyncFirstEnable: (choice) => invoke('resolve-profile-sync-first-enable', choice),
    listProfileSyncBackups: () => invoke('list-profile-sync-backups'),
    restoreProfileSyncBackup: (id) => invoke('restore-profile-sync-backup', id),
    exportSettingsFile: () => invoke('export-settings-file'),
    previewSettingsImport: () => invoke('preview-settings-import'),
    applySettingsImport: (id) => invokeConfigMutation('apply-settings-import', id),
    getCloudSyncAccount: () => invoke('get-cloud-sync-account'),
    signInToCloudSync: (provider) => invoke('cloud-sync-sign-in', provider),
    cancelCloudSyncSignIn: () => invoke('cloud-sync-cancel-sign-in'),
    signOutOfCloudSync: () => invoke('cloud-sync-sign-out'),
    openCloudSyncBilling: () => invoke('cloud-sync-open-billing'),
    deleteCloudSyncAccount: () => invoke('cloud-sync-delete-account'),
    listCloudSyncDevices: () => invoke('cloud-sync-list-devices'),
    signOutCloudSyncDevice: (deviceId) => invoke('cloud-sync-sign-out-device', deviceId),
    signOutOtherCloudSyncDevices: () => invoke('cloud-sync-sign-out-other-devices'),

    setOpacity: (opacity) => invokeChecked('set-opacity', opacity),
    previewWindowEffects: (effects) => invoke('preview-window-effects', effects),
    setAlwaysOnTop: (value) => invokeChecked('set-always-on-top', value),
    beginLayerDrag: () => invoke('begin-layer-drag'),
    endLayerDrag: () => invoke('end-layer-drag'),
    getDesktopInfo: () => invoke('get-desktop-info'),
    getDesktopIntegration: () => invoke('get-desktop-integration'),
    getDesktopBlurStatus: () => invoke('get-desktop-blur-status'),
    setDesktopBlur: (enabled) => invoke('set-desktop-blur', enabled),
    getWindowState: () => invoke('get-window-state'),
    getWindowDisplays: () => invoke('get-window-displays'),
    getLoginItemSettings: () => invoke('get-login-item-settings'),
    setLoginItemSettings: (openAtLogin) => invoke('set-login-item-settings', openAtLogin),
    minimizeWindow: () => invoke('minimize-window'),
    closeWindow: () => invoke('close-window'),
    focusWindow: () => invoke('focus-window'),
    showWindow: () => invoke('show-window'),
    publishOmarchyBarTiles: (payload) => invoke('publish-omarchy-bar-tiles', payload),
    restartApp: () => invokeChecked('restart-app'),

    registerHotkey: (entityId, hotkey, action) =>
      invoke('register-hotkey', entityId, hotkey, action),
    unregisterHotkey: (entityId) => invoke('unregister-hotkey', entityId),
    registerHotkeys: () => invoke('register-hotkeys'),
    toggleHotkeys: (enabled) => invoke('toggle-hotkeys', enabled),
    validateHotkey: (hotkey) => invoke('validate-hotkey', hotkey),
    registerPopupHotkey: (hotkey) => invoke('register-popup-hotkey', hotkey),
    unregisterPopupHotkey: () => invoke('unregister-popup-hotkey'),
    getPopupHotkey: () => invoke('get-popup-hotkey'),
    isPopupHotkeyAvailable: () => invoke('is-popup-hotkey-available'),
    setHotkeyRecording: (active) => invoke('set-hotkey-recording', active),

    toggleAlerts: (enabled) => invoke('toggle-alerts', enabled),
    showAlertPopup: (request) => invoke('show-alert-popup', request),
    getAlertPopupBootstrap: () => invoke('get-alert-popup-bootstrap'),
    // `action` is 'dismiss', 'open' or a button's number; `target` 'camera' opens the camera.
    alertPopupAction: (action, target) => invoke('alert-popup-action', action, target),
    setPersistentNotificationToasts: (enabled) =>
      invoke('set-persistent-notification-toasts', enabled),

    checkForUpdates: (options) => invoke('check-for-updates', options),
    quitAndInstall: () => invoke('quit-and-install'),

    getAppVersion: () => invoke('get-app-version'),
    getOsInfo: () => invoke('get-os-info'),
    openLogs: () => invoke('open-logs'),
    openExternal: (url) => invoke('open-external', url),
    // Resolves with { status: 'complete' | 'cancelled' | 'failed' | 'already-open' } once the
    // checkout window is done with.
    startCardDonation: (amount) => invoke('start-card-donation', { amount }),
    writeClipboardText: (text) => invokeChecked('write-clipboard-text', text),
    testHaConnection: (url, token) => invoke('test-ha-connection', url, token),
    setActiveHomeAssistantUrl: (url) => invoke('set-active-ha-url', url),
    discoverHomeAssistant: () => invoke('discover-home-assistant'),
    // Resolves with { success: false, code } instead of throwing: an error thrown across the
    // context bridge keeps only its message, and callers need the code (canceled, unreachable).
    startHomeAssistantOAuth: (url) => invoke('start-home-assistant-oauth', url),
    cancelHomeAssistantOAuth: () => invokeChecked('cancel-home-assistant-oauth'),
    reopenHomeAssistantOAuth: () => invoke('reopen-home-assistant-oauth'),
    setKeepSignInWithoutKeyring: (enabled) => invoke('set-keep-sign-in-without-keyring', enabled),
    onHomeAssistantOAuthProgress: (callback) =>
      subscribe('home-assistant-oauth-progress', callback),
    refreshHomeAssistantOAuth: () => invoke('refresh-home-assistant-oauth'),
    disconnectHomeAssistantOAuth: () => invokeChecked('disconnect-home-assistant-oauth'),
    getDesktopCompanionRegistration: async () =>
      (await invokeChecked('get-desktop-companion-registration')).registration,
    getDesktopCompanionState: () => invoke('get-desktop-companion-state'),
    applyDesktopCompanionCommand: async (action) =>
      (await invokeChecked('apply-desktop-companion-command', action)).state,
    debugLog: (payload) => invoke('debug-log', payload),

    onHotkeyTriggered: (callback) => subscribe('hotkey-triggered', callback),
    onOmarchyBarEntityAction: (callback) => subscribe('omarchy-bar-entity-action', callback),
    onHotkeyRegistrationFailed: (callback) => subscribe('hotkey-registration-failed', callback),
    onAutoUpdate: (callback) => subscribe('auto-update', callback),
    onOpenSettings: (callback) => subscribe('open-settings', callback, { includeData: false }),
    onOpenSupportDevelopment: (callback) =>
      subscribe('open-support-development', callback, { includeData: false }),
    onProfileSyncStatus: (callback) => subscribe('profile-sync-status', callback),
    onConfigUpdated: subscribeConfigUpdated,
    onConfigPersistenceWarning: (callback) => subscribe('config-persistence-warning', callback),
    onDesktopPinUpdate: (callback) => subscribe('desktop-pin-update', callback),
    onAlertPopupUpdate: (callback) => subscribe('alert-popup-update', callback),
    onDesktopPinSnapshotNeeded: (callback) => subscribe('desktop-pin-snapshot-needed', callback),
    onTrayEntitiesRefreshNeeded: (callback) => subscribe('tray-entities-refresh-needed', callback),
    onDesktopPinActionRequested: (callback) => subscribe('desktop-pin-action-requested', callback),
    onDesktopPinEditModeEnded: (callback) => subscribe('desktop-pin-edit-mode-ended', callback),
    onDesktopPinOpened: (callback) => subscribe('desktop-pin-opened', callback),
    onEntityTileHotkeyRequested: (callback) => subscribe('entity-tile-hotkey-requested', callback),
    onEntityTileActionRequested: (callback) => subscribe('entity-tile-action-requested', callback),
    publishTrayQuickAccess: (items) => invoke('publish-tray-quick-access', items),
    onTrayQuickAccessAction: (callback) => subscribe('tray-quick-access-action', callback),
    onDesktopCompanionStateChanged: (callback) =>
      subscribe('desktop-companion-state-changed', callback),
    onLocalePacksUpdated: (callback) => subscribe('locale-packs-updated', callback),
  };
}

module.exports = { createElectronApi };
