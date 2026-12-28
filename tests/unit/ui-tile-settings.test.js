const {
  getRendererHost,
  setRendererHost,
  createElectronHost,
  mockElectronAPI,
  mockCallService,
  mockRequest,
  ui,
  state,
  dialogs,
  desktopPinSupport,
  sampleStates,
} = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  describe('renderActiveTab', () => {
    function seedOfficeTemperatureTile() {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.quickAccessTileOptions = {};
      config.trayEntities = {};
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();
      return document.querySelector('.rename-modal');
    }

    describe('keyboard', () => {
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
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
      const editMode = () => document.getElementById('quick-controls').classList;

      it('is a named dialog that opens with the name selected, not on Close', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const input = modal.querySelector('#rename-input');

        expect(modal.getAttribute('role')).toBe('dialog');
        expect(modal.getAttribute('aria-modal')).toBe('true');
        expect(document.getElementById(modal.getAttribute('aria-labelledby')).textContent).toBe(
          'Tile settings'
        );
        // Typing replaces the name instead of landing in front of it.
        expect(document.activeElement).toBe(input);
        expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
      });

      it('closes on Escape without ending Reorganize mode behind it', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        expect(editMode()).toContain('reorganize-mode');

        const event = press(document.activeElement, 'Escape');
        await settle();

        expect(event.defaultPrevented).toBe(true);
        expect(document.querySelector('.rename-modal')).toBeNull();
        expect(modal.isConnected).toBe(false);
        expect(editMode()).toContain('reorganize-mode');
      });

      it('ends Reorganize mode on the next Escape, once nothing is open over it', async () => {
        seedOfficeTemperatureTile();
        await settle();
        press(document.activeElement, 'Escape');
        await settle();

        press(document.body, 'Escape');

        expect(editMode()).not.toContain('reorganize-mode');
      });

      it('ends Reorganize mode on the first Escape when a toast was already up before it began', () => {
        const actualDialogs = jest.requireActual('../../src/dialogs.js');
        document.body.insertAdjacentHTML('beforeend', '<div id="toast-container"></div>');
        // Any toast installs the toast manager's Escape handler, which then runs before the one
        // Reorganize mode adds. The mode's own notice is a toast too, and so was this.
        actualDialogs.showToast('Layout saved', 'success', 60000);
        dialogs.showToast.mockImplementationOnce(actualDialogs.showToast);
        state.CONFIG.favoriteEntities = ['sensor.office_temperature'];
        ui.renderActiveTab();

        try {
          ui.toggleReorganizeMode();
          expect(document.querySelectorAll('#toast-container .toast')).toHaveLength(2);
          const event = press(document.body, 'Escape');

          expect(event.defaultPrevented).toBe(true);
          expect(editMode()).not.toContain('reorganize-mode');
          // The key went to the mode, not to either toast.
          expect(document.querySelectorAll('#toast-container .toast-closing')).toHaveLength(0);
        } finally {
          // Their clocks are real timers, which must not outlive the test.
          document
            .querySelectorAll('#toast-container .toast')
            .forEach((toast) => actualDialogs.dismissToast(toast));
        }
      });

      it('saves on Enter in the name field', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const input = modal.querySelector('#rename-input');
        input.value = 'Desk temperature';

        const event = press(input, 'Enter');
        await settle();

        expect(event.defaultPrevented).toBe(true);
        expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBe(
          'Desk temperature'
        );
        expect(document.querySelector('.rename-modal')).toBeNull();
      });

      it('leaves Enter on a button to that button', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const cancel = modal.querySelector('#cancel-rename-btn');

        expect(press(cancel, 'Enter').defaultPrevented).toBe(false);
        expect(document.querySelector('.rename-modal')).toBe(modal);
      });

      it('keeps Tab inside the dialog and wraps at its ends', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const first = modal.querySelector('.close-btn');
        const last = modal.querySelector('#save-rename-btn');

        last.focus();
        expect(press(last, 'Tab').defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(first);
        expect(press(first, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(last);
      });

      it('closes on a click on the backdrop, and not on a click inside the dialog', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();

        modal.querySelector('.modal-body').click();
        expect(document.querySelector('.rename-modal')).toBe(modal);
        modal.click();
        await settle();

        expect(document.querySelector('.rename-modal')).toBeNull();
      });

      it('gives keyboard focus back to the control it had when a failed save puts the form back', async () => {
        const modal = seedOfficeTemperatureTile();
        await settle();
        const save = modal.querySelector('#save-rename-btn');
        modal.querySelector('#rename-input').value = 'Desk temperature';
        mockElectronAPI.updateConfig.mockRejectedValueOnce(new Error('disk full'));
        save.focus();

        save.click();
        // Disabling the focused button drops the browser's focus to <body>.
        save.blur();
        await settle();
        await settle();

        expect(save.disabled).toBe(false);
        expect(document.activeElement).toBe(save);
      });
    });

    it('lists the Tile Settings buttons in the order they are read and tabbed through', () => {
      const modal = seedOfficeTemperatureTile();

      expect(
        [...modal.querySelectorAll('.modal-footer button')].map((button) => button.id)
      ).toEqual(['reset-rename-btn', 'cancel-rename-btn', 'save-rename-btn']);
    });

    describe('tile color', () => {
      const officeTile = () =>
        document.querySelector('.control-item[data-entity-id="sensor.office_temperature"]');
      const pickSwatch = (modal, color) => {
        const radio = modal.querySelector(`input[name="tile-color"][value="${color}"]`);
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
      };
      const save = async (modal) => {
        modal.querySelector('#save-rename-btn').click();
        await Promise.resolve();
        await Promise.resolve();
      };

      it('starts on the accent swatch, then the presets, each named for screen readers', () => {
        const modal = seedOfficeTemperatureTile();
        const radios = [...modal.querySelectorAll('input[name="tile-color"]')];

        expect(radios[0].value).toBe('');
        expect(radios[0].checked).toBe(true);
        expect(radios.map((radio) => radio.value)).toContain('#F43F5E');
        const rose = modal.querySelector('input[name="tile-color"][value="#F43F5E"]');
        expect(rose.closest('label').textContent.trim()).toBe('Rose');
        expect(modal.querySelector('#tile-color-custom').getAttribute('aria-label')).toBe(
          'Pick another color'
        );
      });

      it('saves a swatch as the tile color and dresses the tile in it', async () => {
        const modal = seedOfficeTemperatureTile();
        pickSwatch(modal, '#F43F5E');
        await save(modal);

        expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
          color: '#F43F5E',
        });
        expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            quickAccessTileOptions: { 'sensor.office_temperature': { color: '#F43F5E' } },
          })
        );
        const tile = officeTile();
        expect(tile.dataset.tileColor).toBe('#F43F5E');
        expect(tile.dataset.tileColorTone).toBe('warm');
        expect(tile.style.getPropertyValue('--tile-accent')).toBe('#F43F5E');
        expect(tile.style.getPropertyValue('--tile-accent-rgb')).toBe('244, 63, 94');
      });

      it('takes any color from the picker, and opens on it next time', async () => {
        let modal = seedOfficeTemperatureTile();
        const picker = modal.querySelector('#tile-color-custom');
        picker.value = '#123abc';
        picker.dispatchEvent(new Event('input'));

        expect([...modal.querySelectorAll('input[name="tile-color"]')].some((r) => r.checked)).toBe(
          false
        );
        expect(picker.dataset.selected).toBe('true');
        await save(modal);

        expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature'].color).toBe(
          '#123ABC'
        );
        expect(officeTile().dataset.tileColorTone).toBe('cool');

        officeTile().querySelector('.rename-btn').click();
        modal = document.querySelector('.rename-modal');
        expect(modal.querySelector('#tile-color-custom').value).toBe('#123abc');
        expect(modal.querySelector('#tile-color-custom').dataset.selected).toBe('true');
      });

      it('goes back to the accent with the accent swatch, and leaves no colour behind', async () => {
        let modal = seedOfficeTemperatureTile();
        pickSwatch(modal, '#94A3B8');
        await save(modal);
        expect(officeTile().dataset.tileColorTone).toBe('neutral');

        officeTile().querySelector('.rename-btn').click();
        modal = document.querySelector('.rename-modal');
        expect(modal.querySelector('input[name="tile-color"][value="#94A3B8"]').checked).toBe(true);
        pickSwatch(modal, '');
        await save(modal);

        expect(state.CONFIG.quickAccessTileOptions).toEqual({});
        const tile = officeTile();
        expect(tile.dataset.tileColor).toBeUndefined();
        expect(tile.dataset.tileColorTone).toBeUndefined();
        expect(tile.style.getPropertyValue('--tile-accent')).toBe('');
      });

      it('is cleared by Reset to default', async () => {
        let modal = seedOfficeTemperatureTile();
        pickSwatch(modal, '#10B981');
        await save(modal);

        officeTile().querySelector('.rename-btn').click();
        modal = document.querySelector('.rename-modal');
        dialogs.showConfirm.mockResolvedValueOnce(true);
        modal.querySelector('#reset-rename-btn').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await Promise.resolve();

        expect(state.CONFIG.quickAccessTileOptions).toEqual({});
        expect(officeTile().dataset.tileColor).toBeUndefined();
      });

      it('ignores a saved colour that is not a hex colour', () => {
        const config = state.CONFIG;
        config.favoriteEntities = ['sensor.office_temperature'];
        config.quickAccessTileOptions = { 'sensor.office_temperature': { color: 'red; x: y' } };
        state.setConfig(config);
        state.setStates({
          'sensor.office_temperature': {
            entity_id: 'sensor.office_temperature',
            state: '21',
            attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
          },
        });
        ui.renderActiveTab();

        expect(officeTile().dataset.tileColor).toBeUndefined();
        expect(officeTile().getAttribute('style') || '').not.toContain('--tile-');
      });
    });

    it('opens from the tile menu, and the menu turns Reorganize mode on without toggling it', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      const editMode = () =>
        document.getElementById('quick-controls').classList.contains('reorganize-mode');

      ui.openTileSettings('sensor.office_temperature');
      expect(document.querySelector('.rename-modal #rename-input').value).toBe(
        'Office Temperature'
      );

      ui.enterReorganizeMode();
      expect(editMode()).toBe(true);
      ui.enterReorganizeMode();
      expect(editMode()).toBe(true);
      const button = document.getElementById('reorganize-quick-controls-btn');
      expect(button.getAttribute('aria-label')).toBe('Done');
      expect(button.title).toBe('Save and exit reorganize mode (Esc)');
      ui.exitReorganizeMode();
      expect(editMode()).toBe(false);
      expect(button.getAttribute('aria-label')).toBe('Edit');
      expect(button.title).toBe('Reorganize Quick Access');
    });

    it("sets the tile's desktop pin text size and hides its icon, and a reset clears both", async () => {
      const modal = seedOfficeTemperatureTile();
      const textSize = modal.querySelector('#tile-pin-text-size-select');
      const icon = modal.querySelector('#tile-pin-icon-select');
      // Unset, the pin follows Settings, and the choice says what Settings has.
      expect(textSize.value).toBe('');
      expect(textSize.selectedOptions[0].textContent).toBe('Same as all pins (Normal)');
      expect(icon.value).toBe('');
      expect(icon.selectedOptions[0].textContent).toBe('Same as all pins (Shown)');

      textSize.value = 'extra-large';
      icon.value = 'hidden';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinTextSize: 'extra-large',
        pinShowIcon: false,
      });

      ui.openTileSettings('sensor.office_temperature');
      const reopened = document.querySelector('.rename-modal');
      expect(reopened.querySelector('#tile-pin-text-size-select').value).toBe('extra-large');
      expect(reopened.querySelector('#tile-pin-icon-select').value).toBe('hidden');
      const confirm = jest.spyOn(dialogs, 'showConfirm').mockResolvedValue(true);
      reopened.querySelector('#reset-rename-btn').click();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      confirm.mockRestore();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
    });

    it('names the all-pins setting a tile follows, and keeps an explicit Normal or Shown', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, desktopPinTextSize: 'large', desktopPinIcons: false },
      });
      const modal = seedOfficeTemperatureTile();
      const textSize = modal.querySelector('#tile-pin-text-size-select');
      const icon = modal.querySelector('#tile-pin-icon-select');
      expect(textSize.selectedOptions[0].textContent).toBe('Same as all pins (Large)');
      expect(icon.selectedOptions[0].textContent).toBe('Same as all pins (Hidden)');

      // This pin stays Normal with its icon while every other pin is Large without one.
      textSize.value = 'normal';
      icon.value = 'shown';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinTextSize: 'normal',
        pinShowIcon: true,
      });
    });

    it("marks a desktop pin's window with its text size and icon, from Settings or its tile", () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="desktop-pin-app"><div id="desktop-pin-content"></div><div id="desktop-pin-empty"></div></div>'
      );
      const sensor = {
        entity_id: 'sensor.office_temperature',
        state: '21.4',
        attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      const shell = document.getElementById('desktop-pin-app');
      const render = (uiSettings, tileOptions) => {
        state.setConfig({
          ...state.CONFIG,
          ui: {
            ...state.CONFIG.ui,
            desktopPinTextSize: undefined,
            desktopPinIcons: undefined,
            ...uiSettings,
          },
          quickAccessTileOptions: tileOptions ? { [sensor.entity_id]: tileOptions } : {},
        });
        ui.renderDesktopPinnedTile(sensor.entity_id, sensor, { hasSnapshot: true });
      };
      try {
        render({});
        expect(shell.dataset.pinTextSize).toBeUndefined();
        expect(shell.dataset.pinIcon).toBeUndefined();

        render({}, { pinTextSize: 'large', pinShowIcon: false });
        expect(shell.dataset.pinTextSize).toBe('large');
        expect(shell.dataset.pinIcon).toBe('hidden');

        // Settings sets every pin; a tile's own choice wins over it, Normal and Shown included.
        render({ desktopPinTextSize: 'extra-large', desktopPinIcons: false });
        expect(shell.dataset.pinTextSize).toBe('extra-large');
        expect(shell.dataset.pinIcon).toBe('hidden');
        render(
          { desktopPinTextSize: 'extra-large', desktopPinIcons: false },
          { pinTextSize: 'normal', pinShowIcon: true }
        );
        expect(shell.dataset.pinTextSize).toBeUndefined();
        expect(shell.dataset.pinIcon).toBeUndefined();

        // An unknown size from a hand-edited config reads as the one Settings gives.
        render({ desktopPinTextSize: 'large' }, { pinTextSize: 'huge' });
        expect(shell.dataset.pinTextSize).toBe('large');
        render({ desktopPinTextSize: 'huge' });
        expect(shell.dataset.pinTextSize).toBeUndefined();
      } finally {
        shell.remove();
      }
    });

    it('offers no icon choice for a pin that draws no icon', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['climate.bedroom'];
      state.setConfig(config);
      state.setStates({
        'climate.bedroom': {
          entity_id: 'climate.bedroom',
          state: 'cool',
          attributes: {
            friendly_name: 'Bedroom',
            hvac_modes: ['off', 'cool', 'heat'],
            temperature: 21,
            current_temperature: 23.5,
            supported_features: 1,
          },
        },
      });
      ui.renderActiveTab();
      ui.openTileSettings('climate.bedroom');
      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#tile-pin-text-size-select')).not.toBeNull();
      expect(modal.querySelector('#tile-pin-name-size-select')).not.toBeNull();
      expect(modal.querySelector('#tile-pin-icon-select')).toBeNull();
    });

    it('offers no pin text, name or icon choice for a scene, whose name fills its pin', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['scene.movie_night'];
      state.setConfig(config);
      state.setStates({
        'scene.movie_night': {
          entity_id: 'scene.movie_night',
          state: 'scening',
          attributes: { friendly_name: 'Movie night' },
        },
      });
      ui.renderActiveTab();
      ui.openTileSettings('scene.movie_night');
      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#tile-pin-text-size-select')).toBeNull();
      expect(modal.querySelector('#tile-pin-name-size-select')).toBeNull();
      expect(modal.querySelector('#tile-pin-icon-select')).toBeNull();
    });

    it("sets the tile's own pin name size, says what it follows, and a reset clears it", async () => {
      const modal = seedOfficeTemperatureTile();
      const nameSize = modal.querySelector('#tile-pin-name-size-select');
      // With no name size in Settings, a pin's name follows its own text size.
      expect(nameSize.value).toBe('');
      expect(nameSize.selectedOptions[0].textContent).toBe('Same as text size');
      expect([...nameSize.options].map((option) => option.value)).toEqual([
        '',
        'normal',
        'large',
        'extra-large',
      ]);

      // A Normal reading under a Large name, as #264 asked for.
      nameSize.value = 'large';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinNameSize: 'large',
      });

      ui.openTileSettings('sensor.office_temperature');
      const reopened = document.querySelector('.rename-modal');
      expect(reopened.querySelector('#tile-pin-name-size-select').value).toBe('large');
      const confirm = jest.spyOn(dialogs, 'showConfirm').mockResolvedValue(true);
      reopened.querySelector('#reset-rename-btn').click();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      confirm.mockRestore();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
    });

    it('names the name size Settings gives every pin, and keeps an explicit Normal', async () => {
      state.setConfig({
        ...state.CONFIG,
        ui: { ...state.CONFIG.ui, desktopPinNameSize: 'extra-large' },
      });
      const modal = seedOfficeTemperatureTile();
      const nameSize = modal.querySelector('#tile-pin-name-size-select');
      expect(nameSize.selectedOptions[0].textContent).toBe('Same as all pins (Extra large)');

      nameSize.value = 'normal';
      modal.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        pinNameSize: 'normal',
      });
    });

    it("marks a desktop pin's window with its name size, which follows its text size unless set", () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="desktop-pin-app"><div id="desktop-pin-content"></div><div id="desktop-pin-empty"></div></div>'
      );
      const sensor = {
        entity_id: 'sensor.office_temperature',
        state: '21.4',
        attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      const shell = document.getElementById('desktop-pin-app');
      const render = (uiSettings, tileOptions) => {
        state.setConfig({
          ...state.CONFIG,
          ui: {
            ...state.CONFIG.ui,
            desktopPinTextSize: undefined,
            desktopPinNameSize: undefined,
            ...uiSettings,
          },
          quickAccessTileOptions: tileOptions ? { [sensor.entity_id]: tileOptions } : {},
        });
        ui.renderDesktopPinnedTile(sensor.entity_id, sensor, { hasSnapshot: true });
      };
      try {
        render({});
        expect(shell.dataset.pinNameSize).toBeUndefined();

        // Unset or 'auto', the name grows with the pin's text size, from Settings or the tile.
        render({ desktopPinTextSize: 'large' });
        expect(shell.dataset.pinNameSize).toBe('large');
        render(
          { desktopPinTextSize: 'large', desktopPinNameSize: 'auto' },
          {
            pinTextSize: 'extra-large',
          }
        );
        expect(shell.dataset.pinTextSize).toBe('extra-large');
        expect(shell.dataset.pinNameSize).toBe('extra-large');

        // A name size of its own leaves the reading where it is: #264's Normal reading under a
        // Large name.
        render({ desktopPinNameSize: 'large' });
        expect(shell.dataset.pinTextSize).toBeUndefined();
        expect(shell.dataset.pinNameSize).toBe('large');
        render({ desktopPinTextSize: 'extra-large', desktopPinNameSize: 'normal' });
        expect(shell.dataset.pinTextSize).toBe('extra-large');
        expect(shell.dataset.pinNameSize).toBeUndefined();

        // The tile's own name size wins over Settings and over the text size, Normal included.
        render({ desktopPinNameSize: 'extra-large' }, { pinNameSize: 'normal' });
        expect(shell.dataset.pinNameSize).toBeUndefined();
        render({ desktopPinTextSize: 'extra-large' }, { pinNameSize: 'large' });
        expect(shell.dataset.pinNameSize).toBe('large');

        // Unknown sizes from a hand-edited config fall through to the next choice.
        render({ desktopPinNameSize: 'large' }, { pinNameSize: 'huge' });
        expect(shell.dataset.pinNameSize).toBe('large');
        render({ desktopPinTextSize: 'large', desktopPinNameSize: 'huge' });
        expect(shell.dataset.pinNameSize).toBe('large');
      } finally {
        shell.remove();
      }
    });

    describe('fitting desktop pin text', () => {
      // jsdom lays nothing out, so each text gets a box and a width for its characters at its font
      // size, as Chromium would measure them.
      const sensor = (value) => ({
        entity_id: 'sensor.solar_production',
        state: value,
        attributes: { friendly_name: 'Solar production', unit_of_measurement: 'W' },
      });
      let shell;
      let style;

      beforeEach(() => {
        document.body.insertAdjacentHTML(
          'beforeend',
          '<div id="desktop-pin-app"><div id="desktop-pin-content"></div><div id="desktop-pin-empty"></div></div>'
        );
        shell = document.getElementById('desktop-pin-app');
        style = document.createElement('style');
        style.textContent =
          '.desktop-pin-panel-value { font-size: 30px; } .desktop-pin-panel-name { font-size: 20px; }';
        document.head.appendChild(style);
        state.setConfig({ ...state.CONFIG, quickAccessTileOptions: {} });
      });

      afterEach(() => {
        shell.remove();
        style.remove();
      });

      const lay = (element, boxWidth) => {
        Object.defineProperty(element, 'clientWidth', { configurable: true, value: boxWidth });
        Object.defineProperty(element, 'scrollWidth', {
          configurable: true,
          get: () =>
            Math.max(
              boxWidth,
              Math.round(
                element.textContent.length * parseFloat(getComputedStyle(element).fontSize) * 0.6
              )
            ),
        });
      };
      const render = (entity) =>
        ui.renderDesktopPinnedTile(entity.entity_id, entity, {
          hasSnapshot: true,
        });
      const text = (selector) => document.querySelector(`#desktop-pin-content ${selector}`);

      it('shrinks a reading too wide for its pin until it fits, and lets it grow back', () => {
        render(sensor('14285.6'));
        const value = text('.desktop-pin-panel-value');
        // "14,285.6 W" needs 180px at 30px, in a 150px box: it fits at 25px.
        lay(value, 150);
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        const fitted = parseFloat(value.style.fontSize);
        expect(value.dataset.pinTextFitted).toBe('true');
        // Measured at once: the reduced-motion stylesheet's 0.01ms transition would ease each size.
        expect(value.style.transitionProperty).toBe('none');
        expect(fitted).toBeLessThan(30);
        expect(fitted).toBeGreaterThanOrEqual(22.5);
        expect(value.scrollWidth).toBeLessThanOrEqual(151);

        // A reading that fits again gets its full size back.
        value.textContent = '842 W';
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        expect(value.style.fontSize).toBe('');
        expect(value.dataset.pinTextFitted).toBeUndefined();
      });

      it('keeps the unit when fractional overflow rounds away in scrollWidth', () => {
        render(sensor('14016'));
        const value = text('.desktop-pin-panel-value');
        value.style.textOverflow = 'ellipsis';
        Object.defineProperty(value, 'clientWidth', { configurable: true, value: 124 });
        Object.defineProperty(value, 'scrollWidth', { configurable: true, value: 124 });
        value.getBoundingClientRect = () => ({ width: 124 });
        const range = jest.spyOn(document, 'createRange').mockImplementation(() => ({
          selectNodeContents() {},
          getBoundingClientRect: () => ({ width: value.style.fontSize ? 114 : 124.25 }),
        }));
        try {
          ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
          expect(value.style.fontSize).toBe('27.5px');
        } finally {
          range.mockRestore();
        }
      });

      it('stops a reading at three quarters of its size and a name at its usual size', () => {
        render(sensor('123456789012345.6'));
        const value = text('.desktop-pin-panel-value');
        const name = text('.desktop-pin-panel-name');
        lay(value, 60);
        lay(name, 60);
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        // The reading is still too wide at its floor, so its ellipsis stays.
        expect(parseFloat(value.style.fontSize)).toBe(22.5);
        // The name is at its usual size (no name scale on this pin), so it is left as it was.
        expect(name.style.fontSize).toBe('');
        expect(name.dataset.pinTextFitted).toBeUndefined();
      });

      it('leaves alone text that is hidden or not laid out', () => {
        render(sensor('14285.6'));
        const value = text('.desktop-pin-panel-value');
        ui.fitDesktopPinTexts(document.getElementById('desktop-pin-content'));
        expect(value.style.fontSize).toBe('');
        ui.fitDesktopPinTexts(null);
        ui.fitDesktopPinTexts(document);
      });
    });

    it('switches a sensor tile to a gauge with a custom range from the settings modal', async () => {
      const modal = seedOfficeTemperatureTile();
      const chartSelect = modal.querySelector('#tile-chart-type-select');
      const rangeGroup = modal.querySelector('#tile-gauge-range-group');
      expect(chartSelect.value).toBe('line');
      expect(rangeGroup.hidden).toBe(true);

      chartSelect.value = 'gauge';
      chartSelect.dispatchEvent(new Event('change'));
      expect(rangeGroup.hidden).toBe(false);
      modal.querySelector('#tile-gauge-min-input').value = '10';
      modal.querySelector('#tile-gauge-max-input').value = '40';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        chartType: 'gauge',
        gaugeMin: 10,
        gaugeMax: 40,
      });
      expect(document.querySelector('.rename-modal')).toBeNull();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.chartType).toBe('gauge');
      expect(sensorTile.querySelector('.control-sensor-sparkline')).toBeNull();
      const gaugeSvg = sensorTile.querySelector('.control-sensor-gauge-svg');
      expect(gaugeSvg).not.toBeNull();
      expect(gaugeSvg.getAttribute('data-gauge-source')).toBe('custom');
      expect(gaugeSvg.getAttribute('data-gauge-min')).toBe('10');
      expect(gaugeSvg.getAttribute('data-gauge-max')).toBe('40');
      const bounds = Array.from(gaugeSvg.querySelectorAll('.control-sensor-gauge-bound')).map(
        (node) => node.textContent
      );
      expect(bounds).toEqual(['10', '40']);
      expect(gaugeSvg.querySelector('.control-sensor-gauge-value')).not.toBeNull();
      // The bound labels are anchored by the writing direction, so the gauge always reads left to
      // right, in a right-to-left language too.
      expect(gaugeSvg.style.direction).toBe('ltr');
    });

    it('rejects a gauge range whose minimum is not below its maximum', async () => {
      const modal = seedOfficeTemperatureTile();
      const chartSelect = modal.querySelector('#tile-chart-type-select');
      chartSelect.value = 'gauge';
      chartSelect.dispatchEvent(new Event('change'));
      modal.querySelector('#tile-gauge-min-input').value = '50';
      modal.querySelector('#tile-gauge-max-input').value = '40';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(document.querySelector('.rename-modal')).not.toBeNull();
      expect(state.CONFIG.quickAccessTileOptions).toEqual({});
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalledWith(
        expect.objectContaining({ quickAccessTileOptions: expect.anything() })
      );
    });

    it('drops the chart band entirely when the chart type is none', async () => {
      const modal = seedOfficeTemperatureTile();
      modal.querySelector('#tile-chart-type-select').value = 'none';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        chartType: 'none',
      });
      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.chartType).toBe('none');
      expect(sensorTile.querySelector('.control-sensor-sparkline')).toBeNull();
      expect(sensorTile.querySelector('.control-sensor-gauge')).toBeNull();
    });

    it('toggles tray membership from the settings modal when the host has a tray', async () => {
      const previousHost = getRendererHost();
      setRendererHost(createElectronHost(mockElectronAPI, '3.11.0-beta.1'));
      try {
        const modal = seedOfficeTemperatureTile();
        const trayCheckbox = modal.querySelector('#tile-tray-checkbox');
        expect(trayCheckbox).not.toBeNull();
        expect(trayCheckbox.checked).toBe(false);
        expect(ui.isEntityInTray('sensor.office_temperature')).toBe(false);

        trayCheckbox.checked = true;
        modal.querySelector('#save-rename-btn').click();

        await Promise.resolve();
        await Promise.resolve();

        expect(state.CONFIG.trayEntities).toEqual({ 'sensor.office_temperature': {} });
        expect(ui.isEntityInTray('sensor.office_temperature')).toBe(true);
        expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            trayEntities: { 'sensor.office_temperature': {} },
          })
        );
        expect(document.querySelector('.rename-modal')).toBeNull();
      } finally {
        setRendererHost(previousHost);
      }
    });

    it('saves tray identification options and resets them without removing the tray icon', async () => {
      const previousHost = getRendererHost();
      setRendererHost(createElectronHost(mockElectronAPI, '3.11.0-beta.1'));
      try {
        const modal = seedOfficeTemperatureTile();
        const checkbox = modal.querySelector('#tile-tray-checkbox');
        expect(modal.querySelector('#tile-tray-options').hidden).toBe(true);
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change'));
        expect(modal.querySelector('#tile-tray-options').hidden).toBe(false);
        modal.querySelector('#tile-tray-label').value = ' Office ';
        modal.querySelector('#tile-tray-color').value = 'purple';
        modal.querySelector('#save-rename-btn').click();
        await Promise.resolve();
        await Promise.resolve();
        expect(state.CONFIG.trayEntities['sensor.office_temperature']).toEqual({
          label: 'Office',
          color: 'purple',
        });

        document.querySelector('[data-entity-id="sensor.office_temperature"] .rename-btn').click();
        const reopened = document.querySelector('.rename-modal');
        expect(reopened.querySelector('#tile-tray-label').value).toBe('Office');
        expect(reopened.querySelector('#tile-tray-color').value).toBe('purple');
        dialogs.showConfirm.mockResolvedValueOnce(true);
        reopened.querySelector('#reset-rename-btn').click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(state.CONFIG.trayEntities['sensor.office_temperature']).toEqual({});
      } finally {
        setRendererHost(previousHost);
      }
    });

    it('keeps tile settings and the editor intact when a narrow save is rejected', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.customEntityNames = {};
      config.quickAccessTileOptions = {};
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      const nameInput = modal.querySelector('#rename-input');
      const sizeSelect = modal.querySelector('#tile-value-size-select');
      nameInput.value = 'Desk Temperature';
      sizeSelect.value = 'extra-large';

      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'disk full',
        config: authoritativeBefore,
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        modal.querySelector('#save-rename-btn').click();
        await Promise.resolve();
        await Promise.resolve();
      } finally {
        consoleError.mockRestore();
      }

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith({
        customEntityNames: {
          'sensor.office_temperature': 'Desk Temperature',
        },
        quickAccessTileOptions: {
          'sensor.office_temperature': { valueSize: 'extra-large' },
        },
      });
      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBeUndefined();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
      expect(document.querySelector('.rename-modal')).toBe(modal);
      expect(nameInput.value).toBe('Desk Temperature');
      expect(sizeSelect.value).toBe('extra-large');
      expect(modal.querySelector('#save-rename-btn').disabled).toBe(false);
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('disk full'),
        'error',
        4000
      );
      expect(dialogs.showToast.mock.calls.some((call) => call[1] === 'success')).toBe(false);
    });

    it('locks every Tile Settings action until a deferred save settles', async () => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['sensor.office_temperature'],
        customTabs: [
          {
            id: 'default',
            name: 'All',
            entityIds: ['sensor.office_temperature'],
          },
        ],
        activeTabId: 'default',
        customEntityNames: {},
        quickAccessTileOptions: {},
      });
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21.5',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      modal.querySelector('#rename-input').value = 'Desk Temperature';
      const authoritativeBefore = JSON.parse(JSON.stringify(state.CONFIG));
      let resolveSave;
      let submittedPatch;
      mockElectronAPI.updateConfig.mockImplementationOnce(
        (patch) =>
          new Promise((resolve) => {
            submittedPatch = patch;
            resolveSave = resolve;
          })
      );

      modal.querySelector('#save-rename-btn').click();

      expect(modal.querySelector('#save-rename-btn').disabled).toBe(true);
      expect(modal.querySelector('#reset-rename-btn').disabled).toBe(true);
      expect(modal.querySelector('#cancel-rename-btn').disabled).toBe(true);
      expect(modal.querySelector('.close-btn').disabled).toBe(true);
      modal.querySelector('#cancel-rename-btn').click();
      modal.querySelector('#reset-rename-btn').click();
      modal.querySelector('.close-btn').click();
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(document.querySelector('.rename-modal')).toBe(modal);
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledTimes(1);

      resolveSave({
        ...authoritativeBefore,
        ...submittedPatch,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(document.querySelector('.rename-modal')).toBeNull();
      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBe('Desk Temperature');
    });

    it('resets quick access tile name and value font size from the pencil settings modal', async () => {
      // Resetting asks first, so the page's own config writes land before it. They answer with what
      // the page holds, as Home Assistant's would.
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.customEntityNames = {
        'sensor.office_temperature': 'Desk "Temp"',
      };
      config.quickAccessTileOptions = {
        'sensor.office_temperature': { valueSize: 'large' },
      };
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#rename-input').value).toBe('Desk "Temp"');
      expect(modal.querySelector('#tile-value-size-select').value).toBe('large');
      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('#reset-rename-btn').click();

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBeUndefined();
      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toBeUndefined();
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          customEntityNames: {},
          quickAccessTileOptions: {},
        })
      );

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.valueSize).toBe('auto');
      expect(sensorTile.querySelector('.control-name').textContent).toBe('Office Temperature');
    });

    it.each([
      ['an empty field', ''],
      ['the Home Assistant name typed back', 'Office Temperature'],
    ])('gives the tile its own name back when the Display Name is %s', async (_label, typed) => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      config.customEntityNames = { 'sensor.office_temperature': 'Desk' };
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature', unit_of_measurement: '°C' },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#rename-input').value).toBe('Desk');
      modal.querySelector('#rename-input').value = typed;
      modal.querySelector('#save-rename-btn').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.customEntityNames['sensor.office_temperature']).toBeUndefined();
      expect(
        document.querySelector(
          '.control-item[data-entity-id="sensor.office_temperature"] .control-name'
        ).textContent
      ).toBe('Office Temperature');
    });

    it('draws the Reorganize chips with line icons and names them', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature' },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      const tile = document.querySelector(
        '.control-item[data-entity-id="sensor.office_temperature"]'
      );
      expect(tile.querySelector('.rename-btn svg').dataset.icon).toBe('pencil');
      expect(tile.querySelector('.remove-btn svg').dataset.icon).toBe('x');
      // The icons are hidden from screen readers; the buttons keep their own names.
      expect(tile.querySelector('.rename-btn').getAttribute('aria-label')).toContain(
        'Office Temperature'
      );
      expect(tile.querySelector('.remove-btn').getAttribute('aria-label')).toContain(
        'Office Temperature'
      );
    });

    it('limits a tile display name to what a settings file can carry', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '21',
          attributes: { friendly_name: 'Office Temperature' },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="sensor.office_temperature"] .rename-btn')
        .click();

      // The settings file holds at most 256 characters of text, so the field stops well short.
      expect(document.querySelector('#rename-input').maxLength).toBe(64);
    });

    it('trims trailing zeros for quick access humidity readouts', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_humidity'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_humidity': {
          entity_id: 'sensor.office_humidity',
          state: '37.0',
          attributes: {
            friendly_name: 'Office Humidity',
            unit_of_measurement: '%',
            device_class: 'humidity',
          },
        },
      });

      ui.renderActiveTab();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_humidity"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('37');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('%');
    });

    it.each([
      ['02134', 'a code with a leading zero'],
      ['1e3', 'an exponent'],
      ['0x10', 'a hex number'],
    ])('shows %s (%s) as text, with no readout or chart', (reading) => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.zip'];
      state.setConfig(config);
      state.setStates({
        'sensor.zip': {
          entity_id: 'sensor.zip',
          state: reading,
          attributes: { friendly_name: 'Zip code' },
        },
      });

      ui.renderActiveTab();

      const tile = document.querySelector('.control-item[data-entity-id="sensor.zip"]');
      expect(tile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(tile.querySelector('.control-state').textContent).toBe(reading);
    });

    it('keeps a value just below zero from reading "-0"', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.cold_room'];
      state.setConfig(config);
      state.setStates({
        'sensor.cold_room': {
          entity_id: 'sensor.cold_room',
          state: '-0.04',
          attributes: {
            friendly_name: 'Cold room',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();

      const tile = document.querySelector('.control-item[data-entity-id="sensor.cold_room"]');
      expect(tile.querySelector('.control-sensor-value').textContent).toBe('-0.04');
    });

    it('caps other quick access numeric sensor readouts at two decimals', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_power'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_power': {
          entity_id: 'sensor.office_power',
          state: '123.4567',
          attributes: {
            friendly_name: 'Office Power',
            unit_of_measurement: 'W',
            device_class: 'power',
          },
        },
      });

      ui.renderActiveTab();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_power"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('123.46');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('W');
    });

    it('measures a reading for its fit at the stylesheet size, with no transition running', () => {
      // Under reduced motion every property eases over 0.01ms. A refit that cleared the fitted size
      // and measured at once read the old, smaller size as the natural one, judged the number to fit
      // and left it cut at full size once the size settled ('1,234,567,8... Wh').
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.energy_total'];
      state.setConfig(config);
      const reading = (value) => ({
        entity_id: 'sensor.energy_total',
        state: value,
        attributes: { friendly_name: 'Energy', unit_of_measurement: 'Wh' },
      });
      state.setStates({ 'sensor.energy_total': reading('1234567890.12') });
      ui.renderActiveTab();
      const value = document.querySelector(
        '[data-entity-id="sensor.energy_total"] .control-sensor-value'
      );
      Object.defineProperty(value, 'scrollWidth', { configurable: true, get: () => 145 });
      Object.defineProperty(value, 'clientWidth', { configurable: true, get: () => 119 });
      const measured = [];
      const realGetComputedStyle = window.getComputedStyle;
      const spy = jest.spyOn(window, 'getComputedStyle').mockImplementation((element, ...rest) => {
        if (element !== value) return realGetComputedStyle(element, ...rest);
        measured.push({ transition: value.style.transition, fontSize: value.style.fontSize });
        return { fontSize: '18px' };
      });
      try {
        value.style.fontSize = '13.5px';
        ui.updateEntityInUI(reading('1234567891.12'));
      } finally {
        spy.mockRestore();
      }

      expect(measured).toEqual([{ transition: 'none', fontSize: '' }]);
      expect(value.style.fontSize).toBe('14.5px');
      expect(value.style.transition).toBe('');
    });

    it('keeps quick access numeric sensor formatting after live entity updates', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();
      ui.updateEntityInUI({
        entity_id: 'sensor.office_temperature',
        state: '30.5999988132053',
        attributes: {
          friendly_name: 'Office Temperature',
          unit_of_measurement: '°C',
          device_class: 'temperature',
        },
      });

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('30.6');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('°C');
    });

    it('leaves non-numeric quick access sensors on the standard state path', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.window_status'];
      state.setConfig(config);
      state.setStates({
        'sensor.window_status': {
          entity_id: 'sensor.window_status',
          state: 'open',
          attributes: {
            friendly_name: 'Window Status',
          },
        },
      });

      ui.renderActiveTab();

      const sensorTile = document.querySelector(
        '.control-item[data-entity-id="sensor.window_status"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(sensorTile.querySelector('.control-sensor-value')).toBeNull();
      expect(sensorTile.querySelector('.control-state').textContent).toBe('open');
    });

    it('keeps timer-like quick access sensors on the timer tile path', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.kitchen_timer'];
      state.setConfig(config);
      state.setStates({
        'sensor.kitchen_timer': {
          entity_id: 'sensor.kitchen_timer',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            duration: '00:10:00',
          },
        },
      });

      ui.renderActiveTab();

      const timerTile = document.querySelector(
        '.control-item.timer-entity[data-entity-id="sensor.kitchen_timer"]'
      );
      expect(timerTile).toBeTruthy();
      expect(timerTile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(timerTile.querySelector('.control-sensor-value')).toBeNull();
    });

    it('does not cache a success:false history response as fresh empty data', async () => {
      const warningSpy = jest.spyOn(console, 'warn').mockImplementation();
      const entity = {
        entity_id: 'sensor.audit_history',
        state: '21.5',
        attributes: {
          friendly_name: 'Audit History',
          unit_of_measurement: '°C',
          device_class: 'temperature',
        },
      };
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: [entity.entity_id],
      });
      state.setStates({ [entity.entity_id]: entity });
      mockRequest.mockResolvedValue({
        success: false,
        error: { message: 'Recorder unavailable' },
      });

      ui.renderActiveTab();
      await Promise.resolve();
      await Promise.resolve();
      document.querySelector(`[data-entity-id="${entity.entity_id}"]`).click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockRequest).toHaveBeenCalledTimes(2);
      expect(warningSpy).toHaveBeenCalledWith(
        'Sensor history request failed:',
        expect.objectContaining({ message: 'Recorder unavailable' })
      );
      warningSpy.mockRestore();
    });

    it('does not apply quick access sensor readout formatting to primary entity cards', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="time-card"></div>');
      const config = state.CONFIG;
      config.favoriteEntities = [];
      config.primaryCards = ['sensor.office_temperature', 'none'];
      state.setConfig(config);
      state.setStates({
        'sensor.office_temperature': {
          entity_id: 'sensor.office_temperature',
          state: '29.2999988132053',
          attributes: {
            friendly_name: 'Office Temperature',
            unit_of_measurement: '°C',
            device_class: 'temperature',
          },
        },
      });

      ui.renderActiveTab();

      const primarySensorTile = document.querySelector(
        '#weather-card .control-item[data-entity-id="sensor.office_temperature"]'
      );
      expect(primarySensorTile).toBeTruthy();
      expect(primarySensorTile.classList.contains('sensor-numeric-entity')).toBe(false);
      expect(primarySensorTile.querySelector('.control-sensor-value')).toBeNull();
      // The text is rounded like the tile's readout, not printed with every digit Home Assistant sends.
      expect(primarySensorTile.querySelector('.control-state').textContent).toBe('29.3°C');
    });

    it('re-renders climate tiles when temperature attributes change', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['climate.living_room'];
      state.setConfig(config);

      state.setStates({
        'climate.living_room': {
          entity_id: 'climate.living_room',
          state: 'heat',
          attributes: {
            friendly_name: 'Living Room',
            current_temperature: 70,
            temperature: 72,
          },
        },
      });

      ui.renderActiveTab();

      let climateState = document.querySelector(
        '.control-item[data-entity-id="climate.living_room"] .control-state'
      );
      expect(climateState).toBeTruthy();
      expect(climateState.textContent).toContain('70');

      state.setStates({
        'climate.living_room': {
          entity_id: 'climate.living_room',
          state: 'heat',
          attributes: {
            friendly_name: 'Living Room',
            current_temperature: 71,
            temperature: 72,
          },
        },
      });

      ui.renderActiveTab();

      climateState = document.querySelector(
        '.control-item[data-entity-id="climate.living_room"] .control-state'
      );
      expect(climateState).toBeTruthy();
      expect(climateState.textContent).toContain('71');
    });

    it('discovers climate entities in the Quick Access picker', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<input id="quick-controls-search" /><div id="quick-controls-list"></div>'
      );
      state.setStates({
        'sensor.bedroom_temperature': {
          entity_id: 'sensor.bedroom_temperature',
          state: '24',
          attributes: { friendly_name: 'Bedroom Temperature' },
        },
        'climate.bedroom_air_conditioner': sampleStates['climate.bedroom_air_conditioner'],
      });

      ui.populateQuickControlsList();

      expect(
        document.querySelector(
          '.entity-selector-btn[data-entity-id="climate.bedroom_air_conditioner"]'
        )
      ).toBeTruthy();
    });

    it("renders only an air conditioner's advertised climate controls", () => {
      jest.useFakeTimers();
      const airConditioner = sampleStates['climate.bedroom_air_conditioner'];

      ui.executeEntityPrimaryAction(airConditioner);

      const modal = document.querySelector('.climate-modal');
      expect(modal).toBeTruthy();
      expect(modal.querySelector('#climate-slider').step).toBe('1');
      expect(
        [...modal.querySelectorAll('.climate-mode-btn')].map((button) => button.dataset.mode)
      ).toEqual(['off', 'cool', 'dry', 'fan_only']);
      expect(
        [...modal.querySelectorAll('.climate-fan-mode-btn')].map((button) => button.dataset.mode)
      ).toEqual(['low', 'medium', 'high']);

      const slider = modal.querySelector('#climate-slider');
      slider.value = '23';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      jest.advanceTimersByTime(300);

      expect(mockCallService).toHaveBeenCalledWith('climate', 'set_temperature', {
        entity_id: 'climate.bedroom_air_conditioner',
        temperature: 23,
      });
      jest.useRealTimers();
    });

    it('tells assistive technology which climate mode and fan mode is on', () => {
      ui.executeEntityPrimaryAction(sampleStates['climate.bedroom_air_conditioner']);

      const modal = document.querySelector('.climate-modal');
      const pressed = (selector) =>
        [...modal.querySelectorAll(selector)].map((button) => [
          button.classList.contains('active'),
          button.getAttribute('aria-pressed'),
        ]);
      for (const selector of ['.climate-mode-btn', '.climate-fan-mode-btn']) {
        const buttons = pressed(selector);
        expect(buttons.filter(([active]) => active)).toHaveLength(1);
        for (const [active, ariaPressed] of buttons) expect(ariaPressed).toBe(String(active));
      }

      // Choosing another one moves the state with the highlight.
      const other = [...modal.querySelectorAll('.climate-mode-btn')].find(
        (button) => !button.classList.contains('active')
      );
      other.click();
      expect(other.getAttribute('aria-pressed')).toBe('true');
      expect(modal.querySelectorAll('.climate-mode-btn[aria-pressed="true"]')).toHaveLength(1);
    });

    // A heat pump's five modes take two rows, and in the default window the one that was on,
    // Heat/Cool, began under the fold: only the top of its icon showed.
    describe('the mode that is on when the climate dialog opens', () => {
      const heatPump = {
        entity_id: 'climate.heat_pump',
        state: 'heat_cool',
        attributes: {
          friendly_name: 'Heat pump',
          current_temperature: 21.5,
          target_temp_low: 19.5,
          target_temp_high: 24.5,
          hvac_modes: ['off', 'heat', 'cool', 'heat_cool', 'fan_only'],
          min_temp: 7,
          max_temp: 30,
          supported_features: 2,
        },
      };
      // jsdom scrolls nothing, so the reveal stands in for the browser's: it scrolls the body down
      // by `scrolled` px, which moves the readings up by as much.
      let revealed;
      const reveal = (scrolled, readingsTop) =>
        jest.fn(function revealMode() {
          revealed.push(this);
          const body = this.closest('.modal-body');
          body.scrollTop = scrolled;
          body.getBoundingClientRect = () => ({ top: 70, bottom: 536 });
          body.querySelector('.climate-temp-display').getBoundingClientRect = () => ({
            top: readingsTop - scrolled,
          });
        });
      beforeEach(() => {
        revealed = [];
        state.setStates({ [heatPump.entity_id]: heatPump });
      });
      afterEach(() => {
        delete HTMLElement.prototype.scrollIntoView;
      });

      it('scrolls the body just far enough to show it', () => {
        HTMLElement.prototype.scrollIntoView = reveal(35, 110);

        ui.executeEntityPrimaryAction(heatPump);

        const body = document.querySelector('.climate-modal .modal-body');
        expect(revealed).toEqual([body.querySelector('.climate-mode-btn[data-mode="heat_cool"]')]);
        expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
        expect(body.scrollTop).toBe(35);
      });

      it('opens at the top where showing it would scroll the readings away', () => {
        HTMLElement.prototype.scrollIntoView = reveal(120, 110);

        ui.executeEntityPrimaryAction(heatPump);

        expect(revealed).toHaveLength(1);
        expect(document.querySelector('.climate-modal .modal-body').scrollTop).toBe(0);
      });

      it('leaves a dialog rebuilt in place where the one it replaces was scrolled', () => {
        HTMLElement.prototype.scrollIntoView = reveal(35, 110);
        ui.executeEntityPrimaryAction(heatPump);
        revealed = [];

        // A new control (a humidity reading) rebuilds the dialog.
        state.setStates({
          [heatPump.entity_id]: {
            ...heatPump,
            attributes: { ...heatPump.attributes, current_humidity: 40 },
          },
        });

        expect(document.querySelectorAll('.climate-modal')).toHaveLength(1);
        expect(document.getElementById('climate-humidity-value')).toBeTruthy();
        expect(revealed).toEqual([]);
      });
    });

    it('rolls back an optimistic climate temperature when the service rejects', async () => {
      jest.useFakeTimers();
      try {
        const airConditioner = sampleStates['climate.bedroom_air_conditioner'];
        mockCallService.mockRejectedValueOnce(new Error('Permission denied'));

        ui.executeEntityPrimaryAction(airConditioner);
        const slider = document.querySelector('.climate-modal #climate-slider');
        slider.value = '23';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        jest.advanceTimersByTime(300);
        await Promise.resolve();
        await Promise.resolve();

        expect(slider.value).toBe('22');
        expect(dialogs.showToast).toHaveBeenCalledWith(
          expect.stringContaining('Permission denied'),
          'error',
          4000
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not invent climate controls that an entity does not advertise', () => {
      ui.executeEntityPrimaryAction({
        entity_id: 'climate.read_only_air_conditioner',
        state: 'cool',
        attributes: {
          friendly_name: 'Read-only Air Conditioner',
          current_temperature: 24,
        },
      });

      const modal = document.querySelector('.climate-modal');
      expect(modal.querySelector('#climate-slider')).toBeNull();
      expect(modal.querySelectorAll('.climate-mode-btn')).toHaveLength(0);
      expect(modal.querySelector('.climate-controls-unavailable')).toBeTruthy();
    });

    it('treats null and blank climate numeric attributes as unadvertised', () => {
      ui.executeEntityPrimaryAction({
        entity_id: 'climate.null_target',
        state: 'heat',
        attributes: {
          friendly_name: 'Null Target Climate',
          current_temperature: 24,
          temperature: null,
          min_temp: 7,
          max_temp: 35,
          target_temp_step: '',
        },
      });

      const modal = document.querySelector('.climate-modal');
      expect(modal.querySelector('#climate-slider')).toBeNull();
      expect(modal.querySelector('#climate-target-value').textContent).toBe('—');
    });

    it('updates timer tick targets when a visible sensor becomes timer-like', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.kitchen_status'];
      state.setConfig(config);

      state.setStates({
        'sensor.kitchen_status': {
          entity_id: 'sensor.kitchen_status',
          state: 'idle',
          attributes: {
            friendly_name: 'Kitchen Status',
          },
        },
      });

      ui.renderActiveTab();
      expect(ui.getTickTargets().hasVisibleTimers).toBe(false);

      const finishesAt = new Date(Date.now() + 60_000).toISOString();
      const timerLikeEntity = {
        entity_id: 'sensor.kitchen_status',
        state: 'active',
        attributes: {
          friendly_name: 'Kitchen Status',
          finishes_at: finishesAt,
        },
      };

      state.setEntityState(timerLikeEntity);
      ui.updateEntityInUI(timerLikeEntity);

      expect(ui.getTickTargets().hasVisibleTimers).toBe(true);
    });

    it('shows the pin button only in reorganize mode and pins directly from the tile', async () => {
      const config = {
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
        desktopPins: {},
      };
      state.setConfig(config);
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'off',
          attributes: {
            friendly_name: 'Bedroom Light',
          },
        },
      });

      ui.renderActiveTab();

      expect(
        document.querySelector(
          '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
        )
      ).toBeNull();

      ui.toggleReorganizeMode();
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenCalledWith(true);

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
      );
      expect(pinButton).toBeTruthy();
      // The name is the same whatever the state; aria-pressed carries whether it is pinned.
      expect(pinButton.getAttribute('aria-label')).toBe('Pin Bedroom Light to desktop');
      expect(pinButton.getAttribute('aria-pressed')).toBe('false');

      pinButton.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockElectronAPI.pinEntityToDesktop).toHaveBeenCalledWith(
        'light.bedroom',
        expect.objectContaining({
          entityId: 'light.bedroom',
          family: 'light',
          supported: true,
        })
      );
      expect(state.CONFIG.desktopPins).toEqual(
        expect.objectContaining({
          'light.bedroom': expect.any(Object),
        })
      );
    });

    describe('saying where a new pin opened', () => {
      const pinBedroomLight = async (placement) => {
        state.setConfig({
          ...state.CONFIG,
          favoriteEntities: ['light.bedroom'],
          customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
          activeTabId: 'default',
          desktopPins: {},
        });
        state.setStates({
          'light.bedroom': {
            entity_id: 'light.bedroom',
            state: 'off',
            attributes: { friendly_name: 'Bedroom Light' },
          },
        });
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        mockElectronAPI.pinEntityToDesktop.mockResolvedValueOnce({
          success: true,
          pinned: true,
          pinBounds: { x: 1, y: 2, width: 168, height: 148 },
          ...(placement ? { placement } : {}),
        });
        dialogs.showToast.mockClear();
        document
          .querySelector('.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle')
          .click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };

      it('only says it is pinned when the pin opened beside the widget', async () => {
        await pinBedroomLight('beside-widget');
        expect(dialogs.showToast).toHaveBeenCalledWith('Pinned to desktop', 'success', 1800);
      });

      it('says the pin is in the top-right of the screen when it opened in that corner', async () => {
        await pinBedroomLight('top-right');
        expect(dialogs.showToast).toHaveBeenCalledWith(
          'Pinned to the top-right of your screen',
          'success',
          3200
        );
      });

      it('says the desktop chose the place, and to look for the highlighted tile, where it did', async () => {
        await pinBedroomLight('desktop');
        expect(dialogs.showToast).toHaveBeenCalledWith(
          'Pinned. Your desktop environment chose the place: look for the highlighted tile.',
          'success',
          4200
        );
      });

      it.each(['elsewhere', undefined])(
        'keeps the short message for a pin that opened elsewhere (%s)',
        async (placement) => {
          await pinBedroomLight(placement);
          expect(dialogs.showToast).toHaveBeenCalledWith('Pinned to desktop', 'success', 1800);
        }
      );
    });

    it('shows pinned state in reorganize mode and allows unpinning directly', async () => {
      const config = {
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
        desktopPins: {
          'light.bedroom': { x: 10, y: 20, width: 168, height: 148 },
        },
      };
      state.setConfig(config);
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
            brightness: 180,
          },
        },
      });

      ui.renderActiveTab();

      expect(
        document.querySelector(
          '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
        )
      ).toBeNull();

      ui.toggleReorganizeMode();
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenCalledWith(true);

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
      );
      expect(pinButton).toBeTruthy();
      expect(pinButton.getAttribute('aria-label')).toBe('Pin Bedroom Light to desktop');
      expect(pinButton.getAttribute('aria-pressed')).toBe('true');

      pinButton.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockElectronAPI.unpinEntityFromDesktop).toHaveBeenCalledWith('light.bedroom');
      expect(state.CONFIG.desktopPins?.['light.bedroom']).toBeUndefined();

      ui.toggleReorganizeMode();
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenLastCalledWith(false);
    });

    it('leaves Reorganize mode when main ends the pins edit mode, and does nothing when it is off', () => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
      });
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });
      ui.renderActiveTab();
      const quickControls = document.getElementById('quick-controls');

      // Not reorganizing: no toggle, so a hide from the tray does not switch it on.
      ui.exitReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(false);
      expect(mockElectronAPI.setDesktopPinEditMode).not.toHaveBeenCalled();

      ui.toggleReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(true);

      // Main hid the window and ended the pins' edit mode: the dashboard follows it out, so the
      // Reorganize button is back to starting the mode instead of needing two presses.
      ui.exitReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(false);
      expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenLastCalledWith(false);
      ui.toggleReorganizeMode();
      expect(quickControls.classList.contains('reorganize-mode')).toBe(true);
      ui.toggleReorganizeMode();
    });

    it.each([
      [{}, 'true'],
      [{ 'light.bedroom': { x: 10, y: 20, width: 168, height: 148 } }, 'false'],
    ])('keeps keyboard focus on the Pin button after the tiles rebuild', async (pins, pressed) => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['light.bedroom'],
        customTabs: [{ id: 'default', name: 'All', entityIds: ['light.bedroom'] }],
        activeTabId: 'default',
        desktopPins: pins,
      });
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'off',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });
      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .desktop-pin-quick-toggle'
      );
      pinButton.focus();
      pinButton.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(pinButton.isConnected).toBe(false);
      expect(document.activeElement.dataset.desktopPinQuickToggle).toBe('light.bedroom');
      // The button shows a pin icon; whether it is pinned is carried by aria-pressed.
      expect(document.activeElement.getAttribute('aria-pressed')).toBe(pressed);

      ui.toggleReorganizeMode();
    });

    it('disables the reorganize-mode pin button for unsupported domains', () => {
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['update.core'],
        desktopPins: {},
      });
      state.setStates({
        'update.core': {
          entity_id: 'update.core',
          state: 'off',
          attributes: {
            friendly_name: 'Core Update',
          },
        },
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();

      const pinButton = document.querySelector(
        '.control-item[data-entity-id="update.core"] .desktop-pin-quick-toggle'
      );
      expect(pinButton).toBeTruthy();
      expect(pinButton.getAttribute('aria-label')).toBe('Pin Core Update to desktop');
      expect(pinButton.disabled).toBe(true);
      expect(pinButton.title).toContain('does not have a desktop-pin profile yet');
    });

    it('resolves desktop-pin support families through the shared profile helper', () => {
      const cases = [
        { entity: sampleStates['button.refresh_router'], family: 'action', supported: true },
        { entity: sampleStates['input_button.tv_rewind'], family: 'action', supported: true },
        { entity: sampleStates['number.water_heater_target'], family: 'numeric', supported: true },
        { entity: sampleStates['select.air_purifier_mode'], family: 'enum', supported: true },
        { entity: sampleStates['person.robert'], family: 'presence', supported: true },
        { entity: sampleStates['weather.home'], family: 'weather', supported: true },
        { entity: sampleStates['vacuum.roomba'], family: 'vacuum', supported: true },
        {
          entity: {
            entity_id: 'calendar.family',
            state: 'on',
            attributes: { friendly_name: 'Family Calendar' },
          },
          family: 'presence',
          supported: true,
        },
        {
          entity: {
            entity_id: 'update.core',
            state: 'off',
            attributes: { friendly_name: 'Core Update' },
          },
          family: 'unsupported',
          supported: false,
        },
      ];

      cases.forEach(({ entity, family, supported }) => {
        expect(desktopPinSupport.resolveDesktopPinProfile(entity)).toEqual(
          expect.objectContaining({
            entityId: entity.entity_id,
            family,
            supported,
          })
        );
      });
    });
  });
});
