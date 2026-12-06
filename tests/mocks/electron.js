/**
 * Mock Electron APIs for Testing
 *
 * This module mocks the window.electronAPI interface that's exposed
 * by preload.js to the renderer process. All methods return promises
 * to match the async IPC behavior.
 */

const { replaceConfigEntityIdReferences } = require('../../src/config-entity-references.cjs');

// Mock configuration storage
let mockConfig = {
  windowPosition: { x: 100, y: 100 },
  windowSize: { width: 500, height: 600 },
  alwaysOnTop: true,
  opacity: 0.95,
  homeAssistant: {
    url: 'http://homeassistant.local:8123',
    token: 'mock_long_lived_access_token',
    tokenEncrypted: false,
  },
  globalHotkeys: {
    enabled: false,
    hotkeys: {},
  },
  entityAlerts: {
    enabled: false,
    alerts: {},
  },
  popupHotkey: '',
  favoriteEntities: ['light.living_room', 'switch.bedroom', 'sensor.temperature'],
  desktopPins: {},
  trayEntities: {},
  customEntityNames: {},
  customEntityIcons: {},
  quickAccessTileOptions: {},
  selectedWeatherEntity: null,
  primaryMediaPlayer: null,
  ui: {
    theme: 'auto',
    language: 'auto',
    highContrast: false,
    opaquePanels: false,
    density: 'comfortable',
    customColors: [],
    personalizationSectionsCollapsed: {},
    use24HourClock: false,
    timeFormat: 'system',
    dateFormat: 'weekday-short',
    enableInteractionDebugLogs: false,
  },
  customTabs: [],
  profileSync: {
    enabled: false,
    provider: 'cloudFile',
    cloudFilePath: '',
    syncScope: {
      preset: 'all',
      sections: {
        quickAccessLayout: true,
        visualPersonalization: true,
        automationAlerts: true,
        connectionMediaPreferences: true,
      },
    },
    intervalMinutes: 5,
    encryptionEnabled: false,
    rememberPassphrase: false,
    passphraseEncrypted: false,
    lastSyncAt: null,
    lastSyncStatus: 'idle',
    lastSyncError: '',
    deviceId: 'test-device-1',
  },
};

// Event listeners storage
const eventListeners = {
  hotkeyTriggered: [],
  hotkeyRegistrationFailed: [],
  autoUpdate: [],
  openSettings: [],
  profileSyncStatus: [],
  homeAssistantOAuthProgress: [],
  configUpdated: [],
  configPersistenceWarning: [],
  desktopPinUpdate: [],
  desktopPinSnapshotNeeded: [],
  trayEntitiesRefreshNeeded: [],
  desktopPinActionRequested: [],
  desktopPinEditModeEnded: [],
  desktopPinOpened: [],
  entityTileHotkeyRequested: [],
  entityTileActionRequested: [],
  desktopCompanionStateChanged: [],
  localePacksUpdated: [],
};

/**
 * Creates a mock window.electronAPI object
 */
