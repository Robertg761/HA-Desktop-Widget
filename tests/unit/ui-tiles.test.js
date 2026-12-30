const {
  mockElectronAPI,
  mockCallService,
  mockCallServiceWithResponse,
  resizeObservers,
  reportResize,
  ui,
  state,
  dialogs,
  camera,
  sampleConfig,
  sampleStates,
} = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  describe('the value-fit observer on sensor tiles', () => {
    // Readouts an earlier test left behind are not this test's.
    let earlier = new Set();
    const allWatchedReadouts = () =>
      resizeObservers.flatMap((observer) =>
        [...observer.targets].filter((target) =>
          target.classList?.contains('control-sensor-readout')
        )
      );
    const watchedReadouts = () => allWatchedReadouts().filter((target) => !earlier.has(target));
    const showPage = (id) => {
      const config = state.CONFIG;
      config.activeTabId = id;
      state.setConfig(config);
      ui.renderActiveTab();
    };

    beforeEach(() => {
      earlier = new Set(allWatchedReadouts());
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.temperature', 'light.bedroom'];
      config.customTabs = [
        { id: 'sensors', name: 'Sensors', entityIds: ['sensor.temperature'] },
        { id: 'lights', name: 'Lights', entityIds: ['light.bedroom'] },
      ];
      state.setConfig(config);
      state.setStates({
        'sensor.temperature': sampleStates['sensor.temperature'],
        'light.bedroom': sampleStates['light.bedroom'],
      });
    });

    it('lets go of the readouts of tiles a page switch removes, however often', () => {
      for (let round = 0; round < 3; round += 1) {
        showPage('sensors');
        expect(watchedReadouts()).toHaveLength(1);
        expect(watchedReadouts()[0].isConnected).toBe(true);
        showPage('lights');
        expect(watchedReadouts()).toEqual([]);
      }
    });

    it('lets go of a readout whose tile is drawn again', () => {
      showPage('sensors');
      const first = watchedReadouts()[0];
      ui.updateEntityInUI({ ...sampleStates['sensor.temperature'], state: 'unavailable' });
      ui.updateEntityInUI(sampleStates['sensor.temperature']);
      expect(watchedReadouts()).not.toContain(first);
      expect(watchedReadouts().every((readout) => readout.isConnected)).toBe(true);
    });

    it('lets go of a readout the observer reports leaving the page', () => {
      showPage('sensors');
      const [readout] = watchedReadouts();
      readout.closest('.control-item').remove();
      const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        callback(0);
        return 0;
      });
      try {
        reportResize(readout);
      } finally {
        frame.mockRestore();
      }
      expect(watchedReadouts()).toEqual([]);
    });
  });

  describe('Quick Access keyboard and filter polish', () => {
    it('keeps left and right arrows within the row on screen in both directions', () => {
      const ids = ['light.bedroom', 'switch.bedroom', 'light.living_room'];
      const config = state.CONFIG;
      config.favoriteEntities = ids;
      config.customTabs = [{ id: 'main', name: 'Main', entityIds: ids }];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates(Object.fromEntries(ids.map((id) => [id, sampleStates[id]])));
      ui.renderActiveTab();
      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));
      expect(tiles).toHaveLength(3);
      // Two tiles on the first row, the third wrapped onto the next.
      tiles.forEach((tile, index) => {
        tile.getBoundingClientRect = () => ({ top: index < 2 ? 0 : 100 });
      });
      const press = (tile, key) =>
        tile.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      const focusedTile = () => document.activeElement?.closest('.control-item');

      (tiles[1].querySelector('.tile-primary-button') || tiles[1]).focus();
      press(tiles[1], 'ArrowRight');
      expect(focusedTile()).not.toBe(tiles[2]);

      const container = document.getElementById('quick-controls');
      container.style.direction = 'rtl';
      try {
        press(tiles[1], 'ArrowLeft');
        expect(focusedTile()).not.toBe(tiles[2]);
        press(tiles[1], 'ArrowRight');
        expect(focusedTile()).toBe(tiles[0]);
      } finally {
        container.style.direction = '';
      }
    });

    it('uses roving tabindex and arrow keys without duplicating activation logic', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['light.bedroom', 'switch.bedroom'];
      config.customTabs = [
        { id: 'main', name: 'Main', entityIds: ['light.bedroom', 'switch.bedroom'] },
      ];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates({
        'light.bedroom': sampleStates['light.bedroom'],
        'switch.bedroom': sampleStates['switch.bedroom'],
      });

      ui.renderActiveTab();

      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));
      expect(tiles).toHaveLength(2);
      expect(tiles[0].querySelector('.tile-primary-button').getAttribute('tabindex')).toBe('0');
      expect(tiles[1].getAttribute('tabindex')).toBe('-1');

      tiles[0].dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          bubbles: true,
        })
      );

      expect(document.activeElement).toBe(tiles[1]);
      expect(tiles[0].querySelector('.tile-primary-button').getAttribute('tabindex')).toBe('-1');
      expect(tiles[1].getAttribute('tabindex')).toBe('0');

      tiles[1].dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
        })
      );

      expect(mockCallService).toHaveBeenCalledWith('switch', 'turn_off', {
        entity_id: 'switch.bedroom',
      });
    });

    it('runs a tile once for a held Enter or Space, and still keeps the key from scrolling', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['script.chime', 'switch.bedroom'];
      config.customTabs = [
        { id: 'main', name: 'Main', entityIds: ['script.chime', 'switch.bedroom'] },
      ];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates({
        'script.chime': {
          entity_id: 'script.chime',
          state: 'off',
          attributes: { friendly_name: 'Chime' },
        },
        'switch.bedroom': sampleStates['switch.bedroom'],
      });
      ui.renderActiveTab();
      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));

      for (const [tile, key] of [
        [tiles[0], 'Enter'],
        [tiles[1], ' '],
      ]) {
        const presses = [false, true, true, true].map(
          (repeat) => new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })
        );
        presses.forEach((press) => tile.dispatchEvent(press));
        expect(presses.every((press) => press.defaultPrevented)).toBe(true);
      }

      expect(mockCallService.mock.calls.map(([domain, service]) => `${domain}.${service}`)).toEqual(
        ['script.turn_on', 'switch.turn_off']
      );
    });

    describe('a press on a tile', () => {
      const press = (type, target) =>
        target.dispatchEvent(new MouseEvent(type, { button: 0, bubbles: true, cancelable: true }));
      const renderLights = () => {
        const ids = ['light.bedroom', 'light.living_room'];
        const config = state.CONFIG;
        config.favoriteEntities = ids;
        config.customTabs = [{ id: 'main', name: 'Main', entityIds: ids }];
        config.activeTabId = 'main';
        state.setConfig(config);
        state.setStates(Object.fromEntries(ids.map((id) => [id, sampleStates[id]])));
        ui.renderActiveTab();
        return ids.map((id) =>
          document.querySelector(`#quick-controls .control-item[data-entity-id="${id}"]`)
        );
      };

      it('runs a tile pressed and released on it', () => {
        const [bedroom] = renderLights();
        press('pointerdown', bedroom);
        press('pointerup', bedroom);
        expect(mockCallService).toHaveBeenCalledTimes(1);
        expect(mockCallService.mock.calls[0][2]).toEqual({ entity_id: 'light.bedroom' });
      });

      const touch = (type, target) => {
        const event = new MouseEvent(type, { button: 0, bubbles: true, cancelable: true });
        Object.defineProperty(event, 'pointerType', { value: 'touch' });
        target.dispatchEvent(event);
      };

      it('opens the controls on a long press, without running the tile', () => {
        jest.useFakeTimers();
        try {
          const [bedroom] = renderLights();
          press('pointerdown', bedroom);
          jest.advanceTimersByTime(500);
          press('pointerup', bedroom);
          press('click', bedroom);
          expect(document.querySelector('.brightness-modal')).toBeTruthy();
          expect(mockCallService).not.toHaveBeenCalled();
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      });

      it('runs each tap once when the touchscreen sends a delayed click', async () => {
        jest.useFakeTimers();
        try {
          const [bedroom] = renderLights();
          for (let tap = 1; tap <= 2; tap++) {
            touch('pointerdown', bedroom);
            touch('pointerup', bedroom);
            await jest.advanceTimersByTimeAsync(300);
            press('click', bedroom);
            expect(mockCallService).toHaveBeenCalledTimes(tap);
          }
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      });

      it('runs a tile tapped by touch once, and opens its controls on a touch long press', () => {
        jest.useFakeTimers();
        try {
          const [bedroom, livingRoom] = renderLights();
          touch('pointerdown', bedroom);
          touch('pointerup', bedroom);
          press('click', bedroom);
          expect(mockCallService).toHaveBeenCalledTimes(1);

          touch('pointerdown', livingRoom);
          jest.advanceTimersByTime(500);
          touch('pointerup', livingRoom);
          press('click', livingRoom);
          expect(document.querySelector('.brightness-modal')).toBeTruthy();
          expect(mockCallService).toHaveBeenCalledTimes(1);
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      });

      it('does not run a tile a press started elsewhere is released over', () => {
        const [bedroom, livingRoom] = renderLights();
        press('pointerdown', bedroom);
        press('pointerleave', bedroom);
        press('pointerup', livingRoom);
        // A press on the grid gap, a page tab or a button that keeps its own pointerdown.
        press('pointerdown', document.getElementById('quick-controls'));
        press('pointerup', livingRoom);
        expect(mockCallService).not.toHaveBeenCalled();
      });
    });

    it('follows the tiles where they are drawn when a wide tile parts the screen from the DOM order', () => {
      const ids = ['light.bedroom', 'switch.bedroom', 'light.living_room', 'light.office'];
      const config = state.CONFIG;
      config.favoriteEntities = ids;
      config.customTabs = [{ id: 'main', name: 'Main', entityIds: ids }];
      config.activeTabId = 'main';
      state.setConfig(config);
      state.setStates(
        Object.fromEntries(
          ids.map((id) => [id, sampleStates[id] || { entity_id: id, state: 'off', attributes: {} }])
        )
      );
      ui.renderActiveTab();
      const tiles = Array.from(document.querySelectorAll('#quick-controls .control-item'));
      // A wide first tile and a narrow one beside it, then two narrow tiles in the row below. A
      // step along the DOM from the first tile would land on the narrow one beside it, but down
      // on the screen is the third.
      const boxes = [
        { left: 0, right: 208, top: 0, bottom: 80 },
        { left: 216, right: 316, top: 0, bottom: 80 },
        { left: 0, right: 100, top: 88, bottom: 168 },
        { left: 108, right: 208, top: 88, bottom: 168 },
      ];
      tiles.forEach((tile, index) => {
        tile.getBoundingClientRect = () => boxes[index];
      });
      const press = (tile, key) =>
        tile.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      const focusedTile = () => document.activeElement?.closest('.control-item');

      press(tiles[0], 'ArrowDown');
      expect(focusedTile()).toBe(tiles[2]);
      press(tiles[2], 'ArrowRight');
      expect(focusedTile()).toBe(tiles[3]);
      press(tiles[3], 'ArrowUp');
      expect(focusedTile()).toBe(tiles[0]);
      press(tiles[0], 'ArrowRight');
      expect(focusedTile()).toBe(tiles[1]);
      press(tiles[1], 'ArrowDown');
      expect(focusedTile()).toBe(tiles[3]);
      // Leave the roving tab stop where tests expect to find it.
      press(tiles[3], 'Home');
    });

    it('lets non-admin users repair an unavailable entity with an explicit replacement', async () => {
      const replacement = {
        ...sampleStates['light.bedroom'],
        entity_id: 'light.desk_lamp',
        attributes: {
          ...sampleStates['light.bedroom'].attributes,
          friendly_name: 'Desk Lamp',
        },
      };
      state.setConfig({
        ...state.CONFIG,
        favoriteEntities: ['light.old_lamp'],
        customTabs: [{ id: 'main', name: 'Main', entityIds: ['light.old_lamp'] }],
        activeTabId: 'main',
        customEntityNames: { 'light.old_lamp': 'Old Lamp' },
        desktopPins: { 'light.old_lamp': { x: 10, y: 20 } },
        globalHotkeys: {
          enabled: true,
          hotkeys: { 'light.old_lamp': { hotkey: 'Ctrl+1', action: 'toggle' } },
        },
      });
      state.setStates({ [replacement.entity_id]: replacement });
      const authoritativeConfig = {
        ...state.CONFIG,
        favoriteEntities: ['light.desk_lamp'],
        customTabs: [{ id: 'main', name: 'Main', entityIds: ['light.desk_lamp'] }],
        customEntityNames: { 'light.desk_lamp': 'Old Lamp' },
        desktopPins: { 'light.desk_lamp': { x: 10, y: 20 } },
        globalHotkeys: {
          enabled: true,
          hotkeys: { 'light.desk_lamp': { hotkey: 'Ctrl+1', action: 'toggle' } },
        },
      };
      mockElectronAPI.replaceConfigEntityId.mockResolvedValueOnce({
        success: true,
        changed: true,
        config: authoritativeConfig,
      });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="light.old_lamp"]').click();

      const modal = document.getElementById('entity-repair-modal');
      expect(modal).not.toBeNull();
      expect(modal.textContent).toContain('light.old_lamp');

      modal.querySelector('[data-entity-id="light.desk_lamp"]').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockElectronAPI.replaceConfigEntityId).toHaveBeenCalledWith(
        'light.old_lamp',
        'light.desk_lamp'
      );
      expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
      expect(state.CONFIG.favoriteEntities).toEqual(['light.desk_lamp']);
      expect(state.CONFIG.customTabs[0].entityIds).toEqual(['light.desk_lamp']);
      expect(state.CONFIG.customEntityNames['light.desk_lamp']).toBe('Old Lamp');
      expect(state.CONFIG.desktopPins['light.desk_lamp']).toBeDefined();
      expect(state.CONFIG.globalHotkeys.hotkeys['light.desk_lamp']).toBeDefined();
      expect(document.getElementById('entity-repair-modal')).toBeNull();
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('light.desk_lamp'),
        'success',
        4000
      );
    });
  });

  describe('renderActiveTab', () => {
    it('should not throw errors when called', () => {
      const config = state.CONFIG;
      config.favoriteEntities = [];
      state.setConfig(config);
      state.setStates({});

      expect(() => {
        ui.renderActiveTab();
      }).not.toThrow();
    });

    it('should render an icon for timer entities in quick access', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['timer.kitchen'];
      config.customEntityIcons = { 'timer.kitchen': '🔥' };
      state.setConfig(config);

      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '0:10:00',
          },
        },
      });

      ui.renderActiveTab();

      const timerTile = document.querySelector(
        '.control-item.timer-entity[data-entity-id="timer.kitchen"]'
      );
      expect(timerTile).toBeTruthy();
      const timerIcon = timerTile.querySelector('.control-icon.timer-icon');
      expect(timerIcon).toBeTruthy();
      expect(timerIcon.textContent).toContain('🔥');
    });

    it('draws default tile icons as line icons and keeps custom emoji', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.kettle', 'switch.fan_plug'];
      config.customEntityIcons = { 'switch.fan_plug': '🌀' };
      state.setConfig(config);
      state.setStates({
        'switch.kettle': {
          entity_id: 'switch.kettle',
          state: 'off',
          attributes: { friendly_name: 'Kettle' },
        },
        'switch.fan_plug': {
          entity_id: 'switch.fan_plug',
          state: 'off',
          attributes: { friendly_name: 'Fan plug' },
        },
      });

      ui.renderActiveTab();

      const kettleIcon = document.querySelector(
        '.control-item[data-entity-id="switch.kettle"] .control-icon'
      );
      expect(kettleIcon.querySelector('svg.entity-line-icon').dataset.icon).toBe('plug');
      expect(kettleIcon.dataset.iconKind).toBe('line');
      const fanIcon = document.querySelector(
        '.control-item[data-entity-id="switch.fan_plug"] .control-icon'
      );
      expect(fanIcon.querySelector('svg')).toBeNull();
      expect(fanIcon.textContent).toBe('🌀');
    });

    it('gives plain tiles a state line that follows live updates', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.kettle', 'binary_sensor.front_door', 'scene.movie'];
      config.customEntityIcons = {};
      state.setConfig(config);
      const kettleOff = {
        entity_id: 'switch.kettle',
        state: 'off',
        attributes: { friendly_name: 'Kettle' },
      };
      state.setStates({
        'switch.kettle': kettleOff,
        'binary_sensor.front_door': {
          entity_id: 'binary_sensor.front_door',
          state: 'on',
          attributes: { friendly_name: 'Front door', device_class: 'door' },
        },
        'scene.movie': {
          entity_id: 'scene.movie',
          state: '2026-09-01T20:00:00+00:00',
          attributes: { friendly_name: 'Movie' },
        },
      });

      ui.renderActiveTab();

      const stateOf = (entityId) =>
        document.querySelector(`.control-item[data-entity-id="${entityId}"] .control-state`);
      expect(stateOf('switch.kettle').textContent).toBe('Off');
      expect(stateOf('binary_sensor.front_door').textContent).toBe('Open');
      expect(stateOf('scene.movie')).toBeNull();

      const kettleOn = { ...kettleOff, state: 'on' };
      state.setEntityState(kettleOn);
      ui.updateEntityInUI(kettleOn);
      expect(stateOf('switch.kettle').textContent).toBe('On');
      expect(
        document.querySelector('.control-item[data-entity-id="switch.kettle"]').dataset.active
      ).toBe('true');

      const kettleGone = { ...kettleOff, state: 'unavailable' };
      state.setEntityState(kettleGone);
      ui.updateEntityInUI(kettleGone);
      const kettleTile = document.querySelector('.control-item[data-entity-id="switch.kettle"]');
      expect(stateOf('switch.kettle').textContent).toBe('Unavailable');
      expect(kettleTile.dataset.unavailable).toBe('true');
      expect(kettleTile.dataset.active).toBeUndefined();
    });

    it('shows the Controls action as a labelled icon button', () => {
      state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: { friendly_name: 'Bedroom Light', brightness: 128 },
        },
      });
      ui.renderActiveTab();
      const details = document.querySelector(
        '[data-entity-id="light.bedroom"] .tile-details-button'
      );
      expect(details.title).toBe('Controls');
      expect(details.getAttribute('aria-label')).toContain('Controls for');
      expect(details.querySelector('svg.entity-line-icon').dataset.icon).toBe('sliders-horizontal');
    });

    it('pauses an active timer and starts an idle timer on quick-access click', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['timer.kitchen'];
      state.setConfig(config);
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: { friendly_name: 'Kitchen Timer' },
        },
      });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="timer.kitchen"]').click();
      expect(mockCallService).toHaveBeenLastCalledWith('timer', 'pause', {
        entity_id: 'timer.kitchen',
      });

      const idleTimer = {
        entity_id: 'timer.kitchen',
        state: 'idle',
        attributes: { friendly_name: 'Kitchen Timer' },
      };
      state.setEntityState(idleTimer);
      ui.updateEntityInUI(idleTimer);
      document.querySelector('[data-entity-id="timer.kitchen"]').click();
      expect(mockCallService).toHaveBeenLastCalledWith('timer', 'start', {
        entity_id: 'timer.kitchen',
      });
    });

    it('toggles media playback on short click without opening the detail modal', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['media_player.spotify'];
      state.setConfig(config);
      state.setStates({
        'media_player.spotify': sampleStates['media_player.spotify'],
      });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="media_player.spotify"]').click();

      expect(mockCallService).toHaveBeenLastCalledWith('media_player', 'media_pause', {
        entity_id: 'media_player.spotify',
      });
      expect(document.querySelector('.media-detail-modal')).toBeNull();
    });

    it('does not send a quick-access media action that the entity does not advertise', () => {
      const entity = {
        entity_id: 'media_player.status_only',
        state: 'playing',
        attributes: {
          friendly_name: 'Status-only Player',
          media_title: 'Read only',
          supported_features: 0,
        },
      };
      state.setConfig({ ...state.CONFIG, favoriteEntities: [entity.entity_id] });
      state.setStates({ [entity.entity_id]: entity });

      ui.renderActiveTab();
      document.querySelector(`[data-entity-id="${entity.entity_id}"]`).click();

      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('does not send a quick-access cover action that the entity does not advertise', () => {
      const entity = {
        entity_id: 'cover.status_only',
        state: 'open',
        attributes: {
          friendly_name: 'Status-only Cover',
          supported_features: 0,
        },
      };
      state.setConfig({ ...state.CONFIG, favoriteEntities: [entity.entity_id] });
      state.setStates({ [entity.entity_id]: entity });

      ui.renderActiveTab();
      document.querySelector(`[data-entity-id="${entity.entity_id}"]`).click();

      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('marks controllable quick access tiles as active while their entity is on', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.fan_socket', 'light.bedroom', 'sensor.temperature'];
      state.setConfig(config);
      state.setStates({
        'switch.fan_socket': {
          entity_id: 'switch.fan_socket',
          state: 'on',
          attributes: { friendly_name: 'Fan Socket' },
        },
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'off',
          attributes: { friendly_name: 'Bedroom Light' },
        },
        'sensor.temperature': sampleStates['sensor.temperature'],
      });

      ui.renderActiveTab();

      const tileFor = (entityId) =>
        document.querySelector(`#quick-controls .control-item[data-entity-id="${entityId}"]`);

      expect(tileFor('switch.fan_socket')?.dataset.active).toBe('true');
      // Off, and read-only tiles, stay unmarked so nothing glows without reason.
      expect(tileFor('light.bedroom')?.dataset.active).toBeUndefined();
      expect(tileFor('sensor.temperature')?.dataset.active).toBeUndefined();
    });

    it('clears the active marker when the entity turns off', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['switch.fan_socket'];
      state.setConfig(config);
      state.setStates({
        'switch.fan_socket': {
          entity_id: 'switch.fan_socket',
          state: 'on',
          attributes: { friendly_name: 'Fan Socket' },
        },
      });

      ui.renderActiveTab();
      const tile = () =>
        document.querySelector('#quick-controls .control-item[data-entity-id="switch.fan_socket"]');
      expect(tile()?.dataset.active).toBe('true');

      const offState = {
        entity_id: 'switch.fan_socket',
        state: 'off',
        attributes: { friendly_name: 'Fan Socket' },
      };
      state.setEntityState(offState);
      ui.updateEntityInUI(offState);

      expect(tile()?.dataset.active).toBeUndefined();
    });

    it('keeps camera tiles on the static icon by default', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {};
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();

      const cameraTile = document.querySelector(
        '.control-item[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      expect(cameraTile.classList.contains('camera-preview-tile')).toBe(false);
      expect(cameraTile.querySelector('.camera-tile-preview-image')).toBeNull();
      expect(camera.mountCameraPreview).not.toHaveBeenCalled();
    });

    it('renders a camera snapshot preview and passes its tile into the expand action', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '10s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();

      const cameraTile = document.querySelector(
        '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      expect(cameraTile.dataset.cameraPreviewRefresh).toBe('10s');
      expect(cameraTile.querySelector('.camera-tile-preview-image')).toBeTruthy();
      expect(cameraTile.querySelector('.camera-tile-preview-status').textContent).toBe(
        'Loading snapshot...'
      );
      expect(cameraTile.querySelector('.camera-tile-preview-badge').textContent).toContain(
        'Snapshot'
      );
      expect(camera.mountCameraPreview).toHaveBeenCalledWith(
        cameraTile,
        'camera.front_door',
        '10s'
      );

      cameraTile.click();
      expect(camera.openCamera).toHaveBeenCalledWith('camera.front_door', {
        sourceTile: cameraTile,
      });
    });

    it("releases a camera tile's preview while the tile is still on the page when a page switch removes it", () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '10s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
        'light.living_room': sampleStates['light.living_room'],
      });
      ui.renderActiveTab();
      const cameraTile = document.querySelector(
        '.control-item[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      camera.disposeCameraPreview.mockClear();

      // The page the person switches to has no camera on it.
      config.favoriteEntities = ['light.living_room'];
      state.setConfig(config);
      let attachedWhenReleased = null;
      camera.disposeCameraPreview.mockImplementation((tile) => {
        if (tile === cameraTile) attachedWhenReleased = tile.isConnected;
      });
      ui.renderActiveTab();

      expect(cameraTile.isConnected).toBe(false);
      expect(camera.disposeCameraPreview).toHaveBeenCalledWith(cameraTile);
      expect(attachedWhenReleased).toBe(true);
      camera.disposeCameraPreview.mockReset();
    });

    it('labels and mounts a true live camera tile distinctly from snapshots', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: 'live' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();

      const cameraTile = document.querySelector(
        '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
      );
      expect(cameraTile).toBeTruthy();
      expect(cameraTile.dataset.cameraPreviewRefresh).toBe('live');
      expect(cameraTile.querySelector('.camera-tile-preview-badge').textContent).toContain('Live');
      expect(cameraTile.querySelector('.camera-tile-preview-status').textContent).toBe(
        'Starting live stream...'
      );
      expect(camera.mountCameraPreview).toHaveBeenCalledWith(
        cameraTile,
        'camera.front_door',
        'live'
      );
    });

    it.each([
      ['darwin', 'Option'],
      ['win32', 'Alt'],
      ['linux', 'Alt'],
    ])('names the reorder key as a %s keyboard prints it', (platform, key) => {
      const previousPlatform = window.electronAPI.platform;
      window.electronAPI.platform = platform;
      try {
        ui.renderActiveTab();
        ui.toggleReorganizeMode();

        expect(dialogs.showToast).toHaveBeenCalledWith(
          `Reorganize mode on. Drag or press ${key}+arrow keys to reorder. Esc to finish.`,
          'info',
          4500,
          { passive: true }
        );
      } finally {
        window.electronAPI.platform = previousPlatform;
      }
    });

    it('saves the camera snapshot cadence from Tile Settings', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {};
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="camera.front_door"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      const previewSelect = modal.querySelector('#camera-preview-refresh-select');
      expect(previewSelect.value).toBe('');
      expect(Array.from(previewSelect.options, (option) => option.value)).toContain('live');
      expect(modal.querySelector('#tile-value-size-select')).toBeNull();
      previewSelect.value = '10s';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['camera.front_door']).toEqual({
        cameraPreviewRefresh: '10s',
      });
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          quickAccessTileOptions: {
            'camera.front_door': { cameraPreviewRefresh: '10s' },
          },
        })
      );
      expect(
        document.querySelector(
          '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
        )
      ).toBeTruthy();
    });

    it('saves explicit static mode for a camera with no preference and stops its live pin', async () => {
      const id = 'camera.front_door';
      state.setConfig({ ...state.CONFIG, favoriteEntities: [id], quickAccessTileOptions: {} });
      state.setStates({ [id]: sampleStates[id] });
      ui.renderActiveTab();
      ui.renderDesktopPinnedTile(id, state.STATES[id]);
      const pin = document.querySelector('.desktop-pin-camera-control');
      expect(pin.dataset.cameraPreviewRefresh).toBe('live');

      ui.toggleReorganizeMode();
      document.querySelector(`#quick-controls [data-entity-id="${id}"] .rename-btn`).click();
      const select = document.querySelector('#camera-preview-refresh-select');
      expect(select.value).toBe('');
      select.value = 'off';
      document.querySelector('#save-rename-btn').click();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          quickAccessTileOptions: { [id]: { cameraPreviewRefresh: 'off' } },
        })
      );
      ui.renderDesktopPinnedTile(id, state.STATES[id]);
      expect(camera.disposeCameraPreview).toHaveBeenCalledWith(pin);
      expect(document.querySelector('.desktop-pin-camera-control video')).toBeNull();
    });

    it('resets an enabled camera snapshot preview to the static icon', async () => {
      // Resetting asks first, so the page's own config writes land before it. They answer with what
      // the page holds, as Home Assistant's would.
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '5s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });

      ui.renderActiveTab();
      ui.toggleReorganizeMode();
      document
        .querySelector('.control-item[data-entity-id="camera.front_door"] .rename-btn')
        .click();

      const modal = document.querySelector('.rename-modal');
      expect(modal.querySelector('#camera-preview-refresh-select').value).toBe('5s');
      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('#reset-rename-btn').click();

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.quickAccessTileOptions['camera.front_door']).toBeUndefined();
      expect(
        document.querySelector(
          '.control-item.camera-preview-tile[data-entity-id="camera.front_door"]'
        )
      ).toBeNull();
    });

    it('forces a camera snapshot refresh after the live viewer closes', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['camera.front_door'];
      config.quickAccessTileOptions = {
        'camera.front_door': { cameraPreviewRefresh: '30s' },
      };
      state.setConfig(config);
      state.setStates({
        'camera.front_door': sampleStates['camera.front_door'],
      });
      ui.renderActiveTab();

      document.dispatchEvent(
        new CustomEvent('camera-modal-closed', {
          detail: { entityId: 'camera.front_door' },
        })
      );

      expect(camera.refreshCameraPreview).toHaveBeenCalledWith('camera.front_door', {
        force: true,
      });
    });

    it('uses the live to-do count even when cached items disagree', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['todo.shopping'];
      state.setConfig(config);
      state.setStates({
        'todo.shopping': {
          entity_id: 'todo.shopping',
          state: '0',
          attributes: {
            friendly_name: 'Shopping',
          },
        },
      });
      mockCallServiceWithResponse.mockResolvedValueOnce({
        'todo.shopping': {
          items: [
            { uid: '1', summary: '<milk>', status: 'needs_action' },
            { uid: '2', summary: 'Done', status: 'completed' },
            { uid: '3', summary: 'Eggs', status: 'needs_action' },
          ],
        },
      });

      ui.renderActiveTab();
      await Promise.resolve();
      await Promise.resolve();

      const todoTile = document.querySelector(
        '.control-item.todo-entity[data-entity-id="todo.shopping"]'
      );
      expect(todoTile).toBeTruthy();
      expect(todoTile.querySelector('.control-name').textContent).toBe('Shopping');
      expect(todoTile.querySelector('.todo-active-count').textContent).toBe('0 active');
      expect(mockCallServiceWithResponse).toHaveBeenCalledWith('todo', 'get_items', {
        entity_id: 'todo.shopping',
      });
    });

    it('queues a genuinely fresh forced todo read behind an older pending request', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['todo.race'];
      state.setConfig(config);
      state.setStates({
        'todo.race': {
          entity_id: 'todo.race',
          state: '0',
          attributes: { friendly_name: 'Shopping' },
        },
      });

      let resolveInitialRequest;
      mockCallServiceWithResponse
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveInitialRequest = resolve;
            })
        )
        .mockResolvedValueOnce({
          'todo.race': {
            items: [{ uid: 'fresh', summary: 'Fresh item', status: 'needs_action' }],
          },
        });

      ui.renderActiveTab();
      document.querySelector('[data-entity-id="todo.race"]').click();
      expect(mockCallServiceWithResponse).toHaveBeenCalledTimes(1);

      resolveInitialRequest({
        'todo.race': {
          items: [{ uid: 'stale', summary: 'Stale item', status: 'needs_action' }],
        },
      });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockCallServiceWithResponse).toHaveBeenCalledTimes(2);
      expect(document.querySelector('.todo-item-summary')?.textContent).toBe('Fresh item');
    });

    it('renders calendar tiles with next event details from attributes', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['calendar.family'];
      state.setConfig(config);
      state.setStates({
        'calendar.family': {
          entity_id: 'calendar.family',
          state: 'on',
          attributes: {
            friendly_name: 'Family Calendar',
            message: 'Dentist <checkup>',
            start_time: '2026-07-06T09:30:00',
          },
        },
      });

      ui.renderActiveTab();

      const calendarTile = document.querySelector(
        '.control-item.calendar-entity[data-entity-id="calendar.family"]'
      );
      expect(calendarTile).toBeTruthy();
      expect(calendarTile.querySelector('.control-name').textContent).toBe('Family Calendar');
      expect(calendarTile.querySelector('.calendar-next-event').textContent).toContain(
        'Dentist <checkup>'
      );
      expect(calendarTile.innerHTML).not.toContain('<checkup>');
    });

    it('presses input button helpers from quick access tiles', () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['input_button.tv_rewind'];
      state.setConfig(config);
      state.setStates({
        'input_button.tv_rewind': sampleStates['input_button.tv_rewind'],
      });

      ui.renderActiveTab();

      const inputButtonTile = document.querySelector(
        '.control-item[data-entity-id="input_button.tv_rewind"]'
      );
      expect(inputButtonTile).toBeTruthy();
      expect(inputButtonTile.title).toBe('Click to press TV Rewind');

      inputButtonTile.click();

      expect(mockCallService).toHaveBeenCalledWith('input_button', 'press', {
        entity_id: 'input_button.tv_rewind',
      });
    });

    it('hides value font size controls for quick access tiles without displayed values', async () => {
      // Resetting asks first, so the page's own config writes land before it. They answer with what
      // the page holds, as Home Assistant's would.
      mockElectronAPI.updateConfig.mockImplementation(async (patch) => ({
        ...state.CONFIG,
        ...patch,
      }));
      const config = state.CONFIG;
      config.favoriteEntities = ['input_button.tv_rewind'];
      config.quickAccessTileOptions = {
        'input_button.tv_rewind': { valueSize: 'extra-large' },
      };
      state.setConfig(config);
      state.setStates({
        'input_button.tv_rewind': sampleStates['input_button.tv_rewind'],
      });

      ui.renderActiveTab();

      const inputButtonTile = document.querySelector(
        '.control-item[data-entity-id="input_button.tv_rewind"]'
      );
      expect(inputButtonTile).toBeTruthy();
      expect(inputButtonTile.dataset.valueSize).toBeUndefined();
      expect(inputButtonTile.querySelector('.control-state')).toBeNull();

      ui.toggleReorganizeMode();
      inputButtonTile.querySelector('.rename-btn').click();

      const modal = document.querySelector('.rename-modal');
      expect(modal).toBeTruthy();
      expect(modal.querySelector('#tile-value-size-select')).toBeNull();

      dialogs.showConfirm.mockResolvedValueOnce(true);
      modal.querySelector('#reset-rename-btn').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(state.CONFIG.quickAccessTileOptions['input_button.tv_rewind']).toBeUndefined();
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          quickAccessTileOptions: {},
        })
      );
    });

    it('renders quick access temperature sensors as large rounded readouts', () => {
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

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile).toBeTruthy();
      expect(sensorTile.dataset.valueSize).toBe('auto');
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('29.3');
      expect(sensorTile.querySelector('.control-sensor-unit').textContent).toBe('°C');
      expect(sensorTile.title).toBe('Office Temperature: 29.3°C');
    });

    it('saves quick access tile value font size from the pencil settings modal', async () => {
      const config = state.CONFIG;
      config.favoriteEntities = ['sensor.office_temperature'];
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
      const sizeSelect = modal.querySelector('#tile-value-size-select');
      expect(sizeSelect.value).toBe('auto');
      sizeSelect.value = 'extra-large';
      modal.querySelector('#save-rename-btn').click();

      await Promise.resolve();
      await Promise.resolve();

      expect(state.CONFIG.quickAccessTileOptions['sensor.office_temperature']).toEqual({
        valueSize: 'extra-large',
      });
      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          quickAccessTileOptions: {
            'sensor.office_temperature': { valueSize: 'extra-large' },
          },
        })
      );
      expect(document.querySelector('.rename-modal')).toBeNull();

      const sensorTile = document.querySelector(
        '.control-item.sensor-numeric-entity[data-entity-id="sensor.office_temperature"]'
      );
      expect(sensorTile.dataset.valueSize).toBe('extra-large');
      expect(sensorTile.querySelector('.control-sensor-value').textContent).toBe('29.3');
    });
  });

  describe('describeQuickAccessTile', () => {
    it("sends a glyph icon with the line icon to draw where the bar's font lacks it", () => {
      const light = { entity_id: 'light.porch', state: 'on', attributes: {} };
      state.setStates({ [light.entity_id]: light });
      state.setConfig({ ...state.CONFIG, customEntityIcons: { 'light.porch': '\u{F1C80}' } });
      try {
        expect(ui.describeQuickAccessTile(light.entity_id).icon).toEqual({
          kind: 'custom',
          glyph: '\u{F1C80}',
          fallback: 'lightbulb',
        });
        state.setConfig({ ...state.CONFIG, customEntityIcons: {} });
        expect(ui.describeQuickAccessTile(light.entity_id).icon).toEqual({
          kind: 'line',
          name: 'lightbulb',
        });
      } finally {
        state.setConfig({ ...state.CONFIG, customEntityIcons: {} });
      }
    });

    it('publishes deadlines for native timers and timer sensors, clearing them on pause or stop', () => {
      jest.useFakeTimers();
      try {
        const now = Date.parse('2026-09-30T12:00:00Z');
        jest.setSystemTime(now);
        const endsAt = now + 90000;
        const timer = {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: { finishes_at: new Date(endsAt).toISOString(), remaining: '0:01:30' },
        };
        const sensor = {
          entity_id: 'sensor.kitchen_timer',
          state: new Date(endsAt).toISOString(),
          attributes: {},
        };
        state.setStates({ [timer.entity_id]: timer, [sensor.entity_id]: sensor });
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown).toEqual({
          endsAt,
          finishedValue: '0:00',
        });
        expect(ui.describeQuickAccessTile(sensor.entity_id).countdown).toEqual({
          endsAt,
          finishedValue: 'Finished',
        });
        jest.setSystemTime(now + 15000);
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown.endsAt).toBe(endsAt);
        expect(ui.describeQuickAccessTile(sensor.entity_id).countdown.endsAt).toBe(endsAt);
        for (const timerState of ['paused', 'idle', 'unknown', 'unavailable']) {
          state.setStates({ [timer.entity_id]: { ...timer, state: timerState } });
          expect(ui.describeQuickAccessTile(timer.entity_id).countdown).toBeUndefined();
        }
        const resumedEnd = endsAt + 30000;
        state.setStates({
          [timer.entity_id]: {
            ...timer,
            attributes: { finishes_at: new Date(resumedEnd).toISOString() },
          },
        });
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown.endsAt).toBe(resumedEnd);
        state.setStates({
          [timer.entity_id]: { ...timer, attributes: { finishes_at: 'invalid' } },
        });
        expect(ui.describeQuickAccessTile(timer.entity_id).countdown).toBeUndefined();
      } finally {
        jest.useRealTimers();
      }
    });

    it.each([
      ['scene.movie', 'scene'],
      ['button.restart', 'button'],
      ['input_button.go', 'input_button'],
      ['script.goodnight', 'script'],
    ])('does not report a never-used %s as unknown or unavailable', (entityId) => {
      state.setStates({ [entityId]: { entity_id: entityId, state: 'unknown', attributes: {} } });
      const tile = ui.describeQuickAccessTile(entityId);
      // Home Assistant says `unknown` until the first press; the bar must not dim it.
      expect(tile.available).toBe(true);
      expect(tile.value).not.toBe('Unknown');
      state.setStates({
        [entityId]: { entity_id: entityId, state: 'unavailable', attributes: {} },
      });
      expect(ui.describeQuickAccessTile(entityId).available).toBe(false);
      expect(ui.describeQuickAccessTile(entityId).value).toBe('Unavailable');
    });

    it('still reports an unknown sensor as unknown and unavailable-looking', () => {
      state.setStates({
        'sensor.flaky': { entity_id: 'sensor.flaky', state: 'unknown', attributes: {} },
      });
      const tile = ui.describeQuickAccessTile('sensor.flaky');
      expect(tile.available).toBe(false);
      expect(tile.value).toBe('Unknown');
    });

    it('words a tile the way the palette and the pin do', () => {
      state.setStates({
        'binary_sensor.router': {
          entity_id: 'binary_sensor.router',
          state: 'off',
          attributes: { device_class: 'connectivity' },
        },
        'binary_sensor.door': {
          entity_id: 'binary_sensor.door',
          state: 'off',
          attributes: { device_class: 'door' },
        },
        'sun.sun': { entity_id: 'sun.sun', state: 'below_horizon', attributes: {} },
        'input_number.offset': {
          entity_id: 'input_number.offset',
          state: '1.5',
          attributes: { unit_of_measurement: '°C', step: 0.5 },
        },
        'sensor.travel': {
          entity_id: 'sensor.travel',
          state: '23.4',
          attributes: { unit_of_measurement: 'min', duration: 1404 },
        },
      });
      const value = (id) => ui.describeQuickAccessTile(id).value;
      expect(value('binary_sensor.router')).toBe('Disconnected');
      expect(value('binary_sensor.door')).toBe('Closed');
      expect(value('sun.sun')).toBe('Below horizon');
      expect(value('input_number.offset')).toBe('1.5°C');
      // A travel time is a reading with a unit, not a countdown.
      expect(value('sensor.travel')).toBe('23.4\u00a0min');
    });

    it('anchors remaining-only timers to their state update across republication', () => {
      jest.useFakeTimers();
      try {
        const updatedAt = Date.parse('2026-09-30T12:00:00Z');
        const timer = {
          entity_id: 'timer.kitchen',
          state: 'active',
          last_updated: new Date(updatedAt).toISOString(),
          attributes: { remaining: '0:01:30' },
        };
        state.setStates({ [timer.entity_id]: timer });
        for (const elapsed of [0, 15000, 60000]) {
          jest.setSystemTime(updatedAt + elapsed);
          expect(ui.describeQuickAccessTile(timer.entity_id).countdown.endsAt).toBe(
            updatedAt + 90000
          );
        }
      } finally {
        jest.useRealTimers();
      }
    });

    it('describes a tile the way the widget draws it, for the Omarchy bar', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk', brightness: 217 },
        },
        'scene.movie': {
          entity_id: 'scene.movie',
          state: '2026-09-26T18:52:26+00:00',
          attributes: { friendly_name: 'Movie' },
        },
        'calendar.home': {
          entity_id: 'calendar.home',
          state: 'off',
          attributes: { friendly_name: 'Home', message: 'Dentist' },
        },
        'switch.gone': {
          entity_id: 'switch.gone',
          state: 'unavailable',
          attributes: { friendly_name: 'Gone' },
        },
        'binary_sensor.door': {
          entity_id: 'binary_sensor.door',
          state: 'on',
          attributes: { friendly_name: 'Door', device_class: 'door' },
        },
      });

      expect(ui.describeQuickAccessTile('light.desk')).toMatchObject({
        id: 'light.desk',
        name: 'Desk',
        value: '85%',
        icon: { kind: 'line', name: 'lightbulb' },
        active: true,
        available: true,
        action: 'toggle',
        controls: true,
      });
      // A scene runs on click and has no status line, however recently it ran.
      expect(ui.describeQuickAccessTile('scene.movie')).toMatchObject({
        value: '',
        action: 'activate',
        active: false,
        controls: false,
      });
      // A calendar opens its dialog in the widget and shows the next event.
      expect(ui.describeQuickAccessTile('calendar.home')).toMatchObject({ action: 'dialog' });
      expect(ui.describeQuickAccessTile('calendar.home').value).toContain('Dentist');
      expect(ui.describeQuickAccessTile('switch.gone')).toMatchObject({
        value: 'Unavailable',
        available: false,
        action: 'none',
        controls: false,
      });
      // Read-only tiles show their state and do nothing on click, as in the widget.
      expect(ui.describeQuickAccessTile('binary_sensor.door')).toMatchObject({
        value: 'Open',
        action: 'none',
      });
      // An entity Home Assistant no longer has keeps its tile, as the widget's repair tile does.
      expect(ui.describeQuickAccessTile('light.removed_lamp')).toMatchObject({
        name: 'removed lamp',
        missing: true,
        available: false,
        icon: { kind: 'line', name: 'triangle-alert' },
      });
    });
  });

  describe('Quick Access tile controls outside the widget', () => {
    const light = {
      entity_id: 'light.desk',
      state: 'on',
      attributes: {
        friendly_name: 'Desk',
        brightness: 128,
        supported_color_modes: ['color_temp', 'hs'],
        min_color_temp_kelvin: 2200,
        max_color_temp_kelvin: 6500,
        color_temp_kelvin: 4000,
      },
    };
    const switchEntity = {
      entity_id: 'switch.plug',
      state: 'off',
      attributes: { friendly_name: 'Plug' },
    };

    beforeEach(() => {
      jest.useFakeTimers();
      mockCallService.mockClear();
      state.setStates({ 'light.desk': light, 'switch.plug': switchEntity });
    });

    afterEach(() => jest.useRealTimers());

    it('honours a second power press before the device replies', async () => {
      ui.executeQuickAccessControl(light, 'power', false);
      ui.executeQuickAccessControl(light, 'power', true);
      await jest.advanceTimersByTimeAsync(0);
      expect(mockCallService.mock.calls.map(([, service]) => service)).toEqual([
        'turn_off',
        'turn_on',
      ]);
    });

    it('describes what the controls popup can adjust', () => {
      expect(ui.describeQuickAccessTile('light.desk').controlState).toMatchObject({
        kind: 'light',
        on: true,
        brightness: 50,
        canSetBrightness: true,
        colorTemp: { kelvin: 4000, min: 2200, max: 6500 },
      });
      expect(ui.describeQuickAccessTile('light.desk').controlState.colors.length).toBeGreaterThan(
        0
      );
      expect(ui.describeQuickAccessTile('switch.plug').controlState).toBeNull();
    });

    it('cancels a queued colour temperature when power is switched off', async () => {
      ui.executeQuickAccessControl(light, 'color_temp', 3300);
      ui.executeQuickAccessControl(light, 'power', false);
      await jest.advanceTimersByTimeAsync(200);
      expect(mockCallService.mock.calls.map(([, service]) => service)).toEqual(['turn_off']);
    });

    it('applies popup changes with the same service calls as the widget', () => {
      expect(ui.executeQuickAccessControl(light, 'brightness', 30)).toBe(true);
      expect(ui.executeQuickAccessControl(light, 'brightness', 40)).toBe(true);
      jest.advanceTimersByTime(200);
      // Dragging sends many values; the debounce sends the last.
      expect(mockCallService).toHaveBeenCalledTimes(1);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.desk',
        brightness_pct: 40,
      });

      mockCallService.mockClear();
      expect(ui.executeQuickAccessControl(light, 'color_temp', 9000)).toBe(true);
      jest.advanceTimersByTime(200);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.desk',
        color_temp_kelvin: 6500,
      });

      mockCallService.mockClear();
      expect(ui.executeQuickAccessControl(light, 'color', '#FF6B9D')).toBe(true);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.desk',
        rgb_color: [255, 107, 157],
      });
    });

    it('refuses what the entity cannot do', () => {
      expect(ui.executeQuickAccessControl(switchEntity, 'brightness', 50)).toBe(false);
      expect(ui.executeQuickAccessControl(light, 'position', 50)).toBe(false);
      expect(ui.executeQuickAccessControl(light, 'brightness', 'bright')).toBe(false);
      expect(ui.executeQuickAccessControl(light, 'color', 'not a colour')).toBe(false);
      jest.advanceTimersByTime(500);
      expect(mockCallService).not.toHaveBeenCalled();
    });
  });
});
