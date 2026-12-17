/**
 * @jest-environment node
 */

const { createEntityActions, describeEntity } = require('../../src/entity-actions.cjs');
const { getClimateControlCapabilities } = require('../../src/climate-controls.cjs');
const {
  getHelperActions,
  getHelperServiceData,
  getHelperFieldKind,
  getHelperDateTimeParts,
} = require('../../src/helper-controls.js');
const {
  getScriptFields,
  getFieldInitialValue,
  buildScriptFieldData,
} = require('../../src/script-fields.js');

const entity = (entityId, state, attributes = {}) => ({ entity_id: entityId, state, attributes });

// Runs an action against a one-entity world and returns the service call it made, or null.
async function callOf(subject, action, value) {
  const callService = jest.fn(async () => ({}));
  const actions = createEntityActions({ callService, getEntity: () => subject });
  const promise = actions.run(subject, action, value);
  jest.useFakeTimers();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  const outcome = await promise;
  return { outcome, call: callService.mock.calls[0] || null };
}

describe('cover tilt', () => {
  const cover = (features, extra = {}) =>
    entity('cover.blind', 'open', { supported_features: features, ...extra });

  it('reads the tilt flags and nothing else into the tilt capabilities', () => {
    expect(describeEntity(cover(15)).capabilities).toMatchObject({
      canOpenTilt: false,
      canCloseTilt: false,
      canStopTilt: false,
      canSetTiltPosition: false,
    });
    expect(describeEntity(cover(16 | 32 | 64 | 128)).capabilities).toMatchObject({
      canOpenTilt: true,
      canCloseTilt: true,
      canStopTilt: true,
      canSetTiltPosition: true,
    });
    expect(describeEntity(cover(128)).capabilities).toMatchObject({
      canSetTiltPosition: true,
      canOpenTilt: false,
    });
  });

  it('does not offer tilt to a cover that publishes no flags', () => {
    expect(
      describeEntity(entity('cover.old', 'open', { current_tilt_position: 20 })).capabilities
    ).toMatchObject({ canSetTiltPosition: false, canOpenTilt: false });
  });

  it.each([
    ['open_tilt', 16, undefined, 'open_cover_tilt', {}],
    ['close_tilt', 32, undefined, 'close_cover_tilt', {}],
    ['stop_tilt', 64, undefined, 'stop_cover_tilt', {}],
    ['tilt_position', 128, 40.4, 'set_cover_tilt_position', { tilt_position: 40 }],
    ['tilt_position', 128, 250, 'set_cover_tilt_position', { tilt_position: 100 }],
    ['tilt_position', 128, -5, 'set_cover_tilt_position', { tilt_position: 0 }],
  ])('%s calls %s when the flag is set', async (action, flag, value, service, data) => {
    const { outcome, call } = await callOf(cover(flag), action, value);
    expect(outcome).toMatchObject({ ok: true, sent: true });
    expect(call).toEqual(['cover', service, { entity_id: 'cover.blind', ...data }]);
  });

  it.each([
    ['open_tilt', 15],
    ['close_tilt', 15],
    ['stop_tilt', 15],
    ['tilt_position', 15],
    ['open_tilt', 32],
  ])('%s calls nothing without its flag (features %i)', async (action, features) => {
    const { outcome, call } = await callOf(cover(features), action, 50);
    expect(outcome).toMatchObject({ ok: false, sent: false });
    expect(call).toBeNull();
  });

  it('rejects a tilt position that is not a number', async () => {
    const { call } = await callOf(cover(128), 'tilt_position', 'wide');
    expect(call).toBeNull();
  });

  it('sends only the last of a run of tilt positions', async () => {
    jest.useFakeTimers();
    const subject = cover(128);
    const callService = jest.fn(async () => ({}));
    const actions = createEntityActions({ callService, getEntity: () => subject });
    const first = actions.run(subject, 'tilt_position', 10);
    const second = actions.run(subject, 'tilt_position', 70);
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    expect(await first).toMatchObject({ superseded: true, sent: false });
    expect(await second).toMatchObject({ ok: true, sent: true });
    expect(callService).toHaveBeenCalledTimes(1);
    expect(callService.mock.calls[0][2]).toMatchObject({ tilt_position: 70 });
  });

  it('a tilt button drops a tilt position that has not been sent', async () => {
    jest.useFakeTimers();
    const subject = cover(128 | 16);
    const callService = jest.fn(async () => ({}));
    const actions = createEntityActions({ callService, getEntity: () => subject });
    const slid = actions.run(subject, 'tilt_position', 10);
    const opened = actions.run(subject, 'open_tilt');
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    expect(await slid).toMatchObject({ superseded: true });
    await opened;
    expect(callService.mock.calls.map((call) => call[1])).toEqual(['open_cover_tilt']);
  });
});

