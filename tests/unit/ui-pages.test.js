const {
  mockElectronAPI,
  defaultUpdateConfigImplementation,
  mockCallService,
  mockRequest,
  ui,
  state,
  dialogs,
  reportResize,
  sampleStates,
} = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  describe('Right now page', () => {
    let tabBar;
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    const homeStates = () => ({
      'light.desk': {
        entity_id: 'light.desk',
        state: 'on',
        attributes: { friendly_name: 'Desk lamp' },
      },
      'light.hall': {
        entity_id: 'light.hall',
        state: 'on',
        attributes: { friendly_name: 'Hall light' },
      },
      'light.porch': {
        entity_id: 'light.porch',
        state: 'off',
        attributes: { friendly_name: 'Porch light' },
      },
      'binary_sensor.back_door': {
        entity_id: 'binary_sensor.back_door',
        state: 'on',
        attributes: { friendly_name: 'Back door', device_class: 'door' },
      },
      'sensor.remote_battery': {
        entity_id: 'sensor.remote_battery',
        state: '8',
        attributes: { friendly_name: 'Remote battery', device_class: 'battery' },
      },
    });
    const tileIds = () =>
      [...document.querySelectorAll('#quick-controls .control-item')].map(
        (tile) => tile.dataset.entityId
      );
    const rightNowTab = () => tabBar.querySelector('.quick-access-tab-link[data-tab="right-now"]');
    const turnOffButton = () => document.querySelector('#right-now-summary .right-now-all-off');
    const onCount = () =>
      document.querySelector('#right-now-summary [data-group="on"] .right-now-chip-count')
        ?.textContent;
    const turnedOn = (id) => ({ entity_id: id, state: 'on', attributes: {} });
    const showRightNow = async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();
    };
    const expectTurnOffCalls = (...ids) => {
      expect(mockCallService).toHaveBeenCalledTimes(ids.length);
      for (const id of ids) {
        expect(mockCallService).toHaveBeenCalledWith(id.split('.')[0], 'turn_off', {
          entity_id: id,
        });
      }
    };

    beforeEach(() => {
      const header = document.createElement('div');
      header.className = 'section-header quick-access-header';
      tabBar = document.createElement('div');
      tabBar.id = 'quick-access-tabs';
      tabBar.className = 'quick-access-tabs hidden';
      header.appendChild(tabBar);
      document.body.prepend(header);
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, rightNowPage: true },
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.porch'] }],
        activeTabId: 'default',
        favoriteEntities: ['light.porch'],
      });
      state.setStates(homeStates());
      // The registry is read when the page is first shown; an empty one leaves the states to say.
      mockRequest.mockImplementation(async ({ type }) =>
        type.startsWith('config/') ? { success: true, result: [] } : {}
      );
    });

    afterEach(() => {
      ui.leaveRightNowPage();
    });

    it('defers page rules during dialogs, reorganizing and a manual tab override', async () => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: [...state.CONFIG.customTabs, { id: 'desk', name: 'Desk', entityIds: [] }],
        pageRules: [
          {
            kind: 'entity',
            enabled: true,
            entityId: 'light.desk',
            state: 'on',
            pageId: 'desk',
          },
        ],
      });
      ui.renderActiveTab();
      const modal = document.createElement('div');
      modal.id = 'settings-modal';
      document.body.append(modal);
      dialogs.openDialog(modal);
      ui.applyPageRules();
      expect(state.CONFIG.activeTabId).toBe('default');
      dialogs.closeDialog(modal);
      modal.remove();
      ui.toggleReorganizeMode();
      ui.applyPageRules();
      expect(state.CONFIG.activeTabId).toBe('default');
      ui.toggleReorganizeMode();
      await flush();
      ui.applyPageRules();
      expect(state.CONFIG.activeTabId).toBe('desk');
      await flush();
      tabBar.querySelector('.quick-access-tab-link[data-tab="default"]').click();
      ui.applyPageRules();
      expect(state.CONFIG.activeTabId).toBe('default');
      await flush();
      const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 300001);
      try {
        ui.applyPageRules();
        expect(state.CONFIG.activeTabId).toBe('desk');
      } finally {
        clock.mockRestore();
        await flush();
      }
    });

    it('adds a Right now tab after the pages, beside a single page too', () => {
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(false);
      const tabs = [...tabBar.querySelectorAll('.quick-access-tab-link')];
      expect(tabs.map((tab) => tab.dataset.tab)).toEqual(['default', 'right-now']);
      expect(rightNowTab().textContent).toBe('Right now');
      expect(rightNowTab().getAttribute('aria-selected')).toBe('false');
      expect(tileIds()).toEqual(['light.porch']);
      expect(document.getElementById('right-now-summary')).toBeNull();
    });

    it('is left out when turned off in Settings', () => {
      state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, rightNowPage: false } });
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(true);
      expect(rightNowTab()).toBeNull();
    });

    it('shows what is on or needs attention, without saving anything', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(ui.isRightNowPageShowing()).toBe(true);
      expect(rightNowTab().getAttribute('aria-selected')).toBe('true');
      expect(
        tabBar
          .querySelector('.quick-access-tab-link[data-tab="default"]')
          .classList.contains('active')
      ).toBe(false);
      expect(tileIds()).toEqual([
        'light.desk',
        'light.hall',
        'binary_sensor.back_door',
        'sensor.remote_battery',
      ]);
      const chips = [...document.querySelectorAll('#right-now-summary .right-now-chip')].map(
        (chip) => [chip.dataset.group, chip.querySelector('.right-now-chip-count').textContent]
      );
      expect(chips).toEqual([
        ['on', '2'],
        ['open', '1'],
        ['battery', '1'],
      ]);
      expect(mockRequest).toHaveBeenCalledWith({ type: 'config/entity_registry/list' });
    });

    it('goes back to the page that was chosen, still without saving', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();
      tabBar.querySelector('.quick-access-tab-link[data-tab="default"]').click();
      await flush();

      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(ui.isRightNowPageShowing()).toBe(false);
      expect(tileIds()).toEqual(['light.porch']);
      expect(document.getElementById('right-now-summary')).toBeNull();
    });

    it('switches every light that is on off with one button', async () => {
      await showRightNow();
      expect(turnOffButton().textContent).toBe('Turn off lights (2)');
      turnOffButton().click();
      await flush();

      expectTurnOffCalls('light.desk', 'light.hall');
    });

    it('shows seven targets for eight devices on and sends each request only once', async () => {
      const lights = Array.from({ length: 6 }, (_, index) => `light.lamp_${index}`);
      const targets = [...lights, 'fan.office'];
      const devices = [...targets, 'switch.coffee_maker'];
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, rightNowIncludeSwitches: true },
      });
      state.setStates(Object.fromEntries(devices.map((id) => [id, turnedOn(id)])));
      await showRightNow();
      expect(onCount()).toBe('8');
      const button = turnOffButton();
      expect(button.textContent).toBe('Turn off lights and fans (7)');
      button.click();
      expect(button.disabled).toBe(true);
      button.click();
      await flush();
      expectTurnOffCalls(...targets);
      expect(state.STATES['switch.coffee_maker'].state).toBe('on');
    });

    it('names and counts only the lights and fans it switches off, even with other devices on', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, rightNowIncludeSwitches: true },
        rightNowHiddenEntities: ['light.hidden'],
      });
      state.setStates({
        ...homeStates(),
        'light.hidden': turnedOn('light.hidden'),
        'light.group': {
          entity_id: 'light.group',
          state: 'on',
          attributes: { entity_id: ['light.hall', 'light.desk'] },
        },
        'fan.office': turnedOn('fan.office'),
        'alarm_control_panel.house': {
          entity_id: 'alarm_control_panel.house',
          state: 'triggered',
          attributes: {},
        },
        'switch.fridge_plug': { entity_id: 'switch.fridge_plug', state: 'on', attributes: {} },
        'switch.router': { entity_id: 'switch.router', state: 'on', attributes: {} },
        'climate.hall': {
          entity_id: 'climate.hall',
          state: 'heat',
          attributes: { hvac_action: 'heating' },
        },
        'vacuum.robot': { entity_id: 'vacuum.robot', state: 'cleaning', attributes: {} },
      });
      await showRightNow();
      expect(onCount()).toBe('7');
      const button = turnOffButton();
      // A native button takes its accessible name from its visible text.
      expect(button.tagName).toBe('BUTTON');
      expect(button.textContent).toBe('Turn off lights and fans (3)');
      expect(button.hasAttribute('aria-labelledby')).toBe(false);
      expect(button.getAttribute('aria-label') ?? button.textContent).toBe(button.textContent);
      const style = window.getComputedStyle(button);
      expect(style.whiteSpace).toBe('normal');
      expect(style.maxWidth).toBe('100%');
      expect(style.overflowWrap).toBe('anywhere');
      button.click();
      await flush();

      expectTurnOffCalls('fan.office', 'light.desk', 'light.hall');
    });

    it('updates the type when the number stays the same and acts on the new targets', async () => {
      state.setStates({
        'light.desk': homeStates()['light.desk'],
        'light.hall': homeStates()['light.hall'],
      });
      await showRightNow();
      turnOffButton().focus();
      state.setStates({ 'fan.desk': turnedOn('fan.desk'), 'fan.hall': turnedOn('fan.hall') });
      ui.renderQuickControls();

      expect(turnOffButton().textContent).toBe('Turn off fans (2)');
      expect(document.activeElement).toBe(turnOffButton());
      turnOffButton().click();
      await flush();
      expectTurnOffCalls('fan.desk', 'fan.hall');
    });

    it('follows a live language and number format change with the same devices on', async () => {
      const i18n = require('../../src/i18n.js');
      const previous = i18n.getLocaleState();
      await showRightNow();
      try {
        i18n.setLocaleBootstrap({
          activeLocale: 'ar',
          systemLocale: 'ar-EG',
          messages: require('../../locale-packs/ar.json').messages,
        });
        ui.renderQuickControls();
        expect(turnOffButton().textContent).toBe('إطفاء الأضواء (٢)');
        expect(onCount()).toBe('٢');
        i18n.setLocaleBootstrap({ systemLocale: 'ar-EG-u-nu-latn' });
        ui.renderQuickControls();
        expect(turnOffButton().textContent).toBe('إطفاء الأضواء (2)');
        expect(onCount()).toBe('2');
      } finally {
        i18n.setLocaleBootstrap(previous);
      }
    });

    it('keeps the count current as a fan moves between On and Offline in the same tile position', async () => {
      const office = { ...turnedOn('fan.office'), attributes: { friendly_name: 'Office fan' } };
      state.setStates({
        'light.desk': homeStates()['light.desk'],
        'light.hall': homeStates()['light.hall'],
        'fan.office': office,
      });
      await showRightNow();
      const initialTiles = tileIds();
      expect(turnOffButton().textContent).toBe('Turn off lights and fans (3)');
      jest.useFakeTimers();
      try {
        ui.refreshRightNowPage(['sensor.unrelated']);
        state.setEntityState({ ...office, state: 'unavailable' });
        ui.refreshRightNowPage(['fan.office']);
        // The action is still clickable during the page's delayed refresh.
        expect(turnOffButton().textContent).toBe('Turn off lights (2)');
        jest.advanceTimersByTime(200);
        expect(tileIds()).toEqual(initialTiles);
        expect(onCount()).toBe('2');
        expect(turnOffButton().textContent).toBe('Turn off lights (2)');

        state.setEntityState(office);
        ui.refreshRightNowPage(['fan.office']);
        jest.advanceTimersByTime(200);
        expect(tileIds()).toEqual(initialTiles);
        expect(onCount()).toBe('3');
        expect(turnOffButton().textContent).toBe('Turn off lights and fans (3)');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not switch off a returning fan before the label includes it again', async () => {
      const fan = turnedOn('fan.office');
      state.setStates({ ...homeStates(), 'fan.office': fan });
      await showRightNow();
      jest.useFakeTimers();
      try {
        state.setEntityState({ ...fan, state: 'unavailable' });
        ui.refreshRightNowPage(['fan.office']);
        expect(turnOffButton().textContent).toBe('Turn off lights (2)');

        // The state is back, but its change event has not reached the button yet.
        state.setEntityState(fan);
        turnOffButton().click();
        await flush();
        expectTurnOffCalls('light.desk', 'light.hall');
      } finally {
        jest.advanceTimersByTime(200);
        jest.useRealTimers();
      }
    });

    it('counts only live shutoff targets through a disconnect and a partial snapshot', async () => {
      const {
        setDeviceConnection,
        deviceReported,
        deviceServicesReceived,
      } = require('../../src/device-connection.js');
      const states = { ...homeStates(), 'fan.office': turnedOn('fan.office') };
      state.setStates(states);
      await showRightNow();
      jest.useFakeTimers();
      try {
        expect(turnOffButton().textContent).toBe('Turn off lights and fans (3)');
        setDeviceConnection(false);
        expect(turnOffButton()).toBeNull();

        // The session kept the missing fan's last value, but cannot act on it yet.
        state.setStates({ ...states });
        setDeviceConnection(true, ['fan.office']);
        ui.renderQuickControls();
        expect(turnOffButton().textContent).toBe('Turn off lights (2)');
        turnOffButton().click();
        await flush();
        expectTurnOffCalls('light.desk', 'light.hall');

        state.setEntityState(turnedOn('fan.office'));
        deviceReported('fan.office');
        ui.refreshRightNowPage(['fan.office']);
        jest.advanceTimersByTime(200);
        expect(turnOffButton().textContent).toBe('Turn off lights and fans (3)');
      } finally {
        setDeviceConnection(false);
        setDeviceConnection(true);
        deviceServicesReceived();
        jest.useRealTimers();
      }
    });

    it('drops a newly offline target at activation without adding an unseen light', async () => {
      state.setStates({ ...homeStates(), 'fan.office': turnedOn('fan.office') });
      await showRightNow();
      const button = turnOffButton();
      state.setEntityState({ ...turnedOn('fan.office'), state: 'unavailable' });
      state.setEntityState({ ...homeStates()['light.porch'], state: 'on' });
      button.click();
      expect(button.textContent).toBe('Turn off lights (2)');
      await flush();
      expectTurnOffCalls('light.desk', 'light.hall');
    });

    it('removes a stale bulk action when only one target is left at activation', async () => {
      await showRightNow();
      state.deleteEntityState('light.desk');
      turnOffButton().click();
      await flush();
      expect(turnOffButton()).toBeNull();
      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('offers no button when only switches and thermostats are on', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, rightNowIncludeSwitches: true },
      });
      state.setStates({
        'switch.fridge_plug': { entity_id: 'switch.fridge_plug', state: 'on', attributes: {} },
        'switch.router': { entity_id: 'switch.router', state: 'on', attributes: {} },
        'climate.hall': {
          entity_id: 'climate.hall',
          state: 'heat',
          attributes: { hvac_action: 'heating' },
        },
      });
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      expect(onCount()).toBe('3');
      expect(turnOffButton()).toBeNull();
    });

    it('says so when nothing needs attention', async () => {
      state.setStates({
        'light.porch': homeStates()['light.porch'],
      });
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      const summary = document.getElementById('right-now-summary');
      expect(summary.classList.contains('is-empty')).toBe(true);
      expect(summary.textContent).toContain('Nothing needs you right now');
      expect(tileIds()).toEqual([]);
    });

    it('keeps a light just switched off for a moment, then lets it go', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      jest.useFakeTimers();
      try {
        state.setEntityState({ ...homeStates()['light.desk'], state: 'off' });
        ui.refreshRightNowPage(['light.desk']);
        jest.advanceTimersByTime(200);
        // Still drawn, in its place, now off.
        expect(tileIds()).toContain('light.desk');
        expect(turnOffButton()).toBeNull();
        expect(onCount()).toBe('1');

        jest.advanceTimersByTime(5100);
        expect(tileIds()).not.toContain('light.desk');
        expect(tileIds()).toContain('light.hall');
      } finally {
        jest.useRealTimers();
      }
    });

    it('adds what newly turns on', async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      jest.useFakeTimers();
      try {
        state.setEntityState({ ...homeStates()['light.porch'], state: 'on' });
        ui.refreshRightNowPage(['light.porch']);
        jest.advanceTimersByTime(200);
        expect(tileIds()).toContain('light.porch');
      } finally {
        jest.useRealTimers();
      }
    });

    const smoke = (stateValue) => ({
      entity_id: 'binary_sensor.hall_smoke',
      state: stateValue,
      attributes: { friendly_name: 'Hall smoke', device_class: 'smoke' },
    });
    const alarmDot = () => rightNowTab().querySelector('.right-now-alarm-dot');

    it('updates the summary when the only tile moves between Offline and Alarms', async () => {
      const panel = { entity_id: 'alarm_control_panel.home', state: 'unavailable', attributes: {} };
      state.setStates({ [panel.entity_id]: panel });
      await showRightNow();
      const group = () =>
        document.querySelector('#right-now-summary .right-now-chip').dataset.group;
      expect(group()).toBe('offline');
      jest.useFakeTimers();
      try {
        state.setEntityState({ ...panel, state: 'triggered' });
        ui.refreshRightNowPage([panel.entity_id]);
        jest.advanceTimersByTime(200);
        expect(group()).toBe('alarms');
        state.setEntityState(panel);
        ui.refreshRightNowPage([panel.entity_id]);
        jest.advanceTimersByTime(200);
        expect(group()).toBe('offline');
      } finally {
        jest.useRealTimers();
      }
    });

    it('puts alarms first in red and problems beside the batteries', async () => {
      state.setStates({
        ...homeStates(),
        'binary_sensor.hall_smoke': smoke('on'),
        'binary_sensor.printer_problem': {
          entity_id: 'binary_sensor.printer_problem',
          state: 'on',
          attributes: { friendly_name: 'Printer', device_class: 'problem' },
        },
      });
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();

      expect(tileIds()[0]).toBe('binary_sensor.hall_smoke');
      const chips = [...document.querySelectorAll('#right-now-summary .right-now-chip')].map(
        (chip) => [chip.dataset.group, chip.querySelector('.right-now-chip-label').textContent]
      );
      expect(chips).toEqual([
        ['alarms', 'Alarms'],
        ['on', 'On'],
        ['open', 'Open'],
        ['problems', 'Problems'],
        ['battery', 'Low battery'],
      ]);
    });

    it('lights a red dot on its tab while an alarm goes off, on any page', () => {
      state.setStates({ ...homeStates(), 'binary_sensor.hall_smoke': smoke('on') });
      ui.renderActiveTab();

      expect(ui.isRightNowPageShowing()).toBe(false);
      expect(alarmDot().textContent).toContain('1');
      expect(alarmDot().querySelector('.sr-only').textContent).toBe('Alarms going off: 1');
      expect(rightNowTab().title).toBe('Alarms going off: 1');
      expect(rightNowTab().classList.contains('has-alarms')).toBe(true);
    });

    it('lights and clears the dot as alarms start and stop, without switching pages', () => {
      ui.renderActiveTab();
      expect(alarmDot()).toBeNull();

      jest.useFakeTimers();
      try {
        state.setEntityState(smoke('on'));
        ui.refreshRightNowPage(['binary_sensor.hall_smoke']);
        jest.advanceTimersByTime(200);
        expect(alarmDot()).not.toBeNull();
        expect(ui.isRightNowPageShowing()).toBe(false);
        expect(tileIds()).toEqual(['light.porch']);

        state.setEntityState(smoke('off'));
        ui.refreshRightNowPage(['binary_sensor.hall_smoke']);
        jest.advanceTimersByTime(200);
        expect(alarmDot()).toBeNull();
        expect(rightNowTab().title).toBe('What is on, open or needs attention right now');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not light the dot for a problem', () => {
      state.setStates({
        ...homeStates(),
        'binary_sensor.printer_problem': {
          entity_id: 'binary_sensor.printer_problem',
          state: 'on',
          attributes: { device_class: 'problem' },
        },
      });
      ui.renderActiveTab();
      expect(alarmDot()).toBeNull();
    });

    it("hands reorganizing to the person's own page", async () => {
      ui.renderActiveTab();
      rightNowTab().click();
      await flush();
      ui.toggleReorganizeMode();

      expect(ui.isRightNowPageShowing()).toBe(false);
      // Still on the strip, to be moved, but not a page to open while reorganizing.
      expect(rightNowTab().getAttribute('role')).toBeNull();
      expect(rightNowTab().getAttribute('aria-disabled')).toBe('true');
      expect(rightNowTab().title).toBe('Right now\nDrag to move');
      rightNowTab().click();
      await flush();
      expect(ui.isRightNowPageShowing()).toBe(false);
      expect(tileIds()).toEqual(['light.porch']);
      ui.toggleReorganizeMode();
    });

    describe('at its own place among the pages', () => {
      const stripIds = () =>
        [...tabBar.querySelectorAll('.quick-access-tab-link')].map((tab) => tab.dataset.tab);
      const altArrow = (target, key) =>
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true })
        );

      beforeEach(() => {
        mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        state.setConfig({
          ...state.CONFIG,
          customTabs: [
            { id: 'a', name: 'A', entityIds: ['light.porch'] },
            { id: 'b', name: 'B', entityIds: [] },
          ],
          activeTabId: 'a',
          rightNowPageAfter: '',
        });
      });

      it('is drawn where it was put, first included', () => {
        ui.renderActiveTab();
        expect(stripIds()).toEqual(['right-now', 'a', 'b']);
        state.setConfig({ ...state.CONFIG, rightNowPageAfter: 'a' });
        ui.renderActiveTab();
        expect(stripIds()).toEqual(['a', 'right-now', 'b']);
        // A page that is gone puts it back at the end.
        state.setConfig({ ...state.CONFIG, rightNowPageAfter: 'gone' });
        ui.renderActiveTab();
        expect(stripIds()).toEqual(['a', 'b', 'right-now']);
      });

      it('moves with Alt and the arrow keys while reorganizing, and saves its place', async () => {
        ui.toggleReorganizeMode();
        try {
          rightNowTab().focus();
          altArrow(rightNowTab(), 'ArrowRight');
          await flush();
          expect(stripIds()).toEqual(['a', 'right-now', 'b']);
          expect(state.CONFIG.rightNowPageAfter).toBe('a');
          expect(document.activeElement).toBe(rightNowTab());
          altArrow(rightNowTab(), 'ArrowRight');
          await flush();
          expect(stripIds()).toEqual(['a', 'b', 'right-now']);
          // At the end its place is saved as none, so it is sent as null to clear the old one.
          expect(mockElectronAPI.updateConfig).toHaveBeenLastCalledWith(
            expect.objectContaining({ rightNowPageAfter: null })
          );
        } finally {
          ui.toggleReorganizeMode();
        }
      });

      it('lets a page be moved past it, keeping its own place on the strip', async () => {
        ui.toggleReorganizeMode();
        try {
          altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="a"]'), 'ArrowLeft');
          await flush();
          expect(stripIds()).toEqual(['a', 'right-now', 'b']);
          expect(state.CONFIG.customTabs.map((tab) => tab.id)).toEqual(['a', 'b']);
        } finally {
          ui.toggleReorganizeMode();
        }
      });

      it('saves the place a drag leaves it', async () => {
        const Sortable = require('sortablejs');
        Sortable.create.mockClear();
        ui.toggleReorganizeMode();
        try {
          const [, options] = Sortable.create.mock.calls.find(([element]) =>
            element.classList.contains('quick-access-tab-scroll')
          );
          options.onEnd({
            item: rightNowTab().closest('.quick-access-tab'),
            oldDraggableIndex: 0,
            newDraggableIndex: 2,
          });
          await flush();
          expect(stripIds()).toEqual(['a', 'b', 'right-now']);
          expect(state.CONFIG.rightNowPageAfter).toBeNull();
        } finally {
          ui.toggleReorganizeMode();
        }
      });
    });
  });

  describe('Quick Access page management', () => {
    let tabBar;

    beforeEach(() => {
      // These are about the person's own pages; the Right now page has tests of its own.
      state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, rightNowPage: false } });
      // Saves answer with the main process's config, which has the page off too.
      defaultUpdateConfigImplementation(state.CONFIG);
      // As in the page: the bar sits in the section header, where Add page is placed beside it.
      const header = document.createElement('div');
      header.className = 'section-header quick-access-header';
      tabBar = document.createElement('div');
      tabBar.id = 'quick-access-tabs';
      tabBar.className = 'quick-access-tabs hidden';
      header.appendChild(tabBar);
      document.body.appendChild(header);
    });

    const setPages = (pages, activeTabId) => {
      state.setConfig({
        ...state.CONFIG,
        customTabs: pages,
        activeTabId: activeTabId || pages[0].id,
        favoriteEntities: [],
      });
    };

    it('hides the tab bar in normal mode with a single page', () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(true);
      expect(tabBar.classList.contains('reorganize')).toBe(false);
    });

    it('shows plain switch tabs in normal mode with multiple pages', () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'default'
      );
      ui.renderActiveTab();
      expect(tabBar.classList.contains('hidden')).toBe(false);
      expect(tabBar.querySelectorAll('.quick-access-tab-link')).toHaveLength(2);
      // The active tab's .tab-link carries .active so the highlight/glow CSS applies.
      const activeLinks = tabBar.querySelectorAll('.quick-access-tab-link.active');
      expect(activeLinks).toHaveLength(1);
      expect(activeLinks[0].dataset.tab).toBe('default');
      // Renaming and deleting wait for reorganize mode. Adding a page does not.
      expect(tabBar.querySelector('.qa-tab-rename')).toBeNull();
      expect(document.querySelector('.qa-tab-add')).not.toBeNull();
    });

    describe('space for the Quick Access actions', () => {
      // Model both sizes of the toolbar. Measuring the compact toolbar would bring back the
      // labels on the next resize even when the expanded toolbar still doesn't fit.
      const renderHeader = (sizes, source) => {
        const header = tabBar.parentElement;
        const toolbar = document.createElement('div');
        toolbar.className = 'section-buttons';
        toolbar.appendChild(document.getElementById('reorganize-quick-controls-btn'));
        header.appendChild(toolbar);
        setPages([
          { id: 'home', name: 'Home', entityIds: [], source },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ]);
        ui.renderActiveTab();
        const add = header.querySelector('.qa-tab-add');
        const iconsOnly = () => toolbar.classList.contains('icons-only');
        Object.defineProperty(header, 'clientWidth', { get: () => sizes.header });
        Object.defineProperty(add, 'offsetWidth', { get: () => sizes.add });
        Object.defineProperty(toolbar, 'offsetWidth', {
          get: () => (iconsOnly() ? 80 : sizes.toolbar),
        });
        reportResize(header);
        return { header, add, iconsOnly };
      };

      it('hides long translated labels before they crowd out the pages, keeping focus', () => {
        // At 500px the header has 472px. The English controls fit, the French ones don't.
        const sizes = { header: 472, add: 92, toolbar: 183 };
        const { header, add, iconsOnly } = renderHeader(sizes);
        add.focus();
        expect(iconsOnly()).toBe(false);

        sizes.add = 136;
        sizes.toolbar = 261;
        reportResize(add);
        expect(iconsOnly()).toBe(true);
        sizes.header = 490;
        reportResize(header);
        expect(iconsOnly()).toBe(true);
        sizes.header = 610;
        reportResize(header);
        expect(iconsOnly()).toBe(false);
        expect(document.activeElement).toBe(add);
      });

      it('remeasures when Done and Edit differ in width without a window resize', () => {
        const sizes = { header: 560, add: 136, toolbar: 261 };
        const { iconsOnly } = renderHeader(sizes);
        expect(iconsOnly()).toBe(true);
        sizes.toolbar = 232;
        ui.toggleReorganizeMode();
        expect(iconsOnly()).toBe(false);
        sizes.toolbar = 261;
        ui.toggleReorganizeMode();
        expect(iconsOnly()).toBe(true);
      });

      it('leaves room for the fourth button and sync icon when editing a synced page', () => {
        const sizes = { header: 472, add: 92, toolbar: 183 };
        const { header, iconsOnly } = renderHeader(sizes, { kind: 'area', id: 'kitchen' });
        expect(iconsOnly()).toBe(false);
        ui.toggleReorganizeMode();
        expect(tabBar.querySelector('.qa-tab-sync')).not.toBeNull();
        expect(iconsOnly()).toBe(true);
        sizes.header = 540;
        reportResize(header);
        expect(iconsOnly()).toBe(false);
      });
    });

    it('keeps Done and its Escape hint through a language change, then restores Edit', () => {
      const i18n = require('../../src/i18n.js');
      const { messages } = require('../../locale-packs/ar.json');
      const button = document.getElementById('reorganize-quick-controls-btn');
      const doneName = 'Save and exit reorganize mode (Esc)';
      setPages([{ id: 'home', name: 'Home', entityIds: [] }]);
      button.focus();
      ui.toggleReorganizeMode();
      expect(button.classList.contains('reorganize-active')).toBe(true);
      expect(button.querySelector('svg').dataset.icon).toBe('check');
      expect(button.querySelector('.qa-action-label').textContent).toBe('Done');
      expect(button.getAttribute('aria-label')).toBe('Done');
      expect(button.title).toBe(doneName);

      try {
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages });
        i18n.translateDocument();
        ui.renderActiveTab();
        expect(button.textContent).toBe(messages.Done);
        expect(button.title).toBe(messages[doneName]);
        expect(button.getAttribute('aria-label')).toBe(messages.Done);
        expect(document.querySelector('.qa-tab-add').textContent).toBe(messages['Add page']);

        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(button.classList.contains('reorganize-active')).toBe(false);
        expect(button.querySelector('svg').dataset.icon).toBe('pencil');
        expect(button.textContent).toBe(messages.Edit);
        expect(button.getAttribute('aria-label')).toBe(messages.Edit);
        expect(button.title).toBe(messages['Reorganize Quick Access']);
        expect(document.activeElement).toBe(button);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    describe('Add page outside reorganize mode', () => {
      const flush = async () => {
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };

      it('is beside the bar, named, whether or not the bar shows', () => {
        setPages([{ id: 'default', name: 'Home', entityIds: ['light.desk'] }]);
        ui.renderActiveTab();

        // One page and no Right now page: no tabs, and still a way to a second page.
        expect(tabBar.classList.contains('hidden')).toBe(true);
        const add = document.querySelector('.qa-tab-add');
        expect(tabBar.nextElementSibling).toBe(add);
        expect(add.getAttribute('aria-label')).toBe('Add page');
        expect(add.textContent).toBe('Add page');
        expect(add.querySelector('svg').dataset.icon).toBe('file-plus');
        expect(add.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
      });

      it('adds a light to the current page, then creates a second page from the page icon', async () => {
        setPages([{ id: 'default', name: 'Home', entityIds: [] }]);
        state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });
        ui.renderActiveTab();
        document.body.insertAdjacentHTML('beforeend', '<div id="quick-controls-list"></div>');
        ui.populateQuickControlsList();
        document.querySelector('#quick-controls-list [data-entity-id="light.bedroom"]').click();
        await flush();
        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([['light.bedroom']]);

        const add = document.querySelector('.qa-tab-add');
        add.removeAttribute('title');
        add.querySelector('svg').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const modal = document.getElementById('add-page-modal');
        expect(modal.querySelector('h2').textContent).toBe('Add page');
        // The ordinary dialog: likely names, and an empty page unless a room is chosen.
        expect(modal.querySelectorAll('.qa-add-chip')).toHaveLength(6);
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await flush();

        expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual(['Home', 'Bedroom']);
        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([
          ['light.bedroom'],
          [],
        ]);
        expect(state.CONFIG.activeTabId).toBe(state.CONFIG.customTabs[1].id);
        expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
      });

      it('fills the only page while that page is empty, as the first page of the home', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        ui.renderActiveTab();
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve({
            success: true,
            result: {
              get_states: [
                { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk' } },
              ],
              'config/area_registry/list': [],
              'config/entity_registry/list': [],
              'config/device_registry/list': [],
            }[type],
          })
        );

        document.querySelector('.qa-tab-add').click();
        await flush();
        document.querySelector('#add-page-save-btn').click();
        await flush();

        // The Starter, which fills the page on screen: a second page beside an empty first one
        // would leave the empty one in front.
        expect(state.CONFIG.customTabs).toEqual([
          { id: 'default', name: 'My entities', entityIds: ['light.desk'] },
        ]);
        expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
      });

      const oneLampHome = () =>
        mockRequest.mockImplementation(({ type }) =>
          Promise.resolve({
            success: true,
            result: {
              get_states: [
                { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk' } },
              ],
              'config/area_registry/list': [],
              'config/entity_registry/list': [],
              'config/device_registry/list': [],
            }[type],
          })
        );

      const withRightNowPage = () => {
        state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, rightNowPage: true } });
        // Saves answer with the main process's config: it has the page on too.
        defaultUpdateConfigImplementation(state.CONFIG);
      };

      it('shows the page it filled when it was pressed on the Right now page', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        withRightNowPage();
        ui.renderActiveTab();
        oneLampHome();
        tabBar.querySelector('.quick-access-tab-link[data-tab="right-now"]').click();
        await flush();
        expect(ui.isRightNowPageShowing()).toBe(true);

        document.querySelector('.qa-tab-add').click();
        await flush();
        document.querySelector('#add-page-save-btn').click();
        await flush();

        // The page is filled under the id it had, so nothing else says to leave Right now.
        expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.desk']);
        expect(ui.isRightNowPageShowing()).toBe(false);
        expect(
          tabBar
            .querySelector('.quick-access-tab-link[data-tab="default"]')
            .getAttribute('aria-selected')
        ).toBe('true');
      });

      it('opens the ordinary dialog without a connection, where the Starter could only wait', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        ui.renderActiveTab();
        require('../../src/websocket.js').isConnected.mockReturnValue(false);

        document.querySelector('.qa-tab-add').click();
        const modal = document.getElementById('add-page-modal');

        // Likely names at once and a Save that works: a page can be added with nothing loaded.
        expect(modal.querySelectorAll('.qa-add-chip')).toHaveLength(6);
        expect(modal.querySelector('#add-page-save-btn').disabled).toBe(false);
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await flush();
        expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual(['Home', 'Bedroom']);
      });

      it('puts the keyboard on the page it filled, not back on Add page', async () => {
        setPages([{ id: 'default', name: 'Home', nameIsDefault: true, entityIds: [] }]);
        withRightNowPage();
        ui.renderActiveTab();
        oneLampHome();
        // As the empty dashboard's own button does: a launcher that is gone once the page fills.
        const launcher = document.body.appendChild(document.createElement('button'));
        launcher.focus();
        ui.showAddPageModal({ starter: true });
        await flush();
        launcher.remove();
        document.querySelector('#add-page-save-btn').click();
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 350));

        expect(document.querySelector('.qa-tab-add')).not.toBeNull();
        expect(document.activeElement).not.toBe(document.querySelector('.qa-tab-add'));
        expect(document.activeElement.closest('.quick-access-tab')?.dataset.tab).toBe('default');
      });

      it('still adds an empty page beside an empty one while reorganizing', async () => {
        setPages([{ id: 'default', name: 'Home', entityIds: [] }]);
        ui.toggleReorganizeMode();

        document.querySelector('.qa-tab-add').click();
        const modal = document.getElementById('add-page-modal');
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await flush();

        expect(state.CONFIG.customTabs.map((page) => page.name)).toEqual(['Home', 'Bedroom']);
      });
    });

    it('always shows the bar with an add-page control in reorganize mode', () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      // Entering reorganize mode alone must reveal the page bar (no extra render).
      ui.toggleReorganizeMode();

      expect(tabBar.classList.contains('hidden')).toBe(false);
      expect(tabBar.classList.contains('reorganize')).toBe(true);
      expect(document.querySelector('.qa-tab-add')).not.toBeNull();

      // Active page exposes rename; delete is hidden while only one page exists.
      const activeTab = tabBar.querySelector('.quick-access-tab.active');
      expect(activeTab).not.toBeNull();
      expect(activeTab.querySelector('.qa-tab-rename')).not.toBeNull();
      expect(activeTab.querySelector('.qa-tab-delete')).toBeNull();
    });

    it('exposes a delete control on the active page when multiple pages exist', () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'bedroom'
      );
      ui.toggleReorganizeMode();

      const activeTab = tabBar.querySelector('.quick-access-tab.active');
      expect(activeTab.dataset.tab).toBe('bedroom');
      expect(activeTab.querySelector('.qa-tab-delete')).not.toBeNull();
      // Inactive pages carry no per-page controls.
      const inactive = tabBar.querySelector('.quick-access-tab:not(.active)');
      expect(inactive.querySelector('.qa-tab-rename')).toBeNull();
    });

    describe('moving pages in reorganize mode', () => {
      const threePages = [
        { id: 'a', name: 'A', entityIds: [] },
        { id: 'b', name: 'B', entityIds: [] },
        { id: 'c', name: 'C', entityIds: [] },
      ];
      const order = () => state.CONFIG.customTabs.map((tab) => tab.id);
      const pageSortable = () => {
        const Sortable = require('sortablejs');
        const call = [...Sortable.create.mock.calls]
          .reverse()
          .find(([element]) => element.classList.contains('quick-access-tab-scroll'));
        return call && { element: call[0], options: call[1] };
      };
      const altArrow = (target, key) =>
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true })
        );

      beforeEach(() => {
        window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        require('sortablejs').create.mockClear();
      });

      it('makes the page tabs draggable only while reorganizing', () => {
        setPages(threePages, 'b');
        ui.renderActiveTab();
        expect(pageSortable()).toBeUndefined();

        ui.toggleReorganizeMode();
        const sortable = pageSortable();
        expect(sortable.options).toEqual(
          expect.objectContaining({ draggable: '.quick-access-tab', direction: 'horizontal' })
        );
        // The edit buttons and the rename field are not drag handles.
        expect(sortable.options.filter).toContain('.qa-tab-btn');
        expect(sortable.options.filter).toContain('.qa-tab-rename-input');
        const instance = require('sortablejs').create.mock.results.find(
          (result, index) => require('sortablejs').create.mock.calls[index][0] === sortable.element
        ).value;

        ui.toggleReorganizeMode();
        expect(instance.destroy).toHaveBeenCalled();
      });

      it('saves the order a drag leaves and keeps the page on screen', async () => {
        setPages(threePages, 'b');
        ui.toggleReorganizeMode();
        const tabC = tabBar.querySelector('.quick-access-tab[data-tab="c"]');
        pageSortable().options.onEnd({ item: tabC, oldDraggableIndex: 2, newDraggableIndex: 0 });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(order()).toEqual(['c', 'a', 'b']);
        expect(state.CONFIG.activeTabId).toBe('b');
        expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({ customTabs: state.CONFIG.customTabs })
        );
        expect(
          [...tabBar.querySelectorAll('.quick-access-tab-link')].map((tab) => tab.dataset.tab)
        ).toEqual(['c', 'a', 'b']);
        expect(document.getElementById('quick-access-announcer').textContent).toBe(
          'Moved to position 1 of 3'
        );
      });

      it('saves nothing when a drag ends where it started', () => {
        setPages(threePages, 'b');
        ui.toggleReorganizeMode();
        window.electronAPI.updateConfig.mockClear();
        const tabB = tabBar.querySelector('.quick-access-tab[data-tab="b"]');
        pageSortable().options.onEnd({ item: tabB, oldDraggableIndex: 1, newDraggableIndex: 1 });
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });

      it('moves the focused page one place with Alt and the arrow keys, keeping focus', async () => {
        setPages(threePages, 'b');
        ui.toggleReorganizeMode();
        const link = tabBar.querySelector('.quick-access-tab-link[data-tab="a"]');
        link.focus();
        altArrow(link, 'ArrowRight');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(order()).toEqual(['b', 'a', 'c']);
        expect(document.activeElement.dataset.tab).toBe('a');

        // From the page's own edit buttons too, and not past the first place.
        setPages(threePages, 'b');
        ui.renderActiveTab();
        const rename = tabBar.querySelector('.quick-access-tab[data-tab="b"] .qa-tab-rename');
        altArrow(rename, 'ArrowLeft');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(order()).toEqual(['b', 'a', 'c']);
        window.electronAPI.updateConfig.mockClear();
        altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="b"]'), 'ArrowLeft');
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });

      it('follows the text direction: Alt+Left moves a page later right to left', async () => {
        setPages(threePages, 'b');
        document.documentElement.dir = 'rtl';
        try {
          ui.toggleReorganizeMode();
          altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="a"]'), 'ArrowLeft');
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(order()).toEqual(['b', 'a', 'c']);
        } finally {
          document.documentElement.dir = '';
        }
      });

      it('leaves Alt and the arrow keys alone outside reorganize mode', () => {
        setPages(threePages, 'b');
        ui.renderActiveTab();
        window.electronAPI.updateConfig.mockClear();
        altArrow(tabBar.querySelector('.quick-access-tab-link[data-tab="a"]'), 'ArrowRight');
        expect(order()).toEqual(['a', 'b', 'c']);
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });
    });

    describe('moving a tile to another page', () => {
      const pagesWithTiles = () => [
        { id: 'a', name: 'A', entityIds: ['light.living_room', 'light.bedroom'] },
        { id: 'b', name: 'Bedroom', entityIds: ['switch.bedroom'] },
      ];
      const tile = (entityId) =>
        document.querySelector(`#quick-controls [data-entity-id="${entityId}"]`);
      const tileSortable = () => {
        const Sortable = require('sortablejs');
        return [...Sortable.create.mock.calls]
          .reverse()
          .find(([element]) => element.id === 'quick-controls')[1];
      };
      const settle = async () => {
        for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      let elementFromPoint;

      beforeEach(() => {
        window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
          ...state.CONFIG,
          ...patch,
        }));
        state.setStates({
          'light.living_room': sampleStates['light.living_room'],
          'light.bedroom': sampleStates['light.bedroom'],
          'switch.bedroom': sampleStates['switch.bedroom'],
        });
        setPages(pagesWithTiles(), 'a');
        elementFromPoint = document.elementFromPoint;
        document.elementFromPoint = jest.fn(() => null);
        dialogs.showToast.mockClear();
      });

      afterEach(() => {
        document.elementFromPoint = elementFromPoint;
        ui.exitReorganizeMode();
      });

      it('moves a tile dropped on another page tab there, staying on this page', async () => {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const target = tabBar.querySelector('.quick-access-tab-link[data-tab="b"]');
        document.elementFromPoint.mockImplementation(() => target);

        const options = tileSortable();
        options.onStart();
        document.dispatchEvent(
          new MouseEvent('dragover', { clientX: 40, clientY: 10, bubbles: true, cancelable: true })
        );
        const tab = target.closest('.quick-access-tab');
        expect(tab.classList.contains('tile-drop-target')).toBe(true);
        options.onEnd({ item: tile('light.living_room'), originalEvent: {} });
        await settle();

        expect(tab.classList.contains('tile-drop-target')).toBe(false);
        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([
          ['light.bedroom'],
          ['switch.bedroom', 'light.living_room'],
        ]);
        expect(state.CONFIG.activeTabId).toBe('a');
        expect(tile('light.living_room')).toBeNull();
        expect(dialogs.showToast).toHaveBeenCalledWith('Moved to Bedroom', 'success', 1600);
      });

      it("saves the order as usual when the drop is on this page's own tab or no tab", async () => {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const own = tabBar.querySelector('.quick-access-tab-link[data-tab="a"]');
        document.elementFromPoint.mockImplementation(() => own);
        const options = tileSortable();
        options.onStart();
        document.dispatchEvent(
          new MouseEvent('dragover', { clientX: 5, clientY: 5, bubbles: true, cancelable: true })
        );
        expect(tabBar.querySelector('.tile-drop-target')).toBeNull();
        const grid = document.getElementById('quick-controls');
        grid.insertBefore(tile('light.bedroom'), tile('light.living_room'));
        options.onEnd({ item: tile('light.bedroom'), originalEvent: {} });
        await settle();

        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([
          ['light.bedroom', 'light.living_room'],
          ['switch.bedroom'],
        ]);
        expect(dialogs.showToast).not.toHaveBeenCalledWith(
          expect.stringContaining('Moved to'),
          expect.anything(),
          expect.anything()
        );
      });

      it('finds the tab under a touch drag that ends there', async () => {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const target = tabBar.querySelector('.quick-access-tab-link[data-tab="b"]');
        document.elementFromPoint.mockImplementation((x) => (x === 70 ? target : null));
        const options = tileSortable();
        options.onStart();
        options.onEnd({
          item: tile('light.bedroom'),
          originalEvent: { changedTouches: [{ clientX: 70, clientY: 12 }] },
        });
        await settle();
        expect(state.CONFIG.customTabs[1].entityIds).toEqual(['switch.bedroom', 'light.bedroom']);
      });

      it("offers the other pages in the tile's menu, and moves the tile to the one chosen", async () => {
        ui.renderActiveTab();
        tile('light.bedroom').dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        );
        expect(window.electronAPI.showEntityTileMenu).toHaveBeenLastCalledWith(
          'light.bedroom',
          expect.objectContaining({
            stripCandidates: expect.arrayContaining(['light.bedroom', 'light.living_room']),
          }),
          [{ id: 'b', name: 'Bedroom' }]
        );

        await ui.moveQuickAccessTileToPage('light.bedroom', 'b');
        expect(state.CONFIG.customTabs.map((page) => page.entityIds)).toEqual([
          ['light.living_room'],
          ['switch.bedroom', 'light.bedroom'],
        ]);
        expect(dialogs.showToast).toHaveBeenCalledWith('Moved to Bedroom', 'success', 1600);
      });

      it('offers no pages, and moves nothing, with only one page', async () => {
        setPages([pagesWithTiles()[0]], 'a');
        ui.renderActiveTab();
        tile('light.bedroom').dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        );
        expect(window.electronAPI.showEntityTileMenu).toHaveBeenLastCalledWith(
          'light.bedroom',
          expect.anything(),
          []
        );
        window.electronAPI.updateConfig.mockClear();
        expect(await ui.moveQuickAccessTileToPage('light.bedroom', 'nowhere')).toBeNull();
        expect(window.electronAPI.updateConfig).not.toHaveBeenCalled();
      });
    });

    it('duplicates the active page, saves it, and focuses the new page', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      setPages([{ id: 'home', name: 'Home', entityIds: ['light.living_room'] }]);
      state.setConfig({ ...state.CONFIG, favoriteEntities: ['light.living_room'] });
      ui.toggleReorganizeMode();
      const button = tabBar.querySelector('.qa-tab-duplicate');
      expect(button.getAttribute('aria-label')).toBe('Duplicate page');
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(state.CONFIG.customTabs).toHaveLength(2);
      expect(state.CONFIG.customTabs[1].name).toBe('Home copy');
      expect(state.CONFIG.customTabs[1].entityIds).toEqual(['light.living_room']);
      expect(document.activeElement.dataset.tab).toBe(state.CONFIG.customTabs[1].id);
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({ customTabs: state.CONFIG.customTabs })
      );
    });

    it('tells the companion when a page is duplicated', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      setPages([{ id: 'home', name: 'Home', entityIds: ['light.living_room'] }]);
      state.setConfig({ ...state.CONFIG, favoriteEntities: ['light.living_room'] });
      const changed = jest.fn();
      window.addEventListener('desktop-companion-page-changed', changed);
      try {
        ui.toggleReorganizeMode();
        tabBar.querySelector('.qa-tab-duplicate').click();
        for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(changed).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener('desktop-companion-page-changed', changed);
      }
    });

    it('removes a tile from a duplicated page only, leaving the original untouched', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });
      state.setConfig({
        ...state.CONFIG,
        customTabs: [
          { id: 'home', name: 'Home', entityIds: ['light.bedroom'] },
          { id: 'copy', name: 'Home copy', entityIds: ['light.bedroom'] },
        ],
        activeTabId: 'copy',
        favoriteEntities: ['light.bedroom'],
        tileSpans: { 'light.bedroom': { cols: 2 } },
        quickAccessTileOptions: { 'light.bedroom': { valueSize: 'large' } },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(true);
      document
        .querySelector('#quick-controls [data-entity-id="light.bedroom"] .remove-btn')
        .click();
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customTabs.find((page) => page.id === 'copy').entityIds).toEqual([]);
      expect(state.CONFIG.customTabs.find((page) => page.id === 'home').entityIds).toEqual([
        'light.bedroom',
      ]);
      expect(state.CONFIG.favoriteEntities).toEqual(['light.bedroom']);
      expect(state.CONFIG.tileSpans).toEqual({ 'light.bedroom': { cols: 2 } });
      expect(state.CONFIG.quickAccessTileOptions).toEqual({
        'light.bedroom': { valueSize: 'large' },
      });
    });

    it('asks to delete the page and its tiles, not just "its entities"', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'bedroom'
      );
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(false);

      tabBar.querySelector('.qa-tab-delete').click();
      await Promise.resolve();

      expect(dialogs.showConfirm).toHaveBeenLastCalledWith(
        'Delete page',
        'Delete “Bedroom” and its tiles?',
        expect.objectContaining({ confirmText: 'Delete' })
      );
    });

    it('says a removed tile leaves its page, in the confirmation and the toast', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });
      state.setConfig({
        ...state.CONFIG,
        customTabs: [
          { id: 'home', name: 'Home', entityIds: ['light.bedroom'] },
          { id: 'night', name: 'Night', entityIds: ['light.bedroom'] },
        ],
        activeTabId: 'night',
        favoriteEntities: ['light.bedroom'],
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(true);
      dialogs.showToast.mockClear();

      document
        .querySelector('#quick-controls [data-entity-id="light.bedroom"] .remove-btn')
        .click();
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const [, message] = dialogs.showConfirm.mock.calls.at(-1);
      expect(message).toMatch(/^Remove “.+” from “Night”\?$/);
      expect(dialogs.showToast).toHaveBeenCalledWith('Removed from “Night”', 'success', 2000);
    });

    it('moves focus to the page now shown after deleting a page', async () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'bedroom'
      );
      ui.toggleReorganizeMode();
      // Like the real confirmation, it is still animating out, with focus on its Delete button.
      const confirmation = document.createElement('div');
      confirmation.className = 'modal modal-closing';
      confirmation.innerHTML = '<button>Delete</button>';
      dialogs.showConfirm.mockImplementationOnce(async () => {
        document.body.appendChild(confirmation);
        confirmation.querySelector('button').focus();
        return true;
      });
      const deleteButton = tabBar.querySelector('.qa-tab-delete');
      deleteButton.focus();
      deleteButton.click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customTabs.map((page) => page.id)).toEqual(['default']);
      expect(document.activeElement).toBe(
        tabBar.querySelector('.quick-access-tab-link[data-tab="default"]')
      );
      confirmation.remove();
    });

    it('removes the graph cloned onto a duplicated page when that page is deleted', async () => {
      window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
        homeAssistant: {},
        ...state.CONFIG,
        ...patch,
      }));
      const graph = { id: 'graph:temps', name: 'Temps', span: 3, entityIds: ['sensor.indoor'] };
      setPages(
        [
          { id: 'home', name: 'Home', entityIds: ['graph:temps'] },
          { id: 'copy', name: 'Home copy', entityIds: ['graph:temps-copy'] },
        ],
        'copy'
      );
      const before = {
        ...state.CONFIG,
        comparisonGraphs: [graph, { ...graph, id: 'graph:temps-copy' }],
      };
      state.setConfig(before);
      ui.toggleReorganizeMode();
      dialogs.showConfirm.mockResolvedValueOnce(true);
      tabBar.querySelector('.qa-tab-delete').click();
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customTabs.map((page) => page.id)).toEqual(['home']);
      expect(state.CONFIG.comparisonGraphs.map((entry) => entry.id)).toEqual(['graph:temps']);
      expect(window.electronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({ comparisonGraphs: [graph] })
      );
      // Undo reads the saved layout, which still holds the deleted page and its graph.
      const { readDashboardHistory } = require('../../src/dashboard-history.js');
      const [saved] = readDashboardHistory(state.CONFIG);
      expect(saved.layout.customTabs.map((page) => page.id)).toEqual(['home', 'copy']);
      expect(saved.layout.comparisonGraphs.map((entry) => entry.id)).toEqual([
        'graph:temps',
        'graph:temps-copy',
      ]);
    });

    it('keeps one restore point for pages deleted in a row, and an Undo step for each', async () => {
      const { readDashboardHistory, readRestorePoints } = require('../../src/dashboard-history.js');
      const { toStoredPages } = require('../../src/page-names.cjs');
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
        // As the main process does, the save comes back with an unnamed page stored unnamed.
        window.electronAPI.updateConfig.mockImplementation(async (patch) => ({
          homeAssistant: {},
          ...state.CONFIG,
          ...patch,
          ...(patch.customTabs ? { customTabs: toStoredPages(patch.customTabs) } : {}),
        }));
        setPages([
          { id: 'default', name: 'All', nameIsDefault: true, entityIds: [] },
          { id: 'kitchen', name: 'Kitchen', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
          { id: 'office', name: 'Office', entityIds: [] },
        ]);
        ui.toggleReorganizeMode();
        const deletePage = async (id, seconds) => {
          jest.setSystemTime(Date.now() + seconds * 1000);
          // Only the page on screen has a Delete button; going to it changes no layout.
          await ui.switchQuickAccessPage(id);
          dialogs.showConfirm.mockResolvedValueOnce(true);
          tabBar.querySelector(`.quick-access-tab[data-tab="${id}"] .qa-tab-delete`).click();
          for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
          await new Promise((resolve) => setTimeout(resolve, 0));
        };
        const ids = (entries) =>
          entries.map((entry) => entry.layout.customTabs.map((page) => page.id).join('+'));

        await deletePage('office', 0);
        await deletePage('bedroom', 5);
        expect(state.CONFIG.customTabs.map((page) => page.id)).toEqual(['default', 'kitchen']);
        expect(ids(readDashboardHistory(state.CONFIG))).toEqual([
          'default+kitchen+bedroom',
          'default+kitchen+bedroom+office',
        ]);
        expect(ids(readRestorePoints(state.CONFIG))).toEqual(['default+kitchen+bedroom+office']);

        await deletePage('kitchen', 30);
        expect(ids(readRestorePoints(state.CONFIG))).toEqual([
          'default+kitchen',
          'default+kitchen+bedroom+office',
        ]);
      } finally {
        localStorage.clear();
        jest.useRealTimers();
      }
    });

    it('opens a themed add-page modal and creates a page from a preset chip', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();

      document.querySelector('.qa-tab-add').click();

      const modal = document.getElementById('add-page-modal');
      expect(modal).not.toBeNull();
      expect(modal.classList.contains('modal')).toBe(true);
      expect(modal.querySelector('.modal-header h2').textContent).toContain('Add page');

      const chipLabels = Array.from(modal.querySelectorAll('.qa-add-chip')).map(
        (c) => c.textContent
      );
      expect(chipLabels).toEqual(expect.arrayContaining(['Living Room', 'Bedroom', 'Kitchen']));

      // Clicking a preset chip fills the name input rather than instantly saving.
      const input = modal.querySelector('#add-page-name');
      Array.from(modal.querySelectorAll('.qa-add-chip'))
        .find((c) => c.textContent === 'Bedroom')
        .click();
      expect(input.value).toBe('Bedroom');
      expect(document.getElementById('add-page-modal')).not.toBeNull();

      // Saving creates the page and closes the modal.
      modal.querySelector('#add-page-save-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.getElementById('add-page-modal')).toBeNull();
      expect((state.CONFIG.customTabs || []).map((p) => p.name)).toContain('Bedroom');
    });

    it('persists only Quick Access fields and applies unrelated authoritative changes', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      const before = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockImplementationOnce((patch) =>
        Promise.resolve({
          ...before,
          ...patch,
          opacity: 0.71,
          profileSync: {
            ...before.profileSync,
            lastSyncStatus: 'success',
          },
        })
      );

      document.querySelector('.qa-tab-add').click();
      const modal = document.getElementById('add-page-modal');
      modal.querySelector('#add-page-name').value = 'Bedroom';
      modal.querySelector('#add-page-save-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
      const patch = mockElectronAPI.updateConfig.mock.calls[0][0];
      expect(Object.keys(patch).sort()).toEqual([
        'activeTabId',
        'comparisonGraphs',
        'customTabs',
        'favoriteEntities',
        'rightNowPageAfter',
      ]);
      expect(patch.homeAssistant).toBeUndefined();
      expect(patch.ui).toBeUndefined();
      expect(state.CONFIG.customTabs.map((page) => page.name)).toContain('Bedroom');
      expect(state.CONFIG.opacity).toBe(0.71);
      expect(state.CONFIG.profileSync.lastSyncStatus).toBe('success');
      expect(tabBar.querySelectorAll('.quick-access-tab')).toHaveLength(2);
      expect(dialogs.showToast).toHaveBeenCalledWith('Page added', 'success', 1600);
    });

    it('rolls page state and tabs back to the authoritative config after rejection', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      const authoritativeBefore = {
        ...JSON.parse(JSON.stringify(state.CONFIG)),
        opacity: 0.69,
      };
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'profile changed elsewhere',
        config: authoritativeBefore,
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        document.querySelector('.qa-tab-add').click();
        const modal = document.getElementById('add-page-modal');
        modal.querySelector('#add-page-name').value = 'Bedroom';
        modal.querySelector('#add-page-save-btn').click();
        await Promise.resolve();
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        consoleError.mockRestore();
      }

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
      expect(Object.keys(mockElectronAPI.updateConfig.mock.calls[0][0]).sort()).toEqual([
        'activeTabId',
        'comparisonGraphs',
        'customTabs',
        'favoriteEntities',
        'rightNowPageAfter',
      ]);
      expect(state.CONFIG.customTabs).toEqual([{ id: 'default', name: 'All', entityIds: [] }]);
      expect(state.CONFIG.opacity).toBe(0.69);
      expect(tabBar.querySelectorAll('.quick-access-tab')).toHaveLength(1);
      expect(tabBar.querySelector('.quick-access-tab-link').textContent).toBe('All');
      const retainedModal = document.getElementById('add-page-modal');
      expect(retainedModal).not.toBeNull();
      expect(retainedModal.querySelector('#add-page-name').value).toBe('Bedroom');
      expect(retainedModal.querySelector('#add-page-save-btn').disabled).toBe(false);
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('profile changed elsewhere'),
        'error',
        4000
      );
      expect(dialogs.showToast.mock.calls.some((call) => call[1] === 'success')).toBe(false);
    });

    it('sends complete Quick Access slices so a later write can carry an earlier optimistic edit', async () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'default'
      );
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      let rejectFirst;
      let resolveSecond;
      const firstWrite = new Promise((_resolve, reject) => {
        rejectFirst = reject;
      });
      const secondWrite = new Promise((resolve) => {
        resolveSecond = resolve;
      });
      mockElectronAPI.updateConfig
        .mockImplementationOnce(() => firstWrite)
        .mockImplementationOnce(() => secondWrite);
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        tabBar.querySelector('.quick-access-tab.active .qa-tab-rename').click();
        const renameInput = tabBar.querySelector('.qa-tab-rename-input');
        renameInput.value = 'Whole Home';
        renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        tabBar.querySelector('.quick-access-tab-link[data-tab="bedroom"]').click();

        expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(2);
        mockElectronAPI.updateConfig.mock.calls.forEach(([patch]) => {
          expect(Object.keys(patch).sort()).toEqual([
            'activeTabId',
            'comparisonGraphs',
            'customTabs',
            'favoriteEntities',
            'rightNowPageAfter',
          ]);
        });
        const secondPatch = mockElectronAPI.updateConfig.mock.calls[1][0];
        expect(secondPatch.customTabs[0].name).toBe('Whole Home');
        expect(secondPatch.activeTabId).toBe('bedroom');

        rejectFirst(new Error('first write failed'));
        await Promise.resolve();
        resolveSecond({
          ...authoritativeBefore,
          ...secondPatch,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        consoleError.mockRestore();
      }

      expect(state.CONFIG.customTabs[0].name).toBe('Whole Home');
      expect(state.CONFIG.activeTabId).toBe('bedroom');
    });

    it('rolls overlapping failed Quick Access writes back to the pre-batch baseline', async () => {
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: [] },
        ],
        'default'
      );
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.toggleReorganizeMode();
      mockElectronAPI.updateConfig.mockClear();

      let rejectFirst;
      let rejectSecond;
      mockElectronAPI.updateConfig
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectFirst = reject;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectSecond = reject;
            })
        );
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        tabBar.querySelector('.quick-access-tab.active .qa-tab-rename').click();
        const renameInput = tabBar.querySelector('.qa-tab-rename-input');
        renameInput.value = 'Whole Home';
        renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        tabBar.querySelector('.quick-access-tab-link[data-tab="bedroom"]').click();

        rejectFirst(new Error('first write failed'));
        await Promise.resolve();
        rejectSecond(new Error('second write failed'));
        await new Promise((resolve) => setTimeout(resolve, 0));
      } finally {
        consoleError.mockRestore();
      }

      expect(state.CONFIG.customTabs[0].name).toBe('All');
      expect(state.CONFIG.activeTabId).toBe('default');
      expect(tabBar.querySelector('.quick-access-tab-link.active').dataset.tab).toBe('default');
    });

    it('rolls an optimistic comparison graph addition back after rejection', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      mockElectronAPI.updateConfig.mockClear();

      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'graph write failed',
        config: authoritativeBefore,
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        await ui.addComparisonGraphTile();
      } finally {
        consoleError.mockRestore();
      }

      const patch = mockElectronAPI.updateConfig.mock.calls[0][0];
      expect(patch.comparisonGraphs).toHaveLength(1);
      expect(
        Object.keys(patch).every((key) =>
          [
            'activeTabId',
            'comparisonGraphs',
            'customTabs',
            'favoriteEntities',
            'rightNowPageAfter',
          ].includes(key)
        )
      ).toBe(true);
      expect(patch.homeAssistant).toBeUndefined();
      expect(patch.ui).toBeUndefined();
      expect(state.CONFIG.comparisonGraphs).toEqual([]);
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
      expect(document.querySelector('.comparison-graph-tile')).toBeNull();
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('graph write failed'),
        'error',
        4000
      );
    });

    it('lifts a showing error toast above the Done and Delete footer the editor adds after it opens', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="toast-container"><div class="toast error">Could not save</div></div>'
      );
      const container = document.getElementById('toast-container');
      // jsdom has no layout: put the footer where the editor puts it, along the window's bottom
      // edge, and the toast where the stack rests, 20px above it, over the footer.
      const isFooter = (element) => element.classList.contains('modal-footer');
      const clientRects = jest
        .spyOn(Element.prototype, 'getClientRects')
        .mockImplementation(function () {
          return isFooter(this) ? [{}] : [];
        });
      const boundingRect = jest
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(function () {
          let top = 0;
          if (isFooter(this)) top = window.innerHeight - 60;
          else if (this === container) top = window.innerHeight - 60;
          return { top, bottom: top + 40, left: 0, right: 100, width: 100, height: 40 };
        });

      try {
        await ui.addComparisonGraphTile();
        expect(document.querySelector('.comparison-graph-modal-footer')).not.toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The editor was open and empty when it was first docked against; the footer came after.
        expect(container.style.bottom).toBe('68px');
      } finally {
        clientRects.mockRestore();
        boundingRect.mockRestore();
      }
    });

    it('unregisters a comparison graph editor that closes after its graph is deleted', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      expect(modal).not.toBeNull();

      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('.comparison-graph-modal-footer button').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();

      // A connection change closes open detail dialogs; the deleted editor must not be among them.
      const closeDialog = jest.spyOn(dialogs, 'closeDialog');
      ui.ensureEntityCacheScope({ force: true });
      expect(closeDialog).not.toHaveBeenCalledWith(modal, expect.anything());
      closeDialog.mockRestore();
    });

    describe("the comparison graph editor's guidance", () => {
      const sensors = (count) =>
        Object.fromEntries(
          Array.from({ length: count }, (_value, index) => {
            const id = `sensor.room_${index}`;
            return [
              id,
              {
                entity_id: id,
                state: String(20 + index),
                attributes: { friendly_name: `Room ${index}`, unit_of_measurement: '°C' },
              },
            ];
          })
        );
      const openEditor = async (homeSensors) => {
        setPages([{ id: 'default', name: 'All', entityIds: [] }]);
        state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
        state.setStates(homeSensors);
        ui.renderActiveTab();
        await ui.addComparisonGraphTile();
        await new Promise((resolve) => setTimeout(resolve, 0));
        const modal = document.querySelector('.comparison-graph-modal');
        return {
          modal,
          hint: modal.querySelector('.comparison-graph-hint'),
          search: modal.querySelector('input[type="text"][aria-label]'),
          list: modal.querySelector('.entity-selector-list'),
        };
      };
      const addButtons = (list) => [...list.querySelectorAll('.entity-selector-btn.add')];

      afterEach(() => {
        document.querySelector('.comparison-graph-modal .close-btn')?.click();
      });

      it('opens on the Graph name field, not on Close', async () => {
        const { modal } = await openEditor(sensors(3));

        expect(document.activeElement).toBe(
          modal.querySelector('input[id^="comparison-graph-name-"]')
        );
      });

      it('says how many sensors are chosen and what the limit is, not "3 of 7"', async () => {
        const { hint, list } = await openEditor(sensors(10));
        expect(hint.textContent).toBe('Up to 7 sensors. Selected: 0.');

        addButtons(list)[0].click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(hint.textContent).toBe('Up to 7 sensors. Selected: 1.');
      });

      it('writes the counts and the width choices in the digits of the language', async () => {
        const i18n = require('../../src/i18n.js');
        // An Arabic interface on a computer set to Egypt writes Arabic-Indic digits.
        i18n.setLocaleBootstrap({ systemLocale: 'ar-EG', activeLocale: 'ar', messages: {} });
        try {
          const { modal, hint } = await openEditor(sensors(3));
          expect(hint.textContent).toBe('Up to ٧ sensors. Selected: ٠.');
          const widths = [...modal.querySelectorAll('option')]
            .map((option) => option.textContent)
            .filter((text) => text.endsWith('tiles wide'));
          expect(widths.length).toBeGreaterThan(0);
          for (const text of widths) expect(text).toMatch(/^[٠-٩]+ tiles wide$/);
        } finally {
          i18n.setLocaleBootstrap({ systemLocale: '', activeLocale: 'en', messages: {} });
        }
      });

      it('lists mixed units with the comma of the language', async () => {
        const i18n = require('../../src/i18n.js');
        const home = {
          ...sensors(1),
          'sensor.humidity': {
            entity_id: 'sensor.humidity',
            state: '40',
            attributes: { friendly_name: 'Humidity', unit_of_measurement: '%' },
          },
        };
        i18n.setLocaleBootstrap({ activeLocale: 'ar', messages: {} });
        try {
          const { modal, list } = await openEditor(home);
          for (let added = 0; added < 2; added += 1) {
            addButtons(list)[0].click();
            await new Promise((resolve) => setTimeout(resolve, 0));
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          const warning = modal.querySelector('.comparison-graph-warning');
          expect(warning.hidden).toBe(false);
          expect(warning.textContent).toMatch(/^Mixed units \((°C، %|%، °C)\)/);
        } finally {
          i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
        }
      });

      it('says why every Add is disabled once the limit is reached', async () => {
        const home = sensors(10);
        const { hint, list } = await openEditor(home);
        state.setConfig({
          ...state.CONFIG,
          comparisonGraphs: [
            {
              ...state.CONFIG.comparisonGraphs[0],
              entityIds: Object.keys(home).slice(0, 7),
            },
          ],
        });
        // The editor redraws its list on a keystroke in the search field, from the stored graph.
        const search = document.querySelector('.comparison-graph-modal input[aria-label]');
        search.value = 'room';
        search.dispatchEvent(new Event('input', { bubbles: true }));

        expect(hint.textContent).toBe('Maximum reached. Remove a sensor to add another.');
        expect(addButtons(list).length).toBeGreaterThan(0);
        expect(addButtons(list).every((button) => button.disabled)).toBe(true);
      });

      it('says that nothing matches a search, not that the home has no sensors', async () => {
        const { search, list } = await openEditor(sensors(4));

        search.value = 'garage';
        search.dispatchEvent(new Event('input', { bubbles: true }));

        expect(list.textContent).toBe('No sensors match “garage”');
      });

      it('still says there are no numeric sensors in a home that has none', async () => {
        const { list } = await openEditor({
          'light.lamp': { entity_id: 'light.lamp', state: 'on', attributes: {} },
        });

        expect(list.textContent).toBe('No numeric sensors found');
      });

      it('gives the count line room above the search field', async () => {
        const { hint } = await openEditor(sensors(2));

        expect(hint.classList.contains('comparison-graph-hint')).toBe(true);
        expect(hint.classList.contains('form-help')).toBe(true);
      });
    });

    it('limits a comparison graph name like a page name', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();

      const nameInput = document.querySelector('.comparison-graph-modal input.form-control');
      expect(nameInput.maxLength).toBe(40);
    });

    it('names the comparison graph editor fields, the sensor buttons and the graph tile', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      state.setStates({
        'sensor.hall_temp': {
          entity_id: 'sensor.hall_temp',
          state: '19',
          attributes: { friendly_name: 'Hall temp', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();

      const modal = document.querySelector('.comparison-graph-modal');
      const [nameLabel, widthLabel] = modal.querySelectorAll('label');
      const nameInput = modal.querySelector('input.form-control');
      const widthSelect = modal.querySelector('select.form-control');
      expect(nameLabel.htmlFor).toBe(nameInput.id);
      expect(widthLabel.htmlFor).toBe(widthSelect.id);
      expect(nameInput.id).not.toBe('');

      const search = [...modal.querySelectorAll('input')].find((input) => input !== nameInput);
      expect(search.getAttribute('aria-label')).toBe('Search sensors...');
      expect(search.spellcheck).toBe(false);

      const row = modal.querySelector('.entity-item');
      const described = document.getElementById(
        row.querySelector('button').getAttribute('aria-describedby')
      );
      expect(described.textContent).toBe('Hall temp');

      const tile = document.querySelector('.comparison-graph-tile');
      expect(tile.getAttribute('role')).toBe('group');
      expect(tile.getAttribute('aria-label')).toBe(nameInput.value);
    });

    it('shows the kept name again when the graph name is cleared', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();

      const nameInput = document.querySelector('.comparison-graph-modal input.form-control');
      const kept = nameInput.value;
      expect(kept).not.toBe('');
      nameInput.value = '';
      nameInput.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(nameInput.value).toBe(kept);
    });

    it('serializes comparison graph editor mutations while persistence is pending', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({
        ...state.CONFIG,
        comparisonGraphs: [],
      });
      ui.renderActiveTab();
      mockElectronAPI.updateConfig.mockClear();

      const beforeAdd = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockImplementationOnce((patch) =>
        Promise.resolve({
          ...beforeAdd,
          ...patch,
        })
      );
      await ui.addComparisonGraphTile();

      const modal = document.querySelector('.comparison-graph-modal');
      expect(modal).not.toBeNull();
      mockElectronAPI.updateConfig.mockClear();
      const beforeEdit = JSON.parse(JSON.stringify(state.CONFIG));
      let resolveEdit;
      let editPatch;
      mockElectronAPI.updateConfig.mockImplementationOnce(
        (patch) =>
          new Promise((resolve) => {
            editPatch = patch;
            resolveEdit = resolve;
          })
      );

      const nameInput = modal.querySelector('input.form-control');
      const widthSelect = modal.querySelector('select.form-control');
      nameInput.value = 'Rooms';
      nameInput.dispatchEvent(new Event('change', { bubbles: true }));

      // Nothing is disabled while the save runs: disabling the focused control drops the keyboard
      // to <body>, and Done or Close would swallow the click that follows the field's change.
      expect(nameInput.disabled).toBe(false);
      expect(widthSelect.disabled).toBe(false);
      expect(modal.querySelector('.comparison-graph-modal-footer button').disabled).toBe(false);
      expect(modal.querySelector('.close-btn').disabled).toBe(false);

      // Closing while it saves waits for the save instead of dropping the click or the Escape.
      modal.querySelector('.close-btn').click();
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(document.querySelector('.comparison-graph-modal')).toBe(modal);

      // A second change while one is saving is ignored, not queued behind it.
      widthSelect.value = '2';
      widthSelect.dispatchEvent(new Event('change', { bubbles: true }));
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);

      resolveEdit({
        ...beforeEdit,
        ...editPatch,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.comparisonGraphs[0].name).toBe('Rooms');
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
    });

    it('closes the graph editor on the first click of Done after renaming, even while the rename saves', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      const beforeEdit = JSON.parse(JSON.stringify(state.CONFIG));
      let resolveEdit;
      let editPatch;
      mockElectronAPI.updateConfig.mockImplementationOnce(
        (patch) =>
          new Promise((resolve) => {
            editPatch = patch;
            resolveEdit = resolve;
          })
      );

      const nameInput = modal.querySelector('input.form-control');
      nameInput.focus();
      nameInput.value = 'Garage';
      // Pressing Done blurs the field, which saves, and then clicks.
      nameInput.dispatchEvent(new Event('change', { bubbles: true }));
      modal.querySelector('.comparison-graph-modal-footer .btn-primary').click();
      expect(document.querySelector('.comparison-graph-modal')).toBe(modal);

      resolveEdit({ ...beforeEdit, ...editPatch });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
      expect(state.CONFIG.comparisonGraphs[0].name).toBe('Garage');
    });

    it('keeps the keyboard on a sensor row while it is added and removed, and the list where it was', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      state.setStates({
        'sensor.hall_temp': {
          entity_id: 'sensor.hall_temp',
          state: '19',
          attributes: { friendly_name: 'Hall temp', unit_of_measurement: '°C' },
        },
        'sensor.attic_temp': {
          entity_id: 'sensor.attic_temp',
          state: '21',
          attributes: { friendly_name: 'Attic temp', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      const rowButton = (entityId) =>
        modal.querySelector(`[data-focus-key="graph-sensor:${entityId}"]`);
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
      // The editor takes its own focus (the name field) as it opens; then the user tabs to a row.
      await settle();
      expect(document.activeElement).toBe(modal.querySelector('input.form-control'));

      const addAttic = rowButton('sensor.attic_temp');
      addAttic.focus();
      addAttic.click();
      await settle();
      // The row moved to the top as a selected sensor; focus moved with it, not to <body>.
      expect(rowButton('sensor.attic_temp').textContent).toBe('Remove');
      expect(document.activeElement).toBe(rowButton('sensor.attic_temp'));

      rowButton('sensor.attic_temp').click();
      await settle();
      expect(rowButton('sensor.attic_temp').textContent).toBe('Add');
      expect(document.activeElement).toBe(rowButton('sensor.attic_temp'));
    });

    it('closes the graph editor on Escape without ending Reorganize mode behind it', async () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      state.setConfig({ ...state.CONFIG, comparisonGraphs: [] });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      await ui.addComparisonGraphTile();
      const modal = document.querySelector('.comparison-graph-modal');
      expect(modal).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.activeElement.dispatchEvent(event);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(event.defaultPrevented).toBe(true);
      expect(document.querySelector('.comparison-graph-modal')).toBeNull();
      expect(document.getElementById('quick-controls').classList).toContain('reorganize-mode');
    });

    it('closes the add-page modal when leaving reorganize mode', () => {
      setPages([{ id: 'default', name: 'All', entityIds: [] }]);
      ui.toggleReorganizeMode();
      document.querySelector('.qa-tab-add').click();
      expect(document.getElementById('add-page-modal')).not.toBeNull();

      ui.toggleReorganizeMode();
      expect(document.getElementById('add-page-modal')).toBeNull();
    });

    describe('page tab strip', () => {
      const pagesNamed = (count) =>
        Array.from({ length: count }, (_, index) => ({
          id: `p${index + 1}`,
          name: `Page ${index + 1}`,
          entityIds: [],
        }));
      const strip = () => tabBar.querySelector('.quick-access-tab-scroll');
      const links = () => [...tabBar.querySelectorAll('.quick-access-tab-link')];
      const press = (target, key, init = {}) => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        target.dispatchEvent(event);
        return event;
      };
      const settle = async () => {
        for (let tick = 0; tick < 6; tick += 1) await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };

      it('is a tab list whose one Tab stop is the active page', () => {
        setPages(pagesNamed(4), 'p3');
        ui.renderActiveTab();

        expect(strip().getAttribute('role')).toBe('tablist');
        expect(strip().getAttribute('aria-label')).toBe('Quick Access views');
        expect(tabBar.getAttribute('role')).toBeNull();
        expect(links().map((link) => link.getAttribute('role'))).toEqual(Array(4).fill('tab'));
        expect(links().map((link) => link.tabIndex)).toEqual([-1, -1, 0, -1]);
        expect(links().map((link) => link.getAttribute('aria-selected'))).toEqual([
          'false',
          'false',
          'true',
          'false',
        ]);
      });

      it('names the grid as the panel of the active tab, and drops that when there are no tabs', () => {
        const grid = document.getElementById('quick-controls');
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        const activeTab = links()[1];
        expect(
          links().every((link) => link.getAttribute('aria-controls') === 'quick-controls')
        ).toBe(true);
        expect(grid.getAttribute('role')).toBe('tabpanel');
        expect(grid.getAttribute('aria-labelledby')).toBe(activeTab.id);
        expect(activeTab.id).toBeTruthy();

        ui.toggleReorganizeMode();
        expect(grid.getAttribute('role')).toBeNull();
        expect(grid.getAttribute('aria-labelledby')).toBeNull();
        ui.toggleReorganizeMode();
        expect(grid.getAttribute('role')).toBe('tabpanel');

        setPages(pagesNamed(1));
        ui.renderActiveTab();
        expect(grid.getAttribute('role')).toBeNull();
      });

      it('moves to the next, previous, first and last page with the arrows, Home and End', async () => {
        setPages(pagesNamed(4), 'p2');
        ui.renderActiveTab();
        links()[1].focus();

        const right = press(links()[1], 'ArrowRight');
        await settle();
        expect(right.defaultPrevented).toBe(true);
        expect(state.CONFIG.activeTabId).toBe('p3');
        // The bar was rebuilt by the switch; focus is on the new active page's button.
        expect(document.activeElement).toBe(links()[2]);
        expect(document.activeElement.classList.contains('active')).toBe(true);

        press(document.activeElement, 'End');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p4');
        press(document.activeElement, 'ArrowRight');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p1');
        press(document.activeElement, 'ArrowLeft');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p4');
        press(document.activeElement, 'Home');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p1');
        expect(document.activeElement.dataset.tab).toBe('p1');
        expect(links().map((link) => link.tabIndex)).toEqual([0, -1, -1, -1]);
      });

      it('swaps the arrows when the text runs right to left', async () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        strip().style.direction = 'rtl';
        links()[1].focus();

        press(links()[1], 'ArrowLeft');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p3');
        press(document.activeElement, 'ArrowRight');
        await settle();
        expect(state.CONFIG.activeTabId).toBe('p2');
      });

      it('does not hijack keys with modifiers or arrows aimed at the page buttons', () => {
        setPages(pagesNamed(3), 'p1');
        ui.toggleReorganizeMode();
        const rename = tabBar.querySelector('.qa-tab-rename');
        rename.focus();
        expect(press(rename, 'ArrowRight').defaultPrevented).toBe(false);
        expect(press(links()[0], 'ArrowRight', { shiftKey: true }).defaultPrevented).toBe(false);
        expect(state.CONFIG.activeTabId).toBe('p1');
      });

      it('leaves the arrows alone while the pages are being edited', () => {
        setPages(pagesNamed(3), 'p1');
        ui.toggleReorganizeMode();
        links()[0].focus();

        // The pages are buttons in a group then, each one a Tab stop, so no arrow key is promised.
        expect(press(links()[0], 'ArrowRight').defaultPrevented).toBe(false);
        expect(press(links()[0], 'End').defaultPrevented).toBe(false);
        expect(state.CONFIG.activeTabId).toBe('p1');
      });

      it('keeps keyboard focus on a page button through rebuilds of the bar', () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        links()[2].focus();
        const before = links()[2];

        ui.renderActiveTab();
        ui.renderActiveTab();

        expect(before.isConnected).toBe(false);
        expect(document.activeElement).toBe(links()[2]);
        expect(document.activeElement.dataset.tab).toBe('p3');
      });

      it('does not redraw the pages after a save the host answers with them stored unnamed', async () => {
        // Main stores a page nobody named with an empty name, where the renderer shows it as "All"
        // or "View 2" with a marker. That is the same layout, so the bar stays as it was drawn.
        setPages([
          { id: 'p1', name: '', entityIds: [] },
          { id: 'p2', name: '', entityIds: [] },
        ]);
        ui.renderActiveTab();
        mockElectronAPI.updateConfig.mockImplementationOnce(async (patch) => ({
          ...state.CONFIG,
          ...patch,
          customTabs: patch.customTabs.map(({ nameIsDefault, ...page }) =>
            nameIsDefault ? { ...page, name: '' } : page
          ),
        }));

        links()[1].click();
        const drawn = links()[1];
        await settle();

        expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
        expect(state.CONFIG.activeTabId).toBe('p2');
        expect(drawn.isConnected).toBe(true);
      });

      it('does not steal focus the bar never had', () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        outside.focus();

        ui.renderActiveTab();

        expect(document.activeElement).toBe(outside);
      });

      it('saves nothing and tells nobody when the page already shown is chosen', async () => {
        setPages(pagesNamed(3), 'p2');
        ui.renderActiveTab();
        const changed = jest.fn();
        window.addEventListener('desktop-companion-page-changed', changed);
        mockElectronAPI.updateConfig.mockClear();
        try {
          links()[1].click();
          await settle();
          expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
          expect(changed).not.toHaveBeenCalled();
          expect(await ui.switchQuickAccessPage('p2')).toEqual(
            expect.objectContaining({ success: true })
          );

          links()[2].click();
          await settle();
          expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);
          expect(changed).toHaveBeenCalledTimes(1);
        } finally {
          window.removeEventListener('desktop-companion-page-changed', changed);
        }
      });

      it('gives a long page name an ellipsis box, its own text direction and a tooltip', () => {
        const longName = 'Donaudampfschifffahrtsgesellschaft Kapitänspatent';
        setPages([
          { id: 'a', name: 'Home', entityIds: [] },
          { id: 'b', name: longName, entityIds: [] },
        ]);
        ui.renderActiveTab();

        const [home, long] = links();
        expect(long.title).toBe(longName);
        expect(home.title).toBe('Home');
        expect(long.textContent).toBe(longName);
        const label = long.querySelector('.quick-access-tab-label');
        expect(label.dir).toBe('auto');
        expect(label.textContent).toBe(longName);

        ui.toggleReorganizeMode();
        expect(links()[1].title).toBe(`${longName}\nDouble-click to rename\nDrag to move`);
      });

      describe('with a strip that overflows', () => {
        let scrollTo;
        let scrollLeft;
        const restore = [];

        // jsdom has no layout, so the strip is given one: 300px wide, 1200px of 90px tabs placed
        // 100px apart, scrolled by `scrollLeft`.
        const mockLayout = () => {
          scrollLeft = 0;
          // As a browser keeps the offset between the start and the end of the content.
          const clamp = (value) => Math.max(0, Math.min(value, 900));
          scrollTo = jest.fn(({ left }) => {
            scrollLeft = clamp(left);
          });
          const isStrip = (element) => element.classList?.contains('quick-access-tab-scroll');
          const patch = (name, descriptor) => {
            const original = Object.getOwnPropertyDescriptor(Element.prototype, name);
            Object.defineProperty(Element.prototype, name, { configurable: true, ...descriptor });
            restore.push(() => {
              if (original) Object.defineProperty(Element.prototype, name, original);
              else delete Element.prototype[name];
            });
          };
          const fallback = (name) => Object.getOwnPropertyDescriptor(Element.prototype, name)?.get;
          const clientWidth = fallback('clientWidth');
          const scrollWidth = fallback('scrollWidth');
          const scrollLeftGetter = fallback('scrollLeft');
          patch('clientWidth', {
            get: function get() {
              return isStrip(this) ? 300 : clientWidth?.call(this);
            },
          });
          patch('scrollWidth', {
            get: function get() {
              return isStrip(this) ? 1200 : scrollWidth?.call(this);
            },
          });
          patch('scrollLeft', {
            get: function get() {
              return isStrip(this) ? scrollLeft : scrollLeftGetter?.call(this);
            },
            set: function set(value) {
              if (isStrip(this)) scrollLeft = clamp(value);
            },
          });
          patch('scrollTo', {
            value: function scroll(options) {
              if (isStrip(this)) scrollTo(options);
            },
          });
          const getBoundingClientRect = Element.prototype.getBoundingClientRect;
          patch('getBoundingClientRect', {
            value: function boundingRect() {
              const rect = (left, right) => ({
                left,
                right,
                top: 0,
                bottom: 24,
                width: right - left,
              });
              if (isStrip(this)) return rect(0, 300);
              if (this.classList?.contains('quick-access-tab')) {
                const index = [...this.parentElement.querySelectorAll('.quick-access-tab')].indexOf(
                  this
                );
                return rect(index * 100 - scrollLeft, index * 100 + 90 - scrollLeft);
              }
              return getBoundingClientRect.call(this);
            },
          });
        };

        beforeEach(() => {
          mockLayout();
          setPages(pagesNamed(12), 'p1');
          ui.renderActiveTab();
          scrollTo.mockClear();
        });

        afterEach(() => {
          restore
            .splice(0)
            .reverse()
            .forEach((undo) => undo());
        });

        it('glides the active page into view after a switch, clear of the faded edge', async () => {
          await ui.switchQuickAccessPage('p10');
          // Tab 10 is at 900..990 in a 300px strip: its right edge goes 20px inside the strip's.
          expect(scrollTo).toHaveBeenCalledWith({ left: 710, behavior: 'smooth' });
        });

        it('glides to an earlier page the same way, unless motion is reduced', async () => {
          await ui.switchQuickAccessPage('p10');
          scrollTo.mockClear();
          await ui.switchQuickAccessPage('p2');
          // Tab 2 is at 100..190, and the strip is scrolled to 710.
          expect(scrollTo).toHaveBeenLastCalledWith({ left: 80, behavior: 'smooth' });

          window.matchMedia = jest.fn(() => ({ matches: true }));
          try {
            scrollTo.mockClear();
            await ui.switchQuickAccessPage('p11');
            expect(scrollTo).toHaveBeenLastCalledWith(
              expect.objectContaining({ behavior: 'auto' })
            );
          } finally {
            delete window.matchMedia;
          }
        });

        it('leaves the strip alone when the active page is already in view', async () => {
          scrollTo.mockClear();
          await ui.switchQuickAccessPage('p2');
          expect(scrollTo).not.toHaveBeenCalled();
        });

        it('scrolls to the page that is active when the bar is first drawn', () => {
          // A restart: the saved page is the last, and nothing has been scrolled yet.
          strip().remove();
          scrollLeft = 0;
          setPages(pagesNamed(12), 'p12');
          ui.renderActiveTab();

          // Tab 12 is at 1100..1190; the browser stops at the end, 10px short of the margin.
          expect(scrollTo).toHaveBeenCalledWith({ left: 910, behavior: 'auto' });
        });

        it('keeps where the person scrolled across a rebuild when the active page is in view', async () => {
          await ui.switchQuickAccessPage('p2');
          scrollLeft = 40;
          ui.renderActiveTab();
          expect(scrollLeft).toBe(40);
        });

        it('fades the edges that have pages beyond them', () => {
          const fade = () => strip().dataset.overflow || '';
          ui.renderActiveTab();
          expect(fade()).toBe('right');

          scrollLeft = 400;
          strip().dispatchEvent(new Event('scroll'));
          expect(fade()).toBe('both');

          scrollLeft = 900;
          strip().dispatchEvent(new Event('scroll'));
          expect(fade()).toBe('left');
        });

        it('scrolls sideways with a plain wheel, and lets go at the ends', () => {
          const wheel = (init) => {
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
            strip().dispatchEvent(event);
            return event;
          };

          const down = wheel({ deltaY: 120 });
          expect(down.defaultPrevented).toBe(true);
          expect(scrollLeft).toBe(120);

          const up = wheel({ deltaY: -50 });
          expect(up.defaultPrevented).toBe(true);
          expect(scrollLeft).toBe(70);

          // Already at the start: the wheel goes on to scroll the panel.
          scrollLeft = 0;
          expect(wheel({ deltaY: -50 }).defaultPrevented).toBe(false);
          // At the end the same.
          scrollLeft = 900;
          expect(wheel({ deltaY: 50 }).defaultPrevented).toBe(false);
          expect(scrollLeft).toBe(900);
          // Sideways wheels and swipes are the browser's.
          scrollLeft = 100;
          expect(wheel({ deltaX: 80, deltaY: 10 }).defaultPrevented).toBe(false);
          expect(scrollLeft).toBe(100);
        });
      });

      describe('while reorganizing', () => {
        it('holds buttons, not tabs, and marks the current page', () => {
          setPages(pagesNamed(3), 'p2');
          ui.toggleReorganizeMode();

          expect(strip().getAttribute('role')).toBe('group');
          expect(strip().querySelectorAll('[role="tab"]')).toHaveLength(0);
          expect(links().map((link) => link.getAttribute('aria-current'))).toEqual([
            null,
            'page',
            null,
          ]);
          expect(links().map((link) => link.getAttribute('aria-selected'))).toEqual([
            null,
            null,
            null,
          ]);
          // Without a tab list's arrow keys, Tab has to reach every page, then the active page's
          // own buttons.
          expect(links().map((link) => link.tabIndex)).toEqual([0, 0, 0]);
          expect(
            [...tabBar.querySelectorAll('button')].every((button) => button.tabIndex === 0)
          ).toBe(true);
        });

        it('keeps Add page beside the strip, and the same button between renders', () => {
          setPages(pagesNamed(12), 'p12');
          ui.toggleReorganizeMode();

          const add = document.querySelector('.qa-tab-add');
          expect(add).not.toBeNull();
          expect(strip().contains(add)).toBe(false);
          expect(add.parentElement).toBe(tabBar.parentElement);
          expect(tabBar.nextElementSibling).toBe(add);

          add.focus();
          ui.renderActiveTab();
          expect(document.querySelector('.qa-tab-add')).toBe(add);
          expect(document.activeElement).toBe(add);

          // Leaving reorganize mode keeps it: a page can be added either way.
          ui.toggleReorganizeMode();
          expect(document.querySelector('.qa-tab-add')).toBe(add);
        });

        it('keeps focus on a page button such as Duplicate through a rebuild', () => {
          setPages(pagesNamed(3), 'p2');
          ui.toggleReorganizeMode();
          const duplicate = tabBar.querySelector('.qa-tab-duplicate');
          duplicate.focus();

          ui.renderActiveTab();

          expect(document.activeElement.classList.contains('qa-tab-duplicate')).toBe(true);
          expect(document.activeElement.isConnected).toBe(true);
        });
      });

      describe('renaming a page', () => {
        const startRename = () => {
          tabBar.querySelector('.qa-tab-rename').click();
          const input = tabBar.querySelector('.qa-tab-rename-input');
          expect(document.activeElement).toBe(input);
          return input;
        };

        it('puts focus back on the page after Enter', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          expect(input.dir).toBe('auto');
          input.value = 'Hall';
          press(input, 'Enter');
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Hall');
          expect(document.activeElement).toBe(links()[0]);
          expect(document.activeElement.textContent).toBe('Hall');
        });

        it('puts focus back on the page after Escape, without leaving reorganize mode', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          input.value = 'Hall';
          press(input, 'Escape');
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Page 1');
          expect(document.activeElement).toBe(links()[0]);
          expect(tabBar.classList.contains('reorganize')).toBe(true);
        });

        it('keeps renaming through the Enter that commits an input method candidate', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          input.value = '客厅';

          for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
            const event = new KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
              cancelable: true,
              ...init,
            });
            input.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
          }
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Page 1');
          expect(tabBar.querySelector('.qa-tab-rename-input')).toBe(input);
          press(input, 'Enter');
          await settle();
          expect(state.CONFIG.customTabs[0].name).toBe('客厅');
        });

        it('keeps focus where the person went when the field loses it', async () => {
          setPages(pagesNamed(2), 'p1');
          ui.toggleReorganizeMode();
          const input = startRename();
          const elsewhere = document.createElement('button');
          document.body.appendChild(elsewhere);
          input.value = 'Hall';
          elsewhere.focus();
          await settle();

          expect(state.CONFIG.customTabs[0].name).toBe('Hall');
          expect(document.activeElement).toBe(elsewhere);
        });
      });
    });

    describe('reorganize mode tiles', () => {
      const device = (id, name, value = 'off') => ({
        entity_id: id,
        state: value,
        attributes: { friendly_name: name },
      });
      const tileIds = () =>
        [...document.querySelectorAll('#quick-controls .control-item')].map(
          (tile) => tile.dataset.entityId
        );
      const tile = (id) => document.querySelector(`#quick-controls [data-entity-id="${id}"]`);
      const move = (id) => tile(id).querySelector('.tile-reorder-button');
      const moveStops = () => [
        ...document.querySelectorAll('#quick-controls .tile-reorder-button[tabindex="0"]'),
      ];
      const announcement = () => document.getElementById('quick-access-announcer')?.textContent;
      const press = (target, key, init = {}) => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        target.dispatchEvent(event);
        return event;
      };

      beforeEach(() => {
        state.setStates({
          'light.a': device('light.a', 'Lamp A'),
          'light.b': device('light.b', 'Lamp B'),
          'light.c': device('light.c', 'Lamp C'),
        });
        setPages([{ id: 'home', name: 'Home', entityIds: ['light.a', 'light.b', 'light.c'] }]);
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
      });

      it('replaces device commands with named groups and sibling buttons until Done', () => {
        ui.exitReorganizeMode();
        state.setStates({
          ...state.STATES,
          'sensor.office': device('sensor.office', 'Office temp', '21.4'),
        });
        setPages([
          { id: 'home', name: 'Home', entityIds: ['light.a', 'sensor.office', 'light.gone'] },
        ]);
        ui.renderActiveTab();
        const light = tile('light.a');
        const primary = light.querySelector('.tile-primary-button');
        const details = light.querySelector('.tile-details-button');
        const temp = tile('sensor.office');
        const missing = tile('light.gone');
        const checkDeviceActions = () => {
          expect(light.title).toContain('Click to toggle, hold for brightness control');
          expect(primary.hidden).toBe(false);
          expect(details.hidden).toBe(false);
          expect(details.tabIndex).toBe(0);
          expect(primary.getAttribute('aria-keyshortcuts')).toBe('Enter Space Shift+Enter');
          expect(primary.getAttribute('aria-describedby')).toBe(
            light.querySelector('.control-state').id
          );
          expect(temp.getAttribute('role')).toBe('button');
          expect(temp.getAttribute('aria-keyshortcuts')).toBe('Enter Space');
          expect(temp.getAttribute('aria-describedby')).toBe(
            temp.querySelector('.control-state').id
          );
          expect(missing.title).toContain('Click to repair');
          expect(missing.getAttribute('aria-label')).toContain('Click to choose its replacement');
          expect(missing.hasAttribute('aria-describedby')).toBe(false);
          expect(missing.querySelector('.unavailable-state').textContent).toBe('Click to repair');
          expect(moveStops()).toHaveLength(0);
        };
        checkDeviceActions();
        primary.focus();
        press(primary, 'ArrowRight');
        expect(document.activeElement).toBe(temp);
        const done = document.getElementById('reorganize-quick-controls-btn');
        done.focus();
        ui.enterReorganizeMode();
        expect(document.activeElement).toBe(done);
        expect(moveStops()).toEqual([move('sensor.office')]);
        for (const [item, name] of [
          [light, 'Lamp A'],
          [temp, 'Office temp'],
          [missing, 'gone'],
        ]) {
          expect(item.getAttribute('role')).toBe('group');
          expect(item.getAttribute('aria-label')).toBe(name);
          for (const attribute of ['tabindex', 'aria-describedby', 'aria-keyshortcuts', 'title']) {
            expect(item.hasAttribute(attribute)).toBe(false);
          }
          const buttons = [...item.querySelectorAll('button:not([hidden])')];
          expect(buttons.map((btn) => btn.className)).toEqual(
            item === missing
              ? ['tile-reorder-button', 'remove-btn']
              : ['tile-reorder-button', 'desktop-pin-quick-toggle', 'rename-btn', 'remove-btn']
          );
          expect(buttons.every((btn) => btn.parentElement === item)).toBe(true);
          expect(buttons[0].getAttribute('aria-label')).toBe(`Move ${name}`);
          expect(buttons[0].getAttribute('aria-pressed')).toBe('false');
          expect(buttons[0].getAttribute('aria-keyshortcuts').split(' ')).toEqual([
            'Enter',
            'Space',
            'Alt+ArrowLeft',
            'Alt+ArrowRight',
            'Alt+ArrowUp',
            'Alt+ArrowDown',
          ]);
        }
        for (const action of [primary, details]) {
          expect(action.hidden).toBe(true);
          expect(action.tabIndex).toBe(-1);
          expect(action.hasAttribute('aria-keyshortcuts')).toBe(false);
        }
        expect(missing.textContent).not.toContain('Click to repair');
        ui.exitReorganizeMode();
        checkDeviceActions();
        expect(document.activeElement).toBe(done);
        expect(temp.tabIndex).toBe(0);
        expect(primary.tabIndex).toBe(-1);
        expect(document.querySelector('#quick-controls .tile-reorder-button')).toBeNull();
      });

      it.each([
        ['darwin', 'Option'],
        ['win32', 'Alt'],
      ])(
        'describes both ways to reorder on %s without advertising the device shortcuts',
        (platform, modifier) => {
          const original = mockElectronAPI.platform;
          try {
            ui.exitReorganizeMode();
            mockElectronAPI.platform = platform;
            ui.enterReorganizeMode();
            const hint = move('light.a').getAttribute('aria-description');
            expect(hint).toContain('Enter or Space to pick up or drop');
            expect(hint).toContain('arrow keys to choose a position');
            expect(hint).toContain('Escape cancels');
            expect(hint).toContain(`${modifier}+arrow keys`);
            expect(
              document.querySelector('#quick-controls [aria-keyshortcuts*="Shift+Enter"]')
            ).toBeNull();
          } finally {
            mockElectronAPI.platform = original;
          }
        }
      );

      it('names the buttons of a tile for the tile, and keeps the names after a rename', () => {
        const edit = tile('light.b').querySelector('.rename-btn');
        const remove = tile('light.b').querySelector('.remove-btn');
        expect(edit.getAttribute('aria-label')).toBe('Edit settings for Lamp B');
        // The tile goes from the page it is on, as the dialog the button opens says, not from
        // every page.
        expect(remove.getAttribute('aria-label')).toBe('Remove Lamp B from Home');
        expect(remove.title).toBe('Remove tile');
        expect(
          tile('light.b').querySelector('.desktop-pin-quick-toggle').getAttribute('aria-label')
        ).toBe('Pin Lamp B to desktop');

        // Renaming the tile names its buttons again.
        state.setConfig({
          ...state.CONFIG,
          customEntityNames: { 'light.b': 'Reading lamp' },
        });
        ui.renderActiveTab();
        expect(tile('light.b').querySelector('.rename-btn').getAttribute('aria-label')).toBe(
          'Edit settings for Reading lamp'
        );
        expect(move('light.b').getAttribute('aria-label')).toBe('Move Reading lamp');
      });

      it('keeps the picked tile and target labels through a live refresh and a replacement', () => {
        const original = move('light.a');
        original.focus();
        press(original, 'Enter');
        const renamed = device('light.a', 'Desk lamp');
        state.setEntityState(renamed);
        ui.updateEntityInUI(renamed);
        expect(move('light.a')).toBe(original);
        expect(original.getAttribute('aria-pressed')).toBe('true');
        expect(tile('light.a').title).toBe('');
        expect(move('light.b').getAttribute('aria-label')).toBe(
          'Move Desk lamp to the position of Lamp B'
        );

        const on = { ...renamed, state: 'on' };
        state.setEntityState(on);
        ui.updateEntityInUI(on);
        const replacement = move('light.a');
        expect(replacement).not.toBe(original);
        expect(document.activeElement).toBe(replacement);
        expect(moveStops()).toEqual([replacement]);
        expect(replacement.getAttribute('aria-pressed')).toBe('true');
        expect(tile('light.a').classList).toContain('reorder-picked');
        expect(tile('light.a').title).toBe('');
        expect(tile('light.a').querySelector('.tile-primary-button').hidden).toBe(true);

        press(replacement, 'ArrowRight');
        press(document.activeElement, ' ');
        expect(tileIds()).toEqual(['light.b', 'light.a', 'light.c']);
        ui.exitReorganizeMode();
        expect(tile('light.a').title).toContain('Desk lamp: Click to toggle');
        const primary = tile('light.a').querySelector('.tile-primary-button');
        expect(document.activeElement).toBe(primary);
        expect(document.getElementById(primary.getAttribute('aria-describedby')).textContent).toBe(
          'On'
        );
        expect(mockCallService).not.toHaveBeenCalled();
      });

      it('keeps the source and destination focused across full redraws during a move', () => {
        move('light.a').focus();
        press(document.activeElement, 'Enter');
        state.deleteEntityState('light.a');
        ui.renderQuickControls();
        expect(document.activeElement).toBe(move('light.a'));
        expect(move('light.a').getAttribute('aria-pressed')).toBe('true');

        press(document.activeElement, 'ArrowRight');
        state.setEntityState(device('light.b', 'Lamp B', 'on'));
        ui.renderQuickControls();
        expect(document.activeElement).toBe(move('light.b'));
        expect(moveStops()).toEqual([move('light.b')]);
        press(document.activeElement, 'Enter');
        expect(tileIds()).toEqual(['light.b', 'light.a', 'light.c']);
        expect(mockCallService).not.toHaveBeenCalled();
      });

      it('keeps the same edit action on redraw and leaves toolbar focus alone', () => {
        const edit = () => tile('light.b').querySelector('.rename-btn');
        edit().focus();
        state.setEntityState(device('light.b', 'Lamp B', 'on'));
        ui.renderQuickControls();
        expect(document.activeElement).toBe(edit());
        const done = document.getElementById('reorganize-quick-controls-btn');
        done.focus();
        state.deleteEntityState('light.b');
        ui.renderQuickControls();
        expect(document.activeElement).toBe(done);
      });

      it('leaves read-only and graph tiles as groups and keeps media and to-do updates out of Move', async () => {
        const player = device('media_player.desk', 'Speaker');
        const list = device('todo.list', 'Shopping', '2');
        const status = device('binary_sensor.window', 'Window');
        const graph = { id: 'graph:temps', name: 'Temps', span: 3, entityIds: ['sensor.indoor'] };
        state.setStates(
          Object.fromEntries([player, list, status].map((entity) => [entity.entity_id, entity]))
        );
        const entityIds = [...Object.keys(state.STATES), graph.id];
        setPages([{ id: 'home', name: 'Home', entityIds }]);
        state.setConfig({ ...state.CONFIG, comparisonGraphs: [graph] });
        ui.renderActiveTab();
        ui.updateEntityInUI({ ...player, state: 'playing' });
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (const id of entityIds) {
          expect(tile(id).getAttribute('role')).toBe('group');
          expect(tile(id).title).toBe('');
          expect(tile(id).querySelectorAll('.tile-reorder-button')).toHaveLength(1);
        }
        expect(move(graph.id).getAttribute('aria-label')).toBe('Move Temps');
        expect(tile(graph.id).querySelector('.desktop-pin-quick-toggle')).toBeNull();
        ui.exitReorganizeMode();
        expect(tile(player.entity_id).title).toContain('Click to play/pause');
        expect(tile(list.entity_id).title).toBe('Click to view Shopping');
        for (const id of [graph.id, status.entity_id]) {
          expect(tile(id).getAttribute('role')).toBe('group');
          expect(tile(id).hasAttribute('aria-keyshortcuts')).toBe(false);
        }
      });

      it('ends a pickup when changing pages even if both pages share the tile', () => {
        move('light.a').click();
        setPages([{ id: 'other', name: 'Other', entityIds: ['light.a', 'light.c'] }]);
        ui.renderActiveTab();
        expect(document.querySelector('.reorder-picked')).toBeNull();
        expect(move('light.c').getAttribute('aria-label')).toBe('Move Lamp C');
        move('light.c').click();
        expect(move('light.c').getAttribute('aria-pressed')).toBe('true');
        expect(tileIds()).toEqual(['light.a', 'light.c']);
      });

      it('tabs through a tile in the order of the screen: pin, edit, remove', () => {
        const order = [...tile('light.a').querySelectorAll('button')].map((button) =>
          ['desktop-pin-quick-toggle', 'rename-btn', 'remove-btn'].find((name) =>
            button.classList.contains(name)
          )
        );
        expect(order.filter(Boolean)).toEqual([
          'desktop-pin-quick-toggle',
          'rename-btn',
          'remove-btn',
        ]);

        // Also when the buttons are made again after being removed.
        ui.toggleReorganizeMode();
        ui.toggleReorganizeMode();
        const again = [...tile('light.a').querySelectorAll('button')].map(
          (button) => button.className
        );
        expect(again.findIndex((name) => name.includes('desktop-pin'))).toBeLessThan(
          again.findIndex((name) => name.includes('rename-btn'))
        );
        expect(again.findIndex((name) => name.includes('rename-btn'))).toBeLessThan(
          again.findIndex((name) => name.includes('remove-btn'))
        );
      });

      it('offers Move and Remove on a placeholder for an entity Home Assistant has not reported', () => {
        setPages([{ id: 'home', name: 'Home', entityIds: ['light.a', 'light.gone'] }]);
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        ui.toggleReorganizeMode();

        const placeholder = tile('light.gone');
        expect(placeholder.classList.contains('unavailable-entity')).toBe(true);
        expect(move('light.gone')).not.toBeNull();
        expect(placeholder.querySelector('.remove-btn')).not.toBeNull();
        expect(placeholder.querySelector('.rename-btn')).toBeNull();
        expect(placeholder.querySelector('.desktop-pin-quick-toggle')).toBeNull();
        expect(tile('light.a').querySelector('.rename-btn')).not.toBeNull();
      });

      describe('with the keyboard', () => {
        it('hands focus from device controls to Move and back to the real action on Done', () => {
          ui.exitReorganizeMode();
          const lamp = tile('light.b');
          lamp.querySelector('.tile-details-button').focus();
          ui.enterReorganizeMode();
          expect(document.activeElement).toBe(move('light.b'));
          expect(moveStops()).toEqual([move('light.b')]);
          ui.exitReorganizeMode();
          expect(document.activeElement).toBe(lamp.querySelector('.tile-primary-button'));
          press(document.activeElement, 'Enter', { shiftKey: true });
          expect(document.querySelector('.brightness-modal')).not.toBeNull();
          expect(mockCallService).not.toHaveBeenCalled();
        });

        it.each([
          ['Enter', ' '],
          [' ', 'Enter'],
        ])(
          'picks up with %p, navigates without moving, then drops with %p and keeps focus',
          (pickUp, drop) => {
            const source = move('light.a');
            source.focus();
            expect(press(source, pickUp).defaultPrevented).toBe(true);
            expect(press(source, pickUp, { repeat: true }).defaultPrevented).toBe(true);
            expect(source.getAttribute('aria-pressed')).toBe('true');
            expect(announcement()).toContain('Picked up Lamp A');
            expect(press(source, 'ArrowRight').defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(move('light.b'));
            expect(move('light.b').getAttribute('aria-label')).toBe(
              'Move Lamp A to the position of Lamp B'
            );
            press(document.activeElement, 'End');
            expect(moveStops()).toEqual([move('light.c')]);
            expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
            expect(press(document.activeElement, drop).defaultPrevented).toBe(true);
            expect(tileIds()).toEqual(['light.b', 'light.c', 'light.a']);
            expect(state.CONFIG.customTabs[0].entityIds).toEqual(tileIds());
            expect(announcement()).toBe('Moved to position 3 of 3');
            expect(source.getAttribute('aria-pressed')).toBe('false');
            expect(move('light.b').getAttribute('aria-label')).toBe('Move Lamp B');
            expect(document.activeElement).toBe(source);
            expect(moveStops()).toEqual([source]);
            expect(mockCallService).not.toHaveBeenCalled();
          }
        );

        it('cancels back to the source, then restores the corresponding device action on Escape', () => {
          const source = move('light.b');
          source.focus();
          press(source, 'Enter', { shiftKey: true });
          expect(document.querySelector('.brightness-modal')).toBeNull();
          expect(source.getAttribute('aria-pressed')).toBe('false');
          press(source, ' ');
          press(source, 'Home');
          expect(document.activeElement).toBe(move('light.a'));
          expect(press(document.activeElement, 'Escape').defaultPrevented).toBe(true);
          expect(announcement()).toBe('Move canceled');
          expect(source.getAttribute('aria-pressed')).toBe('false');
          expect(document.activeElement).toBe(source);
          expect(moveStops()).toEqual([source]);
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
          press(source, 'Escape', { repeat: true });
          expect(document.activeElement).toBe(source);
          press(source, 'Escape');
          const primary = tile('light.b').querySelector('.tile-primary-button');
          expect(document.activeElement).toBe(primary);
          expect(primary.tabIndex).toBe(0);
          expect(mockCallService).not.toHaveBeenCalled();
          press(primary, 'Enter');
          expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
            entity_id: 'light.b',
          });
        });

        it('shares pickup with the pointer and finishes a selection on a direct Alt+arrow move', () => {
          const source = move('light.c');
          source.click();
          expect(document.activeElement).toBe(source);
          expect(source.getAttribute('aria-pressed')).toBe('true');
          press(source, ' ');
          expect(source.getAttribute('aria-pressed')).toBe('false');
          press(source, 'Enter');
          tile('light.a').click();
          expect(tileIds()).toEqual(['light.c', 'light.a', 'light.b']);
          expect(document.activeElement).toBe(source);
          press(source, 'Enter');
          press(source, 'ArrowRight', { altKey: true });
          expect(tileIds()).toEqual(['light.a', 'light.c', 'light.b']);
          expect(moveStops()).toEqual([source]);
          expect(document.activeElement).toBe(source);
          expect(source.getAttribute('aria-pressed')).toBe('false');
          expect(document.querySelector('.reorder-picked')).toBeNull();
          expect(mockCallService).not.toHaveBeenCalled();
        });

        it('keeps Pin, Edit and Remove on their native keyboard path', async () => {
          // jsdom does not synthesize the click a native button gets for an unhandled key.
          const activate = (selector, key) => {
            const button = tile('light.a').querySelector(selector);
            button.focus();
            expect(press(button, key).defaultPrevented).toBe(false);
            button.click();
          };
          activate('.desktop-pin-quick-toggle', ' ');
          await Promise.resolve();
          await Promise.resolve();
          expect(mockElectronAPI.pinEntityToDesktop).toHaveBeenCalledWith(
            'light.a',
            expect.any(Object)
          );
          expect(document.activeElement).toBe(
            tile('light.a').querySelector('.desktop-pin-quick-toggle')
          );
          expect(document.activeElement.getAttribute('aria-pressed')).toBe('true');
          activate('.remove-btn', 'Enter');
          expect(dialogs.showConfirm).toHaveBeenCalledWith(
            'Remove tile',
            'Remove “Lamp A” from “Home”?',
            expect.any(Object)
          );
          activate('.rename-btn', 'Enter');
          expect(document.querySelector('.rename-modal #rename-input').value).toBe('Lamp A');
          expect(document.querySelector('.reorder-picked')).toBeNull();
          expect(mockCallService).not.toHaveBeenCalled();
        });

        it('moves the focused tile along the order with Alt and the arrow keys, and saves it', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          edit.focus();

          const event = press(edit, 'ArrowRight', { altKey: true });
          expect(event.defaultPrevented).toBe(true);
          expect(tileIds()).toEqual(['light.b', 'light.a', 'light.c']);
          expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.b', 'light.a', 'light.c']);
          // The tile was moved in the page, and focus is back on the same button.
          expect(document.activeElement).toBe(edit);
          expect(announcement()).toBe('Moved to position 2 of 3');

          press(edit, 'ArrowDown', { altKey: true });
          expect(tileIds()).toEqual(['light.b', 'light.c', 'light.a']);
          press(edit, 'ArrowLeft', { altKey: true });
          press(edit, 'ArrowUp', { altKey: true });
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
          expect(announcement()).toBe('Moved to position 1 of 3');
        });

        it('stops at the ends of the page', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          expect(press(edit, 'ArrowLeft', { altKey: true }).defaultPrevented).toBe(true);
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
        });

        it('moves the other way in right-to-left text', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          document.getElementById('quick-controls').style.direction = 'rtl';
          press(edit, 'ArrowLeft', { altKey: true });
          expect(tileIds()).toEqual(['light.b', 'light.a', 'light.c']);
        });

        it('needs Alt, so the arrows alone and other combinations are left alone', () => {
          const edit = tile('light.a').querySelector('.rename-btn');
          expect(press(edit, 'ArrowRight').defaultPrevented).toBe(false);
          expect(press(edit, 'ArrowRight', { altKey: true, ctrlKey: true }).defaultPrevented).toBe(
            false
          );
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
        });
      });

      describe('without dragging', () => {
        const click = (target) =>
          target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        const picked = () =>
          [...document.querySelectorAll('.reorder-picked')].map((item) => item.dataset.entityId);

        it('ignores the click after dragging but still accepts a keyboard pickup immediately', () => {
          const [, sortable] = require('sortablejs').create.mock.calls.find(
            ([container]) => container.id === 'quick-controls'
          );
          const dragged = tile('light.b');
          // Sortable has moved the tile itself by the time it calls onEnd.
          tile('light.a').before(dragged);
          sortable.onEnd({ item: dragged });
          expect(moveStops()).toEqual([move('light.b')]);
          click(move('light.b'));
          expect(picked()).toEqual([]);
          press(move('light.b'), 'Enter');
          expect(picked()).toEqual(['light.b']);
          expect(mockCallService).not.toHaveBeenCalled();
        });

        it('selects a tile, then moves it to where the next selected tile is', () => {
          click(tile('light.a'));
          expect(picked()).toEqual(['light.a']);
          expect(announcement()).toContain('Picked up Lamp A');

          click(tile('light.c'));
          expect(picked()).toEqual([]);
          expect(tileIds()).toEqual(['light.b', 'light.c', 'light.a']);
          expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.b', 'light.c', 'light.a']);
          expect(announcement()).toBe('Moved to position 3 of 3');
        });

        it('moves a tile earlier the same way', () => {
          click(tile('light.c'));
          click(tile('light.a'));
          expect(tileIds()).toEqual(['light.c', 'light.a', 'light.b']);
        });

        it('lets go of a tile selected again, and does not count its own buttons', () => {
          click(tile('light.a'));
          click(tile('light.a').querySelector('.rename-btn'));
          expect(picked()).toEqual(['light.a']);
          click(tile('light.a'));
          expect(picked()).toEqual([]);
          expect(tileIds()).toEqual(['light.a', 'light.b', 'light.c']);
        });

        it('lets Escape cancel a selection before it leaves reorganize mode', () => {
          click(tile('light.b'));
          const escape = () =>
            document.dispatchEvent(
              new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
            );

          escape();
          expect(picked()).toEqual([]);
          expect(
            document.getElementById('quick-controls').classList.contains('reorganize-mode')
          ).toBe(true);
          escape();
          expect(
            document.getElementById('quick-controls').classList.contains('reorganize-mode')
          ).toBe(false);
        });

        it('leaves reorganize mode on the first Escape once the picked tile is gone', () => {
          click(tile('light.b'));
          tile('light.b').remove();
          document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          );
          expect(
            document.getElementById('quick-controls').classList.contains('reorganize-mode')
          ).toBe(false);
        });

        it('drops a selection when reorganize mode ends', () => {
          click(tile('light.b'));
          ui.toggleReorganizeMode();
          expect(picked()).toEqual([]);
          ui.toggleReorganizeMode();
          click(tile('light.c'));
          expect(picked()).toEqual(['light.c']);
        });

        it('does nothing when the tiles are not being reorganized', () => {
          ui.toggleReorganizeMode();
          click(tile('light.a'));
          expect(picked()).toEqual([]);
        });
      });
    });

    it('renders the active page hint in the manage modal without a per-entity view select', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <input id="quick-controls-search" />
        <div id="quick-controls-target-hint"></div>
        <div id="quick-controls-list"></div>
      `
      );
      setPages([{ id: 'default', name: 'All', entityIds: [] }], 'default');
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });

      ui.populateQuickControlsList();

      expect(document.getElementById('quick-controls-target-hint').textContent).toContain('All');
      expect(document.querySelector('.quick-access-entity-view-select')).toBeNull();
    });

    it('keeps the search and focus on the same row after Add and Remove', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div id="quick-controls-modal" class="modal" style="display: flex">
          <input id="quick-controls-search" />
          <div id="quick-controls-target-hint"></div>
          <div id="quick-controls-list"></div>
        </div>
      `
      );
      state.setStates({
        'light.bedroom': sampleStates['light.bedroom'],
        'switch.coffee': { entity_id: 'switch.coffee', state: 'off', attributes: {} },
      });
      setPages([{ id: 'default', name: 'All', entityIds: [] }], 'default');
      const search = document.getElementById('quick-controls-search');
      search.value = 'stale';
      ui.populateQuickControlsList();
      // Opening starts a fresh search, before the list is drawn.
      expect(search.value).toBe('');
      expect(document.querySelectorAll('#quick-controls-list .entity-item').length).toBe(2);

      search.value = 'coffee';
      search.dispatchEvent(new Event('input'));
      const rowButton = () =>
        document.querySelector('#quick-controls-list [data-entity-id="switch.coffee"]');
      rowButton().focus();
      rowButton().click();

      expect(state.CONFIG.customTabs[0].entityIds).toEqual(['switch.coffee']);
      expect(search.value).toBe('coffee');
      expect(document.querySelectorAll('#quick-controls-list .entity-item').length).toBe(1);
      expect(document.activeElement).toBe(rowButton());
      expect(rowButton().textContent).toBe('Remove');

      rowButton().click();
      expect(search.value).toBe('coffee');
      expect(document.activeElement).toBe(rowButton());
      expect(rowButton().textContent).toBe('Add');
      document.getElementById('quick-controls-modal').remove();
    });

    it('leaves the manage list alone while its dialog is closed', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div id="quick-controls-modal" class="modal hidden">
          <input id="quick-controls-search" />
          <div id="quick-controls-target-hint"></div>
          <div id="quick-controls-list"></div>
        </div>
      `
      );
      state.setStates({ 'light.bedroom': sampleStates['light.bedroom'] });
      setPages(
        [
          { id: 'default', name: 'All', entityIds: [] },
          { id: 'bedroom', name: 'Bedroom', entityIds: ['light.bedroom'] },
        ],
        'default'
      );
      const list = document.getElementById('quick-controls-list');

      await ui.switchQuickAccessPage('bedroom');
      expect(list.children).toHaveLength(0);

      const modal = document.getElementById('quick-controls-modal');
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
      await ui.switchQuickAccessPage('default');
      expect(list.children.length).toBeGreaterThan(0);
    });

    it('draws a single history sample as a flat line on to now', async () => {
      const sensor = {
        entity_id: 'sensor.outside',
        state: '15.6',
        attributes: {
          friendly_name: 'Outside',
          unit_of_measurement: '°C',
          state_class: 'measurement',
        },
      };
      state.setStates({ 'sensor.outside': sensor });
      const sampledAt = Date.now() - 3600000;
      mockRequest.mockResolvedValue({
        success: true,
        result: { 'sensor.outside': [{ s: '15.6', lu: sampledAt / 1000 }] },
      });
      ui.openEntityDetailModal(sensor);
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      const line = document.querySelector('.sensor-detail-modal polyline');
      const points = line
        .getAttribute('points')
        .split(' ')
        .map((point) => point.split(',').map(Number));
      expect(points).toHaveLength(2);
      expect(points[0][1]).toBe(points[1][1]);
      expect(points[1][0]).toBe(420);
      expect(points[0][0]).toBeLessThan(420);
      // The marker is a round-capped zero-length line, so a stretched viewBox cannot turn it into
      // an ellipse the way a <circle> would be.
      const dot = document.querySelector('.sensor-detail-modal .sensor-detail-sparkline-dot');
      expect(document.querySelector('.sensor-detail-modal circle')).toBeNull();
      expect(dot.getAttribute('d')).toBe(`M${points[0][0]} ${points[0][1]}h0`);
      expect(dot.getAttribute('stroke-linecap')).toBe('round');
      document.querySelector('.sensor-detail-modal')?.remove();
    });

    describe('a sensor that reports many times a second', () => {
      const busySensor = (value) => ({
        entity_id: 'sensor.mains_power',
        state: String(value),
        last_changed: new Date().toISOString(),
        attributes: {
          friendly_name: 'Mains power',
          unit_of_measurement: 'W',
          state_class: 'measurement',
        },
      });
      const pointsOf = () =>
        document
          .querySelector('.control-sensor-sparkline polyline')
          .getAttribute('points')
          .split(' ');

      // 130,000 rows in a day is past the ~125,000 where spreading the values into Math.min throws.
      const seedBusyTile = async (rows) => {
        const now = Date.now();
        state.setStates({ 'sensor.mains_power': busySensor(500) });
        setPages([{ id: 'default', name: 'All', entityIds: ['sensor.mains_power'] }], 'default');
        mockRequest.mockResolvedValue({
          success: true,
          result: {
            'sensor.mains_power': Array.from({ length: rows }, (_value, index) => ({
              s: String(400 + (index % 200)),
              lu: (now - 86000000 + (index * 85000000) / rows) / 1000,
            })),
          },
        });
        ui.renderActiveTab();
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      };

      it('draws the tile line from 130,000 rows without throwing, and with few points', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        await seedBusyTile(130000);

        expect(pointsOf().length).toBeLessThanOrEqual(240);
        expect(pointsOf().length).toBeGreaterThan(20);
        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
      });

      it('keeps the line the same size as readings arrive', async () => {
        await seedBusyTile(20000);

        for (let reading = 0; reading < 5; reading += 1) {
          const next = busySensor(600 + reading);
          state.setEntityState(next);
          ui.updateEntityInUI(next);
        }

        expect(pointsOf().length).toBeLessThanOrEqual(240);
        expect(document.querySelector('.control-sensor-value').textContent).toContain('604');
      });
    });

    it('fetches history for every chart tile on a page in one request', async () => {
      const makeSensor = (entityId, value) => ({
        entity_id: entityId,
        state: String(value),
        attributes: {
          friendly_name: entityId,
          unit_of_measurement: '°C',
          state_class: 'measurement',
        },
      });
      state.setStates({
        'sensor.page_a': makeSensor('sensor.page_a', 20),
        'sensor.page_b': makeSensor('sensor.page_b', 21),
      });
      setPages(
        [{ id: 'default', name: 'All', entityIds: ['sensor.page_a', 'sensor.page_b'] }],
        'default'
      );
      mockRequest.mockResolvedValue({ result: {} });

      ui.renderActiveTab();
      await Promise.resolve();
      await Promise.resolve();

      const historyCalls = mockRequest.mock.calls
        .map(([payload]) => payload)
        .filter((payload) => payload?.type === 'history/history_during_period');
      expect(historyCalls).toHaveLength(1);
      expect(historyCalls[0].entity_ids).toEqual(['sensor.page_a', 'sensor.page_b']);
    });
  });

  describe('dynamic area, floor, and label-synced pages', () => {
    const flush = async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    };

    beforeEach(() => {
      if (!document.getElementById('quick-access-tabs')) {
        const tabBar = document.createElement('div');
        tabBar.id = 'quick-access-tabs';
        tabBar.className = 'quick-access-tabs hidden';
        document.body.prepend(tabBar);
      }
    });

    afterEach(() => {
      state.setFloors({});
      state.setLabels({});
      state.setEntityRegistry([]);
      state.setDeviceRegistry([]);
      document.getElementById('quick-access-tabs')?.remove();
      document.getElementById('dynamic-page-banner')?.remove();
      document.getElementById('add-page-modal')?.remove();
      document.getElementById('edit-page-source-modal')?.remove();
    });

    it('explains why a synced page with no matching entities is empty', () => {
      state.setLabels({ desktop: { label_id: 'desktop', name: 'Desktop' } });
      state.setEntityRegistry([]);
      state.setConfig({
        ...state.CONFIG,
        activeTabId: 'synced',
        customTabs: [
          {
            id: 'synced',
            name: 'Desktop',
            entityIds: [],
            source: { kind: 'label', id: 'desktop' },
          },
        ],
      });
      ui.renderActiveTab();
      expect(document.querySelector('#dynamic-page-banner .dynamic-page-empty')?.textContent).toBe(
        'No matching entities found in Home Assistant.'
      );
    });

    it('creates a label-synced page from the Add page modal with Keep in sync checked', async () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk Lamp' },
        },
        'switch.monitor': {
          entity_id: 'switch.monitor',
          state: 'off',
          attributes: { friendly_name: 'Monitor Plug' },
        },
      });
      mockRequest.mockImplementation(({ type }) =>
        Promise.resolve({
          success: true,
          result: {
            'config/area_registry/list': [{ area_id: 'office', name: 'Office', floor_id: 'up' }],
            'config/floor_registry/list': [{ floor_id: 'up', name: 'Upstairs' }],
            'config/label_registry/list': [{ label_id: 'desktop', name: 'Desktop' }],
            'config/entity_registry/list': [
              { entity_id: 'light.desk', area_id: 'office', labels: ['desktop'] },
              { entity_id: 'switch.monitor', area_id: 'office', labels: ['desktop'] },
            ],
            'config/device_registry/list': [],
          }[type],
        })
      );

      ui.showAddPageModal();
      await flush();

      const select = document.querySelector('#add-page-room');
      expect(select.querySelectorAll('optgroup')).toHaveLength(3);
      select.value = 'label:desktop';
      select.onchange();

      const syncCheckbox = document.querySelector('#add-page-sync-source');
      expect(syncCheckbox.closest('label').hidden).toBe(false);
      syncCheckbox.checked = true;
      syncCheckbox.dispatchEvent(new Event('change'));

      expect(document.querySelector('#add-page-name').value).toBe('Desktop');
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain('Desk Lamp');
      expect(document.querySelector('.room-dashboard-preview').textContent).toContain(
        'Monitor Plug'
      );

      document.querySelector('#add-page-save-btn').click();
      await flush();

      const created = state.CONFIG.customTabs.find((tab) => tab.name === 'Desktop');
      expect(created).toBeDefined();
      expect(created.source).toEqual({ kind: 'label', id: 'desktop' });
      expect(created.entityIds).toEqual(['light.desk', 'switch.monitor']);

      // Synced badge appears above the tiles grid.
      const banner = document.getElementById('dynamic-page-banner');
      expect(banner).not.toBeNull();
      expect(banner.textContent).toContain('Synced with label: Desktop');
    });

    it('renders live-synced entities, allows editing source, and converts back to a manual page', async () => {
      state.setAreas({
        office: { area_id: 'office', name: 'Office', floor_id: 'up' },
        hall: { area_id: 'hall', name: 'Hall', floor_id: 'down' },
      });
      state.setFloors({
        up: { floor_id: 'up', name: 'Upstairs' },
        down: { floor_id: 'down', name: 'Downstairs' },
      });
      state.setLabels({ desktop: { label_id: 'desktop', name: 'Desktop' } });
      state.setEntityRegistry([
        { entity_id: 'light.desk', area_id: 'office', labels: ['desktop'] },
        { entity_id: 'light.new_strip', area_id: 'office', labels: ['desktop'] },
        { entity_id: 'light.hallway', area_id: 'hall', labels: [] },
      ]);
      state.setDeviceRegistry([]);
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk Lamp' },
        },
        'light.new_strip': {
          entity_id: 'light.new_strip',
          state: 'off',
          attributes: { friendly_name: 'LED Strip' },
        },
        'light.hallway': {
          entity_id: 'light.hallway',
          state: 'off',
          attributes: { friendly_name: 'Hallway Light' },
        },
      });
      state.setConfig({
        ...state.CONFIG,
        activeTabId: 'synced',
        customTabs: [
          {
            id: 'synced',
            name: 'Desktop',
            entityIds: ['light.desk'],
            source: { kind: 'label', id: 'desktop' },
          },
        ],
      });

      ui.renderActiveTab();
      const renderedIds = () =>
        [...document.querySelectorAll('#quick-controls .control-item')].map(
          (el) => el.dataset.entityId
        );
      // Newly tagged light.new_strip is rendered live alongside light.desk.
      expect(renderedIds()).toEqual(['light.desk', 'light.new_strip']);
      expect(document.getElementById('dynamic-page-banner').textContent).toContain(
        'Synced with label: Desktop'
      );

      // Reorganize mode exposes Edit source & Convert to manual and hides tile remove buttons.
      ui.toggleReorganizeMode();
      expect(document.querySelector('#quick-controls .remove-btn')).toBeNull();
      expect(document.querySelector('.qa-tab-sync')).not.toBeNull();
      expect(document.querySelector('.dynamic-page-edit-btn')).not.toBeNull();
      expect(document.querySelector('.dynamic-page-unlink-btn')).not.toBeNull();

      // Edit source via modal to switch to Downstairs floor.
      mockRequest.mockResolvedValue({ success: false });
      document.querySelector('.dynamic-page-edit-btn').click();
      await flush();
      const editSelect = document.querySelector('#edit-page-source-select');
      editSelect.value = 'floor:down';
      document.querySelector('#edit-page-source-save-btn').click();
      await flush();

      expect(state.CONFIG.customTabs[0].source).toEqual({ kind: 'floor', id: 'down' });
      expect(renderedIds()).toEqual(['light.hallway']);
      expect(document.getElementById('dynamic-page-banner').textContent).toContain(
        'Synced with floor: Downstairs'
      );

      // Convert back to manual static page preserves resolved entities and removes source.
      document.querySelector('.dynamic-page-unlink-btn').click();
      await flush();

      expect(state.CONFIG.customTabs[0]).not.toHaveProperty('source');
      expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.hallway']);
      expect(document.getElementById('dynamic-page-banner')).toBeNull();
    });
  });
});
