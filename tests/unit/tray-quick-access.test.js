/**
 * @jest-environment node
 */

const {
  MAX_TRAY_QUICK_ACCESS_ITEMS,
  buildTrayQuickAccessItems,
  buildTrayQuickAccessMenuItems,
  sanitizeTrayQuickAccessItems,
} = require('../../src/tray-quick-access.cjs');

describe('tray Quick Access submenu', () => {
  test('selects safe actionable favorite entities, prioritizing the active page', () => {
    const config = {
      activeTabId: 'office',
      customTabs: [
        { id: 'living', name: 'Living', entityIds: ['scene.movie', 'lock.front_door'] },
        { id: 'office', name: 'Office', entityIds: ['light.desk', 'sensor.temp', 'switch.fan'] },
      ],
      favoriteEntities: ['light.desk', 'scene.movie', 'alarm_control_panel.home'],
      customEntityNames: { 'light.desk': 'Desk Lamp' },
    };
    const states = {
      'light.desk': { entity_id: 'light.desk', state: 'on', attributes: {} },
      'sensor.temp': { entity_id: 'sensor.temp', state: '21.5', attributes: {} },
      'switch.fan': { entity_id: 'switch.fan', state: 'off', attributes: { friendly_name: 'Fan' } },
      'scene.movie': {
        entity_id: 'scene.movie',
        state: 'scening',
        attributes: { friendly_name: 'Movie Time' },
      },
      'lock.front_door': { entity_id: 'lock.front_door', state: 'locked', attributes: {} },
      'alarm_control_panel.home': {
        entity_id: 'alarm_control_panel.home',
        state: 'disarmed',
        attributes: {},
      },
    };

    const items = buildTrayQuickAccessItems(config, states);
    expect(items).toEqual([
      { entityId: 'light.desk', label: 'Desk Lamp', isToggle: true, checked: true },
      { entityId: 'switch.fan', label: 'Fan', isToggle: true, checked: false },
      { entityId: 'scene.movie', label: 'Movie Time', isToggle: false, checked: false },
    ]);
  });

  test('leaves out what a slip of the mouse should not set off', () => {
    const ids = [
      'lock.front_door',
      'alarm_control_panel.home',
      'cover.garage_door',
      'valve.water_main',
      'siren.hallway',
    ];
    const states = Object.fromEntries(
      ids.map((id) => [id, { entity_id: id, state: 'off', attributes: { supported_features: 3 } }])
    );
    expect(buildTrayQuickAccessItems({ favoriteEntities: ids }, states)).toEqual([]);
    // Main checks the list again: a renderer cannot put one of them in the menu either.
    expect(
      sanitizeTrayQuickAccessItems(ids.map((entityId) => ({ entityId, label: entityId })))
    ).toEqual([]);
  });

  test('sanitizes IPC payloads and caps item count', () => {
    const raw = [
      { entityId: 'lock.front', label: 'Front Lock', isToggle: true, checked: true },
      ...Array.from({ length: MAX_TRAY_QUICK_ACCESS_ITEMS + 5 }, (_, index) => ({
        entityId: `light.lamp_${index}`,
        label: `Lamp ${index}`,
        isToggle: true,
        checked: index % 2 === 0,
      })),
    ];

    const sanitized = sanitizeTrayQuickAccessItems(raw);
    expect(sanitized).toHaveLength(MAX_TRAY_QUICK_ACCESS_ITEMS);
    expect(sanitized.some((item) => item.entityId === 'lock.front')).toBe(false);
  });

  test('builds an Electron submenu and forwards entity triggers', () => {
    const onTrigger = jest.fn();
    const menuItems = buildTrayQuickAccessMenuItems(
      [
        { entityId: 'light.desk', label: 'Desk Lamp', isToggle: true, checked: true },
        { entityId: 'scene.movie', label: 'Movie Time', isToggle: false, checked: false },
      ],
      { t: (k) => k, onTrigger }
    );

    expect(menuItems).toHaveLength(1);
    expect(menuItems[0].label).toBe('Quick Access');
    expect(menuItems[0].submenu).toHaveLength(2);
    expect(menuItems[0].submenu[0]).toMatchObject({
      label: 'Desk Lamp',
      type: 'checkbox',
      checked: true,
    });
    expect(menuItems[0].submenu[1]).toMatchObject({ label: 'Movie Time' });

    menuItems[0].submenu[0].click();
    menuItems[0].submenu[1].click();
    expect(onTrigger).toHaveBeenNthCalledWith(1, 'light.desk');
    expect(onTrigger).toHaveBeenNthCalledWith(2, 'scene.movie');
  });
});
