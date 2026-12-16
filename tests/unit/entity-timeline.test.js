/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMockElectronAPI } = require('../mocks/electron.js');

window.electronAPI = createMockElectronAPI();

jest.mock('../../src/icons.js', () => ({
  setIconContent: jest.fn(),
  applyCloseButtonIcons: jest.fn(),
}));

const {
  TIMELINE_PERIODS,
  TIMELINE_CACHE_TTL_MS,
  parseTimelineTimestamp,
  formatTimelineEntryState,
  getTimelineEntryTone,
  deduplicateTimelineEntries,
  normalizeLogbookEvents,
  normalizeHistoryEvents,
  fetchEntityTimeline,
  mountEntityTimeline,
  openEntityTimelineModal,
} = require('../../src/entity-timeline.js');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const doorEntity = {
  entity_id: 'binary_sensor.front_door',
  state: 'off',
  attributes: { friendly_name: 'Front Door', device_class: 'door' },
};

const personEntity = {
  entity_id: 'person.alex',
  state: 'home',
  attributes: { friendly_name: 'Alex' },
};

const lockEntity = {
  entity_id: 'lock.front_door',
  state: 'locked',
  attributes: { friendly_name: 'Front Lock' },
};

describe('entity-timeline helpers', () => {
  describe('parseTimelineTimestamp', () => {
    it('parses epoch seconds, epoch milliseconds, numeric strings, and ISO strings', () => {
      const iso = '2026-12-16T15:30:00.000Z';
      const ms = Date.parse(iso);
      const sec = ms / 1000;

      expect(parseTimelineTimestamp({ when: sec })).toBe(ms);
      expect(parseTimelineTimestamp({ when: ms })).toBe(ms);
      expect(parseTimelineTimestamp({ when: String(sec) })).toBe(ms);
      expect(parseTimelineTimestamp({ when: iso })).toBe(ms);
      expect(parseTimelineTimestamp({ lc: sec })).toBe(ms);
      expect(parseTimelineTimestamp({ last_changed: iso })).toBe(ms);
      expect(parseTimelineTimestamp({ lu: sec })).toBe(ms);
      expect(parseTimelineTimestamp({ last_updated: iso })).toBe(ms);
      expect(parseTimelineTimestamp({ timestamp: ms })).toBe(ms);
    });

    it('returns null for missing or invalid timestamps', () => {
      expect(parseTimelineTimestamp(null)).toBeNull();
      expect(parseTimelineTimestamp({})).toBeNull();
      expect(parseTimelineTimestamp({ when: 'not-a-date' })).toBeNull();
      expect(parseTimelineTimestamp({ when: NaN })).toBeNull();
    });
  });

  describe('formatTimelineEntryState', () => {
    it('localizes binary sensors by device class, people, locks, and sun', () => {
      expect(formatTimelineEntryState(doorEntity, 'on')).toBe('Open');
      expect(formatTimelineEntryState(doorEntity, 'off')).toBe('Closed');
      expect(formatTimelineEntryState(doorEntity, 'unavailable')).toBe('Unavailable');

      expect(formatTimelineEntryState(personEntity, 'home')).toBe('Home');
      expect(formatTimelineEntryState(personEntity, 'not_home')).toBe('Away');
      expect(formatTimelineEntryState(personEntity, 'Work')).toBe('Work');

      expect(formatTimelineEntryState(lockEntity, 'locked')).toBe('Locked');
      expect(formatTimelineEntryState(lockEntity, 'unlocked')).toBe('Unlocked');

      const sun = { entity_id: 'sun.sun', state: 'above_horizon', attributes: {} };
      expect(formatTimelineEntryState(sun, 'above_horizon')).toBe('Above horizon');
      expect(formatTimelineEntryState(sun, 'below_horizon')).toBe('Below horizon');
    });

    it('does not leak live dynamic attributes onto historical light or climate states', () => {
      const light = {
        entity_id: 'light.desk',
        state: 'on',
        attributes: { friendly_name: 'Desk', brightness: 204 },
      };
      expect(formatTimelineEntryState(light, 'on')).toBe('On');
      expect(formatTimelineEntryState(light, 'off')).toBe('Off');
      expect(formatTimelineEntryState(light, 'on', { brightness: 128 })).toBe('50%');

      const climate = {
        entity_id: 'climate.living_room',
        state: 'heat',
        attributes: { friendly_name: 'Thermostat', current_temperature: 22.5 },
      };
      expect(formatTimelineEntryState(climate, 'heat')).toBe('Heat');
      expect(formatTimelineEntryState(climate, 'off')).toBe('Off');
    });

    it('preserves free-form select values', () => {
      const select = { entity_id: 'input_select.mode', state: 'Movie Night', attributes: {} };
      expect(formatTimelineEntryState(select, 'Movie Night')).toBe('Movie Night');
      expect(formatTimelineEntryState(select, '')).toBe('');
    });
  });

  describe('getTimelineEntryTone', () => {
    it('classifies danger, warning, active, inactive, and muted states', () => {
      const smoke = {
        entity_id: 'binary_sensor.smoke',
        state: 'on',
        attributes: { device_class: 'smoke' },
      };
      expect(getTimelineEntryTone(smoke, 'on')).toBe('danger');
      expect(getTimelineEntryTone(smoke, 'off')).toBe('inactive');
      expect(getTimelineEntryTone(lockEntity, 'unlocked')).toBe('warning');
      expect(getTimelineEntryTone(lockEntity, 'jammed')).toBe('danger');
      expect(getTimelineEntryTone(lockEntity, 'locked')).toBe('inactive');
      expect(getTimelineEntryTone(doorEntity, 'on')).toBe('active');
      expect(getTimelineEntryTone(doorEntity, 'unavailable')).toBe('muted');
    });
  });

  describe('normalizeLogbookEvents and deduplicateTimelineEntries', () => {
    it('normalizes logbook events, deduplicates consecutive identical states, and returns newest first', () => {
      const base = Date.parse('2026-12-16T12:00:00.000Z') / 1000;
      const response = {
        result: [
          {
            entity_id: 'binary_sensor.front_door',
            when: base + 300,
            state: 'on',
            message: 'was opened',
            context_user_id: 'user-1',
          },
          {
            entity_id: 'binary_sensor.front_door',
            when: base + 360,
            state: 'on',
            message: '',
          },
          {
            entity_id: 'binary_sensor.front_door',
            when: base,
            state: 'off',
          },
          {
            entity_id: 'binary_sensor.front_door',
            when: base + 60,
            state: 'off',
          },
          {
            entity_id: 'binary_sensor.other_door',
            when: base + 400,
            state: 'on',
          },
          {
            entity_id: 'binary_sensor.front_door',
            when: base + 600,
            state: 'off',
            context: { user_id: 'user-2' },
          },
        ],
      };

      const entries = normalizeLogbookEvents(response, doorEntity);
      expect(entries).toEqual([
        {
          timestamp: (base + 600) * 1000,
          state: 'off',
          displayState: 'Closed',
          message: '',
          contextUserId: 'user-2',
        },
        {
          timestamp: (base + 300) * 1000,
          state: 'on',
          displayState: 'Open',
          message: 'was opened',
          contextUserId: 'user-1',
        },
        {
          timestamp: base * 1000,
          state: 'off',
          displayState: 'Closed',
          message: '',
          contextUserId: null,
        },
      ]);
    });

    it('keeps distinct message-only events with empty state', () => {
      const t1 = Date.parse('2026-12-16T12:00:00.000Z');
      const t2 = Date.parse('2026-12-16T12:05:00.000Z');
      const entries = deduplicateTimelineEntries([
        { timestamp: t1, state: '', displayState: '', message: 'triggered', contextUserId: null },
        { timestamp: t2, state: '', displayState: '', message: 'triggered', contextUserId: null },
      ]);
      expect(entries).toHaveLength(2);
      expect(entries[0].timestamp).toBe(t2);
      expect(entries[1].timestamp).toBe(t1);
    });
  });

  describe('normalizeHistoryEvents', () => {
    it('supports keyed map, bare array, and nested array responses with minimal or full rows', () => {
      const baseSec = Date.parse('2026-12-16T10:00:00.000Z') / 1000;
      const keyed = normalizeHistoryEvents(
        {
          result: {
            'binary_sensor.front_door': [
              { s: 'off', lu: baseSec },
              { s: 'off', lu: baseSec + 30 },
              { s: 'on', lc: baseSec + 120 },
            ],
          },
        },
        doorEntity
      );
      expect(keyed.map((e) => [e.state, e.displayState, e.timestamp])).toEqual([
        ['on', 'Open', (baseSec + 120) * 1000],
        ['off', 'Closed', baseSec * 1000],
      ]);

      const nested = normalizeHistoryEvents(
        [
          [
            {
              state: 'not_home',
              last_changed: '2026-12-16T09:00:00.000Z',
              context: { user_id: 'u1' },
            },
            { state: 'home', last_changed: '2026-12-16T11:00:00.000Z' },
          ],
        ],
        personEntity
      );
      expect(nested.map((e) => [e.displayState, e.contextUserId])).toEqual([
        ['Home', null],
        ['Away', 'u1'],
      ]);
    });
  });

  describe('fetchEntityTimeline', () => {
    const start = Date.parse('2026-12-16T10:00:00.000Z');
    const end = Date.parse('2026-12-16T12:00:00.000Z');

    it('uses logbook/get_events first and skips history fallback when logbook returns events', async () => {
      const request = jest.fn().mockResolvedValueOnce({
        result: [
          {
            entity_id: doorEntity.entity_id,
            when: (end - 60000) / 1000,
            state: 'on',
            message: 'was opened',
          },
        ],
      });

      const data = await fetchEntityTimeline({
        entity: doorEntity,
        websocket: { request },
        start,
        end,
      });

      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith({
        type: 'logbook/get_events',
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
        entity_ids: [doorEntity.entity_id],
      });
      expect(data.source).toBe('logbook');
      expect(data.entries).toHaveLength(1);
      expect(data.entries[0].displayState).toBe('Open');
    });

    it('falls back to history/history_during_period when logbook/get_events fails', async () => {
      const request = jest
        .fn()
        .mockRejectedValueOnce(new Error('unknown_command'))
        .mockResolvedValueOnce({
          result: {
            [doorEntity.entity_id]: [
              { s: 'off', lu: (start + 60000) / 1000 },
              { s: 'on', lu: (end - 60000) / 1000 },
            ],
          },
        });

      const data = await fetchEntityTimeline({
        entity: doorEntity,
        websocket: { request },
        start,
        end,
      });

      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[1][0]).toMatchObject({
        type: 'history/history_during_period',
        entity_ids: [doorEntity.entity_id],
      });
      expect(data.source).toBe('history');
      expect(data.entries.map((e) => e.displayState)).toEqual(['Open', 'Closed']);
    });

    it('falls back to history/history_during_period when logbook returns empty while history has transitions', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce({ result: [] })
        .mockResolvedValueOnce({
          result: {
            [personEntity.entity_id]: [
              { s: 'not_home', lu: (start + 120000) / 1000 },
              { s: 'home', lu: (end - 120000) / 1000 },
            ],
          },
        });

      const data = await fetchEntityTimeline({
        entity: personEntity,
        websocket: { request },
        start,
        end,
      });

      expect(request).toHaveBeenCalledTimes(2);
      expect(data.source).toBe('history');
      expect(data.entries.map((e) => e.displayState)).toEqual(['Home', 'Away']);
    });

    it('returns empty cleanly if logbook returns empty and history fails', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce({ result: [] })
        .mockRejectedValueOnce(new Error('history disabled'));

      const data = await fetchEntityTimeline({
        entity: doorEntity,
        websocket: { request },
        start,
        end,
      });

      expect(data.entries).toEqual([]);
      expect(data.source).toBe('logbook');
    });

    it('throws when both logbook and history requests fail', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce({ success: false, error: { message: 'logbook failed' } })
        .mockRejectedValueOnce(new Error('recorder unavailable'));

      await expect(
        fetchEntityTimeline({ entity: doorEntity, websocket: { request }, start, end })
      ).rejects.toThrow('recorder unavailable');
    });
  });
});

