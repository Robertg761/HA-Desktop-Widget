/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { createMockElectronAPI } = require('../mocks/electron.js');

window.electronAPI = createMockElectronAPI();
window.electronAPI.openExternal = jest.fn().mockResolvedValue({ success: true });

jest.mock('../../src/camera.js', () => ({
  CAMERA_PREVIEW_REFRESH_OPTIONS: [],
  disposeCameraPreview: jest.fn(),
  mountCameraPreview: jest.fn(),
  normalizeCameraPreviewRefresh: jest.fn(() => 'off'),
  openCamera: jest.fn(),
  pruneCameraPreviews: jest.fn(),
  refreshCameraPreview: jest.fn(),
}));

jest.mock('../../src/icons.js', () => ({
  setIconContent: jest.fn(),
  applyCloseButtonIcons: jest.fn(),
}));

jest.mock('sortablejs', () => ({ create: jest.fn(() => ({ destroy: jest.fn() })) }));

jest.mock('../../src/ui-utils.js', () => ({
  showLoading: jest.fn(),
  setStatus: jest.fn(),
  applyTheme: jest.fn(),
  applyUiPreferences: jest.fn(),
}));

jest.mock('../../src/dialogs.js', () => ({
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
  showConfirm: jest.fn().mockResolvedValue(false),
}));

const mockWs = Object.assign(new EventEmitter(), {
  callService: jest.fn().mockResolvedValue({}),
  callServiceWithResponse: jest.fn().mockResolvedValue({}),
  request: jest.fn().mockResolvedValue({ success: true, result: { issues: [] } }),
  subscribeMessage: jest.fn(() => jest.fn()),
  isConnected: jest.fn(() => true),
  getActiveUrl: jest.fn(() => 'https://ha.example.test:8123'),
});

jest.mock('../../src/websocket.js', () => ({
  __esModule: true,
  default: mockWs,
}));

const {
  RIGHT_NOW_GROUPS,
  buildRightNowPage,
  classifyRightNowEntity,
  findRightNowAlarms,
} = require('../../src/right-now.js');
const { createEntityActions, describeEntity } = require('../../src/entity-actions.cjs');
const utils = require('../../packages/widget-renderer/src/utils.js');
const state = require('../../src/state.js').default;
const dialogs = require('../../src/dialogs.js');
const ui = require('../../src/ui.js');

