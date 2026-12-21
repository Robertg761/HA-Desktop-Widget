const {
  mockCallService,
  ui,
  state,
  dialogs,
  sampleConfig,
  sampleStates,
} = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  // Which call each action makes is tested at Entity Actions' interface (entity-actions.test.js);
  // these test what ui.js draws and says around it.
  describe('executeHotkeyAction', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    });

    const flushAsync = async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(0);
      await Promise.resolve();
    };
    const getBedroomLightOnState = () => ({
      ...sampleStates['light.bedroom'],
      state: 'on',
      attributes: {
        ...sampleStates['light.bedroom'].attributes,
        friendly_name: 'Bedroom Light',
        brightness: 200,
      },
    });
    const getBedroomLightOffState = () => ({
      ...sampleStates['light.bedroom'],
      state: 'off',
      attributes: {
        ...sampleStates['light.bedroom'].attributes,
        friendly_name: 'Bedroom Light',
        brightness: 0,
      },
    });

    it('should execute toggle action', () => {
      const entity = {
        entity_id: 'light.bedroom',
        state: 'on',
      };

      ui.executeHotkeyAction(entity, 'toggle');

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.bedroom',
      });
    });

    it('opens light controls from the visible button without toggling the light', () => {
      state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
      state.setStates({ 'light.bedroom': getBedroomLightOnState() });
      ui.renderActiveTab();
      const button = document.querySelector(
        '[data-entity-id="light.bedroom"] .tile-details-button'
      );
      expect(button).toBeTruthy();
      mockCallService.mockClear();
      button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      button.click();
      expect(mockCallService).not.toHaveBeenCalled();
      expect(document.querySelector('.brightness-modal')).toBeTruthy();
    });

    it.each(['.rename-btn', '.remove-btn', '.desktop-pin-quick-toggle'])(
      'preserves %s focus through live replacement in reorganize mode',
      (selector) => {
        state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
        const original = getBedroomLightOnState();
        state.setStates({ 'light.bedroom': original });
        ui.renderActiveTab();
        ui.toggleReorganizeMode();
        const button = document.querySelector(`#quick-controls ${selector}`);
        expect(button).not.toBeNull();
        button.focus();
        mockCallService.mockClear();
        const updated = { ...original, state: 'off' };
        state.setStates({ 'light.bedroom': updated });
        ui.updateEntityInUI(updated);
        const replacement = document.querySelector(`#quick-controls ${selector}`);
        expect(replacement).not.toBe(button);
        expect(document.activeElement).toBe(replacement);
        expect(mockCallService).not.toHaveBeenCalled();
      }
    );

    it('preserves Controls focus through live tile replacement and exposes sibling native actions', () => {
      state.setConfig({ ...sampleConfig, favoriteEntities: ['light.bedroom'] });
      const original = getBedroomLightOnState();
      state.setStates({ 'light.bedroom': original });
      ui.renderActiveTab();
      let tile = document.querySelector('#quick-controls [data-entity-id="light.bedroom"]');
      const details = tile.querySelector('.tile-details-button');
      expect(tile.getAttribute('role')).toBe('group');
      expect(tile.querySelector('.tile-primary-button')).toBeTruthy();
      expect(details.closest('[role="button"]')).toBeNull();
      details.focus();
      const updated = {
        ...original,
        state: 'off',
        attributes: {
          ...original.attributes,
          supported_features: 999,
          friendly_name: 'Renamed lamp',
        },
      };
      state.setStates({ 'light.bedroom': updated });
      ui.updateEntityInUI(updated);
      tile = document.querySelector('#quick-controls [data-entity-id="light.bedroom"]');
      expect(tile.querySelector('.tile-details-button')).not.toBe(details);
      expect(document.activeElement).toBe(tile.querySelector('.tile-details-button'));
      expect(document.activeElement.getAttribute('aria-label')).toContain('Renamed lamp');
      mockCallService.mockClear();
      for (const key of ['Enter', ' ']) {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
      expect(mockCallService).not.toHaveBeenCalled();
      // jsdom does not synthesize native button clicks from key events.
      document.activeElement.click();
      expect(document.querySelector('.brightness-modal')).toBeTruthy();
      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('should apply optimistic UI immediately and keep desired state during conflicting server updates', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      let resolveFirstCall;
      mockCallService.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstCall = resolve;
          })
      );

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');

      const optimisticTile = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(optimisticTile).toBeTruthy();
      expect(optimisticTile.textContent).toBe('Off');

      ui.updateEntityInUI(getBedroomLightOnState());
      const stillOptimisticTile = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(stillOptimisticTile.textContent).toBe('Off');

      ui.updateEntityInUI(getBedroomLightOffState());
      const reconciledTile = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(reconciledTile.textContent).toBe('Off');

      resolveFirstCall({});
      await flushAsync();
    });

    it('should keep the optimistic level after service acknowledgement until HA confirms the state', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();

      // The service response has settled, but an older state update must not restore 78%.
      ui.updateEntityInUI(getBedroomLightOnState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('Off');

      ui.updateEntityInUI(getBedroomLightOffState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('Off');
    });

    it('should ignore an out-of-order off update after a rapid toggle back on', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();
      await flushAsync();

      ui.updateEntityInUI(getBedroomLightOffState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('78%');

      ui.updateEntityInUI(getBedroomLightOnState());
      expect(
        document.querySelector('.control-item[data-entity-id="light.bedroom"] .control-state')
          .textContent
      ).toBe('78%');
    });

    it('should reuse the last confirmed brightness while an off light is turning on', () => {
      const entityId = 'light.cached_brightness';
      const onState = {
        entity_id: entityId,
        state: 'on',
        attributes: { friendly_name: 'Cached Brightness', brightness: 128 },
      };
      const offState = {
        entity_id: entityId,
        state: 'off',
        attributes: { friendly_name: 'Cached Brightness' },
      };
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: [entityId],
      });
      state.setStates({ [entityId]: onState });
      ui.renderActiveTab();

      state.setEntityState(offState);
      ui.updateEntityInUI(offState);
      mockCallService.mockImplementationOnce(() => new Promise(() => {}));
      ui.executeHotkeyAction(state.STATES[entityId], 'toggle');

      expect(
        document.querySelector(`.control-item[data-entity-id="${entityId}"] .control-state`)
          .textContent
      ).toBe('50%');
    });

    it('should revert optimistic state when service call fails', async () => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({
        'light.bedroom': getBedroomLightOnState(),
      });
      ui.renderActiveTab();

      mockCallService.mockRejectedValueOnce(new Error('network timeout'));

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();
      await flushAsync();

      const tileState = document.querySelector(
        '.control-item[data-entity-id="light.bedroom"] .control-state'
      );
      expect(tileState).toBeTruthy();
      expect(tileState.textContent).toContain('%');
      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Failed to control'),
        'error',
        4000
      );
    });

    it.each([
      ['WebSocket not connected', 'warn'],
      ['WebSocket request timeout', 'warn'],
      ['Entity is read-only', 'error'],
    ])('logs a failed control (%s) at %s level', async (rawMessage, level) => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({ 'light.bedroom': getBedroomLightOnState() });
      ui.renderActiveTab();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        mockCallService.mockRejectedValueOnce(new Error(rawMessage));
        ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
        await flushAsync();
        await flushAsync();
        const logged = (spy) =>
          spy.mock.calls.some(([label]) => label === 'WebSocket service call failed:');
        expect(logged(warn)).toBe(level === 'warn');
        expect(logged(error)).toBe(level === 'error');
      } finally {
        warn.mockRestore();
        error.mockRestore();
      }
    });

    it.each([
      ['WebSocket not connected', 'Not connected to Home Assistant'],
      ['WebSocket request timeout', 'Home Assistant did not respond'],
      ['Entity is read-only', 'Entity is read-only'],
    ])('explains a failed control (%s) in user terms', async (rawMessage, shownMessage) => {
      state.setConfig({
        ...sampleConfig,
        ui: { ...sampleConfig.ui },
        favoriteEntities: ['light.bedroom'],
      });
      state.setStates({ 'light.bedroom': getBedroomLightOnState() });
      ui.renderActiveTab();
      mockCallService.mockRejectedValueOnce(new Error(rawMessage));

      ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
      await flushAsync();
      await flushAsync();

      const [message] = dialogs.showToast.mock.calls.at(-1);
      expect(message).toMatch(new RegExp(`^Failed to control .+: ${shownMessage}$`));
      expect(message).not.toContain('WebSocket');
    });

    it("keeps Home Assistant's English reason and the name in their own direction in Arabic", async () => {
      // In an Arabic toast the reason's full stop took the toast's direction and moved to the far
      // left of the line: ".powered on and connected to Home Assistant".
      const i18n = require('../../src/i18n.js');
      i18n.setLocaleBootstrap({
        activeLocale: 'ar',
        messages: {
          'Failed to control {{entityName}}: {{errorMessage}}':
            'تعذّر التحكم في {{entityName}}: {{errorMessage}}',
        },
      });
      try {
        state.setConfig({
          ...sampleConfig,
          ui: { ...sampleConfig.ui },
          favoriteEntities: ['light.bedroom'],
        });
        state.setStates({ 'light.bedroom': getBedroomLightOnState() });
        ui.renderActiveTab();
        mockCallService.mockRejectedValueOnce(new Error('The device did not respond.'));

        ui.executeHotkeyAction(state.STATES['light.bedroom'], 'toggle');
        await flushAsync();
        await flushAsync();

        const [message] = dialogs.showToast.mock.calls.at(-1);
        expect(message).toBe(
          'تعذّر التحكم في \u2068Bedroom Light\u2069: \u2068The device did not respond.\u2069'
        );
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });
  });

  describe('dynamic control modal accessibility', () => {
    it.each([
      {
        label: 'light',
        entity: sampleStates['light.living_room'],
        modalSelector: '.brightness-modal',
        closeSelector: '#brightness-close',
      },
      {
        label: 'climate',
        entity: sampleStates['climate.thermostat'],
        modalSelector: '.climate-modal',
        closeSelector: '#climate-close',
      },
      {
        label: 'fan',
        entity: {
          entity_id: 'fan.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Fan',
            percentage: 35,
            supported_features: 1,
          },
        },
        modalSelector: '.fan-modal',
        closeSelector: '#fan-close',
      },
      {
        label: 'cover',
        entity: {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 60,
            supported_features: 15,
          },
        },
        modalSelector: '.cover-modal',
        closeSelector: '#cover-close',
      },
      {
        label: 'media',
        entity: sampleStates['media_player.spotify'],
        modalSelector: '.media-modal',
        closeSelector: '#media-close',
      },
    ])('gives the $label dialog a focus lifecycle', ({ entity, modalSelector, closeSelector }) => {
      jest.useFakeTimers();
      const opener = document.createElement('button');
      document.body.appendChild(opener);
      try {
        state.setStates({ [entity.entity_id]: entity });
        opener.focus();
        ui.openEntityDetailModal(entity);
        jest.advanceTimersByTime(0);

        const modal = document.querySelector(modalSelector);
        const labelledBy = modal?.getAttribute('aria-labelledby');
        expect(modal?.getAttribute('role')).toBe('dialog');
        expect(modal?.getAttribute('aria-modal')).toBe('true');
        expect(labelledBy).toBeTruthy();
        expect(modal?.querySelector('h2')?.id).toBe(labelledBy);
        // These controls act on a device with one keypress, so focus starts on the heading: not
        // on Close, and not on a control a stray key could move.
        expect(document.activeElement).toBe(modal.querySelector('h2'));

        modal.querySelector(closeSelector).click();
        jest.advanceTimersByTime(250);

        expect(modal.isConnected).toBe(false);
        expect(document.activeElement).toBe(opener);
      } finally {
        opener.remove();
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    it('keeps media metadata live without polling unchanged controls and pauses hidden progress', () => {
      jest.useFakeTimers();
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      try {
        const entity = { ...sampleStates['media_player.spotify'], state: 'playing' };
        state.setStates({ [entity.entity_id]: entity });
        ui.openEntityDetailModal(entity);
        const modal = document.querySelector('.media-modal');
        const icons = require('../../src/icons.js');
        icons.setIconContent.mockClear();
        jest.advanceTimersByTime(3000);
        expect(icons.setIconContent).not.toHaveBeenCalled();
        state.setEntityState({
          ...entity,
          attributes: {
            ...entity.attributes,
            media_title: 'Next song',
            media_artist: 'New artist',
          },
        });
        expect(modal.querySelector('.media-detail-title').textContent).toBe('Next song');
        expect(modal.querySelector('.media-detail-artist').textContent).toBe('New artist');
        expect(icons.setIconContent).not.toHaveBeenCalled();
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        const timerCount = jest.getTimerCount();
        expect(timerCount).toBe(0);
        state.setEntityState({
          ...entity,
          attributes: { ...entity.attributes, media_title: 'Hidden change', media_artist: '' },
        });
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
        expect(modal.querySelector('.media-detail-title').textContent).toBe('Hidden change');
        expect(modal.querySelector('.media-detail-artist').hidden).toBe(true);
        state.setEntityState({ ...entity, state: 'paused' });
        expect(jest.getTimerCount()).toBe(0);
        modal.querySelector('#media-close').click();
        jest.advanceTimersByTime(300);
        state.setEntityState({ ...entity, attributes: { media_title: 'After close' } });
        expect(modal.querySelector('.media-detail-title').textContent).not.toBe('After close');
      } finally {
        delete document.hidden;
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    it('stops media updates when the dialog is removed without being closed', () => {
      jest.useFakeTimers();
      try {
        const entity = { ...sampleStates['media_player.spotify'], state: 'playing' };
        state.setStates({ [entity.entity_id]: entity });
        ui.openEntityDetailModal(entity);
        const modal = document.querySelector('.media-modal');
        expect(jest.getTimerCount()).toBeGreaterThan(0);
        jest.runOnlyPendingTimers();
        modal.remove();
        state.setEntityState({ ...entity, attributes: { media_title: 'After removal' } });
        expect(modal.querySelector('.media-detail-title').textContent).not.toBe('After removal');
        expect(jest.getTimerCount()).toBe(0);
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });

    it('does not render media transport actions that are not advertised', () => {
      jest.useFakeTimers();
      try {
        const entity = {
          entity_id: 'media_player.status_only',
          state: 'playing',
          attributes: {
            friendly_name: 'Status-only Player',
            media_title: 'Read only',
            supported_features: 0,
          },
        };
        state.setStates({ [entity.entity_id]: entity });

        ui.openEntityDetailModal(entity);

        const modal = document.querySelector('.media-modal');
        expect(modal.querySelector('.media-detail-prev-btn')).toBeNull();
        expect(modal.querySelector('.media-detail-play-btn')).toBeNull();
        expect(modal.querySelector('.media-detail-next-btn')).toBeNull();
        expect(modal.querySelector('.media-detail-seek-btn')).toBeNull();
        expect(modal.querySelector('.control-capability-note')).toBeTruthy();
        modal.querySelector('#media-close').click();
        jest.advanceTimersByTime(200);
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });
  });

  describe('executeEntityPrimaryAction', () => {
    const entity = (id, entityState = 'on') => ({
      entity_id: id,
      state: entityState,
      attributes: { friendly_name: id },
    });

    it('clears the activation pulse after running a scene', () => {
      jest.useFakeTimers();
      try {
        const tile = document.createElement('button');
        tile.dataset.entityId = 'scene.movie';
        document.getElementById('quick-controls').appendChild(tile);
        ui.executeEntityPrimaryAction(entity('scene.movie', 'scening'));
        expect(tile.classList.contains('activating')).toBe(true);
        jest.advanceTimersByTime(600);
        expect(tile.classList.contains('activating')).toBe(false);
      } finally {
        jest.useRealTimers();
      }
    });

    it('runs what a click runs, and nothing for what has no action', () => {
      state.setStates({ 'switch.plug': entity('switch.plug', 'off') });
      mockCallService.mockClear();
      ui.executeEntityPrimaryAction(entity('scene.movie', 'scening'));
      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', expect.any(Object));
      // And the ones it says have none do nothing.
      mockCallService.mockClear();
      for (const id of ['sun.sun', 'person.sam', 'binary_sensor.door', 'update.core']) {
        ui.executeEntityPrimaryAction(entity(id));
      }
      expect(mockCallService).not.toHaveBeenCalled();
    });
  });

  describe('service errors', () => {
    it('tells a failed connection from Home Assistant refusing the call', () => {
      for (const message of [
        'WebSocket not connected',
        'WebSocket not authenticated',
        'WebSocket connection closed',
        'WebSocket connection replaced',
        'Home Assistant connection lost',
        'WebSocket request timeout',
      ]) {
        expect(ui.isConnectionServiceError(new Error(message))).toBe(true);
      }
      expect(ui.isConnectionServiceError(new Error('Invalid alarm code provided'))).toBe(false);
      expect(ui.isConnectionServiceError(undefined)).toBe(false);
    });

    it('says what Home Assistant said, and a plain line for an outage', () => {
      expect(ui.describeServiceErrorMessage(new Error('Invalid alarm code provided'))).toBe(
        'Invalid alarm code provided'
      );
      expect(ui.describeServiceErrorMessage(new Error('WebSocket not connected'))).toBe(
        'Not connected to Home Assistant'
      );
      expect(ui.describeServiceErrorMessage(new Error('WebSocket request timeout'))).toBe(
        'Home Assistant did not respond'
      );
      expect(ui.describeServiceErrorMessage(new Error(''))).toBe('Unknown error');
    });
  });
});
