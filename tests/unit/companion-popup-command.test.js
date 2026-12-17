/**
 * @jest-environment jsdom
 */

const { EventEmitter } = require('events');
const {
  DEFAULT_ALERT_POPUP_SECONDS,
  MAX_ALERT_POPUPS,
  buildCompanionPopupRequest,
  sanitizeAlertPopupRequest,
  shouldSuppressCompanionPopup,
} = require('../../src/alert-popup.cjs');
const { createAlertPopupManager } = require('../../src/alert-popup-windows.cjs');
const { inQuietHours } = require('../../src/alert-rules.js');
const { mountAlertPopup } = require('../../src/alert-popup-view.js');

const entity = (entity_id, state, attributes = {}) => ({ entity_id, state, attributes });

describe('Companion show_popup payload validation', () => {
  const states = {
    'binary_sensor.front_door_ding': entity('binary_sensor.front_door_ding', 'on', {
      friendly_name: 'Front Doorbell',
      device_class: 'doorbell',
    }),
    'camera.front_door': entity('camera.front_door', 'streaming', {
      friendly_name: 'Front Door Camera',
    }),
    'camera.offline': entity('camera.offline', 'unavailable', {
      friendly_name: 'Offline Camera',
    }),
    'lock.front_door': entity('lock.front_door', 'locked', {
      friendly_name: 'Front Door Lock',
    }),
    'lock.safe': entity('lock.safe', 'locked', {
      friendly_name: 'Safe',
      code_format: '^\\d{4}$',
    }),
    'light.porch': entity('light.porch', 'off', {
      friendly_name: 'Porch Light',
    }),
    'cover.garage': entity('cover.garage', 'closed', {
      friendly_name: 'Garage Door',
      supported_features: 3,
    }),
  };

  it('builds a valid pop-up request with entity, camera, actions, and custom duration', () => {
    const request = buildCompanionPopupRequest(
      {
        title: 'Visitor at Front Door',
        message: 'Motion detected on the porch',
        entity_id: 'binary_sensor.front_door_ding',
        camera: 'camera.front_door',
        actions: [
          'lock.front_door',
          { entity_id: 'light.porch', action: 'turn_on', label: 'Porch On' },
        ],
        seconds: 45,
      },
      {
        states,
        getTileColor: (id) => (id === 'light.porch' ? '#ffcc00' : ''),
        now: 1700000000000,
      }
    );

    expect(request).toEqual({
      source: 'companion',
      entityId: 'binary_sensor.front_door_ding',
      title: 'Visitor at Front Door',
      message: 'Motion detected on the porch',
      icon: {
        state: 'on',
        attributes: {
          icon: undefined,
          device_class: 'doorbell',
        },
      },
      camera: 'camera.front_door',
      actions: [
        {
          entityId: 'lock.front_door',
          action: 'unlock',
          label: 'Unlock',
          name: 'Front Door Lock',
        },
        {
          entityId: 'light.porch',
          action: 'turn_on',
          label: 'Porch On',
          name: 'Porch Light',
          color: '#FFCC00',
        },
      ],
      seconds: 45,
      at: 1700000000000,
    });

    // Main-process sanitization preserves companion seconds and forces confirm on unlock.
    const sanitized = sanitizeAlertPopupRequest(request);
    expect(sanitized.source).toBe('companion');
    expect(sanitized.seconds).toBe(45);
    expect(sanitized.actions[0].confirm).toBe(true);
    expect(sanitized.actions[1]).not.toHaveProperty('confirm');
  });

  it('supports pop-ups without entity_id, defaults seconds to 30, and allows sticky 0 or bounds 5..300', () => {
    const minimal = buildCompanionPopupRequest(
      { title: 'Laundry finished', message: 'Washer cycle complete' },
      { now: 1700000000000 }
    );
    expect(minimal.entityId).toBe('');
    expect(minimal.seconds).toBe(DEFAULT_ALERT_POPUP_SECONDS);
    expect(minimal.icon.attributes.icon).toBe('mdi:bell-outline');
    expect(sanitizeAlertPopupRequest(minimal)).toMatchObject({
      source: 'companion',
      entityId: '',
      title: 'Laundry finished',
      message: 'Washer cycle complete',
      seconds: 30,
    });

    expect(buildCompanionPopupRequest({ title: 'Sticky', seconds: 0 }).seconds).toBe(0);
    expect(buildCompanionPopupRequest({ title: 'Min', seconds: 5 }).seconds).toBe(5);
    expect(buildCompanionPopupRequest({ title: 'Max', seconds: 300 }).seconds).toBe(300);

    // Non-companion requests still require a valid entityId.
    expect(sanitizeAlertPopupRequest({ title: 'Not companion' })).toBeNull();
  });

  it('bounds long title, message, and action labels and collapses whitespace', () => {
    const request = buildCompanionPopupRequest(
      {
        title: `Line1\n${'a'.repeat(200)}`,
        message: `Body\t${'b'.repeat(400)}`,
        actions: [{ entity_id: 'light.porch', action: 'turn_on', label: 'c'.repeat(80) }],
      },
      { states }
    );
    expect(Array.from(request.title)).toHaveLength(120);
    expect(request.title.startsWith('Line1 a')).toBe(true);
    expect(Array.from(request.message)).toHaveLength(300);
    expect(Array.from(request.actions[0].label)).toHaveLength(40);
  });

  it('drops an unavailable camera gracefully while keeping a valid available one', () => {
    const request = buildCompanionPopupRequest(
      { title: 'Camera check', camera: 'camera.offline' },
      { states }
    );
    expect(request.camera).toBe('');
  });

  it.each([
    ['non-object payload', null, /payload/i],
    ['missing title', { message: 'hello' }, /title/i],
    ['blank title', { title: '   ' }, /title/i],
    ['non-string message', { title: 'Hi', message: 42 }, /message/i],
    ['invalid entity_id', { title: 'Hi', entity_id: 'Not An Entity' }, /entity_id/i],
    ['non-camera camera entity', { title: 'Hi', camera: 'light.porch' }, /camera/i],
    ['negative seconds', { title: 'Hi', seconds: -5 }, /seconds/i],
    ['too short seconds', { title: 'Hi', seconds: 4 }, /seconds/i],
    ['too long seconds', { title: 'Hi', seconds: 301 }, /seconds/i],
    ['fractional seconds', { title: 'Hi', seconds: 15.5 }, /seconds/i],
    ['string seconds', { title: 'Hi', seconds: '30' }, /seconds/i],
    ['non-array actions', { title: 'Hi', actions: 'light.porch' }, /actions/i],
    [
      'more than 2 actions',
      { title: 'Hi', actions: ['light.porch', 'lock.front_door', 'cover.garage'] },
      /at most 2/i,
    ],
    ['invalid action entity_id', { title: 'Hi', actions: ['bad id'] }, /action entity_id/i],
    ['unsupported action domain', { title: 'Hi', actions: ['sensor.temperature'] }, /domain/i],
    [
      'unsupported action for domain',
      { title: 'Hi', actions: [{ entity_id: 'lock.front_door', action: 'open' }] },
      /Unsupported popup action/i,
    ],
    [
      'code-protected lock action',
      { title: 'Hi', actions: [{ entity_id: 'lock.safe', action: 'unlock' }] },
      /requires a code/i,
    ],
    [
      'non-string action label',
      { title: 'Hi', actions: [{ entity_id: 'light.porch', action: 'turn_on', label: 123 }] },
      /label/i,
    ],
  ])('rejects %s', (_label, payload, errorPattern) => {
    expect(() => buildCompanionPopupRequest(payload, { states })).toThrow(errorPattern);
  });
});

