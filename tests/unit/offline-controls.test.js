/**
 * @jest-environment jsdom
 */

const { createMockElectronAPI } = require('../mocks/electron.js');

window.electronAPI = createMockElectronAPI();
jest.mock('../../src/websocket.js', () => ({
  callService: jest.fn(() => Promise.resolve({})),
  callServiceWithResponse: jest.fn(() => Promise.resolve({})),
  request: jest.fn(() => Promise.resolve({ result: {} })),
  // Authentication can already be done while the last session's values are still showing.
  isConnected: jest.fn(() => true),
  runAssistCommand: jest.fn(),
  on: jest.fn(),
  emit: jest.fn(),
}));

const ui = require('../../src/ui.js');
const state = require('../../src/state.js').default;
const websocket = require('../../src/websocket.js');
const dialogs = require('../../src/dialogs.js');
const palette = require('../../src/command-palette.js');
const {
  setDeviceConnection,
  deviceServicesReceived,
  deviceReported,
  setDeviceRetry,
} = require('../../src/device-connection.js');

const element = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const type = (input, value) => {
  input.value = String(value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const enter = (target) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
const search = (query) => type(element('.command-palette-input'), query);
const resultNames = () => all('.command-palette-result-name').map((row) => row.textContent);
const entity = (entity_id, state, attributes) => ({ entity_id, state, attributes });
const lamp = (brightness = 204, extra = {}) =>
  entity('light.lamp', 'on', {
    friendly_name: 'Desk lamp',
    supported_color_modes: ['brightness'],
    brightness,
    ...extra,
  });
const speaker = (name) =>
  entity('media_player.' + name, 'idle', { friendly_name: name, supported_features: 524288 });
const lightServices = { light: { turn_on: {}, turn_off: {} } };
const snapshot = (entities, kept = []) => {
  state.setStates(Object.fromEntries(entities.map((item) => [item.entity_id, item])));
  setDeviceConnection(true, kept);
};
const services = (available) => {
  state.setServices(available);
  deviceServicesReceived();
};
const disconnect = () => setDeviceConnection(false);
const openDevice = (item) => {
  ui.openEntityDetailModal(item);
  jest.advanceTimersByTime(20);
};
const offlineLabel = 'Offline · last known value';

const originalScroll = Element.prototype.scrollIntoView;
beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
  document.body.innerHTML = '<div id="toast-container"></div><div id="quick-controls"></div>';
});
afterAll(() => {
  Element.prototype.scrollIntoView = originalScroll;
});
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  state.setConfig({
    homeAssistant: { url: 'http://ha.local:8123', token: 'test' },
    customTabs: [
      { id: 'home', name: 'Home', entityIds: [] },
      { id: 'kitchen', name: 'Kitchen', entityIds: [] },
    ],
  });
  ui.ensureEntityCacheScope({ force: true });
  snapshot([lamp()]);
  services(lightServices);
});
afterEach(() => {
  palette.closeCommandPalette();
  palette.setAppCommandsProvider(null);
  ui.closeAllEntityDetailDialogs();
  setDeviceRetry(null);
  disconnect();
  jest.advanceTimersByTime(500);
  element('#toast-container').replaceChildren();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('device dialogs with only last-known state', () => {
  it('opens read-only, including presets and power, with Retry and both ways to close', async () => {
    disconnect();
    const retry = jest.fn();
    setDeviceRetry({ label: 'Retry', onClick: retry });
    openDevice(lamp());
    expect(element('.brightness-modal .device-offline-note').textContent).toContain(offlineLabel);
    expect(element('#brightness-value-large').textContent).toBe('80%');
    expect(element('#brightness-slider').disabled).toBe(true);
    expect(all('.brightness-preset-btn')).toHaveLength(4);
    for (const button of all('.brightness-preset-btn, #turn-off-btn')) {
      expect(button.disabled).toBe(true);
      button.click();
    }
    expect(element('#brightness-cancel').disabled).toBe(false);
    const button = element('.device-offline-retry');
    button.click();
    expect(retry).toHaveBeenCalledTimes(1);
    setDeviceRetry({ label: 'Retrying...', disabled: true, onClick: retry });
    expect(button.textContent).toBe('Retrying...');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.click();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(await ui.runEntityAction(lamp(), 'turn_off')).toMatchObject({ sent: false });
    element('#brightness-close').click();
    jest.advanceTimersByTime(500);
    expect(element('.brightness-modal')).toBeNull();
    openDevice(lamp());
    expect(element('#turn-off-btn').disabled).toBe(true);
    element('#brightness-cancel').click();
    snapshot([lamp(102)]);
    jest.advanceTimersByTime(1000);
    expect(element('.brightness-modal')).toBeNull();
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('cancels a drag, restores the reported value and waits for fresh state even across a fast retry', () => {
    openDevice(lamp());
    const slider = element('#brightness-slider');
    slider.focus();
    slider.dispatchEvent(new Event('pointerdown'));
    type(slider, 25);
    expect(element('#brightness-value-large').textContent).toBe('25%');
    disconnect();
    expect(document.activeElement).toBe(element('.brightness-modal h2'));
    expect(slider.disabled).toBe(true);
    expect(slider.value).toBe('80');
    expect(element('#brightness-value-large').textContent).toBe('80%');
    services(lightServices);
    expect(slider.disabled).toBe(true);
    snapshot([lamp(102)]);
    expect(slider.value).toBe('40');
    expect(slider.disabled).toBe(false);
    expect(element('.brightness-modal .device-offline-note')).toBeNull();
    slider.dispatchEvent(new Event('pointerup'));
    jest.advanceTimersByTime(1000);
    expect(websocket.callService).not.toHaveBeenCalled();
    element('[data-preset="25"]').click();
    jest.advanceTimersByTime(150);
    expect(websocket.callService).toHaveBeenCalledTimes(1);
    expect(websocket.callService).toHaveBeenCalledWith(
      'light',
      'turn_on',
      expect.objectContaining({ entity_id: 'light.lamp' })
    );
  });

  it('does not enable an unavailable, removed or no-longer-dimmable light on recovery', () => {
    openDevice(lamp());
    disconnect();
    snapshot([{ ...lamp(), state: 'unavailable' }]);
    expect(element('.dialog-unavailable-note')).not.toBeNull();
    expect(element('#brightness-slider').disabled).toBe(true);
    expect(element('#turn-off-btn').disabled).toBe(true);
    disconnect();
    snapshot([]);
    expect(element('#turn-off-btn').disabled).toBe(true);
    disconnect();
    snapshot([lamp(undefined, { supported_color_modes: ['onoff'], brightness: undefined })]);
    expect(element('#brightness-slider')).toBeNull();
    expect(element('.brightness-preset-btn')).toBeNull();
    expect(element('#turn-off-btn').disabled).toBe(false);
    expect(element('.brightness-modal .device-offline-note')).toBeNull();
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it.each([
    [
      'fan',
      entity('fan.study', 'on', { supported_features: 1, percentage: 50 }),
      '#fan-slider',
      'percentage',
      40,
    ],
    [
      'cover',
      entity('cover.blind', 'open', { supported_features: 15, current_position: 50 }),
      '#cover-slider',
      'current_position',
      40,
    ],
    [
      'tilt',
      entity('cover.blind', 'open', { supported_features: 143, current_tilt_position: 50 }),
      '#cover-tilt-slider',
      'current_tilt_position',
      40,
    ],
    [
      'thermostat',
      entity('climate.hall', 'heat', {
        supported_features: 1,
        hvac_modes: ['off', 'heat'],
        min_temp: 7,
        max_temp: 30,
        temperature: 20,
      }),
      '#climate-slider',
      'temperature',
      19,
    ],
    [
      'temperature range',
      entity('climate.hall', 'heat_cool', {
        supported_features: 3,
        min_temp: 7,
        max_temp: 35,
        target_temp_low: 19,
        target_temp_high: 24,
      }),
      '[data-climate-range="low"]',
      'target_temp_low',
      18,
    ],
    [
      'humidity',
      entity('climate.hall', 'cool', {
        supported_features: 5,
        min_temp: 16,
        max_temp: 30,
        temperature: 22,
        humidity: 40,
        min_humidity: 30,
        max_humidity: 60,
      }),
      '#climate-humidity-slider',
      'humidity',
      45,
    ],
    [
      'volume',
      entity('media_player.desk', 'playing', { supported_features: 4, volume_level: 0.5 }),
      '#media-volume-slider',
      'volume_level',
      0.4,
    ],
  ])(
    'drops unsent %s edits without replaying them after reconnect',
    async (_, item, selector, key, fresh) => {
      snapshot([item]);
      openDevice(item);
      const slider = element(selector);
      const initial = slider.value;
      type(slider, 25);
      disconnect();
      expect(slider.disabled).toBe(true);
      expect(slider.value).toBe(initial);
      snapshot([{ ...item, attributes: { ...item.attributes, [key]: fresh } }]);
      await jest.advanceTimersByTimeAsync(1000);
      expect(websocket.callService).not.toHaveBeenCalled();
      expect(element(selector).disabled).toBe(false);
      expect(element(selector).value).toBe(String(key === 'volume_level' ? fresh * 100 : fresh));
    }
  );

  it('keeps the reported reading and history controls accessible', () => {
    const room = entity('sensor.room', '23', { unit_of_measurement: '°C', friendly_name: 'Room' });
    snapshot([room]);
    openDevice(room);
    disconnect();
    expect(element('.sensor-detail-modal .device-offline-note').textContent).toContain(
      offlineLabel
    );
    expect(element('.sensor-detail-value').textContent).toBe('23');
    const history = element('[data-unavailable-keep] select, [data-unavailable-keep] button');
    expect(history.disabled).toBe(false);
    expect(element('.sensor-detail-modal .close-btn').disabled).toBe(false);
    snapshot([{ ...room, state: '24' }]);
    expect(element('.sensor-detail-value').textContent).toBe('24');
  });

  it('drops a light group member edit and waits for that member even after its group is back', async () => {
    const group = lamp(204, { entity_id: ['light.left'] });
    const member = { ...lamp(), entity_id: 'light.left' };
    snapshot([group, member]);
    openDevice(group);
    type(element('.light-group-slider'), 25);
    disconnect();
    expect(element('.light-group-toggle').disabled).toBe(true);
    expect(element('.light-group-slider').value).toBe('80');
    snapshot([group, member], ['light.left']);
    expect(element('.light-group-toggle').disabled).toBe(true);
    expect(element('#brightness-slider').disabled).toBe(false);
    state.setEntityState({ ...member, attributes: { ...member.attributes, brightness: 102 } });
    deviceReported('light.left');
    await jest.advanceTimersByTimeAsync(500);
    expect(element('.light-group-toggle').disabled).toBe(false);
    expect(element('.light-group-slider').value).toBe('40');
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('restores a declared light omitted from the reconnect snapshot on its first report', () => {
    const group = lamp(204, { entity_id: ['light.left'] });
    const member = { ...lamp(), entity_id: 'light.left' };
    snapshot([group, member]);
    openDevice(group);
    disconnect();
    snapshot([group]);
    expect(element('.light-group-toggle')).toBeNull();
    state.setEntityState(member);
    deviceReported(member.entity_id);
    expect(element('.light-group-toggle')?.disabled).toBe(false);
    expect(element('.light-group-slider').value).toBe('80');
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('keeps a pending group brightness change when a missing member reports', () => {
    const group = lamp(204, { entity_id: ['light.left'] });
    snapshot([group]);
    openDevice(group);
    element('[data-preset="25"]').click();
    state.setEntityState({ ...lamp(), entity_id: 'light.left' });
    jest.advanceTimersByTime(150);
    expect(element('#brightness-slider').value).toBe('25');
    expect(websocket.callService).toHaveBeenCalledTimes(1);
    expect(websocket.callService).toHaveBeenCalledWith('light', 'turn_on', {
      entity_id: group.entity_id,
      brightness: 64,
    });
  });

  it('restores only supported media controls with the new sound modes and volume', () => {
    const player = (features, modes) =>
      entity('media_player.speaker', 'playing', {
        supported_features: features,
        sound_mode_list: modes,
        sound_mode: modes[0],
        volume_level: 0.5,
      });
    const previous = player(4 | 65536 | 32, ['Movie', 'Stereo']);
    snapshot([previous]);
    openDevice(previous);
    expect(element('.media-detail-next-btn').disabled).toBe(false);
    disconnect();
    expect(element('#media-sound-mode-select').disabled).toBe(true);
    expect(element('.media-detail-next-btn').disabled).toBe(true);
    snapshot([player(4 | 65536, ['Music', 'TV'])]);
    expect(element('.media-detail-next-btn')?.disabled ?? true).toBe(true);
    expect(element('#media-volume-slider').disabled).toBe(false);
    expect(element('#media-sound-mode-select').value).toBe('Music');
    expect(all('#media-sound-mode-select option').map((o) => o.value)).not.toContain('Movie');
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('rebuilds the speaker list and waits for individually retained speakers', () => {
    const room = speaker('room');
    const kitchen = speaker('kitchen');
    snapshot([room, kitchen]);
    openDevice(room);
    disconnect();
    expect(element('.media-group-option input').disabled).toBe(true);
    snapshot([room, kitchen, speaker('study')], [kitchen.entity_id]);
    const speakers = all('.media-group-option input');
    expect(speakers.map((box) => [box.dataset.entityId, box.disabled])).toEqual([
      ['media_player.kitchen', true],
      ['media_player.study', false],
    ]);
    state.setEntityState(kitchen);
    deviceReported(kitchen.entity_id);
    expect(element('.media-group-option input').disabled).toBe(false);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('restores a speaker that becomes groupable after the reconnect snapshot', () => {
    const room = speaker('room');
    const study = speaker('study');
    snapshot([room, study]);
    openDevice(room);
    disconnect();
    snapshot([room, { ...study, state: 'unavailable' }]);
    expect(element('.media-group-option input')).toBeNull();
    state.setEntityState(study);
    deviceReported(study.entity_id);
    const box = element('.media-group-option input');
    expect(box?.dataset.entityId).toBe(study.entity_id);
    expect(box.disabled).toBe(false);
    state.deleteEntityState(study.entity_id);
    expect(element('.media-group-option input')).toBeNull();
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('keeps the selected speaker and focus when a new speaker sorts ahead of it', () => {
    const room = speaker('room');
    snapshot([room, speaker('study')]);
    openDevice(room);
    const study = element('.media-group-option input');
    study.focus();
    study.click();
    state.setEntityState(speaker('kitchen'));
    jest.advanceTimersByTime(20);
    expect(document.activeElement.dataset.entityId).toBe('media_player.study');
    expect(document.activeElement.checked).toBe(true);
    element('#media-group-join').click();
    expect(websocket.callService).toHaveBeenCalledWith('media_player', 'join', {
      entity_id: room.entity_id,
      group_members: ['media_player.study'],
    });
  });

  it('keeps the pending speaker choice through consecutive reports and a retained recovery', () => {
    const room = speaker('room');
    const kitchen = speaker('kitchen');
    room.attributes.group_members = ['media_player.room', 'media_player.office'];
    snapshot(
      [room, speaker('office'), speaker('study'), { ...kitchen, state: 'unavailable' }],
      [kitchen.entity_id]
    );
    openDevice(room);
    const [office, study] = all('.media-group-option input');
    office.click();
    study.click();
    element('#media-group-join').focus();
    state.setEntityState(kitchen);
    deviceReported(kitchen.entity_id);
    state.setEntityState(speaker('hall'));
    jest.advanceTimersByTime(20);
    expect(document.activeElement).toBe(element('#media-group-join'));
    document.activeElement.click();
    expect(websocket.callService).toHaveBeenCalledWith('media_player', 'join', {
      entity_id: room.entity_id,
      group_members: ['media_player.study'],
    });
  });

  it('leaves release notes accessible while blocking skipped or unsupported update actions', () => {
    const update = entity('update.core', 'on', {
      supported_features: 1 | 8 | 16,
      installed_version: '1',
      latest_version: '2',
      release_url: 'https://example.com/notes',
    });
    snapshot([update]);
    openDevice(update);
    expect(element('.update-action-install').disabled).toBe(false);
    disconnect();
    expect(element('.update-release-notes-link').href).toBe('https://example.com/notes');
    expect(element('.update-action-skip').disabled).toBe(true);
    expect(element('.update-action-install').disabled).toBe(true);
    snapshot([{ ...update, attributes: { ...update.attributes, supported_features: 0 } }]);
    expect(element('.update-action-install').disabled).toBe(true);
    expect(element('.update-action-skip').disabled).toBe(false);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('keeps the agenda visible offline and refreshes it when the calendar comes back', async () => {
    const calendar = entity('calendar.family', 'off', {});
    const agenda = (summary) => ({ 'calendar.family': { events: [{ summary }] } });
    websocket.callServiceWithResponse
      .mockResolvedValueOnce(agenda('Lunch'))
      .mockResolvedValueOnce(agenda('Dinner'));
    snapshot([calendar]);
    openDevice(calendar);
    await jest.advanceTimersByTimeAsync(20);
    disconnect();
    const refresh = element('.calendar-toolbar button');
    expect(refresh.disabled).toBe(true);
    refresh.click();
    expect(element('.calendar-event-summary').textContent).toBe('Lunch');
    expect(websocket.callServiceWithResponse).toHaveBeenCalledTimes(1);
    snapshot([calendar]);
    await jest.advanceTimersByTimeAsync(20);
    expect(element('.calendar-event-summary').textContent).toBe('Dinner');
    expect(refresh.disabled).toBe(false);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('keeps cached to-dos readable and checks the new list before enabling items', async () => {
    const list = entity('todo.errands', '1', { supported_features: 5 });
    const items = (summary) => ({ 'todo.errands': { items: [{ uid: 'one', summary }] } });
    websocket.callServiceWithResponse.mockResolvedValueOnce(items('Milk'));
    snapshot([list]);
    openDevice(list);
    await jest.advanceTimersByTimeAsync(20);
    expect(element('.todo-item-summary').textContent).toBe('Milk');
    disconnect();
    expect(element('.todo-item-row input').disabled).toBe(true);
    element('.todo-modal .close-btn').click();
    jest.advanceTimersByTime(500);
    openDevice(list);
    await jest.advanceTimersByTimeAsync(20);
    expect(element('.todo-item-summary').textContent).toBe('Milk');
    expect(element('.todo-add-form input').disabled).toBe(true);
    expect(element('.todo-item-row input').disabled).toBe(true);
    expect(websocket.callServiceWithResponse).toHaveBeenCalledTimes(1);
    websocket.callServiceWithResponse.mockResolvedValueOnce(items('Bread'));
    snapshot([list]);
    expect(element('.todo-item-row input').disabled).toBe(true);
    await jest.advanceTimersByTimeAsync(20);
    expect(element('.todo-item-summary').textContent).toBe('Bread');
    expect(element('.todo-item-row input').disabled).toBe(false);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('waits for the new service list before allowing a helper to submit', () => {
    const helper = entity('input_number.level', '2', { min: 0, max: 10, step: 1 });
    snapshot([helper]);
    services({ input_number: { set_value: {} } });
    openDevice(helper);
    const input = element('.helper-controls-modal input');
    input.focus();
    type(input, 7);
    disconnect();
    expect(input.disabled).toBe(true);
    expect(input.value).toBe('2');
    snapshot([{ ...helper, state: '4' }]);
    expect(input.disabled).toBe(true);
    expect(input.value).toBe('4');
    element('.helper-controls-modal form').dispatchEvent(new Event('submit', { cancelable: true }));
    services({});
    expect(input.disabled).toBe(true);
    expect(websocket.callService).not.toHaveBeenCalled();
    services({ input_number: { set_value: {} } });
    expect(input.disabled).toBe(false);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('cancels an open alarm code prompt, including its partial code', async () => {
    const alarm = entity('alarm_control_panel.home', 'armed_home', { code_format: 'number' });
    snapshot([alarm]);
    const pending = ui.requestAlarmCode(alarm);
    const input = element('.alarm-code-modal input');
    type(input, '123');
    disconnect();
    snapshot([alarm]);
    expect(await pending).toBeNull();
    expect(input.value).toBe('');
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('cancels an unlock confirmation before a new connection can inherit it', async () => {
    const lock = entity('lock.back', 'locked', { friendly_name: 'Back door' });
    snapshot([lock]);
    document.body.insertAdjacentHTML(
      'beforeend',
      `
      <div id="confirm-modal" class="modal hidden">
        <h2 id="confirm-title"></h2><div id="confirm-message"></div>
        <button id="confirm-cancel-btn"></button><button id="confirm-ok-btn"></button>
      </div>
    `
    );
    const modal = element('#confirm-modal');
    ui.executeEntityPrimaryAction(lock);
    expect(modal.classList.contains('hidden')).toBe(false);
    disconnect();
    await jest.advanceTimersByTimeAsync(500);
    expect(modal.classList.contains('hidden')).toBe(true);
    ui.executeHotkeyAction(lock, 'unlock');
    expect(modal.classList.contains('hidden')).toBe(true);
    snapshot([lock]);
    element('#confirm-ok-btn').click();
    await jest.advanceTimersByTimeAsync(20);
    expect(websocket.callService).not.toHaveBeenCalled();
    modal.remove();
  });

  it('waits for current script fields before deciding whether a click can run directly', () => {
    const script = entity('script.announce', 'off', { friendly_name: 'Announce' });
    snapshot([script]);
    services({ script: { announce: { fields: {} } } });
    disconnect();
    snapshot([script]);
    ui.executeEntityPrimaryAction(script);
    expect(websocket.callService).not.toHaveBeenCalled();
    const fields = { message: { name: 'Message', required: true, selector: { text: {} } } };
    services({ script: { announce: { fields } } });
    ui.executeEntityPrimaryAction(script);
    expect(element('#script-field-0').disabled).toBe(false);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('keeps script input visible and does not run it against changed fields', () => {
    const script = entity('script.announce', 'off', { friendly_name: 'Announce' });
    const fields = { message: { name: 'Message', required: true, selector: { text: {} } } };
    snapshot([script]);
    services({ script: { announce: { fields } } });
    ui.executeEntityPrimaryAction(script);
    const input = element('#script-field-0');
    type(input, 'Dinner');
    disconnect();
    expect(input.disabled).toBe(true);
    expect(input.value).toBe('Dinner');
    const run = element('.script-fields-modal button[type="submit"]');
    expect(run.disabled).toBe(true);
    snapshot([script]);
    expect(run.disabled).toBe(true);
    services({ script: { announce: { fields: { other: fields.message } } } });
    expect(run.disabled).toBe(true);
    element('.script-fields-modal form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(websocket.callService).not.toHaveBeenCalled();
  });
});

describe('command palette during an outage', () => {
  it('keeps search focus and Escape in the palette when a fresh device snapshot rebuilds the dialog behind it', () => {
    openDevice(lamp());
    palette.openCommandPalette();
    jest.advanceTimersByTime(20);
    const input = element('.command-palette-input');
    search('Desk lamp');
    disconnect();
    expect(document.activeElement).toBe(input);
    snapshot([lamp(undefined, { supported_color_modes: ['onoff'], brightness: undefined })]);
    jest.advanceTimersByTime(20);
    expect(element('#brightness-slider')).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Desk lamp');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    jest.advanceTimersByTime(500);
    expect(element('.command-palette-overlay').getAttribute('aria-hidden')).toBe('true');
    expect(element('.brightness-modal')).not.toBeNull();
    expect(document.activeElement).toBe(element('.brightness-modal h2'));
  });

  it('blocks Enter on an action-only entity and keeps Retry and Close on the keyboard path', () => {
    const button = entity('button.restart', 'unknown', { friendly_name: 'Restart server' });
    snapshot([button]);
    disconnect();
    const retry = jest.fn();
    setDeviceRetry({ label: 'Retry', onClick: retry });
    palette.openCommandPalette();
    search('Restart server');
    const input = element('.command-palette-input');
    enter(input);
    expect(element('.command-palette-overlay').getAttribute('aria-hidden')).toBe('false');
    expect(element('.command-palette-hint').textContent).toContain("Changes can't be sent");
    input.focus();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );
    const retryButton = element('.command-palette-panel .device-offline-retry');
    expect(document.activeElement).toBe(retryButton);
    retryButton.click();
    expect(retry).toHaveBeenCalledTimes(1);
    snapshot([button]);
    expect(document.activeElement).toBe(input);
    expect(element('.command-palette-close').disabled).toBe(false);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('removes writes from an open search, ignores stale clicks and keeps local commands', () => {
    const local = jest.fn();
    palette.setAppCommandsProvider(() => [
      { id: 'settings', label: 'Open Settings', run: local },
      { id: 'ask-assist', label: 'Ask Assist', requiresConnection: true, run: jest.fn() },
    ]);
    palette.openCommandPalette();
    search('Desk lamp');
    const input = element('.command-palette-input');
    const command = all('.command-palette-result').find((row) =>
      row.textContent.includes('Turn off Desk lamp')
    );
    expect(command).toBeDefined();
    disconnect();
    expect(input.value).toBe('Desk lamp');
    expect(element('.command-palette-panel .device-offline-note').textContent).toContain(
      offlineLabel
    );
    expect(resultNames()).toEqual(['Desk lamp']);
    command.click();
    expect(websocket.callService).not.toHaveBeenCalled();
    search('> turn off desk lamp');
    enter(input);
    expect(resultNames()).toEqual([]);
    expect(websocket.runAssistCommand).not.toHaveBeenCalled();
    search('');
    expect(resultNames()).toContain('Switch to Kitchen');
    expect(resultNames()).not.toContain('Ask Assist');
    search('Open Settings');
    enter(input);
    expect(local).toHaveBeenCalledTimes(1);
  });

  it('opens offline, lets a device be inspected without writing and restores only fresh commands', () => {
    disconnect();
    palette.openCommandPalette();
    search('Desk lamp');
    expect(resultNames()).toEqual(['Desk lamp']);
    enter(element('.command-palette-input'));
    expect(element('.brightness-modal .device-offline-note')).not.toBeNull();
    expect(element('#brightness-slider').disabled).toBe(true);
    palette.openCommandPalette();
    search('Desk lamp');
    const off = { ...lamp(), state: 'off' };
    snapshot([off]);
    expect(resultNames()).toEqual(['Desk lamp']);
    services(lightServices);
    expect(resultNames()).toEqual(['Desk lamp', 'Turn on Desk lamp']);
    expect(element('.command-palette-panel .device-offline-note')).toBeNull();
    expect(element('#brightness-slider').value).toBe('0');
    expect(websocket.callService).not.toHaveBeenCalled();
    element('.command-palette-close').click();
    expect(element('.command-palette-overlay').getAttribute('aria-hidden')).toBe('true');
  });

  it('does not select a different lamp or replay a command when the session returns', () => {
    const second = { ...lamp(), entity_id: 'light.other' };
    snapshot([lamp(), second]);
    palette.openCommandPalette();
    search('Turn off Desk lamp');
    const input = element('.command-palette-input');
    const selected = () => element('.command-palette-result[aria-selected="true"]');
    expect(selected().getAttribute('aria-label')).toContain('light.lamp');
    disconnect();
    expect(resultNames()).toEqual([]);
    snapshot([lamp(), second], ['light.lamp']);
    services(lightServices);
    expect(resultNames()).toEqual(['Turn off Desk lamp']);
    expect(element('.command-palette-result-detail').textContent).toBe('light.other');
    expect(selected()).toBeNull();
    enter(input);
    expect(websocket.callService).not.toHaveBeenCalled();
    state.setEntityState(lamp(102));
    deviceReported('light.lamp');
    expect(resultNames()).toHaveLength(2);
    expect(selected()).toBeNull();
    enter(input);
    expect(websocket.callService).not.toHaveBeenCalled();
  });

  it('includes last-known status in the accessible name when a duplicate needs an explicit label', () => {
    const second = { ...lamp(), entity_id: 'light.other' };
    disconnect();
    services(lightServices);
    snapshot([lamp(), second], ['light.lamp']);
    palette.openCommandPalette();
    search('Desk lamp');
    const stale = element('.command-palette-last-known').closest('[role="option"]');
    expect(stale.hasAttribute('aria-label')).toBe(false);
    expect(stale.textContent).toContain(`Desk lamp light.lamp ${offlineLabel}`);
    const live = all('.command-palette-result').find((row) =>
      row.textContent.includes('Desk lamp light.other')
    );
    expect(live.textContent).not.toContain(offlineLabel);
    deviceReported('light.lamp');
    expect(element('.command-palette-last-known')).toBeNull();
    expect(resultNames().filter((name) => name === 'Turn off Desk lamp')).toHaveLength(2);
  });

  it('keeps carried-over favorites read-only until the first real report for that entity', () => {
    openDevice(lamp());
    palette.openCommandPalette();
    search('Desk lamp');
    disconnect();
    services(lightServices);
    snapshot([lamp()], ['light.lamp']);
    expect(element('#brightness-slider').disabled).toBe(true);
    expect(element('.command-palette-last-known').textContent).toBe(offlineLabel);
    expect(resultNames()).toEqual(['Desk lamp']);
    deviceReported('light.other');
    expect(element('#turn-off-btn').disabled).toBe(true);
    state.setEntityState(lamp(51));
    deviceReported('light.lamp');
    expect(element('#brightness-slider').value).toBe('20');
    expect(element('#turn-off-btn').disabled).toBe(false);
    expect(element('.command-palette-last-known')).toBeNull();
    expect(resultNames()).toEqual(['Desk lamp', 'Turn off Desk lamp']);
    expect(websocket.callService).not.toHaveBeenCalled();
  });
});

describe('connection errors from device actions', () => {
  it('restores a tile on disconnect and keeps the sent toggle failure distinct after retry', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const grid = element('#quick-controls');
    grid.innerHTML = '<div class="control-item" data-entity-id="light.lamp"></div>';
    const reading = () => element('#quick-controls .control-state').textContent;
    try {
      ui.updateEntityInUI(lamp());
      expect(reading()).toBe('80%');
      websocket.callService.mockRejectedValueOnce(new Error('WebSocket connection closed'));
      const sent = ui.runEntityAction(lamp(), 'toggle');
      expect(reading()).toBe('Off');
      disconnect();
      expect(reading()).toBe('80%');
      await expect(sent).resolves.toMatchObject({ ok: false, sent: true });
      expect(element('.toast-message').textContent).toMatch(/^Failed to control Desk lamp/);
      snapshot([lamp(107)]);
      ui.updateEntityInUI(lamp(107));
      await jest.advanceTimersByTimeAsync(500);
      expect(reading()).toBe('42%');
      expect(all('.toast-message')).toHaveLength(1);
      expect(element('.toast-message').textContent).toMatch(/^Previous attempt · .*Desk lamp/);
      expect(websocket.callService).toHaveBeenCalledTimes(1);
    } finally {
      grid.replaceChildren();
    }
  });

  it('keeps a failed palette command as a past attempt without running it again', async () => {
    websocket.callService.mockRejectedValueOnce(new Error('WebSocket connection closed'));
    palette.openCommandPalette();
    search('Turn off Desk lamp');
    enter(element('.command-palette-input'));
    disconnect();
    await jest.advanceTimersByTimeAsync(20);
    const failure = element('.toast-message');
    expect(failure.textContent).toMatch(/^Could not run command/);
    snapshot([lamp(102)]);
    services(lightServices);
    await jest.advanceTimersByTimeAsync(500);
    expect(failure.textContent).toMatch(/^Previous attempt · Could not run command/);
    expect(websocket.callService).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a delayed volume failure from the next drag on the new connection', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    let reject;
    websocket.callService.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      })
    );
    const player = entity('media_player.room', 'playing', {
      friendly_name: 'Speaker',
      supported_features: 4,
      volume_level: 0.5,
    });
    snapshot([player]);
    openDevice(player);
    const slider = element('#media-volume-slider');
    type(slider, 25);
    jest.advanceTimersByTime(200);
    disconnect();
    snapshot([player]);
    type(slider, 70);
    reject(new Error('WebSocket connection closed'));
    await jest.advanceTimersByTimeAsync(20);
    expect(element('.toast-message').textContent).toMatch(/^Previous attempt · .*Speaker/);
    expect(slider.value).toBe('70');
    await jest.advanceTimersByTimeAsync(200);
    expect(websocket.callService).toHaveBeenCalledTimes(2);
    expect(websocket.callService).toHaveBeenLastCalledWith('media_player', 'volume_set', {
      entity_id: player.entity_id,
      volume_level: 0.7,
    });
  });

  it('marks a late failure as a past attempt without rolling back the new reading', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    let reject;
    websocket.callService.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      })
    );
    openDevice(lamp());
    element('[data-preset="25"]').click();
    jest.advanceTimersByTime(150);
    disconnect();
    snapshot([lamp(102)]);
    state.setEntityState(lamp(51));
    expect(element('#brightness-slider').value).toBe('20');
    reject(new Error('WebSocket connection closed'));
    await jest.advanceTimersByTimeAsync(20);
    expect(element('.toast-message').textContent).toMatch(/^Previous attempt · .*Desk lamp/);
    expect(element('#brightness-slider').value).toBe('20');
    expect(websocket.callService).toHaveBeenCalledTimes(1);
  });

  it('retains the original failure and its dismiss button, leaving unrelated errors alone', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    websocket.callService.mockRejectedValueOnce(new Error('WebSocket connection closed'));
    openDevice(lamp());
    element('[data-preset="25"]').click();
    jest.advanceTimersByTime(150);
    disconnect();
    await jest.advanceTimersByTimeAsync(20);
    const toast = element('.toast-message');
    const original = toast.textContent;
    expect(original).toContain('Desk lamp');
    dialogs.showToast('Unrelated error', 'error', 4000);
    snapshot([lamp(102)]);
    disconnect();
    snapshot([lamp(102)]);
    expect(toast.textContent).toBe('Previous attempt · ' + original);
    expect(all('.toast-message')[1].textContent).toBe('Unrelated error');
    expect(toast.closest('.toast').querySelector('.toast-close').disabled).toBe(false);
    expect(websocket.callService).toHaveBeenCalledTimes(1);
  });
});
