const {
  SMALL_HOME_CONTROLS,
  STARTER_PAGE_SIZE,
  STARTER_QUICK_PICKS,
  defaultPageEntityIds,
  entityAreaIds,
  pickerRowDescriber,
  planStarter,
  selectableEntityIds,
  starterPageEntityIds,
  starterQuickPicks,
} = require('../../src/room-dashboard.js');
const {
  tenEntityHome,
  bungalow,
  houseWithoutRooms,
  largeHouse,
  statesById,
} = require('../fixtures/starter-homes.js');

// The Starter makes a newcomer's first page. These are the homes it is checked against: what it
// opens on, and what it ticks when nobody has told it anything (see tests/fixtures/starter-homes.js).
describe('the Starter in fixture homes', () => {
  const domainOf = (id) => id.split('.')[0];
  const nameOrder = (home) =>
    [...home.states]
      .sort((a, b) => a.attributes.friendly_name.localeCompare(b.attributes.friendly_name))
      .map((entity) => entity.entity_id);
  const plan = (home) => planStarter(home.areas, home.entities, home.devices, statesById(home));
  // What the dialog ticks with no room chosen: from every entity, in the order of its list.
  const firstPage = (home) => {
    const states = statesById(home);
    const listed = nameOrder(home).filter((id) =>
      selectableEntityIds(states, home.entities).includes(id)
    );
    return starterPageEntityIds(listed, home.entities, states);
  };
  const deviceOf = (home, id) => home.entities.find((entry) => entry.entity_id === id).device_id;

  it('builds homes of 10, 114 and 595 entities', () => {
    expect(tenEntityHome().states).toHaveLength(10);
    expect(houseWithoutRooms().states).toHaveLength(114);
    expect(largeHouse().states).toHaveLength(595);
    expect(largeHouse({ rooms: true }).states).toHaveLength(595);
    expect(houseWithoutRooms().areas).toEqual([]);
    expect(largeHouse().areas).toEqual([]);
    expect(largeHouse({ rooms: true }).areas).toHaveLength(30);
  });

  describe('a flat of 10 entities', () => {
    const home = tenEntityHome();

    it('opens on everything: a home this small fits on one page', () => {
      expect(plan(home)).toMatchObject({ mode: 'everything', controls: 7 });
    });

    it('puts every control on the first page, not one room of them', () => {
      const page = firstPage(home);

      expect([...page].sort()).toEqual(
        [
          'fan.bedroom_fan',
          'light.bedroom_ceiling',
          'light.bedside_lamp',
          'light.kitchen_light',
          'light.living_room_light',
          'media_player.living_room_tv',
          'switch.coffee_machine',
        ].sort()
      );
      // The light that is on, the TV and the kitchen were what one room left out.
      expect(page).toEqual(expect.arrayContaining(['light.living_room_light']));
    });

    it('orders it lights and switches first, the media player last', () => {
      expect(firstPage(home).map(domainOf)).toEqual([
        'light',
        'light',
        'light',
        'light',
        'switch',
        'fan',
        'media_player',
      ]);
    });

    it('still counts each room, for anyone who wants one room instead', () => {
      expect(plan(home).rooms).toEqual([
        { areaId: 'bedroom', name: 'Bedroom', count: 3 },
        { areaId: 'kitchen', name: 'Kitchen', count: 2 },
        { areaId: 'living_room', name: 'Living room', count: 2 },
      ]);
    });
  });

  describe('a bungalow, on the line between a small home and a bigger one', () => {
    it('is still a small home with 12 things to control, appliances among them', () => {
      const home = bungalow();

      expect(SMALL_HOME_CONTROLS).toBe(12);
      expect(plan(home)).toMatchObject({ mode: 'everything', controls: 12, startAreaId: '' });
      // Every one of them, which is more than the eight a chosen page holds.
      const page = starterPageEntityIds(nameOrder(home), home.entities, statesById(home), Infinity);
      expect(page).toHaveLength(12);
      expect(page.slice(-4)).toEqual([
        'vacuum.robot_vacuum',
        'humidifier.bathroom_dehumidifier',
        'water_heater.boiler',
        'media_player.living_room_tv',
      ]);
    });

    it('is a bigger home with a thirteenth: its rooms, and a page of eight', () => {
      const home = bungalow({ porchLight: true });

      expect(plan(home)).toMatchObject({ mode: 'rooms', controls: 13 });
      expect(firstPage(home)).toHaveLength(STARTER_PAGE_SIZE);
    });
  });

  describe('rooms that say little about the home', () => {
    it('leaves a room with nothing to control out of the rooms to tick', () => {
      const home = largeHouse({ rooms: true });
      home.areas.push({ area_id: 'shed', name: 'Shed' });
      home.states.push({
        entity_id: 'sensor.shed_temperature',
        state: '4',
        attributes: { friendly_name: 'Shed temperature' },
      });
      home.entities.push({ entity_id: 'sensor.shed_temperature', area_id: 'shed' });

      expect(plan(home).rooms).toHaveLength(30);
      expect(plan(home).rooms.map((room) => room.areaId)).not.toContain('shed');
    });

    it('does not open on the rooms when they hold less than half of the home', () => {
      // Somebody put one outlet in "Porch" and went no further.
      const home = houseWithoutRooms();
      home.areas.push({ area_id: 'porch', name: 'Porch' });
      home.devices.find((device) => device.id === 'device_socket_porch').area_id = 'porch';

      expect(plan(home)).toMatchObject({
        mode: 'entities',
        startAreaId: '',
        busiestAreaId: 'porch',
        rooms: [{ areaId: 'porch', name: 'Porch', count: 2 }],
      });
    });

    it('opens on the rooms when they hold half of it', () => {
      const home = largeHouse({ rooms: true });
      // The last fifteen of the thirty rooms lose theirs.
      const cleared = new Set(home.areas.slice(15).map((area) => area.area_id));
      home.devices.forEach((device) => {
        if (cleared.has(device.area_id)) device.area_id = null;
      });
      const starter = plan(home);
      const inRooms = starter.rooms.reduce((sum, room) => sum + room.count, 0);

      expect(starter.rooms).toHaveLength(15);
      expect(inRooms * 2).toBeGreaterThanOrEqual(starter.controls);
      expect(starter.mode).toBe('rooms');
    });
  });

  describe('a page chosen from more than fit', () => {
    const entity = (entity_id, state = 'off') => ({
      entity_id,
      state,
      attributes: { friendly_name: entity_id },
      last_changed: '2026-12-01T06:00:00.000Z',
    });
    const byId = (list) => Object.fromEntries(list.map((item) => [item.entity_id, item]));

    it('takes one thing from every device before a second from any', () => {
      // A six-gang switch heads the list; picks spread along it would take two of its six.
      const gang = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((name) => `switch.${name}`);
      const ids = [...gang, 'switch.b', 'switch.c'];
      const registry = [
        ...gang.map((entity_id) => ({ entity_id, device_id: 'gang' })),
        { entity_id: 'switch.b', device_id: 'b' },
        { entity_id: 'switch.c', device_id: 'c' },
      ];

      const page = starterPageEntityIds(ids, registry, byId(ids.map((id) => entity(id))), 4);

      expect(page).toHaveLength(4);
      expect(page).toEqual(expect.arrayContaining(['switch.b', 'switch.c']));
      expect(page.filter((id) => gang.includes(id))).toHaveLength(2);
    });

    it('keeps room for lights beside plugs that are always on', () => {
      const number = (index) => String(index).padStart(2, '0');
      const lights = Array.from({ length: 20 }, (_, index) => `light.lamp_${number(index)}`);
      const plugs = Array.from({ length: 6 }, (_, index) => `switch.plug_${number(index)}`);
      const rest = ['climate.heating', 'climate.cooling', 'media_player.tv'];
      const ids = [...lights, ...plugs, ...rest].sort();
      const states = byId([
        ...lights.map((id) => entity(id)),
        ...plugs.map((id) => entity(id, 'on')),
        ...rest.map((id) => entity(id)),
      ]);

      const page = starterPageEntityIds(ids, [], states);

      expect(page.map(domainOf)).toEqual([
        'light',
        'light',
        'light',
        'switch',
        'switch',
        'climate',
        'climate',
        'media_player',
      ]);
    });
  });

  describe.each([
    ['a house of 114 entities with no rooms', houseWithoutRooms],
    ['a large house of 595 entities with no rooms', largeHouse],
  ])('%s', (_name, build) => {
    const home = build();
    const page = firstPage(home);

    it('opens on its entities, too many for one page', () => {
      expect(plan(home)).toMatchObject({ mode: 'entities', rooms: [] });
      expect(plan(home).controls).toBeGreaterThan(SMALL_HOME_CONTROLS);
      expect(page).toHaveLength(STARTER_PAGE_SIZE);
    });

    it('is not the first eight names from A to Z', () => {
      const states = statesById(home);
      const alphabetical = defaultPageEntityIds(nameOrder(home), home.entities, states).slice(
        0,
        STARTER_PAGE_SIZE
      );
      const shared = page.filter((id) => alphabetical.includes(id));
      expect(shared.length).toBeLessThanOrEqual(2);
    });

    it('is mostly lights and switches, with at most one media player, at the end', () => {
      const domains = page.map(domainOf);
      expect(domains.filter((domain) => domain === 'light' || domain === 'switch').length).toBe(5);
      expect(domains.filter((domain) => domain === 'media_player')).toHaveLength(1);
      expect(domains.at(-1)).toBe('media_player');
      // Lights, then switches, then the rest.
      expect(domains.slice(0, 5)).toEqual([...domains.slice(0, 5)].sort());
    });

    it('starts from what is on', () => {
      const on = home.states
        .filter((entity) => entity.state === 'on' && domainOf(entity.entity_id) === 'light')
        .map((entity) => entity.entity_id);
      expect(on.length).toBeGreaterThan(0);
      expect(page).toEqual(expect.arrayContaining(on));
    });

    it('takes one thing from a device before a second', () => {
      const devices = page.map((id) => deviceOf(home, id));
      expect(new Set(devices).size).toBe(devices.length);
    });

    it('is spread through the house, not its first names', () => {
      const firstWords = new Set(
        page.map((id) => statesById(home)[id].attributes.friendly_name.split(' ')[0])
      );
      expect(firstWords.size).toBeGreaterThanOrEqual(5);
    });
  });

  describe('a house of 114 entities with no rooms', () => {
    it('prefers what was used last evening over what has not been touched', () => {
      const page = firstPage(houseWithoutRooms());
      expect(page).toEqual(
        expect.arrayContaining([
          'light.kitchen_ceiling',
          'light.living_room_lamp',
          'light.office_strip',
          'switch.office_outlet',
        ])
      );
      // What is doing something now, among the kinds a page has one or two of.
      expect(page).toEqual(expect.arrayContaining(['climate.central_heating']));
      expect(page.at(-1)).toBe('media_player.apple_tv');
    });
  });

  describe('a large house of 595 entities with its 30 rooms', () => {
    const home = largeHouse({ rooms: true });

    it('offers the rooms, each with how much there is to control in it', () => {
      const starter = plan(home);
      expect(starter.mode).toBe('rooms');
      expect(starter.rooms).toHaveLength(30);
      expect(starter.rooms.map((room) => room.name)).toEqual(
        [...starter.rooms.map((room) => room.name)].sort()
      );
      // Five lights, three switches and a blind everywhere; a speaker and a radiator in some.
      expect(starter.rooms.find((room) => room.name === 'Attic').count).toBe(11);
      expect(starter.rooms.find((room) => room.name === 'Basement').count).toBe(9);
      expect(starter.rooms.find((room) => room.name === 'Kitchen').count).toBe(11);
    });

    it('starts on the room with the most to control, and of those the one in use', () => {
      // Ten rooms have eleven; the kitchen is the one of them with a light on, the attic the
      // first by name.
      expect(plan(home).startAreaId).toBe('kitchen');
    });

    it('goes by name when rooms tie and nothing is on in any', () => {
      home.states.forEach((entity) => {
        if (entity.state === 'on') entity.state = 'off';
      });
      expect(plan(home).startAreaId).toBe('attic');
    });
  });
});

