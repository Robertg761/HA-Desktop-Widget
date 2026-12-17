/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');

const {
  buildDesktopPinContextMenuTemplate,
  buildEntityHomeAssistantMenuItems,
  buildHomeAssistantDashboardUrl,
  buildHomeAssistantEntityUrl,
  normalizeHomeAssistantBaseUrl,
  supportsHomeAssistantEditUrl,
} = require('../../src/ha-deep-links.cjs');
const { normalizeDesktopPinActionRequest } = require('../../src/desktop-pin-ipc.cjs');

describe('ha-deep-links pure URL builders', () => {
  describe('normalizeHomeAssistantBaseUrl', () => {
    it('accepts http and https URLs and normalizes trailing slashes and base paths', () => {
      expect(normalizeHomeAssistantBaseUrl('http://homeassistant.local:8123')).toBe(
        'http://homeassistant.local:8123'
      );
      expect(normalizeHomeAssistantBaseUrl('https://ha.example.com/')).toBe(
        'https://ha.example.com'
      );
      expect(normalizeHomeAssistantBaseUrl('https://ha.example.com///')).toBe(
        'https://ha.example.com'
      );
      expect(normalizeHomeAssistantBaseUrl('https://ha.example.com/hass/')).toBe(
        'https://ha.example.com/hass'
      );
      expect(normalizeHomeAssistantBaseUrl('  https://ha.example.com:8443/sub/path///  ')).toBe(
        'https://ha.example.com:8443/sub/path'
      );
    });

    it('strips embedded credentials, query parameters, and fragments so tokens never leak', () => {
      expect(
        normalizeHomeAssistantBaseUrl(
          'https://admin:supersecret@ha.example.com:8123/hass/?token=abc123#frag'
        )
      ).toBe('https://ha.example.com:8123/hass');
    });

    it.each([
      ['javascript protocol', 'javascript:alert(1)'],
      ['file protocol', 'file:///etc/passwd'],
      ['data URI', 'data:text/html,<script>alert(1)</script>'],
      ['ws protocol', 'ws://homeassistant.local:8123'],
      ['wss protocol', 'wss://ha.example.com'],
      ['ftp protocol', 'ftp://ha.example.com'],
      ['custom ha protocol', 'ha://camera/camera.front'],
      ['mailto protocol', 'mailto:user@example.com'],
      ['malformed URL', 'not a url'],
      ['placeholder URL', 'YOUR_HOME_ASSISTANT_URL'],
      ['empty string', ''],
      ['whitespace only', '   '],
      ['null', null],
      ['undefined', undefined],
      ['number', 8123],
      ['control char', 'https://ha.example.com/\nfoo'],
    ])('rejects %s', (_label, input) => {
      expect(normalizeHomeAssistantBaseUrl(input)).toBeNull();
    });
  });

  describe('buildHomeAssistantDashboardUrl', () => {
    it('builds root and relative dashboard paths with and without a base path', () => {
      expect(buildHomeAssistantDashboardUrl('https://ha.example.com')).toBe(
        'https://ha.example.com/'
      );
      expect(buildHomeAssistantDashboardUrl('https://ha.example.com/hass/', '/')).toBe(
        'https://ha.example.com/hass/'
      );
      expect(buildHomeAssistantDashboardUrl('https://ha.example.com/hass', 'config/entities')).toBe(
        'https://ha.example.com/hass/config/entities'
      );
      expect(buildHomeAssistantDashboardUrl('https://ha.example.com/', '/lovelace/living')).toBe(
        'https://ha.example.com/lovelace/living'
      );
    });

    it('rejects protocol-relative, cross-origin, backslash, and control-char paths', () => {
      expect(buildHomeAssistantDashboardUrl('https://ha.example.com', '//evil.example')).toBeNull();
      expect(
        buildHomeAssistantDashboardUrl('https://ha.example.com', 'https://evil.example/steal')
      ).toBeNull();
      expect(
        buildHomeAssistantDashboardUrl('https://ha.example.com', 'javascript:alert(1)')
      ).toBeNull();
      expect(buildHomeAssistantDashboardUrl('https://ha.example.com', '\\evil.example')).toBeNull();
      expect(buildHomeAssistantDashboardUrl('https://ha.example.com', '/bad\r\npath')).toBeNull();
    });
  });

  describe('buildHomeAssistantEntityUrl', () => {
    it('builds ?more-info deep links for entity IDs and entity objects', () => {
      expect(buildHomeAssistantEntityUrl('http://ha.local:8123/', 'light.living_room')).toBe(
        'http://ha.local:8123/?more-info-entity-id=light.living_room'
      );
      expect(
        buildHomeAssistantEntityUrl('https://ha.example.com/hass/', {
          entity_id: 'sensor.outdoor_temp',
          state: '22',
        })
      ).toBe('https://ha.example.com/hass/?more-info-entity-id=sensor.outdoor_temp');
    });

    it('encodes special characters in entity IDs and editor IDs', () => {
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', 'sensor.temp+a&b=1#x')).toBe(
        'https://ha.example.com/?more-info-entity-id=sensor.temp%2Ba%26b%3D1%23x'
      );
      expect(
        buildHomeAssistantEntityUrl(
          'https://ha.example.com/hass',
          { entity_id: 'automation.morning', attributes: { id: 'auto/1?a=b&c=d' } },
          { mode: 'edit' }
        )
      ).toBe('https://ha.example.com/hass/config/automation/edit/auto%2F1%3Fa%3Db%26c%3Dd');
    });

    it('builds edit links for automations, scripts, and scenes and falls back cleanly', () => {
      const autoWithId = {
        entity_id: 'automation.morning_lights',
        attributes: { id: '1700000001234' },
      };
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', autoWithId)).toBe(
        'https://ha.example.com/?more-info-entity-id=automation.morning_lights'
      );
      expect(
        buildHomeAssistantEntityUrl('https://ha.example.com', autoWithId, { mode: 'edit' })
      ).toBe('https://ha.example.com/config/automation/edit/1700000001234');

      // Numeric automation IDs are supported too.
      expect(
        buildHomeAssistantEntityUrl(
          'https://ha.example.com',
          { entity_id: 'automation.numeric', attributes: { id: 42 } },
          { mode: 'edit' }
        )
      ).toBe('https://ha.example.com/config/automation/edit/42');

      // Automation without attributes.id falls back to more-info.
      expect(
        buildHomeAssistantEntityUrl(
          'https://ha.example.com',
          { entity_id: 'automation.yaml_only', attributes: {} },
          { mode: 'edit' }
        )
      ).toBe('https://ha.example.com/?more-info-entity-id=automation.yaml_only');

      // Scripts use objectId for edit mode and more-info for view mode.
      expect(
        buildHomeAssistantEntityUrl('https://ha.example.com', 'script.bedtime_routine', {
          mode: 'edit',
        })
      ).toBe('https://ha.example.com/config/script/edit/bedtime_routine');
      expect(
        buildHomeAssistantEntityUrl('https://ha.example.com', 'script.bedtime_routine', {
          mode: 'view',
        })
      ).toBe('https://ha.example.com/?more-info-entity-id=script.bedtime_routine');

      // Scenes with attributes.id use /config/scene/edit/<id>, otherwise fall back.
      expect(
        buildHomeAssistantEntityUrl(
          'https://ha.example.com',
          { entity_id: 'scene.movie', attributes: { id: 'scene_42' } },
          { mode: 'edit' }
        )
      ).toBe('https://ha.example.com/config/scene/edit/scene_42');
      expect(
        buildHomeAssistantEntityUrl('https://ha.example.com', 'scene.movie', { mode: 'edit' })
      ).toBe('https://ha.example.com/?more-info-entity-id=scene.movie');

      // Non-editable domains fall back to more-info even when mode: 'edit' is passed.
      expect(
        buildHomeAssistantEntityUrl('https://ha.example.com', 'light.kitchen', { mode: 'edit' })
      ).toBe('https://ha.example.com/?more-info-entity-id=light.kitchen');
    });

    it('rejects malformed entity IDs and unsafe base URLs', () => {
      expect(buildHomeAssistantEntityUrl('javascript:alert(1)', 'light.kitchen')).toBeNull();
      expect(buildHomeAssistantEntityUrl('file:///etc/passwd', 'light.kitchen')).toBeNull();
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', '')).toBeNull();
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', 'light')).toBeNull();
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', '.kitchen')).toBeNull();
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', 'light.')).toBeNull();
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', 'light.bad id')).toBeNull();
      expect(buildHomeAssistantEntityUrl('https://ha.example.com', null)).toBeNull();
    });
  });

  describe('supportsHomeAssistantEditUrl', () => {
    it('identifies editable automations, scripts, and scenes accurately', () => {
      expect(
        supportsHomeAssistantEditUrl({ entity_id: 'automation.a', attributes: { id: '1' } })
      ).toBe(true);
      expect(supportsHomeAssistantEditUrl({ entity_id: 'automation.a', attributes: {} })).toBe(
        false
      );
      expect(supportsHomeAssistantEditUrl('script.goodnight')).toBe(true);
      expect(
        supportsHomeAssistantEditUrl({ entity_id: 'scene.cozy', attributes: { id: '2' } })
      ).toBe(true);
      expect(supportsHomeAssistantEditUrl('scene.cozy')).toBe(false);
      expect(supportsHomeAssistantEditUrl('light.desk')).toBe(false);
      expect(supportsHomeAssistantEditUrl(null)).toBe(false);
    });
  });

  describe('context menu builders', () => {
    it('builds Open and optional Edit menu items and wires click handlers', () => {
      const openUrl = jest.fn();
      const lightItems = buildEntityHomeAssistantMenuItems({
        baseUrl: 'https://ha.example.com',
        entity: 'light.desk',
        openUrl,
      });
      expect(lightItems.map((item) => item.label)).toEqual(['Open in Home Assistant']);
      lightItems[0].click();
      expect(openUrl).toHaveBeenCalledWith(
        'https://ha.example.com/?more-info-entity-id=light.desk'
      );

      openUrl.mockClear();
      const autoItems = buildEntityHomeAssistantMenuItems({
        baseUrl: 'https://ha.example.com',
        entity: { entity_id: 'automation.welcome', attributes: { id: 'auto_1' } },
        openUrl,
      });
      expect(autoItems.map((item) => item.label)).toEqual([
        'Open in Home Assistant',
        'Edit in Home Assistant',
      ]);
      autoItems[0].click();
      autoItems[1].click();
      expect(openUrl.mock.calls).toEqual([
        ['https://ha.example.com/?more-info-entity-id=automation.welcome'],
        ['https://ha.example.com/config/automation/edit/auto_1'],
      ]);

      expect(
        buildEntityHomeAssistantMenuItems({
          baseUrl: 'javascript:alert(1)',
          entity: 'light.desk',
          openUrl,
        })
      ).toEqual([]);
    });

    it('builds desktop pin context menu with Open in Home Assistant, Open widget, and Unpin', () => {
      const openUrl = jest.fn();
      const onFocusMain = jest.fn();
      const onUnpin = jest.fn();

      const template = buildDesktopPinContextMenuTemplate({
        baseUrl: 'http://ha.local:8123',
        entity: { entity_id: 'script.party' },
        openUrl,
        onFocusMain,
        onUnpin,
      });
      expect(template.map((item) => item.label || item.type)).toEqual([
        'Open in Home Assistant',
        'Edit in Home Assistant',
        'separator',
        'Open widget',
        'Unpin from Desktop',
      ]);

      template[0].click();
      template[1].click();
      template[3].click();
      template[4].click();
      expect(openUrl).toHaveBeenNthCalledWith(
        1,
        'http://ha.local:8123/?more-info-entity-id=script.party'
      );
      expect(openUrl).toHaveBeenNthCalledWith(2, 'http://ha.local:8123/config/script/edit/party');
      expect(onFocusMain).toHaveBeenCalledTimes(1);
      expect(onUnpin).toHaveBeenCalledTimes(1);

      // Without a valid baseUrl, no HA items or leading separator appear.
      const withoutUrl = buildDesktopPinContextMenuTemplate({
        baseUrl: '',
        entity: 'light.desk',
        openUrl,
        onFocusMain,
        onUnpin,
      });
      expect(withoutUrl.map((item) => item.label || item.type)).toEqual([
        'Open widget',
        'Unpin from Desktop',
      ]);
    });
  });

  describe('desktop pin IPC action normalization', () => {
    it('allows show-context-menu and open-in-home-assistant without trusting arbitrary URLs', () => {
      expect(normalizeDesktopPinActionRequest('light.desk', 'show-context-menu')).toEqual({
        success: true,
        entityId: 'light.desk',
        action: 'show-context-menu',
        payload: {},
      });
      expect(
        normalizeDesktopPinActionRequest('automation.wake', 'open-in-home-assistant', {
          mode: 'edit',
          url: 'https://evil.example',
        })
      ).toEqual({
        success: true,
        entityId: 'automation.wake',
        action: 'open-in-home-assistant',
        payload: { mode: 'edit' },
      });
      expect(
        normalizeDesktopPinActionRequest('light.desk', 'open-in-home-assistant', {
          mode: 'arbitrary',
        })
      ).toEqual({
        success: true,
        entityId: 'light.desk',
        action: 'open-in-home-assistant',
        payload: { mode: 'view' },
      });
      expect(normalizeDesktopPinActionRequest('light.desk', 'open-external')).toEqual({
        success: false,
        error: 'Unauthorized desktop pin action',
      });
    });
  });
});

