const {
  blurFocusedControlsOnDisable,
  mockElectronAPI,
  mockRequest,
  ui,
  state,
  dialogs,
} = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  describe('starter dashboard builder', () => {
    const flush = async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    };
    // The search narrows the list a moment after typing pauses (150 ms), on the test's clock.
    const SEARCH_DELAY_MS = 150;
    const typeSearch = (text) => {
      const search = document.querySelector('.room-device-search');
      search.value = text;
      search.dispatchEvent(new Event('input'));
    };
    const searchFor = (text) => {
      jest.useFakeTimers();
      try {
        typeSearch(text);
        jest.advanceTimersByTime(SEARCH_DELAY_MS);
      } finally {
        jest.useRealTimers();
      }
    };
    const entities = [
      { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk lamp' } },
      {
        entity_id: 'sensor.temperature',
        state: '21',
        attributes: { friendly_name: 'Temperature' },
      },
      { entity_id: 'switch.offline', state: 'unavailable', attributes: {} },
    ];
    it('uses recovered states when retrying ordinary room loading and selecting rooms later', async () => {
      const connection = require('../../src/websocket.js').isConnected;
      connection.mockReturnValue(false);
      ui.showAddPageModal();
      mockRequest.mockRejectedValueOnce(new Error('Disconnected'));
      const loadRooms = document.querySelector('.room-dashboard button');
      await loadRooms.onclick();
      expect(loadRooms.textContent).toBe('Retry');

      connection.mockReturnValue(true);
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
            'config/entity_registry/list': [
              { entity_id: 'light.desk', area_id: 'office' },
              { entity_id: 'sensor.temperature', area_id: 'office' },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );
      const loading = loadRooms.onclick();
      state.setStates({ 'light.desk': entities[0] });
      await loading;
      const room = document.querySelector('#add-page-room');
      room.value = 'office';
      room.onchange();
      expect(document.querySelector('input[value="light.desk"]')).not.toBeNull();
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain('Desk lamp');

      // Another snapshot replaces the map after registry loading has finished.
      state.setStates({ 'sensor.temperature': entities[1] });
      room.onchange();
      expect(document.querySelector('input[value="light.desk"]')).toBeNull();
      expect(document.querySelector('input[value="sensor.temperature"]')).not.toBeNull();
      // Sensors are offered but not preselected, the same as in first-run setup.
      expect(document.querySelectorAll('.room-preview-tile')).toHaveLength(0);
      expect(document.querySelector('.room-device-search').hidden).toBe(false);
      // It takes entity names and ids, which are not words to spellcheck or capitalize.
      expect(document.querySelector('.room-device-search').spellcheck).toBe(false);
      expect(document.querySelector('.room-device-search').getAttribute('autocapitalize')).toBe(
        'off'
      );
    });

    it('opens the unscoped starter list on the controllable entities, and keeps ticks when the rest is shown', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? {
                success: true,
                result: [
                  ...entities,
                  { entity_id: 'person.me', state: 'home', attributes: {} },
                  { entity_id: 'update.core', state: 'off', attributes: {} },
                ],
              }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const values = () =>
        [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value);

      // Persons, updates and sensors are not what a first page is made of.
      expect(values()).toEqual(['light.desk', 'switch.offline']);

      document.querySelector('input[value="switch.offline"]').click();
      document.querySelector('.room-show-all input').click();
      // What is suggested first, then in the order of the names the rows show ("core", "me",
      // "offline", "Temperature").
      expect(values()).toEqual([
        'light.desk',
        'update.core',
        'person.me',
        'switch.offline',
        'sensor.temperature',
      ]);
      expect(
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        )
      ).toEqual(['light.desk', 'switch.offline']);

      document.querySelector('.room-show-all input').click();
      expect(values()).toEqual(['light.desk', 'switch.offline']);
    });

    describe('opened by the wizard, straight after sign-in', () => {
      beforeEach(() => {
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve(
            type === 'get_states'
              ? { success: true, result: entities }
              : { success: false, error: { code: 'unauthorized' } }
          )
        );
      });

      it('says the connection is saved and what the dialog is for', async () => {
        ui.showAddPageModal({ starter: true, firstRun: true });
        await flush();

        const modal = document.getElementById('add-page-modal');
        const intro = modal.querySelector('#add-page-intro');
        expect(intro.textContent).toBe(
          'Your connection is saved. Choose what goes on your first page. You can change it later.'
        );
        // Read after the dialog's name, and above the first field.
        expect(modal.getAttribute('aria-describedby')).toContain('add-page-intro');
        expect(modal.querySelector('.modal-body').firstElementChild).toBe(intro);
      });

      it('offers Skip for now where another dialog says Cancel, and it closes like Cancel', async () => {
        ui.showAddPageModal({ starter: true, firstRun: true });
        await flush();

        const skip = document.getElementById('add-page-cancel-btn');
        expect(skip.textContent).toBe('Skip for now');
        skip.click();
        await flush();

        expect(document.getElementById('add-page-modal')).toBeNull();
        expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      });

      it('says neither when it is opened from the dashboard', async () => {
        ui.showAddPageModal({ starter: true });
        await flush();

        const modal = document.getElementById('add-page-modal');
        expect(modal.querySelector('#add-page-intro')).toBeNull();
        expect(modal.hasAttribute('aria-describedby')).toBe(false);
        expect(document.getElementById('add-page-cancel-btn').textContent).toBe('Cancel');
      });
    });

    it('keeps the ticks on entities the list stops showing, for when it shows them again', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? { success: true, result: entities }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const showAll = document.querySelector('.room-show-all input');
      const ticked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );

      showAll.click();
      document.querySelector('input[value="sensor.temperature"]').click();
      expect(ticked()).toEqual(['light.desk', 'sensor.temperature']);

      // Hiding the sensors takes its row away, and it is not part of the page while hidden.
      showAll.click();
      expect(document.querySelector('input[value="sensor.temperature"]')).toBeNull();
      expect(ticked()).toEqual(['light.desk']);

      // Showing them again is not a new list: the tick is still there.
      showAll.click();
      expect(ticked()).toEqual(['light.desk', 'sensor.temperature']);
    });

    it('keeps a default that was unticked unticked, and forgets hidden ticks when the room changes', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? { success: true, result: entities }
            : {
                success: true,
                result: {
                  'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
                  'config/entity_registry/list': [
                    { entity_id: 'light.desk', area_id: 'office' },
                    { entity_id: 'sensor.temperature', area_id: 'office' },
                  ],
                  'config/device_registry/list': [],
                }[type],
              }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const room = document.querySelector('#add-page-room');
      room.value = '';
      room.onchange();
      const showAll = document.querySelector('.room-show-all input');
      const ticked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );

      // Turning something off is a choice too, and showing more entities does not undo it.
      document.querySelector('input[value="light.desk"]').click();
      showAll.click();
      expect(ticked()).toEqual([]);

      document.querySelector('input[value="sensor.temperature"]').click();
      showAll.click();
      // A different room is a different list, which starts again from its own suggestions.
      room.value = 'office';
      room.onchange();
      room.value = '';
      room.onchange();
      showAll.click();
      expect(ticked()).toEqual(['light.desk']);
    });

    it('does not offer the switch when every entity is already shown', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? {
                success: true,
                result: entities.filter((entity) => entity.entity_id.startsWith('light')),
              }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();

      expect(document.querySelector('.room-show-all').hidden).toBe(true);
    });

    it('falls back to the entities for non-admins, previews selection, and saves additively', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'existing', name: 'Existing', entityIds: ['light.kept'] }],
        activeTabId: 'existing',
      });
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states'
            ? { success: true, result: entities }
            : { success: false, error: { code: 'unauthorized' } }
        )
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('#add-page-name').value).toBe('My entities');
      // It opens on what a first page is made of; the sensor and the button wait behind a switch.
      expect(
        [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value)
      ).toEqual(['light.desk', 'switch.offline']);
      const showAll = document.querySelector('.room-show-all input');
      expect(showAll.closest('label').hidden).toBe(false);
      showAll.click();
      expect(document.querySelectorAll('.room-entity-list input')).toHaveLength(3);
      expect(document.querySelectorAll('.room-entity-list input:checked')).toHaveLength(1);
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
        'Desk lamp — On'
      );
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'Rooms are unavailable. Choose from your entities instead.'
      );
      // One noun for what the list holds: the option, the search and the status all say entities.
      expect(document.querySelector('#add-page-room option[value=""]').textContent).toBe(
        'All entities'
      );
      const searchBox = document.querySelector('.room-device-search');
      expect(searchBox.placeholder).toBe('Search entities');
      expect(searchBox.getAttribute('aria-label')).toBe('Search entities');
      const preview = document.querySelector('.room-dashboard-preview');
      const count = preview.querySelector('[role="status"]');
      expect(count.textContent).toBe('Page preview: 1 entity');
      const sensor = document.querySelector('input[value="sensor.temperature"]');
      const changes = new MutationObserver(() => {});
      changes.observe(preview, { childList: true });
      sensor.click();
      const removed = changes.takeRecords().flatMap((record) => [...record.removedNodes]);
      changes.disconnect();
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
        'Room Temp — 21'
      );
      // Only the count is a live region: the rows under it are rebuilt on every toggle, and would
      // be read out again each time if the whole preview were one.
      expect(preview.hasAttribute('aria-live')).toBe(false);
      expect(preview.querySelectorAll('[role="status"]')).toHaveLength(1);
      // It is the same node, changed in place and never taken out. A live region that is removed
      // and put back is announced unreliably, so the update would be missed.
      expect(preview.querySelector('[role="status"]')).toBe(count);
      expect(removed).not.toContain(count);
      expect(count.textContent).toBe('Page preview: 2 entities');
      searchFor('desk');
      // The search draws the rows that match; a tick on one it leaves out still counts.
      expect(document.querySelector('input[value="sensor.temperature"]')).toBeNull();
      expect(document.querySelector('input[value="light.desk"]').checked).toBe(true);
      expect(count.textContent).toBe('Page preview: 2 entities');
      document.querySelector('#add-page-save-btn').click();
      await flush();
      expect(state.CONFIG.customTabs.find((page) => page.id === 'existing').entityIds).toEqual([
        'light.kept',
      ]);
      expect(state.CONFIG.customTabs.find((page) => page.name === 'My entities').entityIds).toEqual(
        ['light.desk', 'sensor.temperature']
      );
    });
    const registryResponses = (overrides = {}) =>
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: [
              ...entities,
              { entity_id: 'light.stove', state: 'off', attributes: { friendly_name: 'Stove' } },
              { entity_id: 'button.restart', state: 'unknown', attributes: {} },
            ],
            'config/area_registry/list': [
              { area_id: 'office', name: 'Office' },
              { area_id: 'kitchen', name: 'Kitchen' },
            ],
            'config/entity_registry/list': [
              { entity_id: 'light.desk', area_id: 'office' },
              { entity_id: 'sensor.temperature', area_id: 'office' },
              { entity_id: 'button.restart', area_id: 'office' },
              { entity_id: 'light.stove', area_id: 'kitchen' },
            ],
            'config/device_registry/list': [],
            ...overrides,
          }[type],
        })
      );

    it('fills the empty first page instead of adding another page beside it', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
      });
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      document.querySelector('#add-page-save-btn').click();
      await flush();
      // Two lights in two rooms: a home this small goes on its first page whole.
      expect(state.CONFIG.customTabs).toEqual([
        { id: 'default', name: 'My entities', entityIds: ['light.desk', 'light.stove'] },
      ]);
    });

    it('says a page was added when it fills the only page, and lands focus on that page', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
      });
      state.setStates({
        'light.stove': { entity_id: 'light.stove', state: 'off', attributes: {} },
      });
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      document.querySelector('#add-page-save-btn').click();
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));

      // To the person this is their first page, made just now. The empty page it filled was the
      // app's own.
      expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
      expect(dialogs.showToast).not.toHaveBeenCalledWith('Page updated', 'success', 1600);
      // The launcher (the empty-dashboard button) is gone; focus lands on the new page's tile.
      expect(document.activeElement).not.toBe(document.body);
      expect(
        document.activeElement.closest('[data-entity-id="light.stove"]') ||
          document.activeElement.closest('#quick-controls')
      ).not.toBeNull();
    });

    it('says when the device search matches nothing, then brings the hint back', async () => {
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      const status = document.querySelector('.room-dashboard [role="status"]');
      const hint = status.textContent;

      searchFor('nothing like this');
      expect(status.textContent).toBe('No matching entities found.');

      searchFor('sto');
      expect(status.textContent).toBe(hint);
    });

    describe('quick picks in the Starter', () => {
      const chipsGroup = () => document.querySelector('.qa-add-chips').closest('.form-group');
      const chipNames = () =>
        [...document.querySelectorAll('.qa-add-chip')].map((chip) => chip.textContent);

      it('are the rooms of this home, and wait for them to load', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        // Nothing to pick from yet, and no list of likely rooms in the meantime.
        expect(chipsGroup().hidden).toBe(true);
        expect(chipNames()).toEqual([]);

        await flush();

        expect(chipsGroup().hidden).toBe(false);
        expect(chipNames()).toEqual(['Kitchen', 'Office']);
      });

      it('leave out a room with nothing to control', async () => {
        registryResponses({
          'config/area_registry/list': [
            { area_id: 'office', name: 'Office' },
            { area_id: 'kitchen', name: 'Kitchen' },
            { area_id: 'garage', name: 'Garage' },
          ],
          'config/entity_registry/list': [
            { entity_id: 'light.desk', area_id: 'office' },
            { entity_id: 'light.stove', area_id: 'kitchen' },
            { entity_id: 'sensor.temperature', area_id: 'garage' },
          ],
        });
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipNames()).toEqual(['Kitchen', 'Office']);
      });

      it('are not offered in a home with no rooms', async () => {
        registryResponses({
          'config/area_registry/list': [],
          'config/entity_registry/list': [],
        });
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipsGroup().hidden).toBe(true);
        expect(chipNames()).toEqual([]);
        // The page name is still followed by the list: the rule between them stays.
        expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(false);
      });

      it('are not offered when the rooms cannot be loaded', async () => {
        mockRequest.mockImplementation(({ type }) =>
          type === 'get_states'
            ? Promise.resolve({ success: true, result: entities })
            : Promise.resolve({ success: false })
        );
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipsGroup().hidden).toBe(true);
        expect(chipNames()).toEqual([]);
      });

      it('are the rooms of this home for an empty page beside other pages too', async () => {
        state.setConfig({
          ...state.CONFIG,
          customTabs: [
            { id: 'spare', name: 'Spare', entityIds: [] },
            { id: 'home', name: 'Home', entityIds: ['light.desk'] },
          ],
          activeTabId: 'spare',
        });
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(chipNames()).toEqual(['Kitchen', 'Office']);
      });
    });

    describe('quick picks when adding an ordinary page', () => {
      const likely = ['Living Room', 'Bedroom', 'Kitchen', 'Office', 'Bathroom', 'Garage'];
      // An ordinary page is made from the states the dashboard already has.
      const haveStates = () =>
        state.setStates(
          Object.fromEntries(
            [
              ...entities,
              { entity_id: 'light.stove', state: 'off', attributes: { friendly_name: 'Stove' } },
            ].map((entity) => [entity.entity_id, entity])
          )
        );
      const chipNames = () =>
        [...document.querySelectorAll('.qa-add-chip')].map((chip) => chip.textContent);
      const room = () => document.querySelector('#add-page-room');
      const tickedIds = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );

      it('are likely names until the rooms are in, then the rooms of this home', async () => {
        registryResponses();
        ui.showAddPageModal();
        expect(chipNames()).toEqual(likely);

        await flush();

        // "Bedroom" in a home with a kitchen and an office named the page and nothing else.
        expect(chipNames()).toEqual(['Kitchen', 'Office']);
        expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(false);
      });

      it('stay likely names in a home with no rooms, where they only name the page', async () => {
        registryResponses({ 'config/area_registry/list': [] });
        ui.showAddPageModal();
        await flush();

        expect(chipNames()).toEqual(likely);
        document.querySelector('.qa-add-chip[data-name="Office"]').click();
        expect(document.querySelector('#add-page-name').value).toBe('Office');
        expect(room().value).toBe('');
      });

      it('never leave another room and its entities under the name of the pick', async () => {
        registryResponses();
        haveStates();
        ui.showAddPageModal();
        await flush();
        room().value = 'kitchen';
        room().onchange();
        expect(tickedIds()).toEqual(['light.stove']);

        document.querySelector('.qa-add-chip[data-name="Office"]').click();

        expect(document.querySelector('#add-page-name').value).toBe('Office');
        expect(room().value).toBe('office');
        expect(tickedIds()).toEqual(['light.desk']);
      });

      it('offer a room with nothing to control too, after the ones with something', async () => {
        registryResponses({
          'config/area_registry/list': [
            { area_id: 'attic', name: 'Attic' },
            { area_id: 'office', name: 'Office' },
            { area_id: 'kitchen', name: 'Kitchen' },
          ],
        });
        haveStates();
        ui.showAddPageModal();
        await flush();

        // In the order of their names: with three rooms all of them fit.
        expect(chipNames()).toEqual(['Attic', 'Kitchen', 'Office']);
      });

      it('tell two rooms of one name apart by the room, not by the name', async () => {
        registryResponses({
          'config/area_registry/list': [
            { area_id: 'den_up', name: 'Den' },
            { area_id: 'den_down', name: 'Den' },
          ],
          'config/entity_registry/list': [
            { entity_id: 'light.desk', area_id: 'den_up' },
            { entity_id: 'light.stove', area_id: 'den_down' },
          ],
        });
        haveStates();
        ui.showAddPageModal();
        await flush();
        const chips = [...document.querySelectorAll('.qa-add-chip')];
        expect(chips.map((chip) => chip.textContent)).toEqual(['Den', 'Den']);

        chips[1].click();
        expect(room().value).toBe(chips[1].dataset.area);
        const second = tickedIds();
        chips[0].click();
        expect(room().value).toBe(chips[0].dataset.area);

        expect(chips[0].dataset.area).not.toBe(chips[1].dataset.area);
        expect(tickedIds()).not.toEqual(second);
      });
    });

    describe('what a row says under its name', () => {
      const row = (id) =>
        document.querySelector(`.room-entity-list input[value="${id}"]`).closest('label');
      const detailOf = (id) => row(id).querySelector('.room-entity-detail')?.textContent;

      it('is the room and the kind of entity, in a list of the whole home', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(row('light.desk').querySelector('.room-entity-name').textContent).toBe('Desk lamp');
        expect(detailOf('light.desk')).toBe('Office · Light');
        expect(detailOf('light.stove')).toBe('Kitchen · Light');
        // In no room: the kind alone.
        expect(detailOf('switch.offline')).toBe('Switch');
        // Read out as one name, the two lines have a space between them.
        expect(row('light.desk').textContent).toBe('Desk lamp Office · Light');
      });

      it('leaves the room out of the list of one room, where every row would repeat it', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        const room = document.querySelector('#add-page-room');
        room.value = 'office';
        room.onchange();

        expect(detailOf('light.desk')).toBe('Light');
        expect(detailOf('sensor.temperature')).toBe('Sensor');
      });

      it('is the entity id for a name that another row has', async () => {
        const door = (id) => ({
          entity_id: id,
          state: 'closed',
          attributes: { friendly_name: 'Garage door' },
        });
        registryResponses({
          get_states: [...entities, door('cover.garage_door'), door('cover.garage_door_2')],
          'config/area_registry/list': [{ area_id: 'garage', name: 'Garage' }],
          'config/entity_registry/list': [
            { entity_id: 'cover.garage_door', area_id: 'garage' },
            { entity_id: 'cover.garage_door_2', area_id: 'garage' },
            { entity_id: 'light.desk', area_id: 'garage' },
          ],
        });
        ui.showAddPageModal({ starter: true });
        await flush();

        // Same name, same room, same kind: the id tells the two doors apart, where the kind was.
        expect(detailOf('cover.garage_door')).toBe('Garage · cover.garage_door');
        expect(detailOf('cover.garage_door_2')).toBe('Garage · cover.garage_door_2');
        expect(detailOf('light.desk')).toBe('Garage · Light');

        // A search that leaves one of them on screen does not make its name the only one.
        searchFor('garage_door_2');
        expect(document.querySelector('input[value="cover.garage_door"]')).toBeNull();
        expect(detailOf('cover.garage_door_2')).toBe('Garage · cover.garage_door_2');
      });

      it('is searched too: a room finds its rows in a list of the whole home', async () => {
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        const shown = () =>
          [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value);

        searchFor('Kitchen');
        expect(shown()).toEqual(['light.stove']);

        // Not loosely: "office" is no reason to list the kitchen's light.
        searchFor('offce');
        expect(shown()).toEqual([]);
      });

      it('is there when adding an ordinary page from a room too', async () => {
        registryResponses();
        state.setStates(Object.fromEntries(entities.map((entity) => [entity.entity_id, entity])));
        ui.showAddPageModal();
        await flush();
        const room = document.querySelector('#add-page-room');
        room.value = 'office';
        room.onchange();

        expect(detailOf('light.desk')).toBe('Light');
      });
    });

    it('lets a room chosen after a quick pick rename the page, also when the pick was the room already open', async () => {
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      const room = document.querySelector('#add-page-room');
      const name = document.querySelector('#add-page-name');
      room.value = 'kitchen';
      room.onchange();
      // A name of the person's own, then the pick for the room that is already chosen.
      name.value = 'Upstairs';
      name.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.qa-add-chip[data-name="Kitchen"]').click();
      expect(name.value).toBe('Kitchen');

      room.value = 'office';
      room.onchange();

      // "Kitchen" over the office's lamp would be the wrong name: it was the dialog's, not typed.
      expect(name.value).toBe('Office');
    });

    it('makes a quick pick choose its room, not just the name', async () => {
      registryResponses();
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('#add-page-room').value).toBe('');
      document.querySelector('.qa-add-chip[data-name="Office"]').click();
      expect(document.querySelector('#add-page-room').value).toBe('office');
      expect(document.querySelector('#add-page-name').value).toBe('Office');
      expect(
        [...document.querySelectorAll('.room-entity-list input')].map((input) => input.value)
      ).toEqual(['light.desk', 'button.restart', 'sensor.temperature']);
    });

    it('preselects the same controllable devices when adding an ordinary page', async () => {
      registryResponses();
      state.setStates(
        Object.fromEntries(
          [
            ...entities,
            { entity_id: 'button.restart', state: '2026-09-01T00:00:00Z', attributes: {} },
          ].map((entity) => [entity.entity_id, entity])
        )
      );
      ui.showAddPageModal();
      await flush();
      expect(document.querySelector('.room-device-search').hidden).toBe(true);
      const room = document.querySelector('#add-page-room');
      room.value = 'office';
      room.onchange();
      expect(
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        )
      ).toEqual(['light.desk']);
      expect(document.querySelector('.room-device-search').hidden).toBe(false);
      searchFor('temp');
      expect(document.querySelector('input[value="light.desk"]')).toBeNull();
      expect(document.querySelector('input[value="sensor.temperature"]')).not.toBeNull();
    });

    it('explains refused room access without offering a retry that cannot work', async () => {
      mockRequest.mockResolvedValue({ success: false, error: { code: 'unauthorized' } });
      ui.showAddPageModal();
      await flush();
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'Room information is unavailable. Check your Home Assistant permissions.'
      );
      expect(document.querySelector('.room-dashboard button').hidden).toBe(true);
    });

    it('tells admins with no rooms apart from users who cannot read them', async () => {
      registryResponses({ 'config/area_registry/list': [] });
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'No rooms are set up in Home Assistant yet. Choose from your entities instead.'
      );
    });

    it('opens a small home on all of it, with its rooms to choose from, and lets users cancel without saving', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: entities,
            'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
            'config/entity_registry/list': [{ entity_id: 'light.desk', area_id: 'office' }],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      const room = document.querySelector('#add-page-room');
      expect(room.value).toBe('');
      expect(room.hidden).toBe(false);
      expect(document.querySelector('.starter-room-list').hidden).toBe(true);
      expect(document.querySelector('#add-page-name').value).toBe('My entities');
      room.value = 'office';
      room.onchange();
      expect(document.querySelector('#add-page-name').value).toBe('Office');
      document.querySelector('#add-page-cancel-btn').click();
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(document.querySelector('#add-page-modal')).toBeNull();
    });
    it('ticks no device setting, in the whole home or in a room', async () => {
      const homeStates = [
        { entity_id: 'switch.attic_led_indicator', state: 'on', attributes: {} },
        { entity_id: 'light.kitchen_ceiling', state: 'on', attributes: {} },
        { entity_id: 'switch.kitchen_child_lock', state: 'off', attributes: {} },
        { entity_id: 'sensor.kitchen_temperature', state: '21', attributes: {} },
      ];
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: homeStates,
            'config/area_registry/list': [
              { area_id: 'attic', name: 'Attic' },
              { area_id: 'kitchen', name: 'Kitchen' },
            ],
            'config/entity_registry/list': [
              {
                entity_id: 'switch.attic_led_indicator',
                area_id: 'attic',
                entity_category: 'config',
              },
              { entity_id: 'light.kitchen_ceiling', area_id: 'kitchen' },
              {
                entity_id: 'switch.kitchen_child_lock',
                area_id: 'kitchen',
                entity_category: 'config',
              },
              { entity_id: 'sensor.kitchen_temperature', area_id: 'kitchen' },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();

      const checked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );
      // One light is all this home has to control: the first page is that light.
      expect(document.querySelector('#add-page-room').value).toBe('');
      expect(checked()).toEqual(['light.kitchen_ceiling']);

      const room = document.querySelector('#add-page-room');
      room.value = 'kitchen';
      room.onchange();
      expect(document.querySelector('#add-page-name').value).toBe('Kitchen');
      expect(checked()).toEqual(['light.kitchen_ceiling']);
      // The setting is still listed for anyone who wants it.
      expect(document.querySelector('input[value="switch.kitchen_child_lock"]')).not.toBeNull();
    });

    it('shows All entities when no room has anything to control', async () => {
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: entities,
            'config/area_registry/list': [{ area_id: 'office', name: 'Office' }],
            'config/entity_registry/list': [{ entity_id: 'sensor.temperature', area_id: 'office' }],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();

      expect(document.querySelector('#add-page-room').value).toBe('');
      // One noun with the list it names: the page is of entities.
      expect(document.querySelector('#add-page-name').value).toBe('My entities');
    });

    it('excludes hidden and disabled devices from All entities and its defaults', async () => {
      const states = [
        ...entities,
        { entity_id: 'light.hidden', state: 'on', attributes: {} },
        { entity_id: 'light.disabled', state: 'on', attributes: {} },
      ];
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            get_states: states,
            'config/area_registry/list': [],
            'config/entity_registry/list': [
              { entity_id: 'light.hidden', hidden_by: 'user' },
              { entity_id: 'light.disabled', disabled_by: 'integration' },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );
      ui.showAddPageModal({ starter: true });
      await flush();
      document.querySelector('.room-show-all input').click();
      expect(document.querySelectorAll('.room-entity-list input')).toHaveLength(3);
      expect(document.querySelector('input[value="light.hidden"]')).toBeNull();
      expect(document.querySelector('input[value="light.disabled"]')).toBeNull();
      expect(document.querySelectorAll('.room-entity-list input:checked')).toHaveLength(1);
    });
    it('waits for authentication before requesting devices and stops waiting after cancel', async () => {
      jest.useFakeTimers();
      const connection = require('../../src/websocket.js').isConnected;
      connection.mockReturnValue(false);
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve(
          type === 'get_states' ? { success: true, result: entities } : { success: false }
        )
      );
      ui.showAddPageModal({ starter: true });
      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
        'Connecting to Home Assistant...'
      );
      expect(mockRequest).not.toHaveBeenCalled();
      expect(document.querySelector('#add-page-save-btn').disabled).toBe(true);
      connection.mockReturnValue(true);
      await jest.advanceTimersByTimeAsync(100);
      await flush();
      expect(document.querySelectorAll('.room-entity-list input')).toHaveLength(2);
      expect(document.querySelector('#add-page-save-btn').disabled).toBe(false);
      document.querySelector('#add-page-cancel-btn').click();
      connection.mockReturnValue(false);
      mockRequest.mockClear();
      ui.showAddPageModal({ starter: true });
      document.querySelector('#add-page-cancel-btn').click();
      connection.mockReturnValue(true);
      await jest.advanceTimersByTimeAsync(200);
      expect(mockRequest).not.toHaveBeenCalled();
      jest.useRealTimers();
    });
    it('offers an enabled retry after a connection timeout', async () => {
      jest.useFakeTimers();
      require('../../src/websocket.js').isConnected.mockReturnValue(false);
      ui.showAddPageModal({ starter: true });
      await jest.advanceTimersByTimeAsync(15000);
      expect(document.querySelector('.room-dashboard button').textContent).toBe('Retry');
      expect(document.querySelector('.room-dashboard button').disabled).toBe(false);
      expect(mockRequest).not.toHaveBeenCalled();
      jest.useRealTimers();
    });
    describe('in a home with a thousand entities', () => {
      const many = Array.from({ length: 1000 }, (_, index) => ({
        entity_id: `light.device_${String(index).padStart(4, '0')}`,
        state: 'off',
        attributes: {},
      }));
      const rows = () => document.querySelectorAll('.room-entity-list input');
      beforeEach(() => {
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve(
            type === 'get_states' ? { success: true, result: many } : { success: false }
          )
        );
      });

      it('draws the first hundred and says how many there are, and keeps every tick', async () => {
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(rows()).toHaveLength(100);
        expect(document.querySelector('.room-list-note').textContent).toBe(
          'Showing the first 100 of 1,000 entities. Type to narrow them.'
        );
        // Eight are suggested from along the thousand, and head the list where they can be seen.
        expect(
          [...rows()].slice(0, 9).map((input) => [input.value.slice(-4), input.checked])
        ).toEqual([
          ['0100', true],
          ['0166', true],
          ['0300', true],
          ['0499', true],
          ['0500', true],
          ['0700', true],
          ['0833', true],
          ['0900', true],
          ['0000', false],
        ]);
        rows().forEach((input) => {
          if (!input.checked) input.click();
        });
        // A row past the hundred is ticked from a search, and its tick stays once it is cleared.
        searchFor('device_0999');
        expect(rows()).toHaveLength(1);
        expect(document.querySelector('.room-list-note').textContent).toBe('');
        rows()[0].click();
        searchFor('');

        expect(document.querySelectorAll('.room-preview-tile')).toHaveLength(8);
        expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
          'And 93 more entities'
        );
        document.querySelector('#add-page-save-btn').click();
        await flush();
        const saved = state.CONFIG.customTabs.find((page) => page.name === 'My entities');
        expect(saved.entityIds).toHaveLength(101);
        expect(saved.entityIds).toContain('light.device_0999');
      });

      it('narrows the list once typing pauses, not on every key', async () => {
        ui.showAddPageModal({ starter: true });
        await flush();

        jest.useFakeTimers();
        try {
          // Each key starts the wait again, so keys closer together than it narrow nothing.
          for (const text of ['d', 'de', 'dev', 'device_000']) {
            typeSearch(text);
            jest.advanceTimersByTime(SEARCH_DELAY_MS - 1);
          }
          expect(rows()).toHaveLength(100);

          jest.advanceTimersByTime(1);
          expect(rows()).toHaveLength(10);
        } finally {
          jest.useRealTimers();
        }
      });
    });
    // Load rooms disables itself while it waits, which in Chromium drops the keyboard's focus to
    // <body>; the next Tab then started again at the top of the dialog.
    describe('keeping the keyboard in place while rooms load', () => {
      let restoreDisable;
      beforeEach(() => {
        restoreDisable = blurFocusedControlsOnDisable();
        // Not connected when the dialog opens, so it waits for the button to be pressed.
        require('../../src/websocket.js').isConnected.mockReturnValue(false);
      });
      afterEach(() => restoreDisable());

      const pressLoadRooms = async () => {
        ui.showAddPageModal();
        const loadRooms = document.querySelector('.room-dashboard button');
        loadRooms.focus();
        await loadRooms.onclick();
        return loadRooms;
      };

      it('puts focus back on the button when it comes back as Retry', async () => {
        mockRequest.mockRejectedValue(new Error('Disconnected'));

        const loadRooms = await pressLoadRooms();

        expect(loadRooms.textContent).toBe('Retry');
        expect(document.activeElement).toBe(loadRooms);
      });

      it('moves focus to the room picker it filled once the rooms are in', async () => {
        registryResponses();

        const loadRooms = await pressLoadRooms();

        expect(loadRooms.hidden).toBe(true);
        expect(document.activeElement).toBe(document.querySelector('#add-page-room'));
      });

      it('leaves focus alone when the person has moved on while the rooms loaded', async () => {
        registryResponses();
        ui.showAddPageModal();
        const loadRooms = document.querySelector('.room-dashboard button');
        loadRooms.focus();
        const loading = loadRooms.onclick();
        const name = document.querySelector('#add-page-name');
        name.focus();
        await loading;

        expect(document.activeElement).toBe(name);
      });
    });

    it('offers retry when device states are not ready', async () => {
      mockRequest.mockRejectedValueOnce(new Error('not connected'));
      ui.showAddPageModal({ starter: true });
      await flush();
      expect(document.querySelector('.room-dashboard button').textContent).toBe('Retry');
      expect(document.querySelector('.room-dashboard button').disabled).toBe(false);
    });

    it('leaves the starter able to save a named page after the rooms fail to load', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
      });
      mockRequest.mockRejectedValue(new Error('Home Assistant is slow'));
      ui.showAddPageModal({ starter: true });
      await flush();

      expect(document.querySelector('.room-dashboard [role="status"]').textContent).toContain(
        'Could not load rooms'
      );
      const save = document.querySelector('#add-page-save-btn');
      expect(save.disabled).toBe(false);

      document.querySelector('#add-page-name').value = 'Attic';
      save.click();
      await flush();
      expect(state.CONFIG.customTabs).toEqual([{ id: 'default', name: 'Attic', entityIds: [] }]);
    });

    it('says an empty page name is missing instead of doing nothing', async () => {
      ui.showAddPageModal();
      const input = document.querySelector('#add-page-name');
      const error = document.querySelector('#add-page-name-error');
      expect(error.hidden).toBe(true);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
      const pages = state.CONFIG.customTabs;

      document.querySelector('#add-page-save-btn').click();
      expect(error.hidden).toBe(false);
      expect(error.textContent).toBe('Enter page name');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')).toBe('add-page-name-error');
      expect(document.activeElement).toBe(input);
      expect(state.CONFIG.customTabs).toBe(pages);

      input.value = 'A';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(error.hidden).toBe(true);
      expect(input.hasAttribute('aria-invalid')).toBe(false);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
    });

    describe('when the page name is filled in for the person', () => {
      const submitEmptyName = () => {
        const input = document.querySelector('#add-page-name');
        input.value = '';
        document.querySelector('#add-page-save-btn').click();
        expect(document.querySelector('#add-page-name-error').hidden).toBe(false);
        expect(input.getAttribute('aria-invalid')).toBe('true');
        return input;
      };
      const expectNameValid = (input) => {
        expect(document.querySelector('#add-page-name-error').hidden).toBe(true);
        expect(input.hasAttribute('aria-invalid')).toBe(false);
        expect(input.hasAttribute('aria-describedby')).toBe(false);
      };

      it('stops calling the name missing once a quick pick supplies it', () => {
        ui.showAddPageModal();
        const input = submitEmptyName();

        document.querySelector('.qa-add-chip[data-name="Office"]').click();
        expect(input.value).toBe('Office');
        expectNameValid(input);
      });

      it('stops calling the name missing once a quick pick supplies it along with its room', async () => {
        registryResponses();
        ui.showAddPageModal();
        await flush();
        const input = submitEmptyName();

        document.querySelector('.qa-add-chip[data-name="Kitchen"]').click();
        expect(document.querySelector('#add-page-room').value).toBe('kitchen');
        expect(input.value).toBe('Kitchen');
        expectNameValid(input);
      });

      it('stops calling the name missing once choosing a room supplies it', async () => {
        registryResponses();
        ui.showAddPageModal();
        await flush();
        const input = submitEmptyName();

        const room = document.querySelector('#add-page-room');
        room.value = 'office';
        room.onchange();
        expect(input.value).toBe('Office');
        expectNameValid(input);
      });

      it('keeps saying the name is missing while a room leaves it empty', async () => {
        registryResponses();
        ui.showAddPageModal();
        await flush();
        const input = submitEmptyName();

        const room = document.querySelector('#add-page-room');
        room.value = '';
        room.onchange();
        expect(input.value).toBe('');
        expect(document.querySelector('#add-page-name-error').hidden).toBe(false);
        expect(input.getAttribute('aria-invalid')).toBe('true');
      });
    });

    it('is named by its heading, with Cancel before Add Page in both order and look', () => {
      ui.showAddPageModal();
      const modal = document.getElementById('add-page-modal');
      expect(modal.getAttribute('aria-labelledby')).toBe('add-page-title');
      expect(document.getElementById('add-page-title').textContent).toBe('Add page');
      expect(
        [...modal.querySelectorAll('.modal-footer button')].map((button) => button.id)
      ).toEqual(['add-page-cancel-btn', 'add-page-save-btn']);
    });

    describe('keyboard', () => {
      const press = (target, key) => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event;
      };
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

      it('starts on the page name, where typing begins', async () => {
        ui.showAddPageModal();
        await settle();

        expect(document.activeElement).toBe(document.getElementById('add-page-name'));
        expect(document.getElementById('add-page-modal').getAttribute('role')).toBe('dialog');
      });

      it('closes on Escape and on the backdrop, and the Escape goes no further', async () => {
        ui.showAddPageModal();
        await settle();
        const pageEscape = jest.fn();
        document.addEventListener('keydown', pageEscape);

        expect(press(document.activeElement, 'Escape').defaultPrevented).toBe(true);
        await settle();
        expect(document.getElementById('add-page-modal')).toBeNull();
        expect(pageEscape).not.toHaveBeenCalled();
        document.removeEventListener('keydown', pageEscape);

        ui.showAddPageModal();
        document.getElementById('add-page-modal').click();
        await settle();
        expect(document.getElementById('add-page-modal')).toBeNull();
      });

      it('adds the page on Enter in the name field, and says what is missing when it is empty', async () => {
        ui.showAddPageModal();
        await settle();
        const input = document.getElementById('add-page-name');

        input.value = '';
        press(input, 'Enter');
        expect(document.getElementById('add-page-name-error').hidden).toBe(false);
        expect(document.activeElement).toBe(input);
        expect(document.getElementById('add-page-modal')).not.toBeNull();
      });

      it('keeps Tab inside, and leaves Enter on a button to that button', async () => {
        ui.showAddPageModal();
        await settle();
        const modal = document.getElementById('add-page-modal');
        const cancel = document.getElementById('add-page-cancel-btn');
        const save = document.getElementById('add-page-save-btn');
        const first = modal.querySelector('.close-btn');

        expect(press(cancel, 'Enter').defaultPrevented).toBe(false);
        save.focus();
        const forward = press(save, 'Tab');
        expect(forward.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(first);
      });
    });

    it('names the group of quick picks', () => {
      ui.showAddPageModal();
      const chips = document.querySelector('.qa-add-chips');
      expect(chips.getAttribute('role')).toBe('group');
      const label = document.getElementById(chips.getAttribute('aria-labelledby'));
      expect(label.textContent).toBe('Quick picks');
      expect(label.tagName).toBe('SPAN');
    });

    // The homes the Starter is checked against (tests/fixtures/starter-homes.js): what it opens
    // on in each, and what the first page, or pages, come out as.
    describe('in homes of 10, 114 and 595 entities', () => {
      const {
        tenEntityHome,
        bungalow,
        houseWithoutRooms,
        largeHouse,
      } = require('../fixtures/starter-homes.js');
      const answerWith = (home) =>
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve({
            success: true,
            result: {
              get_states: home.states,
              'config/area_registry/list': home.areas,
              'config/entity_registry/list': home.entities,
              'config/device_registry/list': home.devices,
            }[type],
          })
        );
      const openStarter = async (home) => {
        state.setConfig({
          ...state.CONFIG,
          customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
          activeTabId: 'default',
        });
        answerWith(home);
        ui.showAddPageModal({ starter: true });
        await flush();
      };
      const save = async () => {
        document.querySelector('#add-page-save-btn').click();
        await flush();
      };
      const ticked = () =>
        [...document.querySelectorAll('.room-entity-list input:checked')].map(
          (input) => input.value
        );
      const roomRows = () => [...document.querySelectorAll('.starter-room-list label')];
      const roomBox = (areaId) =>
        document.querySelector(`.starter-room-list input[value="${areaId}"]`);
      const domainOf = (id) => id.split('.')[0];

      it('puts every control of the flat on its first page', async () => {
        await openStarter(tenEntityHome());

        // Not one room of it: the picker is on "All entities", and its rooms are still there.
        const room = document.querySelector('#add-page-room');
        expect(room.value).toBe('');
        expect(room.hidden).toBe(false);
        expect([...room.options].map((option) => option.textContent)).toEqual([
          'All entities',
          'Bedroom',
          'Kitchen',
          'Living room',
        ]);
        expect(document.querySelector('.starter-room-list').hidden).toBe(true);
        expect(ticked()).toHaveLength(7);
        expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
          'Page preview: 7 entities'
        );

        await save();
        expect(state.CONFIG.customTabs).toEqual([
          {
            id: 'default',
            name: 'My entities',
            entityIds: [
              // Lights, then the switch, then the rest, each by name; the TV last.
              'light.bedroom_ceiling',
              'light.bedside_lamp',
              'light.kitchen_light',
              'light.living_room_light',
              'switch.coffee_machine',
              'fan.bedroom_fan',
              'media_player.living_room_tv',
            ],
          },
        ]);
      });

      it('keeps lights first and the speaker last when the person ticks one more', async () => {
        await openStarter(largeHouse({ rooms: true }));
        // The kitchen's fifth light is the one its page of eight left out.
        document.querySelector('.room-entity-list input[value="light.kitchen_spots"]').click();

        await save();
        expect(state.CONFIG.customTabs[0].entityIds.map(domainOf)).toEqual([
          'light',
          'light',
          'light',
          'light',
          'light',
          'switch',
          'climate',
          'cover',
          'media_player',
        ]);
      });

      it('puts all twelve controls of the bungalow on its first page, appliances too', async () => {
        await openStarter(bungalow());

        expect(document.querySelector('#add-page-room').value).toBe('');
        expect(document.querySelector('.starter-room-list').hidden).toBe(true);
        // More than the eight a chosen page holds, and not only lights and switches.
        expect(ticked()).toHaveLength(12);
        expect(ticked()).toEqual(
          expect.arrayContaining([
            'vacuum.robot_vacuum',
            'humidifier.bathroom_dehumidifier',
            'water_heater.boiler',
          ])
        );

        await save();
        expect(state.CONFIG.customTabs[0].entityIds).toHaveLength(12);
        expect(state.CONFIG.customTabs[0].entityIds.slice(-4)).toEqual([
          'vacuum.robot_vacuum',
          'humidifier.bathroom_dehumidifier',
          'water_heater.boiler',
          'media_player.living_room_tv',
        ]);
      });

      it('gives the bungalow its rooms to tick once it has a thirteenth control', async () => {
        await openStarter(bungalow({ porchLight: true }));

        expect(document.querySelector('.starter-room-list').hidden).toBe(false);
        expect(roomRows().map((row) => row.textContent)).toEqual([
          'Bathroom 3 controls',
          'Bedroom 3 controls',
          'Hallway 3 controls',
          'Kitchen 2 controls',
          'Living room 2 controls',
        ]);
      });

      it('chooses a first page for the house with no rooms that is not its first eight names', async () => {
        await openStarter(houseWithoutRooms());

        expect(document.querySelector('.room-dashboard [role="status"]').textContent).toBe(
          'No rooms are set up in Home Assistant yet. Choose from your entities instead.'
        );
        expect(document.querySelector('.starter-room-list').hidden).toBe(true);
        expect(ticked()).toHaveLength(8);

        await save();
        const [page] = state.CONFIG.customTabs;
        expect(page.name).toBe('My entities');
        expect(page.entityIds).toEqual([
          'light.kitchen_ceiling',
          'light.living_room_lamp',
          'light.office_strip',
          expect.stringMatching(/^light\./),
          'switch.office_outlet',
          'climate.central_heating',
          expect.stringMatching(/^(climate|fan|cover)\./),
          'media_player.apple_tv',
        ]);
      });

      it('chooses eight from along the large house with no rooms', async () => {
        await openStarter(largeHouse());

        // The list draws its first hundred rows; the preview counts every tick.
        expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
          'Page preview: 8 entities'
        );
        await save();
        const { entityIds } = state.CONFIG.customTabs[0];
        expect(entityIds.slice(0, 2)).toEqual([
          'light.kitchen_ceiling',
          'light.living_room_ceiling',
        ]);
        expect(entityIds.filter((id) => id.startsWith('light.attic'))).toEqual([]);
        expect(entityIds.map(domainOf).filter((domain) => domain === 'media_player')).toEqual([
          'media_player',
        ]);
      });

      describe('the large house with its 30 rooms', () => {
        it('lists the rooms to tick, each with how much it has to control, in place of the one-room picker', async () => {
          await openStarter(largeHouse({ rooms: true }));

          expect(document.querySelector('#add-page-room').hidden).toBe(true);
          expect(document.querySelector('label[for="add-page-room"]').hidden).toBe(true);
          const list = document.querySelector('.starter-room-list');
          expect(list.hidden).toBe(false);
          expect(list.getAttribute('role')).toBe('group');
          expect(document.getElementById(list.getAttribute('aria-labelledby')).textContent).toBe(
            'Rooms'
          );
          expect(document.getElementById(list.getAttribute('aria-describedby')).textContent).toBe(
            'Each room you select becomes a page.'
          );
          expect(roomRows()).toHaveLength(30);
          expect(
            roomRows()
              .slice(0, 3)
              .map((row) => row.textContent)
          ).toEqual(['Attic 11 controls', 'Basement 9 controls', 'Bathroom 10 controls']);
          // It starts on one room, the way it did, and that room's list is the page: of the rooms
          // with the most to control, the one where a light is on.
          expect([...list.querySelectorAll('input:checked')].map((input) => input.value)).toEqual([
            'kitchen',
          ]);
          expect(document.querySelector('#add-page-name').value).toBe('Kitchen');
          expect(ticked()).toHaveLength(8);
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add page');
        });

        it('makes a page for each room ticked, named after it, in one save', async () => {
          await openStarter(largeHouse({ rooms: true }));
          roomBox('living_room').click();

          // Pages are named after their rooms and filled for them: no one name, no one list.
          expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(true);
          expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(true);
          expect(document.querySelector('.room-entity-list').hidden).toBe(true);
          expect(document.querySelector('.room-device-search').hidden).toBe(true);
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add 2 pages');
          expect(document.querySelector('.room-dashboard-preview').textContent).toBe(
            'Page preview: 2 pagesKitchen — 8 entitiesLiving room — 8 entities'
          );

          mockElectronAPI.updateConfig.mockClear();
          await save();

          expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
          expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual([
            'Kitchen',
            'Living room',
          ]);
          // The empty first page became the first room's, and is the one left showing.
          expect(state.CONFIG.customTabs[0].id).toBe('default');
          expect(state.CONFIG.activeTabId).toBe('default');
          expect(state.CONFIG.customTabs[0].entityIds).toEqual([
            // The light that is on, then three of the other four; one socket of the three-gang.
            'light.kitchen_ceiling',
            'light.kitchen_lamp',
            'light.kitchen_strip',
            'light.kitchen_wall_light',
            'switch.kitchen_socket_1',
            'climate.kitchen_radiator',
            'cover.kitchen_blind',
            'media_player.kitchen_speaker',
          ]);
          expect(state.CONFIG.customTabs[1].entityIds).toHaveLength(8);
          expect(
            state.CONFIG.customTabs[1].entityIds.every((id) => id.includes('living_room'))
          ).toBe(true);
          expect(dialogs.showToast).toHaveBeenCalledWith('2 pages added', 'success', 1600);
          expect(document.querySelector('#add-page-modal')).toBeNull();
        });

        it('goes back to one page, with its name and its list, when one room is left ticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          roomBox('living_room').click();
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add 2 pages');

          roomBox('kitchen').click();

          expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(
            false
          );
          expect(document.querySelector('#add-page-name').value).toBe('Living room');
          expect(document.querySelector('.room-entity-list').hidden).toBe(false);
          expect(document.querySelector('.room-device-search').hidden).toBe(false);
          expect(document.querySelector('#add-page-save-btn').textContent).toBe('Add page');
          expect(ticked()).toHaveLength(8);
          expect(ticked()).toContain('light.living_room_ceiling');

          // With none ticked it is the Starter's choice from the whole house.
          roomBox('living_room').click();
          expect(document.querySelector('#add-page-name').value).toBe('My entities');
          expect(ticked()).toHaveLength(8);
          expect(ticked().slice(0, 2)).toEqual([
            'light.kitchen_ceiling',
            'light.living_room_ceiling',
          ]);
        });

        it('keeps the one-room picker when it fills an empty page beside pages that are there', async () => {
          state.setConfig({
            ...state.CONFIG,
            customTabs: [
              { id: 'spare', name: 'Spare', entityIds: [] },
              { id: 'home', name: 'Home', entityIds: ['light.kitchen_ceiling'] },
            ],
            activeTabId: 'spare',
          });
          answerWith(largeHouse({ rooms: true }));
          ui.showAddPageModal({ starter: true });
          await flush();

          expect(document.querySelector('.starter-room-list').hidden).toBe(true);
          expect(document.querySelector('#add-page-room').hidden).toBe(false);
          expect(document.querySelector('#add-page-room').value).toBe('kitchen');
          expect(document.querySelector('#add-page-name').value).toBe('Spare');
        });

        it('keeps what the person chose for the room on screen when a second room is ticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          const entityBox = (id) =>
            document.querySelector(`.room-entity-list input[value="${id}"]`);
          entityBox('light.kitchen_ceiling').click();
          entityBox('sensor.kitchen_temperature').click();
          const name = document.querySelector('#add-page-name');
          name.value = 'Downstairs';
          name.dispatchEvent(new Event('input', { bubbles: true }));

          roomBox('living_room').click();
          expect(document.querySelector('.room-dashboard-preview').textContent).toBe(
            'Page preview: 2 pagesDownstairs — 8 entitiesLiving room — 8 entities'
          );

          // Back to the kitchen alone, its list is as they left it.
          roomBox('living_room').click();
          expect(name.value).toBe('Downstairs');
          expect(ticked()).not.toContain('light.kitchen_ceiling');
          expect(ticked()).toContain('sensor.kitchen_temperature');

          roomBox('living_room').click();
          await save();
          expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual([
            'Downstairs',
            'Living room',
          ]);
          const [kitchen, livingRoom] = state.CONFIG.customTabs;
          expect(kitchen.entityIds).not.toContain('light.kitchen_ceiling');
          expect(kitchen.entityIds.at(-1)).toBe('sensor.kitchen_temperature');
          // The other room is the Starter's choice.
          expect(livingRoom.entityIds[0]).toBe('light.living_room_ceiling');
        });

        it('keeps a room page the person emptied as empty when a second room is ticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          ticked().forEach((id) => {
            document.querySelector(`.room-entity-list input[value="${id}"]`).click();
          });

          roomBox('living_room').click();
          expect(document.querySelector('.room-dashboard-preview').textContent).toBe(
            'Page preview: 2 pagesKitchen — 0 entitiesLiving room — 8 entities'
          );

          await save();
          const [kitchen, livingRoom] = state.CONFIG.customTabs;
          expect(kitchen.entityIds).toEqual([]);
          expect(livingRoom.entityIds).toHaveLength(8);
        });

        it('forgets those choices once that room is unticked', async () => {
          await openStarter(largeHouse({ rooms: true }));
          document.querySelector('.room-entity-list input[value="light.kitchen_ceiling"]').click();
          roomBox('living_room').click();
          roomBox('attic').click();
          roomBox('kitchen').click();
          roomBox('kitchen').click();

          await save();
          const kitchen = state.CONFIG.customTabs.find((page) => page.name === 'Kitchen');
          expect(kitchen.entityIds).toContain('light.kitchen_ceiling');
        });

        it('offers no quick picks beside the list of rooms, which is every one of them', async () => {
          await openStarter(largeHouse({ rooms: true }));

          expect(roomRows()).toHaveLength(30);
          expect(document.querySelectorAll('.qa-add-chip')).toHaveLength(0);
          expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(true);

          // Nor when a second room is ticked and unticked again.
          roomBox('living_room').click();
          roomBox('living_room').click();
          expect(document.querySelector('.qa-add-chips').closest('.form-group').hidden).toBe(true);
          expect(document.querySelector('#add-page-name').closest('.form-group').hidden).toBe(
            false
          );
        });

        it('needs no page name for pages named after their rooms', async () => {
          await openStarter(largeHouse({ rooms: true }));
          const name = document.querySelector('#add-page-name');
          name.value = '';
          name.dispatchEvent(new Event('input', { bubbles: true }));
          roomBox('living_room').click();

          await save();

          expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual([
            'Kitchen',
            'Living room',
          ]);
        });

        it('puts focus on the save button when saving several pages fails', async () => {
          await openStarter(largeHouse({ rooms: true }));
          roomBox('living_room').click();
          mockElectronAPI.updateConfig.mockResolvedValueOnce({
            success: false,
            error: 'Disk full',
          });

          await save();

          expect(document.querySelector('#add-page-modal')).not.toBeNull();
          expect(document.activeElement).toBe(document.querySelector('#add-page-save-btn'));
        });

        it('moves focus to the first room when a Retry brings the rooms in', async () => {
          const restoreDisable = blurFocusedControlsOnDisable();
          try {
            state.setConfig({
              ...state.CONFIG,
              customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
              activeTabId: 'default',
            });
            answerWith(largeHouse({ rooms: true }));
            mockRequest.mockRejectedValueOnce(new Error('not connected'));
            ui.showAddPageModal({ starter: true });
            await flush();
            const retry = document.querySelector('.room-dashboard button');
            expect(retry.textContent).toBe('Retry');

            retry.focus();
            await retry.onclick();

            expect(document.querySelector('#add-page-room').hidden).toBe(true);
            expect(document.activeElement).toBe(roomBox('attic'));
          } finally {
            restoreDisable();
          }
        });
      });
    });

    describe('filling an empty page beside other pages', () => {
      const pagesWithEmpty = () => ({
        ...state.CONFIG,
        customTabs: [
          { id: 'garage', name: 'Garage', entityIds: [] },
          { id: 'home', name: 'Home', entityIds: ['light.desk'] },
        ],
        activeTabId: 'garage',
      });

      it('says it fills the page and keeps the page its name', async () => {
        state.setConfig(pagesWithEmpty());
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();

        expect(document.getElementById('add-page-title').textContent).toBe('Fill this page');
        expect(document.querySelector('#add-page-save-btn').textContent).toBe('Fill this page');
        // Choosing a room (the dialog picked one) does not rename the page.
        // (Both rooms have one light; the office's is on.)
        expect(document.querySelector('#add-page-room').value).toBe('office');
        expect(document.querySelector('#add-page-name').value).toBe('Garage');

        document.querySelector('#add-page-save-btn').click();
        await flush();
        expect(state.CONFIG.customTabs).toEqual([
          { id: 'garage', name: 'Garage', entityIds: ['light.desk'] },
          { id: 'home', name: 'Home', entityIds: ['light.desk'] },
        ]);
        // A page the person made and named, now with something on it: updated, not added.
        expect(dialogs.showToast).toHaveBeenCalledWith('Page updated', 'success', 1600);
        expect(dialogs.showToast).not.toHaveBeenCalledWith('Page added', 'success', 1600);
      });

      it('still lets the person type another name', async () => {
        state.setConfig(pagesWithEmpty());
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        document.querySelector('#add-page-name').value = 'Workshop';
        document.querySelector('#add-page-save-btn').click();
        await flush();
        expect(state.CONFIG.customTabs[0].name).toBe('Workshop');
        expect(state.CONFIG.customTabs).toHaveLength(2);
      });

      it('keeps the first-run wording and name for the only page', async () => {
        state.setConfig({
          ...state.CONFIG,
          customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
          activeTabId: 'default',
        });
        registryResponses();
        ui.showAddPageModal({ starter: true });
        await flush();
        expect(document.getElementById('add-page-title').textContent).toBe('Add page');
        expect(document.querySelector('#add-page-name').value).toBe('My entities');
      });
    });
  });

  describe('dashboard recovery', () => {
    it('keeps the current layout and restore points when persistence fails', async () => {
      const { rememberDashboard, readDashboardHistory } = require('../../src/dashboard-history.js');
      localStorage.clear();
      const current = {
        ...state.CONFIG,
        customTabs: [{ id: 'current', name: 'Current', entityIds: [] }],
      };
      const previous = {
        ...current,
        customTabs: [{ id: 'previous', name: 'Previous', entityIds: [] }],
      };
      state.setConfig(current);
      rememberDashboard(previous, current);
      const entries = readDashboardHistory(current);
      mockElectronAPI.updateConfig.mockResolvedValueOnce({ success: false, error: 'Disk full' });
      await expect(ui.restoreDashboard(entries[0].layout)).rejects.toThrow('Disk full');
      expect(state.CONFIG.customTabs).toEqual(current.customTabs);
      expect(readDashboardHistory(current)).toEqual(entries);
    });

    it('gives the layout a restore or an Undo replaces a restore point, however soon after an edit', async () => {
      const { rememberDashboard, readRestorePoints } = require('../../src/dashboard-history.js');
      // Edits less than 30 s apart share a restore point. Only Date is faked.
      jest.useFakeTimers({
        now: new Date('2030-01-01T10:00:00Z'),
        doNotFake: [
          'nextTick',
          'setImmediate',
          'clearImmediate',
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'queueMicrotask',
          'requestAnimationFrame',
          'cancelAnimationFrame',
          'requestIdleCallback',
          'cancelIdleCallback',
          'performance',
          'hrtime',
        ],
      });
      try {
        // An earlier test's last edit still waits to become a restore point. Let it settle, as
        // closing the app does, before starting from an empty list.
        window.dispatchEvent(new Event('pagehide'));
        localStorage.clear();
        const tabs = (...ids) => ids.map((id) => ({ id, name: id, entityIds: [] }));
        const pages = () =>
          readRestorePoints(state.CONFIG).map((point) =>
            point.layout.customTabs.map((tab) => tab.id).join('+')
          );
        mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        const original = { ...state.CONFIG, customTabs: tabs('one'), activeTabId: 'one' };
        const edited = { ...original, customTabs: tabs('one', 'two') };
        rememberDashboard(original, edited);
        state.setConfig(edited);

        jest.setSystemTime(Date.now() + 5000);
        await ui.restoreDashboard({ customTabs: tabs('three') });
        expect(pages()).toEqual(['one+two', 'one']);

        jest.setSystemTime(Date.now() + 5000);
        await ui.restoreDashboard({ customTabs: tabs('one', 'two') }, { undo: true });
        expect(pages()).toEqual(['three', 'one+two', 'one']);
        expect(readRestorePoints(state.CONFIG)[0].undone).toBe(true);
      } finally {
        localStorage.clear();
        jest.useRealTimers();
      }
    });

    it('waits for a Quick Access save to finish, but not for other config writes', async () => {
      const configStore = require('../../src/config-store.js').default;
      const tabs = (...ids) => ids.map((id) => ({ id, name: id, entityIds: [] }));
      const answers = [];
      mockElectronAPI.updateConfig.mockImplementation(
        (patch) =>
          new Promise((resolve) => {
            answers.push(() => resolve({ ...state.CONFIG, ...patch }));
          })
      );
      state.setConfig({ ...state.CONFIG, customTabs: tabs('one', 'two'), activeTabId: 'one' });

      // A section collapsed, say: not a dashboard save, so a restore need not wait for it.
      const otherWrite = configStore.update({ opacity: 0.5 });
      const restored = ui.restoreDashboard({ customTabs: tabs('three') });
      answers.splice(0).forEach((answer) => answer());
      await Promise.all([otherWrite, restored]);
      expect(state.CONFIG.customTabs.map((tab) => tab.id)).toEqual(['three']);

      // A Quick Access save is one: the restore would be built on a layout not yet stored.
      state.setConfig({ ...state.CONFIG, customTabs: tabs('three', 'four'), activeTabId: 'three' });
      const switched = ui.switchQuickAccessPage('four');
      await expect(ui.restoreDashboard({ customTabs: tabs('one') })).rejects.toThrow(
        'Wait for the current dashboard save to finish.'
      );
      answers.splice(0).forEach((answer) => answer());
      await switched;
      const restoredAfter = ui.restoreDashboard({ customTabs: tabs('one') });
      answers.splice(0).forEach((answer) => answer());
      await restoredAfter;
      expect(state.CONFIG.customTabs.map((tab) => tab.id)).toEqual(['one']);
    });

    it('restores dashboard fields while preserving local authorization and hotkeys', async () => {
      const current = {
        ...state.CONFIG,
        customTabs: [{ id: 'current', name: 'Current', entityIds: [] }],
      };
      state.setConfig(current);
      mockElectronAPI.updateConfig.mockImplementationOnce(async (patch) => ({
        ...current,
        ...patch,
      }));
      await ui.restoreDashboard({
        customTabs: [{ id: 'previous', name: 'Previous', entityIds: ['light.office'] }],
        homeAssistant: { token: 'injected' },
        globalHotkeys: {},
      });
      expect(state.CONFIG.customTabs[0].id).toBe('previous');
      expect(state.CONFIG.homeAssistant).toEqual(current.homeAssistant);
      expect(state.CONFIG.globalHotkeys).toEqual(current.globalHotkeys);
    });

    it('returns to the page the restored layout was saved on, else a neighbouring page', async () => {
      const tabs = (...ids) => ids.map((id) => ({ id, name: id, entityIds: [] }));
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      // Undoing "add Bedroom" goes back to Kitchen, where the user added it from.
      state.setConfig({
        ...state.CONFIG,
        customTabs: tabs('default', 'kitchen', 'bedroom'),
        activeTabId: 'bedroom',
      });
      await ui.restoreDashboard(
        { customTabs: tabs('default', 'kitchen') },
        { activeTabId: 'kitchen' }
      );
      expect(state.CONFIG.activeTabId).toBe('kitchen');

      // Without a saved page, the page now in the removed page's position is shown, not "All".
      state.setConfig({
        ...state.CONFIG,
        customTabs: tabs('default', 'kitchen', 'bedroom', 'office'),
        activeTabId: 'bedroom',
      });
      await ui.restoreDashboard({ customTabs: tabs('default', 'kitchen', 'office') });
      expect(state.CONFIG.activeTabId).toBe('office');
    });
  });
});