describe('Companion pop-up quiet and focus safety', () => {
  it('suppresses when screen is locked, computer is suspended, entity is snoozed, or in quiet hours', () => {
    expect(
      shouldSuppressCompanionPopup({ mainState: { screen_locked: true, suspended: false } })
    ).toEqual({ suppressed: true, reason: 'screen_locked' });

    expect(
      shouldSuppressCompanionPopup({ mainState: { screen_locked: false, suspended: true } })
    ).toEqual({ suppressed: true, reason: 'suspended' });

    expect(
      shouldSuppressCompanionPopup({
        entityId: 'binary_sensor.front_door',
        isSnoozed: (id) => id === 'binary_sensor.front_door',
        mainState: { screen_locked: false, suspended: false },
      })
    ).toEqual({ suppressed: true, reason: 'snoozed' });

    const nightTime = new Date(2026, 5, 10, 23, 30, 0).getTime();
    expect(
      shouldSuppressCompanionPopup({
        entityId: 'binary_sensor.front_door',
        config: {
          entityAlerts: {
            alerts: {
              'binary_sensor.front_door': {
                quietHours: { enabled: true, start: '22:00', end: '07:00' },
              },
            },
          },
        },
        isInQuietHours: inQuietHours,
        now: nightTime,
      })
    ).toEqual({ suppressed: true, reason: 'quiet_hours' });

    const dayTime = new Date(2026, 5, 10, 14, 0, 0).getTime();
    expect(
      shouldSuppressCompanionPopup({
        entityId: 'binary_sensor.front_door',
        config: {
          entityAlerts: {
            alerts: {
              'binary_sensor.front_door': {
                quietHours: { enabled: true, start: '22:00', end: '07:00' },
              },
            },
          },
        },
        isSnoozed: () => false,
        isInQuietHours: inQuietHours,
        mainState: { screen_locked: false, suspended: false },
        now: dayTime,
      })
    ).toEqual({ suppressed: false, reason: '' });
  });
});