describe('mountEntityTimeline and openEntityTimelineModal', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="toast-container"></div>';
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('renders selectable periods, fetches logbook events, caches for 60s, and refreshes on demand', async () => {
    let clock = Date.parse('2026-12-16T15:00:00.000Z');
    const now = () => clock;

    const modal = document.createElement('div');
    const body = document.createElement('div');
    modal.append(body);
    document.body.append(modal);

    const request = jest.fn().mockImplementation(async (payload) => {
      if (payload.type === 'logbook/get_events') {
        return {
          result: [
            {
              entity_id: doorEntity.entity_id,
              when: (clock - 5 * 60000) / 1000,
              state: 'on',
              message: 'was opened',
            },
            {
              entity_id: doorEntity.entity_id,
              when: (clock - 20 * 60000) / 1000,
              state: 'off',
            },
          ],
        };
      }
      return { result: {} };
    });

    mountEntityTimeline({ body, modal, entity: doorEntity, websocket: { request }, now });
    await flush();

    const select = body.querySelector('select');
    const refresh = body.querySelector('button');
    const status = body.querySelector('[role="status"]');
    const items = body.querySelectorAll('.entity-timeline-item');

    expect([...select.options].map((o) => Number(o.value))).toEqual(
      TIMELINE_PERIODS.map(([hours]) => hours)
    );
    expect(select.value).toBe('24');
    expect(status.textContent).toBe('Events: 2');
    expect(items).toHaveLength(2);
    expect(items[0].querySelector('.entity-timeline-state').textContent).toBe('Open');
    expect(items[0].querySelector('.entity-timeline-message').textContent).toBe('was opened');
    expect(items[0].querySelector('.entity-timeline-time').textContent).not.toBe('');
    expect(items[1].querySelector('.entity-timeline-state').textContent).toBe('Closed');
    expect(request).toHaveBeenCalledTimes(1);

    // Switch to 1 hour -> fetches new period.
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);

    // Switch back to 24 hours within 60s -> uses cache (no new request).
    clock += 30000;
    select.value = '24';
    select.dispatchEvent(new Event('change'));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);

    // Click Refresh -> bypasses cache and fetches again.
    refresh.click();
    await flush();
    expect(request).toHaveBeenCalledTimes(3);

    // Advance past 60s TTL and switch back to 1 hour -> cache expired, refetches.
    clock += TIMELINE_CACHE_TTL_MS + 1000;
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    await flush();
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('handles empty state, error state with Retry recovery, and aria-disabled while loading', async () => {
    const modal = document.createElement('div');
    const body = document.createElement('div');
    modal.append(body);
    document.body.append(modal);

    let rejectPending;
    const request = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectPending = reject;
          })
      )
      .mockRejectedValueOnce(new Error('history failed'))
      .mockResolvedValueOnce({ result: [] })
      .mockResolvedValueOnce({ result: {} });

    mountEntityTimeline({ body, modal, entity: doorEntity, websocket: { request } });
    const refresh = body.querySelector('button');
    const status = body.querySelector('[role="status"]');
    const list = body.querySelector('.entity-timeline-list');

    expect(status.textContent).toBe('Loading activity...');
    expect(refresh.getAttribute('aria-disabled')).toBe('true');
    expect(refresh.disabled).toBe(false);

    rejectPending(new Error('logbook failed'));
    await flush();

    expect(status.textContent).toBe(
      'Could not load activity. Check your connection and recorder, then retry.'
    );
    expect(refresh.textContent).toBe('Retry');
    expect(refresh.hasAttribute('aria-disabled')).toBe(false);
    expect(list.hidden).toBe(true);

    // Clicking Retry recovers and displays empty state cleanly.
    refresh.click();
    await flush();

    expect(status.textContent).toBe('No recorded activity in this period.');
    expect(refresh.textContent).toBe('Refresh');
    expect(list.hidden).toBe(true);
  });

  it('opens an accessible dialog with live summary updates and closes on Escape', async () => {
    let liveEntity = { ...personEntity };
    const listeners = new Set();
    const subscribeEntity = (_id, cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    };
    const onClose = jest.fn();
    const request = jest.fn().mockResolvedValue({ result: [] });

    const { modal } = openEntityTimelineModal({
      entity: liveEntity,
      websocket: { request },
      subscribeEntity,
      getEntity: () => liveEntity,
      onClose,
    });
    await flush();

    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.getAttribute('aria-modal')).toBe('true');
    expect(modal.querySelector('h2').textContent).toBe('Alex');
    expect(modal.querySelector('.entity-timeline-summary-state').textContent).toBe('Home');

    liveEntity = { ...personEntity, state: 'not_home' };
    listeners.forEach((cb) => cb(liveEntity));
    expect(modal.querySelector('.entity-timeline-summary-state').textContent).toBe('Away');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(modal.isConnected).toBe(false);
    expect(listeners.size).toBe(0);
  });
});