function createMockElectronAPI() {
  const chooseProfileSyncFolder = jest.fn((provider = 'cloudFile') =>
    Promise.resolve({
      canceled: false,
      folderPath: '/tmp/profile-sync',
      filePath: '/tmp/profile-sync/ha-widget-profile-sync.json',
      provider,
    })
  );
  const copyProfileSyncFile = jest.fn((_fromPath, _toPath) =>
    Promise.resolve({
      ok: true,
      status: 'copied',
      copied: true,
    })
  );

  return {
    platform: 'test',
    signalRendererReady: jest.fn(() => Promise.resolve({ success: true })),

    // Config Operations
    getConfig: jest.fn(() => Promise.resolve({ ...mockConfig })),
    getLocaleBootstrap: jest.fn(() =>
      Promise.resolve({
        languageSetting: mockConfig.ui?.language || 'auto',
        detectedLocale: 'en',
        requestedLocale:
          mockConfig.ui?.language === 'auto' ? 'en' : mockConfig.ui?.language || 'en',
        activeLocale: 'en',
        fallbackLocale: 'en',
        localeSource: 'bundled',
        packInstalled: true,
        usingEnglishFallback: false,
        messages: {},
        installedPacks: [],
      })
    ),
    getLocalePacks: jest.fn(() =>
      Promise.resolve([
        {
          locale: 'fr',
          displayName: 'Français',
          englishName: 'French',
          version: '1.0.0',
          latestVersion: '1.0.0',
          installed: false,
          updateAvailable: false,
        },
      ])
    ),
    downloadLocalePack: jest.fn((locale) =>
      Promise.resolve({
        success: true,
        pack: {
          locale,
          displayName: locale,
          englishName: locale,
          version: '1.0.0',
          installed: true,
        },
        packs: [
          {
            locale,
            displayName: locale,
            englishName: locale,
            version: '1.0.0',
            latestVersion: '1.0.0',
            installed: true,
            updateAvailable: false,
          },
        ],
      })
    ),
    removeLocalePack: jest.fn((locale) =>
      Promise.resolve({
        success: true,
        removed: true,
        locale,
        packs: [],
      })
    ),
    updateConfig: jest.fn((config) => {
      mockConfig = {
        ...mockConfig,
        ...config,
        ui: { ...(mockConfig.ui || {}), ...(config.ui || {}) },
        profileSync: { ...(mockConfig.profileSync || {}), ...(config.profileSync || {}) },
      };
      if (
        ['encryption_unavailable', 'decryption_failed', 'not_persisted'].includes(
          mockConfig.tokenResetReason
        ) &&
        mockConfig.homeAssistant?.token &&
        mockConfig.homeAssistant.token !== 'YOUR_LONG_LIVED_ACCESS_TOKEN'
      ) {
        delete mockConfig.tokenResetReason;
      }
      return Promise.resolve({ ...mockConfig });
    }),
    replaceConfigEntityId: jest.fn((oldEntityId, newEntityId) => {
      const replacement = replaceConfigEntityIdReferences(mockConfig, oldEntityId, newEntityId);
      if (replacement.changed) mockConfig = replacement.config;
      return Promise.resolve({
        success: true,
        changed: replacement.changed,
        config: { ...mockConfig },
      });
    }),
    clearTokenResetReason: jest.fn(() => {
      delete mockConfig.tokenResetReason;
      return Promise.resolve({ ...mockConfig });
    }),
    saveConfig: jest.fn((config) => {
      mockConfig = { ...mockConfig, ...config };
      return Promise.resolve();
    }),
    chooseProfileSyncFolder,
    copyProfileSyncFile,
    chooseProfileSyncFile: chooseProfileSyncFolder,
    getProfileSyncStatus: jest.fn(() =>
      Promise.resolve({
        enabled: !!mockConfig.profileSync?.enabled,
        provider: mockConfig.profileSync?.provider || 'cloudFile',
        cloudFilePath: mockConfig.profileSync?.cloudFilePath || '',
        syncScope: mockConfig.profileSync?.syncScope || {
          preset: 'all',
          sections: {
            quickAccessLayout: true,
            visualPersonalization: true,
            automationAlerts: true,
            connectionMediaPreferences: true,
          },
        },
        intervalMinutes: mockConfig.profileSync?.intervalMinutes || 5,
        encryptionEnabled: !!mockConfig.profileSync?.encryptionEnabled,
        rememberPassphrase: !!mockConfig.profileSync?.rememberPassphrase,
        passphraseEncrypted: !!mockConfig.profileSync?.passphraseEncrypted,
        passphraseStored: false,
        passphraseActive: false,
        passphraseWarning: '',
        lastSyncAt: mockConfig.profileSync?.lastSyncAt || null,
        lastSyncStatus: mockConfig.profileSync?.lastSyncStatus || 'idle',
        lastSyncError: mockConfig.profileSync?.lastSyncError || '',
        inFlight: false,
        needsResolution: false,
      })
    ),
    runProfileSync: jest.fn((_direction) => Promise.resolve({ ok: true, action: 'none' })),
    setProfileSyncPassphrase: jest.fn((_passphrase, _remember, _encryptionEnabled) =>
      Promise.resolve({ success: true })
    ),
    clearProfileSyncPassphrase: jest.fn(() => Promise.resolve({ success: true })),
    resolveProfileSyncFirstEnable: jest.fn((_choice) => Promise.resolve({ success: true })),
    getCloudSyncAccount: jest.fn(() =>
      Promise.resolve({ success: true, available: false, signedIn: false, providers: [] })
    ),
    signInToCloudSync: jest.fn((_provider) => Promise.resolve({ success: true })),
    cancelCloudSyncSignIn: jest.fn(() => Promise.resolve({ success: true })),
    signOutOfCloudSync: jest.fn(() => Promise.resolve({ success: true })),
    openCloudSyncBilling: jest.fn(() => Promise.resolve({ success: true, opened: 'checkout' })),
    deleteCloudSyncAccount: jest.fn(() => Promise.resolve({ success: true })),
    listCloudSyncDevices: jest.fn(() => Promise.resolve({ success: true, devices: [] })),
    signOutCloudSyncDevice: jest.fn((_deviceId) =>
      Promise.resolve({ success: true, signedOut: true })
    ),
    signOutOtherCloudSyncDevices: jest.fn(() => Promise.resolve({ success: true, signedOut: 0 })),

    // Window Operations
    setOpacity: jest.fn((_opacity) => Promise.resolve()),
    setAlwaysOnTop: jest.fn((_value) => Promise.resolve()),
    getLoginItemSettings: jest.fn(() => Promise.resolve({ openAtLogin: false })),
    setLoginItemSettings: jest.fn((openAtLogin) =>
      Promise.resolve({ success: true, openAtLogin: !!openAtLogin })
    ),
    getWindowState: jest.fn(() =>
      Promise.resolve({
        isAlwaysOnTop: mockConfig.alwaysOnTop,
        opacity: mockConfig.opacity,
        position: mockConfig.windowPosition,
        size: mockConfig.windowSize,
      })
    ),
    getWindowDisplays: jest.fn(async () => ({ supported: false, selectedId: '', displays: [] })),
    minimizeWindow: jest.fn(() => Promise.resolve()),
    focusWindow: jest.fn(() => Promise.resolve()),
    showWindow: jest.fn(() => Promise.resolve()),
    publishOmarchyBarTiles: jest.fn(() => Promise.resolve({ success: true })),
    focusDesktopPin: jest.fn((_entityId) => Promise.resolve({ focused: true, exists: true })),
    pinEntityToDesktop: jest.fn((_entityId) =>
      Promise.resolve({
        success: true,
        focused: false,
        pinBounds: { x: 10, y: 20, width: 168, height: 148 },
      })
    ),
    unpinEntityFromDesktop: jest.fn((_entityId) => Promise.resolve({ success: true })),
    setDesktopPinEditMode: jest.fn((_enabled) =>
      Promise.resolve({ success: true, enabled: !!_enabled })
    ),
    updateDesktopPinBounds: jest.fn((_entityId, bounds) =>
      Promise.resolve({ success: true, pinBounds: bounds })
    ),
    nudgeDesktopPin: jest.fn((_entityId, _delta) => Promise.resolve({ success: true })),
    syncDesktopPinContentMinBounds: jest.fn((_entityId, minBounds) =>
      Promise.resolve({
        success: true,
        minBounds,
        pinBounds: {
          x: 10,
          y: 20,
          width: minBounds?.width || 168,
          height: minBounds?.height || 148,
        },
      })
    ),
    getDesktopPinBootstrap: jest.fn((_entityId) => Promise.resolve(null)),
    // Mirrors main's accepted-publish response; the renderer's snapshot coalescing
    // re-publishes when a joined publish resolves falsy or `discarded`.
    publishHaSnapshot: jest.fn((_states) => Promise.resolve({ success: true, count: 0 })),
    publishHaEntityUpdate: jest.fn((_entity) => Promise.resolve()),
    publishHaUnitSystem: jest.fn((_unitSystem) => Promise.resolve({ success: true })),
    requestDesktopPinAction: jest.fn((_entityId, _action, _payload) =>
      Promise.resolve({ success: true })
    ),
    showEntityTileMenu: jest.fn((_entityId) => Promise.resolve({ shown: true })),
    updateTrayEntityIcon: jest.fn((_payload) => Promise.resolve({ success: true })),
    restartApp: jest.fn(() => Promise.resolve()),
    quitApp: jest.fn(() => Promise.resolve()),
    closeWindow: jest.fn(() => Promise.resolve()),

    // Hotkey Operations
    registerHotkey: jest.fn((_entityId, _hotkey, _action) => Promise.resolve({ success: true })),
    unregisterHotkey: jest.fn((_entityId) => Promise.resolve({ success: true })),
    registerHotkeys: jest.fn(() => Promise.resolve({ success: true })),
    toggleHotkeys: jest.fn((_enabled) => Promise.resolve({ success: true })),
    validateHotkey: jest.fn((_hotkey) => Promise.resolve({ valid: true, error: null })),
    registerPopupHotkey: jest.fn((_hotkey) => Promise.resolve({ success: true })),
    unregisterPopupHotkey: jest.fn(() => Promise.resolve({ success: true })),
    getPopupHotkey: jest.fn(() => Promise.resolve(mockConfig.popupHotkey)),
    isPopupHotkeyAvailable: jest.fn(() => Promise.resolve(true)),

    // Alert Operations
    setEntityAlert: jest.fn((_entityId, _alertConfig) => Promise.resolve()),
    removeEntityAlert: jest.fn((_entityId) => Promise.resolve()),
    toggleAlerts: jest.fn((_enabled) => Promise.resolve({ success: true })),
    setPersistentNotificationToasts: jest.fn((_enabled) => Promise.resolve({ success: true })),
    showAlertPopup: jest.fn((_request) => Promise.resolve({ success: true, id: 'alert-popup-1' })),
    getAlertPopupBootstrap: jest.fn(() => Promise.resolve(null)),
    alertPopupAction: jest.fn((_action, _target) => Promise.resolve({ success: true })),

    // Update Operations
    checkForUpdates: jest.fn(() => Promise.resolve({ updateAvailable: false })),
    quitAndInstall: jest.fn(() => Promise.resolve()),

    // Utility Operations
    getAppVersion: jest.fn(() => Promise.resolve('1.0.0-test')),
    getOsInfo: jest.fn(() => Promise.resolve({ platform: 'linux', release: '6.0.0-test' })),
    openLogs: jest.fn(() => Promise.resolve()),
    openExternal: jest.fn(() => Promise.resolve({ success: true })),
    startCardDonation: jest.fn(() => Promise.resolve({ status: 'complete' })),
    writeClipboardText: jest.fn(() => Promise.resolve({ success: true })),
    testHaConnection: jest.fn(() => Promise.resolve({ success: true, code: 'ok' })),
    startHomeAssistantOAuth: jest.fn((url) => {
      mockConfig = {
        ...mockConfig,
        homeAssistant: {
          ...(mockConfig.homeAssistant || {}),
          url,
          token: 'mock_oauth_access_token',
          authMethod: 'oauth',
          oauthStatus: 'connected',
        },
      };
      return Promise.resolve({ success: true, config: { ...mockConfig } });
    }),
    cancelHomeAssistantOAuth: jest.fn(() => Promise.resolve({ success: true, canceled: false })),
    reopenHomeAssistantOAuth: jest.fn(() => Promise.resolve({ success: true })),
    setKeepSignInWithoutKeyring: jest.fn(() => Promise.resolve({ success: true, config: {} })),
    onHomeAssistantOAuthProgress: jest.fn((callback) => {
      eventListeners.homeAssistantOAuthProgress.push(callback);
      return () => {
        const index = eventListeners.homeAssistantOAuthProgress.indexOf(callback);
        if (index > -1) eventListeners.homeAssistantOAuthProgress.splice(index, 1);
      };
    }),
    refreshHomeAssistantOAuth: jest.fn(() =>
      Promise.resolve({ success: true, oauthStatus: 'connected' })
    ),
    disconnectHomeAssistantOAuth: jest.fn(() => {
      mockConfig = {
        ...mockConfig,
        homeAssistant: {
          ...(mockConfig.homeAssistant || {}),
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          authMethod: 'token',
        },
      };
      return Promise.resolve({ success: true, config: { ...mockConfig } });
    }),
    getDesktopCompanionRegistration: jest.fn(() =>
      Promise.resolve({
        desktop_id: 'desktop-1',
        name: 'HA Desktop Widget (Test)',
        platform: 'test',
        architecture: 'x64',
        app_version: '3.8.0',
        capabilities: ['visibility', 'switch_page'],
      })
    ),
    getDesktopCompanionState: jest.fn(() =>
      Promise.resolve({ visible: true, current_page: 'default' })
    ),
    applyDesktopCompanionCommand: jest.fn(() =>
      Promise.resolve({ visible: true, current_page: 'default' })
    ),
    debugLog: jest.fn(() => Promise.resolve({ success: true })),

    // Event Listeners (Main → Renderer)
    onHotkeyTriggered: jest.fn((callback) => {
      eventListeners.hotkeyTriggered.push(callback);
      return () => {
        const index = eventListeners.hotkeyTriggered.indexOf(callback);
        if (index > -1) eventListeners.hotkeyTriggered.splice(index, 1);
      };
    }),
    onHotkeyRegistrationFailed: jest.fn((callback) => {
      eventListeners.hotkeyRegistrationFailed.push(callback);
      return () => {
        const index = eventListeners.hotkeyRegistrationFailed.indexOf(callback);
        if (index > -1) eventListeners.hotkeyRegistrationFailed.splice(index, 1);
      };
    }),
    onAutoUpdate: jest.fn((callback) => {
      eventListeners.autoUpdate.push(callback);
      return () => {
        const index = eventListeners.autoUpdate.indexOf(callback);
        if (index > -1) eventListeners.autoUpdate.splice(index, 1);
      };
    }),
    onOpenSettings: jest.fn((callback) => {
      eventListeners.openSettings.push(callback);
      return () => {
        const index = eventListeners.openSettings.indexOf(callback);
        if (index > -1) eventListeners.openSettings.splice(index, 1);
      };
    }),
    onOpenSupportDevelopment: jest.fn(() => () => {}),
    onProfileSyncStatus: jest.fn((callback) => {
      eventListeners.profileSyncStatus.push(callback);
      return () => {
        const index = eventListeners.profileSyncStatus.indexOf(callback);
        if (index > -1) eventListeners.profileSyncStatus.splice(index, 1);
      };
    }),
    onConfigUpdated: jest.fn((callback) => {
      eventListeners.configUpdated.push(callback);
      return () => {
        const index = eventListeners.configUpdated.indexOf(callback);
        if (index > -1) eventListeners.configUpdated.splice(index, 1);
      };
    }),
    onConfigPersistenceWarning: jest.fn((callback) => {
      eventListeners.configPersistenceWarning.push(callback);
      return () => {
        const index = eventListeners.configPersistenceWarning.indexOf(callback);
        if (index > -1) eventListeners.configPersistenceWarning.splice(index, 1);
      };
    }),
    onDesktopPinUpdate: jest.fn((callback) => {
      eventListeners.desktopPinUpdate.push(callback);
      return () => {
        const index = eventListeners.desktopPinUpdate.indexOf(callback);
        if (index > -1) eventListeners.desktopPinUpdate.splice(index, 1);
      };
    }),
    onDesktopPinSnapshotNeeded: jest.fn((callback) => {
      eventListeners.desktopPinSnapshotNeeded.push(callback);
      return () => {
        const index = eventListeners.desktopPinSnapshotNeeded.indexOf(callback);
        if (index > -1) eventListeners.desktopPinSnapshotNeeded.splice(index, 1);
      };
    }),
    onTrayEntitiesRefreshNeeded: jest.fn((callback) => {
      eventListeners.trayEntitiesRefreshNeeded.push(callback);
      return () => {
        const index = eventListeners.trayEntitiesRefreshNeeded.indexOf(callback);
        if (index > -1) eventListeners.trayEntitiesRefreshNeeded.splice(index, 1);
      };
    }),
    onDesktopPinActionRequested: jest.fn((callback) => {
      eventListeners.desktopPinActionRequested.push(callback);
      return () => {
        const index = eventListeners.desktopPinActionRequested.indexOf(callback);
        if (index > -1) eventListeners.desktopPinActionRequested.splice(index, 1);
      };
    }),
    onDesktopPinEditModeEnded: jest.fn((callback) => {
      eventListeners.desktopPinEditModeEnded.push(callback);
      return () => {
        const index = eventListeners.desktopPinEditModeEnded.indexOf(callback);
        if (index > -1) eventListeners.desktopPinEditModeEnded.splice(index, 1);
      };
    }),
    onDesktopPinOpened: jest.fn((callback) => {
      eventListeners.desktopPinOpened.push(callback);
      return () => {
        const index = eventListeners.desktopPinOpened.indexOf(callback);
        if (index > -1) eventListeners.desktopPinOpened.splice(index, 1);
      };
    }),
    onEntityTileHotkeyRequested: jest.fn((callback) => {
      eventListeners.entityTileHotkeyRequested.push(callback);
      return () => {
        const index = eventListeners.entityTileHotkeyRequested.indexOf(callback);
        if (index > -1) eventListeners.entityTileHotkeyRequested.splice(index, 1);
      };
    }),
    onEntityTileActionRequested: jest.fn((callback) => {
      eventListeners.entityTileActionRequested.push(callback);
      return () => {
        const index = eventListeners.entityTileActionRequested.indexOf(callback);
        if (index > -1) eventListeners.entityTileActionRequested.splice(index, 1);
      };
    }),
    onDesktopCompanionStateChanged: jest.fn((callback) => {
      eventListeners.desktopCompanionStateChanged.push(callback);
      return () => {
        const index = eventListeners.desktopCompanionStateChanged.indexOf(callback);
        if (index > -1) eventListeners.desktopCompanionStateChanged.splice(index, 1);
      };
    }),
    onLocalePacksUpdated: jest.fn((callback) => {
      eventListeners.localePacksUpdated.push(callback);
      return () => {
        const index = eventListeners.localePacksUpdated.indexOf(callback);
        if (index > -1) eventListeners.localePacksUpdated.splice(index, 1);
      };
    }),
  };
}