describe('Companion pop-up window manager and view behavior', () => {
  function createFakeWindow() {
    const win = new EventEmitter();
    let destroyed = false;
    win.bounds = null;
    win.webContents = { send: jest.fn() };
    win.setBounds = jest.fn((bounds) => {
      win.bounds = bounds;
    });
    win.isDestroyed = () => destroyed;
    win.close = jest.fn(() => {
      destroyed = true;
      win.emit('closed');
    });
    return win;
  }

  it('stacks multiple entity-less companion pop-ups independently and never forwards snooze', async () => {
    const windows = [];
    const forwardAction = jest.fn(async () => ({ success: true }));
    const manager = createAlertPopupManager({
      createWindow: jest.fn(({ bounds }) => {
        const win = createFakeWindow();
        win.bounds = bounds;
        windows.push(win);
        return win;
      }),
      getWorkArea: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
      forwardAction,
      focusMain: jest.fn(),
      log: { warn: jest.fn(), error: jest.fn() },
    });

    const first = buildCompanionPopupRequest({ title: 'First notice', seconds: 20 });
    const second = buildCompanionPopupRequest({ title: 'Second notice', seconds: 20 });
    expect(manager.show(first)).toEqual({ success: true, id: 'alert-popup-1' });
    expect(manager.show(second)).toEqual({ success: true, id: 'alert-popup-2' });
    expect(manager.list()).toHaveLength(2);
    expect(MAX_ALERT_POPUPS).toBeGreaterThanOrEqual(2);

    const popup = manager.getBySender(windows[0].webContents);
    await expect(manager.handleAction(popup, 'snooze')).resolves.toEqual({ success: true });
    expect(forwardAction).not.toHaveBeenCalled();
    expect(manager.list()).toHaveLength(1);
  });

  it('hides the Snooze button on a Companion pop-up card', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const sanitized = sanitizeAlertPopupRequest(
      buildCompanionPopupRequest({ title: 'Automation alert', message: 'Done', seconds: 0 })
    );
    const mounted = mountAlertPopup(container, sanitized, { send: jest.fn() });
    expect(container.querySelector('.alert-popup-title').textContent).toBe('Automation alert');
    expect(container.querySelector('.alert-popup-snooze').hidden).toBe(true);
    mounted.dispose();
    container.remove();
  });
});