describe('tile context menu wiring for View activity history', () => {
  it('offers View activity history in main.js and routes view-activity in renderer.js', () => {
    const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
    const handlerStart = mainSource.indexOf("ipcRoutes.handle('show-entity-tile-menu'");
    const handler = mainSource.slice(handlerStart, mainSource.indexOf('menu.popup(', handlerStart));
    expect(handler).toContain("mainT('View activity history')");
    expect(handler).toContain("action: 'view-activity'");

    const rendererSource = fs.readFileSync(path.resolve(__dirname, '../../renderer.js'), 'utf8');
    const start = rendererSource.indexOf('window.electronAPI.onEntityTileActionRequested');
    const block = rendererSource.slice(start, rendererSource.indexOf('\n});\n', start) + 4);
    let listener;
    const context = {
      IS_DESKTOP_PIN_MODE: false,
      ui: {
        openTileSettings: jest.fn(),
        enterReorganizeMode: jest.fn(),
        exitReorganizeMode: jest.fn(),
        moveQuickAccessTileToPage: jest.fn(),
        hideEntityFromRightNow: jest.fn(),
        openEntityActivityTimeline: jest.fn(),
      },
      window: {
        electronAPI: { onEntityTileActionRequested: (cb) => (listener = cb) },
      },
    };
    vm.runInNewContext(block, context);
    listener({ entityId: 'lock.front_door', action: 'view-activity' });
    expect(context.ui.openEntityActivityTimeline).toHaveBeenCalledWith('lock.front_door');
  });
});