const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Pending updates in Right Now & Entity Actions', () => {
  test('RIGHT_NOW_GROUPS keeps alarms first and places updates between battery and offline', () => {
    expect(RIGHT_NOW_GROUPS[0]).toBe('alarms');
    const batteryIndex = RIGHT_NOW_GROUPS.indexOf('battery');
    const updatesIndex = RIGHT_NOW_GROUPS.indexOf('updates');
    const offlineIndex = RIGHT_NOW_GROUPS.indexOf('offline');
    expect(updatesIndex).toBeGreaterThan(batteryIndex);
    expect(updatesIndex).toBeLessThan(offlineIndex);
  });

  test('classifies pending non-skipped updates and respects includeUpdates option', () => {
    const pending = {
      entity_id: 'update.core',
      state: 'on',
      attributes: {
        installed_version: '2026.4.0',
        latest_version: '2026.5.0',
        skipped_version: null,
      },
    };
    const skipped = {
      entity_id: 'update.zigbee',
      state: 'on',
      attributes: {
        installed_version: '1.2.0',
        latest_version: '1.3.0',
        skipped_version: '1.3.0',
      },
    };
    const skippedEarlier = {
      entity_id: 'update.esphome',
      state: 'on',
      attributes: {
        installed_version: '2026.3.0',
        latest_version: '2026.5.0',
        skipped_version: '2026.4.0',
      },
    };
    const noVersionMeta = {
      entity_id: 'update.addon',
      state: 'on',
      attributes: {},
    };
    const upToDate = {
      entity_id: 'update.router',
      state: 'off',
      attributes: { installed_version: '3.0', latest_version: '3.0' },
    };

    expect(classifyRightNowEntity(pending)).toBe('updates');
    expect(classifyRightNowEntity(pending, { includeUpdates: false })).toBeNull();
    expect(classifyRightNowEntity(skipped)).toBeNull();
    expect(classifyRightNowEntity(skippedEarlier)).toBe('updates');
    expect(classifyRightNowEntity(noVersionMeta)).toBe('updates');
    expect(classifyRightNowEntity(upToDate)).toBeNull();
  });

  test('keeps config and diagnostic updates while excluding hidden/disabled and never lighting alarms', () => {
    const states = {
      'update.core': {
        entity_id: 'update.core',
        state: 'on',
        attributes: { friendly_name: 'Core', installed_version: '1.0', latest_version: '2.0' },
      },
      'update.plug_fw': {
        entity_id: 'update.plug_fw',
        state: 'on',
        attributes: { friendly_name: 'Plug FW', installed_version: '1.0', latest_version: '1.1' },
      },
      'update.hidden_fw': {
        entity_id: 'update.hidden_fw',
        state: 'on',
        attributes: { friendly_name: 'Hidden FW', installed_version: '1.0', latest_version: '1.1' },
      },
      'update.disabled_fw': {
        entity_id: 'update.disabled_fw',
        state: 'on',
        attributes: {
          friendly_name: 'Disabled FW',
          installed_version: '1.0',
          latest_version: '1.1',
        },
      },
    };
    const registry = {
      entities: [
        { entity_id: 'update.core', entity_category: 'config' },
        { entity_id: 'update.plug_fw', entity_category: 'diagnostic' },
        { entity_id: 'update.hidden_fw', hidden_by: 'user' },
        { entity_id: 'update.disabled_fw', disabled_by: 'integration' },
      ],
    };

    const page = buildRightNowPage(states, registry);
    expect(page.groups.updates).toEqual(['update.core', 'update.plug_fw']);
    expect(findRightNowAlarms(states, registry)).toEqual([]);
  });

  test('entity-actions describes update capabilities and executes install / skip', async () => {
    const callService = jest.fn().mockResolvedValue({ success: true });
    const fullUpdate = {
      entity_id: 'update.core',
      state: 'on',
      attributes: {
        supported_features: 1 | 2 | 4 | 8 | 16,
        installed_version: '2026.4.0',
        latest_version: '2026.5.0',
      },
    };
    const infoOnlyUpdate = {
      entity_id: 'update.manual',
      state: 'on',
      attributes: {
        supported_features: 16,
      },
    };
    const runner = createEntityActions({
      callService,
      getEntity: (id) => (id === 'update.core' ? fullUpdate : infoOnlyUpdate),
    });

    const fullDesc = describeEntity(fullUpdate);
    expect(fullDesc.click).toBe('dialog');
    expect(fullDesc.capabilities).toEqual({
      canInstall: true,
      canSpecifyVersion: true,
      hasProgress: true,
      canBackup: true,
      hasReleaseNotes: true,
    });

    const infoDesc = describeEntity(infoOnlyUpdate);
    expect(infoDesc.click).toBe('dialog');
    expect(infoDesc.capabilities.canInstall).toBe(false);
    expect(infoDesc.capabilities.hasReleaseNotes).toBe(true);

    const installResult = await runner.run(fullUpdate, 'install', {
      version: '2026.5.0',
      backup: true,
    });
    expect(installResult).toEqual({ ok: true, sent: true, result: { success: true } });
    expect(callService).toHaveBeenCalledWith('update', 'install', {
      entity_id: 'update.core',
      version: '2026.5.0',
      backup: true,
    });

    const skipResult = await runner.run(fullUpdate, 'skip');
    expect(skipResult).toEqual({ ok: true, sent: true, result: { success: true } });
    expect(callService).toHaveBeenCalledWith('update', 'skip', { entity_id: 'update.core' });

    callService.mockClear();
    const blockedInstall = await runner.run(infoOnlyUpdate, 'install');
    expect(blockedInstall).toEqual({ ok: false, sent: false });
    expect(callService).not.toHaveBeenCalled();
  });

  test('formats update entity display states cleanly', () => {
    expect(
      utils.getEntityDisplayState({
        entity_id: 'update.core',
        state: 'on',
        attributes: { latest_version: '2026.5.0' },
      })
    ).toBe('2026.5.0');
    expect(
      utils.getEntityDisplayState({
        entity_id: 'update.core',
        state: 'on',
        attributes: {},
      })
    ).toBe('Update available');
    expect(
      utils.getEntityDisplayState({
        entity_id: 'update.core',
        state: 'off',
        attributes: {},
      })
    ).toBe('Up to date');
    expect(
      utils.getEntityDisplayState({
        entity_id: 'update.core',
        state: 'on',
        attributes: { in_progress: true, update_percentage: 64.4 },
      })
    ).toBe('64%');
    expect(
      utils.getEntityDisplayState({
        entity_id: 'update.core',
        state: 'on',
        attributes: { in_progress: true },
      })
    ).toBe('Installing...');
  });
});

