/**
 * @jest-environment jsdom
 */

// The Next card driven through its own interface: offer(), sync() and what it shows, with main
// (window.electronAPI), the config store and the storage replaced by stand-ins. The whole first
// run, with the same card inside the renderer, is covered by renderer-first-run.test.js.

jest.mock('../../src/i18n.js', () => ({
  __esModule: true,
  t: (key, vars = {}) => key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(vars[name] ?? '')),
  getLocaleState: () => ({ activeLocale: global.testLocale || 'en' }),
}));
jest.mock('../../src/logger.js', () => ({
  __esModule: true,
  default: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../src/dialogs.js', () => ({ __esModule: true, showToast: jest.fn() }));

const dialogs = require('../../src/dialogs.js');
const { createNextStepsCard, SUGGESTED_POPUP_HOTKEY } = require('../../src/next-steps-card.js');

const flushAsync = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const connected = (extra = {}) => ({
  homeAssistant: { url: 'http://ha.local:8123', token: 'access', authMethod: 'oauth' },
  updates: { autoUpdate: true, anonymousUsagePing: false },
  ...extra,
});

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: jest.fn((key) => (values.has(key) ? values.get(key) : null)),
    setItem: jest.fn((key, value) => values.set(key, String(value))),
    values,
  };
}

function setup({
  config = connected(),
  entities = true,
  offered = true,
  platform = 'win32',
  desktop = { hyprland: false, layerMode: false },
  hotkeyAvailable = true,
  login = { openAtLogin: false, supported: true },
  storage = memoryStorage(offered ? { 'ha-widget:next-steps': 'offered' } : {}),
} = {}) {
  let current = config;
  const app = {
    getConfig: () => current,
    hasDashboardEntities: jest.fn(() => entities),
    // As the config store does: a patch of top-level keys, or a function that edits a copy.
    updateConfig: jest.fn(async (change) => {
      const next = JSON.parse(JSON.stringify(current));
      if (typeof change === 'function') change(next);
      else Object.assign(next, change);
      current = next;
      return next;
    }),
    openHotkeySettings: jest.fn(),
    storage,
  };
  window.electronAPI = {
    platform,
    getDesktopInfo: jest.fn(async () => desktop),
    getDesktopIntegration: jest.fn(async () => ({})),
    isPopupHotkeyAvailable: jest.fn(async () => hotkeyAvailable),
    registerPopupHotkey: jest.fn(async () => ({ success: true })),
    getLoginItemSettings: jest.fn(async () => login),
    setLoginItemSettings: jest.fn(async () => ({ success: true })),
  };
  const card = createNextStepsCard(app);
  return {
    card,
    app,
    storage,
    setConfig: (next) => (current = next),
    getConfig: () => current,
    setEntities: (value) => app.hasDashboardEntities.mockReturnValue(value),
  };
}

const cardElement = () => document.getElementById('next-steps-card');
const cardText = () => cardElement()?.textContent || '';
const button = (label) =>
  Array.from(document.querySelectorAll('#next-steps-card button')).find(
    (candidate) => candidate.textContent === label
  );
const click = async (label) => {
  const target = button(label);
  expect(target).toBeTruthy();
  target.click();
  await flushAsync();
};
const tick = async (id) => {
  document.getElementById(id).click();
  await flushAsync();
};
// The first sync asks main what the card is drawn from; the card arrives with the answers.
const show = async (card, options) => {
  card.sync(options);
  await flushAsync();
};

describe('Next card', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<div class="widget-content"><div class="controls-section"></div></div>';
    global.testLocale = 'en';
    dialogs.showToast.mockClear();
  });

  afterEach(() => {
    delete window.electronAPI;
    delete global.testLocale;
  });

  describe('who gets it', () => {
    it('shows under the tiles of a new install once a page has any', async () => {
      const { card } = setup();

      await show(card);

      expect(card.visible).toBe(true);
      expect(cardElement().parentElement.lastElementChild).toBe(cardElement());
      expect(cardElement().querySelector('h3').textContent).toBe('What to try next');
      expect(cardElement().getAttribute('aria-labelledby')).toBe(
        cardElement().querySelector('h3').id
      );
    });

    it('is never shown to a setup the wizard did not offer it to', async () => {
      const { card, storage } = setup({ offered: false });

      await show(card);

      expect(card.visible).toBe(false);
      // Nor is main asked anything on its account.
      expect(window.electronAPI.getLoginItemSettings).not.toHaveBeenCalled();
      expect(storage.setItem).not.toHaveBeenCalled();
    });

    it('waits for the first page: nothing under an empty dashboard', async () => {
      const { card, setEntities } = setup({ entities: false });

      await show(card);
      expect(card.visible).toBe(false);

      setEntities(true);
      expect(card.sync()).toBe(true);
    });

    it('keeps away while the renderer says so, and with no connection saved', async () => {
      const { card, setConfig } = setup();
      await show(card);

      expect(card.sync({ blocked: true })).toBe(false);
      expect(cardElement()).toBeNull();

      expect(card.sync()).toBe(true);
      setConfig({ homeAssistant: { url: '', token: '' } });
      expect(card.sync()).toBe(false);
      expect(cardElement()).toBeNull();
    });

    it('is not drawn when it was blocked by the time main answered', async () => {
      const { card } = setup();
      card.sync();
      card.sync({ blocked: true });

      await flushAsync();

      expect(card.visible).toBe(false);
    });

    it('asks main once, however often it is synced', async () => {
      const { card } = setup();

      card.sync();
      card.sync();
      await flushAsync();
      card.sync();

      expect(window.electronAPI.getLoginItemSettings).toHaveBeenCalledTimes(1);
      expect(document.querySelectorAll('#next-steps-card')).toHaveLength(1);
    });

    it('stays the last thing on the page when something is drawn after it', async () => {
      const { card } = setup();
      await show(card);
      const panel = document.createElement('div');
      document.querySelector('.widget-content').appendChild(panel);

      card.sync();

      expect(document.querySelector('.widget-content').lastElementChild).toBe(cardElement());
    });
  });

  describe('bringing itself into view', () => {
    let scrollIntoView;
    beforeEach(() => {
      scrollIntoView = jest.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
    });
    afterEach(() => {
      delete Element.prototype.scrollIntoView;
    });

    it('goes to the card the first time it shows, and remembers that it did', async () => {
      const { card, storage } = setup();

      await show(card);

      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(cardElement());
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(storage.values.get('ha-widget:next-steps')).toBe('shown');
    });

    it('leaves the page alone when the card comes back after a reconnect', async () => {
      const { card } = setup();
      await show(card);

      card.sync({ blocked: true });
      expect(card.visible).toBe(false);
      card.sync({ blocked: false });

      expect(card.visible).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('shows in a later run without moving the page', async () => {
      const storage = memoryStorage({ 'ha-widget:next-steps': 'shown' });
      const { card } = setup({ storage });

      await show(card);

      expect(card.visible).toBe(true);
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('goes to the card once a run when the storage cannot be written', async () => {
      const storage = memoryStorage({ 'ha-widget:next-steps': 'offered' });
      storage.setItem.mockImplementation(() => {
        throw new Error('full');
      });
      const { card } = setup({ storage });
      await show(card);

      card.sync({ blocked: true });
      card.sync();

      expect(card.visible).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });
  });

  describe('asking main again', () => {
    it('follows what was changed outside the card: start at login, a tray host', async () => {
      const { card } = setup({
        platform: 'linux',
        desktop: { hyprland: false, layerMode: false, trayMissing: true },
      });
      await show(card);
      expect(document.getElementById('next-steps-start-at-login').checked).toBe(false);
      expect(cardText()).toContain('Open it from your app launcher');

      window.electronAPI.getLoginItemSettings.mockResolvedValue({
        openAtLogin: true,
        supported: true,
      });
      window.electronAPI.getDesktopInfo.mockResolvedValue({
        hyprland: false,
        layerMode: false,
        trayMissing: false,
      });
      await card.refresh();
      card.sync();

      expect(document.getElementById('next-steps-start-at-login').checked).toBe(true);
      expect(cardText()).toContain('Closing the window leaves the widget running in the tray.');
      expect(document.querySelectorAll('#next-steps-card')).toHaveLength(1);
    });

    it('draws nothing again when the answers are the same', async () => {
      const { card } = setup();
      await show(card);
      const first = cardElement();

      await card.refresh();
      card.sync();

      expect(cardElement()).toBe(first);
    });

    it('asks once for refreshes that overlap', async () => {
      const { card } = setup();
      await show(card);
      window.electronAPI.getDesktopInfo.mockClear();

      await Promise.all([card.refresh(), card.refresh()]);

      expect(window.electronAPI.getDesktopInfo).toHaveBeenCalledTimes(1);
      await card.refresh();
      expect(window.electronAPI.getDesktopInfo).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a setup it was never offered to', { offered: false }],
      ['a card that was dismissed', { storage: 'dismissed' }],
    ])('asks main nothing for %s', async (_, options) => {
      const { card } = setup(
        options.storage
          ? { storage: memoryStorage({ 'ha-widget:next-steps': options.storage }) }
          : options
      );
      await show(card);

      await card.refresh();

      expect(window.electronAPI.getDesktopInfo).not.toHaveBeenCalled();
      expect(window.electronAPI.getLoginItemSettings).not.toHaveBeenCalled();
    });

    it('asks nothing before the card has shown once', async () => {
      const { card } = setup();

      await card.refresh();

      expect(window.electronAPI.getDesktopInfo).not.toHaveBeenCalled();
    });
  });

  describe('the offer and the dismissal', () => {
    it('records the offer on this computer', () => {
      const { card, storage } = setup({ offered: false });

      expect(card.offer()).toBe(true);

      expect(storage.values.get('ha-widget:next-steps')).toBe('offered');
    });

    it('says it is still on offer once it has been seen, and keeps that', () => {
      const storage = memoryStorage({ 'ha-widget:next-steps': 'shown' });
      const { card } = setup({ storage });

      expect(card.offer()).toBe(true);

      expect(storage.values.get('ha-widget:next-steps')).toBe('shown');
    });

    it('hands the keyboard to the open page when Got it had it', async () => {
      document.body.insertAdjacentHTML(
        'afterbegin',
        '<button class="quick-access-tab-link" aria-selected="true">Home</button>'
      );
      const { card } = setup();
      await show(card);
      button('Got it').focus();

      await click('Got it');

      expect(document.activeElement).toBe(document.querySelector('.quick-access-tab-link'));
    });

    it('hands it to the first tile when there are no page tabs', async () => {
      document
        .querySelector('.controls-section')
        .insertAdjacentHTML(
          'beforeend',
          '<div id="quick-controls"><div class="control-item" tabindex="0">Lamp</div></div>'
        );
      const { card } = setup();
      await show(card);
      button('Got it').focus();

      await click('Got it');

      expect(document.activeElement).toBe(document.querySelector('.control-item'));
    });

    it('leaves the keyboard where it is when it was not in the card', async () => {
      document.body.insertAdjacentHTML(
        'afterbegin',
        '<button class="quick-access-tab-link" aria-selected="true">Home</button><input id="elsewhere" />'
      );
      const { card } = setup();
      await show(card);
      document.getElementById('elsewhere').focus();

      await click('Got it');

      expect(document.activeElement).toBe(document.getElementById('elsewhere'));
    });

    it('is dismissed for good by Got it', async () => {
      const { card, storage, app } = setup();
      await show(card);

      await click('Got it');

      expect(card.visible).toBe(false);
      expect(storage.values.get('ha-widget:next-steps')).toBe('dismissed');
      expect(card.sync()).toBe(false);
      // Dismissing changes no setting.
      expect(app.updateConfig).not.toHaveBeenCalled();
      expect(window.electronAPI.setLoginItemSettings).not.toHaveBeenCalled();
      expect(window.electronAPI.registerPopupHotkey).not.toHaveBeenCalled();
    });

    it('does not come back when the wizard shows again after a dismissal', async () => {
      const { card, storage } = setup();
      await show(card);
      await click('Got it');

      expect(card.offer()).toBe(false);
      expect(storage.values.get('ha-widget:next-steps')).toBe('dismissed');
      expect(card.sync()).toBe(false);
    });

    it('is still dismissed in a later run', async () => {
      const storage = memoryStorage({ 'ha-widget:next-steps': 'dismissed' });
      const { card } = setup({ storage });

      await show(card);

      expect(card.visible).toBe(false);
    });

    it('stays dismissed for this run when the storage cannot be written', async () => {
      const storage = memoryStorage({ 'ha-widget:next-steps': 'offered' });
      const { card } = setup({ storage });
      await show(card);
      storage.setItem.mockImplementation(() => {
        throw new Error('full');
      });

      await click('Got it');

      expect(card.sync()).toBe(false);
    });

    it('shows nothing when the storage cannot be read', async () => {
      const storage = {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: jest.fn(),
      };
      const { card } = setup({ storage });

      await show(card);

      expect(card.visible).toBe(false);
    });
  });

  describe('what it says', () => {
    it('names pins, the search, the Right now page and where the app goes', async () => {
      const { card } = setup();

      await show(card);

      expect(cardText()).toContain('Right-click a tile to pin it to your desktop.');
      expect(cardText()).toContain(
        'Press Ctrl+K to search entities, run commands and switch pages.'
      );
      expect(cardText()).toContain(
        'The Right now page gathers what is on and what needs you, from every page.'
      );
      expect(cardText()).toContain(
        'Closing the window leaves the widget running in the notification area, by the clock or under the ^ arrow there.'
      );
    });

    it.each([
      ['darwin', 'Closing the window leaves the widget running in the menu bar.', 'Cmd+K'],
      ['linux', 'Closing the window leaves the widget running in the tray.', 'Ctrl+K'],
    ])('says it in the words of %s', async (platform, trayLine, shortcut) => {
      const { card } = setup({ platform });

      await show(card);

      expect(cardText()).toContain(trayLine);
      expect(cardText()).toContain(`Press ${shortcut} to search`);
    });

    it('points at the app launcher on a Linux desktop with no tray to find it in', async () => {
      const { card } = setup({
        platform: 'linux',
        desktop: { hyprland: false, layerMode: false, trayMissing: true },
      });

      await show(card);

      expect(cardText()).toContain(
        'Closing the window leaves the widget running. Open it from your app launcher to bring it back.'
      );
      expect(cardText()).not.toContain('in the tray');
    });

    it('leaves the Right now page out when it is switched off', async () => {
      const { card } = setup({ config: connected({ ui: { rightNowPage: false } }) });

      await show(card);

      expect(cardText()).not.toContain('Right now');
    });

    it('is drawn again in a new language, and when a setting it names changes', async () => {
      const { card, setConfig } = setup();
      await show(card);
      const first = cardElement();

      card.sync();
      expect(cardElement()).toBe(first);

      global.testLocale = 'de';
      card.sync();
      const second = cardElement();
      expect(second).not.toBe(first);
      expect(document.querySelectorAll('#next-steps-card')).toHaveLength(1);

      setConfig(connected({ popupHotkey: 'Alt+Space' }));
      card.sync();
      expect(cardElement()).not.toBe(second);
      expect(cardText()).toContain('Your popup hotkey is Alt+Space');
    });

    it('keeps the keyboard on Got it when the card is drawn again', async () => {
      const { card } = setup();
      await show(card);
      button('Got it').focus();

      global.testLocale = 'de';
      card.sync();

      expect(document.activeElement).toBe(button('Got it'));
    });
  });

  describe('the popup hotkey', () => {
    it('is set with one click', async () => {
      const { card, app, getConfig } = setup();
      await show(card);

      expect(SUGGESTED_POPUP_HOTKEY).toBe('Ctrl+Shift+Space');
      await click('Use Ctrl+Shift+Space');

      expect(window.electronAPI.registerPopupHotkey).toHaveBeenCalledWith('Ctrl+Shift+Space');
      // Main has saved it; the renderer's copy follows without a second save.
      expect(app.updateConfig).toHaveBeenCalledWith(expect.any(Function), { persist: false });
      expect(getConfig().popupHotkey).toBe('Ctrl+Shift+Space');
      expect(dialogs.showToast).toHaveBeenCalledWith(
        'Popup hotkey set to Ctrl+Shift+Space',
        'success'
      );
      // Drawn again by the card itself: a change that is not saved redraws nothing else.
      expect(button('Use Ctrl+Shift+Space')).toBeUndefined();
      expect(cardText()).toContain('Your popup hotkey is Ctrl+Shift+Space');
    });

    it('says a binding is still to copy when main reports one is needed', async () => {
      const { card } = setup();
      window.electronAPI.registerPopupHotkey.mockResolvedValue({
        success: true,
        binding: { requiresCompositorBinding: true },
      });
      await show(card);

      await click('Use Ctrl+Shift+Space');

      expect(dialogs.showToast).toHaveBeenCalledWith(
        'Shortcut target registered. Copy its binding from the Hyprland shortcuts panel.',
        'success'
      );
    });

    it('registers nothing until the button is pressed', async () => {
      const { card } = setup();

      await show(card);

      expect(window.electronAPI.registerPopupHotkey).not.toHaveBeenCalled();
    });

    it('says on macOS, before the click, that Accessibility will be asked for', async () => {
      const { card } = setup({
        platform: 'darwin',
        desktop: { hyprland: false, layerMode: false, accessibilityGranted: false },
      });

      await show(card);

      expect(window.electronAPI.registerPopupHotkey).not.toHaveBeenCalled();
      const item = cardElement().querySelector('.next-steps-hotkey');
      expect(item.textContent).toContain(
        'macOS will ask you to allow HA Desktop Widget under Accessibility so the hotkey works.'
      );
      // The line stands above the button it is about.
      const line = Array.from(item.querySelectorAll('p')).find((p) =>
        p.textContent.startsWith('macOS will ask')
      );
      expect(
        line.compareDocumentPosition(button('Use Control+Shift+Space')) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      // And is read with it.
      expect(button('Use Control+Shift+Space').getAttribute('aria-describedby')).toBe(line.id);
    });

    it('does not say so on a Mac that already allows it', async () => {
      const { card } = setup({
        platform: 'darwin',
        desktop: { hyprland: false, layerMode: false, accessibilityGranted: true },
      });

      await show(card);

      expect(cardText()).not.toContain('Accessibility');
      expect(button('Use Control+Shift+Space').hasAttribute('aria-describedby')).toBe(false);
    });

    it('keeps why the hotkey failed, and drops the warning, once the Mac allows it', async () => {
      const { card } = setup({
        platform: 'darwin',
        desktop: { hyprland: false, layerMode: false, accessibilityGranted: false },
      });
      window.electronAPI.registerPopupHotkey.mockResolvedValue({
        success: false,
        error: 'Allow HA Desktop Widget in System Settings, then set the hotkey again',
      });
      await show(card);
      button('Use Control+Shift+Space').focus();
      await click('Use Control+Shift+Space');
      const first = cardElement();

      // Back from System Settings, where it was allowed.
      window.electronAPI.getDesktopInfo.mockResolvedValue({
        hyprland: false,
        layerMode: false,
        accessibilityGranted: true,
      });
      await card.refresh();
      card.sync();

      expect(cardElement()).not.toBe(first);
      expect(cardText()).not.toContain('macOS will ask');
      expect(cardText()).toContain('then set the hotkey again');
      expect(document.activeElement).toBe(button('Use Control+Shift+Space'));

      // The next try clears the old reason.
      window.electronAPI.registerPopupHotkey.mockResolvedValue({ success: true });
      await click('Use Control+Shift+Space');
      expect(cardText()).not.toContain('then set the hotkey again');
      expect(cardText()).toContain('Your popup hotkey is Control+Shift+Space');
    });

    it('sends one request when the button is pressed twice before main answers', async () => {
      const { card } = setup();
      let answer;
      window.electronAPI.registerPopupHotkey.mockImplementation(
        () => new Promise((resolve) => (answer = resolve))
      );
      await show(card);

      button('Use Ctrl+Shift+Space').click();
      button('Use Ctrl+Shift+Space').click();
      await flushAsync();

      expect(window.electronAPI.registerPopupHotkey).toHaveBeenCalledTimes(1);
      expect(button('Use Ctrl+Shift+Space').getAttribute('aria-busy')).toBe('true');
      answer({ success: true });
      await flushAsync();
      expect(cardText()).toContain('Your popup hotkey is Ctrl+Shift+Space');
    });

    it.each([
      ['win32', {}, 'for as long as you hold it down.', 'hold it down to bring the widget'],
      ['darwin', {}, 'for as long as you hold it down.', 'hold it down to bring the widget'],
      [
        'win32',
        { popupHotkeyToggleMode: true },
        'in front of other windows from anywhere.',
        'it brings the widget in front',
      ],
      ['linux', {}, 'in front of other windows from anywhere.', 'it brings the widget in front'],
    ])('says how the hotkey works on %s with %j', async (platform, extra, before, after) => {
      const { card, setConfig } = setup({ platform, config: connected(extra) });
      await show(card);

      expect(cardElement().querySelector('.next-steps-hotkey p').textContent.endsWith(before)).toBe(
        true
      );

      setConfig(connected({ ...extra, popupHotkey: 'Alt+Space' }));
      card.sync();
      expect(cardText()).toContain(after);
    });

    it('is drawn again when hold-to-show is switched to a toggle in Settings', async () => {
      const { card, setConfig } = setup({ config: connected({ popupHotkey: 'Alt+Space' }) });
      await show(card);
      expect(cardText()).toContain('hold it down');

      setConfig(connected({ popupHotkey: 'Alt+Space', popupHotkeyToggleMode: true }));
      card.sync();

      expect(cardText()).not.toContain('hold it down');
      expect(cardText()).toContain('Your popup hotkey is Alt+Space: it brings the widget');
    });

    it.each(['win32', 'linux'])('says nothing about Accessibility on %s', async (platform) => {
      const { card } = setup({ platform });

      await show(card);

      expect(cardText()).not.toContain('Accessibility');
    });

    it('says why when the hotkey is refused, and leaves the button to try again', async () => {
      const { card, app } = setup();
      window.electronAPI.registerPopupHotkey.mockResolvedValue({
        success: false,
        error: 'Ctrl+Shift+Space is in use by another app',
      });
      await show(card);

      await click('Use Ctrl+Shift+Space');

      expect(cardText()).toContain('Ctrl+Shift+Space is in use by another app');
      expect(app.updateConfig).not.toHaveBeenCalled();
      expect(button('Use Ctrl+Shift+Space')).toBeTruthy();
      expect(dialogs.showToast).not.toHaveBeenCalled();
    });

    it('says so when main cannot be reached', async () => {
      const { card } = setup();
      window.electronAPI.registerPopupHotkey.mockRejectedValue(new Error('gone'));
      await show(card);

      await click('Use Ctrl+Shift+Space');

      expect(cardText()).toContain('Failed to set popup hotkey');
    });

    it('names the hotkey that is already set, with nothing to press', async () => {
      const { card } = setup({ config: connected({ popupHotkey: 'Alt+Space' }) });

      await show(card);

      expect(cardText()).toContain('Your popup hotkey is Alt+Space');
      expect(button('Use Ctrl+Shift+Space')).toBeUndefined();
    });

    it('is left out where no popup hotkey can be registered', async () => {
      const { card } = setup({ hotkeyAvailable: false });

      await show(card);

      expect(card.visible).toBe(true);
      expect(cardElement().querySelector('.next-steps-hotkey')).toBeNull();
      expect(cardText()).not.toContain('popup hotkey');
    });

    it('keeps the keyboard in the card when the button goes', async () => {
      const { card } = setup();
      await show(card);
      button('Use Ctrl+Shift+Space').focus();

      await click('Use Ctrl+Shift+Space');

      expect(cardElement().contains(document.activeElement)).toBe(true);
      expect(document.activeElement.id).toBe('next-steps-hotkey');
    });
  });

  describe("the popup hotkey on Hyprland's desktop layer", () => {
    const hyprland = { hyprland: true, layerMode: true };

    it('shows as soon as setup is over, before any page is made', async () => {
      const { card } = setup({ platform: 'linux', desktop: hyprland, entities: false });

      await show(card);

      expect(card.visible).toBe(true);
      expect(cardText()).toContain('SUPER + SHIFT + H');
      expect(cardText()).toContain('Hyprland configuration');
      // A binding in Hyprland's own configuration is needed: one click here could not set it.
      expect(button('Use Ctrl+Shift+Space')).toBeUndefined();
      expect(button('Check popup hotkey')).toBeUndefined();
    });

    it('opens Settings on its Hotkeys tab', async () => {
      const { card, app } = setup({ platform: 'linux', desktop: hyprland });
      await show(card);

      await click('Set up hotkeys');

      expect(app.openHotkeySettings).toHaveBeenCalledTimes(1);
    });

    it('offers the check once a hotkey is set, counting only a press made after it appeared', async () => {
      const { card, setConfig } = setup({ platform: 'linux', desktop: hyprland });
      await show(card);
      setConfig(connected({ popupHotkey: 'Super+Shift+H' }));
      card.sync();
      const earlier = new Date(Date.now() - 60_000).toISOString();
      window.electronAPI.getDesktopIntegration.mockResolvedValue({
        lastActivation: { id: 'popup-toggle', at: earlier },
      });

      await click('Check popup hotkey');
      expect(cardText()).toContain('No popup hotkey received yet');

      window.electronAPI.getDesktopIntegration.mockResolvedValue({
        lastActivation: { id: 'popup-toggle', at: new Date(Date.now() + 1000).toISOString() },
      });
      await click('Check popup hotkey');
      expect(cardText()).toContain('Popup hotkey received.');

      window.electronAPI.getDesktopIntegration.mockRejectedValue(new Error('gone'));
      await click('Check popup hotkey');
      expect(cardText()).toContain('Could not check the hotkey. Try again.');
    });

    it('keeps the keyboard on Set up hotkeys when the check joins it', async () => {
      const { card, setConfig } = setup({ platform: 'linux', desktop: hyprland });
      await show(card);
      button('Set up hotkeys').focus();

      // Back from Settings, where a hotkey was set.
      setConfig(connected({ popupHotkey: 'Super+Shift+H' }));
      card.sync();

      expect(button('Check popup hotkey')).toBeTruthy();
      expect(document.activeElement).toBe(button('Set up hotkeys'));

      button('Check popup hotkey').focus();
      global.testLocale = 'de';
      card.sync();
      expect(document.activeElement).toBe(button('Check popup hotkey'));
    });

    it('offers Settings, not one click, on Hyprland as an ordinary window too', async () => {
      const { card, setEntities } = setup({
        platform: 'linux',
        desktop: { hyprland: true, layerMode: false },
        entities: false,
      });

      // An ordinary window is in view: the card waits for the first page like anywhere else.
      await show(card);
      expect(card.visible).toBe(false);

      setEntities(true);
      card.sync();
      expect(cardText()).toContain(
        'A popup hotkey brings the widget in front of other windows: set one in Settings, such as SUPER + SHIFT + H, then copy its binding into your Hyprland configuration.'
      );
      expect(cardText()).not.toContain('sits underneath normal windows');
      expect(button('Use Ctrl+Shift+Space')).toBeUndefined();
      expect(button('Set up hotkeys')).toBeTruthy();
    });

    it('does not ask the fuller desktop integration until the check is pressed', async () => {
      const { card } = setup({
        platform: 'linux',
        desktop: hyprland,
        config: connected({ popupHotkey: 'Super+Shift+H' }),
      });

      await show(card);

      expect(window.electronAPI.getDesktopIntegration).not.toHaveBeenCalled();
    });
  });

  describe('Start with my computer', () => {
    const box = () => document.getElementById('next-steps-start-at-login');

    it('is unticked on a new install and changes nothing until ticked', async () => {
      const { card } = setup();

      await show(card);

      expect(box().checked).toBe(false);
      expect(box().closest('label').textContent).toBe('Start with my computer');
      expect(window.electronAPI.setLoginItemSettings).not.toHaveBeenCalled();
    });

    it('turns the login item on when ticked, and off again when unticked', async () => {
      const { card } = setup();
      await show(card);

      await tick('next-steps-start-at-login');
      expect(window.electronAPI.setLoginItemSettings).toHaveBeenLastCalledWith(true);
      expect(box().checked).toBe(true);

      await tick('next-steps-start-at-login');
      expect(window.electronAPI.setLoginItemSettings).toHaveBeenLastCalledWith(false);
      expect(box().checked).toBe(false);
    });

    it('goes back to unticked, and says so, when the system refuses', async () => {
      const { card } = setup();
      window.electronAPI.setLoginItemSettings.mockResolvedValue({ success: false, error: 'no' });
      await show(card);

      await tick('next-steps-start-at-login');

      expect(box().checked).toBe(false);
      expect(dialogs.showToast).toHaveBeenCalledWith(
        'Failed to update Start at login setting',
        'warning',
        3000
      );
    });

    it('puts back a change made while the last one is still being saved', async () => {
      const { card } = setup();
      let answer;
      window.electronAPI.setLoginItemSettings.mockImplementation(
        () => new Promise((resolve) => (answer = resolve))
      );
      await show(card);

      box().click();
      await flushAsync();
      box().click();
      await flushAsync();

      expect(window.electronAPI.setLoginItemSettings).toHaveBeenCalledTimes(1);
      expect(window.electronAPI.setLoginItemSettings).toHaveBeenCalledWith(true);
      expect(box().checked).toBe(true);
      answer({ success: true });
      await flushAsync();
      expect(box().checked).toBe(true);
    });

    it('shows what the system already has', async () => {
      const { card } = setup({ login: { openAtLogin: true, supported: true } });

      await show(card);

      expect(box().checked).toBe(true);
    });

    it.each([
      ['the system has no login items', { openAtLogin: false, supported: false }],
      ['main does not answer', null],
    ])('is left out when %s', async (_, login) => {
      const { card } = setup({ login });

      await show(card);

      expect(card.visible).toBe(true);
      expect(box()).toBeNull();
    });
  });

  describe('Count this install', () => {
    const box = () => document.getElementById('next-steps-usage-ping');

    it('is unticked on a new install, says what is sent, and changes nothing until ticked', async () => {
      const { card, app } = setup();

      await show(card);

      expect(box().checked).toBe(false);
      expect(box().closest('label').textContent).toBe('Count this install (anonymous, once a day)');
      const help = document.getElementById(box().getAttribute('aria-describedby'));
      expect(help.textContent).toContain(
        'Nothing about your Home Assistant, entities, or settings is sent.'
      );
      expect(app.updateConfig).not.toHaveBeenCalled();
    });

    it('switches the usage ping on when ticked, keeping the other update settings', async () => {
      const { card, app, getConfig } = setup();
      await show(card);

      await tick('next-steps-usage-ping');

      expect(app.updateConfig).toHaveBeenCalledTimes(1);
      expect(app.updateConfig).toHaveBeenCalledWith({
        updates: { autoUpdate: true, anonymousUsagePing: true },
      });
      expect(getConfig().updates).toEqual({ autoUpdate: true, anonymousUsagePing: true });
    });

    it('switches it off again when unticked', async () => {
      const { card, getConfig } = setup();
      await show(card);
      await tick('next-steps-usage-ping');
      card.sync();

      await tick('next-steps-usage-ping');

      expect(getConfig().updates.anonymousUsagePing).toBe(false);
      expect(box().checked).toBe(false);
    });

    it('goes back to unticked, and says so, when the setting cannot be saved', async () => {
      const { card, app } = setup();
      app.updateConfig.mockRejectedValue(new Error('disk full'));
      await show(card);

      await tick('next-steps-usage-ping');

      expect(box().checked).toBe(false);
      expect(dialogs.showToast).toHaveBeenCalledWith(
        'Settings could not be saved. No configuration changes were applied.',
        'error'
      );
    });

    it('keeps the keyboard on the box when the card is drawn again for the change', async () => {
      const { card } = setup();
      await show(card);
      box().focus();

      await tick('next-steps-usage-ping');
      card.sync();

      expect(document.activeElement).toBe(box());
      expect(box().checked).toBe(true);
    });
  });
});