/**
 * Helper function to trigger mock events
 */
function triggerMockEvent(eventType, data) {
  const listeners = eventListeners[eventType];
  if (listeners) {
    listeners.forEach((callback) => callback(data));
  }
}

/**
 * Reset mock state (useful between tests)
 */
function resetMockElectronAPI() {
  // Listener arrays are module-level, so instances registered by a previous test's
  // renderer would otherwise keep receiving triggerMockEvent dispatches and publish
  // through whatever window.electronAPI is current when they fire.
  Object.values(eventListeners).forEach((listeners) => {
    listeners.length = 0;
  });
  mockConfig = {
    windowPosition: { x: 100, y: 100 },
    windowSize: { width: 500, height: 600 },
    alwaysOnTop: true,
    opacity: 0.95,
    homeAssistant: {
      url: 'http://homeassistant.local:8123',
      token: 'mock_long_lived_access_token',
      tokenEncrypted: false,
    },
    globalHotkeys: {
      enabled: false,
      hotkeys: {},
    },
    entityAlerts: {
      enabled: false,
      alerts: {},
    },
    popupHotkey: '',
    favoriteEntities: ['light.living_room', 'switch.bedroom', 'sensor.temperature'],
    desktopPins: {},
    trayEntities: {},
    customEntityNames: {},
    customEntityIcons: {},
    quickAccessTileOptions: {},
    selectedWeatherEntity: null,
    primaryMediaPlayer: null,
    ui: {
      theme: 'auto',
      language: 'auto',
      highContrast: false,
      opaquePanels: false,
      density: 'comfortable',
      customColors: [],
      personalizationSectionsCollapsed: {},
      use24HourClock: false,
      timeFormat: 'system',
      dateFormat: 'weekday-short',
      enableInteractionDebugLogs: false,
    },
    customTabs: [],
    profileSync: {
      enabled: false,
      provider: 'cloudFile',
      cloudFilePath: '',
      syncScope: {
        preset: 'all',
        sections: {
          quickAccessLayout: true,
          visualPersonalization: true,
          automationAlerts: true,
          connectionMediaPreferences: true,
        },
      },
      intervalMinutes: 5,
      encryptionEnabled: false,
      rememberPassphrase: false,
      passphraseEncrypted: false,
      lastSyncAt: null,
      lastSyncStatus: 'idle',
      lastSyncError: '',
      deviceId: 'test-device-1',
    },
  };

  // Clear event listeners
  eventListeners.hotkeyTriggered = [];
  eventListeners.hotkeyRegistrationFailed = [];
  eventListeners.autoUpdate = [];
  eventListeners.openSettings = [];
  eventListeners.profileSyncStatus = [];
  eventListeners.homeAssistantOAuthProgress = [];
  eventListeners.configUpdated = [];
  eventListeners.configPersistenceWarning = [];
  eventListeners.desktopPinUpdate = [];
  eventListeners.desktopPinActionRequested = [];
  eventListeners.desktopPinEditModeEnded = [];
  eventListeners.desktopPinOpened = [];
  eventListeners.entityTileHotkeyRequested = [];
  eventListeners.entityTileActionRequested = [];
  eventListeners.desktopCompanionStateChanged = [];
  eventListeners.localePacksUpdated = [];
}

/**
 * Get current mock config (for assertions)
 */
function getMockConfig() {
  return { ...mockConfig };
}

/**
 * Set mock config (for test setup)
 */
function setMockConfig(config) {
  mockConfig = { ...mockConfig, ...config };
}

module.exports = {
  createMockElectronAPI,
  triggerMockEvent,
  resetMockElectronAPI,
  getMockConfig,
  setMockConfig,
};
