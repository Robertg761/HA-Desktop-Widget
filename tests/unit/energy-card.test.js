const {
  getEnergyCardRows,
  hasEnergyCardEntities,
  normalizeEnergyCard,
  suggestEnergyCardEntities,
} = require('../../src/energy-card.js');
const { normalizePrimaryCards } = require('../../src/primary-cards.js');

const sensor = (entityId, state, attributes = {}) => ({
  entity_id: entityId,
  state: String(state),
  attributes: { device_class: 'power', unit_of_measurement: 'W', ...attributes },
});
const statesOf = (...entities) => Object.fromEntries(entities.map((e) => [e.entity_id, e]));

describe('energy card sensors', () => {
  test('suggests a sensor per role from names, device classes and units', () => {
    const states = statesOf(
      sensor('sensor.solar_power', 1200),
      sensor('sensor.grid_power', 300),
      sensor('sensor.house_consumption', 900),
      sensor('sensor.powerwall_charge', 80, { device_class: 'battery', unit_of_measurement: '%' }),
      sensor('sensor.living_room_temperature', 21, { device_class: 'temperature' }),
      sensor('sensor.solar_total', 5, { device_class: 'energy', unit_of_measurement: 'kWh' })
    );
    expect(suggestEnergyCardEntities(states)).toEqual({
      solarEntity: 'sensor.solar_power',
      gridEntity: 'sensor.grid_power',
      batteryEntity: 'sensor.powerwall_charge',
      homeEntity: 'sensor.house_consumption',
    });
  });

  test('suggests nothing for a home without them, and never one sensor twice', () => {
    expect(suggestEnergyCardEntities({})).toEqual({
      solarEntity: null,
      gridEntity: null,
      batteryEntity: null,
      homeEntity: null,
    });
    const one = statesOf(sensor('sensor.solar_home_power', 10));
    const suggested = Object.values(suggestEnergyCardEntities(one)).filter(Boolean);
    expect(suggested).toEqual(['sensor.solar_home_power']);
  });

  test('normalizes a saved record', () => {
    expect(normalizeEnergyCard({ solarEntity: ' sensor.a ', gridEntity: 7, extra: 'x' })).toEqual({
      solarEntity: 'sensor.a',
      gridEntity: null,
      batteryEntity: null,
      homeEntity: null,
    });
    expect(normalizeEnergyCard(null).solarEntity).toBeNull();
    expect(hasEnergyCardEntities({})).toBe(false);
    expect(hasEnergyCardEntities({ homeEntity: 'sensor.h' })).toBe(true);
  });

  test('rows follow a fixed order, and the grid says which way it flows', () => {
    const states = statesOf(
      sensor('sensor.grid', -1500, { unit_of_measurement: 'W' }),
      sensor('sensor.solar', 2.5, { unit_of_measurement: 'kW' })
    );
    const rows = getEnergyCardRows(
      { gridEntity: 'sensor.grid', solarEntity: 'sensor.solar', homeEntity: 'sensor.gone' },
      states
    );
    expect(rows.map((row) => row.role)).toEqual(['solarEntity', 'gridEntity', 'homeEntity']);
    expect(rows[0]).toMatchObject({ direction: null });
    expect(rows[0].text).toContain('kW');
    expect(rows[1].direction).toBe('export');
    expect(rows[1].text).not.toContain('-');
    expect(rows[2]).toMatchObject({ text: null, direction: null });
  });

  test('a positive grid reading is an import, and an unavailable one has no direction', () => {
    const states = statesOf(sensor('sensor.grid', 400), sensor('sensor.off', 'unavailable'));
    expect(getEnergyCardRows({ gridEntity: 'sensor.grid' }, states)[0].direction).toBe('import');
    expect(getEnergyCardRows({ gridEntity: 'sensor.off' }, states)[0]).toMatchObject({
      text: null,
      direction: null,
    });
    expect(getEnergyCardRows(undefined, states)).toEqual([]);
  });
});

describe('the Energy primary card', () => {
  test('is a built-in card that can sit in either slot but not both', () => {
    expect(normalizePrimaryCards(['energy', 'time'])).toEqual(['energy', 'time']);
    expect(normalizePrimaryCards(['weather', 'energy'])).toEqual(['weather', 'energy']);
    expect(normalizePrimaryCards(['energy', 'energy'])).toEqual(['energy', 'weather']);
    expect(normalizePrimaryCards(['sensor.energy_total', 'energy'])).toEqual([
      'sensor.energy_total',
      'energy',
    ]);
    expect(normalizePrimaryCards(undefined)).toEqual(['weather', 'time']);
  });
});