describe('Update Detail Dialog', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    mockWs.callService.mockReset().mockResolvedValue({ success: true });
    dialogs.showConfirm.mockReset().mockResolvedValue(false);
    dialogs.showToast.mockReset();
    window.electronAPI.openExternal.mockReset().mockResolvedValue({ success: true });
    state.setServices({});
    state.setConfig({
      homeAssistant: { url: 'https://ha.example.test:8123', token: 'token' },
      ui: {},
    });
  });

  afterEach(() => {
    document.querySelectorAll('.modal').forEach((modal) => modal.remove());
  });

  test('renders versions, plain-text summary without HTML injection, validated release URL, and confirmed install / skip', async () => {
    const updateEntity = {
      entity_id: 'update.core',
      state: 'on',
      attributes: {
        friendly_name: 'Home Assistant Core Update',
        title: 'Home Assistant Core',
        installed_version: '2026.4.0',
        latest_version: '2026.5.0',
        release_summary: '<script>alert("xss")</script><img src=x onerror=alert(1)> Bug fixes',
        release_url: 'https://www.home-assistant.io/blog/2026/05/01/release-20265/',
        supported_features: 1 | 8 | 16,
        in_progress: false,
      },
    };
    state.setStates({ 'update.core': updateEntity });

    expect(ui.openEntityControls(updateEntity)).toBe(true);
    const modal = document.querySelector('.update-detail-modal');
    expect(modal).toBeTruthy();
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.querySelector('h2').textContent).toBe('Home Assistant Core Update');
    expect(modal.querySelector('.update-detail-subtitle').textContent).toBe('Home Assistant Core');
    expect(modal.querySelector('.update-version-installed').textContent).toBe('2026.4.0');
    expect(modal.querySelector('.update-version-latest').textContent).toBe('2026.5.0');

    // Release summary must render safely as text with zero injected elements.
    const summaryEl = modal.querySelector('.update-detail-summary');
    expect(summaryEl.querySelector('script')).toBeNull();
    expect(summaryEl.querySelector('img')).toBeNull();
    expect(summaryEl.textContent).toContain('<script>alert("xss")</script>');

    // Release notes link opens externally via electronAPI.
    const link = modal.querySelector('.update-release-notes-link');
    expect(link.href).toBe('https://www.home-assistant.io/blog/2026/05/01/release-20265/');
    link.click();
    expect(window.electronAPI.openExternal).toHaveBeenCalledWith(
      'https://www.home-assistant.io/blog/2026/05/01/release-20265/'
    );

    // Declining confirmation must NOT install.
    const installBtn = modal.querySelector('.update-action-install');
    installBtn.click();
    await nextTick();
    expect(dialogs.showConfirm).toHaveBeenCalledWith(
      'Install update?',
      'Install Home Assistant Core Update (2026.5.0)?',
      expect.objectContaining({ confirmText: 'Install' })
    );
    expect(mockWs.callService).not.toHaveBeenCalled();

    // Checking backup and confirming calls update.install with backup: true.
    const backupCheckbox = modal.querySelector('.update-backup-checkbox');
    expect(backupCheckbox).toBeTruthy();
    backupCheckbox.checked = true;
    dialogs.showConfirm.mockResolvedValueOnce(true);
    installBtn.click();
    await nextTick();
    expect(mockWs.callService).toHaveBeenCalledWith('update', 'install', {
      entity_id: 'update.core',
      backup: true,
    });
    expect(dialogs.showToast).toHaveBeenCalledWith('Update started', 'success', 3000);

    // Skip button calls update.skip.
    mockWs.callService.mockClear();
    modal.querySelector('.update-action-skip').click();
    await nextTick();
    expect(mockWs.callService).toHaveBeenCalledWith('update', 'skip', {
      entity_id: 'update.core',
    });
    expect(dialogs.showToast).toHaveBeenCalledWith('Update skipped', 'info', 3000);
  });

  test('rejects unsafe release_url schemes and shows live progress indicator when in_progress', () => {
    const updateEntity = {
      entity_id: 'update.firmware',
      state: 'on',
      attributes: {
        friendly_name: 'Router Firmware',
        installed_version: '1.0.0',
        latest_version: '1.1.0',
        release_url: 'javascript:alert(1)',
        in_progress: true,
        update_percentage: 42,
        supported_features: 1 | 4,
      },
    };
    state.setStates({ 'update.firmware': updateEntity });

    expect(ui.openEntityControls(updateEntity)).toBe(true);
    const modal = document.querySelector('.update-detail-modal');
    expect(modal.querySelector('.update-detail-release-notes').classList).toContain('hidden');

    const progressSection = modal.querySelector('.update-detail-progress');
    expect(progressSection.classList).not.toContain('hidden');
    expect(modal.querySelector('.update-progress-label').textContent).toBe('Installing (42%)');
    expect(modal.querySelector('.update-progress-track').getAttribute('aria-valuenow')).toBe('42');
    expect(modal.querySelector('.update-action-install').classList).toContain('hidden');
    expect(modal.querySelector('.update-action-skip').classList).toContain('hidden');
  });
});

