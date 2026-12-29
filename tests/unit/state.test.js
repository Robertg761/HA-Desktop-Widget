/**
 * @jest-environment jsdom
 */

const state = require('../../src/state').default;
const { sampleStates } = require('../fixtures/ha-data.js');

describe('State Module', () => {
  describe('Initial State', () => {
    test('CONFIG should be null initially', () => {
      expect(state.CONFIG).toBeNull();
    });

    test('WS should be null initially', () => {
      expect(state.WS).toBeNull();
    });

    test('STATES should be empty object initially', () => {
      expect(state.STATES).toEqual({});
    });

    test('SERVICES should be empty object initially', () => {
      expect(state.SERVICES).toEqual({});
    });

    test('AREAS should be empty object initially', () => {
      expect(state.AREAS).toEqual({});
    });

    test('UNIT_SYSTEM should have metric defaults', () => {
      expect(state.UNIT_SYSTEM).toEqual({
        temperature: '°C',
        length: 'km',
        wind_speed: 'm/s',
        pressure: 'hPa',
        precipitation: 'mm',
        volume: 'L',
        mass: 'kg',
      });
    });

    test('ACTIVE_HLS should be a Map', () => {
      expect(state.ACTIVE_HLS).toBeInstanceOf(Map);
    });
  });

  test('entity subscriptions follow snapshots, updates and deletion until unsubscribed', () => {
    const listener = jest.fn();
    const entity = sampleStates['light.living_room'];
    const unsubscribe = state.subscribeEntity(entity.entity_id, listener);
    state.setStates({ [entity.entity_id]: entity });
    expect(listener).toHaveBeenLastCalledWith(entity);
    const updated = { ...entity, state: 'off' };
    state.setEntityState(updated);
    expect(listener).toHaveBeenLastCalledWith(updated);
    state.setEntityState(sampleStates['media_player.spotify']);
    expect(listener).toHaveBeenCalledTimes(2);
    state.deleteEntityState(entity.entity_id);
    expect(listener).toHaveBeenLastCalledWith(undefined);
    unsubscribe();
    state.setStates({});
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test('only live list subscribers also hear individual changes, removals and new services', () => {
    const snapshots = jest.fn();
    const live = jest.fn();
    const stopSnapshots = state.subscribeStates(snapshots);
    const stopLive = state.subscribeStates(live, { live: true });
    const entity = sampleStates['light.living_room'];
    const id = entity.entity_id;
    const updated = { ...entity, state: 'off' };
    try {
      state.setStates({});
      expect(snapshots).toHaveBeenCalledWith(state.STATES);
      expect(live).toHaveBeenCalledWith(state.STATES);
      state.setEntityState(entity);
      expect(live).toHaveBeenLastCalledWith(state.STATES, id, undefined);
      state.setEntityState(updated);
      expect(live).toHaveBeenLastCalledWith(state.STATES, id, entity);
      state.deleteEntityState(` ${id} `);
      expect(live).toHaveBeenLastCalledWith(state.STATES, id, updated);
      expect(state.STATES[id]).toBeUndefined();
      state.setServices({ light: { turn_off: {} } });
      expect(live).toHaveBeenLastCalledWith(state.STATES);
      expect(snapshots).toHaveBeenCalledTimes(1);
      stopLive();
      state.setEntityState(entity);
      state.setStates({});
      state.setServices({});
      expect(live).toHaveBeenCalledTimes(5);
      expect(snapshots).toHaveBeenCalledTimes(2);
    } finally {
      stopLive();
      stopSnapshots();
    }
  });

  describe('Setter Functions', () => {
    describe('setConfig', () => {
      test('should update CONFIG', () => {
        const testConfig = { url: 'http://test.local', token: 'test-token' };
        state.setConfig(testConfig);
        expect(state.CONFIG).toEqual(testConfig);
      });

      test('should handle null config', () => {
        state.setConfig(null);
        expect(state.CONFIG).toBeNull();
      });

      test('keeps runtime-only response metadata out of persistent renderer state', () => {
        state.setConfig({
          homeAssistant: { url: 'http://test.local' },
          configRecovery: { recovered: true },
          configRevision: 42,
          persistenceWarnings: [{ code: 'home_assistant_token_not_persisted' }],
          runtimeWarnings: [{ code: 'runtime_side_effect_failed' }],
        });

        expect(state.CONFIG).toEqual({
          homeAssistant: { url: 'http://test.local' },
        });
      });
    });

    describe('setWs', () => {
      test('should update WS', () => {
        const mockWs = { readyState: 1 };
        state.setWs(mockWs);
        expect(state.WS).toEqual(mockWs);
      });

      test('should handle null WebSocket', () => {
        state.setWs(null);
        expect(state.WS).toBeNull();
      });
    });

    describe('setStates', () => {
      test('should update STATES', () => {
        const testStates = {
          'light.living_room': { state: 'on', attributes: {} },
          'sensor.temperature': { state: '22.5', attributes: { unit_of_measurement: '°C' } },
        };
        state.setStates(testStates);
        expect(state.STATES).toEqual(testStates);
      });

      test('should replace entire STATES object', () => {
        state.setStates({ 'light.kitchen': { state: 'off' } });
        expect(state.STATES).toEqual({ 'light.kitchen': { state: 'off' } });
        expect(state.STATES['light.living_room']).toBeUndefined();
      });
    });

    describe('setEntityState', () => {
      test('should insert a new entity into STATES without replacing existing entities', () => {
        state.setStates({
          'light.living_room': { ...sampleStates['light.living_room'] },
        });
        state.setEntityState({ ...sampleStates['light.bedroom'] });

        expect(state.STATES['light.living_room']).toBeDefined();
        expect(state.STATES['light.bedroom']).toEqual(sampleStates['light.bedroom']);
      });

      test('should update an existing entity in place', () => {
        state.setStates({
          'light.living_room': { ...sampleStates['light.living_room'], state: 'off' },
        });
        state.setEntityState({ ...sampleStates['light.living_room'], state: 'on' });

        expect(state.STATES['light.living_room'].state).toBe('on');
      });

      test('should ignore invalid entity payloads', () => {
        state.setStates({ 'light.living_room': { ...sampleStates['light.living_room'] } });
        state.setEntityState(null);
        state.setEntityState({});
        state.setEntityState({ entity_id: undefined, state: 'on' });
        state.setEntityState({ entity_id: '', state: 'on' });

        expect(state.STATES).toEqual({
          'light.living_room': sampleStates['light.living_room'],
        });
      });
    });

    describe('deleteEntityState', () => {
      test('should remove only the requested entity', () => {
        state.setStates({
          'light.living_room': { ...sampleStates['light.living_room'] },
          'light.bedroom': { ...sampleStates['light.bedroom'] },
        });

        expect(state.deleteEntityState(' light.living_room ')).toBe(true);
        expect(state.STATES).toEqual({
          'light.bedroom': sampleStates['light.bedroom'],
        });
      });

      test('should ignore invalid or unknown entity IDs', () => {
        state.setStates({
          'light.living_room': { ...sampleStates['light.living_room'] },
        });

        expect(state.deleteEntityState('light.missing')).toBe(false);
        expect(state.deleteEntityState('')).toBe(false);
        expect(state.deleteEntityState(null)).toBe(false);
        expect(state.STATES).toEqual({
          'light.living_room': sampleStates['light.living_room'],
        });
      });
    });

    describe('setServices', () => {
      test('should update SERVICES', () => {
        const testServices = {
          light: { turn_on: {}, turn_off: {} },
          switch: { turn_on: {}, turn_off: {} },
        };
        state.setServices(testServices);
        expect(state.SERVICES).toEqual(testServices);
      });
    });

    describe('setAreas', () => {
      test('should update AREAS', () => {
        const testAreas = {
          'area.living_room': { name: 'Living Room' },
          'area.kitchen': { name: 'Kitchen' },
        };
        state.setAreas(testAreas);
        expect(state.AREAS).toEqual(testAreas);
      });
    });

    describe('setUnitSystem', () => {
      test('should update UNIT_SYSTEM', () => {
        const imperialUnits = {
          temperature: '°F',
          length: 'mi',
          wind_speed: 'mph',
          pressure: 'inHg',
          precipitation: 'in',
          volume: 'gal',
          mass: 'lb',
        };
        state.setUnitSystem(imperialUnits);
        expect(state.UNIT_SYSTEM).toEqual(imperialUnits);
      });
    });
  });

  describe('Direct Exports (Mutable)', () => {
    test('ACTIVE_HLS Map should be directly mutable', () => {
      state.ACTIVE_HLS.set('camera.test', {});
      expect(state.ACTIVE_HLS.has('camera.test')).toBe(true);
      state.ACTIVE_HLS.delete('camera.test');
    });
  });

  describe('Getter Consistency', () => {
    test('getters should return updated values after setters', () => {
      const testConfig = { test: 'value' };
      state.setConfig(testConfig);
      expect(state.CONFIG).toBe(testConfig);

      const testStates = { 'light.test': { state: 'on' } };
      state.setStates(testStates);
      expect(state.STATES).toBe(testStates);

      const testServices = { light: {} };
      state.setServices(testServices);
      expect(state.SERVICES).toBe(testServices);
    });

    test('multiple getter accesses should return same reference', () => {
      const testConfig = { url: 'test' };
      state.setConfig(testConfig);
      const ref1 = state.CONFIG;
      const ref2 = state.CONFIG;
      expect(ref1).toBe(ref2);
    });
  });
});
