const {
  describeDynamicPageSource,
  entitiesForFloor,
  entitiesForLabel,
  isDynamicPage,
  resolveDynamicPageEntities,
} = require('../../src/dynamic-pages.js');
const { loadOptionalPageSources } = require('../../src/room-dashboard.js');

function makeStates(entries) {
  return Object.fromEntries(
    entries.map(([entity_id, friendly_name, state = 'on']) => [
      entity_id,
      { entity_id, state, attributes: friendly_name ? { friendly_name } : {} },
    ])
  );
}

describe('dynamic pages resolver', () => {
  const areas = [
    { area_id: 'living_room', name: 'Living Room', floor_id: 'ground' },
    { area_id: 'kitchen', name: 'Kitchen', floor_id: 'ground' },
    { area_id: 'bedroom', name: 'Bedroom', floor_id: 'upstairs' },
    { area_id: 'garage', name: 'Garage', floor_id: null },
  ];
  const floors = [
    { floor_id: 'ground', name: 'Ground Floor' },
    { floor_id: 'upstairs', name: 'Upstairs' },
    { floor_id: 'basement', name: 'Basement' },
  ];
  const labels = [
    { label_id: 'desktop', name: 'Desktop' },
    { label_id: 'night', name: 'Night' },
  ];
  const deviceRegistry = [
    { id: 'dev_living', area_id: 'living_room', labels: ['desktop'] },
    { id: 'dev_kitchen', area_id: 'kitchen', labels: [] },
    { id: 'dev_parent', area_id: 'bedroom', parent_device_id: null, labels: [] },
    { id: 'dev_child', area_id: null, parent_device_id: 'dev_parent', labels: [] },
    { id: 'dev_garage', area_id: 'garage', labels: ['night'] },
  ];
  const entityRegistry = [
    // Direct area match
    { entity_id: 'light.living_direct', area_id: 'living_room', device_id: null, labels: [] },
    // Inherited from device area (no entity override)
    { entity_id: 'switch.living_from_dev', area_id: null, device_id: 'dev_living', labels: [] },
    // Entity overrides device area: lives in kitchen even though device is in living_room
    {
      entity_id: 'light.moved_to_kitchen',
      area_id: 'kitchen',
      device_id: 'dev_living',
      labels: [],
    },
    // Child device inheriting parent device area (bedroom / upstairs)
    { entity_id: 'switch.bedroom_child', area_id: null, device_id: 'dev_child', labels: [] },
    // Direct entity label
    { entity_id: 'sensor.desk_temp', area_id: 'garage', device_id: null, labels: ['desktop'] },
    // Hidden and disabled entities (should always be excluded, even when directly labeled)
    {
      entity_id: 'light.hidden_lamp',
      area_id: 'living_room',
      device_id: 'dev_living',
      hidden_by: 'user',
      labels: ['desktop'],
    },
    {
      entity_id: 'switch.disabled_plug',
      area_id: 'living_room',
      device_id: 'dev_living',
      disabled_by: 'integration',
      labels: ['desktop'],
    },
    // Config & diagnostic entities: excluded on area/floor and when only device-labeled,
    // but INCLUDED when explicitly labeled directly on the entity for a label page!
    {
      entity_id: 'switch.living_led_config',
      area_id: null,
      device_id: 'dev_living',
      entity_category: 'config',
      labels: [],
    },
    {
      entity_id: 'sensor.living_rssi_diag',
      area_id: 'living_room',
      device_id: 'dev_living',
      entity_category: 'diagnostic',
      labels: [],
    },
    {
      entity_id: 'sensor.explicit_diag_labeled',
      area_id: 'living_room',
      device_id: 'dev_living',
      entity_category: 'diagnostic',
      labels: ['desktop'],
    },
    {
      entity_id: 'switch.explicit_config_labeled',
      area_id: 'kitchen',
      device_id: 'dev_kitchen',
      entity_category: 'config',
      labels: ['desktop'],
    },
    // Entity present in registry but missing from states
    {
      entity_id: 'light.missing_state',
      area_id: 'living_room',
      device_id: null,
      labels: ['desktop'],
    },
  ];
  const states = makeStates([
    ['light.living_direct', 'Zebra Lamp'],
    ['switch.living_from_dev', 'Alpha Plug'],
    ['light.moved_to_kitchen', 'Kitchen Strip'],
    ['switch.bedroom_child', 'Bedside Outlet'],
    ['sensor.desk_temp', 'Desk Temperature'],
    ['light.hidden_lamp', 'Hidden Lamp'],
    ['switch.disabled_plug', 'Disabled Plug'],
    ['switch.living_led_config', 'LED Indicator'],
    ['sensor.living_rssi_diag', 'Signal Strength'],
    ['sensor.explicit_diag_labeled', 'Router CPU'],
    ['switch.explicit_config_labeled', 'Child Lock'],
  ]);

  const context = {
    states,
    areas,
    floors,
    labels,
    entityRegistry,
    deviceRegistry,
  };

  describe('area-synced pages', () => {
    it('matches direct entity areas and device-inherited areas, respecting entity overrides', () => {
      const livingPage = {
        id: 'living',
        name: 'Living Room',
        entityIds: [],
        source: { kind: 'area', id: 'living_room' },
      };
      expect(resolveDynamicPageEntities(livingPage, context)).toEqual([
        'switch.living_from_dev', // Alpha Plug
        'light.living_direct', // Zebra Lamp
      ]);

      const kitchenPage = {
        id: 'kitchen',
        name: 'Kitchen',
        entityIds: [],
        source: { kind: 'area', id: 'kitchen' },
      };
      // Moved entity matches kitchen (its entity override), not living_room (its device area).
      // Config entity in kitchen is excluded.
      expect(resolveDynamicPageEntities(kitchenPage, context)).toEqual(['light.moved_to_kitchen']);
    });

    it('matches child devices inheriting their parent device area', () => {
      const bedroomPage = {
        id: 'bedroom',
        name: 'Bedroom',
        entityIds: [],
        source: { kind: 'area', id: 'bedroom' },
      };
      expect(resolveDynamicPageEntities(bedroomPage, context)).toEqual(['switch.bedroom_child']);
    });
  });

  describe('floor-synced pages', () => {
    it('includes entities across all areas on the floor and excludes other floors', () => {
      const groundPage = {
        id: 'ground',
        name: 'Ground Floor',
        entityIds: [],
        source: { kind: 'floor', id: 'ground' },
      };
      expect(resolveDynamicPageEntities(groundPage, context)).toEqual([
        'switch.living_from_dev', // Alpha Plug
        'light.moved_to_kitchen', // Kitchen Strip
        'light.living_direct', // Zebra Lamp
      ]);

      const upstairsPage = {
        id: 'upstairs',
        name: 'Upstairs',
        entityIds: [],
        source: { kind: 'floor', id: 'upstairs' },
      };
      expect(resolveDynamicPageEntities(upstairsPage, context)).toEqual(['switch.bedroom_child']);
    });

    it('returns an empty list for a floor with no areas once registries are loaded', () => {
      const basementPage = {
        id: 'basement',
        name: 'Basement',
        entityIds: ['light.stale_old'],
        source: { kind: 'floor', id: 'basement' },
      };
      expect(resolveDynamicPageEntities(basementPage, context)).toEqual([]);
    });

    it('accepts areas passed as an object map (state.AREAS)', () => {
      const areasById = Object.fromEntries(areas.map((a) => [a.area_id, a]));
      const groundPage = {
        id: 'ground',
        name: 'Ground Floor',
        entityIds: [],
        source: { kind: 'floor', id: 'ground' },
      };
      expect(resolveDynamicPageEntities(groundPage, { ...context, areas: areasById })).toEqual([
        'switch.living_from_dev',
        'light.moved_to_kitchen',
        'light.living_direct',
      ]);
    });
  });

  describe('label-synced pages', () => {
    it('matches entities labeled directly or via their device, excluding device-inherited config/diagnostic entities while allowing directly labeled ones', () => {
      const desktopPage = {
        id: 'desktop',
        name: 'Desktop',
        entityIds: [],
        source: { kind: 'label', id: 'desktop' },
      };
      // Alpha Plug (via dev_living), Child Lock (config, directly labeled), Desk Temperature
      // (directly labeled), Kitchen Strip (via dev_living), Router CPU (diagnostic, directly labeled).
      // Excluded: LED Indicator (config, only device-labeled), Signal Strength (diagnostic, only
      // device-labeled), Hidden Lamp (hidden_by), Disabled Plug (disabled_by), missing_state.
      expect(resolveDynamicPageEntities(desktopPage, context)).toEqual([
        'switch.living_from_dev', // Alpha Plug
        'switch.explicit_config_labeled', // Child Lock
        'sensor.desk_temp', // Desk Temperature
        'light.moved_to_kitchen', // Kitchen Strip
        'sensor.explicit_diag_labeled', // Router CPU
      ]);
    });
  });

  describe('ordering and live updates', () => {
    it('preserves user-ordered positions in page.entityIds and appends newly discovered entities sorted by compareNames', () => {
      const page = {
        id: 'ground',
        name: 'Ground Floor',
        // User put Zebra Lamp first; also has an entity that left the floor
        entityIds: ['light.living_direct', 'light.removed_from_floor'],
        source: { kind: 'floor', id: 'ground' },
      };
      expect(
        resolveDynamicPageEntities(page, {
          ...context,
          // Custom name flips Kitchen Strip ("Aardvark Strip") ahead of Alpha Plug
          customEntityNames: { 'light.moved_to_kitchen': 'Aardvark Strip' },
        })
      ).toEqual([
        'light.living_direct', // kept first from page.entityIds
        'light.moved_to_kitchen', // newly discovered, custom name "Aardvark Strip"
        'switch.living_from_dev', // newly discovered, friendly_name "Alpha Plug"
      ]);
    });
  });

  describe('fallbacks and static pages', () => {
    it('returns page.entityIds untouched for static manual pages', () => {
      const staticPage = { id: 'home', name: 'Home', entityIds: ['light.b', 'light.a'] };
      expect(isDynamicPage(staticPage)).toBe(false);
      expect(resolveDynamicPageEntities(staticPage, context)).toEqual(['light.b', 'light.a']);
    });

    it('falls back to page.entityIds when registries have not loaded yet (non-admin / offline)', () => {
      const page = {
        id: 'office',
        name: 'Office',
        entityIds: ['light.living_direct', 'switch.living_from_dev'],
        source: { kind: 'area', id: 'living_room' },
      };
      // Empty entity registry (non-admin or pre-bootstrap)
      expect(resolveDynamicPageEntities(page, { ...context, entityRegistry: [] })).toEqual([
        'light.living_direct',
        'switch.living_from_dev',
      ]);
      // Offline (empty states)
      expect(resolveDynamicPageEntities(page, { ...context, states: {} })).toEqual([
        'light.living_direct',
        'switch.living_from_dev',
      ]);
      // Floor page before areas loaded
      const floorPage = { ...page, source: { kind: 'floor', id: 'ground' } };
      expect(resolveDynamicPageEntities(floorPage, { ...context, areas: [] })).toEqual([
        'light.living_direct',
        'switch.living_from_dev',
      ]);
    });
  });

  describe('helper functions', () => {
    it('describes dynamic page sources from arrays or maps and falls back to id when unknown', () => {
      expect(
        describeDynamicPageSource({ kind: 'area', id: 'living_room' }, { areas, floors, labels })
      ).toEqual({ kind: 'area', id: 'living_room', name: 'Living Room', found: true });

      const floorsMap = Object.fromEntries(floors.map((f) => [f.floor_id, f]));
      expect(
        describeDynamicPageSource({ kind: 'floor', id: 'ground' }, { floors: floorsMap })
      ).toEqual({ kind: 'floor', id: 'ground', name: 'Ground Floor', found: true });

      const labelsMap = Object.fromEntries(labels.map((l) => [l.label_id, l]));
      expect(
        describeDynamicPageSource({ kind: 'label', id: 'desktop' }, { labels: labelsMap })
      ).toEqual({ kind: 'label', id: 'desktop', name: 'Desktop', found: true });

      expect(describeDynamicPageSource({ kind: 'label', id: 'deleted_tag' }, { labels })).toEqual({
        kind: 'label',
        id: 'deleted_tag',
        name: 'deleted_tag',
        found: false,
      });

      expect(describeDynamicPageSource(null, { areas })).toBeNull();
    });

    it('lists selectable entities for floors and labels', () => {
      expect(entitiesForFloor('ground', context)).toEqual([
        'light.living_direct',
        'switch.living_from_dev',
        'light.moved_to_kitchen',
        'switch.living_led_config',
        'sensor.living_rssi_diag',
        'sensor.explicit_diag_labeled',
        'switch.explicit_config_labeled',
      ]);
      expect(entitiesForLabel('desktop', context)).toEqual([
        'switch.living_from_dev',
        'light.moved_to_kitchen',
        'sensor.desk_temp',
        'switch.living_led_config',
        'sensor.living_rssi_diag',
        'sensor.explicit_diag_labeled',
        'switch.explicit_config_labeled',
      ]);
    });

    it('loadOptionalPageSources gracefully tolerates unauthorized or failing floor/label requests', async () => {
      const ok = await loadOptionalPageSources({
        request: jest.fn(({ type }) =>
          Promise.resolve({
            success: true,
            result:
              type === 'config/floor_registry/list'
                ? [{ floor_id: 'ground', name: 'Ground' }]
                : [{ label_id: 'desktop', name: 'Desktop' }],
          })
        ),
      });
      expect(ok).toEqual({
        floors: [{ floor_id: 'ground', name: 'Ground' }],
        labels: [{ label_id: 'desktop', name: 'Desktop' }],
      });

      const fallback = await loadOptionalPageSources(
        {
          request: jest.fn(() => Promise.reject(new Error('unauthorized'))),
        },
        { floors: [{ floor_id: 'cached', name: 'Cached' }], labels: [] }
      );
      expect(fallback).toEqual({
        floors: [{ floor_id: 'cached', name: 'Cached' }],
        labels: [],
      });
    });
  });
});