describe('UI integration for entity activity timeline', () => {
  let ui;
  let state;
  let websocket;

  beforeAll(() => {
    jest.resetModules();
    jest.doMock('../../src/camera.js', () => ({
      CAMERA_PREVIEW_REFRESH_OPTIONS: [],
      disposeCameraPreview: jest.fn(),
      mountCameraPreview: jest.fn(),
      normalizeCameraPreviewRefresh: jest.fn(() => 'off'),
      openCamera: jest.fn(),
      pruneCameraPreviews: jest.fn(),
      refreshCameraPreview: jest.fn(),
    }));
    jest.doMock('../../src/icons.js', () => ({
      setIconContent: jest.fn(),
      applyCloseButtonIcons: jest.fn(),
    }));
    jest.doMock('sortablejs', () => ({ create: jest.fn(() => ({ destroy: jest.fn() })) }));
    jest.doMock('../../src/ui-utils.js', () => ({
      showLoading: jest.fn(),
      setStatus: jest.fn(),
      applyTheme: jest.fn(),
      applyUiPreferences: jest.fn(),
    }));
    jest.doMock('../../src/websocket.js', () => ({
      callService: jest.fn().mockResolvedValue({}),
      callServiceWithResponse: jest.fn().mockResolvedValue({}),
      request: jest.fn().mockResolvedValue({ result: [] }),
      isConnected: jest.fn(() => true),
      on: jest.fn(),
      emit: jest.fn(),
    }));

    ui = require('../../src/ui.js');
    state = require('../../src/state.js').default;
    websocket = require('../../src/websocket.js');
  });

  beforeEach(() => {
    document.body.innerHTML =
      '<div id="toast-container"></div><div id="quick-controls"></div><div id="quick-access-tabs"></div>';
    websocket.callService.mockClear();
    websocket.request.mockReset();
    websocket.request.mockResolvedValue({ result: [] });
    state.setServices({});
    state.setAreas({});
    state.setUnitSystem({});
  });

  afterEach(() => {
    document.querySelectorAll('.modal').forEach((node) => node.remove());
  });

  it.each([
    [
      'binary_sensor.front_door',
      'off',
      { friendly_name: 'Front Door', device_class: 'door' },
      'Closed',
    ],
    ['person.alex', 'home', { friendly_name: 'Alex' }, 'Home'],
    ['device_tracker.phone', 'not_home', { friendly_name: 'Phone' }, 'Away'],
    ['sun.sun', 'above_horizon', { friendly_name: 'Sun' }, 'Above horizon'],
  ])(
    'opens the activity timeline modal when clicking %s tile without calling services',
    async (entityId, entityState, attributes, expectedState) => {
      const entity = { entity_id: entityId, state: entityState, attributes };
      state.setConfig({
        homeAssistant: { url: 'http://ha.local', token: 'x' },
        customTabs: [{ id: 'default', name: 'All', entityIds: [entityId] }],
        activeTabId: 'default',
        favoriteEntities: [entityId],
        primaryCards: ['none', 'none'],
        ui: {},
      });
      state.setStates({ [entityId]: entity });
      ui.renderActiveTab();

      const tile = document.querySelector(`[data-entity-id="${entityId}"]`);
      expect(tile).not.toBeNull();
      expect(tile.dataset.timelineClickable).toBe('true');

      tile.click();
      await flush();

      const modal = document.querySelector('.entity-timeline-modal');
      expect(modal).not.toBeNull();
      expect(modal.querySelector('h2').textContent).toBe(attributes.friendly_name);
      expect(modal.querySelector('.entity-timeline-summary-state').textContent).toBe(expectedState);
      expect(websocket.callService).not.toHaveBeenCalled();

      // Clicking again does not open a duplicate timeline modal for the same entity.
      tile.click();
      expect(document.querySelectorAll('.entity-timeline-modal')).toHaveLength(1);
    }
  );

  it('adds an Activity button to entity adjust/detail dialogs that opens the activity timeline', async () => {
    const light = {
      entity_id: 'light.desk',
      state: 'on',
      attributes: { friendly_name: 'Desk Lamp', brightness: 200 },
    };
    state.setConfig({
      homeAssistant: { url: 'http://ha.local', token: 'x' },
      customTabs: [{ id: 'default', name: 'All', entityIds: [light.entity_id] }],
      activeTabId: 'default',
      favoriteEntities: [light.entity_id],
      primaryCards: ['none', 'none'],
      ui: {},
    });
    state.setStates({ [light.entity_id]: light });

    ui.openEntityControls(light);
    const activityBtn = document.querySelector('.brightness-modal .modal-header-activity-btn');
    expect(activityBtn).not.toBeNull();
    expect(activityBtn.textContent).toContain('Activity');

    activityBtn.click();
    await flush();

    const timelineModal = document.querySelector('.entity-timeline-modal');
    expect(timelineModal).not.toBeNull();
    expect(timelineModal.dataset.timelineEntityId).toBe('light.desk');
  });
});
