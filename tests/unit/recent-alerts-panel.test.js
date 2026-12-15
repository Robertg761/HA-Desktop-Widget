/**
 * @jest-environment jsdom
 */

// The bell's Alerts tab: what this computer's alert rules raised, beside Home Assistant's own
// notifications. Built on the app's own markup, so the ids the panel needs are the ones it has.

jest.mock('../../src/websocket.js', () => ({
  __esModule: true,
  default: {
    subscribeMessage: jest.fn(),
    callService: jest.fn(),
  },
}));

jest.mock('../../src/i18n.js', () => ({
  __esModule: true,
  t: jest.fn((key, vars = {}) =>
    key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name) => String(vars[name] ?? ''))
  ),
  formatNumber: require('../../packages/widget-renderer/src/i18n.js').formatNumber,
}));

jest.mock('../../src/dialogs.js', () => ({
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
  showConfirm: jest.fn(),
}));

const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

let websocket;
let showToast;
let state;
let recentAlerts;
let notifications;
let openEntity;
let send;

const bell = () => document.getElementById('persistent-notifications-btn');
const bellCount = () => document.getElementById('persistent-notifications-count');
const modal = () => document.getElementById('persistent-notifications-modal');
const alertsTab = () => document.getElementById('notifications-tab-alerts');
const haTab = () => document.getElementById('notifications-tab-home-assistant');
const alertRows = () => [...document.querySelectorAll('#recent-alerts-list .recent-alert-item')];
const isOpen = () => !modal().classList.contains('hidden');

function loadNotifications(...ids) {
  send({
    type: 'current',
    notifications: Object.fromEntries(
      ids.map((id) => [
        id,
        {
          notification_id: id,
          title: `Title ${id}`,
          message: '',
          created_at: '2026-12-02T10:00:00Z',
        },
      ])
    ),
  });
}

beforeEach(() => {
  jest.resetModules();
  localStorage.clear();
  document.body.innerHTML = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>'));
  websocket = require('../../src/websocket.js').default;
  showToast = require('../../src/dialogs.js').showToast;
  showToast.mockClear();
  state = require('../../src/state.js').default;
  state.setStates({
    'binary_sensor.front_door': {
      entity_id: 'binary_sensor.front_door',
      state: 'off',
      attributes: { friendly_name: 'Front door', device_class: 'door' },
    },
    'light.porch': {
      entity_id: 'light.porch',
      state: 'on',
      attributes: { friendly_name: 'Porch' },
    },
  });
  recentAlerts = require('../../src/recent-alerts.js').default;
  notifications = require('../../src/notifications.js');
  openEntity = jest.fn(() => false);
  notifications.initializePersistentNotifications({ openEntity });
  send = websocket.subscribeMessage.mock.calls.at(-1)[1];
});

describe('the bell with recent alerts', () => {
  test('is hidden with no alerts and no notifications', () => {
    expect(bell().classList).toContain('hidden');
  });

  test('shows for an alert, counts it until the Alerts tab is opened, then stays without a number', async () => {
    recentAlerts.record({
      entityId: 'binary_sensor.front_door',
      message: 'Front door is now Open',
    });
    expect(bell().classList).not.toContain('hidden');
    expect(bellCount().textContent).toBe('1');

    bell().click();
    await nextTick();

    expect(isOpen()).toBe(true);
    expect(alertsTab().getAttribute('aria-selected')).toBe('true');
    expect(alertRows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Front door is now Open'),
    ]);
    expect(recentAlerts.unseenCount()).toBe(0);
    expect(bellCount().classList).toContain('hidden');
    expect(bell().classList).not.toContain('hidden');
  });

  test('counts Home Assistant notifications and unseen alerts together', () => {
    loadNotifications('a', 'b');
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On' });
    expect(bellCount().textContent).toBe('3');
    expect(document.getElementById('recent-alerts-unseen').textContent).toBe('1');
    expect(document.getElementById('persistent-notifications-tab-count').textContent).toBe('2');
  });

  test('opens on Alerts when one is unseen, otherwise on Home Assistant notifications', async () => {
    loadNotifications('a');
    bell().click();
    await nextTick();
    expect(haTab().getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('recent-alerts-panel').classList).toContain('hidden');
    // The panel opens on the first Dismiss there, as it did before the tabs.
    expect(document.activeElement.textContent).toBe('Dismiss');
    document.getElementById('close-persistent-notifications').click();
    await nextTick();

    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On' });
    bell().click();
    await nextTick();
    expect(alertsTab().getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('persistent-notifications-panel').classList).toContain('hidden');
  });

  test('marks alerts that quiet hours held back', () => {
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On', held: true });
    notifications.openRecentAlerts({ held: true });
    const [row] = alertRows();
    expect(row.classList).toContain('is-held');
    expect(row.textContent).toContain('During quiet hours');
  });

  test('a row opens the entity, and says what it is now when it has no controls', () => {
    recentAlerts.record({
      entityId: 'binary_sensor.front_door',
      message: 'Front door is now Open',
    });
    notifications.openRecentAlerts();
    alertRows()[0].click();
    expect(openEntity).toHaveBeenCalledWith(state.STATES['binary_sensor.front_door']);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Front door: '), 'info', 3000);

    openEntity.mockReturnValue(true);
    showToast.mockClear();
    alertRows()[0].click();
    expect(showToast).not.toHaveBeenCalled();
  });

  test('a row for an entity that is gone is text, not a button', () => {
    recentAlerts.record({ entityId: 'sensor.removed', message: 'Removed is now 3' });
    notifications.openRecentAlerts();
    expect(alertRows()[0].tagName).toBe('DIV');
  });

  test('Clear empties the list; with nothing else to show the bell and panel go', async () => {
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On' });
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now Off' });
    notifications.openRecentAlerts();
    expect(document.getElementById('recent-alerts-summary').textContent).toBe(
      '2 alerts in the last 7 days'
    );
    document.getElementById('clear-recent-alerts').click();
    await nextTick();
    expect(recentAlerts.list()).toEqual([]);
    expect(bell().classList).toContain('hidden');
    expect(isOpen()).toBe(false);
  });

  test('Clear keeps the panel open while Home Assistant has notifications', () => {
    loadNotifications('a');
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On' });
    notifications.openRecentAlerts();
    document.getElementById('clear-recent-alerts').click();
    expect(isOpen()).toBe(true);
    expect(document.getElementById('recent-alerts-empty').classList).not.toContain('hidden');
  });

  test('an alert that arrives while the Alerts tab is open is listed and seen', async () => {
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On' });
    bell().click();
    await nextTick();
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now Off' });
    expect(alertRows()).toHaveLength(2);
    expect(recentAlerts.unseenCount()).toBe(0);
  });

  test('the arrow keys move between the tabs', async () => {
    loadNotifications('a');
    recentAlerts.record({ entityId: 'light.porch', message: 'Porch is now On' });
    bell().click();
    await nextTick();
    alertsTab().focus();
    alertsTab().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(haTab().getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(haTab());
    expect(alertsTab().tabIndex).toBe(-1);
    haTab().dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(alertsTab().getAttribute('aria-selected')).toBe('true');
  });
});

