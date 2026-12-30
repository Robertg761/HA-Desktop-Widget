const {
  mockElectronAPI,
  mockCallService,
  resizeObservers,
  reportResize,
  ui,
  state,
  dialogs,
  camera,
  sampleStates,
  sampleServices,
} = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  describe('renderActiveTab', () => {
    const setDesktopPinViewport = (width, height) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    };

    const flushDesktopPinSceneMinSync = async () => {
      await Promise.resolve();
      jest.advanceTimersByTime(20);
      await Promise.resolve();
      jest.advanceTimersByTime(20);
      await Promise.resolve();
    };

    it('keeps Focus Main available while waiting for the first live update', () => {
      ui.renderDesktopPinnedTile('light.bedroom', null, { hasSnapshot: false });

      const emptyState = document.getElementById('desktop-pin-empty');
      const content = document.getElementById('desktop-pin-content');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('waiting');
      expect(emptyState?.classList.contains('hidden')).toBe(false);
      expect(content?.classList.contains('hidden')).toBe(true);
      expect(content?.getAttribute('aria-hidden')).toBe('true');
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe(
        'Waiting for first live update'
      );
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it('removes Focus Main for a live pinned entity', () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
            brightness: 180,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const emptyState = document.getElementById('desktop-pin-empty');
      const content = document.getElementById('desktop-pin-content');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.classList.contains('hidden')).toBe(true);
      expect(content?.classList.contains('hidden')).toBe(false);
      expect(content?.getAttribute('aria-hidden')).toBe(null);
      expect(
        document.querySelector('#desktop-pin-content .desktop-pin-light-control')
      ).toBeTruthy();
      expect(focusActions?.classList.contains('hidden')).toBe(true);
      expect(focusBtn?.disabled).toBe(true);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('true');
    });

    it('shows the missing-entity fallback after a snapshot with the right copy', () => {
      ui.renderDesktopPinnedTile('light.bedroom', null, { hasSnapshot: true });

      const emptyState = document.getElementById('desktop-pin-empty');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('missing');
      expect(document.getElementById('desktop-pin-empty-kicker')?.textContent).toBe(
        'Missing entity'
      );
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe(
        'Pinned entity not found'
      );
      expect(document.getElementById('desktop-pin-empty-copy')?.textContent).toBe(
        'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
      );
      // Small pins clamp the copy, so the full text stays available on hover.
      expect(document.getElementById('desktop-pin-empty-copy')?.title).toBe(
        'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
      );
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it('shows the unavailable fallback with the same focus behavior as other non-live states', () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'unavailable',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom'], {
        hasSnapshot: true,
      });

      const emptyState = document.getElementById('desktop-pin-empty');
      const content = document.getElementById('desktop-pin-content');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('unavailable');
      expect(content?.classList.contains('hidden')).toBe(true);
      expect(document.getElementById('desktop-pin-empty-kicker')?.textContent).toBe('Unavailable');
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe('Bedroom Light');
      expect(document.getElementById('desktop-pin-empty-copy')?.textContent).toBe(
        "Home Assistant can't reach it right now."
      );
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it.each([
      ['waiting', null, { hasSnapshot: false }],
      ['missing', null, { hasSnapshot: true }],
      [
        'unavailable',
        {
          ...sampleStates['light.bedroom'],
          state: 'unavailable',
        },
        { hasSnapshot: true },
      ],
    ])(
      'removes live content from layout for the %s fallback at minimum tile bounds',
      (expectedState, entity, options) => {
        setDesktopPinViewport(140, 110);

        ui.renderDesktopPinnedTile('light.bedroom', entity, options);

        const content = document.getElementById('desktop-pin-content');
        const emptyState = document.getElementById('desktop-pin-empty');
        const contentStyles = window.getComputedStyle(content);
        const emptyStyles = window.getComputedStyle(emptyState);

        expect(emptyState?.dataset.state).toBe(expectedState);
        expect(content?.classList.contains('hidden')).toBe(true);
        expect(content?.getAttribute('aria-hidden')).toBe('true');
        expect(contentStyles.display).toBe('none');
        expect(emptyStyles.flexGrow).toBe('1');
        expect(emptyStyles.minHeight).toMatch(/^0(?:px)?$/);
      }
    );

    it('restores live content to layout again when real data returns at minimum tile bounds', () => {
      setDesktopPinViewport(140, 110);

      ui.renderDesktopPinnedTile('light.bedroom', null, { hasSnapshot: false });

      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
            brightness: 160,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const content = document.getElementById('desktop-pin-content');
      const emptyState = document.getElementById('desktop-pin-empty');

      expect(content?.classList.contains('hidden')).toBe(false);
      expect(content?.hasAttribute('aria-hidden')).toBe(false);
      expect(window.getComputedStyle(content).display).toBe('flex');
      expect(emptyState?.classList.contains('hidden')).toBe(true);
      expect(
        document.querySelector('#desktop-pin-content .desktop-pin-light-control')
      ).toBeTruthy();
    });

    it('shows a disconnected fallback when a connection issue is present', () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom'], {
        hasSnapshot: true,
        connectionIssue:
          'Unable to reach Home Assistant. Check your network or Home Assistant URL.',
      });

      const content = document.getElementById('desktop-pin-content');
      const emptyState = document.getElementById('desktop-pin-empty');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(emptyState?.dataset.state).toBe('disconnected');
      expect(emptyState?.classList.contains('hidden')).toBe(false);
      expect(content?.classList.contains('hidden')).toBe(true);
      expect(content?.getAttribute('aria-hidden')).toBe('true');
      expect(document.getElementById('desktop-pin-empty-title')?.textContent).toBe(
        'Home Assistant unavailable'
      );
      expect(document.getElementById('desktop-pin-empty-copy')?.textContent).toBe(
        'Unable to reach Home Assistant. Check your network or Home Assistant URL.'
      );
      expect(content?.childElementCount).toBe(0);
      expect(focusActions?.classList.contains('hidden')).toBe(false);
      expect(focusBtn?.disabled).toBe(false);
      expect(focusBtn?.getAttribute('aria-disabled')).toBe('false');
    });

    it('translates every fallback state of a desktop pin', () => {
      const i18n = require('../../src/i18n.js');
      const keys = [
        'Pin setup',
        'No entity selected',
        'Choose an entity in the main widget and pin it again.',
        'Connection issue',
        'Home Assistant unavailable',
        'Unsupported',
        'Desktop pin not supported yet',
        'The “{{domain}}” domain does not have a desktop-pin profile yet.',
        'Missing entity',
        'Pinned entity not found',
        'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.',
        'Connecting',
        'Waiting for first live update',
        'Waiting for live Home Assistant data...',
        'Unavailable',
        "Home Assistant can't reach it right now.",
      ];
      const text = (part) => document.getElementById(`desktop-pin-empty-${part}`)?.textContent;
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'unavailable',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });
      i18n.setLocaleBootstrap({
        messages: Object.fromEntries(keys.map((key) => [key, `[xx] ${key}`])),
      });

      try {
        ui.renderDesktopPinnedTile('', null);
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Pin setup',
          '[xx] No entity selected',
          '[xx] Choose an entity in the main widget and pin it again.',
        ]);

        ui.renderDesktopPinnedTile('light.bedroom', null, { connectionIssue: 'Offline' });
        expect([text('kicker'), text('title')]).toEqual([
          '[xx] Connection issue',
          '[xx] Home Assistant unavailable',
        ]);

        ui.renderDesktopPinnedTile('update.core', null, { hasSnapshot: true });
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Unsupported',
          '[xx] Desktop pin not supported yet',
          '[xx] The “update” domain does not have a desktop-pin profile yet.',
        ]);

        ui.renderDesktopPinnedTile('light.missing', null, { hasSnapshot: true });
        expect([text('kicker'), text('title')]).toEqual([
          '[xx] Missing entity',
          '[xx] Pinned entity not found',
        ]);
        expect(text('copy')).toMatch(/^\[xx\] This tile could not find its entity/);

        ui.renderDesktopPinnedTile('light.missing', null);
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Connecting',
          '[xx] Waiting for first live update',
          '[xx] Waiting for live Home Assistant data...',
        ]);

        ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom'], {
          hasSnapshot: true,
        });
        expect([text('kicker'), text('title'), text('copy')]).toEqual([
          '[xx] Unavailable',
          // The kicker already says "Unavailable", so the title is just the entity's name.
          'Bedroom Light',
          "[xx] Home Assistant can't reach it right now.",
        ]);
      } finally {
        i18n.setLocaleBootstrap({ messages: {} });
      }
    });

    it('keeps dense tiles in compact mode when only one axis clears the old promotion threshold', () => {
      setDesktopPinViewport(260, 148);
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('compact');
    });

    it('allows wide media tiles to promote once width clears the media override floor', () => {
      setDesktopPinViewport(260, 148);
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('balanced');
    });

    it('keeps the default wide media pin in roomy mode without promoting shallow dense tiles the same way', () => {
      setDesktopPinViewport(328, 156);
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('roomy');
    });

    it('labels sensor-backed timer pins without surfacing the raw timestamp state', () => {
      const finishesAt = new Date(Date.now() + 60000).toISOString();
      state.setStates({
        'sensor.kitchen_timer': {
          entity_id: 'sensor.kitchen_timer',
          state: finishesAt,
          attributes: {
            friendly_name: 'Kitchen Timer',
          },
        },
      });

      ui.renderDesktopPinnedTile('sensor.kitchen_timer', state.STATES['sensor.kitchen_timer']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-timer-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-timer-name')?.textContent).toBe('Kitchen Timer');
      expect(control.textContent).not.toContain(finishesAt);
      expect(control.title).toBe('Kitchen Timer · Timer');
      // A running timer speaks for itself: pulse dot on, status badge off.
      expect(control.querySelector('.desktop-pin-timer-pulse')?.classList.contains('hidden')).toBe(
        false
      );
      expect(control.querySelector('.desktop-pin-timer-badge')?.classList.contains('hidden')).toBe(
        true
      );
      expect(control.querySelector('.desktop-pin-timer-endsat')?.textContent).toMatch(/^Ends /);
      // No total duration is known, so there is nothing honest to fill a bar with.
      expect(
        control.querySelector('.desktop-pin-timer-progress')?.classList.contains('hidden')
      ).toBe(true);
    });

    it('badges a pinned timer that is not running instead of pulsing it', () => {
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'paused',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '00:02:30',
          },
        },
      });

      ui.renderDesktopPinnedTile('timer.kitchen', state.STATES['timer.kitchen']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-timer-control');
      const badge = control?.querySelector('.desktop-pin-timer-badge');
      expect(badge?.textContent).toBe('Paused');
      expect(badge?.classList.contains('hidden')).toBe(false);
      // The badge says paused, so the readout stays a plain countdown.
      expect(control?.querySelector('.desktop-pin-timer-readout')?.textContent).toBe('2:30');
      expect(control?.querySelector('.desktop-pin-timer-pulse')?.classList.contains('hidden')).toBe(
        true
      );
      expect(
        control?.querySelector('.desktop-pin-timer-endsat')?.classList.contains('hidden')
      ).toBe(true);
    });

    it('warms a pinned timer up in its final minute', () => {
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            finishes_at: new Date(Date.now() + 45000).toISOString(),
          },
        },
      });

      ui.renderDesktopPinnedTile('timer.kitchen', state.STATES['timer.kitchen']);

      expect(
        document.querySelector('#desktop-pin-content .desktop-pin-timer-control')?.dataset.urgent
      ).toBe('true');
    });

    it('shows how much of a pinned timer is left when the duration is known', () => {
      state.setStates({
        'timer.kitchen': {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            duration: '0:10:00',
            finishes_at: new Date(Date.now() + 300000).toISOString(),
          },
        },
      });

      ui.renderDesktopPinnedTile('timer.kitchen', state.STATES['timer.kitchen']);

      const progress = document.querySelector('#desktop-pin-content .desktop-pin-timer-progress');
      expect(progress?.classList.contains('hidden')).toBe(false);
      expect(progress?.querySelector('.desktop-pin-timer-progress-fill')?.style.width).toBe('50%');
    });

    it('keeps a pinned timer counting down between entity updates', () => {
      const now = Date.now();
      jest.useFakeTimers({ now });

      try {
        state.setStates({
          'sensor.kitchen_timer': {
            entity_id: 'sensor.kitchen_timer',
            state: new Date(now + 120000).toISOString(),
            attributes: {
              friendly_name: 'Kitchen Timer',
            },
          },
        });

        ui.renderDesktopPinnedTile('sensor.kitchen_timer', state.STATES['sensor.kitchen_timer']);

        const readValue = () =>
          document.querySelector('#desktop-pin-content .desktop-pin-timer-readout')?.textContent;
        expect(readValue()).toBe('2:00');

        expect(ui.getDesktopPinTickTargets('sensor.kitchen_timer')).toMatchObject({
          hasVisibleTimers: true,
          hasLiveDisplays: true,
        });

        jest.advanceTimersByTime(35000);
        ui.updateDesktopPinLiveDisplays();

        expect(readValue()).toBe('1:25');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not ask a static pinned tile to tick', () => {
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: { friendly_name: 'Bedroom Light' },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      expect(ui.getDesktopPinTickTargets('light.bedroom')).toMatchObject({
        hasVisibleTimers: false,
        mediaEntity: null,
        hasLiveDisplays: false,
      });
    });

    it('does not render desktop-pin controls that entities do not advertise', () => {
      const light = {
        entity_id: 'light.on_off_only',
        state: 'on',
        attributes: { friendly_name: 'On/off Light', supported_color_modes: ['onoff'] },
      };
      state.setStates({ [light.entity_id]: light });
      ui.renderDesktopPinnedTile(light.entity_id, light);
      expect(document.querySelector('.desktop-pin-light-power')).toBeTruthy();
      expect(document.querySelector('.desktop-pin-light-slider')).toBeNull();
      expect(document.querySelector('.desktop-pin-light-preset')).toBeNull();

      const climate = {
        entity_id: 'climate.read_only',
        state: 'heat',
        attributes: {
          friendly_name: 'Read-only Climate',
          current_temperature: 21,
          temperature: null,
          min_temp: 7,
          max_temp: 35,
        },
      };
      state.setStates({ [climate.entity_id]: climate });
      ui.renderDesktopPinnedTile(climate.entity_id, climate);
      expect(document.querySelector('.desktop-pin-climate-slider')).toBeNull();
      expect(document.querySelector('.desktop-pin-climate-mode')).toBeNull();
      expect(document.querySelector('.desktop-pin-climate-target-value')?.textContent).toBe('--');

      const cover = {
        entity_id: 'cover.read_only_position',
        state: 'open',
        attributes: {
          friendly_name: 'Read-only Position Cover',
          current_position: 55,
          supported_features: 0,
        },
      };
      state.setStates({ [cover.entity_id]: cover });
      ui.renderDesktopPinnedTile(cover.entity_id, cover);
      expect(document.querySelector('.desktop-pin-cover-slider')).toBeNull();
      expect(document.querySelector('.desktop-pin-cover-action')).toBeNull();

      const media = {
        entity_id: 'media_player.status_only',
        state: 'playing',
        attributes: { friendly_name: 'Status-only Player', supported_features: 0 },
      };
      state.setStates({ [media.entity_id]: media });
      ui.renderDesktopPinnedTile(media.entity_id, media);
      expect(document.querySelector('.desktop-pin-media-action')).toBeNull();
    });

    it('renders compact desktop light controls with inline presets', async () => {
      jest.useFakeTimers();

      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
            brightness: 128,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-light-slider')).toBeTruthy();
      expect(control.querySelector('.desktop-pin-light-preset[data-brightness="75"]')).toBeTruthy();

      control.querySelector('.desktop-pin-light-preset[data-brightness="75"]').click();
      jest.advanceTimersByTime(120);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.bedroom',
        brightness_pct: 75,
      });

      jest.useRealTimers();
    });

    it('keeps desktop light slider value stable during rerenders while dragging', () => {
      state.setStates({
        'light.bedroom': {
          entity_id: 'light.bedroom',
          state: 'on',
          attributes: {
            friendly_name: 'Bedroom Light',
            brightness: 128,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.bedroom', state.STATES['light.bedroom']);

      const slider = document.querySelector('#desktop-pin-content .desktop-pin-light-slider');
      expect(slider).toBeTruthy();

      slider.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      slider.value = '82';
      slider.dispatchEvent(new Event('input', { bubbles: true }));

      ui.renderDesktopPinnedTile('light.bedroom', {
        entity_id: 'light.bedroom',
        state: 'on',
        attributes: {
          friendly_name: 'Bedroom Light',
          brightness: 128,
        },
      });

      const rerenderedSlider = document.querySelector(
        '#desktop-pin-content .desktop-pin-light-slider'
      );
      expect(rerenderedSlider.value).toBe('82');
    });

    it('toggles desktop light tiles when clicking the non-control surface', () => {
      state.setStates({
        'light.living_room': {
          entity_id: 'light.living_room',
          state: 'on',
          attributes: {
            friendly_name: 'Living Room Light',
            brightness: 140,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.living_room', state.STATES['light.living_room']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      const name = control?.querySelector('.desktop-pin-light-name');

      expect(control).toBeTruthy();
      expect(name).toBeTruthy();

      name.click();

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.living_room',
      });
    });

    it('keeps desktop pin optimistic light toggles in place without dropping focus', async () => {
      state.setStates({
        'light.office': {
          entity_id: 'light.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Light',
            brightness: 180,
          },
        },
      });

      ui.renderDesktopPinnedTile('light.office', state.STATES['light.office'], {
        hasSnapshot: true,
      });

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-light-control'
      );
      const originalPowerButton = originalControl?.querySelector('.desktop-pin-light-power');

      expect(originalControl).toBeTruthy();
      expect(originalPowerButton).toBeTruthy();

      originalPowerButton.focus();
      expect(document.activeElement).toBe(originalPowerButton);

      originalPowerButton.click();
      await Promise.resolve();

      const updatedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-light-control'
      );
      const updatedPowerButton = updatedControl?.querySelector('.desktop-pin-light-power');

      expect(updatedControl).toBe(originalControl);
      expect(updatedPowerButton).toBe(originalPowerButton);
      expect(document.activeElement).toBe(updatedPowerButton);
      expect(updatedControl?.dataset.state).toBe('off');
      // An icon button: its label and tooltip name the state, and it is not also "pressed".
      expect(updatedPowerButton?.getAttribute('aria-label')).toBe('Off');
      expect(updatedPowerButton?.title).toBe('Off');
      expect(updatedPowerButton?.hasAttribute('aria-pressed')).toBe(false);
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.office',
      });
    });

    it('draws the light power button as an icon that names the state, with percent presets', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 204 },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      const power = control.querySelector('.desktop-pin-light-power');
      // The word stays as the button's name and tooltip, so it takes no room from the entity name.
      expect(power.textContent.trim()).toBe('');
      expect(power.querySelector('svg[data-icon="power"]')).toBeTruthy();
      expect(power.getAttribute('aria-label')).toBe('On');
      expect(power.title).toBe('On');
      expect(power.dataset.active).toBe('true');

      const presets = [...control.querySelectorAll('.desktop-pin-light-preset')];
      expect(presets.map((preset) => preset.textContent)).toEqual(['25%', '50%', '75%', '100%']);
      expect(presets.map((preset) => preset.getAttribute('aria-label'))).toEqual([
        '25% brightness',
        '50% brightness',
        '75% brightness',
        '100% brightness',
      ]);
      expect(control.querySelector('.desktop-pin-light-meter-value').textContent).toBe('80%');
    });

    it('shows an unlit lamp as 0% instead of repeating Off', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'off',
          attributes: {
            friendly_name: 'Desk lamp',
            brightness: null,
            supported_color_modes: ['brightness'],
          },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      expect(control.querySelector('.desktop-pin-light-meter-value').textContent).toBe('0%');
      expect(control.querySelector('.desktop-pin-light-power').getAttribute('aria-label')).toBe(
        'Off'
      );
      expect(control.dataset.state).toBe('off');
    });

    it('fills an on/off lamp pin with its state, since it has no brightness to show', () => {
      const porch = {
        entity_id: 'light.porch',
        state: 'on',
        attributes: { friendly_name: 'Porch light', supported_color_modes: ['onoff'] },
      };
      state.setStates({ [porch.entity_id]: porch });
      ui.renderDesktopPinnedTile(porch.entity_id, porch);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      // The body is not left empty: the state is its meter, and the caption under the name, which
      // the default pin hides, is not the only place it is written.
      expect(
        control.querySelector('.desktop-pin-light-state .desktop-pin-light-state-value')
          ?.textContent
      ).toBe('On');
      expect(control.querySelector('.desktop-pin-light-status')).toBeNull();

      const off = { ...porch, state: 'off' };
      state.setStates({ [porch.entity_id]: off });
      ui.renderDesktopPinnedTile(porch.entity_id, off);
      expect(document.querySelector('#desktop-pin-content .desktop-pin-light-control')).toBe(
        control
      );
      expect(control.querySelector('.desktop-pin-light-state-value').textContent).toBe('Off');
      expect(control.dataset.state).toBe('off');
    });

    it('says whether a dimmable lamp is on under its name, not the level its meter shows', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 204 },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');
      expect(control.querySelector('.desktop-pin-light-status').textContent).toBe('On');
      expect(control.querySelector('.desktop-pin-light-meter-value').textContent).toBe('80%');
      expect(control.querySelector('.desktop-pin-light-state')).toBeNull();
    });

    it('marks the preset chip that matches the lamp brightness and the fan speed', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 191 },
        },
        'fan.office': {
          entity_id: 'fan.office',
          state: 'on',
          attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
        },
      });
      const marked = (selector) =>
        [...document.querySelectorAll(selector)].map((chip) => [
          chip.textContent.trim(),
          chip.dataset.active,
          chip.getAttribute('aria-pressed'),
        ]);

      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);
      expect(marked('.desktop-pin-light-preset')).toEqual([
        ['25%', 'false', 'false'],
        ['50%', 'false', 'false'],
        ['75%', 'true', 'true'],
        ['100%', 'false', 'false'],
      ]);

      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);
      expect(marked('.desktop-pin-fan-preset')).toEqual([
        ['Off', 'false', 'false'],
        ['Mid', 'true', 'true'],
        ['High', 'false', 'false'],
      ]);

      // A fan that is off is at the Off chip, whatever speed it last ran at.
      state.setStates({
        'fan.office': {
          entity_id: 'fan.office',
          state: 'off',
          attributes: { friendly_name: 'Office fan', percentage: 0, supported_features: 1 },
        },
      });
      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);
      expect(marked('.desktop-pin-fan-preset').map(([label, active]) => [label, active])).toEqual([
        ['Off', 'true'],
        ['Mid', 'false'],
        ['High', 'false'],
      ]);
    });

    it('marks no speed on a fan that runs at a speed Home Assistant does not report', () => {
      // A fan running in a preset mode reports no percentage. It is on, so its level is not Off.
      const fan = {
        entity_id: 'fan.office',
        state: 'on',
        attributes: {
          friendly_name: 'Office fan',
          percentage: null,
          preset_mode: 'auto',
          supported_features: 1,
        },
      };
      state.setStates({ [fan.entity_id]: fan });
      ui.renderDesktopPinnedTile(fan.entity_id, fan);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      const chips = [...control.querySelectorAll('.desktop-pin-fan-preset')];
      expect(chips.map((chip) => chip.textContent.trim())).toEqual(['Off', 'Mid', 'High']);
      expect(chips.map((chip) => chip.dataset.active)).toEqual(['false', 'false', 'false']);
      expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual([
        'false',
        'false',
        'false',
      ]);
      expect(control.querySelector('.desktop-pin-fan-value').textContent).toBe('On');
    });

    it('does not switch a light off when the click lands beside the brightness track', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk lamp', brightness: 204 },
        },
      });
      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);
      const control = document.querySelector('#desktop-pin-content .desktop-pin-light-control');

      control.querySelector('.desktop-pin-light-brightness').click();
      control.querySelector('.desktop-pin-light-brightness-label').click();
      control.querySelector('.desktop-pin-light-presets').click();
      expect(mockCallService).not.toHaveBeenCalled();

      control.querySelector('.desktop-pin-light-glyph').click();
      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_off', {
        entity_id: 'light.desk',
      });
    });

    it('titles a pin with the entity name and keeps the title current', () => {
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Upstairs hallway ceiling light', brightness: 100 },
        },
        'sensor.office': {
          entity_id: 'sensor.office',
          state: '21.4',
          attributes: { friendly_name: 'Office temperature', unit_of_measurement: '°C' },
        },
      });

      ui.renderDesktopPinnedTile('light.desk', state.STATES['light.desk']);
      expect(document.querySelector('.desktop-pin-light-control').title).toBe(
        'Upstairs hallway ceiling light'
      );
      ui.renderDesktopPinnedTile('light.desk', {
        ...state.STATES['light.desk'],
        attributes: { friendly_name: 'Landing light', brightness: 100 },
      });
      expect(document.querySelector('.desktop-pin-light-control').title).toBe('Landing light');

      ui.renderDesktopPinnedTile('sensor.office', state.STATES['sensor.office']);
      expect(document.querySelector('.desktop-pin-sensor-control').title).toBe(
        'Office temperature'
      );
    });

    it('rounds a long sensor reading like its Quick Access tile', () => {
      const sensor = {
        entity_id: 'sensor.grid',
        state: '0.7160215353965759',
        attributes: {
          friendly_name: 'Grid power',
          unit_of_measurement: 'W',
          state_class: 'measurement',
        },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      ui.renderDesktopPinnedTile(sensor.entity_id, sensor);

      const value = document.querySelector('.desktop-pin-sensor-control .desktop-pin-panel-value');
      expect(value.textContent).toBe('0.72\u00a0W');
      expect(value.title).toBe('0.72\u00a0W');

      ui.renderDesktopPinnedTile(sensor.entity_id, { ...sensor, state: '1234.5678901' });
      expect(
        document.querySelector('.desktop-pin-sensor-control .desktop-pin-panel-value').textContent
      ).not.toContain('5678901');
    });

    it('captions a sensor pin with what it measures instead of the word Sensor', () => {
      const sensor = {
        entity_id: 'sensor.office',
        state: '21.4',
        attributes: {
          friendly_name: 'Office',
          unit_of_measurement: '°C',
          device_class: 'temperature',
        },
      };
      state.setStates({ [sensor.entity_id]: sensor });
      ui.renderDesktopPinnedTile(sensor.entity_id, sensor);
      const status = () =>
        document.querySelector('.desktop-pin-sensor-control .desktop-pin-panel-status');
      expect(status().textContent).toBe('Temperature');

      // A class without a caption keeps the domain name.
      ui.renderDesktopPinnedTile(sensor.entity_id, {
        ...sensor,
        attributes: { ...sensor.attributes, device_class: 'timestamp' },
      });
      expect(status().textContent).toBe('Sensor');
    });

    it('offers a docked vacuum Start when the pin window has no service list', () => {
      state.setServices({});
      state.setStates({ 'vacuum.roomba': sampleStates['vacuum.roomba'] });
      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba']);

      const buttons = () => [
        ...document.querySelectorAll('.desktop-pin-vacuum-control .desktop-pin-vacuum-action'),
      ];
      expect(buttons().map((button) => button.textContent.trim())).toEqual(['Start']);
      buttons()[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'start', {
        entity_id: 'vacuum.roomba',
      });

      state.setStates({
        'vacuum.roomba': { ...sampleStates['vacuum.roomba'], state: 'cleaning' },
      });
      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba']);
      expect(buttons().map((button) => button.textContent.trim())).toEqual(['Pause', 'Return']);
    });

    it('mounts a live pin and routes Expand to the full viewer', () => {
      const camera = require('../../src/camera.js');
      camera.openCamera.mockClear();
      state.setStates({ 'camera.front_door': sampleStates['camera.front_door'] });
      ui.renderDesktopPinnedTile('camera.front_door', state.STATES['camera.front_door']);

      const root = document.querySelector('.desktop-pin-camera-control');
      expect(root.querySelector('video').autoplay).toBe(true);
      expect(root.querySelectorAll('.camera-tile-preview-image')).toHaveLength(2);
      expect(root.querySelector('.desktop-pin-camera-mute').hidden).toBe(true);
      expect(camera.mountCameraPreview).toHaveBeenCalledWith(
        root,
        'camera.front_door',
        'live',
        undefined
      );
      root.querySelector('.desktop-pin-camera-reconnect').click();
      expect(camera.refreshCameraPreview).toHaveBeenCalledWith('camera.front_door', {
        force: true,
      });
      root.querySelector('[aria-label="Expand"]').click();

      expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
        'camera.front_door',
        'open-details'
      );
      expect(camera.openCamera).not.toHaveBeenCalled();
    });

    it('releases replaced previews, honors static mode and stops on disconnect', () => {
      const id = 'camera.front_door';
      const entity = sampleStates[id];
      state.setStates({ [id]: entity });
      state.CONFIG.quickAccessTileOptions = { [id]: { cameraPreviewRefresh: '10s' } };
      ui.renderDesktopPinnedTile(id, entity);
      const root = document.querySelector('.desktop-pin-camera-control');
      expect(camera.mountCameraPreview).toHaveBeenCalledWith(root, id, '10s', undefined);
      state.CONFIG.quickAccessTileOptions[id].cameraPreviewRefresh = 'off';
      camera.mountCameraPreview.mockClear();
      ui.renderDesktopPinnedTile(id, entity);
      expect(camera.disposeCameraPreview).toHaveBeenCalledWith(root);
      expect(document.querySelector('.desktop-pin-camera-control video')).toBeNull();
      expect(camera.mountCameraPreview).not.toHaveBeenCalled();
      state.CONFIG.quickAccessTileOptions[id].cameraPreviewRefresh = 'live';
      ui.renderDesktopPinnedTile(id, entity);
      const live = document.querySelector('.desktop-pin-camera-control');
      ui.renderDesktopPinnedTile(id, entity, { connectionIssue: 'Offline' });
      expect(camera.disposeCameraPreview).toHaveBeenCalledWith(live);
    });

    it('says what an idle media player is instead of calling it paused', () => {
      const player = {
        entity_id: 'media_player.hall',
        state: 'idle',
        attributes: { friendly_name: 'Hall speaker', supported_features: 16384 },
      };
      state.setStates({ [player.entity_id]: player });
      ui.renderDesktopPinnedTile(player.entity_id, player);

      const control = document.querySelector('.desktop-pin-media-control');
      expect(control.querySelector('.desktop-pin-panel-status').textContent).toBe('Idle');
      expect(control.querySelector('.desktop-pin-media-title').textContent).toBe('Nothing playing');

      ui.renderDesktopPinnedTile(player.entity_id, {
        ...player,
        state: 'paused',
        attributes: { ...player.attributes, media_title: 'Weightless' },
      });
      const paused = document.querySelector('.desktop-pin-media-control');
      expect(paused.querySelector('.desktop-pin-panel-status').textContent).toBe('Paused');
      expect(paused.querySelector('.desktop-pin-media-title').textContent).toBe('Weightless');
    });

    it('runs a scene pin from the keyboard', () => {
      state.setStates({
        'scene.movie': sampleStates['scene.movie'] || {
          entity_id: 'scene.movie',
          state: 'scening',
          attributes: { friendly_name: 'Movie time' },
        },
      });
      ui.renderDesktopPinnedTile('scene.movie', state.STATES['scene.movie']);

      const control = document.querySelector('.desktop-pin-scene-control');
      expect(control.getAttribute('role')).toBe('button');
      expect(control.tabIndex).toBe(0);
      expect(control.getAttribute('aria-label')).toBe(
        state.STATES['scene.movie'].attributes.friendly_name
      );

      control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', {
        entity_id: 'scene.movie',
      });
    });

    it('runs a scene pin once for a held key', () => {
      state.setStates({
        'scene.movie': {
          entity_id: 'scene.movie',
          state: 'scening',
          attributes: { friendly_name: 'Movie time' },
        },
      });
      ui.renderDesktopPinnedTile('scene.movie', state.STATES['scene.movie']);
      const control = document.querySelector('.desktop-pin-scene-control');

      [false, true, true].forEach((repeat) =>
        control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true }))
      );
      expect(mockCallService).toHaveBeenCalledTimes(1);
    });

    it('does not run a scene pin from the keyboard while the pin is being arranged', () => {
      state.setStates({
        'scene.movie': sampleStates['scene.movie'] || {
          entity_id: 'scene.movie',
          state: 'scening',
          attributes: { friendly_name: 'Movie time' },
        },
      });
      ui.renderDesktopPinnedTile('scene.movie', state.STATES['scene.movie']);
      const control = document.querySelector('.desktop-pin-scene-control');

      document.body.classList.add('desktop-pin-edit-mode');
      try {
        for (const key of ['Enter', ' ']) {
          control.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        }
        expect(mockCallService).not.toHaveBeenCalled();
      } finally {
        document.body.classList.remove('desktop-pin-edit-mode');
      }
    });

    it('keeps momentary pin buttons out of aria-pressed', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            hvac_modes: ['off', 'heat'],
          },
        },
        'weather.home': sampleStates['weather.home'],
        'input_number.target': sampleStates['input_number.target'] || {
          entity_id: 'input_number.target',
          state: '5',
          attributes: { friendly_name: 'Target' },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);
      for (const mode of document.querySelectorAll('.desktop-pin-climate-mode')) {
        // A mode is one of several states of the same switch.
        expect(['true', 'false']).toContain(mode.getAttribute('aria-pressed'));
      }

      ui.renderDesktopPinnedTile('weather.home', state.STATES['weather.home']);
      expect(
        document.querySelector('.desktop-pin-weather-focus').hasAttribute('aria-pressed')
      ).toBe(false);

      ui.renderDesktopPinnedTile('input_number.target', state.STATES['input_number.target']);
      for (const step of document.querySelectorAll('.desktop-pin-numeric-step')) {
        expect(step.hasAttribute('aria-pressed')).toBe(false);
      }
    });

    it('draws a weather pin with the current condition, or the icon the user chose', () => {
      const weather = { ...sampleStates['weather.home'], state: 'cloudy' };
      state.setStates({ 'weather.home': weather });
      ui.renderDesktopPinnedTile('weather.home', weather);

      const glyph = () =>
        document.querySelector('.desktop-pin-weather-control .desktop-pin-panel-glyph');
      // The weather domain's own icon is a sun behind a cloud, which was wrong on a cloudy day.
      expect(glyph().dataset.weatherCondition).toBe('cloudy');
      expect(glyph().querySelector('[data-icon="cloud-sun"]')).toBeNull();
      expect(glyph().classList.contains('weather-icon-cloudy')).toBe(true);

      const night = { ...weather, state: 'clear-night' };
      state.setStates({ 'weather.home': night });
      ui.renderDesktopPinnedTile('weather.home', night);
      expect(glyph().dataset.weatherCondition).toBe('clear-night');
      expect(glyph().classList.contains('weather-icon-cloudy')).toBe(false);
      expect(glyph().classList.contains('weather-icon-clear-night')).toBe(true);

      state.setConfig({ ...state.CONFIG, customEntityIcons: { 'weather.home': '☔' } });
      ui.renderDesktopPinnedTile('weather.home', night);
      expect(glyph().textContent).toBe('☔');
      expect(glyph().dataset.weatherCondition).toBeUndefined();
      expect(glyph().classList.contains('weather-icon')).toBe(false);
    });

    it('lights a lock pin only by its state, never its Unlock verb, and says the state once', () => {
      const lock = {
        entity_id: 'lock.back_door',
        state: 'locked',
        attributes: { friendly_name: 'Back door' },
      };
      state.setStates({ [lock.entity_id]: lock });
      ui.renderDesktopPinnedTile(lock.entity_id, lock);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-toggle-control');
      const action = control.querySelector('.desktop-pin-toggle-action');
      expect(action.textContent.trim()).toBe('Unlock');
      // The selected look on "Unlock" read as if the door were unlocked.
      expect(action.dataset.active).toBe('false');
      expect(control.querySelector('.desktop-pin-panel-meter').textContent.trim()).toBe('Locked');
      expect(control.querySelector('.desktop-pin-panel-status')).toBeNull();

      const unlocked = { ...lock, state: 'unlocked' };
      state.setStates({ [lock.entity_id]: unlocked });
      ui.renderDesktopPinnedTile(lock.entity_id, unlocked);
      expect(action.textContent.trim()).toBe('Lock');
      expect(action.dataset.active).toBe('false');
    });

    it('lights a valve pin while it is open and a water heater pin while it heats', () => {
      const active = (entity) => {
        state.setStates({ [entity.entity_id]: entity });
        ui.renderDesktopPinnedTile(entity.entity_id, entity);
        return document.querySelector('#desktop-pin-content .desktop-pin-toggle-action').dataset
          .active;
      };
      const valve = { entity_id: 'valve.garden', attributes: { supported_features: 3 } };
      expect(active({ ...valve, state: 'open' })).toBe('true');
      expect(active({ ...valve, state: 'closed' })).toBe('false');
      // A water heater reports its operation mode, never "on".
      const heater = { entity_id: 'water_heater.boiler', attributes: {} };
      expect(active({ ...heater, state: 'eco' })).toBe('true');
      expect(active({ ...heater, state: 'off' })).toBe('false');
    });

    it('switches a water heater pin off and on by name, as it has no toggle', async () => {
      const heater = { entity_id: 'water_heater.boiler', state: 'eco', attributes: {} };
      state.setStates({ [heater.entity_id]: heater });
      ui.renderDesktopPinnedTile(heater.entity_id, heater);
      mockCallService.mockClear();
      document.querySelector('#desktop-pin-content .desktop-pin-toggle-action').click();
      await Promise.resolve();
      expect(mockCallService).toHaveBeenCalledWith('water_heater', 'turn_off', {
        entity_id: 'water_heater.boiler',
      });
    });

    it('switches a switch pin with the power icon, which names the state, not a third "Off"', () => {
      const plug = {
        entity_id: 'switch.coffee_maker',
        state: 'on',
        attributes: { friendly_name: 'Coffee maker' },
      };
      state.setStates({ [plug.entity_id]: plug });
      ui.renderDesktopPinnedTile(plug.entity_id, plug);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-toggle-control');
      const action = control.querySelector('.desktop-pin-toggle-action');
      expect(action.querySelector('svg[data-icon="power"]')).toBeTruthy();
      expect(action.textContent.trim()).toBe('');
      expect([action.getAttribute('aria-label'), action.title, action.dataset.active]).toEqual([
        'On',
        'On',
        'true',
      ]);
      expect(control.querySelector('.desktop-pin-panel-status')).toBeNull();
      expect(control.textContent.match(/\bOn\b/g)).toEqual(['On']);

      action.click();
      expect(mockCallService).toHaveBeenCalledWith('switch', 'turn_off', {
        entity_id: 'switch.coffee_maker',
      });
    });

    it.each([
      ['weather', sampleStates['weather.home']],
      ['numeric', sampleStates['input_number.night_brightness']],
      ['enum', sampleStates['input_select.bedtime_scene']],
      ['vacuum', sampleStates['vacuum.roomba']],
      ['presence', sampleStates['person.robert']],
      [
        'fan',
        {
          entity_id: 'fan.office',
          state: 'on',
          attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
        },
      ],
      ['climate', sampleStates['climate.bedroom_air_conditioner']],
    ])(
      'leaves the %s pin header to the name at every size, since the body prints the value',
      (_family, entity) => {
        state.setStates({ [entity.entity_id]: entity });
        for (const [width, height] of [
          [168, 148],
          [200, 170],
          [280, 200],
        ]) {
          setDesktopPinViewport(width, height);
          document.getElementById('desktop-pin-content').innerHTML = '';
          ui.renderDesktopPinnedTile(entity.entity_id, entity);
          expect({
            width,
            header: document.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi'),
          }).toEqual({ width, header: null });
        }
      }
    );

    it('shows a heat/cool range in the header of a pin bigger than the default, not in boxes', () => {
      const range = {
        entity_id: 'climate.hall',
        state: 'heat_cool',
        attributes: {
          friendly_name: 'Hall',
          current_temperature: 21,
          target_temp_low: 19,
          target_temp_high: 24,
          min_temp: 7,
          max_temp: 30,
          hvac_modes: ['off', 'heat_cool'],
          supported_features: 2,
        },
      };
      state.setStates({ [range.entity_id]: range });
      const render = (width, height) => {
        setDesktopPinViewport(width, height);
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(range.entity_id, range);
        const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
        return {
          layout: control.dataset.layout,
          header: control.querySelector('.desktop-pin-climate-kpi')?.textContent ?? null,
          status: control.querySelector('.desktop-pin-panel-status')?.textContent ?? null,
          boxes: control.querySelectorAll('.desktop-pin-panel-stat').length,
          current: control.querySelector('.desktop-pin-climate-inline-copy')?.textContent ?? null,
          sliders: control.querySelectorAll('[data-climate-range]').length,
        };
      };

      // The default pin leaves the range to its sliders: beside it the name had a few letters. So
      // does a smaller one, whose name has less room still.
      for (const [width, height, layout] of [
        [168, 148, 'compact'],
        [150, 140, 'micro'],
      ]) {
        expect(render(width, height)).toEqual({
          layout,
          header: null,
          status: 'Heat/Cool',
          boxes: 0,
          current: 'Now 21°C',
          sliders: 2,
        });
      }
      // Bigger, the Current and Target boxes beside two sliders pushed the mode row off the tile.
      // Beside the range, the line under the name says the mode alone: "Modus: Heizen/Kühlen" and
      // "Mode Chaud/Froid" were cut there at 200x170.
      for (const [width, height, layout] of [
        [200, 170, 'balanced'],
        [280, 200, 'roomy'],
      ]) {
        expect(render(width, height)).toEqual({
          layout,
          header: expect.stringMatching(/^19.*24/),
          status: 'Heat/Cool',
          boxes: 0,
          current: 'Now 21°C',
          sliders: 2,
        });
      }

      // A single target has its box in the body and nothing beside the name, so it keeps the mode
      // line in full, through a state change too.
      const single = {
        entity_id: 'climate.study',
        state: 'heat',
        attributes: {
          friendly_name: 'Study',
          current_temperature: 20,
          temperature: 21,
          min_temp: 7,
          max_temp: 30,
          hvac_modes: ['off', 'heat'],
          supported_features: 1,
        },
      };
      state.setStates({ [single.entity_id]: single });
      setDesktopPinViewport(200, 170);
      document.getElementById('desktop-pin-content').innerHTML = '';
      ui.renderDesktopPinnedTile(single.entity_id, single);
      const status = () =>
        document.querySelector('#desktop-pin-content .desktop-pin-panel-status').textContent;
      expect(status()).toBe('Heat mode');
      ui.renderDesktopPinnedTile(single.entity_id, { ...single, state: 'off' });
      expect(status()).toBe('Off mode');
    });

    // Each bound was a row of its own, sized to its own label, so the tracks of one range started at
    // different places: in French the cooling track began 33px after the heating one and was 43px
    // long to its 76. The labels were HVAC action states ("Refroidissement", "Calentando").
    it('lays a pin’s heat/cool range on one grid, its bounds named by their modes', () => {
      const i18n = require('../../src/i18n.js');
      const range = {
        entity_id: 'climate.hall',
        state: 'heat_cool',
        attributes: {
          friendly_name: 'Hall',
          current_temperature: 21,
          target_temp_low: 19,
          target_temp_high: 24,
          min_temp: 7,
          max_temp: 30,
          hvac_modes: ['off', 'heat_cool'],
          supported_features: 2,
        },
      };
      state.setStates({ [range.entity_id]: range });
      const bounds = () => {
        const grid = document.querySelector('#desktop-pin-content .desktop-pin-climate-range');
        return [...grid.querySelectorAll(':scope > .desktop-pin-panel-slider-row')].map((row) => [
          row.querySelector('.desktop-pin-panel-slider-label').textContent,
          row.querySelector('input').dataset.climateRange,
          row.querySelector('input').getAttribute('aria-label'),
        ]);
      };
      try {
        for (const [width, height] of [
          [168, 148],
          [200, 170],
          [280, 200],
        ]) {
          setDesktopPinViewport(width, height);
          document.getElementById('desktop-pin-content').innerHTML = '';
          ui.renderDesktopPinnedTile(range.entity_id, range);
          expect(bounds()).toEqual([
            ['Heat', 'low', 'Heating target'],
            ['Cool', 'high', 'Cooling target'],
          ]);
        }
        i18n.setLocaleBootstrap({
          activeLocale: 'fr',
          messages: { Heat: 'Chauffe', Cool: 'Froid', Heating: 'Chauffage' },
        });
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(range.entity_id, range);
        expect(bounds().map(([label]) => label)).toEqual(['Chauffe', 'Froid']);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    it('offers fewer modes where their names do not fit the pin’s row, down to two', () => {
      const i18n = require('../../src/i18n.js');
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
      state.setStates({ [heatPump.entity_id]: heatPump });
      // jsdom lays nothing out, so this does what the stylesheet does: a name is 6 px a letter and
      // its button 4 px more, 3 px apart, and a row too narrow for every button cuts each name.
      let rowWidth = 150;
      const nameWidth = (element) => element.textContent.trim().length * 6;
      const rowHolds = (row) => {
        const shown = [...row.querySelectorAll('.desktop-pin-climate-mode')].filter(
          (button) => !button.hidden
        );
        const widths = shown.map((button) => nameWidth(button) + 4);
        return widths.reduce((sum, width) => sum + width, 3 * (shown.length - 1)) <= rowWidth;
      };
      const isName = (element) => element.classList.contains('desktop-pin-panel-button-label');
      const scrollWidth = jest
        .spyOn(Element.prototype, 'scrollWidth', 'get')
        .mockImplementation(function () {
          return isName(this) ? nameWidth(this) : 0;
        });
      const clientWidth = jest
        .spyOn(Element.prototype, 'clientWidth', 'get')
        .mockImplementation(function () {
          if (this.classList.contains('desktop-pin-climate-modes')) return rowWidth;
          if (!isName(this)) return 0;
          return rowHolds(this.closest('.desktop-pin-climate-modes'))
            ? nameWidth(this)
            : nameWidth(this) - 1;
        });
      const modes = () =>
        [...document.querySelectorAll('#desktop-pin-content .desktop-pin-climate-mode')]
          .filter((button) => !button.hidden)
          .map((button) => button.dataset.action);
      const render = () => ui.renderDesktopPinnedTile(heatPump.entity_id, heatPump);
      try {
        setDesktopPinViewport(168, 148);
        document.getElementById('desktop-pin-content').innerHTML = '';
        render();
        // "Heat/Cool", "Off" and "Heat" fit the default pin.
        expect(modes()).toEqual(['heat_cool', 'off', 'heat']);

        // "Chaud/Froid", "Désactivé" and "Chauffe" do not, and the active mode stays.
        i18n.setLocaleBootstrap({
          activeLocale: 'fr',
          messages: { 'Heat/Cool': 'Chaud/Froid', Off: 'Désactivé', Heat: 'Chauffe' },
        });
        render();
        expect(modes()).toEqual(['heat_cool', 'off']);

        // Drawn again in a wider row (a resize), the third comes back.
        rowWidth = 190;
        render();
        expect(modes()).toEqual(['heat_cool', 'off', 'heat']);

        // A pin is drawn for its new size before its window has that size, so a row that widens
        // after it was drawn is fitted again: dragged bigger, a pin kept the modes of the old row.
        rowWidth = 150;
        render();
        expect(modes()).toEqual(['heat_cool', 'off']);
        rowWidth = 190;
        const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
          callback(0);
          return 0;
        });
        try {
          reportResize(document.querySelector('#desktop-pin-content .desktop-pin-climate-modes'));
        } finally {
          frame.mockRestore();
        }
        expect(modes()).toEqual(['heat_cool', 'off', 'heat']);

        // Never fewer than two, however narrow the row.
        rowWidth = 60;
        render();
        expect(modes()).toEqual(['heat_cool', 'off']);

        // A row the pin no longer shows is reported as it leaves, and is not watched any more.
        const row = document.querySelector('#desktop-pin-content .desktop-pin-climate-modes');
        const watched = () => resizeObservers.some((observer) => observer.targets.has(row));
        expect(watched()).toBe(true);
        document.getElementById('desktop-pin-content').innerHTML = '';
        const lastFrame = jest
          .spyOn(window, 'requestAnimationFrame')
          .mockImplementation((callback) => {
            callback(0);
            return 0;
          });
        try {
          reportResize(row);
        } finally {
          lastFrame.mockRestore();
        }
        expect(watched()).toBe(false);
      } finally {
        scrollWidth.mockRestore();
        clientWidth.mockRestore();
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    it('stops a pinned fan when Home Assistant remembers its speed while off', () => {
      setDesktopPinViewport(168, 148);
      for (const power of ['off', 'on', 'off']) {
        const fan = {
          entity_id: 'fan.office',
          state: power,
          attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
        };
        state.setStates({ [fan.entity_id]: fan });
        ui.renderDesktopPinnedTile(fan.entity_id, fan);
        const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
        const running = power === 'on';
        expect(control.dataset.state).toBe(power);
        expect(control.querySelector('.desktop-pin-fan-glyph').dataset.active).toBe(
          String(running)
        );
        expect(control.querySelector('.desktop-pin-fan-value').textContent).toBe(
          running ? '66%' : 'Off'
        );
        expect(control.querySelector('.desktop-pin-fan-slider').value).toBe(running ? '66' : '0');
      }
    });

    it('says whether a fan runs under its name, not the speed its meter shows', () => {
      const fan = {
        entity_id: 'fan.office',
        state: 'on',
        attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
      };
      state.setStates({ [fan.entity_id]: fan });
      for (const [width, height] of [
        [168, 148],
        [200, 170],
      ]) {
        setDesktopPinViewport(width, height);
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(fan.entity_id, fan);
        const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
        expect([
          control.querySelector('.desktop-pin-panel-status').textContent,
          control.querySelector('.desktop-pin-fan-value').textContent,
        ]).toEqual(['On', '66%']);
      }

      // Dragging the slider keeps the line to whether it runs.
      jest.useFakeTimers();
      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      const slider = control.querySelector('.desktop-pin-fan-slider');
      slider.value = '33';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(control.querySelector('.desktop-pin-panel-status').textContent).toBe('On');
      expect(control.querySelector('.desktop-pin-fan-value').textContent).toBe('33%');
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      jest.advanceTimersByTime(1000);
      jest.useRealTimers();
    });

    // Home Assistant reports no speed for a fan in a preset mode, or one with no speeds at all. Its
    // meter says On, and the line under the name said On as well.
    it('says On once on a fan pin that has no speed to show', () => {
      const presetFan = {
        entity_id: 'fan.office',
        state: 'on',
        attributes: {
          friendly_name: 'Office fan',
          percentage: null,
          preset_modes: ['auto', 'sleep'],
          preset_mode: 'auto',
          supported_features: 9,
        },
      };
      const plainFan = {
        entity_id: 'fan.attic',
        state: 'on',
        attributes: { friendly_name: 'Attic fan', supported_features: 0 },
      };
      state.setStates({ [presetFan.entity_id]: presetFan, [plainFan.entity_id]: plainFan });
      const read = () => {
        const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
        const status = control.querySelector('.desktop-pin-panel-status');
        return {
          status: status.hidden ? null : status.textContent,
          meter: control.querySelector('.desktop-pin-fan-value').textContent,
        };
      };
      setDesktopPinViewport(168, 148);
      for (const fan of [presetFan, plainFan]) {
        document.getElementById('desktop-pin-content').innerHTML = '';
        ui.renderDesktopPinnedTile(fan.entity_id, fan);
        expect(read()).toEqual({ status: null, meter: 'On' });
      }

      // The line comes back with a speed, and when the fan stops.
      ui.renderDesktopPinnedTile(presetFan.entity_id, presetFan);
      ui.renderDesktopPinnedTile(presetFan.entity_id, {
        ...presetFan,
        attributes: { ...presetFan.attributes, percentage: 33, preset_mode: null },
      });
      expect(read()).toEqual({ status: 'On', meter: '33%' });
      ui.renderDesktopPinnedTile(presetFan.entity_id, {
        ...presetFan,
        state: 'off',
        attributes: { ...presetFan.attributes, percentage: 0, preset_mode: null },
      });
      expect(read()).toEqual({ status: 'Ready', meter: 'Off' });
    });

    it.each([
      ['zero', 0, 0.5, -10, 35],
      ['quarter degree', 20.25, 0.25, -10, 35],
      ['hundredth degree', 20.01, 0.01, -10, 35],
      ['negative quarter degree', -0.25, 0.25, -10, 35],
      ['minimum', -10.25, 0.25, -10.25, 35.25],
      ['maximum', 35.25, 0.25, -10.25, 35.25],
    ])(
      'sends the selected %s climate pin setpoint without changing its precision',
      async (_label, requested, step, minTemp, maxTemp) => {
        jest.useFakeTimers();
        try {
          const entity = {
            ...sampleStates['climate.thermostat'],
            attributes: {
              ...sampleStates['climate.thermostat'].attributes,
              temperature: 20,
              min_temp: minTemp,
              max_temp: maxTemp,
              target_temp_step: step,
              supported_features: 1,
            },
          };
          state.setStates({ [entity.entity_id]: entity });
          ui.renderDesktopPinnedTile(entity.entity_id, entity);

          const slider = document.querySelector('.desktop-pin-climate-slider');
          expect(slider).not.toBeNull();
          slider.value = String(requested);
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          await jest.advanceTimersByTimeAsync(1000);

          expect(mockCallService).toHaveBeenCalledTimes(1);
          expect(mockCallService).toHaveBeenCalledWith('climate', 'set_temperature', {
            entity_id: entity.entity_id,
            temperature: requested,
          });
          expect(slider.value).toBe(String(requested));
        } finally {
          jest.clearAllTimers();
          jest.useRealTimers();
        }
      }
    );

    it('renders compact climate controls and sends hvac mode changes', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-climate-slider')).toBeTruthy();

      // The current mode stays highlighted after the pin's first live-state pass.
      const currentMode = state.STATES['climate.thermostat'].state;
      const activeModes = [
        ...control.querySelectorAll('.desktop-pin-climate-mode[data-active="true"]'),
      ].map((button) => button.dataset.action);
      expect(activeModes).toEqual([currentMode]);

      control.querySelector('.desktop-pin-climate-mode[data-action="cool"]').click();

      expect(mockCallService).toHaveBeenCalledWith('climate', 'set_hvac_mode', {
        entity_id: 'climate.thermostat',
        hvac_mode: 'cool',
      });
    });

    it('names a heat/cool mode and an auto mode apart, in the words the dialog uses', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          state: 'heat_cool',
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            hvac_modes: ['heat_cool', 'auto'],
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const titles = Object.fromEntries(
        [...document.querySelectorAll('.desktop-pin-climate-mode')].map((button) => [
          button.dataset.action,
          button.title,
        ])
      );
      expect(titles).toEqual({ heat_cool: 'Heat/Cool', auto: 'Auto' });
    });

    it('collapses climate desktop pins into the Stage 4 tight variant near the minimum size', () => {
      setDesktopPinViewport(168, 148);
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-climate-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('compact');
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-climate-summary')).toBeNull();
      expect(control?.querySelector('.desktop-pin-climate-inline-copy')?.textContent).toContain(
        'Now 21'
      );
      expect(control?.querySelectorAll('.desktop-pin-climate-mode')).toHaveLength(3);
    });

    it('renders compact fan controls and sends preset percentages', async () => {
      jest.useFakeTimers();

      state.setStates({
        'fan.office': {
          entity_id: 'fan.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Fan',
            percentage: 33,
          },
        },
      });

      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-fan-slider')).toBeTruthy();

      control.querySelector('.desktop-pin-fan-preset[data-speed="66"]').click();
      jest.advanceTimersByTime(140);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('fan', 'set_percentage', {
        entity_id: 'fan.office',
        percentage: 66,
      });

      jest.useRealTimers();
    });

    it('collapses fan desktop pins into the Stage 4 tight variant near the minimum size', () => {
      setDesktopPinViewport(168, 148);
      state.setStates({
        'fan.office': {
          entity_id: 'fan.office',
          state: 'on',
          attributes: {
            friendly_name: 'Office Fan',
            percentage: 33,
          },
        },
      });

      ui.renderDesktopPinnedTile('fan.office', state.STATES['fan.office']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-fan-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-fan-kpi')).toBeNull();
      expect(control?.querySelectorAll('.desktop-pin-fan-preset')).toHaveLength(3);
      expect(control?.querySelector('.desktop-pin-fan-preset[data-speed="33"]')).toBeNull();
    });

    it('gives each pinned slider a spoken value with its unit, kept current as it moves', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            temperature: 21,
            target_temp_step: 0.5,
          },
        },
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 55,
            supported_features: 15,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);
      const climate = document.querySelector('#desktop-pin-content .desktop-pin-climate-slider');
      expect(climate.getAttribute('aria-valuetext')).toMatch(/^21(?:[.,]0)?\s?°/);
      climate.value = '22.5';
      climate.dispatchEvent(new Event('input', { bubbles: true }));
      expect(climate.getAttribute('aria-valuetext')).toMatch(/^22[.,]5\s?°/);

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);
      const cover = document.querySelector('#desktop-pin-content .desktop-pin-cover-slider');
      expect(cover.getAttribute('aria-valuetext')).toBe('55%');
      cover.value = '80';
      cover.dispatchEvent(new Event('input', { bubbles: true }));
      expect(cover.getAttribute('aria-valuetext')).toBe('80%');

      // A new reading from Home Assistant moves the text with the thumb.
      const shade = {
        entity_id: 'cover.shade',
        state: 'open',
        attributes: { friendly_name: 'Shade', current_position: 35, supported_features: 15 },
      };
      state.setStates({ 'cover.shade': shade });
      ui.renderDesktopPinnedTile('cover.shade', shade);
      const shadeSlider = () =>
        document.querySelector('#desktop-pin-content .desktop-pin-cover-slider');
      expect(shadeSlider().getAttribute('aria-valuetext')).toBe('35%');
      const moved = { ...shade, attributes: { ...shade.attributes, current_position: 20 } };
      state.setStates({ 'cover.shade': moved });
      ui.renderDesktopPinnedTile('cover.shade', moved);
      expect(shadeSlider().getAttribute('aria-valuetext')).toBe('20%');
    });

    it('speaks a pinned slider in the number format the readout is written in', () => {
      const i18n = require('../../src/i18n.js');
      i18n.setLocaleBootstrap({
        languageSetting: 'fr',
        requestedLocale: 'fr',
        activeLocale: 'fr',
        messages: {},
      });
      try {
        state.setStates({
          'cover.blinds': {
            entity_id: 'cover.blinds',
            state: 'open',
            attributes: {
              friendly_name: 'Living Room Blinds',
              current_position: 55,
              supported_features: 15,
            },
          },
        });
        ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);
        const slider = document.querySelector('#desktop-pin-content .desktop-pin-cover-slider');
        const readout = document.querySelector('#desktop-pin-content .desktop-pin-cover-position');
        // French writes "55 %" with a space, and the spoken text must agree with what is shown.
        expect(slider.getAttribute('aria-valuetext')).toMatch(/^55\s%$/);
        expect(slider.getAttribute('aria-valuetext')).toBe(readout.textContent);
      } finally {
        i18n.setLocaleBootstrap({ activeLocale: 'en', messages: {} });
      }
    });

    it('renders compact cover controls and sends cover actions', () => {
      state.setStates({
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 55,
            supported_features: 15,
          },
        },
      });

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-cover-control');
      expect(control).toBeTruthy();

      control.querySelector('.desktop-pin-cover-action[data-action="close_cover"]').click();

      expect(mockCallService).toHaveBeenCalledWith('cover', 'close_cover', {
        entity_id: 'cover.blinds',
      });
    });

    it('collapses cover desktop pins into the Stage 4 tight variant near the minimum size', () => {
      setDesktopPinViewport(168, 148);
      state.setStates({
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: {
            friendly_name: 'Living Room Blinds',
            current_position: 55,
          },
        },
      });

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-cover-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-cover-visual')).toBeNull();
      expect(control?.querySelector('.desktop-pin-cover-slider')).toBeTruthy();
      // The position is the meter's value, so the header does not repeat it.
      expect(
        control?.querySelector('.desktop-pin-panel-meter .desktop-pin-cover-position')?.textContent
      ).toBe('55%');
      expect(control?.querySelectorAll('.desktop-pin-cover-position')).toHaveLength(1);
      expect(
        control?.querySelector('.desktop-pin-panel-topline .desktop-pin-cover-position')
      ).toBeNull();

      state.setStates({
        'cover.blinds': { ...state.STATES['cover.blinds'], attributes: { current_position: 20 } },
      });
      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);
      expect(document.querySelector('.desktop-pin-cover-position')?.textContent).toBe('20%');
    });

    it('keeps the cover position in the header of a pin big enough for the blind', () => {
      setDesktopPinViewport(320, 260);
      state.setStates({
        'cover.blinds': {
          entity_id: 'cover.blinds',
          state: 'open',
          attributes: { friendly_name: 'Living Room Blinds', current_position: 55 },
        },
      });

      ui.renderDesktopPinnedTile('cover.blinds', state.STATES['cover.blinds']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-cover-control');
      expect(control?.querySelector('.desktop-pin-cover-visual')).toBeTruthy();
      expect(control?.querySelector('.desktop-pin-panel-meter')).toBeNull();
      expect(
        control?.querySelector('.desktop-pin-panel-topline .desktop-pin-cover-position')
          ?.textContent
      ).toBe('55%');
    });

    it('renders compact media controls and routes play pause actions', () => {
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();

      control.querySelector('.desktop-pin-media-play').click();

      expect(mockCallService).toHaveBeenCalledWith('media_player', 'media_pause', {
        entity_id: 'media_player.spotify',
      });
    });

    it('collapses media desktop pins into the Stage 4 tight variant at the minimum wide size', () => {
      setDesktopPinViewport(260, 148);
      state.setStates({
        'media_player.spotify': {
          ...sampleStates['media_player.spotify'],
        },
      });

      ui.renderDesktopPinnedTile('media_player.spotify', state.STATES['media_player.spotify']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-media-control');
      expect(control).toBeTruthy();
      expect(control?.dataset.layout).toBe('balanced');
      expect(control?.dataset.denseVariant).toBe('tight');
      expect(control?.querySelector('.desktop-pin-media-artist')).toBeNull();
      expect(control?.querySelectorAll('.desktop-pin-media-action')).toHaveLength(1);
      expect(control?.querySelector('.desktop-pin-media-play')).toBeTruthy();
      expect(
        control?.querySelector('.desktop-pin-media-action[data-action="previous_track"]')
      ).toBeNull();
      expect(
        control?.querySelector('.desktop-pin-media-action[data-action="next_track"]')
      ).toBeNull();
    });

    it.each([
      ['climate', 'climate.thermostat', '.desktop-pin-climate-mode'],
      ['fan', 'fan.office', '.desktop-pin-fan-preset'],
    ])(
      'keeps a compact %s pin to three buttons until the balanced layout has room for four',
      (_family, entityId, buttonSelector) => {
        state.setStates({
          'climate.thermostat': {
            ...sampleStates['climate.thermostat'],
            attributes: {
              ...sampleStates['climate.thermostat'].attributes,
              hvac_modes: ['off', 'heat', 'cool', 'auto'],
            },
          },
          'fan.office': {
            entity_id: 'fan.office',
            state: 'on',
            attributes: { friendly_name: 'Office fan', percentage: 66, supported_features: 1 },
          },
        });
        const render = (width, height) => {
          setDesktopPinViewport(width, height);
          document.getElementById('desktop-pin-content').innerHTML = '';
          ui.renderDesktopPinnedTile(entityId, state.STATES[entityId]);
          const control = document.querySelector('#desktop-pin-content .desktop-pin-control');
          return [
            control.dataset.layout,
            control.dataset.denseVariant,
            control.querySelectorAll(buttonSelector).length,
          ];
        };

        // A little past the default size the fourth button came back, and German cut its row to
        // "Kü...", "Hei...". Wide but short, the default pin's three fit as well.
        expect(render(180, 156)).toEqual(['compact', 'tight', 3]);
        expect(render(190, 160)).toEqual(['compact', 'tight', 3]);
        expect(render(300, 155)).toEqual(['compact', 'tight', 3]);
        expect(render(195, 160)).toEqual(['balanced', 'standard', 4]);
      }
    );

    it('replaces dense desktop pin markup when the viewport crosses the Stage 4 tight threshold', () => {
      setDesktopPinViewport(195, 160);
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      expect(originalControl).toBeTruthy();
      expect(originalControl?.dataset.layout).toBe('balanced');
      expect(originalControl?.dataset.denseVariant).toBe('standard');
      expect(originalControl?.querySelector('.desktop-pin-climate-summary')).toBeTruthy();

      setDesktopPinViewport(168, 148);
      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat']);

      const rerenderedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      expect(rerenderedControl).toBeTruthy();
      expect(rerenderedControl).not.toBe(originalControl);
      expect(rerenderedControl?.dataset.layout).toBe('compact');
      expect(rerenderedControl?.dataset.denseVariant).toBe('tight');
      expect(rerenderedControl?.querySelector('.desktop-pin-climate-summary')).toBeNull();
      expect(rerenderedControl?.querySelector('.desktop-pin-climate-inline-copy')).toBeTruthy();
    });

    it('renders scene desktop tiles with a centered name, syncs the minimum floor, and triggers on tile click', async () => {
      jest.useFakeTimers();
      state.setStates({
        'scene.red_blue': {
          entity_id: 'scene.red_blue',
          state: 'scening',
          attributes: {
            friendly_name: 'Red & Blue',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.red_blue', state.STATES['scene.red_blue']);
      await flushDesktopPinSceneMinSync();

      const control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control).toBeTruthy();
      expect(control.querySelector('.desktop-pin-scene-name')?.textContent).toBe('Red & Blue');
      expect(control.textContent).not.toContain('Ready');
      expect(control.textContent).not.toContain('Run');
      expect(control?.dataset.layout).toBe('compact');
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalledWith(
        'scene.red_blue',
        {
          width: 97,
          height: 83,
        }
      );

      control.click();

      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', {
        entity_id: 'scene.red_blue',
      });
      jest.useRealTimers();
    });

    it('keeps pinned scene tiles interactive when Home Assistant reports an unknown state', () => {
      state.setStates({
        'scene.red_blue': {
          entity_id: 'scene.red_blue',
          state: 'unknown',
          attributes: {
            friendly_name: 'Red & Blue',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.red_blue', state.STATES['scene.red_blue']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control).toBeTruthy();
      expect(document.getElementById('desktop-pin-empty')?.classList.contains('hidden')).toBe(true);
      expect(document.querySelector('#desktop-pin-empty[data-state="unavailable"]')).toBeNull();

      control.click();

      expect(mockCallService).toHaveBeenCalledWith('scene', 'turn_on', {
        entity_id: 'scene.red_blue',
      });
    });

    it('renders script desktop tiles with the centered action layout and keeps Open available', () => {
      state.setStates({
        'script.goodnight': {
          entity_id: 'script.goodnight',
          state: 'off',
          attributes: {
            friendly_name: 'Goodnight',
          },
        },
      });

      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight']);

      const control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      const focusBtn = document.getElementById('desktop-pin-focus-btn');
      const focusActions = document.getElementById('desktop-pin-empty-actions');

      expect(control).toBeTruthy();
      expect(control?.dataset.domain).toBe('script');
      expect(control?.querySelector('.desktop-pin-scene-name')?.textContent).toBe('Goodnight');
      expect(document.getElementById('desktop-pin-empty')?.classList.contains('hidden')).toBe(true);
      expect(focusActions?.classList.contains('hidden')).toBe(true);
      expect(focusBtn?.disabled).toBe(true);

      control.click();

      expect(mockCallService).toHaveBeenCalledWith('script', 'turn_on', {
        entity_id: 'script.goodnight',
      });
    });

    it.each([
      {
        entityId: 'automation.morning_routine',
        entity: {
          entity_id: 'automation.morning_routine',
          state: 'on',
          attributes: { friendly_name: 'Morning Routine' },
        },
        expectedLabel: 'Trigger',
        expectedState: 'On',
        expectedService: 'trigger',
      },
      {
        entityId: 'button.refresh_router',
        entity: sampleStates['button.refresh_router'],
        expectedLabel: 'Press',
        expectedState: 'Ready',
        expectedService: 'press',
      },
      {
        entityId: 'input_button.tv_rewind',
        entity: sampleStates['input_button.tv_rewind'],
        expectedLabel: 'Press',
        expectedState: 'Ready',
        expectedService: 'press',
      },
    ])(
      'renders $entityId desktop action tiles and triggers the primary service',
      ({ entityId, entity, expectedLabel, expectedState, expectedService }) => {
        state.setStates({ [entityId]: entity });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const control = document.querySelector('#desktop-pin-content .desktop-pin-action-control');
        expect(control).toBeTruthy();
        // The meter says the entity's state; only the button names the action.
        expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe(expectedState);
        expect(control?.querySelector('.desktop-pin-action-primary')?.textContent.trim()).toBe(
          expectedLabel
        );
        expect(
          control?.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi')
        ).toBeNull();

        control.querySelector('.desktop-pin-action-primary').click();

        expect(mockCallService).toHaveBeenCalledWith(entityId.split('.')[0], expectedService, {
          entity_id: entityId,
        });
      }
    );

    it('renders numeric desktop tiles with a slider when bounds are available', async () => {
      jest.useFakeTimers();
      const entity = {
        ...sampleStates['number.water_heater_target'],
        entity_id: 'number.water_heater_target_slider',
      };
      state.setStates({
        'number.water_heater_target_slider': entity,
      });

      ui.renderDesktopPinnedTile(
        'number.water_heater_target_slider',
        state.STATES['number.water_heater_target_slider'],
        { hasSnapshot: true }
      );

      const control = document.querySelector('#desktop-pin-content .desktop-pin-numeric-control');
      const slider = control?.querySelector('.desktop-pin-numeric-slider');
      expect(control).toBeTruthy();
      expect(slider).toBeTruthy();

      slider.value = '52';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      jest.advanceTimersByTime(160);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('number', 'set_value', {
        entity_id: 'number.water_heater_target_slider',
        value: 52,
      });
      jest.useRealTimers();
    });

    it('renders input_number desktop tiles with +/- controls when bounds are missing', async () => {
      jest.useFakeTimers();
      state.setStates({
        'input_number.night_brightness': sampleStates['input_number.night_brightness'],
      });

      ui.renderDesktopPinnedTile(
        'input_number.night_brightness',
        state.STATES['input_number.night_brightness'],
        { hasSnapshot: true }
      );

      const control = document.querySelector('#desktop-pin-content .desktop-pin-numeric-control');
      expect(control).toBeTruthy();
      expect(control?.querySelector('.desktop-pin-numeric-slider')).toBeNull();

      control.querySelector('.desktop-pin-numeric-step[data-action="increase"]').click();
      jest.advanceTimersByTime(160);
      await Promise.resolve();

      expect(mockCallService).toHaveBeenCalledWith('input_number', 'set_value', {
        entity_id: 'input_number.night_brightness',
        value: 3,
      });
      jest.useRealTimers();
    });

    it.each([
      {
        entityId: 'select.air_purifier_mode',
        expectedService: 'select_next',
        expectedPayload: { entity_id: 'select.air_purifier_mode' },
      },
      {
        entityId: 'input_select.bedtime_scene',
        expectedService: 'select_option',
        expectedPayload: { entity_id: 'input_select.bedtime_scene', option: 'Relax' },
      },
    ])(
      'renders $entityId desktop enum tiles and advances options',
      async ({ entityId, expectedService, expectedPayload }) => {
        jest.useFakeTimers();
        const baseEntity = sampleStates[entityId];
        const nextServices = {
          ...sampleServices,
          input_select: {
            ...(sampleServices.input_select || {}),
          },
        };
        if (entityId === 'input_select.bedtime_scene') {
          delete nextServices.input_select.select_next;
        }

        state.setServices(nextServices);
        state.setStates({ [entityId]: baseEntity });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const control = document.querySelector('#desktop-pin-content .desktop-pin-enum-control');
        expect(control).toBeTruthy();

        control.querySelector('.desktop-pin-enum-step[data-action="next"]').click();
        jest.advanceTimersByTime(140);
        await Promise.resolve();

        expect(mockCallService).toHaveBeenCalledWith(
          entityId.split('.')[0],
          expectedService,
          expectedPayload
        );
        jest.useRealTimers();
      }
    );

    it.each([
      {
        entityId: 'person.robert',
        selector: '.desktop-pin-presence-control',
      },
      {
        entityId: 'device_tracker.robert_phone',
        selector: '.desktop-pin-presence-control',
      },
      {
        entityId: 'weather.home',
        selector: '.desktop-pin-weather-control',
      },
    ])(
      'renders $entityId informational desktop tiles with Focus Main',
      ({ entityId, selector }) => {
        state.setStates({ [entityId]: sampleStates[entityId] });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const control = document.querySelector(`#desktop-pin-content ${selector}`);
        const focusButton = control?.querySelector('.desktop-pin-panel-button');
        expect(control).toBeTruthy();
        expect(focusButton).toBeTruthy();

        focusButton.click();

        expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
          entityId,
          'focus-main'
        );
      }
    );

    it('renders vacuum desktop tiles with state-driven actions', () => {
      state.setStates({
        'vacuum.roomba': sampleStates['vacuum.roomba'],
      });

      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
        hasSnapshot: true,
      });

      let control = document.querySelector('#desktop-pin-content .desktop-pin-vacuum-control');
      expect(control).toBeTruthy();

      control.querySelector('.desktop-pin-vacuum-action[data-action="primary"]').click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'start', {
        entity_id: 'vacuum.roomba',
      });

      mockCallService.mockClear();
      state.setStates({
        'vacuum.roomba': {
          ...sampleStates['vacuum.roomba'],
          state: 'cleaning',
        },
      });

      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
        hasSnapshot: true,
      });
      control = document.querySelector('#desktop-pin-content .desktop-pin-vacuum-control');
      control.querySelector('.desktop-pin-vacuum-action[data-action="primary"]').click();
      control.querySelector('.desktop-pin-vacuum-action[data-action="secondary"]').click();

      expect(mockCallService).toHaveBeenNthCalledWith(1, 'vacuum', 'pause', {
        entity_id: 'vacuum.roomba',
      });
      expect(mockCallService).toHaveBeenNthCalledWith(2, 'vacuum', 'return_to_base', {
        entity_id: 'vacuum.roomba',
      });
    });

    it('starts, stops and resumes a vacuum that only advertises the legacy on/off features', () => {
      // TURN_ON (1) + TURN_OFF (2) + RETURN_HOME (16): no START, STOP or PAUSE.
      const legacy = (vacuumState) => ({
        ...sampleStates['vacuum.roomba'],
        state: vacuumState,
        attributes: { ...sampleStates['vacuum.roomba'].attributes, supported_features: 1 + 2 + 16 },
      });
      const actions = () => [
        ...document.querySelectorAll('#desktop-pin-content .desktop-pin-vacuum-action'),
      ];
      const render = (vacuumState) => {
        state.setServices({});
        state.setStates({ 'vacuum.roomba': legacy(vacuumState) });
        ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
          hasSnapshot: true,
        });
      };

      // Off, or docked: Start is vacuum.turn_on rather than "Open widget".
      for (const vacuumState of ['off', 'docked']) {
        mockCallService.mockClear();
        render(vacuumState);
        expect(actions().map((button) => button.textContent.trim())).toEqual(['Start']);
        actions()[0].click();
        expect(mockCallService).toHaveBeenCalledWith('vacuum', 'turn_on', {
          entity_id: 'vacuum.roomba',
        });
      }

      // On, while it works: Stop is vacuum.turn_off, with Return beside it.
      mockCallService.mockClear();
      render('on');
      expect(actions().map((button) => button.textContent.trim())).toEqual(['Stop', 'Return']);
      actions()[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'turn_off', {
        entity_id: 'vacuum.roomba',
      });

      mockCallService.mockClear();
      render('paused');
      expect(actions().map((button) => button.textContent.trim())).toEqual(['Resume', 'Return']);
      actions()[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'turn_on', {
        entity_id: 'vacuum.roomba',
      });
    });

    it('offers Stop while a vacuum without Pause is cleaning', () => {
      // START (8192) + STOP (8) + RETURN_HOME (16)
      state.setServices({});
      state.setStates({
        'vacuum.roomba': {
          ...sampleStates['vacuum.roomba'],
          state: 'cleaning',
          attributes: {
            ...sampleStates['vacuum.roomba'].attributes,
            supported_features: 8192 + 8 + 16,
          },
        },
      });
      mockCallService.mockClear();
      ui.renderDesktopPinnedTile('vacuum.roomba', state.STATES['vacuum.roomba'], {
        hasSnapshot: true,
      });
      const actions = [
        ...document.querySelectorAll('#desktop-pin-content .desktop-pin-vacuum-action'),
      ];
      expect(actions.map((button) => button.textContent.trim())).toEqual(['Stop', 'Return']);
      actions[0].click();
      expect(mockCallService).toHaveBeenCalledWith('vacuum', 'stop', {
        entity_id: 'vacuum.roomba',
      });
    });

    it('keeps scenes and scripts on micro layout at the minimum floor without using nano', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.setStates({
        'scene.relax': {
          entity_id: 'scene.relax',
          state: 'scening',
          attributes: {
            friendly_name: 'Relax',
          },
        },
        'script.goodnight': {
          entity_id: 'script.goodnight',
          state: 'off',
          attributes: {
            friendly_name: 'Goodnight',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.relax', state.STATES['scene.relax']);
      await flushDesktopPinSceneMinSync();
      let control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control?.dataset.domain).toBe('scene');
      expect(control?.dataset.layout).toBe('micro');
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalledWith('scene.relax', {
        width: 97,
        height: 83,
      });

      mockElectronAPI.syncDesktopPinContentMinBounds.mockClear();
      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight']);
      control = document.querySelector('#desktop-pin-content .desktop-pin-scene-control');
      expect(control?.dataset.domain).toBe('script');
      expect(control?.dataset.layout).toBe('micro');
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).not.toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('reports scene minimum sizes at 100% for main to scale at increased interface scale', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.CONFIG.ui = { ...state.CONFIG.ui, scale: 1.5 };
      const scene = {
        entity_id: 'scene.relax',
        state: 'scening',
        attributes: { friendly_name: 'Relax' },
      };
      state.setStates({ 'scene.relax': scene });
      ui.renderDesktopPinnedTile('scene.relax', scene);
      await flushDesktopPinSceneMinSync();
      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalledWith('scene.relax', {
        width: 97,
        height: 83,
      });
      jest.useRealTimers();
    });

    it('grows the synced scene minimum width-first and then height for long names', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.setStates({
        'scene.movie_night_everywhere': {
          entity_id: 'scene.movie_night_everywhere',
          state: 'scening',
          attributes: {
            friendly_name: 'Movie Night In The Living Room And Dining Area',
          },
        },
      });

      ui.renderDesktopPinnedTile(
        'scene.movie_night_everywhere',
        state.STATES['scene.movie_night_everywhere']
      );
      await flushDesktopPinSceneMinSync();

      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalled();
      const [, minBounds] = mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1);
      expect(minBounds.width).toBeGreaterThanOrEqual(97);
      expect(minBounds.width).toBeLessThanOrEqual(168);
      expect(minBounds.height).toBeGreaterThanOrEqual(83);
      expect(minBounds.width === 168 || minBounds.height === 83).toBe(true);
      jest.useRealTimers();
    });

    it('sizes a scene named in Chinese for characters that are a full em wide', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      const syncedMinFor = async (id, name) => {
        mockElectronAPI.syncDesktopPinContentMinBounds.mockClear();
        state.setStates({
          [id]: { entity_id: id, state: 'scening', attributes: { friendly_name: name } },
        });
        ui.renderDesktopPinnedTile(id, state.STATES[id]);
        await flushDesktopPinSceneMinSync();
        return mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1)[1];
      };

      // Forty-five characters each: the Latin one sets at about 0.6em a character, the Chinese at 1em.
      const latin = await syncedMinFor(
        'scene.latin',
        'Movie Night Livingroom Dining Area Hallway Li'
      );
      const chinese = await syncedMinFor(
        'scene.chinese',
        '客厅电影之夜和晚餐灯光场景再加走廊夜灯客厅电影之夜和晚餐灯光场景再加走廊夜灯客厅电影之夜和'
      );

      const area = ({ width, height }) => width * height;
      expect(area(chinese)).toBeGreaterThan(area(latin));
      jest.useRealTimers();
    });

    it('recalculates the synced scene minimum when the friendly name gets longer', async () => {
      jest.useFakeTimers();
      setDesktopPinViewport(97, 83);
      state.setStates({
        'scene.calm_evening': {
          entity_id: 'scene.calm_evening',
          state: 'scening',
          attributes: {
            friendly_name: 'Relax',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.calm_evening', state.STATES['scene.calm_evening']);
      await flushDesktopPinSceneMinSync();
      const [, initialMinBounds] = mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1);

      mockElectronAPI.syncDesktopPinContentMinBounds.mockClear();
      state.setStates({
        'scene.calm_evening': {
          entity_id: 'scene.calm_evening',
          state: 'scening',
          attributes: {
            friendly_name:
              'Relax Through The Entire Upstairs Bedroom Hallway And Guest Room Entryway Before Bedtime',
          },
        },
      });

      ui.renderDesktopPinnedTile('scene.calm_evening', state.STATES['scene.calm_evening']);
      await flushDesktopPinSceneMinSync();

      expect(mockElectronAPI.syncDesktopPinContentMinBounds).toHaveBeenCalled();
      const [, updatedMinBounds] = mockElectronAPI.syncDesktopPinContentMinBounds.mock.calls.at(-1);
      expect(updatedMinBounds.width >= initialMinBounds.width).toBe(true);
      expect(updatedMinBounds.height >= initialMinBounds.height).toBe(true);
      jest.useRealTimers();
    });

    it.each([
      {
        label: 'scene',
        entityId: 'scene.red_blue',
        initial: {
          entity_id: 'scene.red_blue',
          state: 'scening',
          attributes: {
            friendly_name: 'Red & Blue',
          },
        },
        updated: {
          entity_id: 'scene.red_blue',
          state: 'scening',
          attributes: {
            friendly_name: 'Movie Time',
          },
        },
        selector: '.desktop-pin-scene-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-scene-name')?.textContent).toBe('Movie Time');
        },
      },
      {
        label: 'toggle',
        entityId: 'switch.bedroom',
        initial: {
          ...sampleStates['switch.bedroom'],
        },
        updated: {
          ...sampleStates['switch.bedroom'],
          state: 'off',
        },
        selector: '.desktop-pin-toggle-control',
        assertUpdated: (control) => {
          const action = control?.querySelector('.desktop-pin-toggle-action');
          expect(control?.dataset.state).toBe('off');
          expect(control?.querySelector('.desktop-pin-panel-meter')?.textContent.trim()).toBe(
            'Off'
          );
          // The power icon names the state in its label, as the light and fan pins' does.
          expect(action?.getAttribute('aria-label')).toBe('Off');
          expect(action?.dataset.active).toBe('false');
          expect(action?.hasAttribute('aria-pressed')).toBe(false);
        },
      },
      {
        label: 'camera',
        entityId: 'camera.front_door',
        initial: {
          ...sampleStates['camera.front_door'],
        },
        updated: {
          ...sampleStates['camera.front_door'],
          state: 'streaming',
        },
        selector: '.desktop-pin-camera-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('streaming');
          expect(control.querySelector('video')).not.toBeNull();
          expect(control.dataset.cameraPreviewRefresh).toBe('live');
        },
      },
      {
        label: 'sensor',
        entityId: 'sensor.temperature',
        initial: {
          ...sampleStates['sensor.temperature'],
        },
        updated: {
          ...sampleStates['sensor.temperature'],
          state: '23.1',
        },
        selector: '.desktop-pin-sensor-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('23.1°C');
        },
      },
      {
        label: 'binary sensor',
        entityId: 'binary_sensor.motion',
        initial: {
          ...sampleStates['binary_sensor.motion'],
        },
        updated: {
          ...sampleStates['binary_sensor.motion'],
          state: 'on',
        },
        selector: '.desktop-pin-sensor-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('on');
          // The value reads the motion sensor's own word; the raw "on" no longer repeats it.
          expect(
            control?.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi')
          ).toBeNull();
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Motion');
        },
      },
      {
        label: 'timer',
        entityId: 'timer.kitchen',
        initial: {
          entity_id: 'timer.kitchen',
          state: 'active',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '00:05:00',
          },
        },
        updated: {
          entity_id: 'timer.kitchen',
          state: 'paused',
          attributes: {
            friendly_name: 'Kitchen Timer',
            remaining: '00:02:30',
          },
        },
        selector: '.desktop-pin-timer-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('paused');
          expect(control?.querySelector('.desktop-pin-timer-name')?.textContent).toBe(
            'Kitchen Timer'
          );
          expect(control?.querySelector('.desktop-pin-timer-badge')?.textContent).toBe('Paused');
          expect(control?.querySelector('.desktop-pin-timer-readout')?.textContent).toBe('2:30');
        },
      },
      {
        label: 'action',
        entityId: 'button.refresh_router',
        initial: {
          ...sampleStates['button.refresh_router'],
        },
        updated: {
          ...sampleStates['button.refresh_router'],
          attributes: {
            friendly_name: 'Restart Router',
          },
        },
        selector: '.desktop-pin-action-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-name')?.textContent).toBe(
            'Restart Router'
          );
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Ready');
        },
      },
      {
        label: 'numeric',
        entityId: 'number.pool_target',
        initial: {
          ...sampleStates['number.water_heater_target'],
          entity_id: 'number.pool_target',
        },
        updated: {
          ...sampleStates['number.water_heater_target'],
          entity_id: 'number.pool_target',
          state: '50',
        },
        selector: '.desktop-pin-numeric-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('50°C');
        },
      },
      {
        label: 'enum',
        entityId: 'select.air_purifier_mode',
        initial: {
          ...sampleStates['select.air_purifier_mode'],
        },
        updated: {
          ...sampleStates['select.air_purifier_mode'],
          state: 'boost',
        },
        selector: '.desktop-pin-enum-control',
        assertUpdated: (control) => {
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('boost');
        },
      },
      {
        label: 'presence',
        entityId: 'person.robert',
        initial: {
          ...sampleStates['person.robert'],
        },
        updated: {
          ...sampleStates['person.robert'],
          state: 'not_home',
        },
        selector: '.desktop-pin-presence-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('not_home');
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Away');
        },
      },
      {
        label: 'weather',
        entityId: 'weather.home',
        initial: {
          ...sampleStates['weather.home'],
        },
        updated: {
          ...sampleStates['weather.home'],
          state: 'cloudy',
          attributes: {
            ...sampleStates['weather.home'].attributes,
            temperature: 19,
          },
        },
        selector: '.desktop-pin-weather-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('cloudy');
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('19°C');
        },
      },
      {
        label: 'vacuum',
        entityId: 'vacuum.roomba',
        initial: {
          entity_id: 'vacuum.roomba',
          state: 'docked',
          attributes: {
            friendly_name: 'Robot Vacuum',
          },
        },
        updated: {
          entity_id: 'vacuum.roomba',
          state: 'cleaning',
          attributes: {
            friendly_name: 'Robot Vacuum',
          },
        },
        selector: '.desktop-pin-vacuum-control',
        assertUpdated: (control) => {
          expect(control?.dataset.state).toBe('cleaning');
          expect(control?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('Cleaning');
        },
      },
    ])(
      'updates $label desktop pins in place when live data changes',
      ({ entityId, initial, updated, selector, assertUpdated }) => {
        state.setStates({
          [entityId]: initial,
        });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const originalControl = document.querySelector(`#desktop-pin-content ${selector}`);
        expect(originalControl).toBeTruthy();

        state.setStates({
          [entityId]: updated,
        });

        ui.renderDesktopPinnedTile(entityId, state.STATES[entityId], { hasSnapshot: true });

        const updatedControl = document.querySelector(`#desktop-pin-content ${selector}`);
        expect(updatedControl).toBe(originalControl);
        assertUpdated(updatedControl);
      }
    );

    it('updates script desktop pin layout in place after resize', () => {
      setDesktopPinViewport(96, 82);
      state.setStates({
        'script.goodnight': {
          entity_id: 'script.goodnight',
          state: 'off',
          attributes: {
            friendly_name: 'Goodnight',
          },
        },
      });

      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight'], {
        hasSnapshot: true,
      });

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-scene-control'
      );
      expect(originalControl).toBeTruthy();
      expect(originalControl?.dataset.layout).toBe('micro');

      setDesktopPinViewport(168, 148);
      ui.renderDesktopPinnedTile('script.goodnight', state.STATES['script.goodnight'], {
        hasSnapshot: true,
      });

      const updatedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-scene-control'
      );
      expect(updatedControl).toBe(originalControl);
      expect(updatedControl?.dataset.layout).toBe('compact');
    });

    it('keeps desktop pin control focus and slider state stable during updateEntityInUI refreshes', () => {
      state.setStates({
        'climate.thermostat': {
          ...sampleStates['climate.thermostat'],
          attributes: {
            ...sampleStates['climate.thermostat'].attributes,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 0.5,
          },
        },
      });

      ui.renderDesktopPinnedTile('climate.thermostat', state.STATES['climate.thermostat'], {
        hasSnapshot: true,
      });

      const originalControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      const originalSlider = originalControl?.querySelector('.desktop-pin-climate-slider');
      const originalCoolButton = originalControl?.querySelector(
        '.desktop-pin-climate-mode[data-action="cool"]'
      );

      expect(originalControl).toBeTruthy();
      expect(originalSlider).toBeTruthy();
      expect(originalCoolButton).toBeTruthy();

      originalSlider.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      originalSlider.value = '25.5';
      originalSlider.dispatchEvent(new Event('input', { bubbles: true }));
      originalCoolButton.focus();
      expect(document.activeElement).toBe(originalCoolButton);

      const refreshedEntity = {
        ...sampleStates['climate.thermostat'],
        state: 'cool',
        attributes: {
          ...sampleStates['climate.thermostat'].attributes,
          current_temperature: 22,
          temperature: 23,
          min_temp: 10,
          max_temp: 30,
          target_temp_step: 0.5,
        },
      };

      state.setStates({
        'climate.thermostat': refreshedEntity,
      });
      ui.updateEntityInUI(refreshedEntity);

      const updatedControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-climate-control'
      );
      const updatedSlider = updatedControl?.querySelector('.desktop-pin-climate-slider');
      const updatedCoolButton = updatedControl?.querySelector(
        '.desktop-pin-climate-mode[data-action="cool"]'
      );

      expect(updatedControl).toBe(originalControl);
      expect(updatedSlider).toBe(originalSlider);
      expect(updatedCoolButton).toBe(originalCoolButton);
      expect(updatedSlider?.value).toBe('25.5');
      expect(updatedControl?.dataset.state).toBe('cool');
      expect(updatedCoolButton?.getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(updatedCoolButton);
    });

    it('keeps desktop pin fallback transitions correct when a live tile becomes unavailable and then recovers', () => {
      state.setStates({
        'sensor.temperature': {
          ...sampleStates['sensor.temperature'],
        },
      });

      ui.renderDesktopPinnedTile('sensor.temperature', state.STATES['sensor.temperature'], {
        hasSnapshot: true,
      });

      const firstControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-sensor-control'
      );
      expect(firstControl).toBeTruthy();

      state.setStates({
        'sensor.temperature': {
          ...sampleStates['sensor.temperature'],
          state: 'unavailable',
        },
      });

      ui.renderDesktopPinnedTile('sensor.temperature', state.STATES['sensor.temperature'], {
        hasSnapshot: true,
      });

      expect(document.getElementById('desktop-pin-empty')?.dataset.state).toBe('unavailable');
      expect(document.getElementById('desktop-pin-content')?.classList.contains('hidden')).toBe(
        true
      );
      expect(document.querySelector('#desktop-pin-content .desktop-pin-sensor-control')).toBeNull();

      state.setStates({
        'sensor.temperature': {
          ...sampleStates['sensor.temperature'],
          state: '24.0',
        },
      });

      ui.renderDesktopPinnedTile('sensor.temperature', state.STATES['sensor.temperature'], {
        hasSnapshot: true,
      });

      const recoveredControl = document.querySelector(
        '#desktop-pin-content .desktop-pin-sensor-control'
      );
      expect(recoveredControl).toBeTruthy();
      expect(recoveredControl).not.toBe(firstControl);
      expect(document.getElementById('desktop-pin-empty')?.classList.contains('hidden')).toBe(true);
      expect(document.getElementById('desktop-pin-content')?.classList.contains('hidden')).toBe(
        false
      );
      // Rounded like the Quick Access tile, not printed with every digit Home Assistant sends.
      expect(recoveredControl?.querySelector('.desktop-pin-panel-value')?.textContent).toBe('24°C');
    });
  });

  describe('handleDesktopPinActionRequest', () => {
    const flushMicrotasks = async () => {
      await Promise.resolve();
      await Promise.resolve();
    };

    it('responds to correlated service-call requests after the service resolves', async () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
          },
        },
      });
      mockCallService.mockResolvedValueOnce({
        success: true,
        result: { context: { id: 'service-context' } },
      });

      ui.handleDesktopPinActionRequest({
        entityId: 'light.bedroom',
        action: 'service-call',
        requestId: 'desktop-pin-action-1',
        payload: {
          domain: 'light',
          service: 'turn_on',
          serviceData: { brightness: 180 },
        },
      });

      await flushMicrotasks();

      expect(mockCallService).toHaveBeenCalledWith('light', 'turn_on', {
        entity_id: 'light.bedroom',
        brightness: 180,
      });
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith(
        'desktop-pin-action-1',
        {
          success: true,
          result: { context: { id: 'service-context' } },
        }
      );
    });

    it('responds with failure and keeps existing toast feedback when a correlated service-call fails', async () => {
      state.setStates({
        'light.bedroom': {
          ...sampleStates['light.bedroom'],
          state: 'on',
          attributes: {
            ...sampleStates['light.bedroom'].attributes,
            friendly_name: 'Bedroom Light',
          },
        },
      });
      const serviceError = new Error('Service failed');
      serviceError.code = 'service_error';
      serviceError.details = { domain: 'light', service: 'turn_on' };
      mockCallService.mockRejectedValueOnce(serviceError);

      ui.handleDesktopPinActionRequest({
        entityId: 'light.bedroom',
        action: 'service-call',
        requestId: 'desktop-pin-action-2',
        payload: {
          domain: 'light',
          service: 'turn_on',
        },
      });

      await flushMicrotasks();

      expect(dialogs.showToast).toHaveBeenCalledWith(
        expect.stringContaining('Service failed'),
        'error',
        4000
      );
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith(
        'desktop-pin-action-2',
        {
          success: false,
          error: {
            message: 'Service failed',
            code: 'service_error',
            details: { domain: 'light', service: 'turn_on' },
          },
        }
      );
    });

    it("runs a pop-up card's button through Entity Actions and answers once it is done", async () => {
      state.setStates({
        'lock.front_door': {
          entity_id: 'lock.front_door',
          state: 'locked',
          attributes: { friendly_name: 'Front Door' },
        },
      });
      mockCallService.mockResolvedValueOnce({ success: true });

      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'entity-action',
        requestId: 'alert-popup-1',
        payload: { action: 'unlock' },
      });
      await flushMicrotasks();
      await flushMicrotasks();

      expect(mockCallService).toHaveBeenCalledWith('lock', 'unlock', {
        entity_id: 'lock.front_door',
      });
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith('alert-popup-1', {
        success: true,
      });
    });

    it("answers a pop-up card's button that ran nothing, or failed", async () => {
      state.setStates({
        'lock.front_door': {
          entity_id: 'lock.front_door',
          state: 'locked',
          attributes: { friendly_name: 'Front Door' },
        },
      });

      // A lock cannot be opened like a cover, so nothing is called.
      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'entity-action',
        requestId: 'alert-popup-2',
        payload: { action: 'open' },
      });
      await flushMicrotasks();
      expect(mockCallService).not.toHaveBeenCalled();
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith('alert-popup-2', {
        success: false,
        error: { message: 'Entity is not available' },
      });

      mockCallService.mockRejectedValueOnce(new Error('Lock jammed'));
      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'entity-action',
        requestId: 'alert-popup-3',
        payload: { action: 'unlock' },
      });
      await flushMicrotasks();
      await flushMicrotasks();
      expect(mockElectronAPI.respondDesktopPinActionRequest).toHaveBeenCalledWith('alert-popup-3', {
        success: false,
        error: { message: 'Lock jammed' },
      });
    });

    it('routes action trigger requests to input_button.press', () => {
      state.setStates({
        'input_button.tv_rewind': sampleStates['input_button.tv_rewind'],
      });

      ui.handleDesktopPinActionRequest({
        entityId: 'input_button.tv_rewind',
        action: 'trigger',
      });

      expect(mockCallService).toHaveBeenCalledWith('input_button', 'press', {
        entity_id: 'input_button.tv_rewind',
      });
    });

    it('does not toggle unsupported entities for open-details requests', () => {
      state.setStates({
        'lock.front_door': {
          entity_id: 'lock.front_door',
          state: 'locked',
          attributes: {
            friendly_name: 'Front Door',
          },
        },
      });

      ui.handleDesktopPinActionRequest({
        entityId: 'lock.front_door',
        action: 'open-details',
      });

      expect(mockCallService).not.toHaveBeenCalled();
      expect(camera.openCamera).not.toHaveBeenCalled();
    });
  });
});