describe('media player sound mode and grouping', () => {
  const player = (features, extra = {}) =>
    entity('media_player.den', 'on', {
      supported_features: features,
      sound_mode_list: ['Movie', 'Music', ''],
      sound_mode: 'Movie',
      group_members: ['media_player.den', 'media_player.kitchen'],
      ...extra,
    });

  it('reads the sound mode and grouping flags', () => {
    expect(describeEntity(player(65536 | 524288)).capabilities).toMatchObject({
      canSelectSoundMode: true,
      soundModeList: ['Movie', 'Music'],
      canGroup: true,
      groupMembers: ['media_player.den', 'media_player.kitchen'],
    });
    expect(describeEntity(player(0)).capabilities).toMatchObject({
      canSelectSoundMode: false,
      canGroup: false,
    });
  });

  it('needs sound modes to choose from, as well as the flag', () => {
    expect(
      describeEntity(player(65536, { sound_mode_list: undefined })).capabilities.canSelectSoundMode
    ).toBe(false);
  });

  it('selects a listed sound mode', async () => {
    const { call } = await callOf(player(65536), 'select_sound_mode', 'Music');
    expect(call).toEqual([
      'media_player',
      'select_sound_mode',
      { entity_id: 'media_player.den', sound_mode: 'Music' },
    ]);
  });

  it.each([
    ['a mode the player does not list', 65536, 'Karaoke'],
    ['no flag', 0, 'Music'],
    ['a blank mode', 65536, ''],
  ])('does not select a sound mode with %s', async (_label, features, value) => {
    const { call } = await callOf(player(features), 'select_sound_mode', value);
    expect(call).toBeNull();
  });

  it('joins other media players, never itself, duplicates or other domains', async () => {
    const { call } = await callOf(player(524288), 'join', [
      'media_player.kitchen',
      'media_player.den',
      'media_player.kitchen',
      'light.desk',
      42,
      'media_player.bath',
    ]);
    expect(call).toEqual([
      'media_player',
      'join',
      {
        entity_id: 'media_player.den',
        group_members: ['media_player.kitchen', 'media_player.bath'],
      },
    ]);
  });

  it.each([
    ['an empty list', 524288, []],
    ['only itself', 524288, ['media_player.den']],
    ['a value that is not a list', 524288, 'media_player.kitchen'],
    ['a player that cannot group', 0, ['media_player.kitchen']],
  ])('does not join with %s', async (_label, features, value) => {
    const { call } = await callOf(player(features), 'join', value);
    expect(call).toBeNull();
  });

  it('leaves a group', async () => {
    const { call } = await callOf(player(524288), 'unjoin');
    expect(call).toEqual(['media_player', 'unjoin', { entity_id: 'media_player.den' }]);
    expect((await callOf(player(0), 'unjoin')).call).toBeNull();
  });
});

