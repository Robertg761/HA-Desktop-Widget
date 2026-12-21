const {
  mockElectronAPI,
  mockCallService,
  ui,
  state,
  uiUtils,
  dialogs,
  sampleConfig,
  sampleStates,
} = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  describe('callMediaTileService', () => {
    beforeEach(() =>
      state.setEntityState({
        ...sampleStates['media_player.spotify'],
        attributes: {
          ...sampleStates['media_player.spotify'].attributes,
          supported_features: 16433,
        },
      })
    );
    it('should call media_play service', () => {
      ui.callMediaTileService('play');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_play', {
        entity_id: 'media_player.spotify',
      });
    });

    it('should call media_pause service', () => {
      ui.callMediaTileService('pause');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_pause', {
        entity_id: 'media_player.spotify',
      });
    });

    it('should call media_next_track service', () => {
      ui.callMediaTileService('next');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_next_track', {
        entity_id: 'media_player.spotify',
      });
    });

    it('should call media_previous_track service', () => {
      // Action is 'previous', not 'prev'
      ui.callMediaTileService('previous');

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_previous_track', {
        entity_id: 'media_player.spotify',
      });
    });
  });

  describe('callMediaPlayerService relative seeking', () => {
    const createSeekableMediaEntity = (attributeOverrides = {}, entityOverrides = {}) => ({
      ...sampleStates['media_player.spotify'],
      ...entityOverrides,
      entity_id: entityOverrides.entity_id || 'media_player.spotify',
      state: entityOverrides.state || 'paused',
      attributes: {
        ...sampleStates['media_player.spotify'].attributes,
        supported_features: 16447,
        media_position_updated_at: undefined,
        ...attributeOverrides,
      },
    });

    beforeEach(() => {
      state.setStates({
        'media_player.spotify': createSeekableMediaEntity({
          media_position: 60,
          media_duration: 240,
        }),
      });
    });

    it('calculates relative seek targets and clamps them to the media duration', () => {
      const entity = state.STATES['media_player.spotify'];

      expect(ui.getMediaSeekTarget(entity, -10)).toBe(50);
      expect(ui.getMediaSeekTarget(entity, -120)).toBe(0);
      expect(ui.getMediaSeekTarget(entity, 300)).toBe(240);
    });

    it('calls media_seek with an integer relative seek position', () => {
      ui.callMediaPlayerService('media_player.spotify', 'seek_relative', {
        deltaSeconds: 10.4,
      });

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_seek', {
        entity_id: 'media_player.spotify',
        seek_position: 70,
      });
    });

    it('optimistically updates media position after a successful seek', async () => {
      ui.callMediaPlayerService('media_player.spotify', 'seek_relative', {
        deltaSeconds: 30,
      });

      await Promise.resolve();
      await Promise.resolve();

      expect(state.STATES['media_player.spotify'].attributes.media_position).toBe(90);
      expect(state.STATES['media_player.spotify'].attributes.media_position_updated_at).toEqual(
        expect.any(String)
      );
    });

    it('does not seek when no timeline data is available', () => {
      state.setStates({
        'media_player.spotify': createSeekableMediaEntity({
          media_position: undefined,
          media_duration: undefined,
          media_position_updated_at: undefined,
        }),
      });

      ui.callMediaPlayerService('media_player.spotify', 'seek_relative', {
        deltaSeconds: 10,
      });

      expect(mockCallService).not.toHaveBeenCalled();
    });

    it('renders seek buttons in the media detail modal and routes clicks through media_seek', () => {
      jest.useFakeTimers();
      try {
        state.setConfig({
          ...state.CONFIG,
          favoriteEntities: ['media_player.spotify'],
        });
        ui.renderActiveTab();

        const tile = document.querySelector('.control-item[data-entity-id="media_player.spotify"]');
        expect(tile).toBeTruthy();

        tile.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        jest.advanceTimersByTime(500);

        const rewindButton = document.querySelector(
          '.media-detail-seek-btn[data-seek-delta="-10"]'
        );
        const forwardButton = document.querySelector(
          '.media-detail-seek-btn[data-seek-delta="10"]'
        );
        expect(rewindButton).toBeTruthy();
        expect(forwardButton).toBeTruthy();
        expect(rewindButton.disabled).toBe(false);
        expect(forwardButton.disabled).toBe(false);

        mockCallService.mockClear();
        rewindButton.click();

        expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_seek', {
          entity_id: 'media_player.spotify',
          seek_position: 50,
        });
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    });
  });

  describe('weather picker keyboard', () => {
    const key = (target, name, init = {}) => {
      const event = new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
        ...init,
      });
      target.dispatchEvent(event);
      return event;
    };

    beforeEach(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<span id="current-weather-name"></span><div id="weather-entities-list"></div>'
      );
      state.setStates(
        Object.fromEntries(
          ['alpha', 'bravo', 'charlie'].map((id) => [
            `weather.${id}`,
            { entity_id: `weather.${id}`, state: 'sunny', attributes: { friendly_name: id } },
          ])
        )
      );
      state.CONFIG.selectedWeatherEntity = 'weather.bravo';
      ui.populateWeatherEntitiesList();
    });

    const options = () => [...document.querySelectorAll('#weather-entities-list [role="option"]')];

    it('is one Tab stop, on the selected option', () => {
      expect(options().map((option) => option.tabIndex)).toEqual([-1, 0, -1]);
    });

    it('falls back to the first option when none is selected', () => {
      state.CONFIG.selectedWeatherEntity = null;
      ui.populateWeatherEntitiesList();
      expect(options().map((option) => option.tabIndex)).toEqual([0, -1, -1]);
    });

    it('offers Clear only while a weather entity is picked', () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="clear-weather">Clear</button>');
      const clear = document.getElementById('clear-weather');
      ui.populateWeatherEntitiesList();
      expect(clear.getAttribute('aria-disabled')).toBe('false');

      state.CONFIG.selectedWeatherEntity = null;
      ui.populateWeatherEntitiesList();
      expect(clear.getAttribute('aria-disabled')).toBe('true');

      // A pick that is no longer in Home Assistant is still stored, so there is something to clear.
      state.CONFIG.selectedWeatherEntity = 'weather.gone';
      ui.populateWeatherEntitiesList();
      expect(clear.getAttribute('aria-disabled')).toBe('false');
    });

    it('moves between options with the arrows, Home and End, and carries the Tab stop along', () => {
      options()[1].focus();
      expect(key(options()[1], 'ArrowDown').defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(options()[2]);
      expect(options().map((option) => option.tabIndex)).toEqual([-1, -1, 0]);

      key(options()[2], 'ArrowDown');
      expect(document.activeElement).toBe(options()[0]);
      key(options()[0], 'End');
      expect(document.activeElement).toBe(options()[2]);
      key(options()[2], 'Home');
      expect(document.activeElement).toBe(options()[0]);
      key(options()[0], 'ArrowUp');
      expect(document.activeElement).toBe(options()[2]);
    });

    it('leaves modified arrows, Tab and letters to the browser', () => {
      options()[1].focus();
      expect(key(options()[1], 'ArrowDown', { altKey: true }).defaultPrevented).toBe(false);
      expect(key(options()[1], 'Tab').defaultPrevented).toBe(false);
      expect(key(options()[1], 'a').defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(options()[1]);
    });

    it('keeps focus on the same option when picking it rebuilds the list', async () => {
      options()[2].focus();
      key(options()[2], 'Enter');
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(options()).toHaveLength(3);
      expect(document.activeElement).toBe(options()[2]);
      expect(options()[2].tabIndex).toBe(0);
    });
  });

  describe('selectWeatherEntity', () => {
    it('sends a narrow patch and applies the authoritative config response', async () => {
      const before = JSON.parse(JSON.stringify(state.CONFIG));
      let authoritative = {
        ...before,
        selectedWeatherEntity: 'weather.home',
        opacity: 0.73,
        profileSync: {
          ...before.profileSync,
          lastSyncStatus: 'success',
        },
      };
      mockElectronAPI.updateConfig.mockImplementation((patch) => {
        authoritative = {
          ...authoritative,
          ...patch,
        };
        return Promise.resolve(authoritative);
      });

      await ui.selectWeatherEntity('weather.home');

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith({
        selectedWeatherEntity: 'weather.home',
      });
      expect(state.CONFIG.selectedWeatherEntity).toBe('weather.home');
      expect(state.CONFIG.opacity).toBe(0.73);
      expect(state.CONFIG.profileSync.lastSyncStatus).toBe('success');
    });

    it('applies authoritative recovery and reports a rejected selection without success', async () => {
      const before = {
        ...JSON.parse(JSON.stringify(state.CONFIG)),
        selectedWeatherEntity: 'weather.prior',
        customTabs: [{ id: 'default', name: 'All', entityIds: [] }],
        activeTabId: 'default',
        favoriteEntities: [],
      };
      state.setConfig(before);
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { friendly_name: 'Home Weather' },
        },
        'weather.authoritative': {
          entity_id: 'weather.authoritative',
          state: 'rainy',
          attributes: {
            friendly_name: 'Authoritative Weather',
            temperature: 8,
            humidity: 92,
          },
        },
      });
      mockElectronAPI.updateConfig.mockResolvedValueOnce({
        success: false,
        error: 'disk full',
        config: {
          ...before,
          selectedWeatherEntity: 'weather.authoritative',
          opacity: 0.68,
        },
      });
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        await ui.selectWeatherEntity('weather.home');
      } finally {
        consoleError.mockRestore();
      }

      expect(mockElectronAPI.updateConfig).toHaveBeenCalledWith({
        selectedWeatherEntity: 'weather.home',
      });
      expect(state.CONFIG.selectedWeatherEntity).toBe('weather.authoritative');
      expect(state.CONFIG.opacity).toBe(0.68);
      expect(document.getElementById('weather-condition').textContent).toBe('Rainy');
      expect(dialogs.showToast).toHaveBeenCalledWith(
        'Failed to save weather entity selection',
        'error',
        3000
      );
      expect(dialogs.showToast.mock.calls.some((call) => call[1] === 'success')).toBe(false);
    });

    it('should show success toast when entity exists', async () => {
      // Entity must exist in STATES for toast to show
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { friendly_name: 'Home Weather' },
        },
      });

      await ui.selectWeatherEntity('weather.home');

      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Home Weather'),
        'success',
        2000
      );
    });
  });

  describe('updateWeatherFromHA', () => {
    beforeEach(() => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            friendly_name: 'Home Weather',
            temperature: 22,
            humidity: 65,
            wind_speed: 5.5,
            wind_speed_unit: 'm/s',
          },
        },
      });
    });

    it('should update temperature display', () => {
      ui.updateWeatherFromHA();

      const tempEl = document.getElementById('weather-temp');
      expect(tempEl.textContent).toContain('22');
    });

    it('should update condition display', () => {
      ui.updateWeatherFromHA();

      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Sunny');
    });

    it('should update humidity display', () => {
      ui.updateWeatherFromHA();

      const humidityEl = document.getElementById('weather-humidity');
      expect(humidityEl.textContent).toBe('65%');
    });

    it('should convert wind speed from m/s to km/h when no entity unit', () => {
      // Remove wind_speed_unit from entity to trigger conversion
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            friendly_name: 'Home Weather',
            temperature: 22,
            humidity: 65,
            wind_speed: 5.5,
            // No wind_speed_unit - will use UNIT_SYSTEM and convert
          },
        },
      });

      // Set UNIT_SYSTEM to metric (default)
      state.setUnitSystem({ wind_speed: 'm/s' });

      ui.updateWeatherFromHA();

      const windEl = document.getElementById('weather-wind');
      // 5.5 m/s * 3.6 = 19.8, rounded = 20
      expect(windEl.textContent).toContain('20');
      expect(windEl.textContent).toContain('km/h');
    });

    it('should use entity wind_speed_unit when available', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            temperature: 22,
            humidity: 65,
            wind_speed: 10,
            wind_speed_unit: 'mph',
          },
        },
      });

      ui.updateWeatherFromHA();

      const windEl = document.getElementById('weather-wind');
      expect(windEl.textContent).toContain('10');
      expect(windEl.textContent).toContain('mph');
    });

    it('does not convert a global km/h value a second time', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: {
            temperature: 22,
            humidity: 65,
            wind_speed: 20,
          },
        },
      });
      state.setUnitSystem({ wind_speed: 'km/h' });

      ui.updateWeatherFromHA();

      expect(document.getElementById('weather-wind').textContent).toBe('20\u00a0km/h');
    });

    it('should set sunny icon for clear/sunny conditions', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
      });

      ui.updateWeatherFromHA();

      const iconEl = document.getElementById('weather-icon');
      expect(iconEl.dataset.weatherCondition).toBe('sunny');
    });

    it('should set rainy icon for rainy/pouring conditions', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'rainy',
          attributes: { temperature: 18, humidity: 85, wind_speed: 8 },
        },
      });

      ui.updateWeatherFromHA();

      const iconEl = document.getElementById('weather-icon');
      expect(iconEl.dataset.weatherCondition).toBe('rainy');
    });

    it('should set snowy icon for snowy conditions', () => {
      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'snowy',
          attributes: { temperature: -2, humidity: 75, wind_speed: 10 },
        },
      });

      ui.updateWeatherFromHA();

      const iconEl = document.getElementById('weather-icon');
      expect(iconEl.dataset.weatherCondition).toBe('snowy');
    });

    it('should use selected weather entity when configured', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = 'weather.home';
      state.setConfig(config);

      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
        'weather.forecast': {
          entity_id: 'weather.forecast',
          state: 'cloudy',
          attributes: { temperature: 18, humidity: 70, wind_speed: 3 },
        },
      });

      ui.updateWeatherFromHA();

      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Sunny');
    });

    it('should fallback to alphabetically first weather entity', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = null;
      state.setConfig(config);

      state.setStates({
        'weather.forecast': {
          entity_id: 'weather.forecast',
          state: 'cloudy',
          attributes: { temperature: 18, humidity: 70, wind_speed: 3 },
        },
        'weather.home': {
          entity_id: 'weather.home',
          state: 'sunny',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
      });

      ui.updateWeatherFromHA();

      // Should use weather.forecast (alphabetically first)
      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Cloudy');
    });

    it('falls back to an available weather entity when the saved source is unavailable', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = 'weather.home';
      state.setConfig(config);

      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'unavailable',
          attributes: { temperature: 22, humidity: 65, wind_speed: 5 },
        },
        'weather.forecast': {
          entity_id: 'weather.forecast',
          state: 'cloudy',
          attributes: { temperature: 18, humidity: 70, wind_speed: 3 },
        },
      });

      ui.updateWeatherFromHA();

      expect(document.getElementById('weather-condition').textContent).toBe('Cloudy');
    });

    it('keeps weather visibility target aligned with displayed fallback entity', () => {
      const config = state.CONFIG;
      config.selectedWeatherEntity = null;
      config.primaryCards = ['weather', 'time'];
      state.setConfig(config);

      // Insert weather entities in reverse display-name order.
      state.setStates({
        'weather.zeta': {
          entity_id: 'weather.zeta',
          state: 'sunny',
          attributes: {
            friendly_name: 'Zeta Weather',
            temperature: 28,
            humidity: 45,
            wind_speed: 2,
          },
        },
        'weather.alpha': {
          entity_id: 'weather.alpha',
          state: 'cloudy',
          attributes: {
            friendly_name: 'Alpha Weather',
            temperature: 19,
            humidity: 60,
            wind_speed: 4,
          },
        },
      });

      ui.renderActiveTab();

      const conditionEl = document.getElementById('weather-condition');
      expect(conditionEl.textContent).toBe('Cloudy');
      expect(ui.isEntityVisible('weather.alpha')).toBe(true);
      expect(ui.isEntityVisible('weather.zeta')).toBe(false);
    });

    it('uses the chosen 24-hour time and numeric date formats for the primary time card', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-15T20:05:00'));
      const config = state.CONFIG;
      config.ui = {
        ...(config.ui || {}),
        use24HourClock: false,
        timeFormat: '24-hour',
        dateFormat: 'numeric',
      };
      state.setConfig(config);

      ui.updateTimeDisplay();

      expect(document.getElementById('current-time').textContent).toBe('20:05');
      expect(document.getElementById('current-date').textContent).toBe(
        new Date('2025-01-15T20:05:00').toLocaleDateString('en', {
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
        })
      );
      jest.useRealTimers();
    });

    it('uses an explicit 12-hour format instead of the system hour cycle', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-15T20:05:00'));
      const config = state.CONFIG;
      config.ui = { ...(config.ui || {}), timeFormat: '12-hour' };
      state.setConfig(config);

      ui.updateTimeDisplay();

      expect(document.getElementById('current-time').textContent).toBe(
        // A 12-hour clock has no leading zero ("8:05 PM"), like every other time label.
        new Date('2025-01-15T20:05:00').toLocaleTimeString('en', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        })
      );
      jest.useRealTimers();
    });

    it('keeps the leading zero on a 24-hour clock', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-15T07:05:00'));
      const config = state.CONFIG;
      config.ui = { ...(config.ui || {}), timeFormat: '24-hour' };
      state.setConfig(config);

      ui.updateTimeDisplay();

      expect(document.getElementById('current-time').textContent).toBe('07:05');
      jest.useRealTimers();
    });

    it('should handle missing weather entity gracefully', () => {
      state.setStates({});

      expect(() => {
        ui.updateWeatherFromHA();
      }).not.toThrow();
    });
  });

  describe('updateMediaSeekBar', () => {
    const createMediaEntityFromFixture = (attributeOverrides = {}, options = {}) => {
      const fallbackEntityId = sampleConfig.primaryMediaPlayer || 'media_player.spotify';
      const selectedEntityId = options.entity_id || options.entityId || fallbackEntityId;
      const baseEntity =
        sampleStates[selectedEntityId] ||
        sampleStates[fallbackEntityId] ||
        sampleStates['media_player.spotify'];
      const baseAttributes = { ...(baseEntity.attributes || {}) };

      // Keep edge-case expectations deterministic by avoiding elapsed-time adjustment.
      delete baseAttributes.media_position_updated_at;

      return {
        ...baseEntity,
        entity_id: options.entity_id || options.entityId || baseEntity.entity_id,
        state: options.state || 'paused',
        attributes: options.withoutAttributes
          ? undefined
          : {
              ...baseAttributes,
              ...attributeOverrides,
            },
      };
    };

    it('should calculate progress percentage', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 120,
          media_duration: 300,
        },
      };

      ui.updateMediaSeekBar(entity);

      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(seekFill.style.width).toBe('40%'); // 120/300 = 0.4
    });

    it('should format current time as mm:ss', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 125,
          media_duration: 300,
        },
      };

      ui.updateMediaSeekBar(entity);

      const currentTime = document.getElementById('media-tile-time-current');
      expect(currentTime.textContent).toBe('2:05');
    });

    it('should format total time as mm:ss', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 60,
          media_duration: 245,
        },
      };

      ui.updateMediaSeekBar(entity);

      const totalTime = document.getElementById('media-tile-time-total');
      expect(totalTime.textContent).toBe('4:05');
    });

    it('should handle missing duration gracefully', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 60,
        },
      };

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();

      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(seekFill.style.width).toBe('0%');
    });

    it('should handle NaN values gracefully', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: 'invalid',
          media_duration: 'invalid',
        },
      };

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();
    });

    /**
     * Ensures missing timeline values fall back to a 0:00 position, no total and 0% seek width.
     */
    it.each([
      ['null', null, null],
      ['undefined', undefined, undefined],
      ['empty string', '', ''],
    ])(
      'should fallback to zeroed timeline when position/duration are %s',
      (_label, mediaPosition, mediaDuration) => {
        const entity = createMediaEntityFromFixture(
          {
            media_position: mediaPosition,
            media_duration: mediaDuration,
          },
          {
            entity_id: 'media_player.spotify',
            state: 'playing',
          }
        );

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const totalTime = document.getElementById('media-tile-time-total');
        const seekFill = document.getElementById('media-tile-seek-fill');

        expect(currentTime.textContent).toBe('0:00');
        expect(totalTime.textContent).toBe('--:--');
        expect(seekFill.style.width).toBe('0%');
      }
    );

    it.each([
      ['null', null],
      ['undefined', undefined],
      ['empty string', ''],
    ])('should handle %s media position/duration values from fixture entities', (_label, value) => {
      const entity = createMediaEntityFromFixture({
        media_position: value,
        media_duration: value,
      });

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();

      const currentTime = document.getElementById('media-tile-time-current');
      const totalTime = document.getElementById('media-tile-time-total');
      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(currentTime.textContent).toBe('0:00');
      expect(totalTime.textContent).toBe('--:--');
      expect(seekFill.style.width).toBe('0%');
    });

    it('should handle missing media attributes object from fixture entities', () => {
      const entity = createMediaEntityFromFixture({}, { withoutAttributes: true });

      expect(() => {
        ui.updateMediaSeekBar(entity);
      }).not.toThrow();

      const currentTime = document.getElementById('media-tile-time-current');
      const totalTime = document.getElementById('media-tile-time-total');
      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(currentTime.textContent).toBe('0:00');
      expect(totalTime.textContent).toBe('--:--');
      expect(seekFill.style.width).toBe('0%');
    });

    /**
     * Verifies parsed current time is preserved even when duration is unavailable.
     */
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['empty string', ''],
    ])(
      'should show parsed current time and zero total when duration is %s',
      (_label, mediaDuration) => {
        const entity = createMediaEntityFromFixture(
          {
            media_position: '65:30',
            media_duration: mediaDuration,
          },
          {
            entity_id: 'media_player.spotify',
            state: 'playing',
          }
        );

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const totalTime = document.getElementById('media-tile-time-total');
        const seekFill = document.getElementById('media-tile-seek-fill');

        expect(currentTime.textContent).toBe('1:05:30');
        expect(totalTime.textContent).toBe('--:--');
        expect(seekFill.style.width).toBe('0%');
      }
    );

    it('should keep advancing current time when duration is unavailable', () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
      try {
        const entity = {
          entity_id: 'media_player.spotify',
          state: 'playing',
          attributes: {
            media_position: 60,
            media_position_updated_at: '2023-11-14T22:13:10.000Z',
          },
        };

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const totalTime = document.getElementById('media-tile-time-total');
        const seekFill = document.getElementById('media-tile-seek-fill');
        expect(currentTime.textContent).toBe('1:10');
        expect(totalTime.textContent).toBe('--:--');
        expect(seekFill.style.width).toBe('0%');
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('should ignore future media_position_updated_at timestamps', () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
      try {
        const entity = {
          entity_id: 'media_player.spotify',
          state: 'playing',
          attributes: {
            media_position: 90,
            media_duration: 300,
            media_position_updated_at: '2023-11-14T22:13:30.000Z',
          },
        };

        ui.updateMediaSeekBar(entity);

        const currentTime = document.getElementById('media-tile-time-current');
        const seekFill = document.getElementById('media-tile-seek-fill');
        expect(currentTime.textContent).toBe('1:30');
        expect(parseFloat(seekFill.style.width)).toBeCloseTo(30, 5);
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('should parse time-formatted position and duration values', () => {
      const entity = {
        entity_id: 'media_player.spotify',
        state: 'playing',
        attributes: {
          media_position: '0:02:05',
          media_duration: '1:05:00',
        },
      };

      ui.updateMediaSeekBar(entity);

      const currentTime = document.getElementById('media-tile-time-current');
      const totalTime = document.getElementById('media-tile-time-total');
      const seekFill = document.getElementById('media-tile-seek-fill');
      expect(currentTime.textContent).toBe('2:05');
      expect(totalTime.textContent).toBe('1:05:00');
      expect(parseFloat(seekFill.style.width)).toBeCloseTo(3.205, 2);
    });
  });

  describe('media artwork proxy boundary', () => {
    it.each([
      [
        'Home Assistant relative artwork',
        '/api/media_player_proxy/media_player.spotify?token=abc123',
        '/api/media_player_proxy/media_player.spotify?token=abc123',
      ],
      [
        'external artwork',
        'https://cdn.example.test/album.jpg',
        'https://cdn.example.test/album.jpg',
      ],
    ])(
      'preserves %s as the protocol authentication boundary',
      (_label, artwork, expectedTarget) => {
        state.setStates({
          'media_player.spotify': {
            ...sampleStates['media_player.spotify'],
            attributes: {
              ...sampleStates['media_player.spotify'].attributes,
              entity_picture: artwork,
            },
          },
        });

        ui.updateMediaTile();

        const src = document.querySelector('#media-tile-artwork img')?.getAttribute('src');
        expect(src).toMatch(/^ha:\/\/media_artwork\//);
        const encodedTarget = src.slice('ha://media_artwork/'.length).split('?t=')[0];
        expect(Buffer.from(encodedTarget, 'base64').toString('utf8')).toBe(expectedTarget);
      }
    );
  });

  describe('updateWeatherEffects', () => {
    let mockWeatherEffects;

    beforeEach(() => {
      mockWeatherEffects = {
        setEffect: jest.fn(),
      };
      window.weatherEffects = mockWeatherEffects;
    });

    afterEach(() => {
      delete window.weatherEffects;
    });

    it('should set effect to null if disabled', () => {
      state.setConfig({
        ...sampleConfig,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: false,
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });

    it('should keep weather effects off when the setting is omitted', () => {
      const {
        weatherEffectsEnabled: _weatherEffectsEnabled,
        weatherOverride: _weatherOverride,
        ...uiConfigWithoutWeatherEffects
      } = sampleConfig.ui;
      state.setConfig({
        ...sampleConfig,
        ui: uiConfigWithoutWeatherEffects,
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });

    it('should use override if enabled and override is not auto', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'rainy',
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith('rainy');
    });

    it('should use HA state if override is auto', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        selectedWeatherEntity: 'weather.home',
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'auto',
        },
      });

      state.setStates({
        'weather.home': {
          entity_id: 'weather.home',
          state: 'pouring',
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith('rainy');
    });

    it('should map all Home Assistant weather states to correct effects', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        selectedWeatherEntity: 'weather.home',
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'auto',
        },
      });

      const mappings = [
        // The sun scene is a day sky: a clear night, an offline entity and a state nobody knows get
        // no effect, not a warm glow.
        { haState: 'clear-night', expected: null },
        { haState: 'sunny', expected: 'sunny' },
        { haState: 'stable', expected: 'sunny' },
        { haState: 'pouring', expected: 'rainy' },
        { haState: 'rainy', expected: 'rainy' },
        { haState: 'drizzle', expected: 'rainy' },
        { haState: 'snowy', expected: 'snowy' },
        { haState: 'snowy-rainy', expected: 'snowy' },
        { haState: 'hail', expected: 'snowy' },
        { haState: 'sleet', expected: 'snowy' },
        { haState: 'cloudy', expected: 'cloudy' },
        { haState: 'partlycloudy', expected: 'cloudy' },
        { haState: 'fog', expected: 'cloudy' },
        { haState: 'mist', expected: 'cloudy' },
        { haState: 'haze', expected: 'cloudy' },
        { haState: 'windy', expected: 'cloudy' },
        { haState: 'windy-variant', expected: 'cloudy' },
        { haState: 'exceptional', expected: 'cloudy' },
        { haState: 'lightning', expected: 'stormy' },
        { haState: 'lightning-rainy', expected: 'stormy' },
        { haState: 'unavailable', expected: null },
        { haState: 'unknown', expected: null },
        { haState: 'unknown-weird-state', expected: null },
      ];

      for (const { haState, expected } of mappings) {
        state.setStates({
          'weather.home': {
            entity_id: 'weather.home',
            state: haState,
          },
        });
        mockWeatherEffects.setEffect.mockClear();
        ui.updateWeatherEffects();
        expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(expected);
      }
    });

    it('should accept preview parameters overriding config values', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: false,
        },
      });

      ui.updateWeatherEffects(true, 'stormy');
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith('stormy');
    });

    it('should keep weather effects off when frosted glass is disabled', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: false,
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'rainy',
        },
      });

      ui.updateWeatherEffects();
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });

    it('should keep weather effects off where the window cannot draw frosted glass', () => {
      state.setConfig({
        ...sampleConfig,
        frostedGlass: true,
        desktopCapabilities: { nativeGlassSupported: false },
        ui: {
          ...sampleConfig.ui,
          weatherEffectsEnabled: true,
          weatherOverride: 'rainy',
        },
      });
      uiUtils.isFrostedGlassAvailable.mockReturnValueOnce(false);

      ui.updateWeatherEffects();

      expect(uiUtils.isFrostedGlassAvailable).toHaveBeenCalledWith(state.CONFIG);
      expect(mockWeatherEffects.setEffect).toHaveBeenCalledWith(null);
    });
  });
});
