/**
 * @jest-environment jsdom
 */

const { createMockElectronAPI } = require('../mocks/electron.js');

window.electronAPI = createMockElectronAPI();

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

jest.mock('../../src/websocket.js', () => ({
  callService: jest.fn().mockResolvedValue({}),
  callServiceWithResponse: jest.fn().mockResolvedValue({}),
  request: jest.fn().mockResolvedValue({ result: {} }),
  on: jest.fn(),
  emit: jest.fn(),
}));
const ui = require('../../src/ui.js');
const state = require('../../src/state.js').default;
const websocket = require('../../src/websocket.js');

const openDialogFor = (entity, selector, extra = {}) => {
  state.setStates({ [entity.entity_id]: entity, ...extra });
  ui.openEntityDetailModal(entity);
  jest.advanceTimersByTime(0);
  return document.querySelector(selector);
};

beforeEach(() => {
  state.setConfig({});
  jest.useFakeTimers();
  websocket.callService.mockClear();
});

afterEach(() => {
  document.body.innerHTML = '';
  jest.useRealTimers();
  state.setServices({});
});

const type = (input, value) => {
  input.value = String(value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('cover dialog tilt', () => {
  const blind = (features) => ({
    entity_id: 'cover.venetian',
    state: 'open',
    attributes: {
      friendly_name: 'Venetian',
      current_position: 50,
      current_tilt_position: 30,
      supported_features: features,
    },
  });

  it('shows a tilt slider and buttons for the flags the cover has', () => {
    const modal = openDialogFor(blind(15 | 16 | 32 | 64 | 128), '.cover-modal');
    expect(modal.querySelector('#cover-tilt-slider').value).toBe('30');
    expect(
      [...modal.querySelectorAll('.cover-tilt-actions [data-action]')].map(
        (button) => button.dataset.action
      )
    ).toEqual(['close_cover_tilt', 'stop_cover_tilt', 'open_cover_tilt']);
    // The tilt buttons do not take the position buttons' behaviour.
    expect(
      modal.querySelectorAll('.cover-actions:not(.cover-tilt-actions) [data-action]')
    ).toHaveLength(3);
  });

  it('shows nothing about tilt when the cover has none', () => {
    const modal = openDialogFor(blind(15), '.cover-modal');
    expect(modal.querySelector('.cover-tilt')).toBeNull();
  });

  it('sends the last tilt position after the slider settles', () => {
    const modal = openDialogFor(blind(15 | 128), '.cover-modal');
    const slider = modal.querySelector('#cover-tilt-slider');
    type(slider, 40);
    type(slider, 80);
    expect(modal.querySelector('#cover-tilt-value').textContent).toContain('80');
    jest.advanceTimersByTime(400);
    expect(websocket.callService).toHaveBeenCalledTimes(1);
    expect(websocket.callService).toHaveBeenCalledWith('cover', 'set_cover_tilt_position', {
      entity_id: 'cover.venetian',
      tilt_position: 80,
    });
  });

  it('runs a tilt button as its service', () => {
    const modal = openDialogFor(blind(15 | 16), '.cover-modal');
    modal.querySelector('[data-action="open_cover_tilt"]').click();
    expect(websocket.callService).toHaveBeenCalledWith('cover', 'open_cover_tilt', {
      entity_id: 'cover.venetian',
    });
  });

  it('does not say the cover cannot be moved when only tilt is on offer', () => {
    const modal = openDialogFor(blind(128), '.cover-modal');
    expect(modal.querySelector('.control-capability-note')).toBeNull();
  });
});

describe('climate dialog swing and humidity', () => {
  const thermostat = (features = 1 | 4 | 32) => ({
    entity_id: 'climate.hall',
    state: 'cool',
    attributes: {
      friendly_name: 'Hall',
      min_temp: 16,
      max_temp: 30,
      temperature: 22,
      current_temperature: 23,
      supported_features: features,
      hvac_modes: ['cool', 'off'],
      humidity: 40,
      min_humidity: 30,
      max_humidity: 60,
      swing_modes: ['off', 'vertical'],
      swing_mode: 'off',
    },
  });

  it('shows swing chips and a humidity slider, and sends their changes', () => {
    const modal = openDialogFor(thermostat(), '.climate-modal');
    const chips = [...modal.querySelectorAll('.climate-swing-mode-btn')];
    expect(chips.map((chip) => chip.dataset.mode)).toEqual(['off', 'vertical']);
    expect(chips[0].getAttribute('aria-pressed')).toBe('true');
    chips[1].click();
    expect(chips[1].getAttribute('aria-pressed')).toBe('true');
    expect(websocket.callService).toHaveBeenCalledWith('climate', 'set_swing_mode', {
      entity_id: 'climate.hall',
      swing_mode: 'vertical',
    });
    const slider = modal.querySelector('#climate-humidity-slider');
    expect(slider.min).toBe('30');
    expect(slider.max).toBe('60');
    type(slider, 55);
    jest.advanceTimersByTime(400);
    expect(websocket.callService).toHaveBeenCalledWith('climate', 'set_humidity', {
      entity_id: 'climate.hall',
      humidity: 55,
    });
  });

  it('shows neither when the thermostat does not support them', () => {
    const modal = openDialogFor(thermostat(1), '.climate-modal');
    expect(modal.querySelector('#climate-swing-buttons')).toBeNull();
    expect(modal.querySelector('#climate-humidity-slider')).toBeNull();
  });
});

describe('media dialog sound mode and speaker groups', () => {
  const player = (id, attributes = {}) => ({
    entity_id: `media_player.${id}`,
    state: 'idle',
    attributes: { friendly_name: id, supported_features: 524288 | 65536 | 4, ...attributes },
  });
  const den = player('den', {
    sound_mode_list: ['Movie', 'Music'],
    sound_mode: 'Movie',
    group_members: ['media_player.den', 'media_player.kitchen'],
  });
  const world = {
    'media_player.kitchen': player('kitchen'),
    'media_player.bath': player('bath'),
    'media_player.tv': player('tv', { supported_features: 4 }),
    'media_player.off': { ...player('off'), state: 'unavailable' },
  };

  it('selects a sound mode', () => {
    const modal = openDialogFor(den, '.media-modal', world);
    const select = modal.querySelector('#media-sound-mode-select');
    expect(select.value).toBe('Movie');
    select.value = 'Music';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(websocket.callService).toHaveBeenCalledWith('media_player', 'select_sound_mode', {
      entity_id: 'media_player.den',
      sound_mode: 'Music',
    });
  });

  it('lists only available players that can group, with the current members checked', () => {
    const modal = openDialogFor(den, '.media-modal', world);
    const boxes = [...modal.querySelectorAll('.media-group-option input')];
    expect(boxes.map((box) => [box.dataset.entityId, box.checked])).toEqual([
      ['media_player.bath', false],
      ['media_player.kitchen', true],
    ]);
    expect(modal.querySelector('#media-group-unjoin').disabled).toBe(false);
  });

  it('joins the checked players and leaves the group', () => {
    const modal = openDialogFor(den, '.media-modal', world);
    const [bath, kitchen] = [...modal.querySelectorAll('.media-group-option input')];
    bath.checked = true;
    bath.dispatchEvent(new Event('change', { bubbles: true }));
    kitchen.checked = false;
    kitchen.dispatchEvent(new Event('change', { bubbles: true }));
    modal.querySelector('#media-group-join').click();
    expect(websocket.callService).toHaveBeenCalledWith('media_player', 'join', {
      entity_id: 'media_player.den',
      group_members: ['media_player.bath'],
    });
    modal.querySelector('#media-group-unjoin').click();
    expect(websocket.callService).toHaveBeenCalledWith('media_player', 'unjoin', {
      entity_id: 'media_player.den',
    });
  });

  it('shows neither section for a player that offers neither', () => {
    const modal = openDialogFor(player('plain', { supported_features: 4 }), '.media-modal', world);
    expect(modal.querySelector('#media-sound-mode-select')).toBeNull();
    expect(modal.querySelector('.media-group-control')).toBeNull();
  });
});

describe('light group members', () => {
  const lamp = (id, on, brightness) => ({
    entity_id: `light.${id}`,
    state: on ? 'on' : 'off',
    attributes: { friendly_name: id, brightness, supported_color_modes: ['brightness'] },
  });
  const group = {
    entity_id: 'light.lounge',
    state: 'on',
    attributes: {
      friendly_name: 'Lounge',
      brightness: 128,
      supported_color_modes: ['brightness'],
      entity_id: ['light.left', 'light.right', 'light.gone', 'switch.not_a_light', 'light.lounge'],
    },
  };
  const world = { 'light.left': lamp('left', true, 255), 'light.right': lamp('right', false) };

  it('lists the members Home Assistant knows, each with its own state', () => {
    const modal = openDialogFor(group, '.brightness-modal', world);
    const rows = [...modal.querySelectorAll('.light-group-member')];
    expect(rows.map((row) => row.dataset.entityId)).toEqual(['light.left', 'light.right']);
    expect(rows[0].querySelector('.light-group-toggle').textContent).toBe('On');
    expect(rows[0].querySelector('.light-group-slider').value).toBe('100');
    expect(rows[1].querySelector('.light-group-toggle').textContent).toBe('Off');
  });

  it('switches one member without touching the group', () => {
    const modal = openDialogFor(group, '.brightness-modal', world);
    modal.querySelector('[data-entity-id="light.right"] .light-group-toggle').click();
    expect(websocket.callService).toHaveBeenCalledWith('light', 'turn_on', {
      entity_id: 'light.right',
    });
  });

  it('dims one member', () => {
    const modal = openDialogFor(group, '.brightness-modal', world);
    type(modal.querySelector('[data-entity-id="light.left"] .light-group-slider'), 40);
    jest.advanceTimersByTime(400);
    expect(websocket.callService).toHaveBeenCalledWith('light', 'turn_on', {
      entity_id: 'light.left',
      brightness_pct: 40,
    });
  });

  it('follows a member that changes while it is open', () => {
    const modal = openDialogFor(group, '.brightness-modal', world);
    state.setEntityState(lamp('right', true, 128));
    const row = modal.querySelector('[data-entity-id="light.right"]');
    expect(row.querySelector('.light-group-toggle').textContent).toBe('On');
  });

  it('has no members section for a single light', () => {
    const single = { ...group, attributes: { ...group.attributes, entity_id: undefined } };
    expect(
      openDialogFor(single, '.brightness-modal', world).querySelector('.light-group-members')
    ).toBeNull();
  });
});

describe('text and date helper dialogs', () => {
  it('draws a password-mode text hidden, with its bounds, and sets it', () => {
    state.setServices({ input_text: { set_value: {} } });
    const entity = {
      entity_id: 'input_text.pin',
      state: 'abcd',
      attributes: { friendly_name: 'Pin', min: 2, max: 6, mode: 'password', pattern: '[a-z]+' },
    };
    const modal = openDialogFor(entity, '.helper-controls-modal');
    const input = modal.querySelector('input');
    expect(input.type).toBe('password');
    expect(input.value).toBe('abcd');
    expect(input.getAttribute('minlength')).toBe('2');
    expect(input.getAttribute('maxlength')).toBe('6');
    expect(input.getAttribute('pattern')).toBe('[a-z]+');
    input.value = 'wxyz';
    modal.querySelector('[data-service="set_value"]').click();
    expect(websocket.callService).toHaveBeenCalledWith('input_text', 'set_value', {
      entity_id: 'input_text.pin',
      value: 'wxyz',
    });
  });

  it('draws an input_datetime with a date and a time field', () => {
    state.setServices({ input_datetime: { set_datetime: {} } });
    const entity = {
      entity_id: 'input_datetime.alarm',
      state: '2026-12-24 08:30:00',
      attributes: { friendly_name: 'Alarm', has_date: true, has_time: true },
    };
    const modal = openDialogFor(entity, '.helper-controls-modal');
    const [date, time] = modal.querySelectorAll('input');
    expect([date.type, date.value, time.type, time.value]).toEqual([
      'date',
      '2026-12-24',
      'time',
      '08:30:00',
    ]);
    time.value = '09:15:00';
    modal.querySelector('[data-service="set_datetime"]').click();
    expect(websocket.callService).toHaveBeenCalledWith('input_datetime', 'set_datetime', {
      entity_id: 'input_datetime.alarm',
      date: '2026-12-24',
      time: '09:15:00',
    });
  });

  it('draws a time entity with one time field', () => {
    state.setServices({ time: { set_value: {} } });
    const entity = {
      entity_id: 'time.wake',
      state: '06:45:00',
      attributes: { friendly_name: 'Wake' },
    };
    const modal = openDialogFor(entity, '.helper-controls-modal');
    expect(modal.querySelectorAll('input')).toHaveLength(1);
    expect(modal.querySelector('input').type).toBe('time');
  });
});

describe('a script click', () => {
  const script = {
    entity_id: 'script.announce',
    state: 'off',
    attributes: { friendly_name: 'Announce' },
  };
  const click = () => {
    state.setStates({ [script.entity_id]: script });
    ui.executeEntityPrimaryAction(script);
    jest.advanceTimersByTime(0);
  };

  it('runs at once when the script has no fields', () => {
    state.setServices({ script: { announce: { fields: {} } } });
    click();
    expect(document.querySelector('.script-fields-modal')).toBeNull();
    expect(websocket.callService).toHaveBeenCalledWith('script', 'turn_on', {
      entity_id: 'script.announce',
    });
  });

  it('asks for the fields first when it has some, and runs with them', async () => {
    state.setServices({
      script: {
        announce: {
          fields: {
            message: { name: 'Message', required: true, selector: { text: {} } },
            repeat: { name: 'Repeat', selector: { number: { min: 1, max: 3 } } },
            urgent: { name: 'Urgent', selector: { boolean: {} } },
          },
        },
      },
    });
    click();
    expect(websocket.callService).not.toHaveBeenCalled();
    const modal = document.querySelector('.script-fields-modal');
    const form = modal.querySelector('form');
    // A required field left empty stops the run and says so.
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(websocket.callService).not.toHaveBeenCalled();
    expect(modal.querySelector('#script-field-0-error').hidden).toBe(false);
    modal.querySelector('#script-field-0').value = 'Dinner';
    modal.querySelector('#script-field-1').value = '2';
    modal.querySelector('#script-field-2').checked = true;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    expect(websocket.callService).toHaveBeenCalledWith('script', 'announce', {
      message: 'Dinner',
      repeat: 2,
      urgent: true,
    });
  });
});