describe('climate swing mode and target humidity', () => {
  const thermostat = (attributes = {}) =>
    entity('climate.hall', 'cool', {
      min_temp: 16,
      max_temp: 30,
      temperature: 22,
      supported_features: 1 | 4 | 32,
      humidity: 45,
      min_humidity: 30,
      max_humidity: 70,
      swing_modes: ['off', 'vertical', 'both'],
      swing_mode: 'off',
      ...attributes,
    });

  it('reads humidity and swing from the thermostat', () => {
    expect(getClimateControlCapabilities(thermostat())).toMatchObject({
      canSetHumidity: true,
      targetHumidity: 45,
      minHumidity: 30,
      maxHumidity: 70,
      canSetSwingMode: true,
      swingModes: ['off', 'vertical', 'both'],
      swingMode: 'off',
    });
  });

  it('follows the feature flags when the thermostat publishes them', () => {
    expect(getClimateControlCapabilities(thermostat({ supported_features: 1 }))).toMatchObject({
      canSetHumidity: false,
      canSetSwingMode: false,
    });
  });

  it('needs a humidity reading and sensible bounds, and swing modes to pick from', () => {
    expect(getClimateControlCapabilities(thermostat({ humidity: null })).canSetHumidity).toBe(
      false
    );
    expect(
      getClimateControlCapabilities(thermostat({ min_humidity: 80, max_humidity: 20 }))
        .canSetHumidity
    ).toBe(false);
    expect(getClimateControlCapabilities(thermostat({ swing_modes: [] })).canSetSwingMode).toBe(
      false
    );
  });

  it('defaults the humidity bounds to 0 and 100', () => {
    const capabilities = getClimateControlCapabilities(
      thermostat({ min_humidity: undefined, max_humidity: undefined })
    );
    expect(capabilities).toMatchObject({ minHumidity: 0, maxHumidity: 100, canSetHumidity: true });
  });

  it('is shown through describeEntity', () => {
    expect(describeEntity(thermostat()).capabilities).toMatchObject({
      canSetHumidity: true,
      canSetSwingMode: true,
      swingModes: ['off', 'vertical', 'both'],
    });
  });

  it.each([
    [45.4, 45],
    [5, 30],
    [99, 70],
  ])('sets humidity %p within the bounds as %p', async (value, sent) => {
    const { call } = await callOf(thermostat(), 'humidity', value);
    expect(call).toEqual([
      'climate',
      'set_humidity',
      { entity_id: 'climate.hall', humidity: sent },
    ]);
  });

  it('does not set humidity that is not a number, or on a thermostat that cannot', async () => {
    expect((await callOf(thermostat(), 'humidity', 'damp')).call).toBeNull();
    expect((await callOf(thermostat({ supported_features: 1 }), 'humidity', 50)).call).toBeNull();
  });

  it('sets a listed swing mode only', async () => {
    const { call } = await callOf(thermostat(), 'swing_mode', 'vertical');
    expect(call).toEqual([
      'climate',
      'set_swing_mode',
      { entity_id: 'climate.hall', swing_mode: 'vertical' },
    ]);
    expect((await callOf(thermostat(), 'swing_mode', 'sideways')).call).toBeNull();
    expect(
      (await callOf(thermostat({ supported_features: 1 }), 'swing_mode', 'off')).call
    ).toBeNull();
  });
});

