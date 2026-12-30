/**
 * @jest-environment jsdom
 */

const {
  createMockElectronAPI,
  resetMockElectronAPI,
  getMockConfig,
  triggerMockEvent,
} = require('../mocks/electron.js');
const { sampleStates, sampleConfig } = require('../fixtures/ha-data.js');
const windowGlass = require('../../src/window-glass.cjs');

// Mock dependencies that settings.js requires
const mockWebsocket = {
  connect: jest.fn(),
};

const BASE_THEMES = [
  {
    id: 'original',
    name: 'Original',
    color: '#64b5f6',
    description: 'Mock theme',
    rgb: '100, 181, 246',
  },
  {
    id: 'slate',
    name: 'Slate',
    color: '#94a3b8',
    description: 'Mock theme',
    rgb: '148, 163, 184',
  },
  {
    id: 'rose',
    name: 'Rose',
    color: '#f43f5e',
    description: 'Mock theme',
    rgb: '244, 63, 94',
  },
];
let mockCustomThemes = [];

function normalizeHex(hex) {
  if (!hex || typeof hex !== 'string') return null;
  const raw = hex.trim().replace('#', '');
  if (![3, 6].includes(raw.length) || !/^[0-9a-fA-F]+$/.test(raw)) return null;
  const value =
    raw.length === 3
      ? raw
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : raw;
  return `#${value.toUpperCase()}`;
}

function hexToRgbString(hex) {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  const value = normalized.slice(1);
  return `${Number.parseInt(value.slice(0, 2), 16)}, ${Number.parseInt(value.slice(2, 4), 16)}, ${Number.parseInt(value.slice(4, 6), 16)}`;
}

const mockUiUtils = {
  applyTheme: jest.fn(),
  applyAccentTheme: jest.fn(),
  applyAccentThemeFromColor: jest.fn(),
  applyBackgroundTheme: jest.fn(),
  applyBackgroundThemeFromColor: jest.fn(),
  applyUiPreferences: jest.fn(),
  suspendSeasonalColors: jest.fn(),
  applyWindowEffects: jest.fn(),
  // Answers from the real helper, as the renderer's does, so the config settings.js hands over
  // decides the result. The test platform is not Windows, so it is pinned to the case under test.
  isFrostedGlassAvailable: jest.fn((config) =>
    windowGlass.isGlassAvailable({
      platform: 'win32',
      nativeGlassSupported: config?.desktopCapabilities?.nativeGlassSupported,
    })
  ),
  setCustomThemes: jest.fn((customColors = []) => {
    mockCustomThemes = (Array.isArray(customColors) ? customColors : [])
      .map((entry) => ({
        ...entry,
        color: normalizeHex(entry.color),
        description: 'Saved custom color',
        rgb: hexToRgbString(entry.color),
        isCustom: true,
        hasDefaultName: !entry.name,
      }))
      .filter((entry) => entry.color && entry.rgb);
  }),
  // A colour nobody named is named when the list is read, in the language of the day, as the real
  // localizeTheme does.
  getAccentThemes: jest.fn(() => [
    ...BASE_THEMES,
    ...mockCustomThemes.map((theme) =>
      theme.hasDefaultName
        ? {
            ...theme,
            name: require('../../src/i18n.js').t('Custom {{color}}', { color: theme.color }),
          }
        : theme
    ),
  ]),
  // The window a Background choice gives: the untinted base for null, a tinted one otherwise.
  getBackgroundWindowColor: jest.fn((color = null) => (color === null ? '#12161e' : '#222c3c')),
  copyTextToClipboard: jest.fn().mockResolvedValue(true),
};

// The real dialog layer: class-based visibility plus the inline display, the focus trap and
// Escape, so these tests see what a person opening and closing Settings gets.
const mockDialogs = {
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
  showConfirm: jest.fn().mockResolvedValue(true),
};

// The recorder helpers are the real ones (both recorders share them); only the cleanup is observed.
const mockHotkeys = {
  ...jest.requireActual('../../src/hotkeys.js'),
  cleanupHotkeyEventListeners: jest.fn(),
};

const mockUI = {
  restoreDashboard: jest.fn(),
  updateMediaTile: jest.fn(),
  renderPrimaryCards: jest.fn(),
  renderActiveTab: jest.fn(),
};

// Mock all dependencies before requiring settings.js
jest.mock('../../src/websocket.js', () => mockWebsocket);
jest.mock('../../src/ui-utils.js', () => mockUiUtils);
jest.mock('../../src/dialogs.js', () => mockDialogs);
jest.mock('../../src/hotkeys.js', () => mockHotkeys);
jest.mock('../../src/ui.js', () => mockUI, { virtual: true });
// The check measures text on a canvas, which jsdom does not have. This one says the nazar amulet
// is the one emoji the computer's fonts cannot draw.
jest.mock('../../src/emoji-support.js', () => ({
  createEmojiSupportCheck: () => (icon) => icon !== '\u{1F9FF}',
}));

// Setup mock electronAPI
let mockElectronAPI;

beforeAll(() => {
  mockElectronAPI = createMockElectronAPI();
  window.electronAPI = mockElectronAPI;
});

beforeEach(() => {
  jest.clearAllMocks();
  // Every dialog but the restart prompt agrees by default; "Later" is the answer that leaves the
  // run going, so a save that changes Always on top does not restart the test.
  mockDialogs.showConfirm.mockImplementation(async (title) => title !== 'Restart required');
  resetMockElectronAPI();
  mockElectronAPI.platform = 'test';
  mockCustomThemes = [];

  // Clear any existing DOM
  document.body.innerHTML = '';

  // Create the settings modal DOM structure
  createSettingsModalDOM();

  // Reset state module
  const state = require('../../src/state.js').default;
  const testConfig = getMockConfig();
  testConfig.homeAssistant = {
    url: 'http://homeassistant.local:8123',
    token: 'test-token-123',
  };
  testConfig.opacity = 0.95;
  testConfig.alwaysOnTop = true;
  testConfig.globalHotkeys = { enabled: true, hotkeys: {} };
  testConfig.entityAlerts = { enabled: false, alerts: {} };
  testConfig.primaryMediaPlayer = null;
  testConfig.customEntityIcons = {};
  testConfig.updates = { allowPrerelease: false };
  testConfig.ui = {
    theme: 'auto',
    highContrast: false,
    opaquePanels: false,
    density: 'comfortable',
    customColors: [],
    personalizationSectionsCollapsed: {},
    enableInteractionDebugLogs: false,
  };
  state.setConfig(testConfig);

  // Mock states with media players
  const mockStates = {
    ...sampleStates,
    'media_player.spotify': {
      entity_id: 'media_player.spotify',
      state: 'playing',
      attributes: { friendly_name: 'Spotify' },
    },
    'media_player.bedroom_speaker': {
      entity_id: 'media_player.bedroom_speaker',
      state: 'idle',
      attributes: { friendly_name: 'Bedroom Speaker' },
    },
  };
  state.setStates(mockStates);
});

afterEach(() => {
  // Clean up DOM
  document.body.innerHTML = '';
});

/**
 * What a person sees under a field Save refused: the message beside it, the field marked invalid and
 * pointing at the message.
 */
function fieldError(id) {
  const field = document.getElementById(id);
  const node = document.querySelector(`[data-field-error-for="${id}"]`);
  if (!node) return null;
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(field.getAttribute('aria-describedby').split(' ')).toContain(node.id);
  return node.textContent;
}

/**
 * Helper function to create the settings modal DOM structure
 */
function createSettingsModalDOM() {
  const modal = document.createElement('div');
  modal.id = 'settings-modal';
  modal.className = 'hidden';
  modal.style.display = 'none';

  modal.innerHTML = `
    <div class="modal-content">
      <h2>Settings</h2>

      <div id="ha-connection-heading"></div>
      <label for="ha-url">Home Assistant URL</label>
      <input type="text" id="ha-url" />
      <input type="text" id="ha-fallback-url" />

      <div id="ha-oauth-status" class="hidden"></div>
      <p id="secure-storage-notice" class="hidden">No keyring</p>
      <p id="secure-storage-passphrase-notice" class="hidden">No keyring for the passphrase</p>
      <div id="keep-sign-in-row" class="hidden">
        <label for="keep-sign-in-without-keyring">Stay signed in without a keyring</label>
        <input type="checkbox" id="keep-sign-in-without-keyring" />
      </div>
      <button type="button" id="connect-ha-oauth-btn">Connect with Home Assistant</button>
      <button type="button" id="disconnect-ha-oauth-btn" class="hidden">Disconnect</button>
      <button type="button" id="cancel-ha-oauth-btn" class="hidden">Cancel</button>
      <details id="legacy-ha-token-settings">
      <label for="ha-token">Access Token</label>
      <input type="password" id="ha-token" />
      <p id="legacy-ha-token-oauth-note" class="hidden">Browser authorization is active.</p>
      <button type="button" id="test-ha-connection-btn">Test legacy token</button>
      <div id="test-ha-connection-status" class="hidden"></div>
      </details>

      <label for="weather-entity-select">Weather source</label>
      <select id="weather-entity-select"></select>
      <div id="weather-entity-help"></div>

      <label for="always-on-top">
        <input type="checkbox" id="always-on-top" />
        <input type="checkbox" id="hide-on-blur" />
        Always on Top
      </label>
      <select id="window-display"></select><p id="window-display-help"></p>

      <label for="start-with-windows">
        <input type="checkbox" id="start-with-windows" />
        Start at login
      </label>

      <label for="allow-prerelease-updates">
        <input type="checkbox" id="allow-prerelease-updates" />
        Receive beta updates
      </label>

      <label for="language-select">Language Mode</label>
      <select id="language-select">
        <option value="auto">Auto (system default)</option>
        <option value="en">English</option>
      </select>
      <div id="language-select-help">Download a language pack below to enable it in the selector.</div>
      <div id="language-current-summary"></div>
      <div id="language-system-summary"></div>
      <div id="language-fallback-summary" class="hidden"></div>
      <div id="language-pack-status" class="hidden"></div>
      <div id="language-packs-list"></div>

      <label for="opacity-slider">Opacity</label>
      <input type="range" id="opacity-slider" min="1" max="100" />
      <span id="opacity-value">90</span>

      <section id="colors-section" data-readable-overrides></section>
      <select id="ui-scale-select"><option value="1">100%</option><option value="1.5">150%</option></select>
      <input type="checkbox" id="readable-preset" />
      <label for="density-select">Layout density</label>
      <select id="density-select">
        <option value="comfortable">Comfortable</option>
        <option value="compact">Compact</option>
      </select>
      <label for="pin-name-align-select">Desktop pin names</label>
      <select id="pin-name-align-select">
        <option value="left">Left</option>
        <option value="center">Center</option>
        <option value="right">Right</option>
      </select>
      <label for="desktop-pin-snap">
        <input type="checkbox" id="desktop-pin-snap" />
        Snap desktop pins into line
      </label>

      <label for="active-tile-glow">
        <input type="checkbox" id="active-tile-glow" />
        Glow tiles that are on
      </label>

      <section id="seasonal-settings">
        <input type="checkbox" id="seasonal-enabled" />
        <p id="seasonal-status"></p>
        <div class="seasonal-option"><input type="checkbox" id="seasonal-colors" /></div>
        <div class="seasonal-option">
          <select id="seasonal-show">
            <option value="auto">By date</option>
            <option value="halloween">Halloween</option>
            <option value="christmas">Christmas</option>
          </select>
        </div>
        <fieldset class="seasonal-option">
          <input type="checkbox" data-holiday="new-year" />
          <span data-holiday-dates="new-year"></span>
          <input type="checkbox" data-holiday="halloween" />
          <span data-holiday-dates="halloween"></span>
          <input type="checkbox" data-holiday="christmas" />
          <span data-holiday-dates="christmas"></span>
        </fieldset>
      </section>

      <label for="global-hotkeys-enabled">
        <input type="checkbox" id="global-hotkeys-enabled" />
        Enable Global Hotkeys
      </label>
      <div id="hotkeys-section" style="display: none;"></div>

      <label for="entity-alerts-enabled">
        <input type="checkbox" id="entity-alerts-enabled" />
        Enable Entity Alerts
      </label>
      <label for="persistent-notification-toasts">
        <input type="checkbox" id="persistent-notification-toasts" checked />
        Home Assistant notifications
      </label>
      <div id="alerts-section" style="display: none;">
        <div id="inline-alerts-list"></div>
      </div>
      <label for="enable-interaction-debug-logs">
        <input type="checkbox" id="enable-interaction-debug-logs" />
        Enable interaction diagnostics logs
      </label>
      <label for="profile-sync-enabled">
        <input type="checkbox" id="profile-sync-enabled" />
        Enable Profile Sync
      </label>
      <div id="profile-sync-settings" class="hidden">
        <select id="profile-sync-provider">
          <option value="cloudFile">Cloud Folder File</option>
          <option value="googleDrive">Google Drive</option>
          <option value="icloudDrive">iCloud Drive</option>
          <option value="syncthing">Syncthing</option>
        </select>
        <div id="profile-sync-cloud-account" class="hidden">
          <p id="profile-sync-cloud-summary"></p>
          <div id="profile-sync-cloud-signed-out">
            <button type="button" id="profile-sync-cloud-google">Google</button>
            <button type="button" id="profile-sync-cloud-github">GitHub</button>
            <button type="button" id="profile-sync-cloud-cancel" class="hidden">Cancel</button>
          </div>
          <div id="profile-sync-cloud-signed-in" class="hidden">
            <button type="button" id="profile-sync-cloud-billing">Subscribe</button>
            <button type="button" id="profile-sync-cloud-sign-out">Sign out</button>
            <button type="button" id="profile-sync-cloud-delete">Delete</button>
          </div>
        </div>
        <div id="profile-sync-cloud-devices" class="hidden">
          <p id="profile-sync-cloud-devices-status" class="hidden"></p>
          <ul id="profile-sync-cloud-devices-list"></ul>
          <button type="button" id="profile-sync-cloud-sign-out-others" class="hidden">
            Sign out all other devices
          </button>
        </div>
        <div id="profile-sync-folder-row">
          <input type="text" id="profile-sync-folder-path" />
          <button type="button" id="profile-sync-choose-folder">Choose Folder</button>
        </div>
        <p id="profile-sync-cloud-encryption-help" class="hidden"></p>
        <select id="profile-sync-scope-preset">
          <option value="all">All Syncable Settings</option>
          <option value="visual">Visual</option>
          <option value="quick_access">Quick Access</option>
          <option value="custom">Custom</option>
        </select>
        <div id="profile-sync-scope-advanced" class="hidden">
          <label><input type="checkbox" id="profile-sync-scope-quick-access-layout" /></label>
          <label><input type="checkbox" id="profile-sync-scope-visual-personalization" /></label>
          <label><input type="checkbox" id="profile-sync-scope-automation-alerts" /></label>
          <label><input type="checkbox" id="profile-sync-scope-connection-media-preferences" /></label>
        </div>
        <button type="button" id="profile-sync-help-btn">Need help?</button>
        <select id="profile-sync-interval">
          <option value="1">1</option>
          <option value="5" selected>5</option>
          <option value="15">15</option>
          <option value="30">30</option>
          <option value="60">60</option>
        </select>
        <label for="profile-sync-encryption-enabled">
          <input type="checkbox" id="profile-sync-encryption-enabled" />
          Encrypt
        </label>
        <div id="profile-sync-passphrase-group" class="hidden">
          <input type="password" id="profile-sync-passphrase" />
          <button type="button" id="profile-sync-passphrase-reveal" aria-pressed="false">Show passphrase</button>
          <div id="profile-sync-passphrase-confirm-group" class="hidden">
            <input type="password" id="profile-sync-passphrase-confirm" />
          </div>
          <button type="button" id="profile-sync-cancel-encryption-change" class="hidden">Cancel change</button>
          <label for="profile-sync-remember-passphrase">
            <input type="checkbox" id="profile-sync-remember-passphrase" />
            Remember
          </label>
          <button type="button" id="profile-sync-clear-passphrase">Clear Saved Passphrase</button>
        </div>
        <button type="button" id="profile-sync-now">Sync now</button>
        <button type="button" id="profile-sync-pull-now">Sync down</button>
        <button type="button" id="profile-sync-push-now">Sync up</button>
        <select id="profile-sync-backup-select"></select>
        <button type="button" id="profile-sync-restore-backup">Restore</button>
        <p id="profile-sync-backup-detail" class="hidden"></p>
        <div id="profile-sync-resolution" class="hidden">
          <p id="profile-sync-resolution-text"></p>
          <button type="button" id="profile-sync-resolve-upload">Keep Local</button>
          <button type="button" id="profile-sync-resolve-remote">Use Remote</button>
          <button type="button" id="profile-sync-resolve-cancel">Cancel</button>
        </div>
        <div id="profile-sync-status"></div>
        <div id="profile-sync-error" class="is-clamped"></div>
        <button type="button" id="profile-sync-error-toggle" class="hidden" aria-expanded="false">Details</button>
      </div>

      <div id="personalization-tab" class="tab-content">
        <div id="theme-palettes"></div>
        <button id="copy-theme-code"></button>
        <button id="paste-theme-code"></button>
        <p id="theme-mode-contrast-note" hidden></p>
        <div id="theme-mode-control" role="radiogroup">
          <button type="button" data-theme-mode="auto">Auto</button>
          <button type="button" data-theme-mode="dark">Dark</button>
          <button type="button" data-theme-mode="light">Light</button>
        </div>
        <div id="color-themes-section" class="personalization-section collapsed">
          <button type="button" id="color-themes-toggle" class="section-toggle" aria-expanded="false">
            Color Themes
          </button>
          <div class="section-body">
            <select id="color-target-select">
              <option value="accent">Accent Color</option>
              <option value="background">Background Color</option>
            </select>
            <label id="theme-options-label">Accent colors</label>
            <div id="theme-options"></div>
            <div id="theme-current-selection"></div>
            <input id="custom-color-picker" type="color" value="#64B5F6" />
            <input id="custom-color-r" type="number" min="0" max="255" step="1" />
            <input id="custom-color-g" type="number" min="0" max="255" step="1" />
            <input id="custom-color-b" type="number" min="0" max="255" step="1" />
            <input id="custom-color-hex" type="text" aria-describedby="custom-color-hex-error" />
            <button type="button" id="save-custom-color-btn">Save Custom Color</button>
            <div id="custom-color-hex-error" class="hidden"></div>
            <div id="custom-theme-management" class="hidden">
              <input id="custom-color-name-input" type="text" maxlength="48" />
              <button type="button" id="rename-custom-color-btn">Rename</button>
              <button type="button" id="remove-custom-color-btn">Remove</button>
            </div>
          </div>
        </div>
        <div id="window-effects-section" class="personalization-section collapsed">
          <button type="button" id="window-effects-toggle" class="section-toggle" aria-expanded="false">
            Window Effects
          </button>
          <div class="section-body">
            <input type="checkbox" id="frosted-glass" />
            <div id="frosted-glass-warning" class="hidden"></div>
            <input type="checkbox" id="weather-effects-enabled" />
            <div id="weather-effects-warning" class="hidden"></div>
            <div id="weather-override-group" style="display: none;">
              <select id="weather-override-select">
                <option value="auto">Auto</option>
                <option value="rainy">Rainy</option>
              </select>
            </div>
          </div>
        </div>
        <section class="settings-group">
          <div class="primary-card-actions" data-primary-card="0">
            <button type="button" data-primary-card="0" data-primary-value="weather">Weather</button>
            <button type="button" data-primary-card="0" data-primary-value="time">Time</button>
            <button type="button" data-primary-card="0" data-primary-value="none">Hide</button>
          </div>
          <div id="primary-cards-section" class="personalization-section collapsed">
            <button type="button" id="primary-cards-toggle" class="section-toggle" aria-expanded="false">
              Primary Cards
            </button>
            <div class="section-body">
              <div id="primary-card-1-current"></div>
              <div id="primary-card-2-current"></div>
              <button type="button" id="primary-cards-reset">Reset</button>
              <select id="time-format">
                <option value="system">System default</option>
                <option value="12-hour">12-hour</option>
                <option value="24-hour">24-hour</option>
              </select>
              <select id="date-format">
                <option value="weekday-short">Weekday, short date</option>
                <option value="long">Long date</option>
                <option value="numeric">Numeric date</option>
              </select>
              <input type="text" id="primary-cards-search" />
              <div id="primary-cards-list"></div>
            </div>
          </div>
        </section>
        <div id="custom-entity-icons-section" class="personalization-section collapsed">
          <button type="button" id="custom-entity-icons-toggle" class="section-toggle" aria-expanded="false">
            Custom Entity Icons
          </button>
          <div class="section-body">
            <input type="text" id="custom-entity-icons-search" />
            <button type="button" id="custom-entity-icons-reset-all">Reset all custom icons</button>
            <div id="custom-entity-icons-list"></div>
            <div id="custom-entity-icons-summary"></div>
          </div>
        </div>
      </div>

      <label for="primary-media-player">Primary Media Player</label>
      <select id="primary-media-player"></select>
      <p id="primary-media-player-empty" class="hidden">No media players found in Home Assistant.</p>

      <div id="popup-hotkey-container">
        <label id="popup-hotkey-mode-label">Popup hotkey</label>
        <p id="popup-hotkey-help-text"></p>
        <p id="popup-hotkey-platform-notice" hidden></p>
        <input type="text" id="popup-hotkey-input" />
        <button id="popup-hotkey-set-btn">Set hotkey</button>
        <button id="popup-hotkey-clear-btn" style="display: none;">Clear</button>
        <button class="preset-hotkey-btn" data-hotkey="Ctrl+Shift+F12">Ctrl+Shift+F12</button>
        <label id="popup-hotkey-toggle-mode-label">
          <input type="checkbox" id="popup-hotkey-toggle-mode" />
          Press to toggle
        </label>
        <label id="popup-hotkey-hide-on-release-label">
          <input type="checkbox" id="popup-hotkey-hide-on-release" />
          Hide on release
        </label>
      </div>

      <button id="save-settings">Save and close</button>
      <button id="cancel-settings">Cancel</button>
    </div>
  `;

  document.body.appendChild(modal);
}

describe('Settings + Config Integration', () => {
  const settings = require('../../src/settings.js');
  const connectionStatus = require('../../src/connection-status.js');
  const state = require('../../src/state.js').default;
  const profileSyncFixture = JSON.parse(JSON.stringify(sampleConfig.profileSync));
  const waitForLanguagePackRefresh = async () => {
    await settings.waitForLanguagePackRefresh();
    await Promise.resolve();
  };
  const buildProfileSync = (overrides = {}) => {
    const next = {
      ...profileSyncFixture,
      ...overrides,
      syncScope: {
        ...profileSyncFixture.syncScope,
        sections: {
          ...profileSyncFixture.syncScope.sections,
        },
      },
    };
    if (overrides.syncScope) {
      next.syncScope = {
        ...profileSyncFixture.syncScope,
        ...overrides.syncScope,
        sections: {
          ...profileSyncFixture.syncScope.sections,
          ...(overrides.syncScope.sections || {}),
        },
      };
    }
    return next;
  };
  const buildProfileSyncStatus = (overrides = {}) => ({
    ...buildProfileSync({
      cloudFilePath: '',
      lastSyncAt: null,
      lastSyncStatus: 'idle',
      lastSyncError: '',
    }),
    passphraseEncrypted: false,
    passphraseStored: false,
    passphraseActive: false,
    needsResolution: false,
    inFlight: false,
    ...overrides,
    syncScope: overrides.syncScope
      ? {
          ...profileSyncFixture.syncScope,
          ...overrides.syncScope,
          sections: {
            ...profileSyncFixture.syncScope.sections,
            ...(overrides.syncScope.sections || {}),
          },
        }
      : buildProfileSync().syncScope,
  });
  /** Gives the open Settings window a saved, running sync, so a manual sync can start. */
  const enableSavedProfileSync = (overrides = {}) => {
    const running = {
      enabled: true,
      provider: 'cloudFile',
      cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
      ...overrides,
    };
    state.CONFIG.profileSync = buildProfileSync(running);
    mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(buildProfileSyncStatus(running));
  };
  const openSettingsWithCustomIconsExpanded = async (uiHooks = undefined) => {
    const config = state.CONFIG;
    config.ui = config.ui || {};
    config.ui.personalizationSectionsCollapsed = {
      ...(config.ui.personalizationSectionsCollapsed || {}),
      'custom-entity-icons-section': false,
    };
    state.setConfig(config);

    await settings.openSettings(uiHooks);
    const customIconsToggle = document.getElementById('custom-entity-icons-toggle');
    if (customIconsToggle && customIconsToggle.getAttribute('aria-expanded') !== 'true') {
      customIconsToggle.click();
    }
  };

  describe('Theme palettes', () => {
    const { themePresets } = require('../../src/theme-presets.js');
    const { encodeThemeCode } = require('../../src/theme-code.cjs');
    test('previews and copies the pending palette, then cancels without writing colors', async () => {
      const saved = JSON.stringify(state.CONFIG);
      await settings.openSettings();
      document.querySelectorAll('#theme-palettes button')[2].click();
      expect(mockUiUtils.applyTheme).toHaveBeenCalledWith('light');
      expect(document.getElementById('frosted-glass').checked).toBe(false);
      await document.getElementById('copy-theme-code').onclick();
      expect(mockUiUtils.copyTextToClipboard).toHaveBeenCalledWith(
        encodeThemeCode(themePresets[2])
      );
      settings.closeSettings();
      expect(JSON.stringify(state.CONFIG)).toBe(saved);
      expect(mockUiUtils.setCustomThemes).toHaveBeenLastCalledWith([]);
      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
    });

    test('pasting replaces a preview and saves only the selected colors through synced fields', async () => {
      await settings.openSettings();
      document.querySelectorAll('#theme-palettes button')[2].click();
      window.electronAPI.readThemeCode = jest.fn().mockResolvedValue(themePresets[0]);
      await document.getElementById('paste-theme-code').onclick();
      await settings.saveSettings();
      const saved = window.electronAPI.updateConfig.mock.calls.at(-1)[0];
      expect(saved).toMatchObject({ opacity: 0.95, frostedGlass: true, ui: { theme: 'dark' } });
      expect(saved.ui.customColors).toEqual([
        expect.objectContaining({ id: saved.ui.accent, color: '#88C0D0' }),
        expect.objectContaining({ id: saved.ui.background, color: '#2E3440' }),
      ]);
      expect(saved.profileSyncTouchedKeys).toEqual(
        expect.arrayContaining([
          'ui.theme',
          'ui.accent',
          'ui.background',
          'ui.customColors',
          'opacity',
          'frostedGlass',
        ])
      );
    });

    test('invalid clipboard data leaves the preview alone', async () => {
      await settings.openSettings();
      window.electronAPI.readThemeCode = jest.fn().mockResolvedValue(null);
      mockUiUtils.applyTheme.mockClear();
      await document.getElementById('paste-theme-code').onclick();
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Copy a valid theme code first.',
        'warning'
      );
      expect(mockUiUtils.applyTheme).not.toHaveBeenCalled();
    });
  });

  describe('Settings Open/Close Flow', () => {
    test('saves a display choice only after editing the selector', async () => {
      window.electronAPI.getWindowDisplays = jest.fn(async () => ({
        supported: true,
        selectedId: '',
        displays: [{ id: '2', label: 'Desk', width: 1280, height: 900, available: true }],
      }));
      await settings.openSettings();
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0]).not.toHaveProperty(
        'windowDisplayChoice'
      );
      await settings.openSettings();
      const select = document.getElementById('window-display');
      select.value = '2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].windowDisplayChoice).toBe('2');
    });
    // The Right now section of Settings, as index.html has it, so opening Settings reads the list.
    const addRightNowHiddenSection = () => {
      if (document.getElementById('right-now-hidden-section')) return;
      const section = document.createElement('div');
      section.id = 'right-now-hidden-section';
      section.className = 'hidden';
      section.innerHTML =
        '<div id="right-now-hidden-list"></div><button id="right-now-restore-all-btn"></button>';
      document.getElementById('settings-modal').appendChild(section);
    };
    test('adds no hidden Right now list to a config that had none', async () => {
      // A config from 4.2.2 has no rightNowHiddenEntities. A save that changed nothing on the
      // Right now page must not add an empty one, or Cloud Sync reads the layout as edited.
      const { rightNowHiddenEntities: _hidden, ...withoutList } = state.CONFIG;
      state.setConfig(withoutList);
      addRightNowHiddenSection();
      await settings.openSettings();
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0]).not.toHaveProperty(
        'rightNowHiddenEntities'
      );
    });
    test('keeps the hidden Right now list a config already has', async () => {
      state.setConfig({ ...state.CONFIG, rightNowHiddenEntities: ['light.kitchen'] });
      addRightNowHiddenSection();
      await settings.openSettings();
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].rightNowHiddenEntities).toEqual([
        'light.kitchen',
      ]);
      // Showing the last one again still saves the now empty list.
      state.setConfig({ ...state.CONFIG, rightNowHiddenEntities: [] });
      await settings.openSettings();
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].rightNowHiddenEntities).toEqual(
        []
      );
    });
    test('tells the renderer when Settings closes, however it was closed', async () => {
      // A hotkey or start at login set here is in force at once and re-renders nothing: the
      // renderer hears that Settings closed, and brings what shows them up to date.
      const onClosed = jest.fn();
      await settings.openSettings({ onClosed });
      expect(onClosed).not.toHaveBeenCalled();

      settings.closeSettings();

      expect(onClosed).toHaveBeenCalledTimes(1);

      // A hook that throws does not leave Settings half closed.
      onClosed.mockImplementation(() => {
        throw new Error('renderer');
      });
      await settings.openSettings({ onClosed });
      expect(() => settings.closeSettings()).not.toThrow();
      expect(onClosed).toHaveBeenCalledTimes(2);
    });

    test('opening settings populates fields from config', async () => {
      const mockUiHooks = {
        exitReorganizeMode: jest.fn(),
        initUpdateUI: jest.fn(),
      };

      await settings.openSettings(mockUiHooks);

      const modal = document.getElementById('settings-modal');
      const haUrl = document.getElementById('ha-url');
      const haToken = document.getElementById('ha-token');
      const alwaysOnTop = document.getElementById('always-on-top');
      const opacitySlider = document.getElementById('opacity-slider');

      expect(modal.classList.contains('hidden')).toBe(false);
      expect(modal.style.display).toBe('flex');
      expect(haUrl.value).toBe('http://homeassistant.local:8123');
      expect(haToken.value).toBe('test-token-123');
      expect(alwaysOnTop.checked).toBe(true);
      expect(parseInt(opacitySlider.value)).toBeGreaterThan(0);

      // Settings is a dialog, named by its heading, and focus lands inside it and not on Close.
      expect(modal.getAttribute('role')).toBe('dialog');
      expect(modal.getAttribute('aria-modal')).toBe('true');
      expect(document.getElementById(modal.getAttribute('aria-labelledby')).textContent).toBe(
        'Settings'
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.activeElement.id).not.toBe('close-settings');
      expect(modal.contains(document.activeElement)).toBe(true);
      expect(mockUiHooks.initUpdateUI).toHaveBeenCalled();
    });

    test('says in a title why layer mode turns the on top and hide on blur switches off', async () => {
      const reason = 'Desktop layer mode keeps the widget behind normal windows.';
      const alwaysOnTop = document.getElementById('always-on-top');
      const hideOnBlur = document.getElementById('hide-on-blur');
      state.CONFIG.desktopCapabilities = { layerMode: false };
      await settings.openSettings();
      expect([alwaysOnTop.title, hideOnBlur.title]).toEqual(['', '']);
      settings.closeSettings();

      state.CONFIG.desktopCapabilities = { layerMode: true };
      await settings.openSettings();
      expect([alwaysOnTop.disabled, hideOnBlur.disabled]).toEqual([true, true]);
      expect([alwaysOnTop.title, hideOnBlur.title]).toEqual([reason, reason]);
      settings.closeSettings();

      // And the reason goes again once the switches are usable.
      state.CONFIG.desktopCapabilities = { layerMode: false };
      await settings.openSettings();
      expect([alwaysOnTop.title, hideOnBlur.title]).toEqual(['', '']);
    });

    test('closing Settings after an import keeps the imported window effects', async () => {
      window.electronAPI.previewWindowEffects = jest.fn().mockResolvedValue(undefined);
      window.electronAPI.previewSettingsImport = jest.fn().mockResolvedValue({
        success: true,
        canceled: false,
        id: 'import-1',
        fileName: 'settings.json',
        changedSections: ['visualPersonalization'],
        pageNames: [],
        entityIds: [],
      });
      window.electronAPI.applySettingsImport = jest.fn().mockResolvedValue({
        success: true,
        config: { ...state.CONFIG, opacity: 0.6, frostedGlass: false },
      });
      mockDialogs.showConfirm.mockResolvedValueOnce(true);
      document
        .getElementById('settings-modal')
        .insertAdjacentHTML(
          'beforeend',
          '<button id="export-settings-file"></button><button id="import-settings-file"></button>'
        );
      await settings.openSettings();
      document.getElementById('import-settings-file').click();
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(window.electronAPI.applySettingsImport).toHaveBeenCalledWith('import-1');
      expect(window.electronAPI.previewWindowEffects).toHaveBeenLastCalledWith({
        opacity: 0.6,
        frostedGlass: false,
      });
    });

    test('hide on focus loss defaults off and persists both checkbox values', async () => {
      await settings.openSettings();
      const checkbox = document.getElementById('hide-on-blur');
      expect(checkbox.checked).toBe(false);
      checkbox.checked = true;
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({ hideOnBlur: true })
      );
      expect(state.CONFIG.hideOnBlur).toBe(true);
      await settings.openSettings();
      expect(checkbox.checked).toBe(true);
      checkbox.checked = false;
      await settings.saveSettings();
      expect(state.CONFIG.hideOnBlur).toBe(false);
    });

    test('keeps settings another computer changed while the form was open', async () => {
      // Main always sends these filled in with their defaults.
      state.setConfig({
        ...state.CONFIG,
        hideOnBlur: false,
        ui: { ...state.CONFIG.ui, accent: 'original' },
      });
      await settings.openSettings();
      expect(document.getElementById('always-on-top').checked).toBe(true);
      document.getElementById('always-on-top').checked = false;
      // A profile sync pull lands while Settings is open.
      state.setConfig({
        ...state.CONFIG,
        hideOnBlur: true,
        ui: { ...state.CONFIG.ui, accent: 'teal' },
      });

      await settings.saveSettings();

      expect(window.electronAPI.updateConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({
          // Changed here by the user.
          alwaysOnTop: false,
          // Changed on the other computer, untouched in the form.
          hideOnBlur: true,
          ui: expect.objectContaining({ accent: 'teal' }),
        })
      );
    });

    test('keeps a setting the user deliberately set back to its original value', async () => {
      state.setConfig({ ...state.CONFIG, hideOnBlur: false });
      await settings.openSettings();
      const hideOnBlur = document.getElementById('hide-on-blur');
      // Another computer turns it on while the form is open...
      state.setConfig({ ...state.CONFIG, hideOnBlur: true });
      // ...and the user switches it on and back off again here.
      hideOnBlur.click();
      hideOnBlur.click();
      expect(hideOnBlur.checked).toBe(false);

      await settings.saveSettings();

      expect(window.electronAPI.updateConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({
          hideOnBlur: false,
          // So main's stale-echo guard keeps it too.
          profileSyncTouchedKeys: expect.arrayContaining(['hideOnBlur']),
        })
      );
    });

    test('keeps a page rule deliberately toggled back after a profile sync pull', async () => {
      const editor = document.createElement('div');
      editor.id = 'page-rule-editor';
      document.getElementById('settings-modal').append(editor);
      const rule = {
        kind: 'schedule',
        enabled: true,
        pageId: 'home',
        start: '08:00',
        end: '18:00',
      };
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'home', name: 'Home', entityIds: [] }],
        pageRules: [rule],
      });
      await settings.openSettings();
      state.setConfig({ ...state.CONFIG, pageRules: [{ ...rule, enabled: false }] });
      const enabled = editor.querySelector('input[type="checkbox"]');
      enabled.click();
      enabled.click();

      await settings.saveSettings();

      expect(window.electronAPI.updateConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({
          pageRules: [rule],
          profileSyncTouchedKeys: expect.arrayContaining(['pageRules']),
        })
      );
    });

    test('picking the accent or theme already chosen does not count as an edit', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, accent: 'original', theme: 'dark' },
      });
      await settings.openSettings();
      document.querySelector('#theme-options [data-theme="original"]').click();
      document.querySelector('#theme-mode-control [data-theme-mode="dark"]').click();
      // A profile sync pull lands before Save.
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, accent: 'teal', theme: 'light' },
      });

      await settings.saveSettings();

      const saved = window.electronAPI.updateConfig.mock.calls.at(-1)[0];
      expect(saved.ui).toEqual(expect.objectContaining({ accent: 'teal', theme: 'light' }));
      expect(saved.profileSyncTouchedKeys || []).not.toContain('ui.accent');
      expect(saved.profileSyncTouchedKeys || []).not.toContain('ui.theme');
    });

    test('opening a picker without changing it does not count as an edit', async () => {
      state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, density: 'comfortable' } });
      await settings.openSettings();
      // Opening and closing the select changes nothing.
      document.getElementById('density-select').click();
      state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, density: 'compact' } });

      await settings.saveSettings();

      expect(window.electronAPI.updateConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({ ui: expect.objectContaining({ density: 'compact' }) })
      );
    });

    test('stores the pin snapping switch only once it is turned off', async () => {
      await settings.openSettings();
      const pinSnap = document.getElementById('desktop-pin-snap');
      const density = document.getElementById('density-select');
      density.value = 'compact';
      density.dispatchEvent(new Event('change', { bubbles: true }));
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].ui).not.toHaveProperty(
        'desktopPinSnap'
      );

      await settings.openSettings();
      pinSnap.checked = false;
      pinSnap.dispatchEvent(new Event('change', { bubbles: true }));
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].ui.desktopPinSnap).toBe(false);

      // Turned back on, the stored choice follows.
      await settings.openSettings();
      expect(pinSnap.checked).toBe(false);
      pinSnap.checked = true;
      pinSnap.dispatchEvent(new Event('change', { bubbles: true }));
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].ui.desktopPinSnap).toBe(true);
    });

    test('leaves pin names following the language until a side is picked', async () => {
      await settings.openSettings();
      const select = document.getElementById('pin-name-align-select');
      expect(select.value).toBe('left');

      // Saving another appearance change does not fix the names on the left.
      const density = document.getElementById('density-select');
      density.value = 'compact';
      density.dispatchEvent(new Event('change', { bubbles: true }));
      await settings.saveSettings();
      const firstSave = window.electronAPI.updateConfig.mock.calls.at(-1)[0];
      expect(firstSave.ui.density).toBe('compact');
      expect(firstSave.ui).not.toHaveProperty('desktopPinNameAlign');

      await settings.openSettings();
      select.value = 'center';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      // Previewed at once in the open window; the pins get it with the saved config.
      expect(mockUiUtils.applyUiPreferences).toHaveBeenLastCalledWith(
        expect.objectContaining({ desktopPinNameAlign: 'center' })
      );
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].ui.desktopPinNameAlign).toBe(
        'center'
      );
    });

    test('keeps pin names unset when the language turns right-to-left while Settings is open', async () => {
      await settings.openSettings();
      expect(document.getElementById('pin-name-align-select').value).toBe('left');
      // Choosing Arabic applies at once, so the untouched picker's Left is no longer the default.
      document.documentElement.dir = 'rtl';
      try {
        const density = document.getElementById('density-select');
        density.value = 'compact';
        density.dispatchEvent(new Event('change', { bubbles: true }));
        await settings.saveSettings();
        expect(window.electronAPI.updateConfig.mock.calls.at(-1)[0].ui).not.toHaveProperty(
          'desktopPinNameAlign'
        );
      } finally {
        document.documentElement.dir = '';
      }
    });

    test('OAuth settings hide the access token and preserve authorization on unrelated saves', async () => {
      state.CONFIG.homeAssistant = {
        url: 'https://ha.example.test',
        token: 'short-lived-access-token',
        authMethod: 'oauth',
        oauthStatus: 'connected',
      };

      await settings.openSettings();

      const tokenInput = document.getElementById('ha-token');
      expect(tokenInput.value).toBe('');
      expect(tokenInput.disabled).toBe(true);
      expect(document.getElementById('disconnect-ha-oauth-btn').classList).not.toContain('hidden');
      expect(document.getElementById('ha-oauth-status').textContent).toBe(
        'Connected with Home Assistant authorization.'
      );

      document.getElementById('always-on-top').checked = false;
      await settings.saveSettings();

      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          homeAssistant: expect.objectContaining({
            authMethod: 'oauth',
            token: 'short-lived-access-token',
          }),
        })
      );
    });

    test('open Settings follows the authorization when Home Assistant revokes it', async () => {
      state.CONFIG.homeAssistant = {
        url: 'https://ha.example.test',
        token: 'short-lived-access-token',
        authMethod: 'oauth',
        oauthStatus: 'connected',
      };
      await settings.openSettings();
      const status = document.getElementById('ha-oauth-status');
      expect(status.textContent).toBe('Connected with Home Assistant authorization.');
      const legacySettings = document.getElementById('legacy-ha-token-settings');
      legacySettings.open = true;
      settings.refreshHomeAssistantAuthStatus();
      expect(legacySettings.open).toBe(true);

      state.CONFIG.homeAssistant = {
        ...state.CONFIG.homeAssistant,
        token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        oauthStatus: 'reauth_required',
      };
      settings.refreshHomeAssistantAuthStatus();

      expect(status.textContent).toBe(
        'Home Assistant no longer accepts the authorization for this app. It may have expired or been revoked. Reconnect with Home Assistant to continue.'
      );
      expect(document.getElementById('connect-ha-oauth-btn').textContent).toBe(
        'Reconnect with Home Assistant'
      );
    });

    test('offers Retry, not a new sign-in, while Home Assistant is only offline', async () => {
      state.CONFIG.homeAssistant = {
        url: 'https://ha.example.test',
        token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        authMethod: 'oauth',
        oauthStatus: 'offline',
        oauthLastError: 'connect ECONNREFUSED',
        oauthLastErrorCode: 'OAUTH_TOKEN_NETWORK',
      };
      await settings.openSettings();
      const button = document.getElementById('connect-ha-oauth-btn');
      const status = document.getElementById('ha-oauth-status');
      expect(button.textContent).toBe('Retry');
      expect(status.textContent).toBe(
        'Home Assistant is offline. Authorization will retry automatically.'
      );

      mockElectronAPI.refreshHomeAssistantOAuth.mockResolvedValueOnce({
        success: true,
        oauthStatus: 'offline',
      });
      button.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(mockElectronAPI.refreshHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      expect(mockElectronAPI.startHomeAssistantOAuth).not.toHaveBeenCalled();
      expect(button.textContent).toBe('Retry');

      // Another server typed into the URL field needs a new authorization.
      const url = document.getElementById('ha-url');
      url.value = 'https://other.example.test';
      url.dispatchEvent(new Event('input'));
      expect(button.textContent).toBe('Reconnect with Home Assistant');
      expect(button.classList).not.toContain('hidden');

      // A working authorization for this server needs no new sign-in.
      url.value = 'https://ha.example.test';
      state.CONFIG.homeAssistant = {
        ...state.CONFIG.homeAssistant,
        token: 'short-lived-access-token',
        oauthStatus: 'connected',
      };
      settings.refreshHomeAssistantAuthStatus();
      expect(button.classList).toContain('hidden');
    });

    test('connect button delegates OAuth pairing to the main process', async () => {
      await settings.openSettings();
      document.getElementById('ha-url').value = 'https://ha.example.test';
      mockElectronAPI.startHomeAssistantOAuth.mockResolvedValueOnce({
        success: true,
        config: {
          ...state.CONFIG,
          homeAssistant: {
            url: 'https://ha.example.test',
            token: 'short-lived-access-token',
            authMethod: 'oauth',
            oauthStatus: 'connected',
          },
        },
      });

      document.getElementById('connect-ha-oauth-btn').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockElectronAPI.startHomeAssistantOAuth).toHaveBeenCalledWith(
        'https://ha.example.test'
      );
      expect(state.CONFIG.homeAssistant.authMethod).toBe('oauth');
      expect(document.getElementById('ha-token').disabled).toBe(true);
    });

    test('cancel button abandons an in-flight OAuth pairing and clears the busy state', async () => {
      await settings.openSettings();
      document.getElementById('ha-url').value = 'https://ha.example.test';

      let rejectPairing;
      mockElectronAPI.startHomeAssistantOAuth.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectPairing = reject;
          })
      );

      const cancelButton = document.getElementById('cancel-ha-oauth-btn');
      const status = document.getElementById('ha-oauth-status');
      expect(cancelButton.classList.contains('hidden')).toBe(true);

      document.getElementById('connect-ha-oauth-btn').click();
      await Promise.resolve();

      expect(cancelButton.classList.contains('hidden')).toBe(false);
      expect(cancelButton.disabled).toBe(false);
      expect(document.getElementById('connect-ha-oauth-btn').disabled).toBe(true);
      expect(status.dataset.busy).toBe('true');
      expect(status.querySelectorAll('.connection-progress')).toHaveLength(1);
      // Each stage says only what has happened.
      expect(status.textContent).toBe('Checking the address...');
      triggerMockEvent('homeAssistantOAuthProgress', { stage: 'waiting-for-approval' });
      expect(status.textContent).toBe('Waiting for you to approve in your browser...');

      cancelButton.click();
      await Promise.resolve();
      expect(mockElectronAPI.cancelHomeAssistantOAuth).toHaveBeenCalled();

      const cancellation = new Error('Home Assistant authorization was canceled');
      cancellation.result = { success: false, code: 'OAUTH_AUTHORIZATION_CANCELED' };
      rejectPairing(cancellation);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(cancelButton.classList.contains('hidden')).toBe(true);
      expect(document.getElementById('connect-ha-oauth-btn').disabled).toBe(false);
      expect(status.dataset.busy).toBeUndefined();
      expect(status.querySelector('.connection-progress')).toBeNull();
      expect(status.textContent).toBe('Home Assistant authorization canceled');
    });

    test('explains an unreachable URL before any browser opens', async () => {
      await settings.openSettings();
      document.getElementById('ha-url').value = 'http://127.0.0.1:1';
      mockElectronAPI.startHomeAssistantOAuth.mockResolvedValueOnce({
        success: false,
        code: 'OAUTH_SERVER_UNREACHABLE',
        error: 'Could not reach Home Assistant at that URL',
      });

      document.getElementById('connect-ha-oauth-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(document.getElementById('ha-oauth-status').textContent).toBe(
        'Could not reach Home Assistant at that URL.'
      );
      expect(document.getElementById('connect-ha-oauth-btn').disabled).toBe(false);
    });

    test('shows a known pairing failure in its own words, not the main-process text', async () => {
      await settings.openSettings();
      document.getElementById('ha-url').value = 'https://ha.example.test';
      mockElectronAPI.startHomeAssistantOAuth.mockResolvedValueOnce({
        success: false,
        code: 'OAUTH_STATE_MISMATCH',
        error: 'Home Assistant returned an invalid OAuth state',
      });

      document.getElementById('connect-ha-oauth-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(document.getElementById('ha-oauth-status').textContent).toBe(
        'Home Assistant sent back an authorization that does not match this request. Try again.'
      );
    });

    test('reports a network failure while refreshing as Home Assistant being offline', async () => {
      state.CONFIG.homeAssistant = {
        url: 'https://ha.example.test',
        token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        authMethod: 'oauth',
        oauthStatus: 'offline',
        oauthLastError: 'connect ECONNREFUSED 127.0.0.1:8123',
        oauthLastErrorCode: 'OAUTH_TOKEN_NETWORK',
      };
      await settings.openSettings();

      expect(document.getElementById('ha-oauth-status').textContent).toBe(
        'Home Assistant is offline. Authorization will retry automatically.'
      );
    });

    test('explains an unconfirmed revocation after disconnecting without main-process text', async () => {
      state.CONFIG.homeAssistant = {
        url: 'https://ha.example.test',
        token: 'short-lived-access-token',
        authMethod: 'oauth',
        oauthStatus: 'connected',
      };
      mockElectronAPI.disconnectHomeAssistantOAuth = jest.fn().mockResolvedValue({
        success: true,
        config: {
          ...state.CONFIG,
          homeAssistant: {
            url: 'https://ha.example.test',
            token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
            authMethod: 'token',
          },
        },
        revokedRemotely: false,
        warning: 'Home Assistant did not confirm token revocation',
      });
      await settings.openSettings();

      document.getElementById('disconnect-ha-oauth-btn').click();
      for (let i = 0; i < 5; i += 1) await Promise.resolve();

      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Disconnected. Home Assistant did not confirm that it revoked the authorization, so you can remove it from your Home Assistant profile.',
        'warning',
        5000
      );
    });

    test('reports a pairing canceled through the preload bridge as canceled', async () => {
      await settings.openSettings();
      document.getElementById('ha-url').value = 'https://ha.example.test';
      mockElectronAPI.startHomeAssistantOAuth.mockResolvedValueOnce({
        success: false,
        code: 'OAUTH_AUTHORIZATION_CANCELED',
        error: 'Home Assistant authorization was canceled',
      });

      document.getElementById('connect-ha-oauth-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      const status = document.getElementById('ha-oauth-status');
      expect(status.textContent).toBe('Home Assistant authorization canceled');
    });

    test('the waiting indicator is not duplicated across status updates', async () => {
      await settings.openSettings();
      const status = document.getElementById('ha-oauth-status');

      connectionStatus.setConnectionStatusBusy(status, true);
      connectionStatus.renderConnectionStatus(status, 'Waiting one', 'pending');
      connectionStatus.renderConnectionStatus(status, 'Waiting two', 'pending');

      expect(status.querySelectorAll('.connection-progress')).toHaveLength(1);
      expect(status.textContent).toBe('Waiting two');
      // The track must trail the message so it reads as a footer, not a bullet.
      expect(status.lastElementChild.className).toBe('connection-progress');

      connectionStatus.renderConnectionStatus(status, '', '');
      // Emptied, not removed: a live region that stays in the page announces the next message.
      expect(status.classList.contains('hidden')).toBe(false);
      expect(status.classList.contains('connection-status-empty')).toBe(true);
      expect(status.querySelector('.connection-progress')).toBeNull();
    });

    test('keeps the status line in the page and raises an error as an alert', async () => {
      await settings.openSettings();
      const status = document.getElementById('ha-oauth-status');

      connectionStatus.renderConnectionStatus(status, 'Could not reach Home Assistant.', 'error');
      expect(status.getAttribute('role')).toBe('alert');
      // An explicit aria-live outranks the role's own, so the two have to agree.
      expect(status.getAttribute('aria-live')).toBe('assertive');
      expect(status.classList.contains('connection-status-empty')).toBe(false);

      connectionStatus.renderConnectionStatus(status, 'Connected.', 'success');
      expect(status.getAttribute('role')).toBe('status');
      expect(status.getAttribute('aria-live')).toBe('polite');
    });

    test('discovers available weather entities and selects the saved source', async () => {
      state.CONFIG.selectedWeatherEntity = 'weather.home';
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { friendly_name: 'Home Weather' },
        },
        'weather.backup': {
          entity_id: 'weather.backup',
          state: 'cloudy',
          attributes: { friendly_name: 'Backup Weather' },
        },
        'weather.offline': {
          entity_id: 'weather.offline',
          state: 'unavailable',
          attributes: { friendly_name: 'Offline Weather' },
        },
      });

      await settings.openSettings();

      const select = document.getElementById('weather-entity-select');
      expect(select.value).toBe('weather.home');
      expect([...select.options].map((option) => option.value)).toEqual([
        '',
        'weather.backup',
        'weather.home',
      ]);
      expect(document.getElementById('weather-entity-help').textContent).toContain('weather card');
    });

    test('persists a weather source chosen in Settings', async () => {
      state.CONFIG.selectedWeatherEntity = null;
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { friendly_name: 'Home Weather' },
        },
        'weather.backup': {
          entity_id: 'weather.backup',
          state: 'cloudy',
          attributes: { friendly_name: 'Backup Weather' },
        },
      });

      await settings.openSettings();
      document.getElementById('weather-entity-select').value = 'weather.backup';

      await settings.saveSettings();

      expect(state.CONFIG.selectedWeatherEntity).toBe('weather.backup');
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({ selectedWeatherEntity: 'weather.backup' })
      );
    });

    test('retains an unavailable saved weather source while the widget falls back automatically', async () => {
      state.CONFIG.selectedWeatherEntity = 'weather.home';
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'unavailable',
          attributes: { friendly_name: 'Home Weather' },
        },
        'weather.backup': {
          entity_id: 'weather.backup',
          state: 'cloudy',
          attributes: { friendly_name: 'Backup Weather' },
        },
      });

      await settings.openSettings();

      const select = document.getElementById('weather-entity-select');
      expect(select.value).toBe('weather.home');
      expect(select.selectedOptions[0].disabled).toBe(true);
      expect(select.selectedOptions[0].textContent).toContain('Unavailable saved source');
      expect(document.getElementById('weather-entity-help').textContent).toContain(
        'using the first available source'
      );

      await settings.saveSettings();

      expect(state.CONFIG.selectedWeatherEntity).toBe('weather.home');
    });

    test('Linux popup hotkeys expose stable press behavior and disable release-only controls', async () => {
      mockElectronAPI.platform = 'linux';

      await settings.openSettings();
      await Promise.resolve();
      await Promise.resolve();

      expect(document.getElementById('popup-hotkey-mode-label').textContent).toBe('Popup hotkey');
      expect(document.getElementById('popup-hotkey-platform-notice').hidden).toBe(false);
      // Not "the desktop shortcut service": X11 registers the key itself, and only Wayland uses one
      expect(document.getElementById('popup-hotkey-platform-notice').textContent).toBe(
        'Hold-to-show and hide-on-release are unavailable on Linux; press-to-toggle remains supported.'
      );
      expect(document.getElementById('popup-hotkey-hide-on-release').disabled).toBe(true);
      expect(document.getElementById('popup-hotkey-toggle-mode').disabled).toBe(false);

      document.querySelector('[data-hotkey="Ctrl+Shift+F12"]').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockElectronAPI.registerPopupHotkey).toHaveBeenCalledWith('Ctrl+Shift+F12');
      expect(document.getElementById('popup-hotkey-input').value).toBe('Ctrl+Shift+F12');
    });

    test('clearing the popup hotkey says why it failed and leaves the hotkey shown', async () => {
      state.CONFIG.popupHotkey = 'Ctrl+Shift+F12';
      await settings.openSettings();
      await Promise.resolve();
      await Promise.resolve();
      mockElectronAPI.unregisterPopupHotkey.mockResolvedValueOnce({
        success: false,
        error: 'Failed to save popup hotkey removal: disk full',
      });

      document.getElementById('popup-hotkey-clear-btn').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Failed to save popup hotkey removal: disk full',
        'error'
      );
      expect(state.CONFIG.popupHotkey).toBe('Ctrl+Shift+F12');
      expect(document.getElementById('popup-hotkey-input').value).toBe('Ctrl+Shift+F12');
    });

    test('a platform without a global shortcut service shows a read-only card that says so', async () => {
      mockElectronAPI.isPopupHotkeyAvailable.mockResolvedValue(false);

      await settings.openSettings();
      await Promise.resolve();
      await Promise.resolve();

      const notice = document.getElementById('popup-hotkey-platform-notice');
      expect(notice.hidden).toBe(false);
      expect(notice.textContent).toBe('Popup hotkey feature is not available on this platform.');
      // Help about holding the key down would describe a feature that does nothing here
      expect(document.getElementById('popup-hotkey-help-text').hidden).toBe(true);
      expect(document.getElementById('popup-hotkey-input').disabled).toBe(true);
      expect(document.getElementById('popup-hotkey-set-btn').disabled).toBe(true);
      expect(document.querySelector('.preset-hotkey-btn').disabled).toBe(true);
      for (const id of ['popup-hotkey-toggle-mode', 'popup-hotkey-hide-on-release']) {
        expect(document.getElementById(id).disabled).toBe(true);
        expect(document.getElementById(`${id}-label`).classList.contains('disabled')).toBe(true);
      }
      mockElectronAPI.isPopupHotkeyAvailable.mockResolvedValue(true);
    });

    test('the card comes back to life when the shortcut service turns up later', async () => {
      mockElectronAPI.isPopupHotkeyAvailable.mockResolvedValue(false);
      await settings.openSettings();
      await Promise.resolve();
      await Promise.resolve();
      expect(document.querySelector('.preset-hotkey-btn').disabled).toBe(true);

      mockElectronAPI.isPopupHotkeyAvailable.mockResolvedValue(true);
      await settings.initializePopupHotkey();

      expect(document.getElementById('popup-hotkey-input').disabled).toBe(false);
      for (const chip of document.querySelectorAll('.preset-hotkey-btn')) {
        expect(chip.disabled).toBe(false);
      }
      for (const id of ['popup-hotkey-toggle-mode', 'popup-hotkey-hide-on-release']) {
        expect(document.getElementById(id).disabled).toBe(false);
        expect(document.getElementById(`${id}-label`).classList.contains('disabled')).toBe(false);
      }
    });

    test('closing settings cleans up modal and focus trap', () => {
      // First open settings
      settings.openSettings();

      const modal = document.getElementById('settings-modal');
      modal.classList.remove('hidden');
      modal.style.display = 'flex';

      // Close settings
      settings.closeSettings();

      expect(modal.classList.contains('hidden')).toBe(true);
      expect(modal.style.display).toBe('none');
      expect(mockHotkeys.cleanupHotkeyEventListeners).toHaveBeenCalled();
    });

    test('opening settings exits reorganize mode', async () => {
      const mockUiHooks = {
        exitReorganizeMode: jest.fn(),
        initUpdateUI: jest.fn(),
      };

      await settings.openSettings(mockUiHooks);

      expect(mockUiHooks.exitReorganizeMode).toHaveBeenCalled();
    });

    test('opening settings restores collapsed states and ignores expanded persisted values', async () => {
      state.CONFIG.ui.personalizationSectionsCollapsed = {
        'color-themes-section': true,
        'window-effects-section': false,
        'custom-entity-icons-section': true,
      };

      await settings.openSettings();

      const colorThemesSection = document.getElementById('color-themes-section');
      const colorThemesToggle = document.getElementById('color-themes-toggle');
      const windowEffectsSection = document.getElementById('window-effects-section');
      const windowEffectsToggle = document.getElementById('window-effects-toggle');
      const customIconsSection = document.getElementById('custom-entity-icons-section');
      const customIconsToggle = document.getElementById('custom-entity-icons-toggle');

      expect(colorThemesSection.classList.contains('collapsed')).toBe(true);
      expect(colorThemesToggle.getAttribute('aria-expanded')).toBe('false');
      expect(windowEffectsSection.classList.contains('collapsed')).toBe(true);
      expect(windowEffectsToggle.getAttribute('aria-expanded')).toBe('false');
      expect(customIconsSection.classList.contains('collapsed')).toBe(true);
      expect(customIconsToggle.getAttribute('aria-expanded')).toBe('false');
    });

    test('opens even if the emoji catalog cannot be loaded', async () => {
      // A fresh copy of the module, so no earlier test has already loaded (and cached) the catalog.
      let isolated;
      jest.isolateModules(() => {
        jest.doMock('regenerate-unicode-properties/Property_of_Strings/RGI_Emoji.js', () => {
          throw new Error('chunk failed to load');
        });
        isolated = require('../../src/settings.js');
        require('../../src/state.js').default.setConfig(state.CONFIG);
      });
      // The section is expanded, so the list needs the catalog.
      document.getElementById('custom-entity-icons-section').classList.remove('collapsed');
      expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(true);

      try {
        await isolated.openSettings();
      } finally {
        jest.dontMock('regenerate-unicode-properties/Property_of_Strings/RGI_Emoji.js');
      }

      expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
    });

    test('toggling personalization sections persists collapse state', async () => {
      jest.useFakeTimers();
      try {
        await settings.openSettings();

        const windowEffectsSection = document.getElementById('window-effects-section');
        const windowEffectsToggle = document.getElementById('window-effects-toggle');

        // Expanding from default state should not persist (expanded is not stored).
        windowEffectsToggle.click();

        expect(windowEffectsSection.classList.contains('collapsed')).toBe(false);
        expect(state.CONFIG.ui.personalizationSectionsCollapsed).not.toHaveProperty(
          'window-effects-section'
        );
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();

        // Collapse should persist as an explicit saved state.
        windowEffectsToggle.click();
        expect(windowEffectsSection.classList.contains('collapsed')).toBe(true);
        expect(state.CONFIG.ui.personalizationSectionsCollapsed['window-effects-section']).toBe(
          true
        );

        jest.advanceTimersByTime(260);
        await Promise.resolve();

        expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            ui: expect.objectContaining({
              personalizationSectionsCollapsed: expect.objectContaining({
                'window-effects-section': true,
              }),
            }),
          })
        );
      } finally {
        jest.useRealTimers();
      }
    });

    test('debounced persistence writes latest section snapshot across different sections', async () => {
      jest.useFakeTimers();
      try {
        await settings.openSettings();
        window.electronAPI.updateConfig.mockClear();

        const windowEffectsToggle = document.getElementById('window-effects-toggle');
        const colorThemesToggle = document.getElementById('color-themes-toggle');

        // Collapse window effects at t=0 (first timer scheduled for t=250ms).
        windowEffectsToggle.click();
        windowEffectsToggle.click();

        // Collapse color themes before the first timer fires.
        jest.advanceTimersByTime(150);
        colorThemesToggle.click();
        colorThemesToggle.click();

        // First timer should persist the latest combined snapshot.
        jest.advanceTimersByTime(110);
        await Promise.resolve();

        expect(window.electronAPI.updateConfig).toHaveBeenCalledTimes(1);
        expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            ui: expect.objectContaining({
              personalizationSectionsCollapsed: expect.objectContaining({
                'window-effects-section': true,
                'color-themes-section': true,
              }),
            }),
          })
        );
      } finally {
        jest.useRealTimers();
      }
    });

    test('preserves assignment focus and paginates and debounces primary-card search', async () => {
      const entities = Object.fromEntries(
        Array.from({ length: 121 }, (_, index) => {
          const entity_id = `sensor.test_${String(index).padStart(3, '0')}`;
          return [
            entity_id,
            {
              entity_id,
              state: '1',
              attributes: { friendly_name: `Test ${String(index).padStart(3, '0')}` },
            },
          ];
        })
      );
      state.setStates(entities);
      await settings.openSettings();
      document.getElementById('primary-cards-toggle').click();
      const list = document.getElementById('primary-cards-list');
      expect(list.querySelectorAll('.entity-item')).toHaveLength(50);
      const assign = list.querySelector('[data-primary-assign="0"]');
      assign.focus();
      assign.click();
      expect(document.activeElement.dataset.entityId).toBe(assign.dataset.entityId);
      expect(document.activeElement.getAttribute('aria-disabled')).toBe('true');
      const next = list.querySelector('[data-primary-page="next"]');
      next.focus();
      next.click();
      expect(document.activeElement.dataset.primaryPage).toBe('next');
      expect(list.querySelector('[data-primary-assign]').dataset.entityId).toBe('sensor.test_050');
      expect(list.querySelector('[role="status"]').textContent).toBe('Page 2 / 3');
      list.querySelector('[data-primary-page="next"]').click();
      expect(list.querySelectorAll('.entity-item')).toHaveLength(21);
      expect(list.querySelector('[data-primary-page="next"]').getAttribute('aria-disabled')).toBe(
        'true'
      );
      jest.useFakeTimers();
      try {
        const search = document.getElementById('primary-cards-search');
        search.value = 'Test 000';
        search.dispatchEvent(new Event('input'));
        jest.advanceTimersByTime(100);
        expect(list.querySelectorAll('.entity-item')).toHaveLength(21);
        search.value = 'Test 120';
        search.dispatchEvent(new Event('input'));
        jest.advanceTimersByTime(150);
        expect(list.querySelector('[data-primary-assign]').dataset.entityId).toBe(
          'sensor.test_120'
        );
      } finally {
        settings.closeSettings();
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    test('groups the two Set Card buttons of a row under the name of its entity', async () => {
      state.setStates({
        'sensor.kitchen_temp': {
          entity_id: 'sensor.kitchen_temp',
          state: '20',
          attributes: { friendly_name: 'Kitchen temperature' },
        },
        'sensor.hall_temp': {
          entity_id: 'sensor.hall_temp',
          state: '19',
          attributes: { friendly_name: 'Hall temperature' },
        },
      });
      await settings.openSettings();
      document.getElementById('primary-cards-toggle').click();

      const groups = [
        ...document.querySelectorAll(
          '#primary-cards-list .primary-cards-list-actions[role="group"]'
        ),
      ];

      expect(groups.map((group) => group.getAttribute('aria-label')).sort()).toEqual([
        'Hall temperature',
        'Kitchen temperature',
      ]);
      expect(groups.every((group) => group.querySelectorAll('button').length === 2)).toBe(true);
      settings.closeSettings();
    });

    test('starts each primary-card page at its top but keeps the scroll position on assignment', async () => {
      const entities = Object.fromEntries(
        Array.from({ length: 121 }, (_, index) => {
          const entity_id = `sensor.test_${String(index).padStart(3, '0')}`;
          return [entity_id, { entity_id, state: '1', attributes: {} }];
        })
      );
      state.setStates(entities);
      await settings.openSettings();
      document.getElementById('primary-cards-toggle').click();
      const list = document.getElementById('primary-cards-list');
      // jsdom does not lay out, so give the list a scroll position it keeps.
      let scrollTop = 0;
      Object.defineProperty(list, 'scrollTop', {
        configurable: true,
        get: () => scrollTop,
        set: (value) => {
          scrollTop = value;
        },
      });

      try {
        list.scrollTop = 400;
        const assign = list.querySelector('[data-primary-assign="0"]');
        assign.focus();
        assign.click();
        expect(list.scrollTop).toBe(400);

        list.scrollTop = 900;
        const next = list.querySelector('[data-primary-page="next"]');
        next.focus();
        next.click();
        expect(list.querySelector('[role="status"]').textContent).toBe('Page 2 / 3');
        expect(list.scrollTop).toBe(0);
        expect(document.activeElement.dataset.primaryPage).toBe('next');

        list.scrollTop = 900;
        list.querySelector('[data-primary-page="previous"]').click();
        expect(list.querySelector('[role="status"]').textContent).toBe('Page 1 / 3');
        expect(list.scrollTop).toBe(0);

        // A new query starts at its first match, as a new page does.
        jest.useFakeTimers();
        list.scrollTop = 900;
        const search = document.getElementById('primary-cards-search');
        search.value = 'sensor.test_01';
        search.dispatchEvent(new Event('input'));
        jest.advanceTimersByTime(150);
        expect(list.querySelector('[data-primary-assign]').dataset.entityId).toBe(
          'sensor.test_010'
        );
        expect(list.scrollTop).toBe(0);
      } finally {
        settings.closeSettings();
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    test('lazy-hydrates heavy personalization lists when sections are expanded', async () => {
      await settings.openSettings();

      // Collapsed sections should not eagerly render heavy lists.
      expect(document.querySelector('[data-primary-assign]')).toBeNull();
      expect(document.querySelector('[data-custom-icon-input]')).toBeNull();

      const primaryCardsToggle = document.getElementById('primary-cards-toggle');
      const customIconsToggle = document.getElementById('custom-entity-icons-toggle');
      primaryCardsToggle.click();
      customIconsToggle.click();

      expect(document.querySelector('[data-primary-assign]')).toBeTruthy();
      expect(document.querySelector('[data-custom-icon-input]')).toBeTruthy();
    });
  });

  describe('Desktop Pins', () => {
    test('save keeps the live desktop pins, including changes made while settings is open', async () => {
      state.CONFIG.desktopPins = {
        'light.living_room': { x: 10, y: 20, width: 176, height: 176 },
        'switch.bedroom': { x: 40, y: 60, width: 176, height: 176 },
      };

      await settings.openSettings();

      // Pins are managed from the tiles and the pin windows, not from Settings.
      state.setConfig({
        ...state.CONFIG,
        desktopPins: {
          'light.living_room': { x: 240, y: 160, width: 188, height: 152 },
        },
      });

      await settings.saveSettings();

      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          desktopPins: {
            'light.living_room': { x: 240, y: 160, width: 188, height: 152 },
          },
        })
      );
    });
  });

  describe('Primary card choices', () => {
    test('a Card 1 choice outside the collapsible picker still applies and saves', async () => {
      await settings.openSettings();
      document.querySelector('[data-primary-card="0"][data-primary-value="time"]').click();
      await settings.saveSettings();
      expect(state.CONFIG.primaryCards[0]).toBe('time');
    });

    test('exposes the chosen source as pressed and keeps "(default)" with its own card', async () => {
      await settings.openSettings();
      const button = (card, value) =>
        document.querySelector(`[data-primary-card="${card}"][data-primary-value="${value}"]`);

      expect(button(0, 'weather').getAttribute('aria-pressed')).toBe('true');
      expect(button(0, 'time').getAttribute('aria-pressed')).toBe('false');
      expect(document.getElementById('primary-card-1-current').textContent).toBe(
        'Weather (default)'
      );

      button(0, 'time').click();
      expect(button(0, 'time').getAttribute('aria-pressed')).toBe('true');
      expect(button(0, 'weather').getAttribute('aria-pressed')).toBe('false');
      // Time is Card 2's default, not Card 1's, so after the swap Card 1 no longer claims it.
      expect(document.getElementById('primary-card-1-current').textContent).toBe('Time');
    });
  });

  describe('Theme mode control', () => {
    const checkedMode = () =>
      document.querySelector('#theme-mode-control [aria-checked="true"]')?.dataset.themeMode;

    describe('high contrast theme override', () => {
      const realUi = jest.requireActual('../../src/ui-utils.js');
      const paletteHelpers = ['getSeasonalColors'];
      const togglePreset = (checked) => {
        const preset = document.getElementById('readable-preset');
        preset.checked = checked;
        preset.dispatchEvent(new Event('change'));
      };
      const expectOverride = (enabled) => {
        const control = document.getElementById('theme-mode-control');
        expect(control.classList.contains('is-disabled')).toBe(enabled);
        for (const option of control.querySelectorAll('[data-theme-mode]')) {
          expect(option.disabled).toBe(enabled);
        }
        expect(document.getElementById('theme-mode-contrast-note').hidden).toBe(!enabled);
        expect(control.getAttribute('aria-describedby')).toBe(
          enabled ? 'theme-mode-contrast-note' : null
        );
        if (enabled) {
          expect(checkedMode()).toBe('dark');
          expect(document.body.classList.contains('theme-dark')).toBe(true);
          expect(document.body.classList.contains('theme-light')).toBe(false);
        }
      };

      beforeEach(() => {
        // Keep the real palette/theme interaction; only the Electron boundary stays mocked.
        for (const name of paletteHelpers) mockUiUtils[name] = realUi[name];
        mockUiUtils.applyTheme.mockImplementation(realUi.applyTheme);
        mockUiUtils.applyUiPreferences.mockImplementation(realUi.applyUiPreferences);
        realUi.applyUiPreferences({});
      });

      afterEach(() => {
        settings.closeSettings();
        require('../../src/desktop-appearance.js').applyDesktopAppearance({ ui: {} });
        realUi.applyUiPreferences({});
        for (const name of paletteHelpers) delete mockUiUtils[name];
        mockUiUtils.applyTheme.mockReset();
        mockUiUtils.applyUiPreferences.mockReset();
      });

      test('a light palette stays underneath the high contrast override', async () => {
        await settings.openSettings();
        togglePreset(true);
        document.querySelectorAll('#theme-palettes button')[2].click();
        expectOverride(true);
        togglePreset(false);
        expect(checkedMode()).toBe('light');
        expect(document.body.classList.contains('theme-light')).toBe(true);
      });

      test.each(['light', 'auto'])(
        'shows Dark while enabled and preserves %s through Save and reopening',
        async (theme) => {
          state.CONFIG.ui.theme = theme;
          realUi.applyTheme(theme);
          await settings.openSettings();
          expect(checkedMode()).toBe(theme);
          expectOverride(false);

          togglePreset(true);
          expectOverride(true);
          expect(state.CONFIG.ui.theme).toBe(theme);
          await settings.saveSettings();
          expect(state.CONFIG.ui).toMatchObject({ theme, highContrast: true, opaquePanels: true });
          await settings.openSettings();
          expectOverride(true);

          togglePreset(false);
          expectOverride(false);
          expect(checkedMode()).toBe(theme);
          if (theme === 'light') expect(document.body.classList.contains('theme-light')).toBe(true);
          await settings.saveSettings();
          expect(state.CONFIG.ui).toMatchObject({
            theme,
            highContrast: false,
            opaquePanels: false,
          });
        }
      );

      test('keeps a pending Light choice when the preset is toggled and saved', async () => {
        state.CONFIG.ui.theme = 'dark';
        realUi.applyTheme('dark');
        await settings.openSettings();
        document.querySelector('[data-theme-mode="light"]').click();
        togglePreset(true);
        expectOverride(true);
        // Simulate the renderer resetting the appearance from a saved-config echo first.
        realUi.applyTheme(state.CONFIG.ui.theme);
        realUi.applyUiPreferences(state.CONFIG.ui);
        settings.reapplySettingsPreviews();
        expectOverride(true);
        togglePreset(false);
        expect(checkedMode()).toBe('light');
        expect(document.body.classList.contains('theme-light')).toBe(true);
        togglePreset(true);
        await settings.saveSettings();
        expect(state.CONFIG.ui.theme).toBe('light');
        await settings.openSettings();
        expectOverride(true);
      });

      test('cancel restores the saved Light theme and selector on reopening', async () => {
        state.CONFIG.ui.theme = 'light';
        realUi.applyTheme('light');
        await settings.openSettings();
        togglePreset(true);
        expectOverride(true);
        settings.closeSettings();
        expect(state.CONFIG.ui.highContrast).toBe(false);
        expect(document.body.classList.contains('theme-light')).toBe(true);
        await settings.openSettings();
        expect(checkedMode()).toBe('light');
        expectOverride(false);
      });

      test('shows Dark for high contrast even without opaque panels', async () => {
        state.CONFIG.ui = {
          ...state.CONFIG.ui,
          theme: 'light',
          highContrast: true,
          opaquePanels: false,
        };
        realUi.applyTheme('light');
        realUi.applyUiPreferences(state.CONFIG.ui);
        await settings.openSettings();
        expect(document.getElementById('readable-preset').checked).toBe(false);
        expectOverride(true);
        await settings.saveSettings();
        expect(state.CONFIG.ui).toMatchObject({
          theme: 'light',
          highContrast: true,
          opaquePanels: false,
        });
      });

      test('a disabled mode cannot replace the saved theme through keyboard input', async () => {
        state.CONFIG.ui.theme = 'light';
        await settings.openSettings();
        togglePreset(true);
        expectOverride(true);
        document
          .querySelector('[data-theme-mode="dark"]')
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        await settings.saveSettings();
        expect(state.CONFIG.ui.theme).toBe('light');
      });

      test('takes precedence over a followed light palette and restores its locked selector', async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'auto', followOmarchy: true };
        state.CONFIG.desktopAppearance = {
          mode: 'light',
          background: '#fafafa',
          foreground: '#222222',
          accent: '#ff8800',
          border: '#222222',
          selection: '#cccccc',
        };
        document
          .getElementById('theme-mode-control')
          .insertAdjacentHTML('afterend', '<input id="follow-omarchy" type="checkbox" />');
        realUi.applyTheme('light');
        await settings.openSettings();
        expect(checkedMode()).toBe('light');
        togglePreset(true);
        expectOverride(true);
        const follow = document.getElementById('follow-omarchy');
        follow.checked = false;
        follow.dispatchEvent(new Event('change'));
        expectOverride(true);
        follow.checked = true;
        follow.dispatchEvent(new Event('change'));
        expectOverride(true);
        togglePreset(false);
        expect(checkedMode()).toBe('light');
        expect(document.body.classList.contains('theme-light')).toBe(true);
        expect(document.querySelector('[data-theme-mode="light"]').disabled).toBe(true);
        expect(document.getElementById('theme-mode-contrast-note').hidden).toBe(true);
        expect(state.CONFIG.ui.theme).toBe('auto');
      });
    });

    test('reflects the saved theme when settings open', async () => {
      state.CONFIG.ui = { ...(state.CONFIG.ui || {}), theme: 'light' };
      await settings.openSettings();
      expect(checkedMode()).toBe('light');
      settings.closeSettings();
    });

    test('treats a missing or unknown theme as Auto', async () => {
      state.CONFIG.ui = { ...(state.CONFIG.ui || {}), theme: 'sepia' };
      await settings.openSettings();
      expect(checkedMode()).toBe('auto');
      settings.closeSettings();
    });

    test('previews a mode live and saves it', async () => {
      state.CONFIG.ui = { ...(state.CONFIG.ui || {}), theme: 'dark' };
      await settings.openSettings();
      mockUiUtils.applyTheme.mockClear();

      document.querySelector('#theme-mode-control [data-theme-mode="light"]').click();
      expect(mockUiUtils.applyTheme).toHaveBeenCalledWith('light');
      expect(checkedMode()).toBe('light');

      await settings.saveSettings();
      expect(state.CONFIG.ui.theme).toBe('light');
    });

    test('closing without saving restores the saved mode', async () => {
      state.CONFIG.ui = { ...(state.CONFIG.ui || {}), theme: 'dark' };
      await settings.openSettings();
      document.querySelector('#theme-mode-control [data-theme-mode="light"]').click();
      mockUiUtils.applyTheme.mockClear();

      settings.closeSettings();
      expect(mockUiUtils.applyTheme).toHaveBeenCalledWith('dark');
      expect(state.CONFIG.ui.theme).toBe('dark');
    });

    test('arrow keys move the selection', async () => {
      state.CONFIG.ui = { ...(state.CONFIG.ui || {}), theme: 'auto' };
      await settings.openSettings();
      document
        .querySelector('#theme-mode-control [data-theme-mode="auto"]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(checkedMode()).toBe('dark');
      settings.closeSettings();
    });

    test('in right-to-left text the arrow that points at a neighbour moves there', async () => {
      state.CONFIG.ui = { ...(state.CONFIG.ui || {}), theme: 'dark' };
      await settings.openSettings();
      const control = document.getElementById('theme-mode-control');
      const press = (mode, key) =>
        control
          .querySelector(`[data-theme-mode="${mode}"]`)
          .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      // The segments run Auto, Dark, Light from the right, so Light is the one on the left.
      control.style.direction = 'rtl';

      press('dark', 'ArrowLeft');
      expect(checkedMode()).toBe('light');
      press('light', 'ArrowRight');
      expect(checkedMode()).toBe('dark');
      press('dark', 'ArrowRight');
      expect(checkedMode()).toBe('auto');
      // The vertical arrows and Home and End do not depend on the direction.
      press('auto', 'ArrowDown');
      expect(checkedMode()).toBe('dark');
      press('dark', 'End');
      expect(checkedMode()).toBe('light');
      settings.closeSettings();
    });

    test('leaves an arrow with a modifier to the browser', async () => {
      state.CONFIG.ui = { ...(state.CONFIG.ui || {}), theme: 'auto' };
      await settings.openSettings();
      const event = new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.querySelector('#theme-mode-control [data-theme-mode="auto"]').dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect(checkedMode()).toBe('auto');
      settings.closeSettings();
    });
  });

  describe('Background swatches', () => {
    const openBackgroundSwatches = async () => {
      await settings.openSettings();
      const target = document.getElementById('color-target-select');
      target.value = 'background';
      target.dispatchEvent(new Event('change'));
      return [...document.querySelectorAll('#theme-options .color-theme-option')];
    };

    test('draw the window a choice gives, with the choice as a dot', async () => {
      const swatches = await openBackgroundSwatches();
      const original = swatches.find((option) => option.dataset.theme === 'original');
      const rose = swatches.find((option) => option.dataset.theme === 'rose');

      // The untinted base is the window colour itself, with no dot to show for it.
      expect(original.dataset.backgroundSwatch).toBe('base');
      expect(original.style.getPropertyValue('--swatch-window')).toBe('#12161e');
      expect(original.style.getPropertyValue('--swatch')).toBe('#12161e');
      // Any other choice shows the tinted window, and its own colour for the dot.
      expect(rose.dataset.backgroundSwatch).toBe('tinted');
      expect(rose.style.getPropertyValue('--swatch-window')).toBe('#222c3c');
      expect(rose.style.getPropertyValue('--swatch').toLowerCase()).toBe('#f43f5e');
      settings.closeSettings();
    });

    test('call the untinted base neutral in either theme', async () => {
      const swatches = await openBackgroundSwatches();
      const original = swatches.find((option) => option.dataset.theme === 'original');
      expect(original.getAttribute('aria-label')).toContain('Original base (no tint)');
      expect(original.getAttribute('aria-label')).not.toContain('dark');
      settings.closeSettings();
    });

    test('are drawn again in the new theme when the mode changes', async () => {
      await openBackgroundSwatches();
      mockUiUtils.getBackgroundWindowColor.mockClear();
      document.querySelector('#theme-mode-control [data-theme-mode="light"]').click();
      expect(mockUiUtils.getBackgroundWindowColor).toHaveBeenCalled();
      settings.closeSettings();
    });
  });

  describe('Config Save Flow', () => {
    test('saving without moving the opacity slider keeps the stored opacity', async () => {
      state.CONFIG.opacity = 0.95;
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      await settings.openSettings();
      expect(consoleError).not.toHaveBeenCalled();
      consoleError.mockRestore();
      expect(document.getElementById('opacity-slider').value).toBe('90');

      await settings.saveSettings();
      expect(state.CONFIG.opacity).toBe(0.95);
      await settings.saveSettings();
      expect(state.CONFIG.opacity).toBe(0.95);

      document.getElementById('opacity-slider').value = '91';
      await settings.saveSettings();
      expect(state.CONFIG.opacity).toBeCloseTo(0.9545, 4);
    });

    test('the opacity readout is a percentage of the opacity, not the slider position', async () => {
      state.CONFIG.opacity = 0.95;
      await settings.openSettings();
      const readout = document.getElementById('opacity-value');
      // Position 90 stands for the stored 95%, and the ends of the slider for 50% and 100%.
      expect(readout.textContent).toBe('95%');

      const slider = document.getElementById('opacity-slider');
      slider.value = '1';
      settings.updateOpacityReadout();
      expect(readout.textContent).toBe('50%');
      slider.value = '100';
      settings.updateOpacityReadout();
      expect(readout.textContent).toBe('100%');
      // A screen reader announces the percentage, not the slider's position of 100.
      expect(slider.getAttribute('aria-valuetext')).toBe('100%');
      slider.value = '1';
      settings.updateOpacityReadout();
      expect(slider.getAttribute('aria-valuetext')).toBe('50%');
      settings.closeSettings();
    });

    test('save valid settings updates config and IPC', async () => {
      // Open settings first
      await settings.openSettings();

      // Modify fields
      document.getElementById('ha-url').value = 'https://new-ha.example.com';
      document.getElementById('ha-token').value = 'new-token-456';
      document.getElementById('always-on-top').checked = false;
      document.getElementById('opacity-slider').value = '75';

      // Save settings
      await settings.saveSettings();

      // Verify config updated
      expect(state.CONFIG.homeAssistant.url).toBe('https://new-ha.example.com');
      expect(state.CONFIG.homeAssistant.token).toBe('new-token-456');
      expect(state.CONFIG.alwaysOnTop).toBe(false);
      expect(state.CONFIG.opacity).toBeCloseTo(0.87, 2); // slider 75 → opacity

      // Verify IPC calls
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(state.CONFIG);
      expect(window.electronAPI.setOpacity).toHaveBeenCalledWith(expect.any(Number));

      // Verify modal closed
      const modal = document.getElementById('settings-modal');
      expect(modal.classList.contains('hidden')).toBe(true);

      // Verify theme applied
      expect(mockUiUtils.applyTheme).toHaveBeenCalled();
      expect(mockUiUtils.applyUiPreferences).toHaveBeenCalled();
    });

    test('loads and saves interaction diagnostics flag from advanced settings', async () => {
      state.CONFIG.ui.enableInteractionDebugLogs = true;
      await settings.openSettings();

      const debugToggle = document.getElementById('enable-interaction-debug-logs');
      expect(debugToggle).toBeTruthy();
      expect(debugToggle.checked).toBe(true);

      debugToggle.checked = false;
      await settings.saveSettings();

      expect(state.CONFIG.ui.enableInteractionDebugLogs).toBe(false);
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          ui: expect.objectContaining({
            enableInteractionDebugLogs: false,
          }),
        })
      );
    });

    test('loads and saves beta update opt-in from update settings', async () => {
      state.CONFIG.updates = { allowPrerelease: true };
      await settings.openSettings();

      const prereleaseToggle = document.getElementById('allow-prerelease-updates');
      expect(prereleaseToggle).toBeTruthy();
      expect(prereleaseToggle.checked).toBe(true);

      prereleaseToggle.checked = false;
      await settings.saveSettings();

      expect(state.CONFIG.updates.allowPrerelease).toBe(false);
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          updates: expect.objectContaining({
            allowPrerelease: false,
          }),
        })
      );
    });

    test('migrates the legacy 24-hour preference and saves explicit time and date formats', async () => {
      state.CONFIG.ui.use24HourClock = true;
      await settings.openSettings();

      const timeFormat = document.getElementById('time-format');
      const dateFormat = document.getElementById('date-format');
      expect(timeFormat).toBeTruthy();
      expect(timeFormat.value).toBe('24-hour');
      expect(dateFormat.value).toBe('weekday-short');

      timeFormat.value = '12-hour';
      dateFormat.value = 'long';
      await settings.saveSettings();

      expect(state.CONFIG.ui.use24HourClock).toBe(false);
      expect(state.CONFIG.ui.timeFormat).toBe('12-hour');
      expect(state.CONFIG.ui.dateFormat).toBe('long');
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          ui: expect.objectContaining({
            timeFormat: '12-hour',
            dateFormat: 'long',
            use24HourClock: false,
          }),
        })
      );
    });

    test('reads a date format saved as "System default", which was Numeric date, as Numeric date', async () => {
      state.CONFIG.ui.dateFormat = 'system';
      await settings.openSettings();

      expect(document.getElementById('date-format').value).toBe('numeric');
      const offered = [...document.querySelectorAll('#date-format option')].map(
        (option) => option.value
      );
      expect(offered).not.toContain('system');
    });

    test('leaves a profile that never chose 24-hour on the locale default', async () => {
      // `false` was the shipped default, not a preference: before time formats were
      // configurable it meant "no hour12 option", i.e. whatever the locale does. Migrating
      // it to '12-hour' would flip 14:30 to 2:30 PM for every user on a 24-hour locale.
      state.CONFIG.ui.use24HourClock = false;
      await settings.openSettings();

      expect(document.getElementById('time-format').value).toBe('system');
    });

    test('downloadable languages stay disabled in the selector until installed', async () => {
      window.electronAPI.getLocalePacks.mockResolvedValue([
        {
          locale: 'es',
          displayName: 'Español',
          englishName: 'Spanish',
          version: '1.0.0',
          latestVersion: '1.0.0',
          installed: false,
          updateAvailable: false,
        },
        {
          locale: 'fr',
          displayName: 'Français',
          englishName: 'French',
          version: '1.0.0',
          latestVersion: '1.0.0',
          installed: true,
          updateAvailable: false,
        },
      ]);

      await settings.openSettings();
      await waitForLanguagePackRefresh();

      const languageSelect = document.getElementById('language-select');
      const spanishOption = Array.from(languageSelect.options).find(
        (option) => option.value === 'es'
      );
      const frenchOption = Array.from(languageSelect.options).find(
        (option) => option.value === 'fr'
      );

      expect(document.getElementById('language-select-help').textContent).toBe(
        'Download a language pack below to enable it in the selector.'
      );
      expect(spanishOption).toBeTruthy();
      expect(spanishOption.disabled).toBe(true);
      expect(spanishOption.textContent).toContain('Not downloaded');
      expect(frenchOption).toBeTruthy();
      expect(frenchOption.disabled).toBe(false);
      // The pack list says the same thing, in the same words, and marks each name's language.
      const rows = [...document.querySelectorAll('#language-packs-list .language-pack-row')];
      const rowFor = (name) => rows.find((row) => row.textContent.includes(name));
      expect(rowFor('Español').querySelector('.language-pack-meta').textContent).toBe(
        'Not downloaded • v1.0.0'
      );
      expect(rowFor('Français').querySelector('.language-pack-meta').textContent).toContain(
        'Installed'
      );
      expect(rowFor('Español').querySelector('.language-pack-name').lang).toBe('es');
      // An option is in one language: the installed one's name is French, but the other's
      // "(Not downloaded)" is in the interface's language, so that option is not marked Spanish.
      expect(frenchOption.lang).toBe('fr');
      expect(spanishOption.lang).toBe('');
      expect(document.body.textContent).not.toContain('Download first');
    });

    describe('German, which the app carries built in', () => {
      const german = {
        locale: 'de',
        displayName: 'Deutsch',
        englishName: 'German',
        version: '1.2.64',
        latestVersion: '1.2.64',
        installed: false,
        updateAvailable: false,
      };
      const french = {
        locale: 'fr',
        displayName: 'Français',
        englishName: 'French',
        version: '1.2.64',
        latestVersion: '1.2.64',
        installed: true,
        updateAvailable: false,
      };
      const germanRow = () =>
        [...document.querySelectorAll('#language-packs-list .language-pack-row')].find((row) =>
          row.textContent.includes('Deutsch')
        );

      afterEach(() => {
        delete global.__BUNDLED_LOCALE_PACK_VERSIONS__;
      });

      test('is built in, not a pack to download, and keeps the download hint away', async () => {
        // German was listed as "Not downloaded" with a Download button, though it is a choice in
        // the selector already, so the hint about downloading never went away.
        global.__BUNDLED_LOCALE_PACK_VERSIONS__ = { de: '1.2.64' };
        window.electronAPI.getLocalePacks.mockResolvedValue([german, french]);

        await settings.openSettings();
        await waitForLanguagePackRefresh();

        expect(germanRow().querySelector('.language-pack-meta').textContent).toBe('Built in');
        expect(germanRow().querySelectorAll('button')).toHaveLength(0);
        expect(document.getElementById('language-select-help').classList.contains('hidden')).toBe(
          true
        );
      });

      test('offers its pack as an update once the pack is newer than the built-in copy', async () => {
        global.__BUNDLED_LOCALE_PACK_VERSIONS__ = { de: '1.2.60' };
        window.electronAPI.getLocalePacks.mockResolvedValue([german, french]);

        await settings.openSettings();
        await waitForLanguagePackRefresh();

        const buttons = [...germanRow().querySelectorAll('button')];
        expect(buttons.map((button) => button.textContent)).toEqual(['Update']);
        expect(buttons[0].getAttribute('aria-label')).toBe('Update Deutsch');
        expect(buttons[0].dataset.localeAction).toBe('download');
      });

      test('shows a downloaded pack of it like any other', async () => {
        global.__BUNDLED_LOCALE_PACK_VERSIONS__ = { de: '1.2.60' };
        window.electronAPI.getLocalePacks.mockResolvedValue([
          { ...german, installed: true, version: '1.2.64' },
          french,
        ]);

        await settings.openSettings();
        await waitForLanguagePackRefresh();

        expect(germanRow().querySelector('.language-pack-meta').textContent).toContain(
          'Installed • v1.2.64'
        );
        expect([...germanRow().querySelectorAll('button')].map((b) => b.textContent)).toEqual([
          'Remove',
        ]);
      });
    });

    test('changing the language selector persists immediately without waiting for Save', async () => {
      state.CONFIG.ui.language = 'fr';
      window.electronAPI.getLocalePacks.mockResolvedValue([
        {
          locale: 'fr',
          displayName: 'Français',
          englishName: 'French',
          version: '1.0.0',
          latestVersion: '1.0.0',
          installed: true,
          updateAvailable: false,
        },
      ]);

      await settings.openSettings();
      await waitForLanguagePackRefresh();

      const languageSelect = document.getElementById('language-select');
      languageSelect.value = 'en';
      languageSelect.dispatchEvent(new Event('change'));

      await Promise.resolve();
      await Promise.resolve();

      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          ui: expect.objectContaining({
            language: 'en',
          }),
        })
      );
      expect(state.CONFIG.ui.language).toBe('en');
    });

    test('keeps the language selector usable while saves run one after another', async () => {
      state.CONFIG.ui.language = 'auto';
      window.electronAPI.getLocalePacks.mockResolvedValue([
        { locale: 'fr', displayName: 'Français', version: '1.0.0', installed: true },
      ]);
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      let finishFirstSave;
      window.electronAPI.updateConfig.mockClear();
      window.electronAPI.updateConfig
        .mockImplementationOnce(
          (patch) =>
            new Promise((resolve) => {
              finishFirstSave = () => resolve({ ...state.CONFIG, ui: patch.ui });
            })
        )
        .mockImplementationOnce(async (patch) => ({ ...state.CONFIG, ui: patch.ui }));

      const languageSelect = document.getElementById('language-select');
      languageSelect.focus();
      languageSelect.value = 'en';
      const firstSave = languageSelect.onchange();
      await Promise.resolve();
      expect(languageSelect.disabled).toBe(false);
      expect(document.activeElement).toBe(languageSelect);

      // Two more arrow presses while the first save is still running: only the last one is saved.
      languageSelect.value = 'auto';
      languageSelect.onchange();
      languageSelect.value = 'fr';
      const lastSave = languageSelect.onchange();
      expect(window.electronAPI.updateConfig).toHaveBeenCalledTimes(1);
      finishFirstSave();
      await firstSave;
      await lastSave;

      expect(window.electronAPI.updateConfig).toHaveBeenCalledTimes(2);
      expect(window.electronAPI.updateConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({ ui: expect.objectContaining({ language: 'fr' }) })
      );
      expect(state.CONFIG.ui.language).toBe('fr');
      expect(document.activeElement).toBe(languageSelect);
    });

    test('language pack load failures surface an error while still showing installed packs', async () => {
      const installedPacks = [
        {
          locale: 'fr',
          displayName: 'Français',
          englishName: 'French',
          version: '1.0.0',
          latestVersion: '1.0.0',
          installed: true,
          updateAvailable: false,
        },
      ];
      window.electronAPI.getLocalePacks.mockResolvedValueOnce({
        error: 'manifest_unavailable',
        installedPacks,
      });

      await settings.openSettings();
      await waitForLanguagePackRefresh();

      expect(document.getElementById('language-pack-status').textContent).toBe(
        'Unable to load language packs right now.'
      );
      expect(document.getElementById('language-pack-status').classList.contains('hidden')).toBe(
        false
      );
      expect(document.getElementById('language-packs-list').textContent).toContain('Français');
      expect(document.getElementById('language-packs-list').textContent).toContain('Installed');
      expect(document.querySelector('#language-select option[value="fr"]').disabled).toBe(false);
      expect(document.querySelector('[data-locale-action="remove"]').dataset.locale).toBe('fr');
    });

    test.each([
      ['manifest failure', false, false, true],
      ['IPC rejection', true, false, true],
      ['installed packs retained', false, true, true],
      ['no status element', false, false, false],
    ])(
      'relocalizes a cached language pack error without fetching again: %s',
      async (_scenario, reject, hasInstalledPack, hasStatus) => {
        const i18n = require('../../src/i18n.js');
        const installedPacks = hasInstalledPack
          ? [{ locale: 'fr', displayName: 'Français', version: '1.0.0', installed: true }]
          : [];
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        if (!hasStatus) document.getElementById('language-pack-status').remove();
        if (reject) {
          window.electronAPI.getLocalePacks.mockRejectedValueOnce(new Error('IPC timeout'));
        } else {
          window.electronAPI.getLocalePacks.mockResolvedValueOnce({
            error: 'manifest_unavailable',
            installedPacks,
          });
        }

        try {
          await settings.openSettings();
          await waitForLanguagePackRefresh();
          const list = document.getElementById('language-packs-list');
          const errorElement = hasStatus ? document.getElementById('language-pack-status') : list;
          expect(errorElement.textContent).toBe('Unable to load language packs right now.');
          window.electronAPI.getLocalePacks.mockClear();

          i18n.setLocaleBootstrap({
            activeLocale: 'de',
            messages: require('../../locales/de.json'),
          });
          // Let the open Settings locale observer redraw its dynamic text.
          await Promise.resolve();
          expect(errorElement.textContent).toBe(
            'Sprachpakete können derzeit nicht geladen werden.'
          );
          expect(errorElement.classList.contains('hidden')).toBe(false);
          if (hasStatus) {
            expect(list.textContent).not.toContain(
              'Sprachpakete können derzeit nicht geladen werden.'
            );
          }
          if (hasInstalledPack) expect(list.textContent).toContain('Français');

          i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
          await Promise.resolve();
          expect(errorElement.textContent).toBe('Unable to load language packs right now.');
          expect(window.electronAPI.getLocalePacks).not.toHaveBeenCalled();
        } finally {
          i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        }
      }
    );

    test('shows when a language pack was installed to the minute, in the Time format', async () => {
      window.electronAPI.getLocalePacks.mockResolvedValueOnce([
        {
          locale: 'fr',
          displayName: 'Français',
          version: '1.0.0',
          latestVersion: '1.0.0',
          installed: true,
          downloadedAt: '2026-10-01T12:24:14.000Z',
        },
      ]);
      state.CONFIG.ui = { ...state.CONFIG.ui, timeFormat: '24-hour' };
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      const meta = document.querySelector('.language-pack-meta').textContent;
      // A date and a time of day, like the sync timestamps, without the seconds.
      expect(meta).toMatch(/Oct [12], 2026/);
      expect(meta).toMatch(/\b\d{2}:\d{2}\b(?!:)/);
      expect(meta).not.toMatch(/\d{2}:\d{2}:\d{2}/);
      expect(meta).not.toMatch(/[AP]M/);
    });

    test('keeps a pack version apart from its install date in an Arabic line', async () => {
      const i18n = require('../../src/i18n.js');
      window.electronAPI.getLocalePacks.mockResolvedValueOnce([
        {
          locale: 'fr',
          displayName: 'Français',
          version: '1.2.64',
          latestVersion: '1.2.64',
          installed: true,
          downloadedAt: '2026-10-05T02:02:00.000Z',
        },
      ]);
      i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: { Installed: 'مثبت' } });
      try {
        await settings.openSettings();
        await waitForLanguagePackRefresh();
        // Bare, the version's digits joined the date after it: "مثبت • 05 • 2026/10/v1.2.64".
        const meta = document.querySelector('.language-pack-meta').textContent;
        expect(meta.startsWith('مثبت • \u2066v1.2.64\u2069 • ')).toBe(true);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    test('names the language on every language pack button', async () => {
      window.electronAPI.getLocalePacks.mockResolvedValueOnce([
        { locale: 'fr', displayName: 'Français', version: '1.0.0', installed: false },
        {
          locale: 'es',
          displayName: 'Español',
          version: '1.0.0',
          latestVersion: '1.1.0',
          installed: true,
        },
      ]);
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      const labels = [...document.querySelectorAll('#language-packs-list button')].map((button) =>
        button.getAttribute('aria-label')
      );
      expect(labels).toEqual(['Download Français', 'Update Español', 'Remove Español']);
    });

    test('a failed manifest fetch is distinct from an empty catalog and recovers on reopen', async () => {
      window.electronAPI.getLocalePacks.mockResolvedValueOnce({
        error: 'manifest_unavailable',
        installedPacks: [],
      });
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      const list = document.getElementById('language-packs-list');
      const status = document.getElementById('language-pack-status');
      expect(status.textContent).toBe('Unable to load language packs right now.');
      expect(status.classList.contains('hidden')).toBe(false);
      // The error is shown once, in the status line, not repeated in the list (#94).
      expect(list.textContent).toBe('');

      window.electronAPI.getLocalePacks.mockResolvedValueOnce([]);
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      expect(list.textContent).toBe('No downloadable language packs are currently available.');
      expect(status.classList.contains('hidden')).toBe(true);
      // Opening Settings reuses the catalogue main already holds instead of fetching it again.
      expect(window.electronAPI.getLocalePacks).toHaveBeenLastCalledWith(false);
    });

    test('opening Settings never forces a fresh download of the catalogue, but a pack action does', async () => {
      window.electronAPI.getLocalePacks.mockResolvedValue([
        { locale: 'fr', displayName: 'Français', installed: true, version: '1.0.0' },
      ]);
      window.electronAPI.getLocalePacks.mockClear();

      await settings.openSettings();
      await waitForLanguagePackRefresh();
      await settings.openSettings();
      await waitForLanguagePackRefresh();

      expect(window.electronAPI.getLocalePacks.mock.calls.map(([force]) => force)).toEqual([
        false,
        false,
      ]);

      window.electronAPI.getLocalePacks.mockClear();
      const list = document.getElementById('language-packs-list');
      await list.onclick({ target: list.querySelector('[data-locale-action="remove"]') });
      expect(window.electronAPI.getLocalePacks).toHaveBeenCalledWith(true);
    });

    test('removal refresh handles an offline catalog without retaining the removed pack', async () => {
      window.electronAPI.getLocalePacks.mockResolvedValueOnce([
        { locale: 'fr', displayName: 'Français', installed: true, version: '1.0.0' },
      ]);
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      const list = document.getElementById('language-packs-list');
      const button = list.querySelector('[data-locale-action="remove"]');
      window.electronAPI.getLocalePacks.mockResolvedValueOnce({
        error: 'manifest_unavailable',
        installedPacks: [],
      });
      window.electronAPI.getLocalePacks.mockClear();
      await list.onclick({ target: button });
      expect(window.electronAPI.removeLocalePack).toHaveBeenCalledWith('fr');
      expect(window.electronAPI.getLocalePacks).toHaveBeenCalledTimes(1);
      expect(document.getElementById('language-pack-status').textContent).toBe(
        'Unable to load language packs right now.'
      );
      expect(list.textContent).toBe('');
      expect(list.querySelector('[data-locale-action="remove"]')).toBeNull();
    });

    test.each(['resolve', 'reject'])(
      'ignores an older failed refresh after retry succeeds: %s',
      async (outcome) => {
        let resolveOld;
        let rejectOld;
        window.electronAPI.getLocalePacks.mockReturnValueOnce(
          new Promise((resolve, reject) => {
            resolveOld = resolve;
            rejectOld = reject;
          })
        );
        await settings.openSettings();
        const oldRefresh = settings.waitForLanguagePackRefresh();
        window.electronAPI.getLocalePacks.mockResolvedValueOnce([
          { locale: 'fr', displayName: 'Français', installed: true, version: '1.0.0' },
        ]);
        await settings.openSettings();
        await waitForLanguagePackRefresh();
        if (outcome === 'resolve') {
          resolveOld({ error: 'manifest_unavailable', installedPacks: [] });
        } else {
          rejectOld(new Error('IPC timeout'));
        }
        await oldRefresh;
        expect(document.getElementById('language-packs-list').textContent).toContain('Français');
        expect(document.getElementById('language-pack-status').classList.contains('hidden')).toBe(
          true
        );
      }
    );

    test('an older catalog cannot restore a removed language after a newer offline refresh', async () => {
      let resolveOld;
      window.electronAPI.getLocalePacks.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve;
        })
      );
      await settings.openSettings();
      const oldRefresh = settings.waitForLanguagePackRefresh();
      window.electronAPI.getLocalePacks.mockResolvedValueOnce({
        error: 'manifest_unavailable',
        installedPacks: [],
      });
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      resolveOld([{ locale: 'fr', displayName: 'Français', installed: true, version: '1.0.0' }]);
      await oldRefresh;
      expect(document.getElementById('language-pack-status').textContent).toBe(
        'Unable to load language packs right now.'
      );
      expect(document.getElementById('language-packs-list').textContent).toBe('');
      expect(document.querySelector('#language-select option[value="fr"]')).toBeNull();
    });

    describe('language pack actions', () => {
      const { setLocaleBootstrap } = require('../../src/i18n.js');
      const frenchPack = (installed) => ({
        locale: 'fr',
        displayName: 'Français',
        englishName: 'French',
        version: '1.0.0',
        latestVersion: '1.0.0',
        installed,
        updateAvailable: false,
      });
      const spanishPack = { ...frenchPack(true), locale: 'es', displayName: 'Español' };
      const openWithLocaleHooks = async () => {
        const hooks = {
          initUpdateUI: jest.fn(),
          // Mirrors the renderer: reload the bootstrap, which falls back to English once the
          // selected pack is gone.
          refreshLocale: jest.fn(async () => {
            setLocaleBootstrap({ activeLocale: 'en', requestedLocale: 'fr', messages: {} });
          }),
        };
        await settings.openSettings(hooks);
        await waitForLanguagePackRefresh();
        return hooks;
      };

      afterEach(() => {
        setLocaleBootstrap({ activeLocale: 'en', requestedLocale: 'en', messages: {} });
      });

      test('removing the language in use falls back to English immediately', async () => {
        state.CONFIG.ui.language = 'fr';
        setLocaleBootstrap({ activeLocale: 'fr', requestedLocale: 'fr', messages: {} });
        window.electronAPI.getLocalePacks.mockResolvedValueOnce([frenchPack(true)]);
        const hooks = await openWithLocaleHooks();

        const list = document.getElementById('language-packs-list');
        window.electronAPI.getLocalePacks.mockResolvedValueOnce([frenchPack(false)]);
        await list.onclick({ target: list.querySelector('[data-locale-action="remove"]') });

        expect(hooks.refreshLocale).toHaveBeenCalledTimes(1);
        // Same state as a restart without the pack: English, the selection kept, and the notice.
        expect(document.getElementById('language-select').value).toBe('fr');
        expect(
          document.getElementById('language-fallback-summary').classList.contains('hidden')
        ).toBe(false);
      });

      describe('on Auto, for a system language the app has as a pack', () => {
        const arabicPack = (installed) => ({
          ...frenchPack(installed),
          locale: 'ar',
          displayName: 'العربية',
          englishName: 'Arabic',
        });
        const openOnAuto = async (detectedLocale, packs) => {
          state.CONFIG.ui.language = 'auto';
          setLocaleBootstrap({
            languageSetting: 'auto',
            detectedLocale,
            requestedLocale: detectedLocale,
            activeLocale: 'en',
            usingEnglishFallback: detectedLocale !== 'en',
            messages: {},
          });
          window.electronAPI.getLocalePacks.mockResolvedValueOnce(packs);
          await openWithLocaleHooks();
          return document.getElementById('language-fallback-summary');
        };
        afterEach(() => {
          setLocaleBootstrap({ languageSetting: 'auto', usingEnglishFallback: false });
        });

        test('says English is standing in until its pack is downloaded', async () => {
          const line = await openOnAuto('ar-EG', [arabicPack(false), frenchPack(false)]);

          expect(line.classList.contains('hidden')).toBe(false);
          // In the interface's language, like "System language detected: Arabic" above it.
          expect(line.textContent).toBe(
            'Using English until the Arabic language pack is downloaded.'
          );
        });

        test.each([
          ['an English system', 'en-US', [arabicPack(false)]],
          ['a language with no pack', 'ja-JP', [arabicPack(false)]],
        ])('says nothing of the kind for %s', async (_name, detected, packs) => {
          const line = await openOnAuto(detected, packs);
          expect(line.classList.contains('hidden')).toBe(true);
        });
      });

      test('removing a language that is not in use leaves the interface alone', async () => {
        setLocaleBootstrap({ activeLocale: 'fr', requestedLocale: 'fr', messages: {} });
        window.electronAPI.getLocalePacks.mockResolvedValueOnce([frenchPack(true), spanishPack]);
        const hooks = await openWithLocaleHooks();

        const list = document.getElementById('language-packs-list');
        await list.onclick({ target: list.querySelector('[data-locale="es"]') });

        expect(window.electronAPI.removeLocalePack).toHaveBeenCalledWith('es');
        expect(hooks.refreshLocale).not.toHaveBeenCalled();
      });

      test.each([
        ['download', false, 'remove'],
        ['remove', true, 'download'],
      ])(
        'keeps keyboard focus on the row after %s',
        async (action, installedBefore, nextAction) => {
          window.electronAPI.getLocalePacks.mockResolvedValueOnce([
            spanishPack,
            frenchPack(installedBefore),
          ]);
          await openWithLocaleHooks();
          const list = document.getElementById('language-packs-list');
          const button = list.querySelector(`[data-locale="fr"][data-locale-action="${action}"]`);
          button.focus();

          window.electronAPI.getLocalePacks.mockResolvedValueOnce([
            spanishPack,
            frenchPack(!installedBefore),
          ]);
          await list.onclick({ target: button });

          expect(button.isConnected).toBe(false);
          expect(document.activeElement.dataset.locale).toBe('fr');
          expect(document.activeElement.dataset.localeAction).toBe(nextAction);
        }
      );
    });

    test('an IPC rejection still displays a language pack error', async () => {
      window.electronAPI.getLocalePacks.mockRejectedValueOnce(new Error('IPC failed'));
      await settings.openSettings();
      await waitForLanguagePackRefresh();
      expect(document.getElementById('language-pack-status').textContent).toBe(
        'Unable to load language packs right now.'
      );
      expect(document.getElementById('language-packs-list').textContent).toBe('');
    });

    test('Start at login is written only when a supported checkbox changed', async () => {
      await settings.openSettings();
      await settings.saveSettings();
      expect(window.electronAPI.setLoginItemSettings).not.toHaveBeenCalled();

      await settings.openSettings();
      document.getElementById('start-with-windows').checked = true;
      await settings.saveSettings();
      expect(window.electronAPI.setLoginItemSettings).toHaveBeenCalledWith(true);
    });

    test('an isolated profile saves without touching or warning about Start at login', async () => {
      // What main reports for --user-data-dir / --isolated-profile runs.
      window.electronAPI.getLoginItemSettings.mockResolvedValueOnce({
        openAtLogin: false,
        supported: false,
      });
      await settings.openSettings();
      expect(document.getElementById('start-with-windows').disabled).toBe(true);

      await settings.saveSettings();

      expect(window.electronAPI.setLoginItemSettings).not.toHaveBeenCalled();
      expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
        'Failed to update Start at login setting',
        expect.anything(),
        expect.anything()
      );
    });

    test.each([
      [null, true],
      [{ accent: '#ff0000' }, false],
    ])(
      'Follow Omarchy theme is only offered where Omarchy is detected (%p)',
      async (desktopAppearance, hidden) => {
        document
          .querySelector('#settings-modal .modal-content')
          .insertAdjacentHTML(
            'afterbegin',
            '<div id="follow-omarchy-group"><input id="follow-omarchy" type="checkbox" /></div>'
          );
        state.CONFIG.desktopAppearance = desktopAppearance;
        await settings.openSettings();
        expect(document.getElementById('follow-omarchy-group').classList.contains('hidden')).toBe(
          hidden
        );
        expect(document.getElementById('follow-omarchy').disabled).toBe(hidden);
      }
    );

    test('saving unrelated settings preserves the placeholder token when the token field is blank', async () => {
      state.CONFIG.homeAssistant.token = 'YOUR_LONG_LIVED_ACCESS_TOKEN';
      state.CONFIG.tokenResetReason = 'decryption_failed';

      await settings.openSettings();

      expect(document.getElementById('ha-token').value).toBe('');

      document.getElementById('always-on-top').checked = false;
      await settings.saveSettings();

      expect(state.CONFIG.homeAssistant.token).toBe('YOUR_LONG_LIVED_ACCESS_TOKEN');
      expect(state.CONFIG.tokenResetReason).toBe('decryption_failed');
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          homeAssistant: expect.objectContaining({
            token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
          }),
        })
      );
    });

    test('entering a replacement token clears tokenResetReason during save', async () => {
      state.CONFIG.homeAssistant.token = 'YOUR_LONG_LIVED_ACCESS_TOKEN';
      state.CONFIG.tokenResetReason = 'decryption_failed';

      await settings.openSettings();

      document.getElementById('ha-token').value = 'replacement-token-789';
      await settings.saveSettings();

      expect(state.CONFIG.homeAssistant.token).toBe('replacement-token-789');
      expect(state.CONFIG.tokenResetReason).toBeUndefined();
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          homeAssistant: expect.objectContaining({
            token: 'replacement-token-789',
          }),
        })
      );
    });

    test('URL validation prevents invalid save', async () => {
      await settings.openSettings();

      // A scheme this app does not speak
      document.getElementById('ha-url').value = 'ftp://homeassistant.local:8123';

      await settings.saveSettings();

      // The message is under the field, not in a toast that is gone in seconds
      expect(fieldError('ha-url')).toBe('URL must start with http:// or https://');
      expect(mockDialogs.showToast).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.getElementById('ha-url'));

      // Verify config NOT updated
      expect(state.CONFIG.homeAssistant.url).toBe('http://homeassistant.local:8123'); // Original value
      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();

      // Verify modal still open
      const modal = document.getElementById('settings-modal');
      expect(modal.classList.contains('hidden')).toBe(false);
    });

    test('an address Test connection accepts is accepted by Save, as the server alone', async () => {
      // A bare host and port, an upper-case scheme and a pasted dashboard address all reach the
      // same server; Test and the setup wizard take them, so Save must too.
      for (const [typed, saved] of [
        ['homeassistant.local:8123', 'http://homeassistant.local:8123'],
        ['HTTP://ha.local:8123/', 'http://ha.local:8123'],
        ['https://ha.example.com/lovelace/0', 'https://ha.example.com'],
      ]) {
        window.electronAPI.updateConfig.mockClear();
        await settings.openSettings();
        document.getElementById('ha-url').value = typed;

        await settings.saveSettings();

        expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            homeAssistant: expect.objectContaining({ url: saved }),
          })
        );
        expect(state.CONFIG.homeAssistant.url).toBe(saved);
      }
    });

    test('a URL with no host names the problem under the field and clears it on typing', async () => {
      await settings.openSettings();
      const haUrl = document.getElementById('ha-url');
      haUrl.value = 'http://';

      await settings.saveSettings();

      expect(fieldError('ha-url')).toBe('Invalid URL: missing hostname');

      haUrl.value = 'http://ha.local';
      haUrl.dispatchEvent(new Event('input'));

      expect(document.querySelector('[data-field-error-for="ha-url"]')).toBeNull();
      expect(haUrl.hasAttribute('aria-invalid')).toBe(false);
      expect(haUrl.hasAttribute('aria-describedby')).toBe(false);
    });

    test('empty URL validation', async () => {
      await openSettingsWithCustomIconsExpanded();

      // Clear URL field
      document.getElementById('ha-url').value = '   ';

      await settings.saveSettings();

      expect(fieldError('ha-url')).toBe('Home Assistant URL cannot be empty');

      // Verify config NOT updated
      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
    });

    test('late validation failure leaves live config and OS settings unchanged', async () => {
      await settings.openSettings();

      const originalConfig = JSON.parse(JSON.stringify(state.CONFIG));
      document.getElementById('ha-url').value = 'https://new-ha.example.com';
      document.getElementById('always-on-top').checked = false;
      document.getElementById('hide-on-blur').checked = true;
      document.getElementById('start-with-windows').checked = true;
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '';

      await settings.saveSettings();

      expect(state.CONFIG).toEqual(originalConfig);
      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      expect(window.electronAPI.setLoginItemSettings).not.toHaveBeenCalled();
      expect(window.electronAPI.setOpacity).not.toHaveBeenCalled();
      expect(fieldError('profile-sync-folder-path')).toBe(
        'Choose a sync folder before enabling profile sync.'
      );
    });

    test('persistence failure does not publish the staged config or apply side effects', async () => {
      await settings.openSettings();

      const originalConfig = JSON.parse(JSON.stringify(state.CONFIG));
      document.getElementById('ha-url').value = 'https://new-ha.example.com';
      document.getElementById('always-on-top').checked = false;
      document.getElementById('hide-on-blur').checked = true;
      document.getElementById('start-with-windows').checked = true;
      window.electronAPI.updateConfig.mockRejectedValueOnce(new Error('disk unavailable'));

      await settings.saveSettings();

      expect(state.CONFIG).toEqual(originalConfig);
      expect(window.electronAPI.setLoginItemSettings).not.toHaveBeenCalled();
      expect(window.electronAPI.setOpacity).not.toHaveBeenCalled();
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Settings could not be saved. No configuration changes were applied.',
        'error',
        4000
      );
      expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
    });

    test('opacity conversion and application', async () => {
      await openSettingsWithCustomIconsExpanded();

      // Set opacity slider to specific values and verify conversion
      const testCases = [
        { slider: 1, expected: 0.5 }, // Minimum
        { slider: 50, expected: 0.747 }, // Middle
        { slider: 100, expected: 1.0 }, // Maximum
      ];

      for (const testCase of testCases) {
        jest.clearAllMocks();

        document.getElementById('opacity-slider').value = testCase.slider.toString();

        await settings.saveSettings();

        expect(state.CONFIG.opacity).toBeCloseTo(testCase.expected, 2);
        expect(window.electronAPI.setOpacity).toHaveBeenCalledWith(
          expect.closeTo(testCase.expected, 2)
        );
      }
    });

    test('locks the weather effects control when frosted glass is off, and says they are paused', async () => {
      state.CONFIG.frostedGlass = false;
      state.CONFIG.ui.weatherEffectsEnabled = true;

      await settings.openSettings();

      const weatherEffects = document.getElementById('weather-effects-enabled');
      const warning = document.getElementById('weather-effects-warning');
      // The choice is held back, not turned off
      expect(weatherEffects.checked).toBe(true);
      expect(weatherEffects.disabled).toBe(true);
      expect(warning.classList.contains('hidden')).toBe(false);
      expect(warning.textContent).toBe(
        'Subtle weather effects need Frosted glass, so they are paused.'
      );
    });

    test('asks for glass first when the effects were never on', async () => {
      state.CONFIG.frostedGlass = false;
      state.CONFIG.ui.weatherEffectsEnabled = false;

      await settings.openSettings();

      expect(document.getElementById('weather-effects-warning').textContent).toBe(
        'Turn on Frosted glass background before enabling subtle weather effects.'
      );
    });

    test('turning frosted glass off and on again keeps the weather effects choice', async () => {
      state.CONFIG.frostedGlass = true;
      state.CONFIG.ui.weatherEffectsEnabled = true;
      await settings.openSettings();
      const glass = document.getElementById('frosted-glass');
      const weatherEffects = document.getElementById('weather-effects-enabled');
      expect(weatherEffects.checked).toBe(true);

      glass.checked = false;
      settings.syncWeatherEffectsAvailability({ showWarning: true });

      expect(weatherEffects.checked).toBe(true);
      expect(weatherEffects.disabled).toBe(true);
      // The toast says the effects are paused, not to turn on the glass that was just turned off
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Subtle weather effects need Frosted glass, so they are paused.',
        'warning',
        expect.any(Number)
      );
      // The override beneath it goes with the effects
      expect(document.getElementById('weather-override-group').style.display).toBe('none');

      glass.checked = true;
      settings.syncWeatherEffectsAvailability({ showWarning: true });

      expect(weatherEffects.checked).toBe(true);
      expect(weatherEffects.disabled).toBe(false);
      expect(document.getElementById('weather-override-group').style.display).toBe('');
    });

    test('saves the weather effects choice while frosted glass is off, so it returns with the glass', async () => {
      await settings.openSettings();

      document.getElementById('frosted-glass').checked = false;
      document.getElementById('weather-effects-enabled').checked = true;

      await settings.saveSettings();

      expect(state.CONFIG.frostedGlass).toBe(false);
      expect(state.CONFIG.ui.weatherEffectsEnabled).toBe(true);
    });

    test('allows weather effects when frosted glass is enabled', async () => {
      state.CONFIG.frostedGlass = true;

      await settings.openSettings();

      document.getElementById('frosted-glass').checked = true;
      document.getElementById('weather-effects-enabled').checked = true;

      await settings.saveSettings();

      expect(state.CONFIG.frostedGlass).toBe(true);
      expect(state.CONFIG.ui.weatherEffectsEnabled).toBe(true);
    });
  });

  describe('Frosted glass on Windows without acrylic', () => {
    const unavailable = { nativeGlassSupported: false };

    beforeEach(() => {
      state.CONFIG.desktopCapabilities = unavailable;
      state.CONFIG.frostedGlass = true;
      state.CONFIG.ui.weatherEffectsEnabled = true;
    });

    test('shows the control off and locked with the reason', async () => {
      await settings.openSettings();

      expect(mockUiUtils.isFrostedGlassAvailable).toHaveBeenCalledWith(state.CONFIG);

      const frostedGlass = document.getElementById('frosted-glass');
      const warning = document.getElementById('frosted-glass-warning');
      expect(frostedGlass.checked).toBe(false);
      expect(frostedGlass.disabled).toBe(true);
      expect(frostedGlass.title).toBe('Needs Windows 11 version 22H2 or later.');
      expect(warning.classList.contains('hidden')).toBe(false);
      expect(warning.textContent).toBe('Needs Windows 11 version 22H2 or later.');
    });

    test('explains weather effects with the same reason rather than asking for glass', async () => {
      await settings.openSettings();

      const weatherEffects = document.getElementById('weather-effects-enabled');
      const warning = document.getElementById('weather-effects-warning');
      expect(weatherEffects.checked).toBe(false);
      expect(weatherEffects.disabled).toBe(true);
      expect(warning.classList.contains('hidden')).toBe(false);
      expect(warning.textContent).toBe('Needs Windows 11 version 22H2 or later.');
    });

    test('keeps the saved choices when Settings is saved, so an upgrade brings them back', async () => {
      await settings.openSettings();

      await settings.saveSettings();

      expect(state.CONFIG.frostedGlass).toBe(true);
      expect(state.CONFIG.ui.weatherEffectsEnabled).toBe(true);
    });

    test('previews and restores effects with the capabilities, so the solid panel is drawn', async () => {
      await settings.openSettings();
      mockUiUtils.applyWindowEffects.mockClear();

      settings.previewWindowEffects();
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockUiUtils.applyWindowEffects).toHaveBeenCalledWith(
        expect.objectContaining({ frostedGlass: false, desktopCapabilities: unavailable })
      );

      mockUiUtils.applyWindowEffects.mockClear();
      settings.closeSettings();

      expect(mockUiUtils.applyWindowEffects).toHaveBeenCalledWith(
        expect.objectContaining({ frostedGlass: true, desktopCapabilities: unavailable })
      );
    });

    test('leaves the control usable where the window can draw frosted glass', async () => {
      state.CONFIG.desktopCapabilities = { nativeGlassSupported: true };

      await settings.openSettings();

      const frostedGlass = document.getElementById('frosted-glass');
      expect(frostedGlass.checked).toBe(true);
      expect(frostedGlass.disabled).toBe(false);
      expect(frostedGlass.title).toBe('');
      expect(document.getElementById('frosted-glass-warning').classList.contains('hidden')).toBe(
        true
      );
    });
  });

  describe('Custom entity icons', () => {
    test('should apply icon changes as draft state until main Save', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      const applyBtn = document.querySelector('[data-custom-icon-apply="light.living_room"]');
      expect(iconInput).toBeTruthy();
      expect(applyBtn).toBeTruthy();

      // Act
      iconInput.value = '🔥';
      applyBtn.click();

      // Assert
      const refreshedApplyBtn = document.querySelector(
        '[data-custom-icon-apply="light.living_room"]'
      );
      const row = refreshedApplyBtn.closest('.custom-entity-icon-item');
      const preview = row.querySelector('.custom-entity-icon-preview');
      const actionBadge = row.querySelector('.custom-entity-icon-action-badge');
      expect(preview.textContent).toBe('🔥');
      expect(actionBadge.textContent).toContain('Applied (unsaved)');
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Icon applied'),
        'success',
        expect.any(Number)
      );
      expect(state.CONFIG.customEntityIcons).toEqual({});
      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
    });

    test('should show the first icons and ask for a query to narrow the rest', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const chooseBtn = document.querySelector(
        '[data-custom-icon-picker-toggle="light.living_room"]'
      );
      expect(chooseBtn).toBeTruthy();

      // Act
      chooseBtn.click();

      // Assert: nearly four thousand buttons are slow to build and a mile to scroll
      const picker = document.querySelector('[data-custom-icon-picker="light.living_room"]');
      const allChoices = picker.querySelectorAll('.custom-entity-icon-choice');
      expect(allChoices).toHaveLength(120);
      const summary = picker.querySelector('.custom-entity-icon-picker-meta');
      // Skin tones, joined people and flags stay out of the list that opens, but not out of search
      expect(summary.textContent).toMatch(
        /^Showing the first 120 of 1,\d{3} icons\. Type to narrow them\.$/
      );
      // The count is announced as it narrows.
      expect(summary.getAttribute('aria-live')).toBe('polite');
    });

    test('should make the icon grid one Tab stop that the arrow keys move through', async () => {
      await openSettingsWithCustomIconsExpanded();
      await catalogLoaded();
      const grid = document.querySelector('.custom-entity-icon-picker-grid');
      const choices = [...grid.querySelectorAll('.custom-entity-icon-choice')];

      // A listbox needs option children; these are buttons in a group.
      expect(grid.getAttribute('role')).toBe('group');
      expect(choices.filter((choice) => choice.tabIndex === 0)).toEqual([choices[0]]);

      choices[0].focus();
      expect(press(choices[0], 'ArrowRight').defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(choices[1]);
      expect(choices.filter((choice) => choice.tabIndex === 0)).toEqual([choices[1]]);
      press(choices[1], 'End');
      expect(document.activeElement).toBe(choices.at(-1));
      press(choices.at(-1), 'Home');
      expect(document.activeElement).toBe(choices[0]);
      press(choices[0], 'ArrowLeft');
      expect(document.activeElement).toBe(choices[0]);

      // Simulate the shorter rows of a narrow picker. The vertical step follows its actual width.
      choices.forEach((choice, index) => {
        Object.defineProperty(choice, 'offsetTop', { value: Math.floor(index / 5) * 44 });
      });
      press(choices[0], 'ArrowDown');
      expect(document.activeElement).toBe(choices[5]);
      press(choices[5], 'ArrowUp');
      expect(document.activeElement).toBe(choices[0]);
      grid.style.direction = 'rtl';
      press(choices[0], 'ArrowLeft');
      expect(document.activeElement).toBe(choices[1]);
      expect(choices.filter((choice) => choice.tabIndex === 0)).toEqual([choices[1]]);
    });

    test('should not open the picker just because its field was focused', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      expect(iconInput).toBeTruthy();

      // Act: tabbing down the list used to open a four-thousand-button grid on every row
      iconInput.focus();
      iconInput.dispatchEvent(new Event('focusin', { bubbles: true }));

      // Assert
      expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeNull();
    });

    test('should not apply the icon on the Enter that commits an input method candidate', async () => {
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      iconInput.focus();
      iconInput.value = '星';

      for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
        const enter = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
          ...init,
        });
        iconInput.dispatchEvent(enter);
        expect(enter.defaultPrevented).toBe(false);
      }

      // Still being typed: nothing was applied or reset.
      expect(iconInput.value).toBe('星');
      const applied = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      iconInput.dispatchEvent(applied);
      expect(applied.defaultPrevented).toBe(true);
    });

    test('should open the picker when a query is typed, and close it with Escape without leaving Settings', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      iconInput.focus();
      iconInput.value = 'star';
      iconInput.dispatchEvent(new Event('input', { bubbles: true }));
      expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeTruthy();
      const pageEscape = jest.fn();
      document.addEventListener('keydown', pageEscape);

      // Act
      const escape = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.querySelector('[data-custom-icon-input="light.living_room"]').dispatchEvent(escape);

      // Assert: the grid closes, Settings and its unsaved edits stay, focus stays in the field
      expect(escape.defaultPrevented).toBe(true);
      expect(pageEscape).not.toHaveBeenCalled();
      document.removeEventListener('keydown', pageEscape);
      expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeNull();
      expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
      expect(document.activeElement).toBe(
        document.querySelector('[data-custom-icon-input="light.living_room"]')
      );
    });

    test('should close picker when focus leaves the icon input row', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      const saveBtn = document.getElementById('save-settings');
      expect(iconInput).toBeTruthy();
      expect(saveBtn).toBeTruthy();
      document.querySelector('[data-custom-icon-picker-toggle="light.living_room"]').click();
      expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeTruthy();

      jest.useFakeTimers();
      try {
        // Act
        document
          .querySelector('[data-custom-icon-input="light.living_room"]')
          .dispatchEvent(new Event('focusout', { bubbles: true }));
        saveBtn.focus();
        jest.runOnlyPendingTimers();

        // Assert
        expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeFalsy();
      } finally {
        jest.useRealTimers();
      }
    });

    test('should use row input as icon search for picker selection', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      expect(iconInput).toBeTruthy();
      // Keywords and pasted emoji are not words to spellcheck or capitalize.
      expect(iconInput.spellcheck).toBe(false);
      expect(iconInput.getAttribute('autocapitalize')).toBe('off');

      // Act
      iconInput.value = 'timer';
      iconInput.dispatchEvent(new Event('input', { bubbles: true }));
      const picker = document.querySelector('[data-custom-icon-picker="light.living_room"]');
      expect(picker).toBeTruthy();
      const iconChoiceBtn = document.querySelector(
        '[data-custom-icon-choice="⏲️"][data-custom-icon-choice-entity="light.living_room"]'
      );
      expect(iconChoiceBtn).toBeTruthy();
      iconChoiceBtn.click();

      // Assert
      const refreshedApplyBtn = document.querySelector(
        '[data-custom-icon-apply="light.living_room"]'
      );
      const row = refreshedApplyBtn.closest('.custom-entity-icon-item');
      const preview = row.querySelector('.custom-entity-icon-preview');
      expect(preview.textContent).toBe('⏲️');
      expect(state.CONFIG.customEntityIcons).toEqual({});
    });

    describe('searching by word', () => {
      // The catalog is imported on first use, so wait for the picker to stop saying it is loading.
      const type = async (query) => {
        const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
        iconInput.value = query;
        iconInput.dispatchEvent(new Event('input', { bubbles: true }));
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const picker = document.querySelector('[data-custom-icon-picker="light.living_room"]');
          if (picker && !picker.textContent.includes('Loading icon catalog')) return picker;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error('The icon catalog did not load.');
      };
      const search = async (query) => {
        await openSettingsWithCustomIconsExpanded();
        return type(query);
      };

      test('says one match is one icon, not one of the whole catalogue', async () => {
        // "Showing 1 of 3,946 icons for “bulb”" read as 3,946 icons matching, and German put the
        // plural verb beside the one icon ("1 von 3.946 Symbolen ... werden angezeigt").
        const picker = await search('bulb');
        expect(picker.querySelectorAll('.custom-entity-icon-choice')).toHaveLength(1);
        expect(picker.querySelector('.custom-entity-icon-picker-meta').textContent).toBe(
          '1 icon matches “bulb”.'
        );
      });

      test('says so in one line, with something to try, and lists no icons', async () => {
        const picker = await search('zzzzqq');
        expect(picker.querySelectorAll('.custom-entity-icon-choice')).toHaveLength(0);
        // The count is not repeated above a second "nothing found" line.
        expect(picker.querySelector('.custom-entity-icon-picker-meta')).toBeNull();
        expect(picker.querySelector('.custom-entity-icon-picker-empty').textContent).toBe(
          'No icons match “zzzzqq”. Try a simpler word, or paste an emoji.'
        );
      });

      test('does not list every icon for a word it has no letters to search by', async () => {
        // The old ASCII-only filter dropped all of a Chinese or Arabic query and showed everything.
        await openSettingsWithCustomIconsExpanded();
        for (const query of ['客厅', 'غرفة', 'Küche']) {
          const picker = await type(query);
          expect(picker.querySelectorAll('.custom-entity-icon-choice')).toHaveLength(0);
          expect(picker.querySelector('.custom-entity-icon-picker-empty')).toBeTruthy();
        }
      });

      test.each([
        ['1f600', '😀', 1],
        ['U+1F600', '😀', 1],
        // Every heart sequence holds U+2764 as well.
        ['2764', '❤️', 120],
      ])('finds an emoji by its code point, "%s"', async (query, icon, most) => {
        const found = [...(await search(query)).querySelectorAll('.custom-entity-icon-choice')].map(
          (button) => button.dataset.customIconChoice
        );
        expect(found).toContain(icon);
        expect(found.length).toBeLessThanOrEqual(most);
      });

      test('does not take a lone digit for a code point that is in every emoji', async () => {
        const picker = await search('1');
        expect(
          picker.querySelector('.custom-entity-icon-picker-meta')?.textContent || ''
        ).not.toMatch(/first 120/);
      });

      test('finds a pasted emoji by the emoji itself', async () => {
        const picker = await search('🌲');
        const found = [...picker.querySelectorAll('.custom-entity-icon-choice')].map(
          (button) => button.dataset.customIconChoice
        );
        expect(found).toContain('🌲');
        expect(found.length).toBeLessThan(10);
      });

      test('does not match a word to an icon whose keyword is merely inside it', async () => {
        // "offline" found the cross mark and "synchronize" the check mark, through a keyword that was
        // a piece of the query. A query with no keyword of its own finds nothing.
        await openSettingsWithCustomIconsExpanded();
        for (const query of ['offline', 'synchronize']) {
          const picker = await type(query);
          expect(picker.querySelectorAll('.custom-entity-icon-choice')).toHaveLength(0);
        }
      });

      test.each([
        ['tv', '📺'],
        ['television', '📺'],
        ['car', '🚗'],
        ['garage', '🚗'],
        ['garage', '🏠'],
        ['dog', '🐶'],
        ['dogs', '🐶'],
        ['cat', '🐱'],
        ['thermostat', '🌡️'],
        ['washer', '🧺'],
        ['washing machine', '🧺'],
        ['fridge', '🧊'],
        ['router', '🛜'],
        ['doorbell', '🔔'],
        ['speaker', '🔊'],
        // Accents fold away, composed or not, like in every other search.
        ['ca\u0301r', '🚗'],
      ])('finds an icon for the device word "%s"', async (query, icon) => {
        const picker = await search(query);
        const found = [...picker.querySelectorAll('.custom-entity-icon-choice')].map(
          (button) => button.dataset.customIconChoice
        );
        expect(found).toContain(icon);
        // A word narrows the catalog to a handful of icons, not a scrollable page of them.
        expect(found.length).toBeLessThan(40);
        expect(picker.querySelector('.custom-entity-icon-picker-empty')).toBeNull();
      });

      // The words written into settings.js cover a few hundred icons, in English. Every other emoji,
      // and every other language, is found by the names Unicode CLDR gives it.
      const choicesOf = (picker) =>
        [...picker.querySelectorAll('.custom-entity-icon-choice')].map(
          (button) => button.dataset.customIconChoice
        );
      // Settings watches <html lang> and redraws itself in the new language. The watcher runs a
      // moment after the change, so each change is let settle before going on.
      const setLanguage = async (activeLocale) => {
        require('../../src/i18n.js').setLocaleBootstrap({ activeLocale, messages: {} });
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      const inLanguage = async (activeLocale, run) => {
        await setLanguage(activeLocale);
        try {
          await openSettingsWithCustomIconsExpanded();
          await run();
        } finally {
          await setLanguage('en');
        }
      };

      test.each([
        ['de', 'Lampe', '💡'],
        ['de', 'Glühbirne', '💡'],
        ['de', 'Fernseher', '📺'],
        ['fr', 'ampoule', '💡'],
        ['es', 'bombilla', '💡'],
        ['ar', 'مصباح', '💡'],
        ['hi', 'बल्ब', '💡'],
        ['zh', '灯泡', '💡'],
        ['zh', '灯', '💡'],
        // English words keep working whatever the interface's language.
        ['de', 'lamp', '💡'],
      ])('in %s, finds an icon by the word "%s"', async (locale, query, icon) => {
        await inLanguage(locale, async () => {
          const found = choicesOf(await type(query));
          expect(found).toContain(icon);
          expect(found.length).toBeLessThan(40);
        });
      });

      test('names each icon in the interface language', async () => {
        await inLanguage('de', async () => {
          const bulb = (await type('Lampe')).querySelector('[data-custom-icon-choice="💡"]');
          expect(bulb.getAttribute('aria-label')).toBe('Glühbirne (💡)');
          expect(bulb.title).toBe('Glühbirne');
        });
      });

      test.each([
        ['grinning', '😀'],
        ['germany', '🇩🇪'],
        ['firefighter', '🧑‍🚒'],
        ['heart eyes', '😍'],
      ])('finds an emoji outside the hand-picked ones by its name, "%s"', async (query, icon) => {
        const found = choicesOf(await search(query));
        expect(found).toContain(icon);
        expect(found.length).toBeLessThan(40);
      });

      test('puts a whole-word match before a word that only starts the same', async () => {
        // "car" once found "card", "carrot" and "cartwheel" as well, in catalog order.
        const found = choicesOf(await search('car'));
        expect(found).toEqual(expect.arrayContaining(['🚗', '🚓', '🏎️']));
        expect(found).not.toContain('🃏');
        expect(found).not.toContain('🥕');
      });

      test('lists skin-tone variants only when the tone is asked for', async () => {
        await openSettingsWithCustomIconsExpanded();
        const plain = choicesOf(await type('thumbs up'));
        expect(plain).toContain('👍');
        expect(plain.some((icon) => /[\u{1F3FB}-\u{1F3FF}]/u.test(icon))).toBe(false);

        const toned = choicesOf(await type('thumbs up medium'));
        expect(toned).toContain('👍🏽');
        expect(toned).not.toContain('👍');
        const label = document
          .querySelector('[data-custom-icon-choice="👍🏽"]')
          .getAttribute('aria-label');
        expect(label).toBe('thumbs up: medium skin tone (👍🏽)');
      });

      test('searches in the new language after the interface changes language', async () => {
        await inLanguage('fr', async () => {
          expect(choicesOf(await type('ampoule'))).toContain('💡');
          rowInput().focus();
          rowInput().setSelectionRange(1, 4, 'backward');
          await setLanguage('es');
          expect(document.querySelector('[data-custom-icon-picker]')).toBeTruthy();
          expect(document.activeElement).toBe(rowInput());
          expect(rowInput().value).toBe('ampoule');
          expect(rowInput().selectionStart).toBe(1);
          expect(rowInput().selectionEnd).toBe(4);
          expect(rowInput().selectionDirection).toBe('backward');
          expect(choicesOf(await type('bombilla'))).toContain('💡');
          expect(choicesOf(await type('ampoule'))).not.toContain('💡');
        });
      });

      test('keeps the English names when the German ones fail, and asks for them again', async () => {
        // A fresh copy of the module, so no earlier test has loaded (and cached) the names. The
        // German chunk fails the first time it is asked for, as a chunk can, and loads after that.
        let germanLoads = 0;
        let isolated;
        let isolatedI18n;
        jest.isolateModules(() => {
          jest.doMock('../../emoji-names/de.json', () => {
            germanLoads += 1;
            if (germanLoads === 1) throw new Error('chunk failed to load');
            return jest.requireActual('../../emoji-names/de.json');
          });
          isolated = require('../../src/settings.js');
          isolatedI18n = require('../../src/i18n.js');
          const isolatedState = require('../../src/state.js').default;
          isolatedState.setConfig(state.CONFIG);
          isolatedState.setStates(state.STATES);
        });
        isolatedI18n.setLocaleBootstrap({ activeLocale: 'de', messages: {} });
        await new Promise((resolve) => setTimeout(resolve, 0));
        try {
          await isolated.openSettings();
          const toggle = document.getElementById('custom-entity-icons-toggle');
          if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
          // The German names are missing, but the English ones loaded beside them still find an
          // emoji outside the hand-picked ones.
          expect(choicesOf(await type('Glühbirne'))).not.toContain('💡');
          expect(choicesOf(await type('grinning'))).toContain('😀');

          // The next picker asks for the German names again, and shows what they find.
          document.querySelector('[data-custom-icon-input="light.living_room"]').value =
            'Glühbirne';
          document.querySelector('[data-custom-icon-picker-toggle="light.living_room"]').click();
          for (let attempt = 0; attempt < 100; attempt += 1) {
            const picker = document.querySelector('[data-custom-icon-picker="light.living_room"]');
            if (choicesOf(picker).includes('💡')) break;
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          expect(
            choicesOf(document.querySelector('[data-custom-icon-picker="light.living_room"]'))
          ).toContain('💡');
          expect(germanLoads).toBe(2);
        } finally {
          isolated.closeSettings();
          jest.dontMock('../../emoji-names/de.json');
          isolatedI18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      });
    });

    test('should match natural language keywords like tree', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      expect(iconInput).toBeTruthy();

      // Act
      iconInput.value = 'tree';
      iconInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      const treeChoice = document.querySelector(
        '[data-custom-icon-choice="🌲"][data-custom-icon-choice-entity="light.living_room"]'
      );
      expect(treeChoice).toBeTruthy();
    });

    test('should match animal keywords like rat and mouse', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      expect(iconInput).toBeTruthy();

      // Act
      iconInput.value = 'rat';
      iconInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      const ratChoice = document.querySelector(
        '[data-custom-icon-choice="🐀"][data-custom-icon-choice-entity="light.living_room"]'
      );
      expect(ratChoice).toBeTruthy();
      const ratSummary = document.querySelector(
        '[data-custom-icon-picker="light.living_room"] .custom-entity-icon-picker-meta'
      );
      expect(ratSummary).toBeTruthy();
      // The line counts the matches, which are all on screen, not the whole catalogue.
      const [, ratCount] = ratSummary.textContent.match(/^(\d+) icons match “rat”\.$/) || [];
      expect(Number(ratCount)).toBe(
        document.querySelectorAll(
          '[data-custom-icon-picker="light.living_room"] .custom-entity-icon-choice'
        ).length
      );

      // Act
      iconInput.value = 'mouse';
      iconInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      const mouseChoice = document.querySelector(
        '[data-custom-icon-choice="🐭"][data-custom-icon-choice-entity="light.living_room"]'
      );
      expect(mouseChoice).toBeTruthy();
    });

    test('should match related category terms like mice to mouse icons', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      expect(iconInput).toBeTruthy();

      // Act
      iconInput.value = 'mice';
      iconInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      const mouseChoice = document.querySelector(
        '[data-custom-icon-choice="🐭"][data-custom-icon-choice-entity="light.living_room"]'
      );
      expect(mouseChoice).toBeTruthy();
    });

    test('should allow choosing icons from picker instead of manual typing', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const chooseBtn = document.querySelector(
        '[data-custom-icon-picker-toggle="light.living_room"]'
      );
      expect(chooseBtn).toBeTruthy();

      // Act
      chooseBtn.click();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      iconInput.value = 'star';
      iconInput.dispatchEvent(new Event('input', { bubbles: true }));
      const iconChoiceBtn = document.querySelector(
        '[data-custom-icon-choice="⭐"][data-custom-icon-choice-entity="light.living_room"]'
      );
      expect(iconChoiceBtn).toBeTruthy();
      iconChoiceBtn.click();

      // Assert
      const refreshedApplyBtn = document.querySelector(
        '[data-custom-icon-apply="light.living_room"]'
      );
      const row = refreshedApplyBtn.closest('.custom-entity-icon-item');
      const preview = row.querySelector('.custom-entity-icon-preview');
      expect(preview.textContent).toBe('⭐');
      expect(state.CONFIG.customEntityIcons).toEqual({});
      // The grid closed with the choice, and the keyboard goes on from the row's field.
      expect(document.activeElement).toBe(
        document.querySelector('[data-custom-icon-input="light.living_room"]')
      );
    });

    test('should reject invalid icon values that are not a single grapheme', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded();
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      const applyBtn = document.querySelector('[data-custom-icon-apply="light.living_room"]');
      expect(iconInput).toBeTruthy();
      expect(applyBtn).toBeTruthy();

      // Act
      iconInput.value = 'AB';
      applyBtn.click();

      // Assert
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('a single emoji'),
        'error',
        expect.any(Number)
      );
      const refreshedApplyBtn = document.querySelector(
        '[data-custom-icon-apply="light.living_room"]'
      );
      const row = refreshedApplyBtn.closest('.custom-entity-icon-item');
      const preview = row.querySelector('.custom-entity-icon-preview');
      // No custom icon was applied, so the preview shows the tile's default line icon.
      expect(preview.textContent).toBe('');
      expect(preview.querySelector('svg.entity-line-icon').dataset.icon).toBe('lightbulb');
    });

    test('saving Settings preserves icons restored from dashboard history', async () => {
      const { rememberDashboard } = require('../../src/dashboard-history.js');
      const { showDashboardHistory } = require('../../src/dashboard-tools.js');
      localStorage.clear();
      state.CONFIG.customEntityIcons = { 'light.living_room': '🔥' };
      const restoredIcons = { 'light.living_room': '⭐' };
      rememberDashboard({ ...state.CONFIG, customEntityIcons: restoredIcons }, state.CONFIG);
      await openSettingsWithCustomIconsExpanded();
      mockUI.restoreDashboard.mockImplementationOnce(async (layout) => {
        state.setConfig({ ...state.CONFIG, ...layout });
      });
      showDashboardHistory();
      await document.querySelector('.dashboard-restore-entry').onclick();
      expect(document.querySelector('[data-custom-icon-input="light.living_room"]').value).toBe(
        '⭐'
      );
      await settings.saveSettings();
      expect(state.CONFIG.customEntityIcons).toEqual(restoredIcons);
      localStorage.clear();
    });

    test('should persist custom entity icons on main Save and re-render active tab', async () => {
      // Arrange
      await openSettingsWithCustomIconsExpanded({
        initUpdateUI: jest.fn(),
        renderActiveTab: mockUI.renderActiveTab,
        updateMediaTile: mockUI.updateMediaTile,
        renderPrimaryCards: mockUI.renderPrimaryCards,
      });
      const iconInput = document.querySelector('[data-custom-icon-input="light.living_room"]');
      const applyBtn = document.querySelector('[data-custom-icon-apply="light.living_room"]');
      expect(iconInput).toBeTruthy();
      expect(applyBtn).toBeTruthy();
      iconInput.value = '🔥';
      applyBtn.click();

      // Act
      await settings.saveSettings();

      // Assert
      expect(state.CONFIG.customEntityIcons).toEqual(
        expect.objectContaining({
          'light.living_room': '🔥',
        })
      );
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          customEntityIcons: expect.objectContaining({
            'light.living_room': '🔥',
          }),
        })
      );
      expect(mockUI.renderActiveTab).toHaveBeenCalled();
    });

    test('should support per-entity reset and reset-all actions', async () => {
      // Arrange
      state.CONFIG.customEntityIcons = {
        'light.living_room': '🔥',
        'switch.bedroom': '⚡',
      };
      await openSettingsWithCustomIconsExpanded();
      const resetSingleBtn = document.querySelector('[data-custom-icon-reset="light.living_room"]');
      const resetAllBtn = document.getElementById('custom-entity-icons-reset-all');
      expect(resetSingleBtn).toBeTruthy();
      expect(resetAllBtn).toBeTruthy();

      // Act
      resetSingleBtn.click();

      // Assert
      const roomInputAfterReset = document.querySelector(
        '[data-custom-icon-input="light.living_room"]'
      );
      const summaryAfterSingleReset = document.getElementById('custom-entity-icons-summary');
      expect(roomInputAfterReset.value).toBe('');
      expect(summaryAfterSingleReset.textContent).toContain('1 custom icon');

      // Act
      resetAllBtn.click();
      await flushMicrotasks();

      // Assert
      expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
        'Reset all custom icons',
        expect.stringContaining('Remove every custom icon'),
        expect.objectContaining({ confirmText: 'Reset', confirmClass: 'btn-danger' })
      );
      const summaryAfterResetAll = document.getElementById('custom-entity-icons-summary');
      expect(summaryAfterResetAll.textContent).toContain('No custom icons configured');
    });

    describe('in a large home', () => {
      const manyEntities = (count = 121) =>
        Object.fromEntries(
          Array.from({ length: count }, (_, index) => {
            const entity_id = `sensor.test_${String(index).padStart(3, '0')}`;
            return [
              entity_id,
              {
                entity_id,
                state: '1',
                attributes: { friendly_name: `Test ${String(index).padStart(3, '0')}` },
              },
            ];
          })
        );
      const iconList = () => document.getElementById('custom-entity-icons-list');
      const pagerButton = (key) => iconList().querySelector(`[data-primary-page="${key}"]`);
      const firstRowEntity = () =>
        iconList().querySelector('[data-custom-icon-input]').dataset.customIconInput;

      test('keeps the keyboard on the pager button when a page of icons is turned', async () => {
        state.setStates(manyEntities());
        await openSettingsWithCustomIconsExpanded();
        expect(iconList().querySelectorAll('.custom-entity-icon-item')).toHaveLength(50);
        expect(iconList().querySelector('[role="status"]').textContent).toBe('Page 1 / 3');

        // jsdom does not lay out, so give the list a scroll position it keeps.
        let scrollTop = 0;
        Object.defineProperty(iconList(), 'scrollTop', {
          configurable: true,
          get: () => scrollTop,
          set: (value) => {
            scrollTop = value;
          },
        });

        try {
          const next = pagerButton('next');
          next.focus();
          scrollTop = 700;
          next.click();

          // The page was rebuilt, so the button that was pressed is gone; its replacement has focus.
          expect(next.isConnected).toBe(false);
          expect(document.activeElement).toBe(pagerButton('next'));
          expect(iconList().contains(document.activeElement)).toBe(true);
          expect(iconList().querySelector('[role="status"]').textContent).toBe('Page 2 / 3');
          expect(firstRowEntity()).toBe('sensor.test_050');
          // A new page starts at its first row.
          expect(iconList().scrollTop).toBe(0);

          pagerButton('previous').focus();
          pagerButton('previous').click();
          expect(document.activeElement).toBe(pagerButton('previous'));
          expect(iconList().querySelector('[role="status"]').textContent).toBe('Page 1 / 3');
          expect(firstRowEntity()).toBe('sensor.test_000');

          // Next, Next, then Next again on the last page: the button that cannot go on still has focus.
          pagerButton('next').focus();
          pagerButton('next').click();
          pagerButton('next').click();
          expect(iconList().querySelector('[role="status"]').textContent).toBe('Page 3 / 3');
          expect(pagerButton('next').getAttribute('aria-disabled')).toBe('true');
          expect(document.activeElement).toBe(pagerButton('next'));
          pagerButton('next').click();
          expect(iconList().querySelector('[role="status"]').textContent).toBe('Page 3 / 3');
          expect(document.activeElement).toBe(pagerButton('next'));
        } finally {
          settings.closeSettings();
        }
      });

      test('does not take the keyboard when the page is turned from outside the list', async () => {
        state.setStates(manyEntities());
        await openSettingsWithCustomIconsExpanded();
        const search = document.getElementById('custom-entity-icons-search');
        search.focus();

        pagerButton('next').click();

        expect(iconList().querySelector('[role="status"]').textContent).toBe('Page 2 / 3');
        expect(document.activeElement).toBe(search);
        settings.closeSettings();
      });

      test('starts a new icon search at the top of the list', async () => {
        state.setStates(manyEntities());
        await openSettingsWithCustomIconsExpanded();
        let scrollTop = 0;
        Object.defineProperty(iconList(), 'scrollTop', {
          configurable: true,
          get: () => scrollTop,
          set: (value) => {
            scrollTop = value;
          },
        });
        jest.useFakeTimers();
        try {
          scrollTop = 900;
          const search = document.getElementById('custom-entity-icons-search');
          search.value = 'Test 0';
          search.dispatchEvent(new Event('input'));
          jest.advanceTimersByTime(150);

          expect(iconList().querySelectorAll('.custom-entity-icon-item')).toHaveLength(50);
          expect(iconList().scrollTop).toBe(0);
        } finally {
          settings.closeSettings();
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      });
    });

    describe('when the open picker closes because focus moved on', () => {
      const openPickerThenMoveFocusTo = (selector) => {
        const target = document.querySelector(selector);
        rowInput('light.living_room').focus();
        document.querySelector('[data-custom-icon-picker-toggle="light.living_room"]').click();
        expect(
          document.querySelector('[data-custom-icon-picker="light.living_room"]')
        ).toBeTruthy();
        jest.useFakeTimers();
        try {
          target.focus();
          jest.runOnlyPendingTimers();
        } finally {
          jest.useRealTimers();
        }
        expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeFalsy();
        return target;
      };

      test('leaves the keyboard on the next row’s button without replacing it', async () => {
        state.CONFIG.customEntityIcons = { 'switch.bedroom': '⚡' };
        await openSettingsWithCustomIconsExpanded();

        const reset = openPickerThenMoveFocusTo('[data-custom-icon-reset="switch.bedroom"]');

        expect(document.activeElement).toBe(reset);
      });

      test('leaves the keyboard on the next row’s field without replacing it', async () => {
        await openSettingsWithCustomIconsExpanded();

        const field = openPickerThenMoveFocusTo('[data-custom-icon-input="switch.bedroom"]');

        expect(document.activeElement).toBe(field);
      });
    });

    const flushMicrotasks = async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    };
    // The emoji catalogue is a dynamic import, so the first picker may open on "Loading".
    const catalogLoaded = async () => {
      for (let i = 0; i < 200; i += 1) {
        document.querySelector('[data-custom-icon-picker-toggle="light.living_room"]')?.click();
        if (document.querySelector('.custom-entity-icon-choice')) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    const typeInto = (input, value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const press = (target, key, init = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };
    const rowInput = (entityId = 'light.living_room') =>
      document.querySelector(`[data-custom-icon-input="${entityId}"]`);

    test('opens on the curated icons for the home, not on the sorted Unicode list', async () => {
      await openSettingsWithCustomIconsExpanded();
      await catalogLoaded();

      const shown = [...document.querySelectorAll('.custom-entity-icon-choice')].map(
        (choice) => choice.dataset.customIconChoice
      );

      // The first icons are the ones written for lights, switches and sensors...
      expect(shown[0]).toBe('💡');
      // ...and neither punctuation nor a keycap digit is among them
      expect(shown.some((icon) => /^[#*0-9\u00a9\u00ae]/u.test(icon))).toBe(false);
    });

    test('keeps skin tones, flags and joined emoji out of the list that opens, but findable', async () => {
      await openSettingsWithCustomIconsExpanded();
      await catalogLoaded();
      const input = rowInput();
      const opened = [...document.querySelectorAll('.custom-entity-icon-choice')].map(
        (choice) => choice.dataset.customIconChoice
      );
      expect(opened.some((icon) => /[\u{1F3FB}-\u{1F3FF}\u200D]/u.test(icon))).toBe(false);

      // A flag is a regional-indicator pair; its code points are a search term
      typeInto(input, '1f1e8');
      expect(document.querySelector('[data-custom-icon-choice="🇨🇦"]')).toBeTruthy();
    });

    test('leaves out an emoji the computer cannot draw, which would be an empty box', async () => {
      await openSettingsWithCustomIconsExpanded();
      await catalogLoaded();
      const input = rowInput();

      // Its neighbour in Unicode is offered, and it is not
      typeInto(input, '1f9fe');
      expect(document.querySelector('[data-custom-icon-choice="\u{1F9FE}"]')).toBeTruthy();
      typeInto(input, '1f9ff');
      expect(document.querySelector('[data-custom-icon-choice="\u{1F9FF}"]')).toBeNull();
    });

    test('Search keeps the picker open after typing already opened it', async () => {
      await openSettingsWithCustomIconsExpanded();
      const input = rowInput();
      typeInto(input, 'lamp');
      expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeTruthy();

      const search = document.querySelector('[data-custom-icon-picker-toggle="light.living_room"]');
      search.click();

      expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeTruthy();
      expect(
        document
          .querySelector('[data-custom-icon-picker-toggle="light.living_room"]')
          .getAttribute('aria-expanded')
      ).toBe('true');
      // The query is kept, so the same matches are shown
      expect(rowInput().value).toBe('lamp');
    });

    test('Enter on a keyword searches instead of reporting it is not an icon', async () => {
      await openSettingsWithCustomIconsExpanded();
      const input = rowInput();
      input.focus();
      input.value = 'timer';
      mockDialogs.showToast.mockClear();

      const event = press(input, 'Enter');

      expect(event.defaultPrevented).toBe(true);
      expect(mockDialogs.showToast).not.toHaveBeenCalled();
      expect(document.querySelector('[data-custom-icon-picker="light.living_room"]')).toBeTruthy();
      // Straight into the matches, so the arrow keys and Enter choose one
      expect(document.activeElement.classList.contains('custom-entity-icon-choice')).toBe(true);
      expect(state.CONFIG.customEntityIcons).toEqual({});
    });

    test('Enter composing text in an input method does not apply anything', async () => {
      await openSettingsWithCustomIconsExpanded();
      const input = rowInput();
      input.value = '🔥';
      mockDialogs.showToast.mockClear();

      press(input, 'Enter', { isComposing: true });

      expect(mockDialogs.showToast).not.toHaveBeenCalled();
      expect(document.querySelector('.custom-entity-icon-action-badge')).toBeNull();
    });

    test('Enter or Apply on a row with no icon says nothing and marks nothing edited', async () => {
      await openSettingsWithCustomIconsExpanded();
      mockDialogs.showToast.mockClear();

      press(rowInput(), 'Enter');
      document.querySelector('[data-custom-icon-apply="light.living_room"]').click();

      expect(mockDialogs.showToast).not.toHaveBeenCalled();
      expect(document.querySelector('.custom-entity-icon-action-badge')).toBeNull();
      // Saving now does not count the icons as edited either
      await settings.saveSettings();
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          profileSyncTouchedKeys: expect.not.arrayContaining(['customEntityIcons']),
        })
      );
    });

    test('emptying the field of a row that has an icon and applying clears it', async () => {
      state.CONFIG.customEntityIcons = { 'light.living_room': '🔥' };
      await openSettingsWithCustomIconsExpanded();

      typeInto(rowInput(), '');
      document.querySelector('[data-custom-icon-apply="light.living_room"]').click();

      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Custom icon cleared'),
        'info',
        expect.any(Number)
      );
      expect(document.getElementById('custom-entity-icons-summary').textContent).toContain(
        'No custom icons'
      );
    });

    test('Reset all custom icons is off while there is nothing to reset', async () => {
      await openSettingsWithCustomIconsExpanded();
      const resetAll = document.getElementById('custom-entity-icons-reset-all');
      expect(resetAll.disabled).toBe(true);

      resetAll.click();
      await flushMicrotasks();
      expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
      expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
        expect.stringContaining('All custom icons cleared'),
        expect.anything(),
        expect.anything()
      );

      rowInput().value = '🔥';
      document.querySelector('[data-custom-icon-apply="light.living_room"]').click();
      expect(document.getElementById('custom-entity-icons-reset-all').disabled).toBe(false);
    });

    test('Reset all asks first, and declining keeps every icon', async () => {
      state.CONFIG.customEntityIcons = { 'light.living_room': '🔥', 'switch.bedroom': '⚡' };
      await openSettingsWithCustomIconsExpanded();
      mockDialogs.showConfirm.mockResolvedValueOnce(false);

      document.getElementById('custom-entity-icons-reset-all').click();
      await flushMicrotasks();

      expect(mockDialogs.showConfirm).toHaveBeenCalledTimes(1);
      expect(document.getElementById('custom-entity-icons-summary').textContent).toContain(
        '2 custom icons'
      );
    });

    describe('in a large home', () => {
      const manyLights = (count) => {
        const states = {};
        for (let i = 0; i < count; i += 1) {
          const entityId = `light.lamp_${String(i).padStart(3, '0')}`;
          states[entityId] = {
            entity_id: entityId,
            state: 'off',
            attributes: { friendly_name: `Lamp ${String(i).padStart(3, '0')}` },
          };
        }
        state.setStates(states);
      };
      const rows = () =>
        document.querySelectorAll('#custom-entity-icons-list .custom-entity-icon-item');

      test('shows one page of rows and a pager, not every entity', async () => {
        manyLights(130);
        await openSettingsWithCustomIconsExpanded();

        expect(rows()).toHaveLength(50);
        const status = document.querySelector('#custom-entity-icons-list [role="status"]');
        expect(status.textContent).toBe('Page 1 / 3');

        document.querySelector('#custom-entity-icons-list [data-primary-page="next"]').click();
        expect(rows()).toHaveLength(50);
        expect(rowInput('light.lamp_049')).toBeNull();
        expect(rowInput('light.lamp_050')).toBeTruthy();
        expect(
          document.querySelector('#custom-entity-icons-list [role="status"]').textContent
        ).toBe('Page 2 / 3');
      });

      test('the search waits for a pause in typing before rebuilding the rows', async () => {
        manyLights(130);
        await openSettingsWithCustomIconsExpanded();
        const search = document.getElementById('custom-entity-icons-search');
        const firstRow = rows()[0];

        jest.useFakeTimers();
        try {
          typeInto(search, 'lamp 1');
          typeInto(search, 'lamp 12');
          expect(rows()[0]).toBe(firstRow);
          jest.advanceTimersByTime(200);
        } finally {
          jest.useRealTimers();
        }

        expect(rows()[0]).not.toBe(firstRow);
        expect(rows().length).toBeLessThan(50);
        expect(rowInput('light.lamp_120')).toBeTruthy();
      });

      const openIconPage = async () => {
        manyLights(111);
        // Starting with the section open makes Settings wait for the emoji catalog.
        document.getElementById('custom-entity-icons-section').classList.remove('collapsed');
        await openSettingsWithCustomIconsExpanded();
        // The dialog sets its initial focus on the next tick.
        await new Promise((resolve) => setTimeout(resolve, 0));
        return document.getElementById('custom-entity-icons-list');
      };

      test('opens one attached popover, filters it in place and removes it with Settings', async () => {
        const list = await openIconPage();
        const input = rowInput('light.lamp_024');
        // jsdom has no top layer. Record which connected element would be shown in it.
        const shown = [];
        HTMLDivElement.prototype.showPopover = function () {
          if (this.isConnected) shown.push(this);
        };
        try {
          input.focus();
          typeInto(input, 'la');
          const picker = list.querySelector('[data-custom-icon-picker]');
          typeInto(input, 'lamp');
          expect(shown).toEqual([picker]);
          expect(picker.querySelector('[data-custom-icon-choice="💡"]')).toBeTruthy();
          settings.closeSettings();
          expect(picker.isConnected).toBe(false);
        } finally {
          delete HTMLDivElement.prototype.showPopover;
        }
      });

      test.each([0, 24, 49])(
        'keeps the list in place when canceling and choosing an icon at index %i',
        async (index) => {
          const list = await openIconPage();
          const row = rows()[index];
          const input = row.querySelector('[data-custom-icon-input]');
          const toggle = row.querySelector('[data-custom-icon-picker-toggle]');
          const pager = list.querySelector('.primary-cards-pagination');
          // jsdom has no layout. Supply the local offset and detect any forced return scroll.
          const offset = index * 120;
          const originalListClass = list.className;
          list.scrollTop = offset;
          row.scrollIntoView = jest.fn();
          toggle.focus();
          toggle.click();
          const picker = row.querySelector('[data-custom-icon-picker]');
          expect(picker.getAttribute('popover')).toBe('manual');
          expect(picker.dataset.customIconPicker).toBe(input.dataset.customIconInput);
          expect(input.getAttribute('aria-controls')).toBe(picker.id);
          expect(toggle.getAttribute('aria-controls')).toBe(picker.id);
          expect(toggle.getAttribute('aria-expanded')).toBe('true');
          expect(document.activeElement).toBe(toggle);
          expect(list.scrollTop).toBe(offset);
          expect(list.className).toBe(originalListClass);
          expect(list.querySelector('.primary-cards-pagination')).toBe(pager);

          const choices = picker.querySelectorAll('[data-custom-icon-choice]');
          choices[0].focus();
          press(choices[0], 'End');
          expect(document.activeElement).toBe(choices[choices.length - 1]);
          expect(press(document.activeElement, 'Escape').defaultPrevented).toBe(true);
          await new Promise((resolve) => requestAnimationFrame(resolve));
          expect(picker.isConnected).toBe(false);
          expect(input.hasAttribute('aria-controls')).toBe(false);
          expect(toggle.getAttribute('aria-expanded')).toBe('false');
          expect(toggle.hasAttribute('aria-controls')).toBe(false);
          expect(document.activeElement).toBe(toggle);
          expect(rows()[index]).toBe(row);
          expect(list.scrollTop).toBe(offset);
          expect(row.scrollIntoView).not.toHaveBeenCalled();

          toggle.click();
          const choice = row.querySelector('[data-custom-icon-choice="💡"]');
          choice.focus();
          choice.click();
          const applied = rowInput(input.dataset.customIconInput);
          expect(applied.value).toBe('💡');
          expect(document.activeElement).toBe(applied);
          expect(applied.closest('.custom-entity-icon-item')).toBe(rows()[index]);
          expect(list.scrollTop).toBe(offset);
          expect(list.querySelector('[data-custom-icon-picker]')).toBeNull();
          expect(list.querySelector('[role="status"]').textContent).toBe('Page 1 / 3');
          expect(state.CONFIG.customEntityIcons).toEqual({});
        }
      );

      test('keeps the same input and selection through typing, Enter, Escape and Close', async () => {
        const list = await openIconPage();
        list.scrollTop = 2400;
        const input = rowInput('light.lamp_020');
        input.focus();
        input.value = '  lamp ';
        input.setSelectionRange(2, 5, 'backward');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        expect(document.activeElement).toBe(input);
        expect(input.selectionStart).toBe(2);
        expect(press(input, 'Escape', { isComposing: true }).defaultPrevented).toBe(false);
        expect(list.querySelector('[data-custom-icon-picker]')).toBeTruthy();
        press(input, 'Enter');
        expect(document.activeElement.hasAttribute('data-custom-icon-choice')).toBe(true);
        press(document.activeElement, 'Escape');
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe('  lamp ');
        expect(input.selectionStart).toBe(2);
        expect(input.selectionEnd).toBe(5);
        expect(input.selectionDirection).toBe('backward');

        typeInto(input, 'zzzzqq');
        const picker = list.querySelector('[data-custom-icon-picker]');
        expect(picker.querySelector('[role="status"]')).toBeTruthy();
        const close = picker.querySelector('button[aria-label="Close"]');
        close.focus();
        close.click();
        expect(document.activeElement).toBe(input);
        expect(picker.isConnected).toBe(false);
        expect(input.value).toBe('zzzzqq');
        expect(list.scrollTop).toBe(2400);
      });

      test('reveals the replacement input after the applied badges change row height', async () => {
        await openIconPage();
        const input = rowInput('light.lamp_020');
        const reveal = jest.fn();
        const previous = HTMLInputElement.prototype.scrollIntoView;
        HTMLInputElement.prototype.scrollIntoView = reveal;
        try {
          input.focus();
          typeInto(input, '💡');
          press(input, 'Enter');
          const replacement = rowInput('light.lamp_020');
          expect(document.activeElement).toBe(replacement);
          expect(reveal.mock.contexts).toContain(replacement);
          expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
        } finally {
          if (previous) HTMLInputElement.prototype.scrollIntoView = previous;
          else delete HTMLInputElement.prototype.scrollIntoView;
        }
      });

      test('reveals an offscreen picker before moving or applying its keyboard selection', async () => {
        await openIconPage();
        const input = rowInput('light.lamp_020');
        input.focus();
        typeInto(input, 'lamp');
        press(input, 'Enter');
        const choice = document.activeElement;
        expect(choice.dataset.customIconChoice).toBeTruthy();
        input.scrollIntoView = jest.fn();
        choice.getBoundingClientRect = () => ({ top: -100, bottom: -64, height: 36 });
        expect(press(choice, 'Enter').defaultPrevented).toBe(true);
        expect(input.scrollIntoView).toHaveBeenCalled();
        delete choice.getBoundingClientRect;
        expect(press(choice, 'Enter', { repeat: true }).defaultPrevented).toBe(true);
        expect(press(choice, 'Enter').defaultPrevented).toBe(false);
        input.scrollIntoView.mockClear();
        press(choice, 'ArrowRight');
        expect(input.scrollIntoView).toHaveBeenCalled();
        expect(document.activeElement).toBe(choice.nextElementSibling);
        expect(input.value).toBe('lamp');
      });

      test('keeps a single picker across rows and clears it when turning the page', async () => {
        const list = await openIconPage();
        const first = rows()[0].querySelector('[data-custom-icon-picker-toggle]');
        const last = rows()[49].querySelector('[data-custom-icon-picker-toggle]');
        list.scrollTop = 6000;
        jest.useFakeTimers();
        try {
          first.click();
          last.click();
          jest.advanceTimersByTime(0);
          expect(list.querySelectorAll('[data-custom-icon-picker]')).toHaveLength(1);
          expect(first.getAttribute('aria-expanded')).toBe('false');
          expect(last.getAttribute('aria-expanded')).toBe('true');
          const next = list.querySelector('[data-primary-page="next"]');
          next.focus();
          next.click();
          jest.advanceTimersByTime(0);
          expect(list.querySelector('[data-custom-icon-picker]')).toBeNull();
          expect(list.querySelector('[role="status"]').textContent).toBe('Page 2 / 3');
          expect(list.scrollTop).toBe(0);
          expect(document.activeElement).toBe(list.querySelector('[data-primary-page="next"]'));
          expect(rows()[0].contains(rowInput('light.lamp_050'))).toBe(true);
        } finally {
          jest.useRealTimers();
        }
      });
    });
  });

  describe('WebSocket Reconnection Trigger', () => {
    test('connection settings change triggers reconnect', async () => {
      await settings.openSettings();

      // Change HA URL
      document.getElementById('ha-url').value = 'https://different-ha.com';

      await settings.saveSettings();

      // Verify websocket.connect() was called
      expect(mockWebsocket.connect).toHaveBeenCalled();
    });

    test('non-connection settings do not trigger reconnect', async () => {
      await settings.openSettings();

      // Change only opacity (non-connection setting)
      document.getElementById('opacity-slider').value = '80';

      await settings.saveSettings();

      // Verify websocket.connect() was NOT called
      expect(mockWebsocket.connect).not.toHaveBeenCalled();
    });
  });

  describe('Custom Color Palette', () => {
    describe('in Arabic', () => {
      const i18n = require('../../src/i18n.js');
      const ARABIC = {
        'Accent: {{accent}} • Background: {{background}}':
          'التمييز: {{accent}} • الخلفية: {{background}}',
        'Custom {{color}}': '{{color}} مخصص',
      };

      afterEach(() => {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      });

      const openWithCustomAccent = async (name) => {
        state.CONFIG.ui.customColors = [
          { id: 'custom-ab34cd', name, color: '#AB34CD', createdAt: 'x', updatedAt: 'x' },
        ];
        state.CONFIG.ui.accent = 'custom-ab34cd';
        await settings.openSettings();
      };

      test('keeps the hex code of a custom colour in one piece in the summary line', async () => {
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: ARABIC });
        await openWithCustomAccent('#AB34CD مخصص');

        // Between an Arabic word and Latin letters a lone '#' would land on the wrong side.
        expect(document.getElementById('theme-current-selection').textContent).toContain(
          '\u2066#AB34CD\u2069 مخصص'
        );
      });

      test('shows the name in the rename field as the summary line does, and stores it without the marks', async () => {
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: ARABIC });
        await openWithCustomAccent('Ocean #AB34CD');

        const option = document.querySelector('.color-theme-option[data-theme="custom-ab34cd"]');
        expect(option.getAttribute('aria-label')).toContain('\u2066#AB34CD\u2069');
        // In the field as well, the '#' would land at the far end of the code: "Ocean AB34CD#".
        const field = document.getElementById('custom-color-name-input');
        expect(field.value).toBe('Ocean \u2066#AB34CD\u2069');

        field.value = 'Sea \u2066#AB34CD\u2069';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('rename-custom-color-btn').click();
        await settings.saveSettings();
        expect(state.CONFIG.ui.customColors[0].name).toBe('Sea #AB34CD');
      });

      test('lets the name, not the marks, fill the rename field', async () => {
        // The field's 48 characters counted the two marks around the hex code, so a name with a
        // code stopped taking letters two short of the limit.
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: ARABIC });
        await openWithCustomAccent(`${'a'.repeat(38)} #AB34CD`);

        const field = document.getElementById('custom-color-name-input');
        expect(field.value).toHaveLength(48);
        expect(field.maxLength).toBe(50);

        // Without the code there are no marks to make room for.
        field.value = 'Sea';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        expect(field.maxLength).toBe(48);
      });

      test('saves no more than the limit when a long name is typed into the room the marks left', async () => {
        // While the field holds marks it allows two more characters. Typed or pasted over them, a
        // plain 50-character name kept all 50, because lowering maxlength does not cut a value.
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: ARABIC });
        await openWithCustomAccent(`${'a'.repeat(38)} #AB34CD`);

        const field = document.getElementById('custom-color-name-input');
        expect(field.maxLength).toBe(50);
        field.value = 'b'.repeat(50);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('rename-custom-color-btn').click();
        await settings.saveSettings();
        expect(state.CONFIG.ui.customColors[0].name).toBe('b'.repeat(48));
      });

      test("takes the name's limit from the field's maxlength in the markup", async () => {
        // A second copy of the limit in settings.js reset a raised maxlength to 48 on every show.
        document.getElementById('custom-color-name-input').setAttribute('maxlength', '60');
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: ARABIC });
        await openWithCustomAccent(`${'a'.repeat(50)} #AB34CD`);

        const field = document.getElementById('custom-color-name-input');
        expect(field.maxLength).toBe(62);
        field.value = 'Sea';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        expect(field.maxLength).toBe(60);
      });

      test('reads an unchanged field as no edit, so Save does not ask about it', async () => {
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: ARABIC });
        await openWithCustomAccent('');

        expect(document.getElementById('custom-color-name-input').value).toBe(
          '\u2066#AB34CD\u2069 مخصص'
        );
        mockDialogs.showConfirm.mockClear();
        await settings.saveSettings();
        expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
      });

      test('leaves a name the person typed alone', async () => {
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: ARABIC });
        await openWithCustomAccent('Ocean');

        expect(document.getElementById('theme-current-selection').textContent).toContain('Ocean');
        expect(document.getElementById('theme-current-selection').textContent).not.toMatch(
          /[\u2066\u2069]/
        );
      });

      test('adds nothing in a left-to-right language', async () => {
        await openWithCustomAccent('Custom #AB34CD');

        expect(document.getElementById('theme-current-selection').textContent).toContain(
          'Custom #AB34CD'
        );
        expect(document.getElementById('theme-current-selection').textContent).not.toMatch(
          /[\u2066\u2069]/
        );
      });
    });

    describe('a name typed but not yet renamed', () => {
      const i18n = require('../../src/i18n.js');

      afterEach(() => {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      });

      // Types a new name for the background's custom colour and leaves the field, without Rename or
      // Enter; the editor counts as idle once focus has gone.
      const typeNameAndLeave = async () => {
        state.CONFIG.ui.customColors = [
          { id: 'custom-ab34cd', name: 'Ocean', color: '#AB34CD', createdAt: 'x', updatedAt: 'x' },
        ];
        state.CONFIG.ui.background = 'custom-ab34cd';
        await settings.openSettings();
        const target = document.getElementById('color-target-select');
        target.value = 'background';
        target.dispatchEvent(new Event('change'));
        const field = document.getElementById('custom-color-name-input');
        expect(field.value).toBe('Ocean');
        field.focus();
        field.value = 'Lilac';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.blur();
        await new Promise((resolve) => setTimeout(resolve, 0));
        return field;
      };

      const expectSaveToAskAboutIt = async () => {
        mockDialogs.showConfirm.mockClear();
        mockDialogs.showConfirm.mockResolvedValueOnce(true);
        await settings.saveSettings();
        expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
          expect.stringContaining('Unsaved custom color changes'),
          expect.any(String),
          expect.any(Object)
        );
        expect(state.CONFIG.ui.customColors[0].name).toBe('Lilac');
      };

      test('survives the swatches being drawn again for a theme mode', async () => {
        const field = await typeNameAndLeave();

        document.querySelector('#theme-mode-control [data-theme-mode="dark"]').click();

        expect(field.value).toBe('Lilac');
        await expectSaveToAskAboutIt();
      });

      test('survives a language change', async () => {
        const field = await typeNameAndLeave();

        i18n.setLocaleBootstrap({ activeLocale: 'de', messages: {} });
        // The locale observer runs as a microtask after <html lang> changes.
        await Promise.resolve();

        expect(field.value).toBe('Lilac');
        await expectSaveToAskAboutIt();
      });

      test('is not mistaken for the default a language change renames', async () => {
        state.CONFIG.ui.customColors = [
          { id: 'custom-ab34cd', name: '', color: '#AB34CD', createdAt: 'x', updatedAt: 'x' },
        ];
        state.CONFIG.ui.accent = 'custom-ab34cd';
        await settings.openSettings();
        const field = document.getElementById('custom-color-name-input');
        expect(field.value).toBe('Custom #AB34CD');

        i18n.setLocaleBootstrap({
          activeLocale: 'de',
          messages: { 'Custom {{color}}': 'Eigene Farbe {{color}}' },
        });
        await Promise.resolve();

        expect(field.value).toBe('Eigene Farbe #AB34CD');
        mockDialogs.showConfirm.mockClear();
        await settings.saveSettings();
        expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
        expect(state.CONFIG.ui.customColors[0].name).toBe('');
      });

      test('follows a language change once it is renamed back to the default', async () => {
        state.CONFIG.ui.customColors = [
          { id: 'custom-ab34cd', name: 'Ocean', color: '#AB34CD', createdAt: 'x', updatedAt: 'x' },
        ];
        state.CONFIG.ui.accent = 'custom-ab34cd';
        await settings.openSettings();
        const field = document.getElementById('custom-color-name-input');
        field.value = 'Custom #AB34CD';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('rename-custom-color-btn').click();

        i18n.setLocaleBootstrap({
          activeLocale: 'de',
          messages: { 'Custom {{color}}': 'Eigene Farbe {{color}}' },
        });
        await Promise.resolve();

        expect(field.value).toBe('Eigene Farbe #AB34CD');
        mockDialogs.showConfirm.mockClear();
        await settings.saveSettings();
        expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
      });
    });

    test('should open with saved custom colors appended after built-ins', async () => {
      // Arrange
      state.CONFIG.ui.customColors = [
        {
          id: 'custom-ocean',
          name: 'Ocean',
          color: '#336699',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ];

      // Act
      await settings.openSettings();

      // Assert
      const options = Array.from(document.querySelectorAll('.color-theme-option'));
      expect(options).toHaveLength(4);
      expect(options[0].dataset.theme).toBe('original');
      expect(options[3].dataset.theme).toBe('custom-ocean');
    });

    test('should preview accent and background live from custom editor', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      const targetSelect = document.getElementById('color-target-select');

      // Act
      hexInput.value = '#123456';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      targetSelect.value = 'background';
      targetSelect.dispatchEvent(new Event('change', { bubbles: true }));

      hexInput.value = '#ABCDEF';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      expect(mockUiUtils.applyAccentThemeFromColor).toHaveBeenCalledWith('#123456');
      expect(mockUiUtils.applyBackgroundThemeFromColor).toHaveBeenCalledWith('#ABCDEF');
    });

    test('should keep a channel value as typed and carry it into the hex field and preview', async () => {
      // Arrange
      await settings.openSettings();
      const redInput = document.getElementById('custom-color-r');
      const hexInput = document.getElementById('custom-color-hex');
      const blueInput = document.getElementById('custom-color-b');
      hexInput.value = '#64B5F6';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Act
      redInput.focus();
      redInput.value = '200';
      redInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      expect(redInput.value).toBe('200');
      expect(hexInput.value).toBe('#C8B5F6');
      expect(document.getElementById('custom-color-picker').value).toBe('#c8b5f6');
      expect(blueInput.value).toBe('246');
      expect(mockUiUtils.applyAccentThemeFromColor).toHaveBeenLastCalledWith('#C8B5F6');
    });

    test('should clamp a channel above 255 when it loses focus', async () => {
      // Arrange
      await settings.openSettings();
      const greenInput = document.getElementById('custom-color-g');
      const hexInput = document.getElementById('custom-color-hex');
      hexInput.value = '#112233';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Act
      greenInput.focus();
      greenInput.value = '999';
      greenInput.dispatchEvent(new Event('input', { bubbles: true }));
      greenInput.blur();

      // Assert
      expect(greenInput.value).toBe('255');
      expect(hexInput.value).toBe('#11FF33');
    });

    test('should accept a 6-digit hex typed one key at a time', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      hexInput.focus();
      hexInput.value = '';

      // Act: a user appends each key to whatever the field currently holds.
      for (const key of '#1E88E5') {
        hexInput.value += key;
        hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      }

      // Assert
      expect(hexInput.value).toBe('#1E88E5');
      expect(document.getElementById('custom-color-r').value).toBe('30');
      expect(mockUiUtils.applyAccentThemeFromColor).toHaveBeenLastCalledWith('#1E88E5');
      expect(mockUiUtils.applyAccentThemeFromColor).not.toHaveBeenCalledWith('#11EE88');
    });

    test('should expand a 3-digit hex shorthand and preview it when the field loses focus', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      hexInput.focus();

      // Act
      hexInput.value = '#1e8';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      expect(mockUiUtils.applyAccentThemeFromColor).not.toHaveBeenCalled();
      hexInput.blur();

      // Assert
      expect(hexInput.value).toBe('#11EE88');
      expect(mockUiUtils.applyAccentThemeFromColor).toHaveBeenCalledWith('#11EE88');
    });

    test('should not count tabbing through the hex field as a colour edit', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');

      // Act
      hexInput.focus();
      hexInput.blur();

      // Assert
      expect(mockUiUtils.applyAccentThemeFromColor).not.toHaveBeenCalled();
    });

    test('should flag an invalid hex and refuse to save the previous colour instead', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      const hexError = document.getElementById('custom-color-hex-error');
      const saveCustomBtn = document.getElementById('save-custom-color-btn');
      mockDialogs.showToast.mockClear();

      // Act: clicking Save moves focus off the hex field first, then clicks.
      hexInput.focus();
      hexInput.value = '#12ab9z';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      saveCustomBtn.focus();
      saveCustomBtn.click();

      // Assert
      expect(hexInput.value).toBe('#12ab9z');
      expect(hexInput.getAttribute('aria-invalid')).toBe('true');
      expect(hexError.classList.contains('hidden')).toBe(false);
      expect(document.activeElement).toBe(hexInput);
      expect(
        document.querySelectorAll('.color-theme-option[data-custom-theme="true"]')
      ).toHaveLength(0);
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('valid color'),
        'warning',
        expect.any(Number)
      );
      expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
        expect.stringContaining('Custom color saved'),
        expect.anything(),
        expect.anything()
      );
    });

    test('should clear the invalid hex flag as soon as the field is edited', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      const hexError = document.getElementById('custom-color-hex-error');
      document.getElementById('save-custom-color-btn').click();
      hexInput.value = '#zzz';
      document.getElementById('save-custom-color-btn').click();
      expect(hexInput.getAttribute('aria-invalid')).toBe('true');

      // Act
      hexInput.value = '#12ab9';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert
      expect(hexInput.hasAttribute('aria-invalid')).toBe(false);
      expect(hexError.classList.contains('hidden')).toBe(true);
    });

    test('should save the custom color when Enter is pressed in the hex field', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      hexInput.focus();
      hexInput.value = '#336699';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Act
      hexInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      // Assert
      expect(
        document.querySelectorAll('.color-theme-option[data-custom-theme="true"]')
      ).toHaveLength(1);
    });

    test('should not save the custom color when Enter commits an IME composition', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      hexInput.focus();
      hexInput.value = '#336699';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Act
      const enter = new KeyboardEvent('keydown', {
        key: 'Enter',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      });
      hexInput.dispatchEvent(enter);

      // Assert
      expect(enter.defaultPrevented).toBe(false);
      expect(
        document.querySelectorAll('.color-theme-option[data-custom-theme="true"]')
      ).toHaveLength(0);
    });

    test('should keep main settings save available while custom editor is active', async () => {
      // Arrange
      await settings.openSettings();
      const mainSave = document.getElementById('save-settings');
      const hexInput = document.getElementById('custom-color-hex');

      // Act
      hexInput.focus();
      hexInput.value = '#13579B';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));

      // Assert: a Save that went disabled when a field took focus swallowed a quick first click.
      // The unsaved colour is dealt with when Save is clicked, by the prompt.
      expect(mainSave.disabled).toBe(false);
      expect(mainSave.hasAttribute('aria-disabled')).toBe(false);
      expect(document.getElementById('custom-editor-save-lock-hint')).toBeNull();
    });

    test('should persist a saved custom color in config', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      const saveCustomBtn = document.getElementById('save-custom-color-btn');

      // Act
      hexInput.value = '#112233';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      saveCustomBtn.click();
      await settings.saveSettings();

      // Assert: stored without a name, which is given when the colour is shown, in the language of
      // the day; a stored "Custom #112233" would stay English after a change to German.
      expect(state.CONFIG.ui.customColors).toHaveLength(1);
      expect(state.CONFIG.ui.customColors[0]).toEqual(
        expect.objectContaining({
          color: '#112233',
          name: '',
        })
      );
      expect(document.getElementById('custom-color-name-input').value).toBe('Custom #112233');
    });

    test('names a saved colour in the language of the day, also one saved by an older version', async () => {
      const i18n = require('../../src/i18n.js');
      state.CONFIG.ui.customColors = [
        // A name the colour got when it was saved, in English and in German.
        { id: 'custom-112233', name: 'Custom #112233', color: '#112233' },
        { id: 'custom-445566', name: 'Eigene Farbe #445566', color: '#445566' },
        { id: 'custom-778899', name: 'Ocean', color: '#778899' },
      ];
      i18n.setLocaleBootstrap({
        activeLocale: 'de',
        messages: { 'Custom {{color}}': 'Eigene Farbe {{color}}' },
      });
      try {
        await settings.openSettings();
        await settings.saveSettings();
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }

      expect(state.CONFIG.ui.customColors.map((entry) => entry.name)).toEqual(['', '', 'Ocean']);
    });

    test('names a colour an older version saved in another language in the language of the day', async () => {
      const i18n = require('../../src/i18n.js');
      // The default name each language gave a colour when versions 3.11 to 4.0 saved it, read after
      // a change to French.
      state.CONFIG.ui.customColors = [
        { id: 'custom-de', name: 'Eigene Farbe #110000', color: '#110000' },
        { id: 'custom-es', name: '#220000 personalizado', color: '#220000' },
        { id: 'custom-ar', name: '#330000 مخصص', color: '#330000' },
        { id: 'custom-hi', name: 'कस्टम #440000', color: '#440000' },
        { id: 'custom-zh', name: '自定义 #550000', color: '#550000' },
        // A name the person gave stays, even one that starts like a default or names another code.
        { id: 'custom-dark', name: 'Eigene Farbe #660000 dunkel', color: '#660000' },
        { id: 'custom-other', name: 'Eigene Farbe #000000', color: '#770000' },
      ];
      i18n.setLocaleBootstrap({
        activeLocale: 'fr',
        messages: { 'Custom {{color}}': '{{color}} personnalisée' },
      });
      try {
        await settings.openSettings();
        await settings.saveSettings();
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }

      expect(state.CONFIG.ui.customColors.map((entry) => entry.name)).toEqual([
        '',
        '',
        '',
        '',
        '',
        'Eigene Farbe #660000 dunkel',
        'Eigene Farbe #000000',
      ]);
    });

    test('keeps the default name when it is typed back', async () => {
      state.CONFIG.ui.customColors = [{ id: 'custom-ab34cd', name: 'Ocean', color: '#AB34CD' }];
      state.CONFIG.ui.accent = 'custom-ab34cd';
      await settings.openSettings();
      const field = document.getElementById('custom-color-name-input');
      const rename = document.getElementById('rename-custom-color-btn');

      field.value = 'Custom #AB34CD';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      rename.click();
      await settings.saveSettings();
      expect(state.CONFIG.ui.customColors[0].name).toBe('');
      expect(field.value).toBe('Custom #AB34CD');
    });

    test('should prompt for unsaved custom color draft and save when confirmed', async () => {
      // Arrange
      mockDialogs.showConfirm.mockResolvedValueOnce(true);
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');

      // Act
      hexInput.value = '#13579B';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      await settings.saveSettings();

      // Assert: three ways out, and the safe one (save the colour) is where focus starts
      expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
        expect.stringContaining('Unsaved custom color changes'),
        expect.stringContaining('unsaved custom color edits'),
        expect.objectContaining({
          confirmText: 'Save and continue',
          alternateText: 'Discard color edits',
          cancelText: 'Keep editing',
          confirmFirst: true,
        })
      );
      expect(state.CONFIG.ui.customColors).toEqual(
        expect.arrayContaining([expect.objectContaining({ color: '#13579B' })])
      );
    });

    test('should drop the unsaved custom color draft and save the rest when it is discarded', async () => {
      // Arrange
      mockDialogs.showConfirm.mockResolvedValueOnce('alternate');
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');

      // Act
      hexInput.value = '#2468AC';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      await settings.saveSettings();

      // Assert
      expect(mockDialogs.showConfirm).toHaveBeenCalled();
      expect(state.CONFIG.ui.customColors).toHaveLength(0);
      expect(mockElectronAPI.updateConfig).toHaveBeenCalled();
    });

    test('should keep Settings open with the draft when the prompt is dismissed or cancelled', async () => {
      // Arrange: Escape, a click outside and Cancel all resolve false
      mockDialogs.showConfirm.mockResolvedValueOnce(false);
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      hexInput.value = '#2468AC';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      mockElectronAPI.updateConfig.mockClear();

      // Act
      await settings.saveSettings();

      // Assert: nothing was saved, the form is still open and the draft is still in the field
      expect(mockDialogs.showConfirm).toHaveBeenCalled();
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
      expect(hexInput.value).toBe('#2468AC');
      expect(state.CONFIG.ui.customColors).toHaveLength(0);
    });

    test('should select existing custom color without duplicates when saving same color twice', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      const saveCustomBtn = document.getElementById('save-custom-color-btn');

      // Act
      hexInput.value = '#445566';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      saveCustomBtn.click();
      saveCustomBtn.click();

      // Assert
      const customOptions = document.querySelectorAll(
        '.color-theme-option[data-custom-theme="true"]'
      );
      expect(customOptions).toHaveLength(1);
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('already saved'),
        'info',
        expect.any(Number)
      );
    });

    test('should rename and remove custom colors while applying fallback selection', async () => {
      // Arrange
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      const saveCustomBtn = document.getElementById('save-custom-color-btn');
      const renameInput = document.getElementById('custom-color-name-input');
      const renameBtn = document.getElementById('rename-custom-color-btn');

      hexInput.value = '#778899';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      saveCustomBtn.click();

      // Act
      renameInput.value = 'My Slate';
      renameBtn.click();
      await settings.saveSettings();

      // Assert
      expect(state.CONFIG.ui.customColors[0].name).toBe('My Slate');

      // Act
      await settings.openSettings();
      const removeButton = document.getElementById('remove-custom-color-btn');
      removeButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Assert
      expect(mockDialogs.showConfirm).toHaveBeenLastCalledWith(
        'Remove custom color',
        'Remove “My Slate” from your custom colors?',
        expect.objectContaining({ confirmClass: 'btn-danger' })
      );
      const customOptions = document.querySelectorAll(
        '.color-theme-option[data-custom-theme="true"]'
      );
      expect(customOptions).toHaveLength(0);

      const selected = document.querySelector('.color-theme-option.selected');
      expect(selected?.dataset.theme).toBe('original');
    });
  });

  describe('Custom Color removal', () => {
    test('keeps the colour when the confirmation is declined', async () => {
      await settings.openSettings();
      const hexInput = document.getElementById('custom-color-hex');
      hexInput.value = '#778899';
      hexInput.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('save-custom-color-btn').click();

      mockDialogs.showConfirm.mockResolvedValueOnce(false);
      document.getElementById('remove-custom-color-btn').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(
        document.querySelectorAll('.color-theme-option[data-custom-theme="true"]')
      ).toHaveLength(1);
      expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
        'Custom color removed.',
        'success',
        expect.any(Number)
      );
    });
  });

  describe('Settings Coordination', () => {
    test('media player selection updates immediately', async () => {
      await settings.openSettings({
        initUpdateUI: jest.fn(),
        renderActiveTab: mockUI.renderActiveTab,
        updateMediaTile: mockUI.updateMediaTile,
        renderPrimaryCards: mockUI.renderPrimaryCards,
      });

      // Pick a media player in the select
      const select = document.getElementById('primary-media-player');
      expect(select.innerHTML).toContain('Spotify'); // Verify the select is populated
      expect(select.options[0].value).toBe('');

      select.value = 'media_player.spotify';
      select.dispatchEvent(new Event('change'));

      await settings.saveSettings();

      // Verify config updated
      expect(state.CONFIG.primaryMediaPlayer).toBe('media_player.spotify');

      // Verify active tab re-render was triggered
      expect(mockUI.renderActiveTab).toHaveBeenCalled();
    });

    test('keeps a configured media player that Home Assistant is not reporting', async () => {
      state.CONFIG.primaryMediaPlayer = 'media_player.gone';
      await settings.openSettings();

      const select = document.getElementById('primary-media-player');
      expect(select.value).toBe('media_player.gone');
      expect(select.selectedOptions[0].textContent).toContain('media_player.gone');

      await settings.saveSettings();
      expect(state.CONFIG.primaryMediaPlayer).toBe('media_player.gone');
    });

    test('clears the media player when None is chosen', async () => {
      state.CONFIG.primaryMediaPlayer = 'media_player.spotify';
      await settings.openSettings();
      const select = document.getElementById('primary-media-player');
      expect(select.value).toBe('media_player.spotify');

      select.value = '';
      select.dispatchEvent(new Event('change'));
      await settings.saveSettings();

      expect(state.CONFIG.primaryMediaPlayer).toBeNull();
    });

    test('theme and UI preferences applied immediately', async () => {
      // Set a specific theme in config
      const testConfig = state.CONFIG;
      testConfig.ui = { theme: 'dark', highContrast: true };
      state.setConfig(testConfig);

      await settings.openSettings();
      await settings.saveSettings();

      // Verify theme and UI preferences applied
      expect(mockUiUtils.applyTheme).toHaveBeenCalledWith('dark');
      expect(mockUiUtils.applyUiPreferences).toHaveBeenCalledWith(
        expect.objectContaining({ highContrast: true })
      );
    });

    test('writes the text size choices in the percent format of the language', async () => {
      const i18n = require('../../src/i18n.js');
      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: {} });
      try {
        await settings.openSettings();
        const labels = () =>
          [...document.querySelectorAll('#ui-scale-select option')].map((option) => option.text);
        // The Window opacity readout beside it already reads "95 %".
        expect(labels()).toEqual(['100\u00a0%', '150\u00a0%']);
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        // The locale observer runs as a microtask after <html lang> changes.
        await Promise.resolve();
        expect(labels()).toEqual(['100%', '150%']);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    test('previews appearance choices live and persists them only on Save', async () => {
      await settings.openSettings();
      const scale = document.getElementById('ui-scale-select');
      const preset = document.getElementById('readable-preset');
      const densitySelect = document.getElementById('density-select');
      const activeTileGlow = document.getElementById('active-tile-glow');
      const pinSnap = document.getElementById('desktop-pin-snap');
      // Defaults on: a config that predates the setting still gets the glow, and pins still snap.
      expect(activeTileGlow.checked).toBe(true);
      expect(pinSnap.checked).toBe(true);

      scale.value = '1.5';
      scale.dispatchEvent(new Event('change'));
      preset.checked = true;
      preset.dispatchEvent(new Event('change'));
      densitySelect.value = 'compact';
      densitySelect.dispatchEvent(new Event('change'));
      activeTileGlow.checked = false;
      activeTileGlow.dispatchEvent(new Event('change'));
      pinSnap.checked = false;
      await Promise.resolve();

      expect(mockUiUtils.applyUiPreferences).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scale: 1.5,
          highContrast: true,
          opaquePanels: true,
          density: 'compact',
          activeTileGlow: false,
        })
      );
      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      expect(state.CONFIG.ui).toEqual(
        expect.objectContaining({
          highContrast: false,
          opaquePanels: false,
          density: 'comfortable',
        })
      );

      await settings.saveSettings();

      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          ui: expect.objectContaining({
            scale: 1.5,
            highContrast: true,
            opaquePanels: true,
            density: 'compact',
            activeTileGlow: false,
            desktopPinSnap: false,
          }),
        })
      );
      expect(state.CONFIG.ui).toEqual(
        expect.objectContaining({ scale: 1.5, density: 'compact', activeTileGlow: false })
      );

      await settings.openSettings();
      expect(scale.value).toBe('1.5');
      expect(preset.checked).toBe(true);
      expect(densitySelect.value).toBe('compact');
      expect(activeTileGlow.checked).toBe(false);
      expect(pinSnap.checked).toBe(false);
    });

    test('cancel reverts previewed appearance choices without saving them', async () => {
      state.CONFIG.ui.density = 'compact';
      await settings.openSettings();
      const scale = document.getElementById('ui-scale-select');
      const densitySelect = document.getElementById('density-select');
      scale.value = '1.3';
      scale.dispatchEvent(new Event('change'));
      densitySelect.value = 'comfortable';
      densitySelect.dispatchEvent(new Event('change'));

      settings.closeSettings();

      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      expect(state.CONFIG.ui.density).toBe('compact');
      expect(state.CONFIG.ui.scale).toBeUndefined();
      expect(mockUiUtils.applyUiPreferences).toHaveBeenLastCalledWith(
        expect.objectContaining({ density: 'compact' })
      );
      expect(mockUiUtils.applyUiPreferences.mock.lastCall[0].scale).toBeUndefined();
    });

    test('dims the rows the Readable preset replaces while it is on', async () => {
      await settings.openSettings();
      const colors = document.getElementById('colors-section');
      const preset = document.getElementById('readable-preset');
      expect(colors.classList.contains('is-overridden')).toBe(false);

      preset.checked = true;
      preset.dispatchEvent(new Event('change'));
      expect(colors.classList.contains('is-overridden')).toBe(true);

      preset.checked = false;
      preset.dispatchEvent(new Event('change'));
      expect(colors.classList.contains('is-overridden')).toBe(false);
    });

    test('opens with those rows dimmed when the preset is already saved on', async () => {
      state.CONFIG.ui.highContrast = true;
      state.CONFIG.ui.opaquePanels = true;
      await settings.openSettings();
      expect(document.getElementById('colors-section').classList.contains('is-overridden')).toBe(
        true
      );
    });

    test('leaves those rows alone when only one of the preset flags is saved', async () => {
      state.CONFIG.ui.highContrast = true;
      state.CONFIG.ui.opaquePanels = false;
      await settings.openSettings();
      expect(document.getElementById('readable-preset').checked).toBe(false);
      expect(document.getElementById('colors-section').classList.contains('is-overridden')).toBe(
        false
      );
    });

    test('saving unrelated settings keeps split contrast flags the preset does not represent', async () => {
      state.CONFIG.ui.highContrast = true;
      state.CONFIG.ui.opaquePanels = false;
      await settings.openSettings();
      expect(document.getElementById('readable-preset').checked).toBe(false);

      await settings.saveSettings();

      expect(state.CONFIG.ui).toEqual(
        expect.objectContaining({ highContrast: true, opaquePanels: false })
      );
    });

    test('a config echo keeps unsaved previews on screen while settings is open', async () => {
      await settings.openSettings();
      const densitySelect = document.getElementById('density-select');
      densitySelect.value = 'compact';
      densitySelect.dispatchEvent(new Event('change'));
      mockUiUtils.applyUiPreferences.mockClear();

      // The renderer re-applies the saved appearance for every config echo, then asks Settings
      // to restore its previews.
      settings.reapplySettingsPreviews();
      expect(mockUiUtils.applyUiPreferences).toHaveBeenLastCalledWith(
        expect.objectContaining({ density: 'compact' })
      );

      settings.closeSettings();
      mockUiUtils.applyUiPreferences.mockClear();
      settings.reapplySettingsPreviews();
      expect(mockUiUtils.applyUiPreferences).not.toHaveBeenCalled();
    });
  });

  describe('Seasonal themes', () => {
    const change = (element) => element.dispatchEvent(new Event('change', { bubbles: true }));

    test('an untouched switch follows the default and is not saved as a choice', async () => {
      await settings.openSettings();
      const enabled = document.getElementById('seasonal-enabled');
      expect(enabled.checked).toBe(true);
      expect(document.getElementById('seasonal-colors').checked).toBe(true);
      expect(document.getElementById('seasonal-show').value).toBe('auto');
      expect(document.querySelector('[data-holiday-dates="halloween"]').textContent).not.toBe('');

      await settings.saveSettings();

      expect(state.CONFIG.ui.seasonal).toEqual({ colors: true, holidays: {}, show: 'auto' });
    });

    test('writes the New Year range without years, like every other holiday', async () => {
      const i18n = require('../../src/i18n.js');
      try {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        await settings.openSettings();
        const text = () => document.querySelector('[data-holiday-dates="new-year"]').textContent;
        // Across the turn of the year a date range would add both years ("Dec 27, 2026 – Jan 2, 2027").
        expect(text()).toMatch(/^Dec \d{1,2}\s*–\s*Jan \d{1,2}$/);
        expect(document.querySelector('[data-holiday-dates="halloween"]').textContent).toMatch(
          /^Oct 1\s*–\s*31$/
        );

        i18n.setLocaleBootstrap({ activeLocale: 'de', messages: {} });
        await Promise.resolve();
        expect(text()).not.toMatch(/\d{4}/);
        expect(text()).toMatch(/Dez/);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    test('writes the holiday dates and the status line in the new language while Settings is open', async () => {
      const i18n = require('../../src/i18n.js');
      try {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        await settings.openSettings();
        const show = document.getElementById('seasonal-show');
        show.value = 'halloween';
        change(show);
        const dates = document.querySelector('[data-holiday-dates="halloween"]');
        const status = document.getElementById('seasonal-status');
        expect(dates.textContent).toMatch(/Oct/);
        expect(status.textContent).toMatch(/^Showing Halloween until /);

        i18n.setLocaleBootstrap({
          activeLocale: 'de',
          messages: {
            'Showing {{holiday}} until {{time}}.': 'Zeige {{holiday}} bis {{time}}.',
            Halloween: 'Halloween',
          },
        });
        // The locale observer runs as a microtask after <html lang> changes.
        await Promise.resolve();

        expect(dates.textContent).toMatch(/Okt/);
        expect(dates.textContent).not.toMatch(/Oct/);
        expect(status.textContent).toMatch(/^Zeige Halloween bis /);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    test('previews choices live and saves them, including holidays switched off', async () => {
      await settings.openSettings();
      const colors = document.getElementById('seasonal-colors');
      const show = document.getElementById('seasonal-show');
      const christmas = document.querySelector('input[data-holiday="christmas"]');
      colors.checked = false;
      change(colors);
      show.value = 'halloween';
      change(show);
      christmas.checked = false;
      change(christmas);

      expect(mockUiUtils.applyUiPreferences).toHaveBeenLastCalledWith(
        expect.objectContaining({
          seasonal: {
            colors: false,
            holidays: { christmas: false },
            show: 'halloween',
            showUntil: expect.any(Number),
          },
        })
      );
      // Picking a holiday shows it for a day.
      const previewUntil = mockUiUtils.applyUiPreferences.mock.lastCall[0].seasonal.showUntil;
      expect(previewUntil - Date.now()).toBeGreaterThan(23 * 60 * 60 * 1000);
      expect(document.getElementById('seasonal-status').textContent).toMatch(
        /^Showing Halloween until .+\.$/
      );
      expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();

      await settings.saveSettings();

      // The day counts from Save.
      expect(state.CONFIG.ui.seasonal).toEqual({
        colors: false,
        holidays: { christmas: false },
        show: 'halloween',
        showUntil: expect.any(Number),
      });
      const { showUntil } = state.CONFIG.ui.seasonal;
      expect(showUntil).toBeGreaterThanOrEqual(previewUntil);
      await settings.openSettings();
      expect(colors.checked).toBe(false);
      expect(show.value).toBe('halloween');
      expect(christmas.checked).toBe(false);

      // Saving again keeps the pick's original end time rather than extending it.
      await settings.saveSettings();
      expect(state.CONFIG.ui.seasonal.showUntil).toBe(showUntil);
    });

    test('a colour pick shows through holiday colours until a seasonal control is touched', async () => {
      await settings.openSettings();
      mockUiUtils.suspendSeasonalColors.mockClear();
      document.querySelector('#theme-options [data-theme="rose"]').click();
      expect(mockUiUtils.suspendSeasonalColors).toHaveBeenLastCalledWith(true);
      expect(mockUiUtils.applyAccentTheme).toHaveBeenLastCalledWith('rose');

      const colors = document.getElementById('seasonal-colors');
      colors.checked = false;
      change(colors);
      expect(mockUiUtils.suspendSeasonalColors).toHaveBeenLastCalledWith(false);

      mockUiUtils.suspendSeasonalColors.mockClear();
      settings.closeSettings();
      expect(mockUiUtils.suspendSeasonalColors).toHaveBeenCalledWith(false);
    });

    test('saves the switch once the user flips it, and greys out the options', async () => {
      await settings.openSettings();
      const enabled = document.getElementById('seasonal-enabled');
      enabled.checked = false;
      change(enabled);

      expect(document.getElementById('seasonal-colors').disabled).toBe(true);
      expect(document.getElementById('seasonal-status').classList.contains('hidden')).toBe(true);

      await settings.saveSettings();
      expect(state.CONFIG.ui.seasonal.enabled).toBe(false);
    });

    test('turns the default off along with the high contrast preset', async () => {
      await settings.openSettings();
      const preset = document.getElementById('readable-preset');
      preset.checked = true;
      change(preset);

      expect(document.getElementById('seasonal-enabled').checked).toBe(false);
      await settings.saveSettings();
      expect(state.CONFIG.ui.seasonal.enabled).toBeUndefined();
    });

    test('cancel puts the saved seasonal settings back', async () => {
      state.CONFIG.ui.seasonal = { show: 'christmas' };
      await settings.openSettings();
      const show = document.getElementById('seasonal-show');
      show.value = 'auto';
      change(show);

      settings.closeSettings();

      expect(mockUiUtils.applyUiPreferences).toHaveBeenLastCalledWith(
        expect.objectContaining({ seasonal: { show: 'christmas' } })
      );
    });
  });

  describe('the check for updates button', () => {
    const i18n = require('../../src/i18n.js');
    const GERMAN = { 'Check for updates': 'Nach Updates suchen' };
    const label = () => document.getElementById('check-updates-text');

    beforeEach(() => {
      // The label sits in a span the update UI owns, which translateDocument() does not reach: the
      // two places that write it are Settings opening and the language changing while it is open.
      document
        .getElementById('settings-modal')
        .insertAdjacentHTML(
          'beforeend',
          '<button id="check-updates-btn"><span id="check-updates-text"></span></button>'
        );
    });

    afterEach(() => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
    });

    test('opens in the language of the interface', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: GERMAN });
      await settings.openSettings();

      expect(label().textContent).toBe('Nach Updates suchen');
    });

    test('follows a language change while Settings is open', async () => {
      await settings.openSettings();
      expect(label().textContent).toBe('Check for updates');

      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: GERMAN });
      // The locale observer runs as a microtask after <html lang> changes.
      await Promise.resolve();

      expect(label().textContent).toBe('Nach Updates suchen');
    });
  });

  describe('the keyring notice', () => {
    const notice = () => document.getElementById('secure-storage-notice');
    const openWithIntegration = async (info, hooks) => {
      window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue(info);
      await settings.openSettings(hooks);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    afterEach(() => {
      delete window.electronAPI.getDesktopIntegration;
    });

    test('shows in General while a Linux session has no unlocked keyring', async () => {
      await openWithIntegration({ platform: 'linux', secureStorageAvailable: false });
      expect(notice().classList.contains('hidden')).toBe(false);
    });

    test.each([
      ['a keyring is running', { platform: 'linux', secureStorageAvailable: true }],
      ['another system', { platform: 'win32', secureStorageAvailable: false }],
      ['the status is unknown', {}],
    ])('stays hidden when %s', async (_label, info) => {
      await openWithIntegration(info);
      expect(notice().classList.contains('hidden')).toBe(true);
    });

    test('goes away once the keyring is there on the next open', async () => {
      await openWithIntegration({ platform: 'linux', secureStorageAvailable: false });
      settings.closeSettings();
      await openWithIntegration({ platform: 'linux', secureStorageAvailable: true });
      expect(notice().classList.contains('hidden')).toBe(true);
    });

    describe('the choice to stay signed in without one', () => {
      const noKeyring = { platform: 'linux', secureStorageAvailable: false };
      const row = () => document.getElementById('keep-sign-in-row');
      const box = () => document.getElementById('keep-sign-in-without-keyring');
      const passphraseNotice = () => document.getElementById('secure-storage-passphrase-notice');
      const settle = async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      };
      const tick = async (checked) => {
        box().checked = checked;
        box().dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
      };
      // The config main answers with: the choice is there when on, and absent when off.
      const withChoice = (enabled) => {
        const { keepSignInWithoutKeyring: _was, ...homeAssistant } = state.CONFIG.homeAssistant;
        if (enabled) homeAssistant.keepSignInWithoutKeyring = true;
        return { ...state.CONFIG, homeAssistant };
      };

      beforeEach(() => {
        mockElectronAPI.setKeepSignInWithoutKeyring = jest.fn(async (enabled) => ({
          success: true,
          config: withChoice(enabled),
        }));
      });
      test('is offered, unticked, only while there is no keyring', async () => {
        await openWithIntegration(noKeyring);
        expect(row().classList.contains('hidden')).toBe(false);
        expect(box().checked).toBe(false);
        expect(passphraseNotice().classList.contains('hidden')).toBe(true);

        settings.closeSettings();
        await openWithIntegration({ platform: 'linux', secureStorageAvailable: true });
        expect(row().classList.contains('hidden')).toBe(true);
      });

      test('turns on only once the warning is accepted, and the notice gives way to it', async () => {
        await openWithIntegration(noKeyring);
        mockDialogs.showConfirm.mockClear();

        await tick(true);

        expect(mockDialogs.showConfirm).toHaveBeenCalledTimes(1);
        expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
          'Stay signed in without a keyring?',
          expect.stringContaining('any program you run can read it'),
          expect.objectContaining({ confirmText: 'Stay signed in' })
        );
        expect(mockElectronAPI.setKeepSignInWithoutKeyring).toHaveBeenCalledWith(true);
        expect(state.CONFIG.homeAssistant.keepSignInWithoutKeyring).toBe(true);
        expect(box().checked).toBe(true);
        // Never disabled: the keyboard keeps its place on it, and the warning returns there.
        expect(box().disabled).toBe(false);
        expect(mockDialogs.showConfirm.mock.calls[0][2].focusFallback).toBe(box());
        // The sign-in is remembered now; the sync passphrase still is not, and that is still said.
        expect(notice().classList.contains('hidden')).toBe(true);
        expect(passphraseNotice().classList.contains('hidden')).toBe(false);
      });

      test('ignores a second change while the first is waiting on its warning', async () => {
        await openWithIntegration(noKeyring);
        let answer;
        mockDialogs.showConfirm.mockClear();
        mockDialogs.showConfirm.mockImplementationOnce(
          () => new Promise((resolve) => (answer = resolve))
        );

        await tick(true);
        expect(box().checked).toBe(false);
        await tick(true);

        expect(mockDialogs.showConfirm).toHaveBeenCalledTimes(1);
        answer(true);
        await settle();
        expect(mockElectronAPI.setKeepSignInWithoutKeyring).toHaveBeenCalledTimes(1);
        expect(box().checked).toBe(true);
      });

      test('stays off when the warning is declined', async () => {
        await openWithIntegration(noKeyring);
        mockDialogs.showConfirm.mockResolvedValueOnce(false);

        await tick(true);

        expect(mockElectronAPI.setKeepSignInWithoutKeyring).not.toHaveBeenCalled();
        expect(box().checked).toBe(false);
        expect(notice().classList.contains('hidden')).toBe(false);
      });

      test('turns off without a warning, and stays in view to be turned on again', async () => {
        state.setConfig(withChoice(true));
        await openWithIntegration(noKeyring);
        expect(box().checked).toBe(true);
        mockDialogs.showConfirm.mockClear();

        await tick(false);

        expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
        expect(mockElectronAPI.setKeepSignInWithoutKeyring).toHaveBeenCalledWith(false);
        expect(state.CONFIG.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
        expect(box().checked).toBe(false);
        expect(row().classList.contains('hidden')).toBe(false);
        expect(notice().classList.contains('hidden')).toBe(false);
        expect(passphraseNotice().classList.contains('hidden')).toBe(true);
      });

      test('shows what is saved, and why, when main cannot make the change', async () => {
        state.setConfig(withChoice(true));
        await openWithIntegration(noKeyring);
        mockElectronAPI.setKeepSignInWithoutKeyring = jest.fn(async () => ({
          success: false,
          error: 'Could not delete the saved sign-in file: busy',
          config: withChoice(true),
        }));

        await tick(false);

        expect(box().checked).toBe(true);
        expect(mockDialogs.showToast).toHaveBeenCalledWith(
          'Could not delete the saved sign-in file: busy',
          'error',
          6000
        );
      });

      test('is carried back unchanged by Save, which cannot set it', async () => {
        await openWithIntegration(noKeyring);
        await tick(true);
        mockElectronAPI.updateConfig.mockClear();

        await settings.saveSettings();

        // Main keeps its own copy of the choice; the form only carries back what it was given.
        const saved = mockElectronAPI.updateConfig.mock.calls.at(-1)?.[0];
        expect(saved?.homeAssistant?.keepSignInWithoutKeyring).toBe(true);
      });
    });

    describe('beside a token that has to be entered again', () => {
      const noKeyring = { platform: 'linux', secureStorageAvailable: false };
      const status = () => document.getElementById('ha-oauth-status');
      let connection;
      const hooks = { initUpdateUI: jest.fn(), getConnectionState: () => connection };
      const needsToken = (tokenReason, reason) => ({
        status: 'disconnected',
        reason,
        needsToken: true,
        tokenReason,
      });

      test.each([
        [
          'encryption_unavailable',
          'The saved Home Assistant token cannot be read until the system keyring is running and unlocked. Start or unlock it, then restart the widget.',
        ],
        [
          'not_persisted',
          'No unlocked system keyring (Secret Service) was found when the access token was entered, so it was not saved. Enter it again, and start gnome-keyring or KWallet so it is remembered.',
        ],
      ])(
        'says the missing keyring once, in the line above the field (%s)',
        async (tokenReason, reason) => {
          connection = needsToken(tokenReason, reason);
          await openWithIntegration(noKeyring, hooks);

          expect(status().textContent).toBe(reason);
          expect(notice().classList.contains('hidden')).toBe(true);
        }
      );

      test('keeps the notice when the token was lost for another reason', async () => {
        // The token line says this computer cannot decrypt it; only the notice says a new one
        // will not be remembered either.
        connection = needsToken('decryption_failed', 'This computer cannot decrypt the token.');
        await openWithIntegration(noKeyring, hooks);

        expect(notice().classList.contains('hidden')).toBe(false);
      });

      test('brings the notice back once a token is entered and the keyring is still missing', async () => {
        connection = needsToken('not_persisted', 'The access token was not saved.');
        await openWithIntegration(noKeyring, hooks);
        expect(notice().classList.contains('hidden')).toBe(true);

        connection = { status: 'connected', reason: '' };
        settings.refreshHomeAssistantAuthStatus();

        expect(notice().classList.contains('hidden')).toBe(false);
      });
    });
  });

  describe('Desktop integration controls', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div id="desktop-integration" hidden>
          <select id="desktop-bindings-format"><option value="lua">Lua</option><option value="hyprlang">Hyprlang</option></select>
          <textarea id="desktop-bindings"></textarea>
          <button id="desktop-bindings-copy"></button>
          <button id="desktop-integration-refresh"></button>
          <p id="desktop-integration-status"></p>
          <p id="desktop-integration-legacy" hidden></p>
        </div>`
      );
      mockUiUtils.copyTextToClipboard.mockClear();
    });

    afterEach(() => {
      delete window.electronAPI.getDesktopIntegration;
    });

    describe('says what was last received in words, not ids', () => {
      const show = async (info) => {
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue({
          hyprland: true,
          shortcuts: [{ binding: 'bind', legacyBinding: 'bind' }],
          appId: 'ha-desktop-widget',
          ...info,
        });
        await settings.initializePopupHotkey();
        await document.getElementById('desktop-integration-refresh').onclick();
        return {
          status: document.getElementById('desktop-integration-status').textContent,
          legacy: document.getElementById('desktop-integration-legacy').textContent,
        };
      };

      test('names the popup hotkey, not popup-toggle', async () => {
        const { status } = await show({
          lastActivation: { id: 'popup-toggle', at: 'just now' },
        });
        expect(status).toBe('Last shortcut received: Popup hotkey at just now');
      });

      test('names an entity hotkey by the entity, and falls back to its id', async () => {
        state.STATES['light.desk_lamp'] = {
          entity_id: 'light.desk_lamp',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp' },
        };
        const known = await show({ lastActivation: { id: 'entity.light.desk_lamp', at: 'x' } });
        expect(known.status).toBe('Last shortcut received: Desk lamp at x');
        const unknown = await show({ lastActivation: { id: 'entity.light.gone', at: 'x' } });
        expect(unknown.status).toBe('Last shortcut received: light.gone at x');
        delete state.STATES['light.desk_lamp'];
      });

      test('builds the retired-app-id warning from its parts, in the interface language', async () => {
        const { legacy } = await show({
          lastActivation: null,
          legacyActivation: {
            legacyAppId: 'ha_desktop_widget',
            id: 'popup-toggle',
            binding: 'bind = SUPER, H, global, ha-desktop-widget:popup-toggle',
          },
        });
        expect(legacy).toBe(
          'Hyprland sent “Popup hotkey” through the old app name “ha_desktop_widget”. That still works for now; change the bind to “ha-desktop-widget:popup-toggle”, for example: bind = SUPER, H, global, ha-desktop-widget:popup-toggle'
        );
        const noExample = await show({
          lastActivation: null,
          legacyActivation: { legacyAppId: 'ha_desktop_widget', id: 'popup-toggle', binding: '' },
        });
        expect(noExample.legacy).toBe(
          'Hyprland sent “Popup hotkey” through the old app name “ha_desktop_widget”. That still works for now; change the bind to “ha-desktop-widget:popup-toggle”.'
        );
      });
    });

    test.each([{ hyprland: false }, null])(
      'keeps refresh and copy working after detection returns %p',
      async (initialInfo) => {
        const info = {
          hyprland: true,
          shortcuts: [{ binding: 'lua binding', legacyBinding: 'legacy binding' }],
          lastActivation: { id: 'popup', at: '12:00' },
          legacyActivation: { notice: 'Replace the old binding' },
        };
        window.electronAPI.getDesktopIntegration = jest
          .fn()
          .mockResolvedValueOnce(initialInfo)
          .mockResolvedValue(info);
        await settings.initializePopupHotkey();
        const panel = document.getElementById('desktop-integration');
        const refresh = document.getElementById('desktop-integration-refresh');
        const copy = document.getElementById('desktop-bindings-copy');
        const output = document.getElementById('desktop-bindings');
        expect(panel.hidden).toBe(true);
        expect(typeof refresh.onclick).toBe('function');
        output.value = 'displayed bindings';
        copy.click();
        expect(mockUiUtils.copyTextToClipboard).toHaveBeenCalledWith('displayed bindings');

        await refresh.onclick();
        expect(panel.hidden).toBe(false);
        expect(output.value).toBe('lua binding');
        expect(document.getElementById('desktop-integration-status').textContent).toBe(
          'Last shortcut received: popup at 12:00'
        );
        expect(document.getElementById('desktop-integration-legacy').hidden).toBe(false);
        const format = document.getElementById('desktop-bindings-format');
        format.value = 'hyprlang';
        format.dispatchEvent(new Event('change'));
        await refresh.onclick();
        copy.click();
        expect(mockUiUtils.copyTextToClipboard).toHaveBeenLastCalledWith('legacy binding');
        expect(mockUiUtils.copyTextToClipboard).toHaveBeenCalledTimes(2);
        expect(window.electronAPI.getDesktopIntegration).toHaveBeenCalledTimes(3);

        window.electronAPI.getDesktopIntegration.mockResolvedValueOnce({ hyprland: false });
        await refresh.onclick();
        expect(panel.hidden).toBe(true);
        await refresh.onclick();
        expect(panel.hidden).toBe(false);
        expect(output.value).toBe('legacy binding');
      }
    );

    test('binds controls while desktop detection is still pending', async () => {
      let resolveInfo;
      window.electronAPI.getDesktopIntegration = jest.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveInfo = resolve;
        })
      );
      const initialization = settings.initializePopupHotkey();
      await Promise.resolve();
      const refreshHandler = document.getElementById('desktop-integration-refresh').onclick;
      const copyHandler = document.getElementById('desktop-bindings-copy').onclick;
      resolveInfo({ hyprland: false });
      await initialization;
      expect(typeof refreshHandler).toBe('function');
      expect(typeof copyHandler).toBe('function');
    });

    test('confirms a copy and falls back to manual selection when copying fails', async () => {
      window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue({
        hyprland: true,
        shortcuts: [{ binding: 'lua binding' }],
      });
      await settings.initializePopupHotkey();
      const copy = document.getElementById('desktop-bindings-copy');
      const output = document.getElementById('desktop-bindings');

      mockDialogs.showToast.mockClear();
      await copy.onclick();
      expect(mockUiUtils.copyTextToClipboard).toHaveBeenCalledWith('lua binding');
      expect(mockDialogs.showToast).toHaveBeenCalledWith('Bindings copied', 'success');
      expect(document.activeElement).not.toBe(output);

      mockUiUtils.copyTextToClipboard.mockResolvedValueOnce(false);
      await copy.onclick();
      expect(document.activeElement).toBe(output);
      expect(output.selectionStart).toBe(0);
      expect(output.selectionEnd).toBe('lua binding'.length);
      expect(mockDialogs.showToast).toHaveBeenLastCalledWith(
        'Select and copy the bindings manually.',
        'info'
      );
    });
  });

  describe('Profile Sync Settings', () => {
    test('copies the selected Hyprland format and keeps it selected after refresh', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div id="desktop-integration" hidden>
          <select id="desktop-bindings-format"><option value="lua">Lua</option><option value="hyprlang">Hyprlang</option></select>
          <textarea id="desktop-bindings"></textarea>
          <button id="desktop-bindings-copy"></button>
          <button id="desktop-integration-refresh"></button>
          <p id="desktop-integration-status"></p>
        </div>`
      );
      window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue({
        hyprland: true,
        shortcuts: [{ binding: 'lua binding', legacyBinding: 'legacy binding' }],
      });
      mockUiUtils.copyTextToClipboard.mockClear();
      await settings.initializePopupHotkey();
      const format = document.getElementById('desktop-bindings-format');
      const output = document.getElementById('desktop-bindings');
      expect(output.value).toBe('lua binding');
      format.value = 'hyprlang';
      format.dispatchEvent(new Event('change'));
      expect(output.value).toBe('legacy binding');
      document.getElementById('desktop-bindings-copy').click();
      expect(mockUiUtils.copyTextToClipboard).toHaveBeenCalledWith('legacy binding');
      await document.getElementById('desktop-integration-refresh').onclick();
      expect(output.value).toBe('legacy binding');
      delete window.electronAPI.getDesktopIntegration;
    });

    describe('Cloud Sync', () => {
      const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
      const hidden = (id) => document.getElementById(id).classList.contains('hidden');
      const resetCloudAccount = () =>
        mockElectronAPI.getCloudSyncAccount.mockResolvedValue({
          success: true,
          available: false,
          signedIn: false,
          providers: [],
        });
      beforeEach(resetCloudAccount);
      afterEach(resetCloudAccount);
      const cloudAccount = (overrides = {}) => ({
        success: true,
        available: true,
        signedIn: true,
        email: 'me@x.io',
        provider: 'google',
        providers: ['google', 'github'],
        billingAvailable: true,
        account: {
          entitled: true,
          entitlementReason: 'trial',
          trialEndsAt: Date.UTC(2026, 8, 15),
          hasBillingAccount: false,
        },
        error: '',
        ...overrides,
      });

      test('is offered only when this build knows the service', async () => {
        await settings.openSettings();
        await flush();
        const option = () =>
          document.querySelector('#profile-sync-provider option[value="hostedAccount"]');
        expect(option()).toBeNull();

        mockElectronAPI.getCloudSyncAccount.mockResolvedValue(
          cloudAccount({ signedIn: false, account: null })
        );
        await settings.openSettings();
        await flush();
        expect(option().textContent).toBe('HA Desktop Widget Cloud');
      });

      test('replaces the folder with sign-in, and signs in with the chosen account', async () => {
        mockElectronAPI.getCloudSyncAccount.mockResolvedValue(
          cloudAccount({ signedIn: false, account: null, providers: ['google'] })
        );
        await settings.openSettings();
        await flush();
        const provider = document.getElementById('profile-sync-provider');
        provider.value = 'hostedAccount';
        provider.dispatchEvent(new Event('change'));
        await flush();

        expect(hidden('profile-sync-folder-row')).toBe(true);
        expect(hidden('profile-sync-cloud-account')).toBe(false);
        expect(hidden('profile-sync-cloud-encryption-help')).toBe(false);
        expect(hidden('profile-sync-cloud-google')).toBe(false);
        // Not offered by this service.
        expect(hidden('profile-sync-cloud-github')).toBe(true);
        expect(document.getElementById('profile-sync-cloud-summary').textContent).toContain(
          'Sign in to keep your settings in sync'
        );

        mockElectronAPI.getCloudSyncAccount.mockResolvedValue(cloudAccount());
        document.getElementById('profile-sync-cloud-google').click();
        await flush();
        await flush();
        expect(mockElectronAPI.signInToCloudSync).toHaveBeenCalledWith('google');
        expect(hidden('profile-sync-cloud-signed-in')).toBe(false);
        const summary = document.getElementById('profile-sync-cloud-summary').textContent;
        expect(summary).toContain('Signed in as me@x.io.');
        expect(summary).toContain('Free trial until');
        expect(document.getElementById('profile-sync-cloud-billing').textContent).toBe('Subscribe');
      });

      test('shows the subscription and opens its billing page', async () => {
        mockElectronAPI.getCloudSyncAccount.mockResolvedValue(
          cloudAccount({
            account: {
              entitled: true,
              entitlementReason: 'subscription',
              subscriptionStatus: 'active',
              currentPeriodEnd: Date.UTC(2027, 8, 1),
              hasBillingAccount: true,
            },
          })
        );
        state.CONFIG.profileSync = buildProfileSync({ enabled: true, provider: 'hostedAccount' });
        await settings.openSettings();
        await flush();
        expect(document.getElementById('profile-sync-provider').value).toBe('hostedAccount');
        expect(document.getElementById('profile-sync-cloud-summary').textContent).toContain(
          'Subscribed through'
        );
        const billing = document.getElementById('profile-sync-cloud-billing');
        expect(billing.textContent).toBe('Manage subscription');
        billing.click();
        await flush();
        expect(mockElectronAPI.openCloudSyncBilling).toHaveBeenCalled();
      });

      test('keeps a saved Cloud Sync choice even before the service answers', async () => {
        state.CONFIG.profileSync = buildProfileSync({
          enabled: true,
          provider: 'hostedAccount',
          cloudFilePath: '/tmp/old-folder/ha-widget-profile-sync.json',
        });
        await settings.openSettings();
        expect(document.getElementById('profile-sync-provider').value).toBe('hostedAccount');
        await flush();
        expect(document.getElementById('profile-sync-cloud-summary').textContent).toBe(
          'Cloud Sync is not available in this version of the app.'
        );

        await settings.saveSettings();
        const saved = mockElectronAPI.updateConfig.mock.calls.at(-1)[0].profileSync;
        // No folder is needed, and the folder-sync path is kept for switching back.
        expect(saved).toMatchObject({
          provider: 'hostedAccount',
          cloudFilePath: '/tmp/old-folder/ha-widget-profile-sync.json',
        });
      });

      test('signing out and deleting the account ask first', async () => {
        mockElectronAPI.getCloudSyncAccount.mockResolvedValue(cloudAccount());
        state.CONFIG.profileSync = buildProfileSync({ enabled: true, provider: 'hostedAccount' });
        await settings.openSettings();
        await flush();

        mockDialogs.showConfirm.mockResolvedValueOnce(false);
        document.getElementById('profile-sync-cloud-delete').click();
        await flush();
        expect(mockElectronAPI.deleteCloudSyncAccount).not.toHaveBeenCalled();

        mockDialogs.showConfirm.mockResolvedValueOnce(true);
        document.getElementById('profile-sync-cloud-sign-out').click();
        await flush();
        await flush();
        expect(mockElectronAPI.signOutOfCloudSync).toHaveBeenCalled();
      });

      test('lists signed-in devices and signs out one or all the others after asking', async () => {
        mockElectronAPI.getCloudSyncAccount.mockResolvedValue(cloudAccount());
        const devices = [
          {
            id: 'this-one',
            name: 'Linux',
            signedInAt: Date.UTC(2026, 10, 3),
            lastUsedAt: Date.now(),
            current: true,
          },
          {
            id: 'lost-laptop',
            name: 'Windows',
            signedInAt: Date.UTC(2026, 9, 1),
            lastUsedAt: Date.UTC(2026, 10, 20),
            current: false,
          },
        ];
        mockElectronAPI.listCloudSyncDevices.mockResolvedValue({ success: true, devices });
        state.CONFIG.profileSync = buildProfileSync({ enabled: true, provider: 'hostedAccount' });
        await settings.openSettings();
        await flush();
        await flush();

        const row = document.getElementById('profile-sync-cloud-devices');
        expect(row.classList.contains('hidden')).toBe(false);
        const items = [...row.querySelectorAll('.profile-sync-device')];
        expect(
          items.map((item) => item.querySelector('.profile-sync-device-name').textContent)
        ).toEqual(['LinuxThis computer', 'Windows']);
        expect(items[1].querySelector('.profile-sync-device-when').textContent).toContain(
          'Last used'
        );
        // This computer signs out with the account's own Sign out button, not from the list.
        expect(items[0].querySelector('button')).toBeNull();

        mockDialogs.showConfirm.mockResolvedValueOnce(false);
        items[1].querySelector('button').click();
        await flush();
        expect(mockElectronAPI.signOutCloudSyncDevice).not.toHaveBeenCalled();

        mockDialogs.showConfirm.mockResolvedValueOnce(true);
        items[1].querySelector('button').click();
        await flush();
        await flush();
        expect(mockElectronAPI.signOutCloudSyncDevice).toHaveBeenCalledWith('lost-laptop');

        const others = document.getElementById('profile-sync-cloud-sign-out-others');
        expect(others.classList.contains('hidden')).toBe(false);
        mockDialogs.showConfirm.mockResolvedValueOnce(true);
        mockElectronAPI.listCloudSyncDevices.mockResolvedValue({
          success: true,
          devices: [devices[0]],
        });
        others.click();
        await flush();
        await flush();
        expect(mockElectronAPI.signOutOtherCloudSyncDevices).toHaveBeenCalled();
        expect(others.classList.contains('hidden')).toBe(true);
        expect(document.getElementById('profile-sync-cloud-devices-status').textContent).toBe(
          'No other computers are signed in.'
        );

        // Switching to a folder hides the account's devices with the rest of Cloud Sync.
        const provider = document.getElementById('profile-sync-provider');
        provider.value = 'cloudFile';
        provider.dispatchEvent(new Event('change'));
        expect(row.classList.contains('hidden')).toBe(true);
      });
    });

    test('handles a sync status event before renderer configuration has loaded', () => {
      const config = state.CONFIG;
      const status = buildProfileSyncStatus({ enabled: true });
      state.setConfig(null);

      expect(() => settings.handleProfileSyncStatusUpdate(status)).not.toThrow();
      expect(state.CONFIG).toBeNull();

      state.setConfig(config);
      settings.handleProfileSyncStatusUpdate(status);
      expect(document.getElementById('profile-sync-status').textContent).toContain(
        'Not synced yet.'
      );
    });

    test('says when the sync file held an older copy rather than another computer’s edit', () => {
      settings.handleProfileSyncStatusUpdate(
        buildProfileSyncStatus({
          enabled: true,
          lastSyncStatus: 'success',
          lastSuccessfulSyncAt: '2026-02-23T10:00:00.000Z',
          lastRunSummary: {
            pushed: ['visualPersonalization'],
            pulled: [],
            replacedLocal: [],
            replacedRemote: [],
            staleRemote: ['visualPersonalization'],
          },
        })
      );
      const statusText = document.getElementById('profile-sync-status').textContent;
      expect(statusText).toContain('The sync file held an older copy of Appearance');
      expect(statusText).not.toContain('Both computers changed');
    });

    test('should hydrate profile sync controls and status', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        enabled: true,
        provider: 'googleDrive',
        cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
        syncScope: {
          preset: 'visual',
          sections: {
            quickAccessLayout: false,
            visualPersonalization: true,
            automationAlerts: false,
            connectionMediaPreferences: false,
          },
        },
        intervalMinutes: 15,
        encryptionEnabled: true,
        rememberPassphrase: true,
      });
      state.setConfig(config);

      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          provider: 'googleDrive',
          cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
          syncScope: {
            preset: 'visual',
            sections: {
              quickAccessLayout: false,
              visualPersonalization: true,
              automationAlerts: false,
              connectionMediaPreferences: false,
            },
          },
          intervalMinutes: 15,
          encryptionEnabled: true,
          rememberPassphrase: true,
          passphraseEncrypted: true,
          passphraseStored: true,
          lastSyncAt: '2026-02-23T10:00:00.000Z',
          lastSuccessfulSyncAt: '2026-02-23T10:00:00.000Z',
          lastRemoteUpdatedAt: '2026-02-23T09:00:00.000Z',
          lastRemoteUpdatedByThisDevice: false,
          lastSyncStatus: 'success',
          lastSyncError: '',
          needsResolution: false,
          inFlight: false,
        })
      );

      await settings.openSettings();

      expect(document.getElementById('profile-sync-enabled').checked).toBe(true);
      expect(document.getElementById('profile-sync-provider').value).toBe('googleDrive');
      expect(document.getElementById('profile-sync-folder-path').value).toBe('/tmp/shared-folder');
      expect(document.getElementById('profile-sync-scope-preset').value).toBe('visual');
      expect(document.getElementById('profile-sync-interval').value).toBe('15');
      expect(document.getElementById('profile-sync-settings').classList.contains('hidden')).toBe(
        false
      );
      const statusText = document.getElementById('profile-sync-status').textContent;
      expect(statusText).toContain('Up to date. Last synced');
      expect(statusText).toContain('Another computer last changed the sync file');
      expect(
        document.getElementById('profile-sync-clear-passphrase').classList.contains('hidden')
      ).toBe(false);
    });

    test('should derive root folder when sync file is at POSIX root', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        enabled: true,
        provider: 'cloudFile',
        cloudFilePath: '/ha-widget-profile-sync.json',
      });
      state.setConfig(config);
      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          provider: 'cloudFile',
          cloudFilePath: '/ha-widget-profile-sync.json',
        })
      );

      await settings.openSettings();

      expect(document.getElementById('profile-sync-folder-path').value).toBe('/');
    });

    test('should derive drive root folder when sync file is at Windows root', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        enabled: true,
        provider: 'cloudFile',
        cloudFilePath: 'C:\\ha-widget-profile-sync.json',
      });
      state.setConfig(config);
      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          provider: 'cloudFile',
          cloudFilePath: 'C:\\ha-widget-profile-sync.json',
        })
      );

      await settings.openSettings();

      expect(document.getElementById('profile-sync-folder-path').value).toBe('C:\\');
    });

    test('should persist profile sync config and passphrase', async () => {
      mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
        success: true,
        remembered: true,
        encrypted: true,
      });

      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'icloudDrive';
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-interval').value = '5';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'abcd1234';
      document.getElementById('profile-sync-remember-passphrase').checked = true;
      document.getElementById('profile-sync-scope-preset').value = 'custom';
      document.getElementById('profile-sync-scope-preset').dispatchEvent(new Event('change'));
      document.getElementById('profile-sync-scope-quick-access-layout').checked = true;
      document.getElementById('profile-sync-scope-visual-personalization').checked = false;
      document.getElementById('profile-sync-scope-automation-alerts').checked = false;
      document.getElementById('profile-sync-scope-connection-media-preferences').checked = true;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync).toEqual(
        expect.objectContaining({
          enabled: true,
          provider: 'icloudDrive',
          cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
          syncScope: {
            preset: 'custom',
            sections: {
              quickAccessLayout: true,
              visualPersonalization: false,
              automationAlerts: false,
              connectionMediaPreferences: true,
            },
          },
          intervalMinutes: 5,
          encryptionEnabled: true,
          rememberPassphrase: true,
        })
      );
      expect(mockElectronAPI.setProfileSyncPassphrase).toHaveBeenCalledWith('abcd1234', true, true);
    });

    test('should persist the passphrase after saving encrypted sync config', async () => {
      mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
        success: true,
        remembered: true,
        encrypted: true,
      });

      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'persist-first';
      document.getElementById('profile-sync-remember-passphrase').checked = true;

      await settings.saveSettings();

      // The config is persisted before the keychain write so a failed save can never
      // overwrite a previously stored secret.
      expect(mockElectronAPI.updateConfig.mock.invocationCallOrder[0]).toBeLessThan(
        mockElectronAPI.setProfileSyncPassphrase.mock.invocationCallOrder[0]
      );
      expect(state.CONFIG.profileSync).toEqual(
        expect.objectContaining({
          rememberPassphrase: true,
          passphraseEncrypted: true,
        })
      );
    });

    test('does not store the passphrase when config persistence fails', async () => {
      await settings.openSettings();

      window.electronAPI.updateConfig.mockRejectedValueOnce(new Error('disk unavailable'));

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'icloudDrive';
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-interval').value = '5';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'abcd1234';
      document.getElementById('profile-sync-remember-passphrase').checked = true;

      await settings.saveSettings();

      // The old secret must never be overwritten when the settings did not persist.
      expect(mockElectronAPI.setProfileSyncPassphrase).not.toHaveBeenCalled();
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Settings could not be saved. No configuration changes were applied.',
        'error',
        4000
      );
    });

    test('saves settings but warns when the passphrase cannot be stored', async () => {
      await settings.openSettings();

      mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
        success: false,
        error: 'Passphrase persistence failed',
      });

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'icloudDrive';
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-interval').value = '5';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'abcd1234';
      document.getElementById('profile-sync-remember-passphrase').checked = true;

      await settings.saveSettings();

      expect(mockElectronAPI.setProfileSyncPassphrase).toHaveBeenCalledWith('abcd1234', true, true);
      // The settings themselves are still persisted even though the secret failed.
      expect(mockElectronAPI.updateConfig).toHaveBeenCalled();
      expect(state.CONFIG.profileSync).toEqual(
        expect.objectContaining({
          enabled: true,
          encryptionEnabled: true,
          cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
        })
      );
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Passphrase persistence failed',
        'warning',
        5000
      );
    });

    test('should fall back to session-only passphrase storage when remember is unavailable', async () => {
      mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
        success: true,
        remembered: false,
        encrypted: false,
      });

      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'session-only';
      document.getElementById('profile-sync-remember-passphrase').checked = true;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync).toEqual(
        expect.objectContaining({
          rememberPassphrase: false,
          passphraseEncrypted: false,
        })
      );
    });

    test('should keep profile sync path valid when folder is root', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'cloudFile';
      document.getElementById('profile-sync-folder-path').value = '/';
      document.getElementById('profile-sync-interval').value = '5';
      document.getElementById('profile-sync-encryption-enabled').checked = false;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync.cloudFilePath).toBe('/ha-widget-profile-sync.json');
    });

    test('should coerce profile sync interval to a positive integer', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'cloudFile';
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-interval').value = '0';
      document.getElementById('profile-sync-encryption-enabled').checked = false;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync.intervalMinutes).toBe(5);
    });

    test('should keep windows drive root valid when building sync path', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'cloudFile';
      document.getElementById('profile-sync-folder-path').value = 'C:\\';
      document.getElementById('profile-sync-interval').value = '5';
      document.getElementById('profile-sync-encryption-enabled').checked = false;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync.cloudFilePath).toBe('C:\\ha-widget-profile-sync.json');
    });

    test('should keep session passphrase when disabling remember with a new typed passphrase', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        enabled: true,
        provider: 'cloudFile',
        cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
        encryptionEnabled: true,
        rememberPassphrase: true,
      });
      state.setConfig(config);

      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          provider: 'cloudFile',
          cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
          encryptionEnabled: true,
          rememberPassphrase: true,
          passphraseStored: true,
        })
      );

      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'cloudFile';
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-interval').value = '5';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'abcd1234';
      document.getElementById('profile-sync-remember-passphrase').checked = false;

      await settings.saveSettings();

      expect(mockElectronAPI.setProfileSyncPassphrase).toHaveBeenCalledWith(
        'abcd1234',
        false,
        true
      );
      expect(mockElectronAPI.clearProfileSyncPassphrase).not.toHaveBeenCalled();
    });

    test('should submit the disabled encryption mode with the current remote passphrase', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        enabled: true,
        provider: 'cloudFile',
        cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
        encryptionEnabled: true,
        rememberPassphrase: false,
      });
      state.setConfig(config);

      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          provider: 'cloudFile',
          cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
          encryptionEnabled: true,
          rememberPassphrase: false,
          passphraseStored: false,
        })
      );
      mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
        success: true,
        remembered: false,
        encrypted: false,
      });

      await settings.openSettings();

      document.getElementById('profile-sync-encryption-enabled').checked = false;
      document.getElementById('profile-sync-passphrase').value = 'current-key';

      await settings.saveSettings();

      expect(mockElectronAPI.setProfileSyncPassphrase).toHaveBeenCalledWith(
        'current-key',
        false,
        false
      );
    });

    test('should forward selected provider when choosing sync folder', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-provider').value = 'syncthing';
      document.getElementById('profile-sync-choose-folder').click();
      await Promise.resolve();

      expect(mockElectronAPI.chooseProfileSyncFolder).toHaveBeenCalledWith('syncthing', '');
    });

    test('opens the folder chooser where the form already points', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-folder-path').value = '/tmp/typed-folder';
      document.getElementById('profile-sync-choose-folder').click();
      await Promise.resolve();

      expect(mockElectronAPI.chooseProfileSyncFolder).toHaveBeenCalledWith(
        'cloudFile',
        '/tmp/typed-folder'
      );
    });

    test('asks before Sync up replaces the sync file', async () => {
      enableSavedProfileSync();
      await settings.openSettings();
      mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({ ok: true });
      mockDialogs.showConfirm.mockResolvedValueOnce(false);

      document.getElementById('profile-sync-push-now').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
        'Sync up',
        expect.stringContaining('Replace the sync file'),
        expect.objectContaining({ confirmText: 'Sync up' })
      );
      expect(mockElectronAPI.runProfileSync).not.toHaveBeenCalled();

      document.getElementById('profile-sync-now').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockElectronAPI.runProfileSync).toHaveBeenCalledWith('auto');
    });

    test('names the differing sections in the first-sync choice', () => {
      settings.handleProfileSyncStatusUpdate(
        buildProfileSyncStatus({
          enabled: true,
          needsResolution: true,
          conflictSections: ['quickAccessLayout', 'visualPersonalization'],
        })
      );
      expect(document.getElementById('profile-sync-resolution').classList).not.toContain('hidden');
      expect(document.getElementById('profile-sync-resolution-text').textContent).toContain(
        'different settings for Quick Access and layout, Appearance'
      );
      expect(document.getElementById('profile-sync-status').textContent).toBe(
        'Waiting for your choice below.'
      );
    });

    test('offers only Keep Local when the conflicting sections are damaged', () => {
      settings.handleProfileSyncStatusUpdate(
        buildProfileSyncStatus({
          enabled: true,
          needsResolution: true,
          conflictSections: ['visualPersonalization'],
          damagedConflictSections: ['visualPersonalization'],
        })
      );
      expect(document.getElementById('profile-sync-resolution-text').textContent).toContain(
        "The sync file's Appearance settings are damaged."
      );
      expect(document.getElementById('profile-sync-resolve-remote').classList).toContain('hidden');
    });

    test('lists sync backups and restores the chosen one', async () => {
      mockElectronAPI.listProfileSyncBackups = jest.fn().mockResolvedValue({
        success: true,
        backups: [
          {
            id: 'remote-profile-1771840800000.json',
            kind: 'remote',
            createdAt: '2026-02-23T10:00:00.000Z',
            sections: ['visualPersonalization'],
          },
        ],
      });
      mockElectronAPI.restoreProfileSyncBackup = jest.fn().mockResolvedValue({
        success: true,
        restored: ['visualPersonalization'],
        config: { ...state.CONFIG, opacity: 0.6 },
      });
      await settings.openSettings();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const select = document.getElementById('profile-sync-backup-select');
      expect(select.disabled).toBe(false);
      expect(select.options[0].textContent).toContain('Sync file, before an upload');
      expect(select.options[0].title).toBe('Contains: Appearance');

      document.getElementById('profile-sync-restore-backup').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockElectronAPI.restoreProfileSyncBackup).toHaveBeenCalledWith(
        'remote-profile-1771840800000.json'
      );
      expect(state.CONFIG.opacity).toBe(0.6);
    });

    test('tells apart why each backup was taken, and what it holds', async () => {
      mockElectronAPI.listProfileSyncBackups = jest.fn().mockResolvedValue({
        success: true,
        backups: [
          {
            id: 'local-profile-3.json',
            kind: 'local',
            reason: 'import',
            createdAt: '2026-02-23T12:00:00.000Z',
            sections: ['visualPersonalization', 'quickAccessLayout'],
          },
          {
            id: 'local-profile-2.json',
            kind: 'local',
            reason: 'restore',
            createdAt: '2026-02-23T11:00:00.000Z',
            sections: ['automationAlerts'],
          },
          {
            id: 'local-profile-1.json',
            kind: 'local',
            reason: 'pull',
            createdAt: '2026-02-23T10:00:00.000Z',
            sections: ['visualPersonalization'],
          },
        ],
      });
      await settings.openSettings();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const select = document.getElementById('profile-sync-backup-select');
      const labels = [...select.options].map((option) => option.textContent);
      expect(labels[0]).toContain('This computer, before an import');
      expect(labels[1]).toContain('This computer, before a restore');
      expect(labels[2]).toContain('This computer, before a sync');
      // The sections are the part that tells similar entries apart and the part a closed
      // select cuts off, so they are in the tooltip and on the line under the list.
      expect(select.options[0].title).toBe('Contains: Appearance, Quick Access and layout');
      const detail = document.getElementById('profile-sync-backup-detail');
      expect(detail.textContent).toBe('Contains: Appearance, Quick Access and layout');
      expect(detail.classList.contains('hidden')).toBe(false);

      select.value = 'local-profile-2.json';
      select.dispatchEvent(new Event('change'));
      expect(detail.textContent).toBe('Contains: Alerts');
    });

    test('the restore confirmation names the backup it applies', async () => {
      mockElectronAPI.listProfileSyncBackups = jest.fn().mockResolvedValue({
        success: true,
        backups: [
          {
            id: 'local-profile-1.json',
            kind: 'local',
            reason: 'pull',
            createdAt: '2026-02-23T10:00:00.000Z',
            sections: ['visualPersonalization'],
          },
        ],
      });
      mockElectronAPI.restoreProfileSyncBackup = jest.fn().mockResolvedValue({ success: true });
      await settings.openSettings();
      await new Promise((resolve) => setTimeout(resolve, 0));
      mockDialogs.showConfirm.mockClear();

      document.getElementById('profile-sync-restore-backup').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockDialogs.showConfirm.mock.calls[0][0]).toMatch(/^Restore the backup from .*2026/);
    });

    test('shows the whole folder as a tooltip and opens the chooser from the field', async () => {
      const longFolder = '/Users/someone/Library/Mobile Documents/com~apple~CloudDocs/Widget/Sync';
      state.CONFIG.profileSync = buildProfileSync({
        enabled: true,
        cloudFilePath: `${longFolder}/ha-widget-profile-sync.json`,
      });
      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          cloudFilePath: `${longFolder}/ha-widget-profile-sync.json`,
        })
      );
      await settings.openSettings();

      const field = document.getElementById('profile-sync-folder-path');
      expect(field.value).toBe(longFolder);
      expect(field.title).toBe(longFolder);

      field.click();
      await Promise.resolve();
      expect(mockElectronAPI.chooseProfileSyncFolder).toHaveBeenCalledWith('cloudFile', longFolder);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(field.title).toBe('/tmp/profile-sync');
    });

    test('describes a restore according to the active sync scope', async () => {
      mockElectronAPI.listProfileSyncBackups = jest.fn().mockResolvedValue({
        success: true,
        backups: [
          {
            id: 'local-profile-1771840800000.json',
            kind: 'local',
            createdAt: '2026-02-23T10:00:00.000Z',
            sections: ['visualPersonalization'],
          },
        ],
      });
      mockElectronAPI.restoreProfileSyncBackup = jest.fn().mockResolvedValue({ success: true });
      await settings.openSettings();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const confirmText = async (profileSync) => {
        state.CONFIG.profileSync = { ...state.CONFIG.profileSync, ...profileSync };
        mockDialogs.showConfirm.mockClear();
        document.getElementById('profile-sync-restore-backup').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        return mockDialogs.showConfirm.mock.calls[0][1];
      };
      const all = { preset: 'all' };
      const partial = { preset: 'visual' };
      const off = await confirmText({ enabled: false, syncScope: all });
      expect(off).toContain('backed up first.');
      expect(off).not.toContain('sync to your other computers');
      expect(await confirmText({ enabled: true, syncScope: partial })).toContain(
        'restored settings in your sync scope then sync'
      );
      expect(await confirmText({ enabled: true, syncScope: all })).toContain(
        'the restored ones then sync to your other computers'
      );
    });

    test('should open profile sync instructions from need help button', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-help-btn').click();
      await Promise.resolve();

      expect(mockElectronAPI.openExternal).toHaveBeenCalledWith(
        'https://github.com/Robertg761/HA-Desktop-Widget#profile-sync'
      );
    });

    test('should persist syncthing provider selection', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-provider').value = 'syncthing';
      document.getElementById('profile-sync-folder-path').value = '/tmp/syncthing-folder';
      document.getElementById('profile-sync-interval').value = '5';
      document.getElementById('profile-sync-encryption-enabled').checked = false;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync).toEqual(
        expect.objectContaining({
          enabled: true,
          provider: 'syncthing',
          cloudFilePath: '/tmp/syncthing-folder/ha-widget-profile-sync.json',
          intervalMinutes: 5,
          encryptionEnabled: false,
        })
      );
    });

    test('should coerce invalid sync intervals back to the default', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-interval').value = '-10';
      document.getElementById('profile-sync-encryption-enabled').checked = false;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync.intervalMinutes).toBe(5);
    });

    test('should use status cloud file path when config path is empty', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        enabled: true,
        provider: 'cloudFile',
        cloudFilePath: '',
        intervalMinutes: 5,
        encryptionEnabled: false,
        rememberPassphrase: false,
      });
      state.setConfig(config);
      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          provider: 'cloudFile',
          cloudFilePath: '/tmp/default-sync/ha-widget-profile-sync.json',
          intervalMinutes: 5,
          encryptionEnabled: false,
          rememberPassphrase: false,
          passphraseEncrypted: false,
          passphraseStored: false,
          lastSyncAt: null,
          lastSyncStatus: 'idle',
          lastSyncError: '',
          needsResolution: false,
          inFlight: false,
        })
      );

      await settings.openSettings();

      expect(document.getElementById('profile-sync-folder-path').value).toBe('/tmp/default-sync');
    });

    test('should preserve root folders when building the sync file path', async () => {
      await settings.openSettings();

      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/';
      document.getElementById('profile-sync-encryption-enabled').checked = false;

      await settings.saveSettings();

      expect(state.CONFIG.profileSync.cloudFilePath).toBe('/ha-widget-profile-sync.json');
    });

    test('should keep current path without copying when folder change is canceled', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        ...config.profileSync,
        enabled: true,
        cloudFilePath: '/tmp/old-sync/ha-widget-profile-sync.json',
        intervalMinutes: 5,
        encryptionEnabled: false,
      });
      state.setConfig(config);
      mockDialogs.showConfirm.mockResolvedValueOnce(false);

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/new-sync';
      document.getElementById('profile-sync-encryption-enabled').checked = false;
      await settings.saveSettings();

      expect(state.CONFIG.profileSync.cloudFilePath).toBe(
        '/tmp/old-sync/ha-widget-profile-sync.json'
      );
      expect(mockElectronAPI.copyProfileSyncFile).not.toHaveBeenCalled();
    });

    test('should copy sync file when user confirms folder change', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        ...config.profileSync,
        enabled: true,
        cloudFilePath: '/tmp/old-sync/ha-widget-profile-sync.json',
        intervalMinutes: 5,
        encryptionEnabled: false,
      });
      state.setConfig(config);
      mockDialogs.showConfirm.mockResolvedValueOnce(true);
      mockElectronAPI.copyProfileSyncFile.mockResolvedValueOnce({
        ok: true,
        status: 'copied',
        copied: true,
      });

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/new-sync';
      document.getElementById('profile-sync-encryption-enabled').checked = false;
      await settings.saveSettings();

      expect(mockElectronAPI.copyProfileSyncFile).toHaveBeenCalledWith(
        '/tmp/old-sync/ha-widget-profile-sync.json',
        '/tmp/new-sync/ha-widget-profile-sync.json'
      );
      expect(state.CONFIG.profileSync.cloudFilePath).toBe(
        '/tmp/new-sync/ha-widget-profile-sync.json'
      );
    });

    test('switches to the sync file already in the new folder instead of overwriting it', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        ...config.profileSync,
        enabled: true,
        cloudFilePath: '/tmp/old-sync/ha-widget-profile-sync.json',
        intervalMinutes: 5,
        encryptionEnabled: false,
      });
      state.setConfig(config);
      mockDialogs.showConfirm.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
      mockElectronAPI.copyProfileSyncFile.mockResolvedValueOnce({
        ok: false,
        status: 'destination_exists',
      });

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/new-sync';
      document.getElementById('profile-sync-encryption-enabled').checked = false;
      await settings.saveSettings();

      // The file in the new folder is never replaced, so the copy is not retried.
      expect(mockElectronAPI.copyProfileSyncFile).toHaveBeenCalledTimes(1);
      expect(mockDialogs.showConfirm).toHaveBeenLastCalledWith(
        'Sync file already exists',
        expect.stringContaining('/tmp/new-sync already has a sync file'),
        expect.objectContaining({ confirmText: 'Use that file', cancelText: 'Keep current' })
      );
      expect(state.CONFIG.profileSync.cloudFilePath).toBe(
        '/tmp/new-sync/ha-widget-profile-sync.json'
      );
      expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
        expect.anything(),
        'error',
        expect.anything()
      );
    });

    test('keeps the current folder when the file in the new folder is declined', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        ...config.profileSync,
        enabled: true,
        cloudFilePath: '/tmp/old-sync/ha-widget-profile-sync.json',
        intervalMinutes: 5,
        encryptionEnabled: false,
      });
      state.setConfig(config);
      mockDialogs.showConfirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      mockElectronAPI.copyProfileSyncFile.mockResolvedValueOnce({
        ok: false,
        status: 'destination_exists',
      });

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/new-sync';
      document.getElementById('profile-sync-encryption-enabled').checked = false;
      await settings.saveSettings();

      expect(state.CONFIG.profileSync.cloudFilePath).toBe(
        '/tmp/old-sync/ha-widget-profile-sync.json'
      );
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Kept the current sync folder: /tmp/old-sync',
        'info',
        expect.any(Number)
      );
    });

    test('names both folders when asking to move the sync file, and keeping is not a warning', async () => {
      const config = state.CONFIG;
      config.profileSync = buildProfileSync({
        ...config.profileSync,
        enabled: true,
        cloudFilePath: '/tmp/old-sync/ha-widget-profile-sync.json',
        intervalMinutes: 5,
        encryptionEnabled: false,
      });
      state.setConfig(config);
      mockDialogs.showConfirm.mockResolvedValueOnce(false);

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/new-sync';
      document.getElementById('profile-sync-encryption-enabled').checked = false;
      await settings.saveSettings();

      expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
        'Sync folder changed',
        'Copy the existing sync data file from /tmp/old-sync into /tmp/new-sync and switch sync there?',
        expect.objectContaining({ confirmText: 'Copy & switch', cancelText: 'Keep current' })
      );
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Kept the current sync folder: /tmp/old-sync',
        'info',
        expect.any(Number)
      );
      expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
        expect.stringContaining('Kept the current'),
        'warning',
        expect.anything()
      );
    });

    test('turning sync on for the first time is not a folder change', async () => {
      // Main reports no folder while sync has never been pointed at one.
      state.CONFIG.profileSync = buildProfileSync({
        enabled: false,
        cloudFilePath: '',
        encryptionEnabled: false,
      });

      await settings.openSettings();
      expect(document.getElementById('profile-sync-folder-path').value).toBe('');
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-encryption-enabled').checked = false;
      await settings.saveSettings();

      expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
      expect(mockElectronAPI.copyProfileSyncFile).not.toHaveBeenCalled();
      expect(state.CONFIG.profileSync.cloudFilePath).toBe(
        '/tmp/shared-folder/ha-widget-profile-sync.json'
      );
    });

    test('re-enabling sync in another folder after turning it off is not a folder change either', async () => {
      state.CONFIG.profileSync = buildProfileSync({
        enabled: false,
        cloudFilePath: '/tmp/old-sync/ha-widget-profile-sync.json',
      });

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/new-sync';
      document.getElementById('profile-sync-encryption-enabled').checked = false;
      await settings.saveSettings();

      expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
      expect(state.CONFIG.profileSync.cloudFilePath).toBe(
        '/tmp/new-sync/ha-widget-profile-sync.json'
      );
    });

    test('sync that is already on without a folder does not block an unrelated save', async () => {
      // Enabled before this fix without picking a folder: it runs on its private file, and main
      // reports no folder for it.
      state.CONFIG.profileSync = buildProfileSync({ enabled: true, cloudFilePath: '' });
      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({ enabled: true, cloudFilePath: '' })
      );

      await settings.openSettings();
      expect(document.getElementById('profile-sync-folder-path').value).toBe('');
      await settings.saveSettings();

      expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
        'Choose a sync folder before enabling profile sync.',
        'error',
        expect.any(Number)
      );
      expect(mockElectronAPI.updateConfig).toHaveBeenCalled();
    });

    test('asks for a folder when sync is turned on without choosing one', async () => {
      state.CONFIG.profileSync = buildProfileSync({ enabled: false, cloudFilePath: '' });

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      await settings.saveSettings();

      expect(fieldError('profile-sync-folder-path')).toBe(
        'Choose a sync folder before enabling profile sync.'
      );
      // The path field is read-only, so the person is taken to the button that fills it.
      expect(document.activeElement).toBe(document.getElementById('profile-sync-choose-folder'));
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
    });

    test('a passphrase that is too short stops the save before anything is persisted', async () => {
      state.CONFIG.profileSync = buildProfileSync({ enabled: false, cloudFilePath: '' });

      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'short';
      await settings.saveSettings();

      expect(fieldError('profile-sync-passphrase')).toBe(
        'Passphrase must be at least 8 characters long'
      );
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(mockElectronAPI.setProfileSyncPassphrase).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.getElementById('profile-sync-passphrase'));
    });

    test('says what each first-sync choice did', async () => {
      const toastFor = async (choice) => {
        mockDialogs.showToast.mockClear();
        await settings.openSettings();
        document.getElementById(`profile-sync-resolve-${choice}`).click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        return mockDialogs.showToast.mock.calls.at(-1);
      };

      expect(await toastFor('cancel')).toEqual([
        'Profile sync turned off. No settings were changed.',
        'success',
        expect.any(Number),
      ]);
      expect(await toastFor('upload')).toEqual([
        "This computer's settings were uploaded to the sync file.",
        'success',
        expect.any(Number),
      ]);
      expect(await toastFor('remote')).toEqual([
        'Settings downloaded from the sync file.',
        'success',
        expect.any(Number),
      ]);
    });
  });

  describe('Profile sync state in Settings', () => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const lastToast = () => mockDialogs.showToast.mock.calls.at(-1);
    const openWithRunningSync = async (statusOverrides = {}, savedOverrides = {}) => {
      enableSavedProfileSync(savedOverrides);
      mockElectronAPI.getProfileSyncStatus.mockReset();
      mockElectronAPI.getProfileSyncStatus.mockResolvedValue(
        buildProfileSyncStatus({
          enabled: true,
          provider: 'cloudFile',
          cloudFilePath: '/tmp/shared-folder/ha-widget-profile-sync.json',
          ...statusOverrides,
        })
      );
      await settings.openSettings();
    };
    afterEach(() => {
      mockElectronAPI.getProfileSyncStatus.mockReset();
      mockElectronAPI.getProfileSyncStatus.mockImplementation(() =>
        Promise.resolve(buildProfileSyncStatus({ enabled: false }))
      );
    });

    describe('manual sync buttons', () => {
      test('are answered before any confirmation when sync is not saved yet', async () => {
        await settings.openSettings();
        mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({ ok: true });
        document.getElementById('profile-sync-enabled').checked = true;
        document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';

        for (const id of ['profile-sync-now', 'profile-sync-push-now', 'profile-sync-pull-now']) {
          mockDialogs.showToast.mockClear();
          document.getElementById(id).click();
          await flush();
          expect(lastToast()).toEqual([
            'Save your settings first to start syncing.',
            'warning',
            expect.any(Number),
          ]);
        }
        expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
        expect(mockElectronAPI.runProfileSync).not.toHaveBeenCalled();
      });

      test('are answered when a folder or switch changed in the form after saving', async () => {
        await openWithRunningSync();
        mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({ ok: true });
        document.getElementById('profile-sync-folder-path').value = '/tmp/another-folder';

        document.getElementById('profile-sync-now').click();
        await flush();

        expect(lastToast()[0]).toBe('Save your settings first to start syncing.');
        expect(mockElectronAPI.runProfileSync).not.toHaveBeenCalled();
      });

      describe('when the encryption choice or passphrase in the form is not saved yet', () => {
        // Sync runs against what is saved, so Sync up would publish in the old mode while the
        // form shows another, and Sync down would read the file with the old passphrase.
        const syncButtons = ['profile-sync-now', 'profile-sync-push-now', 'profile-sync-pull-now'];
        const expectEveryButtonAskedToSave = async () => {
          mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({ ok: true });
          for (const id of syncButtons) {
            mockDialogs.showToast.mockClear();
            document.getElementById(id).click();
            await flush();
            expect(lastToast()).toEqual([
              'Save your settings first to start syncing.',
              'warning',
              expect.any(Number),
            ]);
          }
          expect(mockDialogs.showConfirm).not.toHaveBeenCalled();
          expect(mockElectronAPI.runProfileSync).not.toHaveBeenCalled();
        };

        test('turning encryption on is answered, not synced in plain text', async () => {
          await openWithRunningSync();
          expect(document.getElementById('profile-sync-encryption-enabled').checked).toBe(false);

          document.getElementById('profile-sync-encryption-enabled').click();

          await expectEveryButtonAskedToSave();
        });

        test('turning encryption off is answered, not synced with the old passphrase', async () => {
          await openWithRunningSync(
            { encryptionEnabled: true, passphraseStored: true },
            { encryptionEnabled: true }
          );
          expect(document.getElementById('profile-sync-encryption-enabled').checked).toBe(true);

          document.getElementById('profile-sync-encryption-enabled').click();

          await expectEveryButtonAskedToSave();
        });

        test('a passphrase typed over the saved one is answered', async () => {
          await openWithRunningSync(
            { encryptionEnabled: true, passphraseStored: true },
            { encryptionEnabled: true }
          );
          const field = document.getElementById('profile-sync-passphrase');
          field.value = 'a new passphrase';
          field.dispatchEvent(new Event('input'));

          await expectEveryButtonAskedToSave();
        });

        test('an unchanged form and a passphrase field left blank still sync', async () => {
          await openWithRunningSync(
            { encryptionEnabled: true, passphraseStored: true },
            { encryptionEnabled: true }
          );
          mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({ ok: true });
          document.getElementById('profile-sync-passphrase').value = '   ';

          document.getElementById('profile-sync-now').click();
          await flush();

          expect(mockElectronAPI.runProfileSync).toHaveBeenCalledWith('auto');
        });

        test('a waiting encryption change is compared as the form draws it', async () => {
          // The checkbox shows the change that was asked for, so leaving it alone is not an edit
          // (sync then says the change comes first) and turning it back is.
          await openWithRunningSync(
            { encryptionChangePending: true },
            { encryptionChangePending: true }
          );
          expect(document.getElementById('profile-sync-encryption-enabled').checked).toBe(true);
          mockElectronAPI.runProfileSync = jest.fn();

          document.getElementById('profile-sync-now').click();
          await flush();
          expect(lastToast()[0]).toBe('Finish or cancel the pending encryption change first.');

          document.getElementById('profile-sync-encryption-enabled').click();
          await expectEveryButtonAskedToSave();
        });
      });

      test('say a pending choice or encryption change comes first, not that sync failed', async () => {
        await openWithRunningSync({ needsResolution: true });
        mockElectronAPI.runProfileSync = jest.fn();
        document.getElementById('profile-sync-now').click();
        await flush();
        expect(lastToast()).toEqual([
          'Resolve first-time sync conflict before syncing.',
          'warning',
          expect.any(Number),
        ]);

        await openWithRunningSync({ encryptionChangePending: true });
        document.getElementById('profile-sync-now').click();
        await flush();
        expect(lastToast()).toEqual([
          'Finish or cancel the pending encryption change first.',
          'warning',
          expect.any(Number),
        ]);
        expect(mockElectronAPI.runProfileSync).not.toHaveBeenCalled();
      });

      test.each([
        ['in_flight', 'A sync is already running. Try again in a moment.', 'info'],
        ['disabled', 'Save your settings first to start syncing.', 'warning'],
        [
          'encryption_change_pending',
          'Finish or cancel the pending encryption change first.',
          'warning',
        ],
        ['rewrite_pending', 'Finish or cancel the pending encryption change first.', 'warning'],
      ])('a run main declined as %s is not a red failure', async (reason, text, type) => {
        await openWithRunningSync();
        mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({ ok: false, reason });
        document.getElementById('profile-sync-now').click();
        await flush();
        expect(lastToast()).toEqual([text, type, expect.any(Number)]);
      });

      test('a real failure still shows its message as an error', async () => {
        await openWithRunningSync();
        mockElectronAPI.runProfileSync = jest
          .fn()
          .mockResolvedValue({ ok: false, error: 'The sync file is damaged.' });
        document.getElementById('profile-sync-now').click();
        await flush();
        expect(lastToast()).toEqual(['The sync file is damaged.', 'error', expect.any(Number)]);
      });

      test('Sync down says so when nothing was downloaded', async () => {
        await openWithRunningSync();
        mockDialogs.showConfirm.mockResolvedValue(true);

        mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({
          ok: true,
          action: 'none',
          status: buildProfileSyncStatus({ enabled: true, lastRemoteUpdatedAt: null }),
        });
        document.getElementById('profile-sync-pull-now').click();
        await flush();
        expect(lastToast()).toEqual(['No sync file found yet.', 'info', expect.any(Number)]);

        mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({
          ok: true,
          action: 'none',
          status: buildProfileSyncStatus({
            enabled: true,
            lastRemoteUpdatedAt: '2026-10-01T08:00:00.000Z',
          }),
        });
        document.getElementById('profile-sync-pull-now').click();
        await flush();
        expect(lastToast()).toEqual([
          'This computer already matches the sync file.',
          'info',
          expect.any(Number),
        ]);
      });

      test('are disabled while a run is in flight', async () => {
        await openWithRunningSync({ inFlight: true });
        for (const id of ['profile-sync-now', 'profile-sync-push-now', 'profile-sync-pull-now']) {
          expect(document.getElementById(id).disabled).toBe(true);
        }
        settings.handleProfileSyncStatusUpdate(
          buildProfileSyncStatus({ enabled: true, inFlight: false })
        );
        expect(document.getElementById('profile-sync-now').disabled).toBe(false);
      });
    });

    describe('settings pulled while the window is open', () => {
      const pulledConfig = () => ({
        ...JSON.parse(JSON.stringify(state.CONFIG)),
        opacity: 0.6,
      });

      test('Sync down rebuilds the form, so Save does not write the old values back', async () => {
        await openWithRunningSync();
        mockDialogs.showConfirm.mockResolvedValue(true);
        const before = document.getElementById('opacity-slider').value;
        mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({
          ok: true,
          action: 'pull',
          config: pulledConfig(),
          status: buildProfileSyncStatus({ enabled: true }),
        });

        document.getElementById('profile-sync-pull-now').click();
        await flush();
        await flush();

        expect(state.CONFIG.opacity).toBe(0.6);
        expect(document.getElementById('opacity-slider').value).not.toBe(before);

        mockElectronAPI.updateConfig.mockClear();
        await settings.saveSettings();
        expect(mockElectronAPI.updateConfig.mock.calls[0][0].opacity).toBe(0.6);
      });

      test('says when unsaved edits were discarded by the pull', async () => {
        await openWithRunningSync();
        mockDialogs.showConfirm.mockResolvedValue(true);
        const opacity = document.getElementById('opacity-slider');
        opacity.value = '70';
        opacity.dispatchEvent(new Event('input', { bubbles: true }));
        mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({
          ok: true,
          action: 'pull',
          config: pulledConfig(),
          status: buildProfileSyncStatus({ enabled: true }),
        });

        document.getElementById('profile-sync-pull-now').click();
        await flush();
        await flush();

        expect(lastToast()).toEqual([
          'Synced settings were applied. Unsaved changes in this window were discarded.',
          'warning',
          expect.any(Number),
        ]);
      });

      test('restoring a backup rebuilds the form too', async () => {
        mockElectronAPI.listProfileSyncBackups = jest.fn().mockResolvedValue({
          success: true,
          backups: [
            {
              id: 'local-profile-1771840800000.json',
              kind: 'local',
              createdAt: '2026-02-23T10:00:00.000Z',
              sections: ['visualPersonalization'],
            },
          ],
        });
        mockElectronAPI.restoreProfileSyncBackup = jest
          .fn()
          .mockResolvedValue({ success: true, config: pulledConfig() });
        await openWithRunningSync();
        await flush();
        const before = document.getElementById('opacity-slider').value;

        document.getElementById('profile-sync-restore-backup').click();
        await flush();
        await flush();

        expect(document.getElementById('opacity-slider').value).not.toBe(before);
        expect(lastToast()[0]).toBe('Backup restored.');
      });

      test('Use Remote rebuilds the form with the file’s settings', async () => {
        await openWithRunningSync({
          needsResolution: true,
          conflictSections: ['visualPersonalization'],
        });
        const before = document.getElementById('opacity-slider').value;
        mockElectronAPI.resolveProfileSyncFirstEnable = jest.fn().mockResolvedValue({
          success: true,
          config: pulledConfig(),
          status: buildProfileSyncStatus({ enabled: true }),
        });

        document.getElementById('profile-sync-resolve-remote').click();
        await flush();
        await flush();

        expect(document.getElementById('opacity-slider').value).not.toBe(before);
        expect(lastToast()[0]).toBe('Settings downloaded from the sync file.');
      });
    });

    describe('an encryption change that is waiting', () => {
      test('is drawn as asked for, with a way to give it up', async () => {
        await openWithRunningSync(
          { encryptionEnabled: false, encryptionChangePending: true },
          { encryptionEnabled: false, encryptionChangePending: true }
        );

        expect(document.getElementById('profile-sync-encryption-enabled').checked).toBe(true);
        expect(
          document.getElementById('profile-sync-passphrase-group').classList.contains('hidden')
        ).toBe(false);
        expect(
          document
            .getElementById('profile-sync-cancel-encryption-change')
            .classList.contains('hidden')
        ).toBe(false);
        expect(document.getElementById('profile-sync-error').textContent).toContain(
          'Encryption is not on yet.'
        );
        expect(document.getElementById('profile-sync-error').textContent).toContain(
          'press Cancel change'
        );
      });

      test('saving with the switch as drawn finishes the change instead of cancelling it', async () => {
        await openWithRunningSync(
          { encryptionEnabled: false, encryptionChangePending: true },
          { encryptionEnabled: false, encryptionChangePending: true }
        );
        mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
          success: true,
          remembered: false,
          encrypted: false,
        });
        document.getElementById('profile-sync-passphrase').value = 'long enough';
        document.getElementById('profile-sync-passphrase-confirm').value = 'long enough';

        await settings.saveSettings();

        expect(mockElectronAPI.setProfileSyncPassphrase).toHaveBeenCalledWith(
          'long enough',
          false,
          true
        );
      });

      test('Cancel change asks main to keep the mode already in force, and says so', async () => {
        await openWithRunningSync(
          { encryptionEnabled: false, encryptionChangePending: true },
          { encryptionEnabled: false, encryptionChangePending: true }
        );
        const settled = { ...state.CONFIG.profileSync, encryptionChangePending: null };
        mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
          success: true,
          config: { ...state.CONFIG, profileSync: settled },
          status: buildProfileSyncStatus({
            enabled: true,
            encryptionEnabled: false,
            encryptionChangePending: null,
          }),
        });

        document.getElementById('profile-sync-cancel-encryption-change').click();
        await flush();

        expect(mockElectronAPI.setProfileSyncPassphrase).toHaveBeenCalledWith('', false, false);
        expect(lastToast()).toEqual(['Encryption change canceled.', 'info', expect.any(Number)]);
        expect(document.getElementById('profile-sync-encryption-enabled').checked).toBe(false);
        expect(
          document
            .getElementById('profile-sync-cancel-encryption-change')
            .classList.contains('hidden')
        ).toBe(true);
      });
    });

    describe('the passphrase fields', () => {
      const choosePassphraseFor = async (statusOverrides) => {
        await openWithRunningSync(statusOverrides);
        const switchEl = document.getElementById('profile-sync-encryption-enabled');
        switchEl.checked = true;
        switchEl.dispatchEvent(new Event('change'));
      };
      const confirmGroupHidden = () =>
        document
          .getElementById('profile-sync-passphrase-confirm-group')
          .classList.contains('hidden');

      test('ask for the passphrase twice while one is being chosen', async () => {
        await choosePassphraseFor({ remoteEncrypted: false });
        expect(confirmGroupHidden()).toBe(false);

        document.getElementById('profile-sync-passphrase').value = 'long enough';
        document.getElementById('profile-sync-passphrase-confirm').value = 'long enough!';
        mockElectronAPI.updateConfig.mockClear();
        await settings.saveSettings();

        expect(fieldError('profile-sync-passphrase-confirm')).toBe('The passphrases do not match.');
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(
          document.getElementById('profile-sync-passphrase-confirm')
        );
      });

      test('ask only once when joining a file that is already encrypted', async () => {
        await choosePassphraseFor({ remoteEncrypted: true });
        expect(confirmGroupHidden()).toBe(true);
      });

      test('ask only once while a passphrase is already saved and nothing new is typed, and say so', async () => {
        await choosePassphraseFor({ remoteEncrypted: false, passphraseStored: true });
        expect(confirmGroupHidden()).toBe(true);
        expect(document.getElementById('profile-sync-passphrase').placeholder).toBe(
          'Saved on this device. Type a new one to change it.'
        );
      });

      test('ask twice once a new passphrase is typed over a saved one, for it re-encrypts the file', async () => {
        await choosePassphraseFor({ remoteEncrypted: true, passphraseStored: true });
        const input = document.getElementById('profile-sync-passphrase');

        input.value = 'a different one';
        input.dispatchEvent(new Event('input'));
        expect(confirmGroupHidden()).toBe(false);

        input.value = '';
        input.dispatchEvent(new Event('input'));
        expect(confirmGroupHidden()).toBe(true);

        input.value = 'a different one';
        input.dispatchEvent(new Event('input'));
        document.getElementById('profile-sync-passphrase-confirm').value = 'a different on';
        mockElectronAPI.updateConfig.mockClear();
        await settings.saveSettings();

        expect(fieldError('profile-sync-passphrase-confirm')).toBe('The passphrases do not match.');
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      });

      test('ask twice once a new passphrase is typed over one kept only for this session', async () => {
        // Main rewrites the file under the new key here too, so a typo would lock it.
        await choosePassphraseFor({
          remoteEncrypted: true,
          passphraseStored: false,
          passphraseActive: true,
        });
        const input = document.getElementById('profile-sync-passphrase');
        expect(confirmGroupHidden()).toBe(true);
        expect(input.placeholder).toBe('Enter passphrase (min 8 chars)');

        input.value = 'a different one';
        input.dispatchEvent(new Event('input'));
        expect(confirmGroupHidden()).toBe(false);

        document.getElementById('profile-sync-passphrase-confirm').value = 'a different on';
        mockElectronAPI.updateConfig.mockClear();
        await settings.saveSettings();

        expect(fieldError('profile-sync-passphrase-confirm')).toBe('The passphrases do not match.');
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();

        input.value = '';
        input.dispatchEvent(new Event('input'));
        expect(confirmGroupHidden()).toBe(true);
      });

      test('can be shown and hidden', async () => {
        await choosePassphraseFor({ remoteEncrypted: false });
        const reveal = document.getElementById('profile-sync-passphrase-reveal');
        const input = document.getElementById('profile-sync-passphrase');

        reveal.click();
        expect(input.type).toBe('text');
        expect(document.getElementById('profile-sync-passphrase-confirm').type).toBe('text');
        // The label stays: aria-pressed alone says which way the button is set.
        expect(reveal.getAttribute('aria-pressed')).toBe('true');
        expect(reveal.textContent).toBe('Show passphrase');

        reveal.click();
        expect(input.type).toBe('password');
        expect(reveal.getAttribute('aria-pressed')).toBe('false');
        expect(reveal.textContent).toBe('Show passphrase');
      });

      test('disabling encryption needs no passphrase when the file is already plain text', async () => {
        await openWithRunningSync(
          { encryptionEnabled: true, remoteEncrypted: false },
          { encryptionEnabled: true }
        );
        document.getElementById('profile-sync-encryption-enabled').checked = false;
        mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({ success: true });

        await settings.saveSettings();

        expect(mockElectronAPI.setProfileSyncPassphrase).toHaveBeenCalledWith('', false, false);
      });

      test('disabling encryption still needs the passphrase while the file is encrypted', async () => {
        await openWithRunningSync(
          { encryptionEnabled: true, remoteEncrypted: true },
          { encryptionEnabled: true }
        );
        document.getElementById('profile-sync-encryption-enabled').checked = false;
        mockElectronAPI.updateConfig.mockClear();

        await settings.saveSettings();

        expect(fieldError('profile-sync-passphrase')).toBe(
          'Enter the current remote passphrase before disabling encrypted sync.'
        );
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      });

      test('clearing the saved passphrase warns that syncing pauses', async () => {
        await openWithRunningSync({ encryptionEnabled: true, passphraseStored: true });
        document.getElementById('profile-sync-clear-passphrase').click();
        await flush();

        expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
          'Clear saved passphrase',
          'Remove the saved sync passphrase from this device? Syncing stays paused until you enter it again.',
          expect.anything()
        );
      });
    });

    describe('the status line', () => {
      const errorToggle = () => document.getElementById('profile-sync-error-toggle');
      const errorLine = () => document.getElementById('profile-sync-error');
      const fitsOnTwoLines = (fits) => {
        // jsdom has no layout, so say what the browser would measure.
        Object.defineProperty(errorLine(), 'scrollHeight', {
          configurable: true,
          value: fits ? 34 : 90,
        });
        Object.defineProperty(errorLine(), 'clientHeight', { configurable: true, value: 34 });
      };
      const failedSync = (lastSyncError) =>
        buildProfileSyncStatus({ enabled: true, lastSyncStatus: 'error', lastSyncError });

      test('marks a run in progress without changing the line', async () => {
        await openWithRunningSync({ inFlight: true });
        const status = document.getElementById('profile-sync-status');
        expect(status.dataset.busy).toBe('true');
        expect(status.textContent).toBe('Sync in progress...');

        settings.handleProfileSyncStatusUpdate(
          buildProfileSyncStatus({ enabled: true, inFlight: false })
        );
        expect(status.dataset.busy).toBe('false');
      });

      test('keeps the error where it is, and offers Details only for text that does not fit', async () => {
        await openWithRunningSync();
        fitsOnTwoLines(true);
        settings.handleProfileSyncStatusUpdate(failedSync('The sync file is in use.'));
        expect(errorLine().textContent).toBe('The sync file is in use.');
        expect(errorLine().classList.contains('hidden')).toBe(false);
        expect(errorToggle().classList.contains('hidden')).toBe(true);

        fitsOnTwoLines(false);
        settings.handleProfileSyncStatusUpdate(failedSync('A much longer explanation. '.repeat(8)));
        expect(errorToggle().classList.contains('hidden')).toBe(false);
        expect(errorLine().classList.contains('is-clamped')).toBe(true);
        expect(errorToggle().getAttribute('aria-expanded')).toBe('false');
      });

      test('opens the whole error on Details, and keeps it open for the same text', async () => {
        await openWithRunningSync();
        fitsOnTwoLines(false);
        const status = failedSync('A much longer explanation. '.repeat(8));
        settings.handleProfileSyncStatusUpdate(status);

        errorToggle().click();
        expect(errorLine().classList.contains('is-clamped')).toBe(false);
        expect(errorToggle().getAttribute('aria-expanded')).toBe('true');

        // Open, the text fits itself, but the way back to two lines stays.
        fitsOnTwoLines(true);
        settings.handleProfileSyncStatusUpdate(status);
        expect(errorLine().classList.contains('is-clamped')).toBe(false);
        expect(errorToggle().classList.contains('hidden')).toBe(false);

        // Another error starts closed again.
        settings.handleProfileSyncStatusUpdate(failedSync('Something else went wrong. '.repeat(8)));
        expect(errorLine().classList.contains('is-clamped')).toBe(true);
        expect(errorToggle().getAttribute('aria-expanded')).toBe('false');
      });
    });

    describe('a sync that needs the person', () => {
      test('keeps Settings open on Advanced when a first-sync choice is waiting', async () => {
        state.CONFIG.profileSync = buildProfileSync({ enabled: false, cloudFilePath: '' });
        mockElectronAPI.getProfileSyncStatus.mockReset();
        mockElectronAPI.getProfileSyncStatus.mockResolvedValue(
          buildProfileSyncStatus({
            enabled: true,
            needsResolution: true,
            conflictSections: ['visualPersonalization'],
          })
        );
        await settings.openSettings();
        const advancedTab = document.createElement('button');
        advancedTab.className = 'tab-link';
        advancedTab.dataset.tab = 'advanced';
        const tabs = document.createElement('div');
        tabs.className = 'modal-tabs';
        tabs.appendChild(advancedTab);
        document.getElementById('settings-modal').appendChild(tabs);
        const openedTab = jest.fn();
        advancedTab.addEventListener('click', openedTab);
        document.getElementById('profile-sync-enabled').checked = true;
        document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
        document.getElementById('profile-sync-encryption-enabled').checked = false;
        const modal = document.getElementById('settings-modal');

        await settings.saveSettings();

        expect(modal.classList.contains('hidden')).toBe(false);
        expect(openedTab).toHaveBeenCalled();
        expect(lastToast()).toEqual([
          'Waiting for your choice below.',
          'warning',
          expect.any(Number),
        ]);
      });

      test('closes as usual when nothing waits on the person', async () => {
        await settings.openSettings();
        await settings.saveSettings();
        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(true);
      });

      test('closes as usual for an unrelated change while a first-sync choice stays postponed', async () => {
        await openWithRunningSync({ needsResolution: true });
        mockDialogs.showToast.mockClear();

        await settings.saveSettings();

        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(true);
        expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
          'Waiting for your choice below.',
          expect.anything(),
          expect.anything()
        );
      });

      test('closes as usual when the folder switch that would have changed the sync is declined', async () => {
        await openWithRunningSync({ needsResolution: true });
        document.getElementById('profile-sync-folder-path').value = '/tmp/another-folder';
        mockDialogs.showConfirm.mockResolvedValueOnce(false);

        await settings.saveSettings();

        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(true);
      });

      test('comes back to a postponed first-sync choice when the save changes the sync', async () => {
        await openWithRunningSync({ needsResolution: true });
        document.getElementById('profile-sync-folder-path').value = '/tmp/another-folder';
        mockDialogs.showConfirm.mockResolvedValueOnce(true);

        await settings.saveSettings();

        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
        expect(lastToast()).toEqual([
          'Waiting for your choice below.',
          'warning',
          expect.any(Number),
        ]);
      });

      test.each([
        [
          'a long refusal time to be read',
          'Secure system storage is unavailable, and changing the encryption of an existing sync file needs it. On Linux, start and unlock a keyring such as GNOME Keyring or KWallet, then restart the widget.',
          10000,
        ],
        ['a short refusal the usual time', 'That passphrase does not unlock the sync file.', 5000],
      ])('gives %s', async (_label, reason, timeout) => {
        await settings.openSettings();
        document.getElementById('profile-sync-enabled').checked = true;
        document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
        document.getElementById('profile-sync-encryption-enabled').checked = true;
        document.getElementById('profile-sync-passphrase').value = 'long enough';
        document.getElementById('profile-sync-passphrase-confirm').value = 'long enough';
        mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
          success: false,
          error: reason,
        });

        await settings.saveSettings();

        expect(lastToast()).toEqual([reason, 'warning', timeout]);
      });

      test('keeps Settings open when the passphrase was refused', async () => {
        await settings.openSettings();
        document.getElementById('profile-sync-enabled').checked = true;
        document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
        document.getElementById('profile-sync-encryption-enabled').checked = true;
        document.getElementById('profile-sync-passphrase').value = 'long enough';
        document.getElementById('profile-sync-passphrase-confirm').value = 'long enough';
        mockElectronAPI.setProfileSyncPassphrase.mockResolvedValueOnce({
          success: false,
          error: 'That passphrase does not unlock the sync file.',
        });

        await settings.saveSettings();

        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
      });

      test.each([
        [{ enabled: true, needsResolution: true }, true],
        [{ enabled: true, lastSyncStatus: 'error' }, true],
        [{ enabled: true, encryptionChangePending: false }, true],
        [{ enabled: true, rewriteRecoveryRequired: true }, true],
        [{ enabled: true, lastSyncStatus: 'success' }, false],
        [{ enabled: true, encryptionChangePending: null }, false],
        [{ enabled: false, lastSyncStatus: 'error' }, false],
      ])('profileSyncNeedsAttention(%j) is %s', (status, expected) => {
        expect(settings.profileSyncNeedsAttention(status)).toBe(expected);
      });
    });
  });

  describe('Alert Config Dialog', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div id="alert-config-modal" class="modal hidden" style="display: none">
          <div class="modal-content">
            <div class="modal-header"><h2 id="alert-config-title">Configure Alert</h2></div>
            <div class="modal-body">
              <div class="form-group">
                <div class="alert-type-options">
                  <input type="radio" name="alert-type" value="state-change" checked />
                  <input type="radio" name="alert-type" value="specific-state" />
                </div>
              </div>
              <div class="form-group" id="specific-state-group" style="display: none">
                <input type="text" id="target-state-input" />
              </div>
            </div>
          </div>
        </div>`
      );
      mockDialogs.showToast.mockClear();
      mockElectronAPI.updateConfig.mockClear();
    });

    test('renders the alert type label as text, never as markup', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="inline-alerts-list"></div>');
      state.CONFIG.entityAlerts = {
        enabled: true,
        alerts: {
          'light.living_room': {
            onSpecificState: true,
            targetState: '<img src=x onerror="window.pwned = true">',
          },
        },
      };
      settings.renderAlertsListInline();
      const label = document.querySelector('#inline-alerts-list .alert-type');
      expect(label.textContent).toContain('<img src=x onerror="window.pwned = true">');
      expect(document.querySelector('#inline-alerts-list img')).toBeNull();
      document.getElementById('inline-alerts-list').remove();
    });

    describe('what the alert lists and the dialog say about numbers and buttons', () => {
      const temperatureAlert = (extra = {}) => ({
        onNumericThreshold: true,
        comparison: 'above',
        threshold: 25,
        ...extra,
      });
      const renderRow = (entityId, alert) => {
        document.body.insertAdjacentHTML('beforeend', '<div id="inline-alerts-list"></div>');
        state.STATES[entityId] = state.STATES[entityId] || {
          entity_id: entityId,
          state: '21.5',
          attributes: { friendly_name: 'Office temperature', unit_of_measurement: '°C' },
        };
        state.CONFIG.entityAlerts = { enabled: true, alerts: { [entityId]: alert } };
        settings.renderAlertsListInline();
        return document.querySelector('#inline-alerts-list .alert-item');
      };
      afterEach(() => document.getElementById('inline-alerts-list')?.remove());

      test('a threshold rule reads "Above 25°C", with the entity unit as the tile writes it', () => {
        const row = renderRow('sensor.office_temperature', temperatureAlert());
        expect(row.querySelector('.alert-type').textContent).toBe('Above 25°C');
      });

      describe('in other languages', () => {
        const i18n = require('../../src/i18n.js');
        afterEach(() => i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} }));

        test('the threshold and the reading keep their order in an Arabic sentence', () => {
          i18n.setLocaleBootstrap({
            activeLocale: 'ar',
            messages: {
              'Above {{value}}': 'أعلى من {{value}}',
              'Currently {{value}}': 'القيمة الحالية {{value}}',
              'In {{unit}}': 'بوحدة {{unit}}',
            },
          });
          // Bare, the degree sign comes after the C: "أعلى من C° 25".
          const row = renderRow('sensor.office_temperature', temperatureAlert());
          expect(row.querySelector('.alert-type').textContent).toBe('أعلى من \u206625°C\u2069');

          state.STATES['sensor.office_temperature'].state = '21.4';
          settings.openAlertConfigModal('sensor.office_temperature');
          expect(document.getElementById('alert-threshold-help').textContent).toBe(
            'القيمة الحالية \u206621.4°C\u2069'
          );
          state.STATES['sensor.office_temperature'].state = 'unavailable';
          settings.openAlertConfigModal('sensor.office_temperature');
          expect(document.getElementById('alert-threshold-help').textContent).toBe(
            'بوحدة \u2066°C\u2069'
          );
          state.STATES['sensor.office_temperature'].state = '21.5';
        });

        test("the gap before the unit is the language's own", () => {
          i18n.setLocaleBootstrap({ activeLocale: 'de', messages: {} });
          const row = renderRow('sensor.office_temperature', temperatureAlert());
          expect(row.querySelector('.alert-type').textContent).toBe('Above 25\u00a0°C');
        });
      });

      test('a below rule, and a unitless sensor, read without a dangling "threshold"', () => {
        state.STATES['sensor.counter'] = {
          entity_id: 'sensor.counter',
          state: '4',
          attributes: { friendly_name: 'Counter' },
        };
        const row = renderRow('sensor.counter', temperatureAlert({ comparison: 'below' }));
        expect(row.querySelector('.alert-type').textContent).toBe('Below 25');
        delete state.STATES['sensor.counter'];
      });

      test('a rule for one state names it in a sentence', () => {
        const row = renderRow('sensor.office_temperature', {
          onSpecificState: true,
          targetState: 'unavailable',
        });
        expect(row.querySelector('.alert-type').textContent).toBe('When state is unavailable');
      });

      test('Edit and Remove are grouped under the name of the entity they are for', () => {
        const row = renderRow('sensor.office_temperature', temperatureAlert());
        const group = row.querySelector('.alert-actions');
        expect(group.getAttribute('role')).toBe('group');
        expect(group.getAttribute('aria-label')).toBe(row.querySelector('.alert-name').textContent);
        expect(group.getAttribute('aria-label')).not.toBe('');
      });

      test('the dialog says what the duration and the cooldown mean, and what 0 does', () => {
        settings.openAlertConfigModal('sensor.office_temperature');

        const help = (id) => document.getElementById(`${id}-help`);
        expect(help('alert-duration').textContent).toBe(
          'Only notify if the condition lasts this long. 0 = immediately.'
        );
        expect(help('alert-cooldown').textContent).toBe(
          'Wait at least this long between notifications. 0 = no limit.'
        );
        for (const id of ['alert-duration', 'alert-cooldown', 'alert-threshold']) {
          const input = document.getElementById(id);
          expect(input.getAttribute('aria-describedby')).toBe(`${id}-help`);
          // The name stays the label's own words; the help is only the description.
          expect(document.getElementById(input.getAttribute('aria-labelledby')).textContent).toBe(
            input.closest('label').querySelector('[data-alert-label-key]').textContent
          );
        }
      });

      test('the threshold shows the current reading in the sensor unit', () => {
        state.STATES['sensor.office_temperature'] = {
          entity_id: 'sensor.office_temperature',
          state: '21.5',
          attributes: { friendly_name: 'Office temperature', unit_of_measurement: '°C' },
        };

        settings.openAlertConfigModal('sensor.office_temperature');

        expect(document.getElementById('alert-threshold-help').textContent).toBe(
          'Currently 21.5°C'
        );
      });

      test('the reading is rounded as the tile rounds it, and a duration stays in its unit', () => {
        state.STATES['sensor.office_temperature'] = {
          entity_id: 'sensor.office_temperature',
          state: '21.4567',
          attributes: {
            friendly_name: 'Office temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        };
        settings.openAlertConfigModal('sensor.office_temperature');
        expect(document.getElementById('alert-threshold-help').textContent).toBe(
          'Currently 21.5°C'
        );

        // The tile reads "1 hr 15 min", but the threshold is typed in minutes.
        state.STATES['sensor.office_temperature'] = {
          entity_id: 'sensor.office_temperature',
          state: '75',
          attributes: {
            friendly_name: 'Run time',
            unit_of_measurement: 'min',
            device_class: 'duration',
          },
        };
        settings.openAlertConfigModal('sensor.office_temperature');
        expect(document.getElementById('alert-threshold-help').textContent).toBe(
          'Currently 75\u00a0min'
        );
      });

      test('a sensor with no number yet still names the unit, and one without either says nothing', () => {
        state.STATES['sensor.office_temperature'] = {
          entity_id: 'sensor.office_temperature',
          state: 'unavailable',
          attributes: { friendly_name: 'Office temperature', unit_of_measurement: '°C' },
        };
        settings.openAlertConfigModal('sensor.office_temperature');
        expect(document.getElementById('alert-threshold-help').textContent).toBe('In °C');

        state.STATES['sensor.office_temperature'].attributes = {};
        settings.openAlertConfigModal('sensor.office_temperature');
        expect(document.getElementById('alert-threshold-help').textContent).toBe('');
      });
    });

    test('shows the Home Assistant notifications switch on unless it was turned off', async () => {
      const switchEl = () => document.getElementById('persistent-notification-toasts');
      state.CONFIG.entityAlerts = { enabled: false, alerts: {} };
      await settings.openSettings();
      // A config from before the switch has no value for it: on.
      expect(switchEl().checked).toBe(true);
      settings.closeSettings();

      state.CONFIG.entityAlerts = { enabled: false, persistentNotifications: false, alerts: {} };
      await settings.openSettings();
      expect(switchEl().checked).toBe(false);
      // It does not depend on the entity alerts switch beside it.
      expect(document.getElementById('entity-alerts-enabled').checked).toBe(false);
      settings.closeSettings();
    });

    test('quiet hour times follow the quiet hours toggle', () => {
      settings.openAlertConfigModal('sensor.office_temperature');

      const toggle = document.getElementById('alert-quiet-enabled');
      const start = document.getElementById('alert-quiet-start');
      const end = document.getElementById('alert-quiet-end');
      expect(toggle.checked).toBe(false);
      expect(start.disabled).toBe(true);
      expect(end.disabled).toBe(true);

      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));
      expect(start.disabled).toBe(false);
      expect(end.disabled).toBe(false);
    });

    test('quiet hour times are listed in the Time format setting, not the browser locale', () => {
      const labels = (select) => [...select.options].map((option) => option.textContent);
      state.CONFIG.ui = { ...state.CONFIG.ui, timeFormat: '24-hour' };
      settings.openAlertConfigModal('sensor.office_temperature');
      const start = document.getElementById('alert-quiet-start');
      const end = document.getElementById('alert-quiet-end');
      expect(start.tagName).toBe('SELECT');
      // Every quarter hour, stored as HH:MM whatever the label looks like.
      expect(start.options).toHaveLength(96);
      expect(start.options[0].value).toBe('00:00');
      expect(start.options[91].value).toBe('22:45');
      expect(start.value).toBe('22:00');
      expect(end.value).toBe('07:00');
      expect(labels(start)[88]).toBe('22:00');

      state.CONFIG.ui = { ...state.CONFIG.ui, timeFormat: '12-hour' };
      settings.openAlertConfigModal('sensor.office_temperature');
      expect(labels(start)[88]).toMatch(/^10:00\s?PM$/i);
      expect(start.value).toBe('22:00');
    });

    test('keeps a quiet hour time that is off the quarter-hour list instead of rounding it', () => {
      state.CONFIG.entityAlerts = {
        enabled: true,
        alerts: {
          'sensor.office_temperature': {
            quietHours: { enabled: true, start: '22:07', end: '06:45' },
          },
        },
      };
      settings.openAlertConfigModal('sensor.office_temperature');
      const start = document.getElementById('alert-quiet-start');
      expect(start.value).toBe('22:07');
      expect(start.options).toHaveLength(97);
      expect(document.getElementById('alert-quiet-end').value).toBe('06:45');
    });

    test('saves on Enter in a single-line field, but not on a switch', async () => {
      settings.openAlertConfigModal('sensor.office_temperature');
      const modal = document.getElementById('alert-config-modal');
      const duration = document.getElementById('alert-duration');
      const press = (target) => {
        const event = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        });
        target.dispatchEvent(event);
        return event;
      };

      // A bad value reaches saveAlert's own validation, which proves Enter ran the save.
      duration.value = '90000';
      expect(press(duration).defaultPrevented).toBe(true);
      await Promise.resolve();
      expect(document.getElementById('alert-duration-error').textContent).toBe(
        'Enter a whole number of seconds from 0 to 86400.'
      );

      duration.value = '60';
      duration.dispatchEvent(new Event('input', { bubbles: true }));
      expect(press(document.getElementById('alert-quiet-enabled')).defaultPrevented).toBe(false);
      expect(document.getElementById('alert-duration-error')).toBeNull();

      // Opening again must not stack a second listener: one Enter saves once.
      settings.openAlertConfigModal('sensor.office_temperature');
      press(document.getElementById('alert-duration'));
      await Promise.resolve();
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
      expect(modal.getAttribute('role')).toBe('dialog');
    });

    describe('a value that cannot be saved', () => {
      const error = (id) => document.getElementById(`${id}-error`);
      const chooseCondition = (value) => {
        const condition = document.getElementById('alert-condition');
        condition.value = value;
        condition.dispatchEvent(new Event('change', { bubbles: true }));
      };

      test('is said under its field, which is marked invalid and focused, not in a toast', async () => {
        settings.openAlertConfigModal('sensor.office_temperature');
        const duration = document.getElementById('alert-duration');
        duration.value = '90000';

        await settings.saveAlert();

        expect(error('alert-duration').textContent).toBe(
          'Enter a whole number of seconds from 0 to 86400.'
        );
        expect(duration.getAttribute('aria-invalid')).toBe('true');
        expect(duration.getAttribute('aria-describedby')).toBe(
          'alert-duration-help alert-duration-error'
        );
        // In the field's own notes, under its help, so it stays in the field's grid cell.
        expect(error('alert-duration').previousElementSibling.id).toBe('alert-duration-help');
        expect(document.activeElement).toBe(duration);
        expect(mockDialogs.showToast).not.toHaveBeenCalled();
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();

        // Editing the value answers it.
        duration.value = '120';
        duration.dispatchEvent(new Event('input', { bubbles: true }));
        expect(error('alert-duration')).toBeNull();
        expect(duration.hasAttribute('aria-invalid')).toBe(false);
      });

      test('is flagged with every other wrong field at once, and the first takes the focus', async () => {
        settings.openAlertConfigModal('sensor.office_temperature');
        chooseCondition('above');
        document.getElementById('alert-threshold').value = '';
        document.getElementById('alert-cooldown').value = '1.5';

        await settings.saveAlert();

        expect(error('alert-threshold').textContent).toBe('Enter a valid numeric threshold.');
        expect(error('alert-cooldown').textContent).toBe(
          'Enter a whole number of seconds from 0 to 86400.'
        );
        expect(error('alert-duration')).toBeNull();
        expect(document.activeElement).toBe(document.getElementById('alert-threshold'));
        expect(mockDialogs.showToast).not.toHaveBeenCalled();
      });

      test('asks for a target state under the state field', async () => {
        settings.openAlertConfigModal('sensor.office_temperature');
        chooseCondition('specific-state');
        const target = document.getElementById('target-state-input');
        target.value = '  ';

        await settings.saveAlert();

        expect(error('target-state-input').textContent).toBe('Enter a target state.');
        expect(document.activeElement).toBe(target);

        // The field leaves with its condition, and takes its error with it.
        chooseCondition('state-change');
        expect(error('target-state-input')).toBeNull();
      });

      test('for quiet hours runs under the start and the end, and goes when either changes', async () => {
        settings.openAlertConfigModal('sensor.office_temperature');
        const quietEnabled = document.getElementById('alert-quiet-enabled');
        quietEnabled.checked = true;
        quietEnabled.dispatchEvent(new Event('change', { bubbles: true }));
        const start = document.getElementById('alert-quiet-start');
        const end = document.getElementById('alert-quiet-end');
        end.value = start.value;

        await settings.saveAlert();

        const message = error('alert-quiet-end');
        expect(message.textContent).toBe('Choose different start and end times for quiet hours.');
        expect(message.previousElementSibling).toBe(end.closest('label'));
        expect(message.parentElement.id).toBe('alert-advanced-options');
        expect(document.activeElement).toBe(end);

        start.value = '23:00';
        start.dispatchEvent(new Event('change', { bubbles: true }));
        expect(error('alert-quiet-end')).toBeNull();

        await settings.saveAlert();
        expect(error('alert-quiet-end')).toBeNull();
      });

      test('is gone when quiet hours are switched off, and when the dialog opens again', async () => {
        settings.openAlertConfigModal('sensor.office_temperature');
        const quietEnabled = document.getElementById('alert-quiet-enabled');
        quietEnabled.checked = true;
        quietEnabled.dispatchEvent(new Event('change', { bubbles: true }));
        const end = document.getElementById('alert-quiet-end');
        end.value = document.getElementById('alert-quiet-start').value;
        document.getElementById('alert-duration').value = '-1';

        await settings.saveAlert();
        expect(error('alert-quiet-end')).not.toBeNull();

        quietEnabled.checked = false;
        quietEnabled.dispatchEvent(new Event('change', { bubbles: true }));
        expect(error('alert-quiet-end')).toBeNull();
        expect(error('alert-duration')).not.toBeNull();

        settings.openAlertConfigModal('sensor.office_temperature');
        expect(error('alert-duration')).toBeNull();
        expect(document.getElementById('alert-duration').hasAttribute('aria-invalid')).toBe(false);
      });
    });
  });

  describe('Keyboard and focus in Settings', () => {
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
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    describe('the dialog itself', () => {
      test('closes on Escape like Cancel, but not on a click that misses a control', async () => {
        await settings.openSettings();
        const modal = document.getElementById('settings-modal');

        modal.click();
        expect(modal.classList.contains('hidden')).toBe(false);

        expect(press(document.getElementById('ha-url'), 'Escape').defaultPrevented).toBe(true);
        expect(modal.classList.contains('hidden')).toBe(true);
      });

      test('leaves Escape to a control that used it, such as an open dropdown or picker', async () => {
        await settings.openSettings();
        const modal = document.getElementById('settings-modal');
        const field = document.getElementById('ha-url');
        field.addEventListener('keydown', (event) => event.preventDefault());

        press(field, 'Escape');

        expect(modal.classList.contains('hidden')).toBe(false);
      });

      test('collapsed sections are inert, so Tab and screen readers skip what is not shown', async () => {
        await settings.openSettings();
        const section = document.getElementById('color-themes-section');
        const body = section.querySelector('.section-body');

        expect(section.classList.contains('collapsed')).toBe(true);
        expect(body.inert).toBe(true);

        document.getElementById('color-themes-toggle').click();
        expect(section.classList.contains('collapsed')).toBe(false);
        expect(body.inert).toBe(false);

        document.getElementById('color-themes-toggle').click();
        expect(body.inert).toBe(true);
      });
    });

    describe('the colour swatches', () => {
      const swatches = () => [...document.querySelectorAll('#theme-options .color-theme-option')];

      test('are one Tab stop, on the chosen swatch', async () => {
        await settings.openSettings();

        const stops = swatches().filter((swatch) => swatch.tabIndex === 0);
        expect(swatches().length).toBeGreaterThan(2);
        expect(stops).toHaveLength(1);
        expect(stops[0].getAttribute('aria-checked')).toBe('true');
      });

      test('answer the arrows, Home and End by choosing and focusing the neighbour', async () => {
        await settings.openSettings();
        const [first, second] = swatches();
        first.focus();

        expect(press(first, 'ArrowRight').defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(second);
        expect(second.getAttribute('aria-checked')).toBe('true');
        expect(first.getAttribute('aria-checked')).toBe('false');
        expect(second.tabIndex).toBe(0);
        expect(first.tabIndex).toBe(-1);

        press(second, 'End');
        expect(document.activeElement).toBe(swatches().at(-1));
        press(swatches().at(-1), 'Home');
        expect(document.activeElement).toBe(swatches()[0]);
        // Along the row the arrows wrap, and the vertical ones do the same.
        press(swatches()[0], 'ArrowLeft');
        expect(document.activeElement).toBe(swatches().at(-1));
        press(swatches().at(-1), 'ArrowDown');
        expect(document.activeElement).toBe(swatches()[0]);
      });

      test('leave a key with a modifier alone, so shortcuts keep working', async () => {
        await settings.openSettings();
        const [first] = swatches();
        first.focus();

        expect(press(first, 'ArrowRight', { ctrlKey: true }).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(first);
      });
    });

    describe('the popup hotkey recorder', () => {
      // A recording left on would listen on the document for every test after it.
      afterEach(() => settings.closeSettings());
      const recorder = () => ({
        input: document.getElementById('popup-hotkey-input'),
        setBtn: document.getElementById('popup-hotkey-set-btn'),
        clearBtn: document.getElementById('popup-hotkey-clear-btn'),
        preset: document.querySelector('.preset-hotkey-btn'),
      });
      const open = async () => {
        mockElectronAPI.isPopupHotkeyAvailable.mockResolvedValue(true);
        await settings.openSettings();
        // The card wires itself up a moment after the dialog opens.
        await tick();
        await tick();
        const parts = recorder();
        parts.setBtn.click();
        return parts;
      };

      test('says how to stop, and keeps the footer Cancel from being the only one', async () => {
        const { input, setBtn, preset } = await open();

        expect(input.value).toBe('Press keys... (Esc to cancel)');
        // The footer's Cancel throws away the whole form; this one only ends the recording.
        expect(setBtn.textContent).toBe('Stop recording');
        expect(preset.disabled).toBe(true);
      });

      test('marks the field while it listens, so the stylesheet sets its instruction as text', async () => {
        const { input } = await open();
        expect(input.dataset.recording).toBe('true');

        press(document.body, 'Escape');
        await tick();

        expect(input.hasAttribute('data-recording')).toBe(false);
      });

      test('Escape ends the recording instead of being offered as the hotkey', async () => {
        const { input, setBtn, preset } = await open();
        mockElectronAPI.registerPopupHotkey.mockClear();
        mockDialogs.showToast.mockClear();

        const event = press(document.body, 'Escape');
        await tick();

        expect(event.defaultPrevented).toBe(true);
        expect(mockElectronAPI.registerPopupHotkey).not.toHaveBeenCalled();
        expect(mockDialogs.showToast).not.toHaveBeenCalled();
        expect(setBtn.textContent).toBe('Set hotkey');
        expect(preset.disabled).toBe(false);
        expect(input.value).toBe(state.CONFIG.popupHotkey || '');
        // And Settings is still open: the key was the recorder's.
        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
      });

      test('Tab leaves the field and ends the recording, and is not swallowed', async () => {
        const { setBtn } = await open();

        const event = press(recorder().input, 'Tab');

        expect(event.defaultPrevented).toBe(false);
        expect(setBtn.textContent).toBe('Set hotkey');
      });

      test('stops listening when Settings closes, so the next key anywhere is not swallowed or registered', async () => {
        await open();
        mockElectronAPI.registerPopupHotkey.mockClear();

        settings.closeSettings();
        const event = press(document.body, 'k', { ctrlKey: true });
        await tick();

        expect(event.defaultPrevented).toBe(false);
        expect(mockElectronAPI.registerPopupHotkey).not.toHaveBeenCalled();
      });

      test('stops when the field loses focus to the page, or the window loses focus', async () => {
        const first = await open();
        first.input.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }));
        expect(first.setBtn.textContent).toBe('Set hotkey');

        const second = recorder();
        second.setBtn.click();
        expect(second.setBtn.textContent).toBe('Stop recording');
        window.dispatchEvent(new Event('blur'));
        expect(second.setBtn.textContent).toBe('Set hotkey');
      });

      test('pressing Stop recording ends it once, and does not start another', async () => {
        const { input, setBtn } = await open();

        // The button takes focus from the field first, then its click arrives.
        input.dispatchEvent(new FocusEvent('blur', { relatedTarget: setBtn }));
        expect(setBtn.textContent).toBe('Stop recording');
        setBtn.click();

        expect(setBtn.textContent).toBe('Set hotkey');
        expect(input.value).toBe(state.CONFIG.popupHotkey || '');
      });

      describe('building the accelerator', () => {
        // The recorder reads the physical key (event.code), as the entity recorder does.
        const record = async (init) => {
          const parts = await open();
          mockElectronAPI.registerPopupHotkey.mockClear();
          mockDialogs.showToast.mockClear();
          press(document.body, init.key, init);
          await tick();
          await tick();
          return parts;
        };

        test('Ctrl+Shift+Space records, which turned into "Ctrl+Shift+ " before', async () => {
          await record({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true });

          expect(mockElectronAPI.registerPopupHotkey).toHaveBeenCalledWith('Ctrl+Shift+Space');
        });

        test('arrows and Shift+digit record by position', async () => {
          await record({ key: 'ArrowUp', code: 'ArrowUp', ctrlKey: true });
          expect(mockElectronAPI.registerPopupHotkey).toHaveBeenLastCalledWith('Ctrl+Up');

          const { setBtn } = recorder();
          setBtn.click();
          press(document.body, '!', { code: 'Digit1', ctrlKey: true, shiftKey: true });
          await tick();
          expect(mockElectronAPI.registerPopupHotkey).toHaveBeenLastCalledWith('Ctrl+Shift+1');
        });

        test('names the Meta key Super here, and the field shows it as this keyboard prints it', async () => {
          window.electronAPI.platform = 'win32';
          try {
            const { input } = await record({ key: 'k', code: 'KeyK', metaKey: true, altKey: true });

            expect(mockElectronAPI.registerPopupHotkey).toHaveBeenCalledWith('Alt+Super+K');
            expect(input.value).toBe('Alt+Win+K');
            expect(mockDialogs.showToast).toHaveBeenCalledWith(
              'Popup hotkey set to Alt+Win+K',
              'success'
            );
          } finally {
            window.electronAPI.platform = 'test';
          }
        });

        test('names it Command on a Mac', async () => {
          window.electronAPI.platform = 'darwin';
          try {
            await record({ key: 'k', code: 'KeyK', metaKey: true, altKey: true });

            expect(mockElectronAPI.registerPopupHotkey).toHaveBeenCalledWith('Alt+Command+K');
          } finally {
            window.electronAPI.platform = 'test';
          }
        });

        test('does not register a key with only Shift, and says what to add', async () => {
          const { input, setBtn } = await record({ key: 'A', code: 'KeyA', shiftKey: true });

          expect(mockElectronAPI.registerPopupHotkey).not.toHaveBeenCalled();
          expect(input.value).toBe('Shift+A (add Ctrl/Alt/Super)');
          // Still recording: the next key can complete it.
          expect(setBtn.textContent).toBe('Stop recording');
        });

        test('waits through a modifier on its own', async () => {
          const { setBtn } = await record({
            key: 'Control',
            code: 'ControlLeft',
            ctrlKey: true,
          });

          expect(mockElectronAPI.registerPopupHotkey).not.toHaveBeenCalled();
          expect(setBtn.textContent).toBe('Stop recording');
        });

        test('names the entity that holds the hotkey, and marks its row', async () => {
          state.setStates({
            'light.lamp': {
              entity_id: 'light.lamp',
              state: 'on',
              attributes: { friendly_name: 'Desk lamp' },
            },
          });
          document.body.insertAdjacentHTML(
            'beforeend',
            '<div id="hotkeys-list"><div class="hotkey-item"><input class="hotkey-input" data-entity-id="light.lamp" /></div></div>'
          );
          mockElectronAPI.registerPopupHotkey.mockResolvedValueOnce({
            success: false,
            error: 'Hotkey already assigned to light.lamp',
            conflictEntityId: 'light.lamp',
          });
          const { input } = await record({ key: 'd', code: 'KeyD', ctrlKey: true });

          expect(mockDialogs.showToast).toHaveBeenCalledWith(
            'Hotkey already assigned to Desk lamp',
            'error'
          );
          expect(
            document.querySelector('.hotkey-item').classList.contains('settings-search-target')
          ).toBe(true);
          expect(input.value).toBe(state.CONFIG.popupHotkey || '');
          document.getElementById('hotkeys-list').remove();
        });
      });

      test('a suggestion chip or Clear ends a recording that is somehow still on', async () => {
        const parts = await open();
        parts.preset.disabled = false;
        mockElectronAPI.registerPopupHotkey.mockResolvedValue({ success: true });

        parts.preset.click();
        await tick();

        expect(parts.setBtn.textContent).toBe('Set hotkey');
        expect(mockElectronAPI.registerPopupHotkey).toHaveBeenCalledWith(
          parts.preset.dataset.hotkey
        );
        const event = press(document.body, 'k', { ctrlKey: true });
        expect(event.defaultPrevented).toBe(false);
      });
    });

    describe('switches that disable themselves while they save', () => {
      test('keep keyboard focus through a change, instead of dropping it to the page', async () => {
        mockElectronAPI.isPopupHotkeyAvailable.mockResolvedValue(true);
        await settings.openSettings();
        await tick();
        await tick();
        const toggle = document.getElementById('popup-hotkey-toggle-mode');
        toggle.focus();
        let release;
        mockElectronAPI.updateConfig.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              release = () => resolve({ ...state.CONFIG, popupHotkeyToggleMode: true });
            })
        );

        toggle.checked = true;
        toggle.dispatchEvent(new Event('change', { bubbles: true }));
        expect(toggle.disabled).toBe(true);
        // The browser blurs a control the moment it is disabled.
        toggle.blur();
        release();
        await tick();
        await tick();

        expect(toggle.disabled).toBe(false);
        expect(document.activeElement).toBe(toggle);
      });
    });

    describe('the alerts list', () => {
      beforeEach(() => {
        document.body.insertAdjacentHTML(
          'beforeend',
          `<div id="alert-config-modal" class="modal hidden" style="display: none">
            <div class="modal-content">
              <div class="modal-header"><h2 id="alert-config-title">Configure Alert</h2></div>
              <div class="modal-body">
                <div class="form-group"><div class="alert-type-options">
                  <input type="radio" name="alert-type" value="state-change" checked />
                  <input type="radio" name="alert-type" value="specific-state" />
                </div></div>
                <div class="form-group" id="specific-state-group" style="display: none">
                  <input type="text" id="target-state-input" list="target-state-options" />
                  <datalist id="target-state-options"></datalist>
                </div>
              </div>
            </div>
          </div>
          <div id="alert-entity-picker-modal" class="modal hidden" style="display: none">
            <div class="modal-content">
              <div class="modal-header"><h2>Add Alert</h2></div>
              <div class="modal-body">
                <input id="alert-entity-picker-search" />
                <div id="alert-entity-picker-list"></div>
              </div>
            </div>
          </div>`
        );
        state.CONFIG.entityAlerts = {
          enabled: true,
          alerts: {
            'light.living_room': { onStateChange: true, targetState: '' },
            'switch.kitchen': { onStateChange: true, targetState: '' },
          },
        };
        state.setStates({
          ...state.STATES,
          'switch.kitchen': {
            entity_id: 'switch.kitchen',
            state: 'off',
            attributes: { friendly_name: 'Kitchen' },
          },
        });
        document.getElementById('alerts-section').style.display = 'block';
        settings.renderAlertsListInline();
      });

      test('opens its dialogs from the list and closes them with Escape or the backdrop', async () => {
        await settings.openSettings();
        const parent = document.getElementById('settings-modal');
        const edit = document.querySelector('.edit-alert[data-entity="light.living_room"]');
        edit.focus();
        edit.click();
        await tick();
        const config = document.getElementById('alert-config-modal');
        expect(config.getAttribute('role')).toBe('dialog');
        expect(config.classList.contains('hidden')).toBe(false);
        expect(parent.hasAttribute('inert')).toBe(true);

        press(document.activeElement, 'Escape');
        expect(config.classList.contains('hidden')).toBe(true);
        expect(parent.hasAttribute('inert')).toBe(false);
        await tick();
        expect(document.activeElement).toBe(edit);

        document.querySelector('.add-alert-btn').click();
        const picker = document.getElementById('alert-entity-picker-modal');
        expect(picker.classList.contains('hidden')).toBe(false);
        picker.click();
        expect(picker.classList.contains('hidden')).toBe(true);
      });

      test('names the picker buttons for the entity they add an alert to', () => {
        document.querySelector('.add-alert-btn').click();

        const add = document.querySelector(
          '#alert-entity-picker-list .entity-selector-btn[data-entity-id="switch.kitchen"]'
        );
        expect(add.getAttribute('aria-label')).toBe('Edit alert for Kitchen');
        const names = [
          ...document.querySelectorAll('#alert-entity-picker-list .entity-selector-btn'),
        ].map((button) => button.getAttribute('aria-label'));
        expect(new Set(names).size).toBe(names.length);
        for (const button of document.querySelectorAll(
          '#alert-entity-picker-list .entity-selector-btn'
        )) {
          // The visible "Add alert" or "Edit alert" starts the name, so voice control can say it.
          expect(button.getAttribute('aria-label').startsWith(button.textContent.trim())).toBe(
            true
          );
        }
      });

      test('leaves the bell on an alert row to the stylesheet, so it keeps its side in Arabic', () => {
        document.querySelector('.add-alert-btn').click();

        const button = '.entity-selector-btn[data-entity-id="switch.kitchen"]';
        const row = document.querySelector(`#alert-entity-picker-list ${button}`).parentElement;
        const badge = row.querySelector('.alert-badge');
        // An inline left margin doubled the logical one in right-to-left text, and a fixed 14px
        // ignored the text size.
        expect(badge.getAttribute('style')).toBeNull();
      });

      test('starts the picker on its search field, not on Close', async () => {
        document.querySelector('.add-alert-btn').click();
        await tick();

        expect(document.activeElement.id).toBe('alert-entity-picker-search');
      });

      test('gives focus back to the Edit button that was rebuilt while the dialog was open', async () => {
        await settings.openSettings();
        const edit = document.querySelector('.edit-alert[data-entity="light.living_room"]');
        edit.focus();
        edit.click();
        await tick();

        // Saving rebuilds the whole list, replacing every button in it.
        settings.renderAlertsListInline();
        settings.closeAlertConfigModal();
        await tick();

        const rebuilt = document.querySelector('.edit-alert[data-entity="light.living_room"]');
        expect(rebuilt).not.toBe(edit);
        expect(document.activeElement).toBe(rebuilt);
      });

      describe('the picker in a home with thousands of entities', () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const manyEntities = (count) => {
          const entities = { ...state.STATES };
          for (let index = 0; index < count; index += 1) {
            const id = `sensor.reading_${String(index).padStart(4, '0')}`;
            entities[id] = {
              entity_id: id,
              state: '1',
              attributes: { friendly_name: `Reading ${index}` },
            };
          }
          state.setStates(entities);
        };
        const openPicker = async () => {
          document.querySelector('.add-alert-btn').click();
          await tick();
          const list = document.getElementById('alert-entity-picker-list');
          return {
            list,
            search: document.getElementById('alert-entity-picker-search'),
            rows: () => list.querySelectorAll('.entity-item'),
            hint: () => list.querySelector('.entity-selector-empty'),
          };
        };
        const type = async (search, text) => {
          search.value = text;
          search.dispatchEvent(new Event('input', { bubbles: true }));
          await wait(200);
        };

        test('draws 100 rows to open, and says how many there are', async () => {
          manyEntities(3000);
          const { rows, hint } = await openPicker();

          expect(rows()).toHaveLength(100);
          expect(hint().textContent).toMatch(
            /^Showing the first 100 of 3,0\d\d entities\. Type to narrow them\.$/
          );
        });

        test('searches once typing has paused', async () => {
          manyEntities(3000);
          const { search, rows } = await openPicker();

          search.value = 'reading 12';
          search.dispatchEvent(new Event('input', { bubbles: true }));
          search.value = 'reading 129';
          search.dispatchEvent(new Event('input', { bubbles: true }));
          // Nothing is redrawn between keystrokes.
          expect(rows()).toHaveLength(100);
          await wait(200);

          const names = [...rows()].map((row) => row.querySelector('.entity-name').textContent);
          expect(names).toHaveLength(11);
          expect(names.every((name) => name.startsWith('Reading 129'))).toBe(true);
        });

        test('finds a name by its letters without the accents, and sorts by the language', async () => {
          state.setStates({
            ...state.STATES,
            'light.kueche': {
              entity_id: 'light.kueche',
              state: 'off',
              attributes: { friendly_name: 'Küche Deckenlicht' },
            },
          });
          const { search, rows } = await openPicker();

          await type(search, 'kuche deckenlicht');

          const names = [...rows()].map((row) => row.querySelector('.entity-name').textContent);
          expect(names).toEqual(['Küche Deckenlicht']);
        });

        test('puts the best matches first, not the first in the alphabet', async () => {
          state.setStates({
            ...state.STATES,
            'light.back_door_light': {
              entity_id: 'light.back_door_light',
              state: 'off',
              attributes: { friendly_name: 'Back door light' },
            },
            'switch.door': {
              entity_id: 'switch.door',
              state: 'off',
              attributes: { friendly_name: 'Door' },
            },
          });
          const { search, rows } = await openPicker();

          await type(search, 'door');

          const names = [...rows()].map((row) => row.querySelector('.entity-name').textContent);
          expect(names.slice(0, 2)).toEqual(['Door', 'Back door light']);
        });

        test('says so once when nothing matches, and gives the rows back when the search is cleared', async () => {
          manyEntities(300);
          const { search, rows, list } = await openPicker();

          await type(search, 'zzzzzz');
          expect(rows()).toHaveLength(0);
          expect(list.querySelectorAll('.entity-selector-empty')).toHaveLength(1);
          expect(list.textContent).toBe('No matching entities found.');

          await type(search, '');
          expect(rows()).toHaveLength(100);
          expect(list.textContent).not.toContain('No matching entities found.');
        });

        test('opens the alert dialog for the row that is picked, from the first page or from a search', async () => {
          manyEntities(300);
          const { search, rows } = await openPicker();
          await type(search, 'reading 0042');

          rows()[0].querySelector('.entity-selector-btn').click();
          await tick();

          expect(document.getElementById('alert-config-modal').classList.contains('hidden')).toBe(
            false
          );
          expect(document.getElementById('alert-config-title').textContent).toContain('Reading 42');
        });

        test('marks an entity that already has an alert as one to edit', async () => {
          manyEntities(300);
          const { search, rows } = await openPicker();
          await type(search, 'kitchen');

          const button = rows()[0].querySelector('.entity-selector-btn');
          expect(button.classList.contains('edit')).toBe(true);
          expect(button.textContent.trim()).toBe('Edit alert');
        });

        test('reads each name once, not once per comparison', async () => {
          let reads = 0;
          const entities = { ...state.STATES };
          for (let index = 0; index < 2000; index += 1) {
            const id = `sensor.counted_${String(index).padStart(4, '0')}`;
            const name = `Counted ${index}`;
            entities[id] = {
              entity_id: id,
              state: '1',
              attributes: {
                get friendly_name() {
                  reads += 1;
                  return name;
                },
              },
            };
          }
          state.setStates(entities);
          reads = 0;

          await openPicker();

          // Sorting by a name worked out at each comparison read it tens of thousands of times.
          expect(reads).toBeLessThanOrEqual(2000 * 2);
        });
      });

      describe('with an entity Home Assistant does not list', () => {
        beforeEach(() => {
          state.CONFIG.entityAlerts.alerts['light.gone'] = {
            onSpecificState: true,
            targetState: 'on',
          };
          settings.renderAlertsListInline();
        });
        const row = (id) =>
          document.querySelector(`.edit-alert[data-entity="${id}"]`)?.closest('.alert-item') ??
          null;

        test('keeps its row, under its id, with Edit and Remove', () => {
          state.setStates({});
          settings.renderAlertsListInline();

          const orphan = row('light.gone');
          expect(orphan).not.toBeNull();
          expect(orphan.querySelector('.alert-name').textContent).toBe('light.gone');
          expect(orphan.querySelector('.alert-type').textContent).toBe('When state is on');
          expect(orphan.querySelector('.alert-missing').textContent).toBe('Unavailable');
          expect(orphan.querySelector('.alert-icon svg')).not.toBeNull();
          expect(orphan.querySelector('.edit-alert').disabled).toBe(false);
          expect(orphan.querySelector('.remove-alert').disabled).toBe(false);
          // Every alert is listed while the states have not loaded, and none claims to be missing
          // once its entity is known.
          expect(document.querySelectorAll('.alert-item')).toHaveLength(3);
          expect(document.querySelector('.no-alerts-message')).toBeNull();
        });

        test('wraps a long id at its dots and underscores, not inside its words', () => {
          // With no break opportunity of its own, the id broke anywhere: "sensor.living_room_nor" /
          // "th_wall_temperature_s".
          const id = 'sensor.living_room_north_wall_temperature';
          state.CONFIG.entityAlerts.alerts[id] = { onStateChange: true };
          state.setStates({});
          settings.renderAlertsListInline();

          const name = row(id).querySelector('.alert-name');
          expect(name.textContent).toBe(id);
          expect(name.innerHTML).toBe(
            'sensor.<wbr>living_<wbr>room_<wbr>north_<wbr>wall_<wbr>temperature'
          );
          expect(row(id).querySelector('.alert-actions').getAttribute('aria-label')).toBe(id);
        });

        test('does not mark an entity that is listed', () => {
          expect(row('switch.kitchen').querySelector('.alert-missing')).toBeNull();
          expect(row('switch.kitchen').querySelector('.alert-name').textContent).toBe('Kitchen');
          expect(row('light.gone').querySelector('.alert-missing')).not.toBeNull();
        });

        test('can be removed, which an orphan could not be before', async () => {
          mockDialogs.showConfirm.mockResolvedValueOnce(true);
          mockElectronAPI.updateConfig.mockImplementationOnce(async (next) => next);

          row('light.gone').querySelector('.remove-alert').click();
          await tick();
          await tick();

          expect(mockDialogs.showConfirm.mock.calls.at(-1)[1]).toContain('light.gone');
          expect(
            mockElectronAPI.updateConfig.mock.calls.at(-1)[0].entityAlerts.alerts
          ).not.toHaveProperty('light.gone');
          expect(row('light.gone')).toBeNull();
        });

        test('can be edited under its id', async () => {
          row('light.gone').querySelector('.edit-alert').click();
          await tick();

          expect(document.getElementById('alert-config-title').textContent).toBe(
            'Configure alert – light.gone'
          );
          expect(document.getElementById('target-state-input').value).toBe('on');
        });

        test('says there are no alerts only when there are none', () => {
          state.CONFIG.entityAlerts.alerts = {};
          settings.renderAlertsListInline();

          expect(document.querySelector('.no-alerts-message')).not.toBeNull();
          expect(document.querySelector('.alert-item')).toBeNull();
        });
      });

      describe('the Specific State field', () => {
        const openFor = async (entityId) => {
          document.querySelector(`.edit-alert[data-entity="${entityId}"]`).click();
          await tick();
          const condition = document.getElementById('alert-condition');
          condition.value = 'specific-state';
          condition.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const options = () =>
          [...document.querySelectorAll('#target-state-options option')].map(
            (option) => option.value
          );

        test('suggests the states a lock really has, so the label on its tile is not guessed', async () => {
          state.CONFIG.entityAlerts.alerts['lock.front'] = { onStateChange: true };
          state.setStates({
            ...state.STATES,
            'lock.front': {
              entity_id: 'lock.front',
              state: 'locked',
              attributes: { friendly_name: 'Front door' },
            },
          });
          settings.renderAlertsListInline();

          await openFor('lock.front');

          expect(options().slice(0, 3)).toEqual(['locked', 'unlocked', 'locking']);
          expect(options()).toEqual(expect.arrayContaining(['jammed', 'unavailable', 'unknown']));
        });

        test("suggests a thermostat's own modes", async () => {
          state.CONFIG.entityAlerts.alerts['climate.hall'] = { onStateChange: true };
          state.setStates({
            ...state.STATES,
            'climate.hall': {
              entity_id: 'climate.hall',
              state: 'heat',
              attributes: { friendly_name: 'Hall', hvac_modes: ['off', 'heat', 'eco'] },
            },
          });
          settings.renderAlertsListInline();

          await openFor('climate.hall');

          expect(options()).toEqual(expect.arrayContaining(['heat', 'off', 'eco']));
        });

        test('is refilled for the next entity, not appended to', async () => {
          await openFor('switch.kitchen');
          const first = options();
          settings.closeAlertConfigModal();
          await tick();
          await openFor('light.living_room');

          expect(first).toEqual(['off', 'on', 'unavailable', 'unknown']);
          expect(options()).toEqual(expect.arrayContaining(['on', 'off']));
          expect(new Set(options()).size).toBe(options().length);
        });

        test('saves what was typed the way Home Assistant spells it', async () => {
          await openFor('switch.kitchen');
          document.getElementById('target-state-input').value = 'Not Home';
          mockElectronAPI.updateConfig.mockImplementationOnce(async (next) => next);

          await settings.saveAlert();

          const saved =
            mockElectronAPI.updateConfig.mock.calls.at(-1)[0].entityAlerts.alerts['switch.kitchen'];
          expect(saved.onSpecificState).toBe(true);
          expect(saved.targetState).toBe('not_home');
        });

        test('still asks for a state when none was typed', async () => {
          await openFor('switch.kitchen');
          document.getElementById('target-state-input').value = '   ';
          mockDialogs.showToast.mockClear();
          mockElectronAPI.updateConfig.mockClear();

          await settings.saveAlert();

          expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
          expect(document.getElementById('target-state-input-error').textContent).toBe(
            'Enter a target state.'
          );
        });
      });

      describe('the switch for unavailable and unknown', () => {
        const row = () => document.querySelector('#alert-config-modal .alert-switch-row');
        const toggle = () => document.getElementById('alert-notify-unavailable');
        const open = async (entityId) => {
          document.querySelector(`.edit-alert[data-entity="${entityId}"]`).click();
          await tick();
        };
        const chooseCondition = (value) => {
          const condition = document.getElementById('alert-condition');
          condition.value = value;
          condition.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const savedRule = (entityId) =>
          mockElectronAPI.updateConfig.mock.calls.at(-1)[0].entityAlerts.alerts[entityId];

        // The mock API is made once for the whole file, so what this block swaps in has to be put
        // back: a reset would leave every test after it with an updateConfig that returns nothing.
        let defaultUpdateConfig;
        beforeEach(() => {
          state.CONFIG.entityAlerts.alerts['switch.kitchen'] = {
            onStateChange: true,
            notifyOnUnavailable: false,
          };
          settings.renderAlertsListInline();
          defaultUpdateConfig = mockElectronAPI.updateConfig.getMockImplementation();
          mockElectronAPI.updateConfig.mockClear();
          mockElectronAPI.updateConfig.mockImplementation(async (next) => next);
        });
        afterEach(() => mockElectronAPI.updateConfig.mockImplementation(defaultUpdateConfig));

        test('is on for a rule saved before it existed, with a label and a line of help', async () => {
          await open('light.living_room');

          expect(row().hidden).toBe(false);
          expect(toggle().checked).toBe(true);
          expect(row().querySelector('label').getAttribute('for')).toBe('alert-notify-unavailable');
          expect(row().querySelector('label').textContent).toBe(
            'Notify when unavailable or unknown'
          );
          const help = document.getElementById(toggle().getAttribute('aria-describedby'));
          expect(help.className).toBe('form-help');
          expect(help.textContent).toBe(
            'Waits 30 seconds first, and tells you at most once every 15 minutes per device.'
          );
        });

        test('says the wait and the limit the alerts really apply', async () => {
          const {
            UNAVAILABLE_GRACE_MS,
            UNAVAILABLE_NOTIFY_INTERVAL_MS,
          } = require('../../src/alert-rules.js');
          await open('light.living_room');

          expect(
            document.getElementById(toggle().getAttribute('aria-describedby')).textContent
          ).toBe(
            `Waits ${UNAVAILABLE_GRACE_MS / 1000} seconds first, and tells you at most once every ${
              UNAVAILABLE_NOTIFY_INTERVAL_MS / 60000
            } minutes per device.`
          );
        });

        test('shows a rule that has it off as off', async () => {
          await open('switch.kitchen');
          expect(toggle().checked).toBe(false);
        });

        test('is saved with the rule: off, and on when left alone', async () => {
          await open('switch.kitchen');
          toggle().checked = true;
          await settings.saveAlert();
          expect(savedRule('switch.kitchen').notifyOnUnavailable).toBe(true);

          settings.closeAlertConfigModal();
          await tick();
          await open('light.living_room');
          await settings.saveAlert();
          expect(savedRule('light.living_room').notifyOnUnavailable).toBe(true);

          settings.closeAlertConfigModal();
          await tick();
          await open('light.living_room');
          toggle().checked = false;
          await settings.saveAlert();
          expect(savedRule('light.living_room').notifyOnUnavailable).toBe(false);
          expect(savedRule('light.living_room').onStateChange).toBe(true);
        });

        test('is offered only for a State Change rule, and not saved for another', async () => {
          await open('light.living_room');
          toggle().checked = false;
          for (const condition of ['specific-state', 'above', 'below']) {
            chooseCondition(condition);
            expect(row().hidden).toBe(true);
          }
          chooseCondition('state-change');
          expect(row().hidden).toBe(false);

          chooseCondition('above');
          document.getElementById('alert-threshold').value = '20';
          await settings.saveAlert();
          expect(savedRule('light.living_room').onNumericThreshold).toBe(true);
          expect(savedRule('light.living_room')).not.toHaveProperty('notifyOnUnavailable');
        });

        test('is not toggled by Enter, which saves the fields', async () => {
          await open('light.living_room');
          const event = new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
          });
          toggle().dispatchEvent(event);
          expect(event.defaultPrevented).toBe(false);
          expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
        });
      });

      test('puts focus on the Add button when the alert it was removing is gone', async () => {
        const remove = document.querySelector('.remove-alert[data-entity="switch.kitchen"]');
        remove.focus();
        mockDialogs.showConfirm.mockResolvedValueOnce(true);
        mockElectronAPI.updateConfig.mockImplementationOnce(async (next) => next);

        remove.click();
        await tick();
        await tick();

        // The Remove button went with the row, so the confirmation is told where focus goes instead.
        const [, , options] = mockDialogs.showConfirm.mock.calls.at(-1);
        expect(document.querySelector('.remove-alert[data-entity="switch.kitchen"]')).toBeNull();
        expect(options.focusFallback()).toBe(document.querySelector('.add-alert-btn'));
      });
    });
  });

  describe('Support Development dialog', () => {
    afterEach(() => {
      document.getElementById('donate-modal')?.remove();
      document.getElementById('open-donate-modal-btn')?.remove();
    });

    test('says a bad amount under the field, marks the field, and clears it when the amount changes', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `<button id="open-donate-modal-btn" type="button"></button>
        <div id="donate-modal" class="modal hidden">
          <div class="modal-content">
            <div class="modal-header"><h2>Support</h2></div>
            <div class="modal-body">
              <p id="donate-intro">Thank you</p>
              <input name="donate-frequency" type="radio" value="one-time" checked />
              <button type="button" class="donate-amount-chip selected" data-amount="5" aria-pressed="true">$5</button>
              <input id="donate-custom-amount" type="number" min="1" max="12000" step="1" />
              <p id="donate-amount-error" role="alert" hidden></p>
            </div>
            <div class="modal-footer"><button id="donate-continue-btn" type="button">Continue</button></div>
          </div>
        </div>`
      );
      mockElectronAPI.openExternal = jest.fn().mockResolvedValue({ success: true });
      await settings.openSettings();
      document.getElementById('open-donate-modal-btn').click();
      // The dialog takes its own focus first; then the person works in it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const modal = document.getElementById('donate-modal');
      const amount = document.getElementById('donate-custom-amount');
      const error = document.getElementById('donate-amount-error');
      mockDialogs.showToast.mockClear();

      expect(modal.getAttribute('aria-describedby')).toBe('donate-intro');
      amount.value = '0.5';
      document.getElementById('donate-continue-btn').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // A persistent message tied to the field, not a toast that lands on the help text.
      expect(error.hidden).toBe(false);
      expect(error.textContent).toBe('Please enter a whole dollar amount between $1 and $12,000.');
      expect(amount.getAttribute('aria-invalid')).toBe('true');
      expect(amount.getAttribute('aria-describedby')).toBe('donate-amount-error');
      expect(document.activeElement).toBe(amount);
      expect(mockDialogs.showToast).not.toHaveBeenCalled();
      expect(mockElectronAPI.openExternal).not.toHaveBeenCalled();

      amount.value = '10';
      amount.dispatchEvent(new Event('input', { bubbles: true }));
      expect(error.hidden).toBe(true);
      expect(amount.hasAttribute('aria-invalid')).toBe(false);
      expect(amount.hasAttribute('aria-describedby')).toBe(false);
    });

    test('continues on Enter in the custom amount field', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `<button id="open-donate-modal-btn" type="button"></button>
        <div id="donate-modal" class="modal hidden">
          <input name="donate-frequency" type="radio" value="one-time" checked />
          <input id="donate-custom-amount" type="number" min="1" max="12000" step="1" />
          <button id="donate-continue-btn" type="button">Continue</button>
        </div>`
      );
      mockElectronAPI.openExternal = jest.fn().mockResolvedValue({ success: true });
      await settings.openSettings();
      document.getElementById('open-donate-modal-btn').click();

      const amount = document.getElementById('donate-custom-amount');
      amount.value = '25';
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      amount.dispatchEvent(enter);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(enter.defaultPrevented).toBe(true);
      expect(mockElectronAPI.openExternal).toHaveBeenCalledWith(
        expect.stringContaining('amount=25')
      );
    });
  });

  describe('Saving and the connection card', () => {
    const flushAsync = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    const oauthConnected = (url = 'https://ha.example.test') => {
      state.CONFIG.homeAssistant = {
        url,
        token: 'short-lived-access-token',
        authMethod: 'oauth',
        oauthStatus: 'connected',
      };
    };

    describe('local Home Assistant discovery', () => {
      const scan = () => document.querySelector('#ha-connection-heading button');
      const results = () => document.querySelectorAll('#ha-discovery .ha-discovery-item');
      const address = () => document.getElementById('ha-url');
      const server = { name: 'Home <b>west</b>', url: 'http://ha.local:8123' };

      beforeEach(() => {
        mockElectronAPI.discoverHomeAssistant = jest.fn();
      });
      afterEach(() => {
        delete mockElectronAPI.discoverHomeAssistant;
        mockElectronAPI.platform = 'test';
      });

      test('scans on demand, preserves a draft and treats a picked result like a typed address', async () => {
        oauthConnected();
        let finish;
        mockElectronAPI.discoverHomeAssistant.mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve;
          })
        );
        await settings.openSettings();
        expect(scan().textContent).toBe('Scan local network');
        expect(mockElectronAPI.discoverHomeAssistant).not.toHaveBeenCalled();
        scan().click();
        scan().click();
        expect(scan().disabled).toBe(true);
        expect(mockElectronAPI.discoverHomeAssistant).toHaveBeenCalledTimes(1);
        expect(document.querySelector('#ha-discovery [role="status"]').textContent).toBe(
          'Scanning local network...'
        );
        address().value = 'draft.local';
        finish({ servers: [server, { name: 'Other', url: 'http://other.local' }] });
        await flushAsync();
        expect(address().value).toBe('draft.local');
        expect(scan().disabled).toBe(false);
        expect(results()).toHaveLength(2);
        expect(results()[0].textContent).toContain(server.name);
        expect(results()[0].querySelector('b')).toBeNull();
        expect(results()[0].querySelector('.ha-discovery-url').dir).toBe('ltr');
        results()[0].click();
        expect(document.activeElement).toBe(address());
        expect(address().value).toBe(server.url);
        expect(document.getElementById('connect-ha-oauth-btn').dataset.action).toBe('reconnect');
        expect(results()).toHaveLength(0);
        expect(state.CONFIG.homeAssistant.url).toBe('https://ha.example.test');
        expect(mockElectronAPI.startHomeAssistantOAuth).not.toHaveBeenCalled();
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      });

      test('offers a retry after no results or an error and clears URL errors on selection', async () => {
        mockElectronAPI.platform = 'darwin';
        mockElectronAPI.discoverHomeAssistant
          .mockResolvedValueOnce({ servers: [] })
          .mockRejectedValueOnce(new Error('unavailable'))
          .mockResolvedValueOnce({ servers: [server] });
        await settings.openSettings();
        const status = document.querySelector('#ha-discovery [role="status"]');
        address().value = '';
        document.getElementById('connect-ha-oauth-btn').click();
        expect(fieldError('ha-url')).toBe('Home Assistant URL cannot be empty');
        scan().click();
        await flushAsync();
        expect(status.textContent).toContain('No local Home Assistant servers found.');
        expect(status.textContent).toContain('Privacy & Security > Local Network');
        expect(scan().textContent).toBe('Scan again');
        scan().click();
        await flushAsync();
        expect(status.textContent).toContain('Could not scan the local network.');
        scan().click();
        await flushAsync();
        results()[0].click();
        expect(fieldError('ha-url')).toBeNull();
        expect(address().value).toBe(server.url);
      });

      test('translates an open result list without scanning again or changing the names', async () => {
        const i18n = require('../../src/i18n.js');
        const german = require('../../locales/de.json');
        mockElectronAPI.discoverHomeAssistant.mockResolvedValue({ servers: [server] });
        await settings.openSettings();
        scan().click();
        await flushAsync();
        try {
          i18n.setLocaleBootstrap({ activeLocale: 'de', messages: german });
          i18n.translateDocument(document);
          expect(scan().textContent).toBe(german['Scan again']);
          expect(document.querySelector('#ha-discovery [role="status"]').textContent).toBe(
            german['Found on your local network:']
          );
          expect(results()[0].textContent).toContain(server.name);
          expect(mockElectronAPI.discoverHomeAssistant).toHaveBeenCalledTimes(1);
        } finally {
          i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        }
      });

      test('reveals results in a short panel unless the person has scrolled away', async () => {
        const panel = document.getElementById('ha-connection-heading').parentElement;
        panel.classList.add('modal-body');
        mockElectronAPI.discoverHomeAssistant.mockResolvedValue({ servers: [server] });
        await settings.openSettings();
        const section = document.getElementById('ha-discovery');
        section.scrollIntoView = jest.fn();
        scan().focus();
        scan().click();
        expect(section.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
        await flushAsync();
        expect(section.scrollIntoView).toHaveBeenCalledTimes(2);
        expect(document.activeElement).toBe(scan());

        scan().click();
        panel.scrollTop = 300;
        address().focus();
        await flushAsync();
        expect(section.scrollIntoView).toHaveBeenCalledTimes(3);
        expect(document.activeElement).toBe(address());
      });

      test('a late scan cannot populate a reopened form or reenable its busy button', async () => {
        let finish;
        let finishNew;
        mockElectronAPI.discoverHomeAssistant
          .mockReturnValueOnce(
            new Promise((resolve) => {
              finish = resolve;
            })
          )
          .mockReturnValueOnce(
            new Promise((resolve) => {
              finishNew = resolve;
            })
          );
        await settings.openSettings();
        scan().click();
        settings.closeSettings();
        await settings.openSettings();
        expect(document.querySelectorAll('#ha-connection-heading button')).toHaveLength(1);
        scan().click();
        finish({ servers: [server] });
        await flushAsync();
        expect(results()).toHaveLength(0);
        expect(scan().disabled).toBe(true);
        finishNew({ servers: [server] });
        await flushAsync();
        expect(results()).toHaveLength(1);
        expect(scan().disabled).toBe(false);
      });
    });

    describe('window settings before connecting', () => {
      beforeEach(() => {
        state.CONFIG.homeAssistant = {
          url: '',
          authMethod: 'token',
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        };
        mockElectronAPI.platform = 'darwin';
        mockElectronAPI.previewWindowEffects = jest.fn().mockResolvedValue(undefined);
      });

      afterEach(() => {
        mockElectronAPI.platform = 'test';
      });

      test('turning off Always on top previews it immediately and Cancel releases the preview', async () => {
        await settings.openSettings();
        document.getElementById('always-on-top').click();
        expect(mockElectronAPI.previewWindowEffects).toHaveBeenCalledWith({ alwaysOnTop: false });
        expect(state.CONFIG.alwaysOnTop).toBe(true);
        settings.closeSettings();
        expect(mockElectronAPI.previewWindowEffects).toHaveBeenCalledWith({ alwaysOnTop: null });
        expect(mockElectronAPI.setAlwaysOnTop).not.toHaveBeenCalled();
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      });

      test('Save keeps Always on top off when setup is still blank', async () => {
        mockElectronAPI.setAlwaysOnTop.mockResolvedValueOnce({ success: true, applied: true });
        mockElectronAPI.getWindowState.mockResolvedValueOnce({ alwaysOnTop: false });
        await settings.openSettings();
        document.getElementById('always-on-top').click();
        await settings.saveSettings();
        expect(fieldError('ha-url')).toBeNull();
        expect(state.CONFIG.alwaysOnTop).toBe(false);
        expect(state.CONFIG.homeAssistant).toMatchObject({
          url: '',
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        });
        expect(mockElectronAPI.setAlwaysOnTop).toHaveBeenCalledWith(false);
        expect(mockWebsocket.connect).not.toHaveBeenCalled();
        expect(document.getElementById('settings-modal').classList).toContain('hidden');
      });

      test('saving before setup leaves missing credentials alone', async () => {
        state.CONFIG.homeAssistant = { url: '' };
        await settings.openSettings();
        await settings.saveSettings();
        expect(mockElectronAPI.updateConfig).toHaveBeenCalled();
        expect(state.CONFIG.homeAssistant.token).toBeUndefined();
        expect(mockWebsocket.connect).not.toHaveBeenCalled();
      });

      test.each([
        ['ha-token', 'new-token'],
        ['ha-fallback-url', 'http://other.local:8123'],
      ])('%s still needs a server address', async (field, value) => {
        await settings.openSettings();
        document.getElementById(field).value = value;
        await settings.saveSettings();
        expect(fieldError('ha-url')).toBe('Home Assistant URL cannot be empty');
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      });
    });

    describe('the Save button', () => {
      test('a second press while a save is running does nothing, and the button says it is busy', async () => {
        await settings.openSettings();
        let finish;
        window.electronAPI.updateConfig.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve(JSON.parse(JSON.stringify(state.CONFIG)));
            })
        );
        const save = document.getElementById('save-settings');

        const first = settings.saveSettings();
        await flushAsync();
        const second = settings.saveSettings();
        await second;

        expect(window.electronAPI.updateConfig).toHaveBeenCalledTimes(1);
        expect(save.getAttribute('aria-busy')).toBe('true');
        expect(save.disabled).toBe(true);

        finish();
        await first;

        expect(save.hasAttribute('aria-busy')).toBe(false);
        expect(save.disabled).toBe(false);
        // The next save is its own
        await settings.openSettings();
        await settings.saveSettings();
        expect(window.electronAPI.updateConfig).toHaveBeenCalledTimes(2);
      });

      test('a save that is refused leaves the button usable again', async () => {
        await settings.openSettings();
        document.getElementById('ha-url').value = 'ftp://nope';

        await settings.saveSettings();

        const save = document.getElementById('save-settings');
        expect(save.disabled).toBe(false);
        expect(save.hasAttribute('aria-busy')).toBe(false);
      });
    });

    describe('the custom icons toast', () => {
      test('is not shown on a save that left the icons alone', async () => {
        state.CONFIG.customEntityIcons = { 'light.living_room': '💡' };
        await settings.openSettings();
        document.getElementById('density-select').value = 'compact';
        document
          .getElementById('density-select')
          .dispatchEvent(new Event('change', { bubbles: true }));

        await settings.saveSettings();

        expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
          expect.stringContaining('Custom icons saved'),
          expect.anything(),
          expect.anything()
        );
      });

      test('is shown once the icons were edited', async () => {
        await openSettingsWithCustomIconsExpanded();
        const input = document.querySelector('[data-custom-icon-input="light.living_room"]');
        input.value = '🔥';
        document.querySelector('[data-custom-icon-apply="light.living_room"]').click();

        await settings.saveSettings();

        // Pages, as the rest of the app calls them, not "tabs/tiles".
        expect(mockDialogs.showToast).toHaveBeenCalledWith(
          'Custom icons saved. They show on your pages right away.',
          'success',
          expect.any(Number)
        );
      });
    });

    describe('the restart prompts', () => {
      const askedToRestart = () =>
        mockDialogs.showConfirm.mock.calls.filter(([title]) => title === 'Restart required');

      test('Always on top asks in the themed dialog, and Restart now restarts', async () => {
        await settings.openSettings();
        document.getElementById('always-on-top').checked = false;
        mockDialogs.showConfirm.mockImplementation(async () => true);

        await settings.saveSettings();

        expect(askedToRestart()).toEqual([
          [
            'Restart required',
            'Changing “Always on top” may require a restart. Restart now?',
            expect.objectContaining({
              confirmText: 'Restart now',
              cancelText: 'Later',
              confirmClass: 'btn-primary',
            }),
          ],
        ]);
        expect(window.electronAPI.restartApp).toHaveBeenCalledTimes(1);
        expect(window.electronAPI.focusWindow).toHaveBeenCalled();
      });

      test('Later keeps the app running and still hands the focus back', async () => {
        await settings.openSettings();
        document.getElementById('always-on-top').checked = false;

        await settings.saveSettings();

        expect(askedToRestart()).toHaveLength(1);
        expect(window.electronAPI.restartApp).not.toHaveBeenCalled();
        expect(window.electronAPI.focusWindow).toHaveBeenCalled();
        // Settings closed and the save went through
        expect(state.CONFIG.alwaysOnTop).toBe(false);
        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(true);
      });

      test('leaving or reaching 100% opacity on Linux asks in the themed dialog too', async () => {
        mockElectronAPI.platform = 'linux';
        state.CONFIG.opacity = 1;
        state.CONFIG.desktopCapabilities = { alwaysTransparentWindows: false };
        await settings.openSettings();
        document.getElementById('opacity-slider').value = '60';
        mockDialogs.showConfirm.mockImplementation(async () => true);

        await settings.saveSettings();

        const [call] = askedToRestart();
        expect(call[1]).toBe(
          'Changing opacity between 100% and transparent on Linux requires an app restart. Restart now?'
        );
        expect(window.electronAPI.restartApp).toHaveBeenCalledTimes(1);
      });

      test('never uses the browser confirm, which has no title and says OK in the system language', async () => {
        window.confirm = jest.fn(() => true);
        await settings.openSettings();
        document.getElementById('always-on-top').checked = false;

        await settings.saveSettings();

        expect(window.confirm).not.toHaveBeenCalled();
      });
    });

    describe('Home Assistant URL', () => {
      test('is written back as the address that will be used', async () => {
        await settings.openSettings();
        const haUrl = document.getElementById('ha-url');
        haUrl.value = 'HTTP://Ha.Local:8123/lovelace/0';

        await settings.saveSettings();

        expect(haUrl.value).toBe('http://ha.local:8123');
      });

      test('Connect with a bad address says so under the field, not in the status line', async () => {
        await settings.openSettings();
        document.getElementById('ha-url').value = 'http://';

        document.getElementById('connect-ha-oauth-btn').click();
        await flushAsync();

        expect(fieldError('ha-url')).toBe('Invalid URL: missing hostname');
        expect(window.electronAPI.startHomeAssistantOAuth).not.toHaveBeenCalled();
        expect(document.getElementById('ha-oauth-status').dataset.status).not.toBe('error');
      });

      test('Connect shows the address it uses', async () => {
        await settings.openSettings();
        const haUrl = document.getElementById('ha-url');
        haUrl.value = 'ha.local:8123';
        mockElectronAPI.startHomeAssistantOAuth.mockResolvedValueOnce({
          success: true,
          config: {
            ...state.CONFIG,
            homeAssistant: {
              url: 'http://ha.local:8123',
              token: 'x',
              authMethod: 'oauth',
              oauthStatus: 'connected',
            },
          },
        });

        document.getElementById('connect-ha-oauth-btn').click();
        await flushAsync();

        expect(mockElectronAPI.startHomeAssistantOAuth).toHaveBeenCalledWith(
          'http://ha.local:8123'
        );
      });

      test('a status line that said the test passed is cleared when the address or token is edited', async () => {
        await settings.openSettings();
        document.getElementById('ha-url').value = 'http://ha.local:8123';
        document.getElementById('ha-token').value = 'a-token';
        document.getElementById('test-ha-connection-btn').click();
        await flushAsync();
        const status = document.getElementById('test-ha-connection-status');
        expect(status.dataset.status).toBe('success');
        expect(status.textContent).toBe(
          'Token accepted. Home Assistant is reachable. Select Save and close to keep it.'
        );

        document.getElementById('ha-token').dispatchEvent(new Event('input', { bubbles: true }));

        expect(status.textContent).toBe('');
        expect(status.dataset.status).toBe('');
      });
    });

    describe('what a failed connection test says', () => {
      const testAndRead = async (result) => {
        mockElectronAPI.testHaConnection.mockResolvedValueOnce(result);
        await settings.openSettings();
        document.getElementById('ha-url').value = 'https://ha.example.com';
        document.getElementById('ha-token').value = 'a-token';
        document.getElementById('test-ha-connection-btn').click();
        await flushAsync();
        return document.getElementById('test-ha-connection-status').textContent;
      };

      test.each([
        [{ success: false, code: 'unreachable', status: 404 }, 'HTTP 404: check the URL and port.'],
        [{ success: false, code: 'unreachable', status: 502 }, 'HTTP 502: check the URL and port.'],
        [
          { success: false, code: 'unreachable', error: 'net::ERR_CERT_AUTHORITY_INVALID' },
          "Home Assistant uses a certificate this computer doesn't trust. Use its http:// address on your network, or install the certificate.",
        ],
        [
          { success: false, code: 'unreachable', error: 'net::ERR_CERT_COMMON_NAME_INVALID' },
          "Home Assistant uses a certificate this computer doesn't trust. Use its http:// address on your network, or install the certificate.",
        ],
        [
          { success: false, code: 'unreachable', error: 'net::ERR_SSL_PROTOCOL_ERROR' },
          'The secure connection failed. Check whether the URL should start with http:// or https://, and the port.',
        ],
        [
          { success: false, code: 'unreachable', error: 'Request timed out' },
          'Timed out. Check the URL and port.',
        ],
        [
          { success: false, code: 'unreachable', error: 'net::ERR_CONNECTION_TIMED_OUT' },
          'Timed out. Check the URL and port.',
        ],
        [
          { success: false, code: 'unreachable', error: 'net::ERR_TIMED_OUT' },
          'Timed out. Check the URL and port.',
        ],
        [
          { success: false, code: 'unreachable', error: 'net::ERR_CONNECTION_REFUSED' },
          'Could not reach Home Assistant at that URL.',
        ],
        [
          { success: false, code: 'auth-failed', status: 401 },
          'Authentication failed. Check your long-lived access token.',
        ],
      ])('%j reads as "%s"', async (result, message) => {
        expect(await testAndRead(result)).toBe(message);
      });
    });

    describe('with browser authorization', () => {
      test('the token test is off and says why, and stays off after a busy spell', async () => {
        oauthConnected();
        await settings.openSettings();
        const test = document.getElementById('test-ha-connection-btn');

        expect(test.disabled).toBe(true);
        expect(
          document.getElementById('legacy-ha-token-oauth-note').classList.contains('hidden')
        ).toBe(false);

        // Nothing to test, so a click does not run the test
        test.click();
        expect(mockElectronAPI.testHaConnection).not.toHaveBeenCalled();
      });

      test('with no authorization the token test is on and the note is hidden', async () => {
        await settings.openSettings();

        expect(document.getElementById('test-ha-connection-btn').disabled).toBe(false);
        expect(
          document.getElementById('legacy-ha-token-oauth-note').classList.contains('hidden')
        ).toBe(true);
      });

      test('an edited address is not silently dropped by Save: it says to reconnect', async () => {
        oauthConnected();
        await settings.openSettings();
        document.getElementById('ha-url').value = 'https://other.example.test';

        await settings.saveSettings();

        expect(fieldError('ha-url')).toMatch(/^Saving does not switch servers\. Select Reconnect/);
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
        expect(document.getElementById('settings-modal').classList.contains('hidden')).toBe(false);
      });

      test('the same address written another way saves as before', async () => {
        oauthConnected('https://ha.example.test');
        await settings.openSettings();
        document.getElementById('ha-url').value = 'HTTPS://ha.example.test/';
        document.getElementById('always-on-top').checked = false;

        await settings.saveSettings();

        expect(window.electronAPI.updateConfig).toHaveBeenCalled();
        expect(document.querySelector('[data-field-error-for]')).toBeNull();
      });

      test('Disconnect asks first, and declining leaves the authorization alone', async () => {
        oauthConnected();
        await settings.openSettings();
        mockDialogs.showConfirm.mockResolvedValueOnce(false);

        document.getElementById('disconnect-ha-oauth-btn').click();
        await flushAsync();

        expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
          'Disconnect',
          'Disconnect this widget from Home Assistant? You will need to authorize again.',
          expect.objectContaining({ confirmText: 'Disconnect', confirmClass: 'btn-danger' })
        );
        expect(mockElectronAPI.disconnectHomeAssistantOAuth).not.toHaveBeenCalled();
      });

      test('Disconnect goes ahead once confirmed', async () => {
        oauthConnected();
        await settings.openSettings();

        document.getElementById('disconnect-ha-oauth-btn').click();
        await flushAsync();

        expect(mockElectronAPI.disconnectHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      });
    });

    describe('with a legacy token and a connection that is down', () => {
      const hooks = (status, reason = '') => ({
        initUpdateUI: jest.fn(),
        getConnectionState: () => ({ status, reason }),
      });

      test('opens the token section with the error when the token was rejected', async () => {
        await settings.openSettings(
          hooks(
            'auth-failed',
            'Authentication failed. Check your long-lived access token in Settings.'
          )
        );

        const status = document.getElementById('ha-oauth-status');
        expect(status.dataset.status).toBe('error');
        // Not "...in Settings": the line is in Settings, right above the token field.
        expect(status.textContent).toBe(
          'Authentication failed. Check your long-lived access token.'
        );
        expect(document.getElementById('legacy-ha-token-settings').open).toBe(true);
      });

      test('puts the cursor in the token field when the token was rejected', async () => {
        await settings.openSettings(hooks('auth-failed', 'Home Assistant refused the token.'));
        // The dialog takes its own focus first, a moment after it opens
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(document.activeElement).toBe(document.getElementById('ha-token'));
      });

      test('leaves the cursor on the page tab when nothing is wrong with the token', async () => {
        await settings.openSettings(hooks('connected'));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(document.activeElement).not.toBe(document.getElementById('ha-token'));
      });

      test('shows the last reason a healthy-looking page would hide while disconnected', async () => {
        await settings.openSettings(hooks('disconnected', 'Could not reach 192.168.1.5'));

        const status = document.getElementById('ha-oauth-status');
        expect(status.dataset.status).toBe('error');
        expect(status.textContent).toBe('Could not reach 192.168.1.5');
        expect(document.getElementById('legacy-ha-token-settings').open).toBe(false);
      });

      test('says it as plain advice, not progress, when all is well', async () => {
        await settings.openSettings(hooks('connected'));

        const status = document.getElementById('ha-oauth-status');
        expect(status.dataset.status).toBe('');
        expect(status.textContent).toBe(
          'Browser authorization is recommended. The access token option remains available below.'
        );
      });

      describe('whose saved token this computer cannot read', () => {
        const reason =
          'This computer cannot decrypt the saved Home Assistant token. That happens after moving to another computer or user account. Enter the token again to reconnect.';
        const recovery = () => ({
          initUpdateUI: jest.fn(),
          getConnectionState: () => ({ status: 'disconnected', reason, needsToken: true }),
        });

        test('says why beside the open token field, and puts the cursor in it', async () => {
          await settings.openSettings(recovery());
          await new Promise((resolve) => setTimeout(resolve, 0));

          const status = document.getElementById('ha-oauth-status');
          expect(status.dataset.status).toBe('error');
          expect(status.textContent).toBe(reason);
          expect(document.getElementById('legacy-ha-token-settings').open).toBe(true);
          expect(document.activeElement).toBe(document.getElementById('ha-token'));
          // The status line says it; a toast on opening used to say it a third time.
          expect(mockDialogs.showToast).not.toHaveBeenCalled();
        });

        test('is brought to General with the token field when Settings was left on another page', async () => {
          await settings.openSettings(recovery());
          const generalTab = document.createElement('button');
          generalTab.className = 'tab-link';
          generalTab.dataset.tab = 'general';
          const tabs = document.createElement('div');
          tabs.className = 'modal-tabs';
          tabs.appendChild(generalTab);
          document.getElementById('settings-modal').appendChild(tabs);
          const openedTab = jest.fn();
          generalTab.addEventListener('click', openedTab);
          document.getElementById('legacy-ha-token-settings').open = false;
          document.body.focus();

          settings.revealHomeAssistantToken();

          expect(openedTab).toHaveBeenCalled();
          expect(document.getElementById('legacy-ha-token-settings').open).toBe(true);
          expect(document.activeElement).toBe(document.getElementById('ha-token'));
        });
      });

      test('follows the connection while Settings is open', async () => {
        let current = { status: 'connected', reason: '' };
        await settings.openSettings({ initUpdateUI: jest.fn(), getConnectionState: () => current });
        const status = document.getElementById('ha-oauth-status');
        expect(status.dataset.status).toBe('');

        current = {
          status: 'auth-failed',
          reason: 'Authentication failed. Check your long-lived access token in Settings.',
        };
        settings.refreshHomeAssistantAuthStatus();

        expect(status.dataset.status).toBe('error');
        // The connection's reason is written for the main window; here it is said without "in
        // Settings".
        expect(status.textContent).toBe(
          'Authentication failed. Check your long-lived access token.'
        );
      });
    });

    describe('the media player select with nothing to pick', () => {
      test('is off and says why when Home Assistant has no media players', async () => {
        state.setStates({ 'light.desk': { entity_id: 'light.desk', state: 'on', attributes: {} } });
        await settings.openSettings();

        const select = document.getElementById('primary-media-player');
        const note = document.getElementById('primary-media-player-empty');
        expect(select.disabled).toBe(true);
        expect(note.classList.contains('hidden')).toBe(false);
        expect(select.getAttribute('aria-describedby')).toContain('primary-media-player-empty');
      });

      test('is usable with a media player, and the note goes with it', async () => {
        await settings.openSettings();

        const select = document.getElementById('primary-media-player');
        expect(select.disabled).toBe(false);
        expect(
          document.getElementById('primary-media-player-empty').classList.contains('hidden')
        ).toBe(true);
        expect(select.hasAttribute('aria-describedby')).toBe(false);
      });

      test('stays usable when a saved player is missing, so it can be changed to None', async () => {
        state.setStates({});
        state.CONFIG.primaryMediaPlayer = 'media_player.gone';
        await settings.openSettings();

        expect(document.getElementById('primary-media-player').disabled).toBe(false);
      });
    });

    describe('the donate dialog', () => {
      const donateMarkup = `<button id="open-donate-modal-btn" type="button"></button>
        <div id="donate-modal" class="modal hidden">
          <div class="modal-content">
            <div class="modal-header"><h2>Support</h2></div>
            <div class="modal-body">
              <p id="donate-intro">Thank you</p>
              <input name="donate-frequency" type="radio" value="one-time" checked />
              <input name="donate-frequency" type="radio" value="recurring" />
              <button type="button" class="donate-amount-chip" data-amount="3" aria-pressed="false">$3</button>
              <button type="button" class="donate-amount-chip selected" data-amount="5" aria-pressed="true">$5</button>
              <input id="donate-custom-amount" type="number" min="1" max="12000" step="1" />
              <p id="donate-amount-error" role="alert" hidden></p>
            </div>
            <div class="modal-footer"><button id="donate-continue-btn" type="button">Continue</button></div>
          </div>
        </div>`;
      afterEach(() => {
        document.getElementById('donate-modal')?.remove();
        document.getElementById('open-donate-modal-btn')?.remove();
      });

      test('starts every visit at monthly and $5, whatever the last one left', async () => {
        document.body.insertAdjacentHTML('beforeend', donateMarkup);
        await settings.openSettings();
        const open = document.getElementById('open-donate-modal-btn');
        const modal = document.getElementById('donate-modal');
        const [oneTime, monthly] = modal.querySelectorAll('input[name="donate-frequency"]');
        const amount = document.getElementById('donate-custom-amount');
        const chips = [...modal.querySelectorAll('.donate-amount-chip')];

        // A visit that ends badly: One-time, a rejected amount, no chip
        open.click();
        oneTime.checked = true;
        chips.forEach((chip) => chip.classList.remove('selected'));
        amount.value = '0';
        document.getElementById('donate-continue-btn').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(amount.getAttribute('aria-invalid')).toBe('true');
        modal.classList.add('hidden');

        open.click();

        expect(monthly.checked).toBe(true);
        expect(oneTime.checked).toBe(false);
        expect(amount.value).toBe('');
        expect(amount.hasAttribute('aria-invalid')).toBe(false);
        expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
        expect(chips[1].classList.contains('selected')).toBe(true);
      });

      test('says only that the page was opened, not that anything was donated', async () => {
        document.body.insertAdjacentHTML('beforeend', donateMarkup);
        mockElectronAPI.openExternal = jest.fn().mockResolvedValue({ success: true });
        await settings.openSettings();
        document.getElementById('open-donate-modal-btn').click();
        mockDialogs.showToast.mockClear();

        document.getElementById('donate-continue-btn').click();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(mockDialogs.showToast).toHaveBeenCalledWith(
          'Opened GitHub Sponsors in your browser.',
          'info',
          expect.any(Number)
        );
        expect(mockDialogs.showToast).not.toHaveBeenCalledWith(
          'Thank you for your support!',
          expect.anything(),
          expect.anything()
        );
      });

      describe('by card', () => {
        const cardMarkup = donateMarkup.replace(
          '<button id="donate-continue-btn"',
          `<p id="donate-monthly-note" hidden>Monthly</p>
          <button id="donate-card-btn" type="button">Donate by card</button>
          <button id="donate-continue-btn"`
        );
        const openDonate = async () => {
          document.body.insertAdjacentHTML('beforeend', cardMarkup);
          await settings.openSettings();
          document.getElementById('open-donate-modal-btn').click();
          mockDialogs.showToast.mockClear();
          // The dialog opens on Monthly; cards are for one-time donations.
          const oneTime = document.querySelector(
            'input[name="donate-frequency"][value="one-time"]'
          );
          oneTime.checked = true;
          oneTime.dispatchEvent(new Event('change'));
          return document.getElementById('donate-card-btn');
        };

        test('offers cards for one-time donations only', async () => {
          const card = await openDonate();
          const note = document.getElementById('donate-monthly-note');
          const monthly = document.querySelector(
            'input[name="donate-frequency"][value="recurring"]'
          );
          expect(card.hidden).toBe(false);
          expect(note.hidden).toBe(true);

          monthly.checked = true;
          monthly.dispatchEvent(new Event('change'));
          expect(card.hidden).toBe(true);
          expect(note.hidden).toBe(false);

          // The next visit starts at Monthly again, with the note in place of the card button.
          document.getElementById('open-donate-modal-btn').click();
          expect(card.hidden).toBe(true);
          expect(note.hidden).toBe(false);
        });

        test('stays busy while checkout is open, then thanks the donor and closes', async () => {
          let finish;
          mockElectronAPI.startCardDonation = jest.fn(
            () => new Promise((resolve) => (finish = resolve))
          );
          const card = await openDonate();
          document.getElementById('donate-custom-amount').value = '15';

          card.click();
          card.click();
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(mockElectronAPI.startCardDonation).toHaveBeenCalledTimes(1);
          expect(mockElectronAPI.startCardDonation).toHaveBeenCalledWith(15);
          expect(card.getAttribute('aria-busy')).toBe('true');
          expect(card.textContent).toBe('Waiting for checkout...');

          finish({ status: 'complete' });
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(mockDialogs.showToast).toHaveBeenCalledWith(
            'Thank you for your donation!',
            'success',
            expect.any(Number)
          );
          expect(card.hasAttribute('aria-busy')).toBe(false);
          expect(card.textContent).toBe('Donate by card');
          expect(mockElectronAPI.openExternal).not.toHaveBeenCalled();
        });

        test('says nothing after a cancel and leaves the dialog for another try', async () => {
          mockElectronAPI.startCardDonation = jest.fn().mockResolvedValue({ status: 'cancelled' });
          const card = await openDonate();
          card.click();
          await new Promise((resolve) => setTimeout(resolve, 0));

          expect(mockDialogs.showToast).not.toHaveBeenCalled();
          expect(document.getElementById('donate-modal').classList.contains('hidden')).toBe(false);
          expect(card.disabled).toBe(false);
        });

        test('says so when checkout could not open', async () => {
          mockElectronAPI.startCardDonation = jest.fn().mockResolvedValue({ status: 'failed' });
          const card = await openDonate();
          card.click();
          await new Promise((resolve) => setTimeout(resolve, 0));

          expect(mockDialogs.showToast).toHaveBeenCalledWith(
            'Could not open card checkout. Please try again.',
            'error',
            expect.any(Number)
          );
        });

        test('checks the amount before opening checkout', async () => {
          mockElectronAPI.startCardDonation = jest.fn();
          const card = await openDonate();
          document.getElementById('donate-custom-amount').value = '0';
          card.click();
          await new Promise((resolve) => setTimeout(resolve, 0));

          expect(mockElectronAPI.startCardDonation).not.toHaveBeenCalled();
          expect(document.getElementById('donate-amount-error').hidden).toBe(false);
        });

        test('says that a card donation starts at $3, which GitHub Sponsors does not', async () => {
          mockElectronAPI.startCardDonation = jest.fn();
          const card = await openDonate();
          document.getElementById('donate-custom-amount').value = '2';
          card.click();
          await new Promise((resolve) => setTimeout(resolve, 0));

          expect(mockElectronAPI.startCardDonation).not.toHaveBeenCalled();
          expect(document.getElementById('donate-amount-error').textContent).toBe(
            'Card donations start at $3.'
          );
        });
      });
    });
  });

  describe('numbers in a region that writes its own digits', () => {
    const i18n = require('../../src/i18n.js');

    // An Arabic catalog with an Egyptian region writes Arabic-Indic digits; a count passed to t()
    // raw would stay Latin beside them.
    beforeEach(() => {
      i18n.setLocaleBootstrap({
        languageSetting: 'auto',
        systemLocale: 'ar-EG',
        detectedLocale: 'ar',
        activeLocale: 'ar',
        messages: {},
      });
    });

    afterEach(() => {
      i18n.setLocaleBootstrap({ systemLocale: '', activeLocale: 'en', messages: {} });
    });

    test('writes the card numbers of the Primary Cards picker in them', async () => {
      await settings.openSettings();
      const toggle = document.getElementById('primary-cards-toggle');
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
      const labels = () =>
        [...document.querySelectorAll('#primary-cards-list [data-primary-assign]')].map(
          (button) => button.textContent
        );

      expect(labels()).toEqual(expect.arrayContaining(['Set card \u0661', 'Set card \u0662']));
      document.querySelector('#primary-cards-list [data-primary-assign="0"]').click();
      expect(labels()).toContain('Card \u0661 \u2713');
      settings.closeSettings();
    });

    test('writes the shortest passphrase in them', async () => {
      state.CONFIG.profileSync = buildProfileSync({ enabled: false, cloudFilePath: '' });
      await settings.openSettings();
      document.getElementById('profile-sync-enabled').checked = true;
      document.getElementById('profile-sync-folder-path').value = '/tmp/shared-folder';
      document.getElementById('profile-sync-encryption-enabled').checked = true;
      document.getElementById('profile-sync-passphrase').value = 'short';
      await settings.saveSettings();

      expect(fieldError('profile-sync-passphrase')).toBe(
        'Passphrase must be at least \u0668 characters long'
      );
    });

    test('counts the conflict copies next to the sync file in them', async () => {
      document
        .getElementById('settings-modal')
        .insertAdjacentHTML('beforeend', '<p id="profile-sync-provider-hint" class="hidden"></p>');
      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({
          enabled: true,
          folderWarnings: ['conflict_copies'],
          conflictCopies: ['a (conflict).json', 'b (conflict).json'],
        })
      );
      await settings.openSettings();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(document.getElementById('profile-sync-provider-hint').textContent).toMatch(
        /^Found \u0662 conflict copy file/
      );
    });
  });

  describe('Settings translations', () => {
    const i18n = require('../../src/i18n.js');
    const GERMAN = {
      'Set card {{index}}': 'Karte {{index}} setzen',
      'Card {{index}} ✓': 'Karte {{index}} ✓',
      'Weather (default)': 'Wetter (Standard)',
      'Time (default)': 'Uhrzeit (Standard)',
      'Not synced yet.': 'Noch nicht synchronisiert.',
      never: 'nie',
      '1 custom icon configured.': '1 eigenes Symbol festgelegt.',
      '{{count}} custom icons configured.': '{{count}} eigene Symbole festgelegt.',
      'All custom icons cleared. Click Save and close to persist changes.':
        'Alle eigenen Symbole entfernt. Zum Übernehmen Speichern und schließen klicken.',
      'Remove alert': 'Warnung entfernen',
      'Remove alert for “{{name}}”?': 'Warnung für „{{name}}“ entfernen?',
      Remove: 'Entfernen',
      'Profile sync upload complete.': 'Profil-Upload abgeschlossen.',
      'Accent colors': 'Akzentfarben',
    };

    beforeEach(() => {
      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: GERMAN });
    });

    afterEach(() => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
    });

    test('renders the Primary Cards picker and summary in the active language', async () => {
      await settings.openSettings();
      const toggle = document.getElementById('primary-cards-toggle');
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();

      expect(document.getElementById('primary-card-1-current').textContent).toBe(
        'Wetter (Standard)'
      );
      expect(document.getElementById('primary-card-2-current').textContent).toBe(
        'Uhrzeit (Standard)'
      );
      const assignButtons = [
        ...document.querySelectorAll('#primary-cards-list [data-primary-assign]'),
      ].map((button) => button.textContent);
      expect(assignButtons).toContain('Karte 1 setzen');
      expect(assignButtons).toContain('Karte 2 setzen');
      expect(assignButtons.some((label) => label.includes('Set Card'))).toBe(false);

      document.querySelector('#primary-cards-list [data-primary-assign="0"]').click();
      const cardOneLabels = [
        ...document.querySelectorAll('#primary-cards-list [data-primary-assign="0"]'),
      ].map((button) => button.textContent);
      expect(cardOneLabels).toContain('Karte 1 ✓');
      expect(document.getElementById('theme-options-label').textContent).toBe('Akzentfarben');
    });

    test('re-renders script-written Settings text when the language changes while open', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      state.CONFIG.customEntityIcons = { 'light.living_room': '💡', 'light.bedroom': '🛏️' };
      mockElectronAPI.getProfileSyncStatus.mockResolvedValueOnce(
        buildProfileSyncStatus({ enabled: true, lastSyncStatus: 'success', lastSyncAt: null })
      );
      await settings.openSettings();
      const status = document.getElementById('profile-sync-status');
      const summary = document.getElementById('custom-entity-icons-summary');
      expect(status.textContent).toBe('Not synced yet.');
      expect(summary.textContent).toBe('2 custom icons configured.');

      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: GERMAN });
      // The locale observer runs as a microtask after <html lang> changes.
      await Promise.resolve();

      expect(status.textContent).toBe('Noch nicht synchronisiert.');
      expect(summary.textContent).toBe('2 eigene Symbole festgelegt.');
      expect(document.getElementById('primary-card-1-current').textContent).toBe(
        'Wetter (Standard)'
      );
    });

    test('relabels the media player options, the unavailable one included, when the language changes while open', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      state.CONFIG.primaryMediaPlayer = 'media_player.gone';
      await settings.openSettings();
      const select = document.getElementById('primary-media-player');
      expect(select.selectedOptions[0].textContent).toBe('Unavailable: media_player.gone');

      i18n.setLocaleBootstrap({
        activeLocale: 'de',
        messages: {
          'None (hide media tile)': 'Keine (Medienkachel ausblenden)',
          'Unavailable: {{entityId}}': 'Nicht verfügbar: {{entityId}}',
        },
      });
      await Promise.resolve();

      expect(select.value).toBe('media_player.gone');
      expect(select.selectedOptions[0].textContent).toBe('Nicht verfügbar: media_player.gone');
      expect(select.options[0].textContent).toBe('Keine (Medienkachel ausblenden)');
    });

    test('translates the layer mode reasons when the language changes while open', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      state.CONFIG.desktopCapabilities = { layerMode: true };
      await settings.openSettings();
      const hideOnBlur = document.getElementById('hide-on-blur');
      expect(hideOnBlur.title).toBe('Desktop layer mode keeps the widget behind normal windows.');

      i18n.setLocaleBootstrap({
        activeLocale: 'de',
        messages: {
          'Desktop layer mode keeps the widget behind normal windows.':
            'Der Desktop-Layer-Modus hält das Widget hinter normalen Fenstern.',
        },
      });
      await Promise.resolve();

      expect(hideOnBlur.title).toBe(
        'Der Desktop-Layer-Modus hält das Widget hinter normalen Fenstern.'
      );
      expect(document.getElementById('always-on-top').title).toBe(hideOnBlur.title);
    });

    test('keeps an unsaved media player choice when the language changes while open', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      await settings.openSettings();
      const select = document.getElementById('primary-media-player');
      select.value = 'media_player.spotify';
      select.dispatchEvent(new Event('change'));

      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: GERMAN });
      await Promise.resolve();

      expect(select.value).toBe('media_player.spotify');
    });

    test('keeps an unsaved media player choice that Home Assistant stops reporting before the language changes', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      state.CONFIG.primaryMediaPlayer = 'media_player.bedroom_speaker';
      await settings.openSettings();
      const select = document.getElementById('primary-media-player');
      select.value = 'media_player.spotify';
      select.dispatchEvent(new Event('change'));
      delete state.STATES['media_player.spotify'];

      i18n.setLocaleBootstrap({
        activeLocale: 'de',
        messages: { 'Unavailable: {{entityId}}': 'Nicht verfügbar: {{entityId}}' },
      });
      await Promise.resolve();

      expect(select.value).toBe('media_player.spotify');
      expect(select.selectedOptions[0].textContent).toBe('Nicht verfügbar: media_player.spotify');

      await settings.saveSettings();
      expect(state.CONFIG.primaryMediaPlayer).toBe('media_player.spotify');
    });

    test('keeps the saved player that has gone offered while another is picked, through a language change', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      state.CONFIG.primaryMediaPlayer = 'media_player.gone';
      await settings.openSettings();
      const select = document.getElementById('primary-media-player');
      select.value = 'media_player.spotify';
      select.dispatchEvent(new Event('change'));

      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: GERMAN });
      await Promise.resolve();

      expect(select.value).toBe('media_player.spotify');
      // Going back to the saved one is still possible.
      expect([...select.options].map((option) => option.value)).toContain('media_player.gone');
    });

    test('asks the update UI to re-render its status line after a language change', async () => {
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      const relocalizeUpdateStatus = jest.fn();
      await settings.openSettings({ initUpdateUI: jest.fn(), relocalizeUpdateStatus });
      relocalizeUpdateStatus.mockClear();
      i18n.setLocaleBootstrap({ activeLocale: 'de', messages: GERMAN });
      await Promise.resolve();
      expect(relocalizeUpdateStatus).toHaveBeenCalled();
    });

    test('translates the profile sync status line', () => {
      settings.handleProfileSyncStatusUpdate(
        buildProfileSyncStatus({ enabled: true, lastSyncStatus: 'success', lastSyncAt: null })
      );
      expect(document.getElementById('profile-sync-status').textContent).toBe(
        'Noch nicht synchronisiert.'
      );
    });

    test('uses singular and plural custom icon counts', async () => {
      state.CONFIG.customEntityIcons = { 'light.living_room': '💡' };
      await settings.openSettings();
      const summary = document.getElementById('custom-entity-icons-summary');
      expect(summary.textContent).toBe('1 eigenes Symbol festgelegt.');

      settings.closeSettings();
      state.CONFIG.customEntityIcons = { 'light.living_room': '💡', 'light.bedroom': '🛏️' };
      await settings.openSettings();
      expect(summary.textContent).toBe('2 eigene Symbole festgelegt.');
    });

    test('passes translated text to toasts and confirmations', async () => {
      state.CONFIG.customEntityIcons = { 'light.living_room': '💡' };
      await openSettingsWithCustomIconsExpanded();
      document.getElementById('custom-entity-icons-reset-all').click();
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Alle eigenen Symbole entfernt. Zum Übernehmen Speichern und schließen klicken.',
        'info',
        2400
      );

      mockDialogs.showConfirm.mockResolvedValueOnce(false);
      state.CONFIG.entityAlerts = {
        enabled: true,
        alerts: { 'light.living_room': { onStateChange: true } },
      };
      const alertsList = document.getElementById('inline-alerts-list');
      settings.renderAlertsListInline();
      alertsList.querySelector('.remove-alert').click();
      await Promise.resolve();
      expect(mockDialogs.showConfirm).toHaveBeenCalledWith(
        'Warnung entfernen',
        'Warnung für „Living Room Light“ entfernen?',
        expect.objectContaining({ confirmText: 'Entfernen' })
      );
      expect(alertsList.querySelector('.remove-alert').textContent).toBe('Entfernen');

      mockElectronAPI.runProfileSync = jest.fn().mockResolvedValue({ ok: true });
      enableSavedProfileSync();
      await settings.openSettings();
      document.getElementById('profile-sync-push-now').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockDialogs.showToast).toHaveBeenCalledWith(
        'Profil-Upload abgeschlossen.',
        'success',
        2200
      );
    });
  });

  describe('Omarchy and Hyprland controls', () => {
    const desktopAppearance = require('../../src/desktop-appearance.js');
    const palette = {
      mode: 'light',
      background: '#fafafa',
      foreground: '#222222',
      accent: '#ff8800',
      border: '#222222',
      selection: '#cccccc',
    };
    const checkedMode = () =>
      document.querySelector('#theme-mode-control [aria-checked="true"]')?.dataset.themeMode;
    let applyAppearance;

    beforeEach(() => {
      applyAppearance = jest
        .spyOn(desktopAppearance, 'applyDesktopAppearance')
        .mockImplementation(() => {});
      document.querySelector('#settings-modal .modal-content').insertAdjacentHTML(
        'afterbegin',
        `
        <div id="follow-omarchy-group"><input id="follow-omarchy" type="checkbox" /></div>
        <section id="colors-group">
          <p id="colors-follow-note" hidden></p>
          <div class="settings-group-body"><button type="button" id="swatch">Rose</button></div>
        </section>`
      );
      state.CONFIG.desktopAppearance = palette;
    });

    afterEach(() => {
      applyAppearance.mockRestore();
      delete window.electronAPI.getDesktopIntegration;
      delete window.electronAPI.getDesktopBlurStatus;
    });

    describe('a mode previewed before something else is saved', () => {
      test('is kept when a config echo puts the saved one back', async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'dark' };
        await settings.openSettings();
        document.querySelector('#theme-mode-control [data-theme-mode="light"]').click();
        mockUiUtils.applyTheme.mockClear();

        // Changing the language or opening a disclosure saves, and the echo re-applies the saved
        // mode; the preview was lost while the control still said Light.
        settings.reapplySettingsPreviews();

        expect(mockUiUtils.applyTheme).toHaveBeenCalledWith('light');
        expect(checkedMode()).toBe('light');
        settings.closeSettings();
      });

      test('does not override the palette that is being followed', async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'dark', followOmarchy: true };
        await settings.openSettings();
        mockUiUtils.applyTheme.mockClear();

        settings.reapplySettingsPreviews();

        expect(mockUiUtils.applyTheme).not.toHaveBeenCalledWith('dark');
        settings.closeSettings();
      });
    });

    describe('Follow Omarchy theme', () => {
      const follow = () => document.getElementById('follow-omarchy');
      const colorsBody = () => document.querySelector('#colors-group .settings-group-body');
      const toggle = (checked) => {
        follow().checked = checked;
        follow().dispatchEvent(new Event('change', { bubbles: true }));
      };

      test("shows the palette's mode, and puts the colors out of reach, while it is on", async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'dark', followOmarchy: true };
        await settings.openSettings();

        // The saved mode is Dark, but the palette is light and decides.
        expect(checkedMode()).toBe('light');
        expect(
          document.querySelector('#theme-mode-control [data-theme-mode="light"]').disabled
        ).toBe(true);
        expect(
          document.getElementById('colors-group').classList.contains('is-following-palette')
        ).toBe(true);
        expect(colorsBody().inert).toBe(true);
        expect(document.getElementById('colors-follow-note').hidden).toBe(false);
        settings.closeSettings();
      });

      test('gives the mode and the colors back when it is off', async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'dark', followOmarchy: false };
        await settings.openSettings();

        expect(checkedMode()).toBe('dark');
        expect(colorsBody().inert).toBe(false);
        expect(document.getElementById('colors-follow-note').hidden).toBe(true);
        settings.closeSettings();
      });

      test('previews the palette the moment it is turned on', async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'dark', followOmarchy: false };
        await settings.openSettings();
        applyAppearance.mockClear();

        toggle(true);

        expect(applyAppearance).toHaveBeenLastCalledWith(
          expect.objectContaining({ ui: expect.objectContaining({ followOmarchy: true }) })
        );
        expect(checkedMode()).toBe('light');
        expect(colorsBody().inert).toBe(true);
        settings.closeSettings();
      });

      test('previews your own mode and colors the moment it is turned off', async () => {
        state.CONFIG.ui = {
          ...state.CONFIG.ui,
          theme: 'dark',
          accent: 'rose',
          followOmarchy: true,
        };
        await settings.openSettings();
        applyAppearance.mockClear();
        mockUiUtils.applyTheme.mockClear();
        mockUiUtils.applyAccentTheme.mockClear();

        toggle(false);

        expect(mockUiUtils.applyTheme).toHaveBeenCalledWith('dark');
        expect(mockUiUtils.applyAccentTheme).toHaveBeenCalledWith('rose');
        expect(applyAppearance).toHaveBeenLastCalledWith(
          expect.objectContaining({ ui: expect.objectContaining({ followOmarchy: false }) })
        );
        expect(checkedMode()).toBe('dark');
        expect(colorsBody().inert).toBe(false);
        settings.closeSettings();
      });

      test('puts the saved look back when Settings is closed without saving', async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'dark', followOmarchy: false };
        await settings.openSettings();
        toggle(true);
        applyAppearance.mockClear();
        mockUiUtils.applyTheme.mockClear();

        settings.closeSettings();

        expect(mockUiUtils.applyTheme).toHaveBeenCalledWith('dark');
        expect(applyAppearance).toHaveBeenLastCalledWith(state.CONFIG);
      });

      test('leaves everything alone when the switch was never touched', async () => {
        state.CONFIG.ui = { ...state.CONFIG.ui, theme: 'dark', followOmarchy: false };
        await settings.openSettings();
        applyAppearance.mockClear();

        settings.closeSettings();

        expect(applyAppearance).not.toHaveBeenCalled();
      });
    });

    describe('Always on top in desktop-layer mode', () => {
      beforeEach(() => {
        document
          .querySelector('#settings-modal .modal-content')
          .insertAdjacentHTML('afterbegin', '<p id="always-on-top-help" hidden></p>');
      });

      test('says why it cannot be changed, where a tooltip on a disabled switch cannot', async () => {
        state.CONFIG.desktopCapabilities = { layerMode: true };
        await settings.openSettings();

        const help = document.getElementById('always-on-top-help');
        expect(document.getElementById('always-on-top').disabled).toBe(true);
        expect(help.hidden).toBe(false);
        expect(help.textContent).toBe('Desktop layer mode keeps the widget behind normal windows.');
        settings.closeSettings();
      });

      test('says nothing while the switch works', async () => {
        state.CONFIG.desktopCapabilities = { layerMode: false };
        await settings.openSettings();

        const help = document.getElementById('always-on-top-help');
        expect(help.hidden).toBe(true);
        expect(help.textContent).toBe('');
        settings.closeSettings();
      });
    });

    describe('the Hyprland shortcuts panel', () => {
      const hyprland = (overrides = {}) => ({
        hyprland: true,
        layerMode: true,
        shortcuts: [
          { id: 'popup-toggle', binding: 'lua binding', legacyBinding: 'legacy binding' },
        ],
        lastActivation: null,
        legacyActivation: null,
        ...overrides,
      });
      const el = (id) => document.getElementById(id);
      // Settings reads the desktop's shortcut state while it sets up the popup hotkey.
      const openPanel = async () => {
        await settings.openSettings();
        await settings.initializePopupHotkey();
      };

      beforeEach(() => {
        document.body.insertAdjacentHTML(
          'beforeend',
          `
          <div id="desktop-integration" hidden>
            <p id="desktop-integration-layer-note"></p>
            <select id="desktop-bindings-format"><option value="lua">Lua</option></select>
            <textarea id="desktop-bindings"></textarea>
            <button id="desktop-bindings-copy"></button>
            <button id="desktop-integration-refresh"></button>
            <p id="desktop-integration-status"></p>
            <p id="desktop-integration-legacy" hidden></p>
          </div>
          <p id="layer-toggle-note" hidden></p>
          <p id="popup-hotkey-immediate-note">Popup hotkey changes take effect immediately.</p>
          <p id="entity-hotkey-immediate-note">Entity hotkey changes take effect immediately.</p>`
        );
        mockUiUtils.copyTextToClipboard.mockClear();
      });

      test('shows an empty state instead of a dead code box, and copies nothing', async () => {
        window.electronAPI.getDesktopIntegration = jest
          .fn()
          .mockResolvedValue(hyprland({ shortcuts: [] }));
        await openPanel();

        expect(el('desktop-bindings').value).toBe('');
        expect(el('desktop-bindings').placeholder).toBe(
          'Set a popup hotkey or turn on entity hotkeys below, then copy the bindings here.'
        );
        expect(el('desktop-bindings-copy').disabled).toBe(true);
        expect(el('desktop-integration-status').textContent).toBe('No shortcuts are set yet.');
        el('desktop-bindings-copy').onclick();
        expect(mockUiUtils.copyTextToClipboard).not.toHaveBeenCalled();
        settings.closeSettings();
      });

      test('offers copying once there is something to copy', async () => {
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue(hyprland());
        await openPanel();

        expect(el('desktop-bindings').value).toBe('lua binding');
        expect(el('desktop-bindings-copy').disabled).toBe(false);
        expect(el('desktop-integration-status').textContent).toBe(
          'No shortcut received yet. Press a configured shortcut, then refresh.'
        );
        settings.closeSettings();
      });

      test('names the shortcut that was last received, not its internal id', async () => {
        window.electronAPI.getDesktopIntegration = jest
          .fn()
          .mockResolvedValue(
            hyprland({ lastActivation: { id: 'popup-toggle', at: 'not a time' } })
          );
        await openPanel();
        expect(el('desktop-integration-status').textContent).toBe(
          'Last shortcut received: Popup hotkey at not a time'
        );

        window.electronAPI.getDesktopIntegration.mockResolvedValue(
          hyprland({ lastActivation: { id: 'entity.light.living_room', at: '12:00' } })
        );
        await el('desktop-integration-refresh').onclick();
        expect(el('desktop-integration-status').textContent).toContain('Living Room Light');
        expect(el('desktop-integration-status').textContent).not.toContain('entity.');
        settings.closeSettings();
      });

      test('tells you when Refresh has run', async () => {
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue(hyprland());
        await openPanel();
        mockDialogs.showToast.mockClear();

        await el('desktop-integration-refresh').onclick();

        expect(mockDialogs.showToast).toHaveBeenCalledWith(
          'Shortcut status updated.',
          'info',
          2000
        );
        settings.closeSettings();
      });

      test('follows a hotkey that was changed somewhere else', async () => {
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue(hyprland());
        state.CONFIG.popupHotkey = 'Control+Alt+H';
        await openPanel();
        const reads = window.electronAPI.getDesktopIntegration.mock.calls.length;

        // Nothing changed: nothing is read.
        await settings.refreshDesktopIntegrationIfHotkeysChanged(state.CONFIG);
        expect(window.electronAPI.getDesktopIntegration).toHaveBeenCalledTimes(reads);

        // The popup hotkey was cleared; its bind must leave the box.
        window.electronAPI.getDesktopIntegration.mockResolvedValue(hyprland({ shortcuts: [] }));
        state.CONFIG.popupHotkey = '';
        await settings.refreshDesktopIntegrationIfHotkeysChanged(state.CONFIG);
        expect(el('desktop-bindings').value).toBe('');

        // An entity hotkey was assigned.
        window.electronAPI.getDesktopIntegration.mockResolvedValue(
          hyprland({
            shortcuts: [{ id: 'entity.light.a', binding: 'entity bind', legacyBinding: '' }],
          })
        );
        state.CONFIG.globalHotkeys = { enabled: true, hotkeys: { 'light.a': 'Control+Alt+L' } };
        await settings.refreshDesktopIntegrationIfHotkeysChanged(state.CONFIG);
        expect(el('desktop-bindings').value).toBe('entity bind');
        settings.closeSettings();
      });

      test('does not read anything while Settings is closed', async () => {
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue(hyprland());
        await openPanel();
        settings.closeSettings();
        await new Promise((resolve) => setTimeout(resolve, 0));
        window.electronAPI.getDesktopIntegration.mockClear();

        state.CONFIG.popupHotkey = 'Control+Alt+K';
        await settings.refreshDesktopIntegrationIfHotkeysChanged(state.CONFIG);

        expect(window.electronAPI.getDesktopIntegration).not.toHaveBeenCalled();
      });

      test('points the hotkey notes at the panel on Hyprland, and says "immediately" elsewhere', async () => {
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue(hyprland());
        await openPanel();
        const panelNote =
          'After setting a hotkey, copy its binding from the Hyprland shortcuts panel above.';
        expect(el('popup-hotkey-immediate-note').textContent).toBe(panelNote);
        expect(el('entity-hotkey-immediate-note').textContent).toBe(panelNote);
        settings.closeSettings();

        window.electronAPI.getDesktopIntegration = jest
          .fn()
          .mockResolvedValue({ hyprland: false, layerMode: false, shortcuts: [] });
        await openPanel();
        expect(el('popup-hotkey-immediate-note').textContent).toBe(
          'Popup hotkey changes take effect immediately.'
        );
        expect(el('entity-hotkey-immediate-note').textContent).toBe(
          'Entity hotkey changes take effect immediately.'
        );
        settings.closeSettings();
      });

      test.each([
        ['Hyprland as a desktop layer', { hyprland: true, layerMode: true }, false, false],
        ['Hyprland as a floating window', { hyprland: true, layerMode: false }, true, false],
        [
          'Sway, niri or river as a desktop layer',
          { hyprland: false, layerMode: true },
          false,
          true,
        ],
        ['an ordinary desktop', { hyprland: false, layerMode: false }, true, false],
      ])('guides the layer on %s', async (_name, info, layerNoteHidden, toggleNoteShown) => {
        // Main names the command for the way the widget was installed (here the .deb's).
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue({
          shortcuts: [],
          toggleCommand: 'home-assistant-widget --toggle',
          ...info,
        });
        await openPanel();

        // "Sits underneath normal windows" is only true when it is a layer.
        expect(el('desktop-integration-layer-note').hidden).toBe(layerNoteHidden);
        // Only Hyprland can list the binds; the others get the command to bind.
        expect(el('layer-toggle-note').hidden).toBe(!toggleNoteShown);
        if (toggleNoteShown) {
          expect(el('layer-toggle-note').querySelector('code').textContent).toBe(
            'home-assistant-widget --toggle'
          );
        }
        settings.closeSettings();
      });

      // The note is rendered by Settings, not by the page's translation pass, so a language change
      // made while Settings is open has to reach it some other way.
      test('words the toggle note in a language chosen while Settings is open', async () => {
        const i18n = require('../../src/i18n.js');
        const command = '/home/u/.local/bin/ha-desktop-widget --toggle';
        window.electronAPI.getDesktopIntegration = jest.fn().mockResolvedValue({
          shortcuts: [],
          hyprland: false,
          layerMode: true,
          toggleCommand: command,
        });
        try {
          await openPanel();
          i18n.setLocaleBootstrap({
            activeLocale: 'de',
            messages: {
              'Bind a key in your window manager to run <code>{{command}}</code>, which shows or hides the widget.':
                'Belege im Fenstermanager eine Taste mit <code>{{command}}</code>, das das Widget ein- oder ausblendet.',
            },
          });
          // The locale observer runs as a microtask, and the note follows main's answer.
          await new Promise((resolve) => setTimeout(resolve, 0));

          const note = el('layer-toggle-note');
          expect(note.textContent.startsWith('Belege')).toBe(true);
          expect([...note.querySelector('code').children].map((box) => box.textContent)).toEqual([
            '/home/u/.local/bin/ha-desktop-widget',
            '--toggle',
          ]);
        } finally {
          i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
          settings.closeSettings();
        }
      });
    });

    describe('Frosted glass on Linux', () => {
      const tint =
        'Tints the window so it stays readable while transparent. Blur depends on your desktop.';
      const blur = "Blurs what's behind the widget to keep it readable while transparent.";

      beforeEach(() => {
        mockElectronAPI.platform = 'linux';
        document.querySelector('#settings-modal .modal-content').insertAdjacentHTML(
          'afterbegin',
          `<p id="frosted-glass-help">${blur}</p>
             <div id="desktop-blur-row" hidden>
               <p id="desktop-blur-status"></p>
               <button type="button" id="desktop-blur-toggle" class="hidden"></button>
             </div>`
        );
      });

      afterEach(() => {
        mockElectronAPI.platform = 'test';
      });

      test('does not promise a blur where there is only a tint', async () => {
        window.electronAPI.getDesktopBlurStatus = jest
          .fn()
          .mockResolvedValue({ supported: false, enabled: false });
        await settings.openSettings();
        await settings.refreshDesktopBlur();
        expect(document.getElementById('frosted-glass-help').textContent).toBe(tint);
        settings.closeSettings();
      });

      test('promises it where Hyprland blurs the widget', async () => {
        window.electronAPI.getDesktopBlurStatus = jest.fn().mockResolvedValue({
          supported: true,
          enabled: true,
          managed: true,
          canManage: true,
        });
        await settings.openSettings();
        await settings.refreshDesktopBlur();
        expect(document.getElementById('frosted-glass-help').textContent).toBe(blur);
        settings.closeSettings();
      });

      test('keeps the blur switch reachable with Frosted glass off while this app turned it on', async () => {
        window.electronAPI.getDesktopBlurStatus = jest.fn().mockResolvedValue({
          supported: true,
          enabled: true,
          managed: true,
          canManage: true,
        });
        await settings.openSettings();
        document.getElementById('frosted-glass').checked = false;
        await settings.refreshDesktopBlur();

        const toggle = document.getElementById('desktop-blur-toggle');
        expect(document.getElementById('desktop-blur-row').hidden).toBe(false);
        // The two labels read as a pair.
        expect(toggle.textContent).toBe('Turn off blur for the widget');
        settings.closeSettings();
      });

      test('hides the blur row with Frosted glass off when there is nothing of ours to turn off', async () => {
        window.electronAPI.getDesktopBlurStatus = jest.fn().mockResolvedValue({
          supported: true,
          enabled: false,
          managed: false,
          canManage: true,
        });
        await settings.openSettings();
        document.getElementById('frosted-glass').checked = false;
        await settings.refreshDesktopBlur();
        expect(document.getElementById('desktop-blur-row').hidden).toBe(true);

        document.getElementById('frosted-glass').checked = true;
        await settings.refreshDesktopBlur();
        expect(document.getElementById('desktop-blur-row').hidden).toBe(false);
        expect(document.getElementById('desktop-blur-toggle').textContent).toBe(
          'Turn on blur for the widget'
        );
        settings.closeSettings();
      });
    });

    describe('the popup hotkey card on Linux', () => {
      beforeEach(() => {
        mockElectronAPI.platform = 'linux';
        // The settings page draws each option in a row of its own.
        document.getElementById('popup-hotkey-hide-on-release-label').classList.add('form-group');
        document.body.insertAdjacentHTML(
          'beforeend',
          '<p id="popup-hotkey-toggle-mode-help">Press once to show the window and again to hide it, instead of holding.</p>'
        );
      });

      afterEach(() => {
        mockElectronAPI.platform = 'test';
      });

      test('leaves out the hold-to-show row that cannot work, and says the toggle plainly', async () => {
        await settings.openSettings();
        await settings.initializePopupHotkey();
        expect(document.getElementById('popup-hotkey-hide-on-release-label').hidden).toBe(true);
        expect(document.getElementById('popup-hotkey-toggle-mode-help').textContent).toBe(
          'Press once to show the window and again to hide it.'
        );
        settings.closeSettings();
      });
    });
  });
  describe('Settings rows', () => {
    test('a row select carries its value as its title only while the value is cut', async () => {
      // Its value can end in an ellipsis in a narrow window or a long translation, and the title is
      // then the way to read it. On a select that shows its whole value the title was a tooltip
      // repeating it, and screen readers read it out again after the value.
      const select = document.getElementById('time-format');
      const row = document.createElement('div');
      row.className = 'form-group setting-row';
      select.replaceWith(row);
      row.appendChild(select);
      state.CONFIG.ui.timeFormat = '24-hour';
      // jsdom lays nothing out: every letter is 8px wide, in a select with room for ten of them.
      const originalOffscreenCanvas = global.OffscreenCanvas;
      global.OffscreenCanvas = class {
        getContext() {
          return { font: '', measureText: (text) => ({ width: text.length * 8 }) };
        }
      };
      let room = 80;
      Object.defineProperty(select, 'clientWidth', { configurable: true, get: () => room });
      const pointAt = () => select.dispatchEvent(new Event('pointerover', { bubbles: true }));

      try {
        await settings.openSettings();
        expect(select.hasAttribute('title')).toBe(false);
        pointAt();
        expect(select.hasAttribute('title')).toBe(false);

        // A narrower window cuts "24-hour": pointing at it shows the whole value, and a change
        // keeps the title on the new one.
        room = 40;
        pointAt();
        expect(select.title).toBe('24-hour');
        select.value = '12-hour';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        expect(select.title).toBe('12-hour');

        room = 80;
        pointAt();
        expect(select.hasAttribute('title')).toBe(false);
      } finally {
        global.OffscreenCanvas = originalOffscreenCanvas;
        settings.closeSettings();
      }
    });
  });
  describe('Hide to tray on macOS', () => {
    // The widget's icon is in the menu bar on a Mac; the row named the tray Windows and Linux have.
    beforeEach(() => {
      const checkbox = document.getElementById('hide-on-blur');
      checkbox.insertAdjacentHTML(
        'beforebegin',
        `<label for="hide-on-blur"><span data-i18n="Hide to tray when focus is lost">Hide to tray when focus is lost</span></label>
         <p id="hide-on-blur-help" data-i18n="Clicking another window or switching apps hides the widget. Reopen it from the tray or with your popup hotkey. Desktop pins stay visible."></p>`
      );
    });

    afterEach(() => {
      mockElectronAPI.platform = 'test';
    });

    const label = () => document.querySelector('label[for="hide-on-blur"] span');
    const help = () => document.getElementById('hide-on-blur-help');

    test('names the menu bar on macOS, and keeps doing so after a language change', async () => {
      mockElectronAPI.platform = 'darwin';
      await settings.openSettings();

      expect(label().textContent).toBe('Hide to menu bar when focus is lost');
      expect(help().textContent).toBe(
        'Clicking another window or switching apps hides the widget. Reopen it from the menu bar or with your popup hotkey. Desktop pins stay visible.'
      );
      const i18n = require('../../src/i18n.js');
      i18n.setLocaleBootstrap({
        activeLocale: 'de',
        messages: {
          'Hide to menu bar when focus is lost': 'Bei Fokusverlust in die Menüleiste ausblenden',
        },
      });
      i18n.translateDocument(document);
      expect(label().textContent).toBe('Bei Fokusverlust in die Menüleiste ausblenden');
      i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      settings.closeSettings();
    });

    test.each(['win32', 'linux'])('names the tray on %s', async (platform) => {
      mockElectronAPI.platform = platform;
      await settings.openSettings();

      expect(label().textContent).toBe('Hide to tray when focus is lost');
      expect(help().textContent).toMatch(/Reopen it from the tray/);
      settings.closeSettings();
    });
  });
  describe('the popup hotkey help', () => {
    test('says what holding the hotkey does in plain words on Windows and macOS', async () => {
      // It said the window "returns to normal z-order", a graphics programmer's term.
      mockElectronAPI.platform = 'win32';
      try {
        await settings.openSettings();
        await settings.initializePopupHotkey();
        expect(document.getElementById('popup-hotkey-help-text').textContent).toBe(
          'Configure a global hotkey that brings the widget to the front while you hold it down. When you let go, it goes back behind other windows.'
        );
      } finally {
        mockElectronAPI.platform = 'test';
        settings.closeSettings();
      }
    });
  });
});