describe('alerts that go off', () => {
  test('are recorded however they are shown', () => {
    jest.resetModules();
    localStorage.clear();
    const alertState = require('../../src/state.js').default;
    alertState.setStates({
      'binary_sensor.front_door': {
        entity_id: 'binary_sensor.front_door',
        state: 'off',
        attributes: { friendly_name: 'Front door', device_class: 'door' },
      },
    });
    alertState.setConfig({
      entityAlerts: {
        enabled: true,
        alerts: { 'binary_sensor.front_door': { onSpecificState: true, targetState: 'on' } },
      },
    });
    window.electronAPI = {};
    const alerts = require('../../src/alerts.js');
    const list = require('../../src/recent-alerts.js').default;
    alerts.initializeEntityAlerts();
    alerts.checkEntityAlerts('binary_sensor.front_door', 'on');
    expect(list.list()).toEqual([
      expect.objectContaining({
        entityId: 'binary_sensor.front_door',
        state: 'on',
        held: false,
        message: expect.stringContaining('Front door'),
      }),
    ]);
  });

  test('offers Snooze 1h and Unsnooze on recent alerts when an alert rule exists', () => {
    state.setConfig({
      ...state.CONFIG,
      entityAlerts: {
        enabled: true,
        alerts: {
          'binary_sensor.front_door': { onStateChange: true },
        },
      },
    });
    recentAlerts.record({
      entityId: 'binary_sensor.front_door',
      message: 'Front door is now Open',
    });
    notifications.openRecentAlerts();

    const snoozeBtn = document.querySelector('#recent-alerts-list .recent-alert-snooze');
    expect(snoozeBtn).toBeTruthy();
    expect(snoozeBtn.textContent).toBe('Snooze 1h');

    snoozeBtn.click();
    const unsnoozeBtn = document.querySelector('#recent-alerts-list .recent-alert-snooze');
    expect(unsnoozeBtn.textContent).toBe('Unsnooze');
    expect(unsnoozeBtn.classList.contains('is-snoozed')).toBe(true);

    unsnoozeBtn.click();
    expect(document.querySelector('#recent-alerts-list .recent-alert-snooze').textContent).toBe(
      'Snooze 1h'
    );
  });

  test('previewAlertRule opens a pop-up preview without polluting recent alerts history', () => {
    const showAlertPopup = jest.fn().mockResolvedValue({ success: true });
    window.electronAPI = { showAlertPopup };
    const alerts = require('../../src/alerts.js');
    const list = require('../../src/recent-alerts.js').default;

    expect(
      alerts.previewAlertRule('binary_sensor.front_door', {
        onSpecificState: true,
        targetState: 'on',
        popup: { enabled: true, seconds: 30, actions: ['light.porch'] },
      })
    ).toBe(true);

    expect(showAlertPopup).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'binary_sensor.front_door',
        title: 'Front door',
        seconds: 30,
      })
    );
    expect(list.list()).toEqual([]);
  });
});