describe('text, date and time entities', () => {
  it.each([
    ['text.note', 'dialog'],
    ['input_text.note', 'dialog'],
    ['input_datetime.alarm', 'dialog'],
    ['date.birthday', 'dialog'],
    ['time.wake', 'dialog'],
  ])('%s opens a dialog on click', (entityId, click) => {
    expect(describeEntity(entity(entityId, 'x')).click).toBe(click);
  });

  it('sets text, including an empty string, within its length bounds', async () => {
    const note = entity('input_text.note', 'hi', { min: 0, max: 5 });
    expect((await callOf(note, 'set_value', 'hello')).call).toEqual([
      'input_text',
      'set_value',
      { entity_id: 'input_text.note', value: 'hello' },
    ]);
    expect((await callOf(note, 'set_value', '')).call).toEqual([
      'input_text',
      'set_value',
      { entity_id: 'input_text.note', value: '' },
    ]);
    expect((await callOf(note, 'set_value', 'too long')).call).toBeNull();
    expect((await callOf(note, 'set_value', 12)).call).toBeNull();
    expect(
      (await callOf(entity('text.note', 'hi', { min: 3 }), 'set_value', 'ab')).call
    ).toBeNull();
  });

  it('sets a date and a time with the part each takes', async () => {
    expect((await callOf(entity('date.d', '2026-01-01'), 'set_value', '2026-12-24')).call).toEqual([
      'date',
      'set_value',
      { entity_id: 'date.d', date: '2026-12-24' },
    ]);
    expect((await callOf(entity('time.t', '07:00:00'), 'set_value', '06:30')).call).toEqual([
      'time',
      'set_value',
      { entity_id: 'time.t', time: '06:30' },
    ]);
    expect((await callOf(entity('date.d', '2026-01-01'), 'set_value', 'tomorrow')).call).toBeNull();
    expect((await callOf(entity('time.t', '07:00:00'), 'set_value', '7am')).call).toBeNull();
  });

  it('sets an input_datetime with the parts it holds', async () => {
    const both = entity('input_datetime.alarm', '', { has_date: true, has_time: true });
    expect(
      (await callOf(both, 'set_datetime', { date: '2026-12-24', time: '08:00:00' })).call
    ).toEqual([
      'input_datetime',
      'set_datetime',
      { entity_id: 'input_datetime.alarm', date: '2026-12-24', time: '08:00:00' },
    ]);
    expect((await callOf(both, 'set_datetime', { date: '2026-12-24' })).call).toBeNull();
    const timeOnly = entity('input_datetime.wake', '', { has_date: false, has_time: true });
    expect((await callOf(timeOnly, 'set_datetime', { time: '06:00:00' })).call).toEqual([
      'input_datetime',
      'set_datetime',
      { entity_id: 'input_datetime.wake', time: '06:00:00' },
    ]);
    expect((await callOf(timeOnly, 'set_datetime', 'soon')).call).toBeNull();
  });
});