describe('renderer deep-link helpers and UI wiring', () => {
  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '';
    delete window.electronAPI;
  });

  it('attaches an accessible Open in Home Assistant header button and opens the active URL', async () => {
    const openExternal = jest.fn(async () => ({ success: true }));
    window.electronAPI = { openExternal };

    const state = require('../../src/state.js').default;
    const websocket = require('../../src/websocket.js').default;
    const {
      attachOpenInHomeAssistantHeaderButton,
      openEntityInHomeAssistant,
      openHomeAssistantDashboard,
    } = require('../../src/ha-open-link.js');

    state.setConfig({
      homeAssistant: {
        url: 'http://ha.local:8123',
        fallbackUrl: 'https://remote.ha.example',
        token: 'secret-token',
      },
    });
    state.setStates({
      'light.desk': { entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk' } },
    });
    const activeUrlSpy = jest
      .spyOn(websocket, 'getActiveUrl')
      .mockReturnValue('https://remote.ha.example');

    const modal = document.createElement('div');
    modal.innerHTML = `
      <div class="modal-content">
        <div class="modal-header">
          <h2>Desk</h2>
          <button class="close-btn" type="button">×</button>
        </div>
        <div class="modal-body"></div>
      </div>
    `;
    document.body.appendChild(modal);

    const link = attachOpenInHomeAssistantHeaderButton(modal, state.STATES['light.desk']);
    expect(link).toBeTruthy();
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe(
      'https://remote.ha.example/?more-info-entity-id=light.desk'
    );
    expect(link.getAttribute('aria-label')).toBe('Open in Home Assistant');
    expect(link.querySelector('svg')?.dataset.icon).toBe('external-link');
    expect(modal.querySelector('.modal-header-actions .close-btn')).toBeTruthy();

    link.click();
    await Promise.resolve();
    expect(openExternal).toHaveBeenCalledWith(
      'https://remote.ha.example/?more-info-entity-id=light.desk'
    );

    openExternal.mockClear();
    await openHomeAssistantDashboard('/');
    expect(openExternal).toHaveBeenCalledWith('https://remote.ha.example/');

    openExternal.mockClear();
    await openEntityInHomeAssistant(
      {
        entity_id: 'automation.morning',
        attributes: { id: 'a1' },
      },
      { mode: 'edit' }
    );
    expect(openExternal).toHaveBeenCalledWith(
      'https://remote.ha.example/config/automation/edit/a1'
    );

    activeUrlSpy.mockRestore();
  });

  it('omits header button and shows a warning toast when no valid HA URL is configured', async () => {
    const openExternal = jest.fn(async () => ({ success: true }));
    window.electronAPI = { openExternal };

    const state = require('../../src/state.js').default;
    const dialogs = require('../../src/dialogs.js');
    const toastSpy = jest.spyOn(dialogs, 'showToast').mockImplementation(() => {});
    const {
      attachOpenInHomeAssistantHeaderButton,
      openEntityInHomeAssistant,
    } = require('../../src/ha-open-link.js');

    state.setConfig({ homeAssistant: { url: 'javascript:alert(1)' } });
    const modal = document.createElement('div');
    modal.innerHTML = `<div class="modal-header"><h2>Desk</h2><button class="close-btn">×</button></div>`;

    expect(attachOpenInHomeAssistantHeaderButton(modal, 'light.desk')).toBeNull();
    expect(modal.querySelector('.modal-ha-link')).toBeNull();

    const result = await openEntityInHomeAssistant('light.desk');
    expect(result.success).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
    expect(toastSpy).toHaveBeenCalledWith('Home Assistant URL is not configured.', 'warning', 3000);
    toastSpy.mockRestore();
  });

  it('supports opening highlighted entities in Home Assistant from Command Search via Ctrl+Enter and row icon', async () => {
    const originalRequestAnimationFrame = global.requestAnimationFrame;
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    global.requestAnimationFrame = (callback) => callback();
    HTMLElement.prototype.scrollIntoView = jest.fn();

    const openExternal = jest.fn(async () => ({ success: true }));
    window.electronAPI = { openExternal };

    try {
      const state = require('../../src/state.js').default;
      const palette = require('../../src/command-palette.js');

      state.setConfig({
        homeAssistant: { url: 'https://ha.example.com', token: 'secret' },
        customTabs: [{ id: 'default', name: 'Home', entityIds: ['light.desk'] }],
        activeTabId: 'default',
        ui: { rightNowPage: false },
      });
      state.setStates({
        'light.desk': {
          entity_id: 'light.desk',
          state: 'on',
          attributes: { friendly_name: 'Desk Lamp' },
        },
        'automation.morning': {
          entity_id: 'automation.morning',
          state: 'on',
          attributes: { friendly_name: 'Morning Routine', id: 'morning_42' },
        },
      });

      palette.openCommandPalette();
      const input = document.querySelector('.command-palette-input');
      input.value = 'Desk Lamp';
      input.dispatchEvent(new Event('input'));

      // Inline row icon click opens entity in HA.
      const haIcon = document.querySelector(
        '.command-palette-result-ha-link[data-open-in-ha="light.desk"]'
      );
      expect(haIcon).toBeTruthy();
      haIcon.click();
      await Promise.resolve();
      expect(openExternal).toHaveBeenCalledWith(
        'https://ha.example.com/?more-info-entity-id=light.desk'
      );

      // Ctrl+Shift+Enter on an automation opens its editor directly.
      openExternal.mockClear();
      palette.openCommandPalette();
      input.value = 'Morning Routine';
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
      await Promise.resolve();
      expect(openExternal).toHaveBeenCalledWith(
        'https://ha.example.com/config/automation/edit/morning_42'
      );
    } finally {
      global.requestAnimationFrame = originalRequestAnimationFrame;
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('wires UI tile and desktop pin context menus through ui.js', () => {
    const showEntityTileMenu = jest.fn(async () => ({ success: true }));
    const requestDesktopPinAction = jest.fn(async () => ({ success: true }));
    window.electronAPI = {
      showEntityTileMenu,
      requestDesktopPinAction,
      openExternal: jest.fn(async () => ({ success: true })),
    };

    document.body.innerHTML = `
      <div id="quick-access-tabs"></div>
      <div id="quick-controls"></div>
      <div id="desktop-pin-app">
        <div id="desktop-pin-content"></div>
        <div id="desktop-pin-empty" class="hidden"></div>
      </div>
    `;

    const state = require('../../src/state.js').default;
    const ui = require('../../src/ui.js');

    const automationEntity = {
      entity_id: 'automation.evening_lights',
      state: 'on',
      attributes: { friendly_name: 'Evening Lights', id: 'auto_evening_9' },
    };
    const lightEntity = {
      entity_id: 'light.desk',
      state: 'on',
      attributes: { friendly_name: 'Desk Lamp' },
    };
    state.setConfig({
      homeAssistant: { url: 'https://ha.example.com', token: 'secret' },
      customTabs: [
        { id: 'home', name: 'Home', entityIds: ['automation.evening_lights', 'light.desk'] },
      ],
      activeTabId: 'home',
      favoriteEntities: ['automation.evening_lights', 'light.desk'],
    });
    state.setStates({
      'automation.evening_lights': automationEntity,
      'light.desk': lightEntity,
    });

    ui.renderActiveTab();
    const tile = document.querySelector(
      '#quick-controls [data-entity-id="automation.evening_lights"]'
    );
    expect(tile).toBeTruthy();
    tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

    expect(showEntityTileMenu).toHaveBeenCalledWith(
      'automation.evening_lights',
      expect.objectContaining({ haEditId: 'auto_evening_9' }),
      []
    );

    // Desktop pin tile right-click requests the desktop pin context menu for its entity.
    ui.renderDesktopPinnedTile('light.desk', lightEntity, { hasSnapshot: true });
    const pinTile = document.querySelector('#desktop-pin-content [data-entity-id="light.desk"]');
    expect(pinTile).toBeTruthy();
    pinTile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(requestDesktopPinAction).toHaveBeenCalledWith('light.desk', 'show-context-menu');
  });

  it('wires native tile and desktop pin context menus in main.js', () => {
    const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
    expect(mainSource).toContain('buildEntityHomeAssistantMenuItems');
    expect(mainSource).toContain('buildDesktopPinContextMenuTemplate');
    expect(mainSource).toContain("normalizedAction === 'show-context-menu'");
    expect(mainSource).toContain("normalizedAction === 'open-in-home-assistant'");
  });
});