// The Starter's quick picks are rooms of the home it is opened in, never a list of likely names:
// "Office" in a home with no office named the page and left another room's entities on it.
describe("the Starter's quick picks", () => {
  const plan = (home) => planStarter(home.areas, home.entities, home.devices, statesById(home));

  it("are the flat's own rooms, each with something to control", () => {
    const picks = starterQuickPicks(plan(tenEntityHome()).rooms);

    expect(picks.map((room) => room.name)).toEqual(['Bedroom', 'Kitchen', 'Living room']);
    expect(picks.every((room) => room.count > 0)).toBe(true);
  });

  it('are none in a home with no rooms', () => {
    expect(starterQuickPicks(plan(houseWithoutRooms()).rooms)).toEqual([]);
  });

  it('are the rooms with the most to control when the home has many, in the order of the list', () => {
    const rooms = plan(largeHouse({ rooms: true })).rooms;
    const picks = starterQuickPicks(rooms);

    expect(picks).toHaveLength(STARTER_QUICK_PICKS);
    // Five rooms have eleven controls; the sixth pick is the first by name of those with ten.
    expect(picks.map((room) => [room.name, room.count])).toEqual([
      ['Attic', 11],
      ['Bathroom', 10],
      ['Cloakroom', 11],
      ['Entrance', 11],
      ['Kitchen', 11],
      ['Office', 11],
    ]);
  });

  it('prefer a room with more in it to one earlier in the list', () => {
    const rooms = [
      { areaId: 'attic', name: 'Attic', count: 1 },
      { areaId: 'kitchen', name: 'Kitchen', count: 4 },
      { areaId: 'lounge', name: 'Lounge', count: 2 },
    ];

    expect(starterQuickPicks(rooms, 2).map((room) => room.name)).toEqual(['Kitchen', 'Lounge']);
    expect(starterQuickPicks(rooms, 5)).toEqual(rooms);
  });
});