describe('helper dialogs for text and date and time', () => {
  const services = {
    input_text: { set_value: {} },
    text: { set_value: {} },
    date: { set_value: {} },
    time: { set_value: {} },
    input_datetime: { set_datetime: {} },
  };

  it('offers the service each helper takes, and only when the server has it', () => {
    for (const [id, service] of [
      ['input_text.a', 'set_value'],
      ['text.a', 'set_value'],
      ['date.a', 'set_value'],
      ['time.a', 'set_value'],
      ['input_datetime.a', 'set_datetime'],
    ]) {
      expect(getHelperActions({ entity_id: id, attributes: {} }, services)).toEqual([
        { service, label: 'Apply' },
      ]);
      expect(getHelperActions({ entity_id: id, attributes: {} }, {})).toEqual([]);
    }
  });

  it('names the field each helper is drawn with', () => {
    const kind = (entity_id, attributes = {}) => getHelperFieldKind({ entity_id, attributes });
    expect(kind('input_text.a')).toBe('text');
    expect(kind('text.a')).toBe('text');
    expect(kind('date.a')).toBe('date');
    expect(kind('time.a')).toBe('time');
    expect(kind('number.a')).toBe('number');
    expect(kind('select.a')).toBe('select');
    expect(kind('vacuum.a')).toBeNull();
    expect(kind('input_datetime.a', { has_date: true, has_time: true })).toBe('datetime');
    expect(kind('input_datetime.a', { has_date: true, has_time: false })).toBe('date');
    expect(kind('input_datetime.a', { has_date: false, has_time: true })).toBe('time');
  });

  it('checks text against its length bounds and pattern', () => {
    const subject = {
      entity_id: 'input_text.code',
      attributes: { min: 2, max: 4, pattern: '[A-Z]+' },
    };
    expect(getHelperServiceData(subject, 'ABC')).toEqual({
      entity_id: 'input_text.code',
      value: 'ABC',
    });
    expect(getHelperServiceData(subject, 'A')).toBeNull();
    expect(getHelperServiceData(subject, 'ABCDE')).toBeNull();
    // The pattern must match the whole value, not a piece of it.
    expect(getHelperServiceData(subject, 'AB1')).toBeNull();
    expect(getHelperServiceData(subject, 7)).toBeNull();
  });

  it('allows an empty text when no minimum asks for more, and ignores an unreadable pattern', () => {
    expect(
      getHelperServiceData({ entity_id: 'text.a', attributes: { min: 0, max: 100 } }, '')
    ).toEqual({ entity_id: 'text.a', value: '' });
    expect(
      getHelperServiceData({ entity_id: 'text.a', attributes: { pattern: '([' } }, 'ok')
    ).toEqual({ entity_id: 'text.a', value: 'ok' });
  });

  it('builds date, time and datetime service data', () => {
    expect(getHelperServiceData({ entity_id: 'date.a', attributes: {} }, '2026-02-03')).toEqual({
      entity_id: 'date.a',
      date: '2026-02-03',
    });
    expect(getHelperServiceData({ entity_id: 'date.a', attributes: {} }, '')).toBeNull();
    expect(getHelperServiceData({ entity_id: 'time.a', attributes: {} }, '07:05')).toEqual({
      entity_id: 'time.a',
      time: '07:05',
    });
    expect(getHelperServiceData({ entity_id: 'time.a', attributes: {} }, '25')).toBeNull();
    const both = { entity_id: 'input_datetime.a', attributes: { has_date: true, has_time: true } };
    expect(getHelperServiceData(both, { date: '2026-02-03', time: '07:05:00' })).toEqual({
      entity_id: 'input_datetime.a',
      date: '2026-02-03',
      time: '07:05:00',
    });
    expect(getHelperServiceData(both, { date: '2026-02-03', time: '' })).toBeNull();
    const dateOnly = { entity_id: 'input_datetime.a', attributes: { has_date: true } };
    expect(getHelperServiceData(dateOnly, '2026-02-03')).toEqual({
      entity_id: 'input_datetime.a',
      date: '2026-02-03',
    });
    const timeOnly = { entity_id: 'input_datetime.a', attributes: { has_time: true } };
    expect(getHelperServiceData(timeOnly, '07:05')).toEqual({
      entity_id: 'input_datetime.a',
      time: '07:05',
    });
    expect(
      getHelperServiceData({ entity_id: 'input_datetime.a', attributes: {} }, '2026-02-03')
    ).toBeNull();
  });

  it('reads the date and time an entity holds', () => {
    const parts = (entity_id, state) => getHelperDateTimeParts({ entity_id, state });
    expect(parts('date.a', '2026-02-03')).toEqual({ date: '2026-02-03', time: '' });
    expect(parts('time.a', '07:05:09')).toEqual({ date: '', time: '07:05:09' });
    expect(parts('input_datetime.a', '2026-02-03 07:05:09')).toEqual({
      date: '2026-02-03',
      time: '07:05:09',
    });
    expect(parts('input_datetime.a', '2026-02-03T07:05:09')).toEqual({
      date: '2026-02-03',
      time: '07:05:09',
    });
    expect(parts('input_datetime.a', '07:05:00')).toEqual({ date: '', time: '07:05:00' });
    expect(parts('input_datetime.a', 'unknown')).toEqual({ date: '', time: '' });
    expect(parts('date.a', 'unavailable')).toEqual({ date: '', time: '' });
  });
});