describe('Home Assistant Repairs in the bell panel', () => {
  let notifications;
  let recentAlerts;
  let ws;
  let dialogMocks;

  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    document.body.innerHTML = indexHtml.slice(
      indexHtml.indexOf('<body'),
      indexHtml.lastIndexOf('</body>')
    );
    window.electronAPI = createMockElectronAPI();
    window.electronAPI.openExternal = jest.fn().mockResolvedValue({ success: true });

    ws = require('../../src/websocket.js').default;
    ws.removeAllListeners();
    ws.request.mockReset().mockResolvedValue({ success: true, result: { issues: [] } });
    ws.subscribeMessage.mockReset().mockImplementation(() => jest.fn());
    ws.isConnected.mockReset().mockReturnValue(true);
    ws.getActiveUrl.mockReset().mockReturnValue('https://ha.example.test:8123/');

    dialogMocks = require('../../src/dialogs.js');
    dialogMocks.showToast.mockReset();

    const freshState = require('../../src/state.js').default;
    freshState.setConfig({
      homeAssistant: { url: 'https://ha.example.test:8123/', token: 'tok' },
      ui: {},
    });

    recentAlerts = require('../../src/recent-alerts.js').default;
    notifications = require('../../src/notifications.js');
  });

  test('normalizes, filters ignored/inactive issues, and sorts by severity', () => {
    const normalized = notifications.normalizeRepairsIssues({
      result: {
        issues: [
          {
            domain: 'homeassistant',
            issue_domain: 'mqtt',
            issue_id: 'ignored_issue',
            severity: 'critical',
            ignored: true,
            active: true,
            translation_key: 'ignored_one',
          },
          {
            domain: 'zwave_js',
            issue_id: 'inactive_issue',
            severity: 'error',
            ignored: false,
            active: false,
            translation_key: 'inactive_one',
          },
          {
            domain: 'homeassistant',
            issue_domain: 'mqtt',
            issue_id: 'warn_issue',
            severity: 'warning',
            ignored: false,
            active: true,
            translation_key: 'deprecated_yaml',
            created: '2026-12-01T10:00:00Z',
            breaks_in_ha_version: '2027.1.0',
          },
          {
            domain: 'zha',
            issue_id: 'crit_issue',
            severity: 'critical',
            ignored: false,
            translation_key: 'network_down',
            created: '2026-12-02T10:00:00Z',
          },
          {
            domain: 'recorder',
            issue_id: 'err_issue',
            severity: 'error',
            ignored: false,
            translation_key: 'db_migration_failed',
            created: '2026-12-02T08:00:00Z',
          },
        ],
      },
    });

    expect(normalized.map((i) => i.issue_id)).toEqual(['crit_issue', 'err_issue', 'warn_issue']);
    expect(normalized[0]).toEqual(
      expect.objectContaining({
        domain: 'zha',
        severity: 'critical',
        title: 'Network down',
      })
    );
    expect(normalized[2]).toEqual(
      expect.objectContaining({
        domain: 'mqtt',
        severity: 'warning',
        title: 'Deprecated yaml',
        breaks_in_ha_version: '2027.1.0',
      })
    );
  });

  test('fetches repairs on connect & panel open, updates bell count, renders issues, and links to /config/repairs', async () => {
    ws.request.mockResolvedValue({
      success: true,
      result: {
        issues: [
          {
            domain: 'homeassistant',
            issue_domain: 'mqtt',
            issue_id: 'deprecated_yaml',
            severity: 'warning',
            ignored: false,
            translation_key: 'deprecated_yaml',
            breaks_in_ha_version: '2027.1.0',
          },
          {
            domain: 'zha',
            issue_id: 'coord_offline',
            severity: 'critical',
            ignored: false,
            translation_key: 'coordinator_offline',
          },
          {
            domain: 'sensor',
            issue_id: 'ignored_one',
            severity: 'error',
            ignored: true,
            translation_key: 'ignored_issue',
          },
        ],
      },
    });

    notifications.initializePersistentNotifications();
    await nextTick();

    expect(ws.request).toHaveBeenCalledWith({ type: 'repairs/list_issues' });

    // Bell should show and count 2 active non-ignored repairs.
    const bell = document.getElementById('persistent-notifications-btn');
    const bellCount = document.getElementById('persistent-notifications-count');
    const haTabCount = document.getElementById('persistent-notifications-tab-count');
    expect(bell.classList).not.toContain('hidden');
    expect(bellCount.textContent).toBe('2');
    expect(haTabCount.textContent).toBe('2');

    // Adding an unseen alert combines cleanly in bell badge.
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch turned on' });
    expect(bellCount.textContent).toBe('3');
    recentAlerts.clear();
    expect(bellCount.textContent).toBe('2');

    // Opening the bell opens Home Assistant tab, refreshes repairs, and hides empty notice.
    ws.request.mockClear();
    bell.click();
    await nextTick();
    expect(ws.request).toHaveBeenCalledWith({ type: 'repairs/list_issues' });
    expect(
      document.getElementById('notifications-tab-home-assistant').getAttribute('aria-selected')
    ).toBe('true');
    expect(document.getElementById('persistent-notifications-empty').classList).toContain('hidden');
    expect(document.getElementById('ha-repairs-section').classList).not.toContain('hidden');

    const items = [...document.querySelectorAll('#ha-repairs-list .ha-repair-item')];
    expect(items).toHaveLength(2);
    expect(items[0].querySelector('.ha-repair-severity').textContent).toBe('Critical');
    expect(items[0].querySelector('.ha-repair-severity').classList).toContain('severity-critical');
    expect(items[0].querySelector('.ha-repair-domain').textContent).toBe('zha');
    expect(items[0].querySelector('.ha-repair-title').textContent).toBe('Coordinator offline');

    expect(items[1].querySelector('.ha-repair-severity').textContent).toBe('Warning');
    expect(items[1].querySelector('.ha-repair-domain').textContent).toBe('mqtt');
    expect(items[1].querySelector('.ha-repair-breaks').textContent).toBe('Breaks in 2027.1.0');

    // "Open Repairs in Home Assistant" opens ${activeUrl}/config/repairs without double slash.
    document.getElementById('open-ha-repairs-btn').click();
    expect(window.electronAPI.openExternal).toHaveBeenCalledWith(
      'https://ha.example.test:8123/config/repairs'
    );
  });

  test('gracefully ignores unknown_command and unauthorized errors without showing toasts or console errors', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    ws.isConnected.mockReturnValue(false);
    notifications.initializePersistentNotifications();

    ws.isConnected.mockReturnValue(true);
    ws.request.mockResolvedValueOnce({
      success: false,
      error: { code: 'unknown_command', message: 'Unknown command.' },
    });
    ws.emit('message', { type: 'auth_ok' });
    await nextTick();

    ws.request.mockRejectedValueOnce(
      Object.assign(new Error('Unauthorized'), { code: 'unauthorized' })
    );
    await notifications.fetchRepairsIssues();
    await nextTick();

    expect(dialogMocks.showToast).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(document.getElementById('persistent-notifications-btn').classList).toContain('hidden');
    consoleError.mockRestore();
  });
});