describe('what tells two picker rows of one name apart', () => {
  const rows = [
    { id: 'cover.garage_door', name: 'Garage door' },
    { id: 'cover.garage_door_2', name: 'Garage door' },
    { id: 'light.desk', name: 'Desk lamp' },
    { id: 'sensor.loose', name: 'Loose sensor' },
  ];
  const rooms = {
    'cover.garage_door': 'Garage',
    'cover.garage_door_2': 'Garage',
    'light.desk': 'Office',
  };
  const kinds = { cover: 'Cover', light: 'Light', sensor: 'Sensor' };
  const describe = (list, roomOf = (id) => rooms[id]) =>
    pickerRowDescriber(list, { roomOf, kindOf: (id) => kinds[id.split('.')[0]] });

  it('is the room and the kind for a name that only one row has', () => {
    const detail = describe(rows);

    expect(detail(rows[2])).toBe('Office · Light');
    // In no room: the kind alone, with nothing in front of it.
    expect(detail(rows[3])).toBe('Sensor');
  });

  it('is the room and the entity id for a name that more than one row has', () => {
    const detail = describe(rows);

    // The id where the kind would be: two of a name are usually of a kind.
    expect(detail(rows[0])).toBe('Garage · cover.garage_door');
    expect(detail(rows[1])).toBe('Garage · cover.garage_door_2');
  });

  it('keeps the room beside the id, which tells two of a name in two rooms apart at a glance', () => {
    const list = [
      { id: 'light.ceiling_light', name: 'Ceiling light' },
      { id: 'light.ceiling_light_2', name: 'Ceiling light' },
    ];
    const detail = describe(
      list,
      (id) => ({ 'light.ceiling_light': 'Kitchen', 'light.ceiling_light_2': 'Den' })[id]
    );

    expect(list.map(detail)).toEqual([
      'Kitchen · light.ceiling_light',
      'Den · light.ceiling_light_2',
    ]);
  });

  it('is the entity id alone for a repeated name in a list of one room', () => {
    expect(describe(rows, () => undefined)(rows[0])).toBe('cover.garage_door');
  });

  it('counts a name as repeated whatever its capitals and the spaces around it', () => {
    const list = [
      { id: 'sensor.a_battery', name: 'Battery' },
      { id: 'sensor.b_battery', name: ' battery ' },
    ];
    const detail = describe(list);

    expect(list.map(detail)).toEqual(['sensor.a_battery', 'sensor.b_battery']);
  });

  it('leaves the room out when nothing says which room, as in the list of one room', () => {
    expect(describe(rows, () => undefined)(rows[2])).toBe('Light');
    expect(pickerRowDescriber(rows)(rows[2])).toBe('');
  });

  it('finds an entity in its own room, else in the room of its device or of the device that one is part of', () => {
    const areas = entityAreaIds(
      [
        { entity_id: 'light.own', area_id: 'office', device_id: 'strip' },
        { entity_id: 'switch.on_device', area_id: null, device_id: 'strip' },
        { entity_id: 'switch.on_child', device_id: 'outlet' },
        { entity_id: 'sensor.nowhere', device_id: 'loose' },
        { entity_id: 'sensor.no_device' },
      ],
      [
        { id: 'strip', area_id: 'garage', parent_device_id: null },
        { id: 'outlet', area_id: null, parent_device_id: 'strip' },
        { id: 'loose', area_id: null, parent_device_id: null },
      ]
    );

    expect(Object.fromEntries(areas)).toEqual({
      'light.own': 'office',
      'switch.on_device': 'garage',
      'switch.on_child': 'garage',
    });
  });
});