describe('scripts with fields', () => {
  const services = {
    script: {
      turn_on: { fields: {} },
      plain: { fields: {} },
      no_fields_key: {},
      movie: {
        fields: {
          message: {
            name: 'Message',
            description: 'What to say',
            required: true,
            selector: { text: {} },
          },
          level: {
            name: 'Level',
            default: 30,
            selector: { number: { min: 0, max: 100, step: 5, unit_of_measurement: '%' } },
          },
          loud: { selector: { boolean: {} }, default: true },
          scene: { selector: { select: { options: ['warm', { value: 'cool', label: 'Cool' }] } } },
          target: { selector: { entity: {} } },
        },
      },
      needs_entity: { fields: { who: { required: true, selector: { entity: {} } } } },
      multi: {
        fields: {
          tags: { required: true, selector: { select: { multiple: true, options: ['a', 'b'] } } },
        },
      },
      bare: { fields: { note: { description: 'No selector at all' } } },
    },
  };

  it('finds no fields where a script has none', () => {
    expect(getScriptFields(services, 'script.plain')).toBeNull();
    expect(getScriptFields(services, 'script.no_fields_key')).toBeNull();
    expect(getScriptFields(services, 'script.unknown')).toBeNull();
    expect(getScriptFields(null, 'script.movie')).toBeNull();
    expect(getScriptFields(services, 'light.kitchen')).toBeNull();
    expect(getScriptFields(services, undefined)).toBeNull();
  });

  it('describes the fields the form can fill, in order, skipping optional ones it cannot', () => {
    const fields = getScriptFields(services, 'script.movie');
    expect(fields.map((field) => [field.key, field.type, field.required])).toEqual([
      ['message', 'text', true],
      ['level', 'number', false],
      ['loud', 'boolean', false],
      ['scene', 'select', false],
    ]);
    expect(fields[0]).toMatchObject({ label: 'Message', description: 'What to say' });
    expect(fields[1]).toMatchObject({ min: 0, max: 100, step: 5, unit: '%' });
    expect(fields[3].options).toEqual([
      { value: 'warm', label: 'warm' },
      { value: 'cool', label: 'Cool' },
    ]);
  });

  it('keeps one-click for a script that needs a field the form cannot fill', () => {
    expect(getScriptFields(services, 'script.needs_entity')).toBeNull();
    expect(getScriptFields(services, 'script.multi')).toBeNull();
  });

  it('treats a field with no selector as text, named by its key', () => {
    expect(getScriptFields(services, 'script.bare')[0]).toMatchObject({
      key: 'note',
      label: 'note',
      type: 'text',
    });
  });

  it('starts each field at its default', () => {
    const [message, level, loud, scene] = getScriptFields(services, 'script.movie');
    expect(getFieldInitialValue(message)).toBe('');
    expect(getFieldInitialValue(level)).toBe('30');
    expect(getFieldInitialValue(loud)).toBe(true);
    expect(getFieldInitialValue(scene)).toBe('');
  });

  it('builds the call data from the form, leaving blank optional fields out', () => {
    const fields = getScriptFields(services, 'script.movie');
    expect(
      buildScriptFieldData(fields, { message: 'Hi', level: '55', loud: false, scene: 'cool' })
    ).toEqual({ data: { message: 'Hi', level: 55, loud: false, scene: 'cool' }, errors: {} });
    expect(
      buildScriptFieldData(fields, { message: 'Hi', level: '', loud: true, scene: '' })
    ).toEqual({ data: { message: 'Hi', loud: true }, errors: {} });
  });

  it('keeps zero as a number rather than leaving it out', () => {
    const fields = getScriptFields(services, 'script.movie');
    expect(buildScriptFieldData(fields, { message: 'x', level: '0', loud: true }).data.level).toBe(
      0
    );
  });

  it('says what is wrong with each bad field', () => {
    const fields = getScriptFields(services, 'script.movie');
    expect(buildScriptFieldData(fields, { message: '  ', level: '-1', loud: true }).errors).toEqual(
      {
        message: 'required',
        level: 'min',
      }
    );
    expect(buildScriptFieldData(fields, { message: 'x', level: '101' }).errors).toEqual({
      level: 'max',
    });
    expect(buildScriptFieldData(fields, { message: 'x', level: 'lots' }).errors).toEqual({
      level: 'number',
    });
    expect(buildScriptFieldData(fields, { message: 'x', scene: 'plaid' }).errors).toEqual({
      scene: 'option',
    });
  });
});

describe('script click stays one click without fields', () => {
  it('still runs a plain script with turn_on', async () => {
    const { call } = await callOf(entity('script.plain', 'off'), 'toggle');
    expect(call).toEqual(['script', 'turn_on', { entity_id: 'script.plain' }]);
  });
});
