jest.mock('../../src/ui.js', () => ({
  isRightNowPageShowing: jest.fn(() => false),
  requestAlarmCode: jest.fn(async () => null),
  runEntityAction: jest.fn(async () => ({ sent: true, ok: true })),
}));
jest.mock('../../src/websocket.js', () => ({
  __esModule: true,
  default: { isConnected: jest.fn(() => true) },
}));
jest.mock('../../src/dialogs.js', () => ({
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
}));

const { openCommandPalette, closeCommandPalette } = require('../../src/command-palette.js');
const { setLocaleBootstrap } = require('../../src/i18n.js');
const state = require('../../src/state.js').default;
const { requestAlarmCode, runEntityAction } = require('../../src/ui.js');
const { loadAppStylesheets, resolvedValue } = require('../helpers/css-cascade.js');

const narrow = { viewport: { width: 320, height: 400 } };
const hallway = 'light.hallway_ceiling';
const kitchen = 'light.kitchen_ceiling';
const light = (id, value = 'off') => ({
  entity_id: id,
  state: value,
  attributes: { friendly_name: 'Ceiling light' },
});
const rows = () => [...document.querySelectorAll('.command-palette-result[role="option"]')];
const detail = (row) => row.querySelector('.command-palette-result-detail')?.textContent;
const search = (query) => {
  const input = document.querySelector('.command-palette-input');
  input.value = query;
  input.dispatchEvent(new Event('input'));
  return input;
};
const press = (input, key) =>
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

// jsdom has no layout engine. Check the rules that let the actual row grow in the scrollable
// list, including when the whole name or ID is a single unbroken word.
function expectWrapping(element) {
  expect(resolvedValue(element, 'display', narrow)).toBe('block');
  expect(resolvedValue(element, 'white-space', narrow)).toBe('normal');
  expect(resolvedValue(element, 'overflow-wrap', narrow)).toBe('anywhere');
  expect(resolvedValue(element, 'overflow', narrow)).not.toBe('hidden');
  expect(resolvedValue(element, 'text-overflow', narrow)).not.toBe('ellipsis');
}

describe('identifying the command and its target before activation', () => {
  const originalRequestAnimationFrame = global.requestAnimationFrame;
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  let home = 0;

  beforeAll(() => {
    loadAppStylesheets(document);
    global.requestAnimationFrame = (callback) => callback();
    HTMLElement.prototype.scrollIntoView = jest.fn();
  });

  afterAll(() => {
    global.requestAnimationFrame = originalRequestAnimationFrame;
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  });

  beforeEach(() => {
    // The palette remembers recent commands in memory for the current home, even after closing.
    state.setConfig({
      homeAssistant: { url: `http://ha-${++home}.example` },
      ui: { rightNowPage: false },
    });
    state.setServices({ light: { turn_on: {}, turn_off: {} } });
    state.setStates({ [hallway]: light(hallway), [kitchen]: light(kitchen) });
    state.setAreas({});
    state.setEntityRegistry([]);
    state.setDeviceRegistry([]);
    runEntityAction.mockClear();
  });

  afterEach(() => {
    closeCommandPalette();
    localStorage.clear();
    setLocaleBootstrap({ activeLocale: 'en', messages: {} });
  });

  it('names the room on each entity and command, and acts on the room chosen by click or Enter', async () => {
    state.setAreas({ hall: { name: 'Hallway' }, kitchen: { name: 'Kitchen' } });
    state.setEntityRegistry([
      { entity_id: hallway, area_id: 'hall', device_id: 'bulb' },
      { entity_id: kitchen, device_id: 'bulb' },
    ]);
    state.setDeviceRegistry([{ id: 'bulb', area_id: 'kitchen' }]);
    openCommandPalette();
    search('Ceiling light');
    const entities = rows().filter((row) => row.querySelector('.command-palette-result-ha-link'));
    expect(entities.map(detail)).toEqual(['Hallway', 'Kitchen']);
    entities.forEach((row) => {
      expect(row.hasAttribute('aria-label')).toBe(false);
      expect(row.textContent).toContain(`Ceiling light ${detail(row)}`);
      expect(row.querySelector('.command-palette-result-ha-link').title).toContain(detail(row));
    });

    search('Turn on Ceiling light');
    expect(rows().map(detail)).toEqual(['Hallway', 'Kitchen']);
    for (const row of rows()) {
      expect(row.querySelector('.command-palette-result-action').textContent).toBe('Turn on');
      expect(row.querySelector('.command-palette-result-target').textContent).toBe('Ceiling light');
      expect(row.getAttribute('aria-label')).toContain(detail(row));
      expect(row.getAttribute('aria-label')).toBe(`Turn on Ceiling light ${detail(row)} Command`);
    }
    expect(new Set(rows().map((row) => row.getAttribute('aria-label'))).size).toBe(2);
    rows()[0].click();
    await Promise.resolve();

    openCommandPalette();
    const input = search('Turn on Ceiling light');
    press(input, 'ArrowDown');
    expect(detail(document.getElementById(input.getAttribute('aria-activedescendant')))).toBe(
      'Kitchen'
    );
    press(input, 'Enter');
    await Promise.resolve();
    expect(
      runEntityAction.mock.calls.map(([entity, service]) => [entity.entity_id, service])
    ).toEqual([
      [hallway, 'turn_on'],
      [kitchen, 'turn_on'],
    ]);
  });

  it('follows room changes in an open search without switching the selected device', async () => {
    state.setAreas({ hall: { name: 'Hallway' }, kitchen: { name: 'Kitchen' } });
    state.setEntityRegistry([
      { entity_id: hallway, area_id: 'hall' },
      { entity_id: kitchen, device_id: 'bulb' },
    ]);
    state.setDeviceRegistry([{ id: 'bulb', area_id: 'kitchen' }]);
    openCommandPalette();
    const input = search('Turn on Ceiling light');
    expect(rows().map(detail)).toEqual(['Hallway', 'Kitchen']);
    press(input, 'ArrowDown');

    state.setAreas({ hall: { name: 'Hallway' }, kitchen: { name: 'Dining room' } });
    expect(rows().map(detail)).toEqual(['Hallway', 'Dining room']);
    state.setDeviceRegistry([{ id: 'bulb', area_id: 'hall' }]);
    expect(rows().map(detail)).toEqual([hallway, kitchen]);
    state.setEntityRegistry([
      { entity_id: hallway, area_id: 'kitchen' },
      { entity_id: kitchen, device_id: 'bulb' },
    ]);
    expect(rows().map(detail)).toEqual(['Dining room', 'Hallway']);
    const selected = document.getElementById(input.getAttribute('aria-activedescendant'));
    expect(selected.getAttribute('aria-label')).toBe('Turn on Ceiling light Hallway Command');
    press(input, 'Enter');
    await Promise.resolve();
    expect(runEntityAction.mock.calls.map(([entity]) => entity.entity_id)).toEqual([kitchen]);
  });

  it('shows the entity IDs without a registry, even when only one duplicate offers Turn on', () => {
    openCommandPalette();
    search('Turn on Ceiling light');
    expect(rows().map(detail)).toEqual([hallway, kitchen]);
    rows().forEach((row) => {
      expect(row.getAttribute('aria-label')).toContain(detail(row));
      expectWrapping(row.querySelector('.command-palette-result-detail'));
    });
    state.setStates({ [hallway]: light(hallway, 'on'), [kitchen]: light(kitchen) });
    expect(rows().map(detail)).toEqual([kitchen]);
    state.setStates({ [kitchen]: light(kitchen) });
    expect(rows().map(detail)).toEqual([undefined]);
  });

  it('updates a selected command when a non-matching device starts or stops sharing its name', async () => {
    state.setStates({ [kitchen]: light(kitchen) });
    openCommandPalette();
    const input = search('Turn on Ceiling light');
    expect(rows().map(detail)).toEqual([undefined]);
    state.setEntityState(light(hallway, 'on'));
    expect(rows().map(detail)).toEqual([kitchen]);
    state.deleteEntityState(hallway);
    expect(rows().map(detail)).toEqual([undefined]);

    const sensor = (name) => ({
      entity_id: 'sensor.lumens',
      state: '42',
      attributes: { friendly_name: name },
    });
    state.setEntityState(sensor('Lumens'));
    state.setEntityState(sensor('Ceiling light'));
    expect(rows().map(detail)).toEqual([kitchen]);
    expect(rows()[0].getAttribute('aria-label')).toContain(kitchen);
    state.setEntityState(sensor('Lumens'));
    expect(rows().map(detail)).toEqual([undefined]);
    press(input, 'Enter');
    await Promise.resolve();
    expect(runEntityAction).toHaveBeenCalledTimes(1);
    expect(runEntityAction.mock.calls[0][0].entity_id).toBe(kitchen);
  });

  it('finds new actions by the visible words even if the translated sentence puts the device first', () => {
    const panel = {
      entity_id: 'alarm_control_panel.downstairs',
      state: 'armed_home',
      attributes: { friendly_name: 'Security', supported_features: 1 },
    };
    state.setServices({ alarm_control_panel: { alarm_arm_home: {} } });
    state.setStates({ [panel.entity_id]: panel });
    openCommandPalette();
    search('Arm home Security');
    expect(rows()).toHaveLength(0);
    state.setEntityState({ ...panel, state: 'disarmed' });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].querySelector('.command-palette-result-action').textContent).toBe('Arm home');
    state.setEntityState(panel);
    expect(rows()).toHaveLength(0);
  });

  it('uses the full ID when names and rooms coincide, including aliases across domains', () => {
    const other = 'switch.hallway_ceiling';
    state.setConfig({ ...state.CONFIG, customEntityNames: { [other]: 'Ceiling light' } });
    state.setStates({
      [hallway]: light(hallway),
      [other]: { entity_id: other, state: 'off', attributes: { friendly_name: 'Relay' } },
    });
    state.setServices({ light: { turn_on: {} }, switch: { turn_on: {} } });
    state.setAreas({ a: { name: 'Upstairs' }, b: { name: 'Upstairs' } });
    state.setEntityRegistry([
      { entity_id: hallway, area_id: 'a' },
      { entity_id: other, area_id: 'b' },
    ]);
    openCommandPalette();
    search('Turn on Ceiling light');
    expect(rows().map(detail)).toEqual([hallway, other]);
    expect(new Set(rows().map((row) => row.getAttribute('aria-label'))).size).toBe(2);
  });

  it('identifies a recent command even if the other light falls past the result limit', async () => {
    const others = Array.from({ length: 24 }, (_, index) => ({
      entity_id: `light.area_${index}`,
      state: 'off',
      attributes: { friendly_name: `Area ${index}` },
    }));
    state.setStates(
      Object.fromEntries(
        [...others, light(hallway), light(kitchen)].map((entity) => [entity.entity_id, entity])
      )
    );
    openCommandPalette();
    search('Turn on Ceiling light');
    rows()[1].click();
    await Promise.resolve();
    openCommandPalette();
    expect(document.querySelector('.command-palette-footer').hidden).toBe(false);
    expect(rows().map(detail).filter(Boolean)).toEqual([kitchen]);
    expect(rows()[0].getAttribute('aria-label')).toContain(kitchen);
  });

  it('keeps the selected panel ID in the code prompt when two panels share a name', async () => {
    const panel = (id) => ({
      entity_id: id,
      state: 'disarmed',
      attributes: { friendly_name: 'Alarm', supported_features: 1, code_format: 'number' },
    });
    const first = panel('alarm_control_panel.ground_floor_west');
    const second = panel('alarm_control_panel.ground_floor_east');
    state.setServices({ alarm_control_panel: { alarm_arm_home: {} } });
    state.setStates({ [first.entity_id]: first, [second.entity_id]: second });
    openCommandPalette();
    const input = search('Arm home');
    expect(rows().map(detail)).toEqual([first.entity_id, second.entity_id]);
    press(input, 'ArrowDown');
    press(input, 'Enter');
    await Promise.resolve();
    expect(requestAlarmCode).toHaveBeenCalledWith(second, {
      title: 'Arm Alarm at home · alarm_control_panel.ground_floor_east',
      submitLabel: 'Arm',
    });
    expect(runEntityAction).not.toHaveBeenCalled();
  });

  it.each([
    ['en', 'Ground floor security and intrusion alarm panel', require('../../locales/en.json')],
    ['de', 'Einbruchmeldeanlage Erdgeschoss', require('../../locales/de.json')],
    ['hi', 'भूतल की सुरक्षा और घुसपैठ अलार्म प्रणाली', require('../../locale-packs/hi.json').messages],
    [
      'ar',
      'Ground floor security and intrusion alarm panel',
      require('../../locale-packs/ar.json').messages,
    ],
    ['es', 'Sistema de alarma de la planta baja', require('../../locale-packs/es.json').messages],
    ['fr', "Centrale d'alarme du rez-de-chaussée", require('../../locale-packs/fr.json').messages],
    ['zh', '一楼入口和走廊的防盗报警控制面板', require('../../locale-packs/zh.json').messages],
  ])(
    'shows every action and the full target at 320px in %s, before and after highlighting',
    async (locale, name, messages) => {
      setLocaleBootstrap({ activeLocale: locale, messages });
      const panel = {
        entity_id: 'alarm_control_panel.downstairs',
        state: 'armed_home',
        attributes: { friendly_name: name, supported_features: 1 | 2 | 4 | 16 | 32 },
      };
      const actions = new Map([
        [messages['Arm away'], 'alarm_arm_away'],
        [messages['Arm night'], 'alarm_arm_night'],
        [messages['Arm with bypass'], 'alarm_arm_custom_bypass'],
        [messages['Arm vacation'], 'alarm_arm_vacation'],
        [messages.Disarm, 'alarm_disarm'],
      ]);
      state.setServices({
        alarm_control_panel: Object.fromEntries(
          [...actions.values()].map((service) => [service, {}])
        ),
      });
      state.setStates({ [panel.entity_id]: panel });
      openCommandPalette();
      const input = search(name);
      const commands = rows().filter((row) => row.querySelector('.command-palette-result-action'));
      expect(commands).toHaveLength(5);
      expect(commands.every((row) => row.getAttribute('aria-selected') === 'false')).toBe(true);
      expectWrapping(rows()[0].querySelector('.command-palette-result-name'));
      const found = new Set();
      for (const row of commands) {
        const action = row.querySelector('.command-palette-result-action');
        const target = row.querySelector('.command-palette-result-target');
        found.add(action.textContent);
        expect(target.textContent).toBe(name);
        expect(detail(row)).toBeUndefined();
        expect(row.getAttribute('aria-label')).toContain(`${action.textContent} ${name}`);
        expect(resolvedValue(row, 'flex', narrow)).toBe('none');
        expectWrapping(action);
        expectWrapping(target);
        if (locale === 'ar') {
          // A Latin-script panel name still starts at the reading edge of the Arabic row.
          expect(resolvedValue(target, 'unicode-bidi', narrow)).toBe('plaintext');
          expect(resolvedValue(target, 'text-align', narrow)).toBe('right');
        }
        press(input, 'ArrowDown');
        expect(document.getElementById(input.getAttribute('aria-activedescendant'))).toBe(row);
        expectWrapping(target);
        expect(row.scrollIntoView.mock.contexts.at(-1)).toBe(row);
      }
      expect(found).toEqual(new Set(actions.keys()));
      expect(runEntityAction).not.toHaveBeenCalled();
      // Both the original sentence and the visible action remain searchable.
      search(messages['Arm {{name}} at night'].replace('{{name}}', name));
      expect(rows()[0].querySelector('.command-palette-result-action').textContent).toBe(
        messages['Arm night']
      );
      for (const [label, service] of actions) {
        openCommandPalette();
        search(label);
        expect(rows()[0].querySelector('.command-palette-result-action').textContent).toBe(label);
        press(input, 'Enter');
        await Promise.resolve();
        expect(runEntityAction).toHaveBeenLastCalledWith(panel, service, undefined, {
          silent: true,
        });
      }
      expect(runEntityAction).toHaveBeenCalledTimes(actions.size);
    }
  );
});
