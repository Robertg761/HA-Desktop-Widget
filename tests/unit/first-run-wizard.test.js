/**
 * @jest-environment jsdom
 */

// The First-run wizard driven through its own interface: sync() and what it shows, with the rest
// of the app replaced by the options it is created with. The whole renderer's first run, with the
// same wizard inside it, is covered by renderer-first-run.test.js.

jest.mock('../../src/i18n.js', () => ({
  __esModule: true,
  t: (key, vars = {}) => key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(vars[name] ?? '')),
  formatNumber: (value) => String(value),
  getLocaleState: () => ({
    languageSetting: 'en',
    usingEnglishFallback: false,
    detectedLocale: '',
  }),
}));
jest.mock('../../src/logger.js', () => ({
  __esModule: true,
  default: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../src/ui.js', () => ({ __esModule: true, showAddPageModal: jest.fn() }));

const ui = require('../../src/ui.js');
const dialogs = require('../../src/dialogs.js');
const { createFirstRunWizard } = require('../../src/first-run-wizard.js');

const flushAsync = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const unconfigured = () => ({ homeAssistant: { url: '', token: '' } });
const connected = (url = 'http://ha.local:8123') => ({
  homeAssistant: { url, token: 'access', authMethod: 'oauth', oauthStatus: 'connected' },
});

// What main says about the pairing, as it does over IPC.
const progressListeners = new Set();
const reportProgress = (progress) => {
  for (const listener of [...progressListeners]) listener(progress);
};

// The Settings dialog as index.html has it: there from the start, and hidden until it is opened.
const showSettingsModal = () =>
  document.getElementById('settings-modal')?.classList.remove('hidden');
const closeSettingsModal = () => document.getElementById('settings-modal')?.classList.add('hidden');

function setup({
  config = unconfigured(),
  entities = false,
  oauth,
  waitNoticeDelayMs = 4000,
  desktop = { hyprland: false, layerMode: false },
  integration = { platform: 'linux', hyprland: false, secureStorageAvailable: true },
  platform = 'linux',
} = {}) {
  let current = config;
  const app = {
    getConfig: () => current,
    applyConfig: jest.fn((next) => {
      current = next;
    }),
    hasDashboardEntities: jest.fn(() => entities),
    startConfiguredRuntime: jest.fn(),
    // As the app's own do: Settings is on screen once they have run.
    openSettings: jest.fn(showSettingsModal),
    openTokenSettings: jest.fn(async () => showSettingsModal()),
    refreshLocale: jest.fn(async () => {}),
    renderCurrentMode: jest.fn(),
    putWindowAway: jest.fn(),
    onVisibilityChange: jest.fn(),
    waitNoticeDelayMs,
  };
  window.electronAPI = {
    startHomeAssistantOAuth: jest.fn(
      oauth || (async (url) => ({ success: true, config: connected(url) }))
    ),
    cancelHomeAssistantOAuth: jest.fn(async () => ({ success: true })),
    reopenHomeAssistantOAuth: jest.fn(async () => ({ success: true })),
    writeClipboardText: jest.fn(async () => ({ success: true })),
    onHomeAssistantOAuthProgress: jest.fn((listener) => {
      progressListeners.add(listener);
      return () => progressListeners.delete(listener);
    }),
    getDesktopInfo: jest.fn(async () => desktop),
    platform,
    // Asks safe storage for its backend, which on KDE or a locked GNOME keyring opens an unlock
    // prompt: the welcome step may not call it, and only Linux asks it at all before connecting.
    getDesktopIntegration: jest.fn(async () => integration),
    restartApp: jest.fn(async () => {}),
    setKeepSignInWithoutKeyring: jest.fn(async () => ({ success: true })),
    openExternal: jest.fn(async () => ({ success: true })),
    getLocalePacks: jest.fn(async () => []),
  };
  const wizard = createFirstRunWizard(app);
  return { wizard, app, setConfig: (next) => (current = next) };
}

const heading = () => document.querySelector('#first-run-onboarding .first-run-title')?.textContent;
const statusText = () =>
  document.querySelector('#first-run-onboarding .first-run-status')?.textContent;
const button = (label) =>
  Array.from(document.querySelectorAll('#first-run-onboarding button')).find(
    (candidate) => candidate.textContent === label
  );
const click = async (label) => {
  const target = button(label);
  expect(target).toBeTruthy();
  target.click();
  await flushAsync();
};
const typeUrl = (value) => {
  const input = document.getElementById('first-run-ha-url');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('First-run wizard', () => {
  beforeEach(() => {
    document.body.innerHTML = '<header class="widget-header"></header>';
    document.body.className = '';
    ui.showAddPageModal.mockClear();
  });

  afterEach(() => {
    delete window.electronAPI;
  });

  it('shows the welcome step for a setup with no connection', async () => {
    const { wizard, app } = setup();
    expect(wizard.visible).toBe(false);

    expect(wizard.sync()).toBe(true);
    await flushAsync();

    expect(wizard.visible).toBe(true);
    expect(heading()).toBe('Welcome to HA Desktop Widget');
    expect(document.body.classList.contains('first-run-active')).toBe(true);
    expect(app.onVisibilityChange).toHaveBeenCalled();
  });

  it.each([
    ['the renderer has a reason to stay away', { blocked: true }, unconfigured()],
    ['the setup is already connected', {}, connected()],
    [
      'an existing browser sign-in needs renewing',
      {},
      {
        homeAssistant: {
          url: 'http://ha.local:8123',
          authMethod: 'oauth',
          oauthStatus: 'reauth_required',
        },
      },
    ],
  ])('stays hidden when %s', (_, options, config) => {
    const { wizard } = setup({ config });
    expect(wizard.sync(options)).toBe(false);
    expect(wizard.visible).toBe(false);
    expect(document.getElementById('first-run-onboarding')).toBeNull();
  });

  it('hides again when a later sync is blocked', async () => {
    const { wizard } = setup();
    wizard.sync();
    await flushAsync();

    expect(wizard.sync({ blocked: true })).toBe(false);
    expect(wizard.visible).toBe(false);
    expect(document.body.classList.contains('first-run-active')).toBe(false);
  });

  it('keeps its step and the typed address when a config update re-syncs it', async () => {
    const { wizard } = setup();
    wizard.sync();
    await click('Next');
    typeUrl('ha.local:8123');

    wizard.sync();
    await flushAsync();

    expect(heading()).toBe('Enter your Home Assistant URL');
    expect(document.getElementById('first-run-ha-url').value).toBe('ha.local:8123');
  });

  it('asks again for an address it cannot use', async () => {
    const { wizard } = setup();
    wizard.sync();
    await click('Next');

    await click('Next');

    expect(statusText()).toContain('Home Assistant URL cannot be empty');
    expect(heading()).toBe('Enter your Home Assistant URL');
  });

  it('authorizes the address with its scheme added, then offers the first page', async () => {
    const { wizard, app } = setup();
    wizard.sync();
    await click('Next');
    typeUrl('ha.local:8123');
    await click('Next');

    expect(heading()).toBe('Authorize in Home Assistant');
    expect(document.querySelector('.first-run-url').textContent).toBe('http://ha.local:8123');

    await click('Connect');

    expect(window.electronAPI.startHomeAssistantOAuth).toHaveBeenCalledWith('http://ha.local:8123');
    expect(app.applyConfig).toHaveBeenCalledWith(connected('http://ha.local:8123'));
    expect(app.startConfiguredRuntime).toHaveBeenCalledTimes(1);
    expect(heading()).toBe('Choose rooms and entities');
    expect(wizard.sync()).toBe(true);

    await click('Choose rooms and entities');

    expect(wizard.visible).toBe(false);
    expect(ui.showAddPageModal).toHaveBeenCalledWith({ starter: true });
  });

  it.each([
    ['abcdef123.ui.nabu.casa', 'https://abcdef123.ui.nabu.casa'],
    ['fe80::1', 'http://[fe80::1]'],
    ['http:/ha.local:8123', 'http://ha.local:8123'],
  ])('reads %p as %p before authorizing', async (typed, address) => {
    const { wizard } = setup();
    wizard.sync();
    await click('Next');
    typeUrl(typed);
    await click('Next');

    expect(document.querySelector('.first-run-url').textContent).toBe(address);
    await click('Connect');
    expect(window.electronAPI.startHomeAssistantOAuth).toHaveBeenCalledWith(address);
  });

  it('closes straight away when the reconnected setup already has pages', async () => {
    const { wizard, app } = setup({ entities: true });
    wizard.sync();
    await click('Next');
    typeUrl('http://ha.local:8123');
    await click('Next');
    await click('Connect');

    expect(wizard.visible).toBe(false);
    expect(app.startConfiguredRuntime).toHaveBeenCalledTimes(1);
  });

  it('stays on the authorize step with the failure in its status line', async () => {
    const { wizard, app } = setup({
      oauth: async () => ({
        success: false,
        code: 'OAUTH_AUTHORIZATION_DECLINED',
        error: 'declined',
      }),
    });
    wizard.sync();
    await click('Next');
    typeUrl('http://ha.local:8123');
    await click('Next');
    await click('Connect');

    expect(heading()).toBe('Authorize in Home Assistant');
    expect(statusText()).not.toBe('');
    expect(button('Connect').disabled).toBe(false);
    expect(app.startConfiguredRuntime).not.toHaveBeenCalled();
  });

  it.each([
    [
      'OAUTH_SERVER_NOT_HOME_ASSISTANT',
      "Something answers at that address, but it isn't Home Assistant. Check the address and port (usually 8123).",
    ],
    [
      'OAUTH_SERVER_CERTIFICATE_UNTRUSTED',
      "Home Assistant uses a certificate this computer doesn't trust. Use its http:// address on your network, or install the certificate.",
    ],
    [
      'OAUTH_SERVER_NEEDS_HTTPS',
      'Home Assistant at that address uses https. Change http:// to https:// and try again.',
    ],
  ])('says what the address check found when it fails with %s', async (code, message) => {
    const { wizard } = setup({
      oauth: async () => ({ success: false, code, error: 'main-process text' }),
    });
    wizard.sync();
    await click('Next');
    typeUrl('http://ha.local:8123');
    await click('Next');
    await click('Connect');

    expect(wizard.status).toEqual({ message, type: 'error' });
  });

  it('cancels a waiting authorization from the Cancel button and keeps the step', async () => {
    let finish;
    const { wizard } = setup({
      oauth: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    wizard.sync();
    await click('Next');
    typeUrl('http://ha.local:8123');
    await click('Next');
    button('Connect').click();
    await flushAsync();

    await click('Cancel');
    finish({ success: false, code: 'OAUTH_AUTHORIZATION_CANCELED', error: 'canceled' });
    await flushAsync();

    expect(window.electronAPI.cancelHomeAssistantOAuth).toHaveBeenCalled();
    expect(heading()).toBe('Authorize in Home Assistant');
    expect(statusText()).toBe('');
  });

  it('reports its step and status through its interface', async () => {
    const { wizard } = setup();
    expect(wizard.step).toBe(0);
    wizard.sync();
    await click('Next');
    await click('Next');

    expect(wizard.step).toBe(1);
    expect(wizard.status).toEqual({
      message: 'Home Assistant URL cannot be empty',
      type: 'error',
    });
  });

  describe('while the browser sign-in runs', () => {
    const AUTHORIZE_URL = 'http://ha.local:8123/auth/authorize?client_id=x&state=y';

    async function startWaiting(options = {}) {
      const context = setup({ oauth: () => new Promise(() => {}), ...options });
      context.wizard.sync();
      await click('Next');
      typeUrl('http://ha.local:8123');
      await click('Next');
      button('Connect').click();
      await flushAsync();
      return context;
    }

    afterEach(() => {
      progressListeners.clear();
    });

    it('checks the address before saying it waits for an approval', async () => {
      const { wizard } = await startWaiting();
      expect(wizard.status).toEqual({ message: 'Checking the address...', type: 'pending' });

      reportProgress({ stage: 'waiting-for-approval', authorizationUrl: AUTHORIZE_URL });
      expect(wizard.status.message).toBe('Waiting for you to approve in your browser...');

      reportProgress({ stage: 'finishing' });
      expect(wizard.status.message).toBe('Finishing sign-in...');
    });

    it('offers Open again and Copy link with the real sign-in address once the browser should have opened', async () => {
      const { wizard } = await startWaiting({ waitNoticeDelayMs: 0 });
      expect(button('Open again')).toBeUndefined();

      reportProgress({ stage: 'waiting-for-approval', authorizationUrl: AUTHORIZE_URL });
      await flushAsync();

      expect(wizard.status.message).toContain('If it did not open');
      await click('Open again');
      expect(window.electronAPI.reopenHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      await click('Copy link');
      expect(window.electronAPI.writeClipboardText).toHaveBeenCalledWith(AUTHORIZE_URL);
      expect(wizard.status.message).toBe('Link copied. Paste it into your browser.');

      // Home Assistant sent the browser back: nothing left to open.
      reportProgress({ stage: 'finishing' });
      expect(button('Open again')).toBeUndefined();
      expect(button('Copy link')).toBeUndefined();
    });

    it('offers the link straight away when no browser could be opened', async () => {
      const { wizard } = await startWaiting({ waitNoticeDelayMs: 60000 });
      reportProgress({
        stage: 'waiting-for-approval',
        authorizationUrl: AUTHORIZE_URL,
        browserFailed: true,
      });
      await flushAsync();

      expect(wizard.status.message).toContain('If it did not open');
      expect(button('Copy link')).toBeTruthy();

      window.electronAPI.reopenHomeAssistantOAuth.mockResolvedValueOnce({ success: false });
      await click('Open again');
      expect(wizard.status.message).toBe(
        'Could not open the browser. Copy the link into a browser instead.'
      );
    });

    it('stops listening and drops the help once the sign-in ends', async () => {
      let finish;
      const { wizard } = await startWaiting({
        waitNoticeDelayMs: 0,
        oauth: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      });
      reportProgress({ stage: 'waiting-for-approval', authorizationUrl: AUTHORIZE_URL });
      await flushAsync();
      expect(button('Copy link')).toBeTruthy();

      finish({ success: false, code: 'OAUTH_AUTHORIZATION_TIMEOUT', error: 'timed out' });
      await flushAsync();

      expect(progressListeners.size).toBe(0);
      expect(button('Copy link')).toBeUndefined();
      expect(wizard.status).toEqual({
        message: 'The browser approval expired. Choose Connect to start again.',
        type: 'error',
      });
    });

    it('says what the browser will list it as on the authorize step', async () => {
      await startWaiting();
      expect(document.querySelector('#first-run-onboarding .first-run-copy').textContent).toContain(
        'which Home Assistant lists as http://127.0.0.1'
      );
    });
  });

  // Settings > Disconnect leaves the app with no connection while Settings is still on screen.
  describe('when the connection goes away in Settings the person opened themselves', () => {
    const openSettingsAsThePersonDid = () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="modal hidden"></div>'
      );
      showSettingsModal();
    };

    it('waits for Settings to close instead of covering it, then starts at the welcome step', async () => {
      const { wizard, setConfig } = setup({ config: connected() });
      expect(wizard.sync()).toBe(false);
      openSettingsAsThePersonDid();

      setConfig(unconfigured());

      expect(wizard.sync()).toBe(false);
      expect(wizard.visible).toBe(false);
      expect(document.body.classList.contains('first-run-active')).toBe(false);
      // However many times the configuration is broadcast meanwhile.
      expect(wizard.sync()).toBe(false);

      closeSettingsModal();
      await flushAsync();

      expect(wizard.visible).toBe(true);
      expect(wizard.step).toBe(0);
      expect(document.body.classList.contains('first-run-active')).toBe(true);
    });

    it('stays away when Home Assistant was connected again before Settings closed', async () => {
      const { wizard, setConfig } = setup({ config: connected() });
      openSettingsAsThePersonDid();
      setConfig(unconfigured());
      wizard.sync();

      setConfig(connected());
      wizard.sync();
      closeSettingsModal();
      await flushAsync();

      expect(wizard.visible).toBe(false);
    });

    it("keeps the renderer's latest reason to stay away", async () => {
      const { wizard, setConfig } = setup({ config: connected() });
      openSettingsAsThePersonDid();
      setConfig(unconfigured());
      wizard.sync({ blocked: false });

      // A saved token that needs entering again, say: the main window handles that.
      wizard.sync({ blocked: true });
      closeSettingsModal();
      await flushAsync();

      expect(wizard.visible).toBe(false);
    });

    it('shows once, however often it was asked while Settings was open', async () => {
      const { wizard, app, setConfig } = setup({ config: connected() });
      openSettingsAsThePersonDid();
      setConfig(unconfigured());
      wizard.sync();
      wizard.sync();
      wizard.sync();
      app.onVisibilityChange.mockClear();

      closeSettingsModal();
      await flushAsync();
      closeSettingsModal();
      await flushAsync();

      expect(wizard.visible).toBe(true);
      expect(app.onVisibilityChange).toHaveBeenCalledTimes(1);
    });

    it('shows at once when Settings is closed, as on a first run', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="modal hidden"></div>'
      );
      const { wizard } = setup();

      expect(wizard.sync()).toBe(true);
    });
  });

  it('detours to Settings and comes back once Settings closes without a connection', async () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="settings-modal" class="hidden"></div>');
    const { wizard, app } = setup();
    wizard.sync();
    await click('Next');
    typeUrl('ha.local:8123');

    await click('Full settings');

    expect(app.openSettings).toHaveBeenCalled();
    expect(wizard.visible).toBe(false);
    expect(wizard.sync()).toBe(false);

    document.getElementById('settings-modal').classList.add('hidden');
    await flushAsync();

    expect(wizard.visible).toBe(true);
  });
  describe("on Hyprland's desktop layer", () => {
    const hyprland = { hyprland: true, layerMode: true };
    const helpText = () => document.getElementById('first-run-desktop-help')?.textContent || '';

    async function connectThroughTheWizard(wizard) {
      wizard.sync();
      await flushAsync();
      await click('Next');
      typeUrl('ha.local:8123');
      await click('Next');
      await click('Connect');
      expect(heading()).toBe('Choose rooms and entities');
    }

    it.each([
      ['Hyprland', hyprland],
      ['another desktop', { hyprland: false, layerMode: false }],
    ])('opens without asking safe storage anything, on %s', async (_, desktop) => {
      const { wizard } = setup({ desktop });
      wizard.sync();
      await flushAsync();

      expect(window.electronAPI.getDesktopInfo).toHaveBeenCalled();
      expect(window.electronAPI.getDesktopIntegration).not.toHaveBeenCalled();
    });

    it('says in one sentence on the welcome step that a hotkey comes at the end', async () => {
      const { wizard } = setup({ desktop: hyprland });
      wizard.sync();
      await flushAsync();

      const note = document.getElementById('first-run-desktop-note');
      expect(note.textContent).toBe(
        'On Hyprland the widget sits underneath normal windows, and the last step of setup helps you set a hotkey to bring it forward.'
      );
      expect(document.getElementById('first-run-desktop-help')).toBeNull();
      expect(button('Set up hotkeys')).toBeUndefined();
      expect(button('Check popup hotkey')).toBeUndefined();

      await click('Next');
      expect(document.getElementById('first-run-desktop-note')).toBeNull();
    });

    it('says nothing about hotkeys on another desktop', async () => {
      const { wizard } = setup();
      await connectThroughTheWizard(wizard);

      expect(document.getElementById('first-run-desktop-note')).toBeNull();
      expect(document.getElementById('first-run-desktop-help')).toBeNull();
      expect(button('Set up hotkeys')).toBeUndefined();
    });

    it('offers hotkey setup on the last step, with the check only once a hotkey is set', async () => {
      const { wizard } = setup({ desktop: hyprland });
      await connectThroughTheWizard(wizard);

      expect(helpText()).toContain('SUPER + SHIFT + H');
      expect(helpText()).toContain('Hyprland configuration');
      expect(button('Set up hotkeys')).toBeTruthy();
      expect(button('Check popup hotkey')).toBeUndefined();
    });

    it('goes to the Hotkeys settings and back to the last step, now with the check', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"></div><button data-tab="hotkeys"></button>'
      );
      const tabClicked = jest.fn();
      document.querySelector('[data-tab="hotkeys"]').addEventListener('click', tabClicked);
      const { wizard, app, setConfig } = setup({ desktop: hyprland });
      await connectThroughTheWizard(wizard);

      await click('Set up hotkeys');

      expect(app.openSettings).toHaveBeenCalled();
      expect(tabClicked).toHaveBeenCalled();
      expect(wizard.visible).toBe(false);

      setConfig({ ...connected(), popupHotkey: 'Super+Shift+H' });
      document.getElementById('settings-modal').classList.add('hidden');
      await flushAsync();

      expect(wizard.visible).toBe(true);
      expect(wizard.step).toBe(3);
      expect(heading()).toBe('Choose rooms and entities');
      expect(button('Check popup hotkey')).toBeTruthy();
    });

    it('stays closed after the hotkey detour when Settings disconnected Home Assistant', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"></div>'
      );
      const { wizard, setConfig } = setup({ desktop: hyprland });
      await connectThroughTheWizard(wizard);
      await click('Set up hotkeys');

      setConfig(unconfigured());
      document.getElementById('settings-modal').classList.add('hidden');
      await flushAsync();

      expect(wizard.visible).toBe(false);
      // The next sync starts onboarding over, from the welcome step.
      expect(wizard.sync()).toBe(true);
      expect(wizard.step).toBe(0);
    });

    it('chooses the Hotkeys tab only once Settings has opened', async () => {
      document.body.insertAdjacentHTML('beforeend', '<button data-tab="hotkeys"></button>');
      const tabClicked = jest.fn();
      document.querySelector('[data-tab="hotkeys"]').addEventListener('click', tabClicked);
      const { wizard, app } = setup({ desktop: hyprland });
      let opened;
      app.openSettings.mockImplementation(() => new Promise((resolve) => (opened = resolve)));
      await connectThroughTheWizard(wizard);

      await click('Set up hotkeys');
      expect(tabClicked).not.toHaveBeenCalled();

      opened();
      await flushAsync();
      expect(tabClicked).toHaveBeenCalled();
    });

    it('stays closed after the hotkey detour once the dashboard has pages', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"></div>'
      );
      const { wizard, app } = setup({ desktop: hyprland });
      await connectThroughTheWizard(wizard);
      await click('Set up hotkeys');

      app.hasDashboardEntities.mockReturnValue(true);
      document.getElementById('settings-modal').classList.add('hidden');
      await flushAsync();

      expect(wizard.visible).toBe(false);
    });

    it('counts only a popup hotkey press made after the check appeared', async () => {
      const { wizard, setConfig } = setup({ desktop: hyprland });
      setConfig({ ...unconfigured(), popupHotkey: 'Super+Shift+H' });
      window.electronAPI.startHomeAssistantOAuth.mockImplementation(async (url) => ({
        success: true,
        config: { ...connected(url), popupHotkey: 'Super+Shift+H' },
      }));
      const earlier = new Date(Date.now() - 60_000).toISOString();
      window.electronAPI.getDesktopIntegration.mockResolvedValue({
        lastActivation: { id: 'popup-toggle', at: earlier },
      });
      await connectThroughTheWizard(wizard);

      await click('Check popup hotkey');
      expect(helpText()).toContain('No popup hotkey received yet');

      window.electronAPI.getDesktopIntegration.mockResolvedValue({
        lastActivation: { id: 'popup-toggle', at: new Date(Date.now() + 1000).toISOString() },
      });
      await click('Check popup hotkey');
      expect(helpText()).toContain('Popup hotkey received.');
      expect(helpText()).not.toMatch(/shortcut/i);

      window.electronAPI.getDesktopIntegration.mockRejectedValue(new Error('gone'));
      await click('Check popup hotkey');
      expect(helpText()).toContain('Could not check the hotkey. Try again.');
    });
  });
  describe('without a system keyring on Linux', () => {
    const noKeyring = { platform: 'linux', hyprland: false, secureStorageAvailable: false };
    const notice = () => document.getElementById('first-run-keyring-notice');

    it('warns on the address step, before Connect, naming the software', async () => {
      const { wizard } = setup({ integration: noKeyring });
      wizard.sync();
      await flushAsync();
      expect(notice()).toBeNull();

      await click('Next');

      expect(heading()).toBe('Enter your Home Assistant URL');
      expect(notice().textContent).toContain('Install and start gnome-keyring or KWallet');
      // The address field keeps the keyboard, and its place: the notice goes under it, so the
      // smallest window still shows the whole field.
      expect(document.activeElement).toBe(document.getElementById('first-run-ha-url'));
      expect(notice().previousElementSibling).toBe(document.getElementById('first-run-ha-url'));

      typeUrl('ha.local:8123');
      await click('Next');

      expect(heading()).toBe('Authorize in Home Assistant');
      expect(button('Connect')).toBeTruthy();
      expect(notice().textContent).toContain('Install and start gnome-keyring or KWallet');
      expect(notice().previousElementSibling).toBe(document.getElementById('first-run-copy'));
      expect(window.electronAPI.startHomeAssistantOAuth).not.toHaveBeenCalled();
      // Asked once: the keyring cannot change until the widget restarts.
      expect(window.electronAPI.getDesktopIntegration).toHaveBeenCalledTimes(1);
    });

    it('restarts the widget from the warning', async () => {
      const { wizard } = setup({ integration: noKeyring });
      wizard.sync();
      await click('Next');

      await click('Restart widget');

      expect(window.electronAPI.restartApp).toHaveBeenCalledTimes(1);
      expect(wizard.status).toEqual({ message: '', type: '' });
    });

    it('says so when the restart fails', async () => {
      const { wizard } = setup({ integration: noKeyring });
      window.electronAPI.restartApp.mockRejectedValue(new Error('no'));
      wizard.sync();
      await click('Next');

      await click('Restart widget');

      expect(wizard.status).toEqual({
        message: 'Could not restart the widget. Quit it and open it again.',
        type: 'error',
      });
    });

    it.each([
      ['win32', 'Windows'],
      ['darwin', 'macOS'],
    ])('does not ask about a keyring at all on %s', async (platform) => {
      const { wizard } = setup({ integration: noKeyring, platform });
      wizard.sync();
      await click('Next');
      typeUrl('ha.local:8123');
      await click('Next');

      expect(window.electronAPI.getDesktopIntegration).not.toHaveBeenCalled();
      expect(notice()).toBeNull();
    });

    it('ties the Restart button to what the warning says', async () => {
      const { wizard } = setup({ integration: noKeyring });
      wizard.sync();
      await click('Next');

      const described = button('Restart widget').getAttribute('aria-describedby');
      expect(document.getElementById(described).textContent).toContain('gnome-keyring or KWallet');
      expect(notice().getAttribute('role')).toBe('status');
    });

    it.each([
      ['a keyring is available', { platform: 'linux', secureStorageAvailable: true }],
      ['the keyring cannot be asked about', null],
    ])('says nothing when %s', async (_, integration) => {
      const { wizard } = setup({ integration });
      if (!integration) {
        window.electronAPI.getDesktopIntegration.mockRejectedValue(new Error('gone'));
      }
      wizard.sync();
      await click('Next');
      typeUrl('ha.local:8123');
      await click('Next');

      expect(notice()).toBeNull();
      expect(button('Restart widget')).toBeUndefined();
    });

    it('leaves the warning off the welcome step when going back to it', async () => {
      const { wizard } = setup({ integration: noKeyring });
      wizard.sync();
      await click('Next');
      expect(notice()).toBeTruthy();

      await click('Back');

      expect(heading()).toBe('Welcome to HA Desktop Widget');
      expect(notice()).toBeNull();
    });

    describe('offers to stay signed in without one', () => {
      const keeping = () => ({
        homeAssistant: { url: '', token: '', keepSignInWithoutKeyring: true },
      });
      let showConfirm;
      beforeEach(() => {
        showConfirm = jest.spyOn(dialogs, 'showConfirm');
      });
      afterEach(() => showConfirm.mockRestore());

      it('turns it on only after the warning is accepted', async () => {
        showConfirm.mockResolvedValue(true);
        const { wizard, app } = setup({ integration: noKeyring });
        window.electronAPI.setKeepSignInWithoutKeyring.mockResolvedValue({
          success: true,
          config: keeping(),
        });
        wizard.sync();
        await click('Next');

        button('Stay signed in without a keyring').focus();
        await click('Stay signed in without a keyring');

        // The warning says where the sign-in goes and who can read it.
        expect(showConfirm).toHaveBeenCalledTimes(1);
        const [title, message, options] = showConfirm.mock.calls[0];
        expect(title).toBe('Stay signed in without a keyring?');
        expect(message).toContain('saved without encryption');
        expect(message).toContain('any program you run can read it');
        expect(options.confirmText).toBe('Stay signed in');
        expect(window.electronAPI.setKeepSignInWithoutKeyring).toHaveBeenCalledWith(true);
        expect(app.applyConfig).toHaveBeenCalledWith(keeping());
        // The notice now says what was chosen, with nothing left to press.
        expect(notice().textContent).toContain('saved on this computer without one');
        expect(notice().textContent).toContain('You can turn this off in Settings.');
        expect(notice().querySelector('button')).toBeNull();
        expect(wizard.status).toEqual({ message: '', type: '' });
        // The button that had the keyboard is gone: it moves on to Next, not to nowhere.
        expect(document.activeElement).toBe(button('Next'));
        expect(options.focusFallback()).toBe(button('Next'));
      });

      it('changes nothing when the warning is declined', async () => {
        showConfirm.mockResolvedValue(false);
        const { wizard, app } = setup({ integration: noKeyring });
        wizard.sync();
        await click('Next');

        await click('Stay signed in without a keyring');

        expect(window.electronAPI.setKeepSignInWithoutKeyring).not.toHaveBeenCalled();
        expect(app.applyConfig).not.toHaveBeenCalled();
        expect(notice().textContent).toContain('Install and start gnome-keyring or KWallet');
        expect(button('Stay signed in without a keyring')).toBeTruthy();
      });

      it.each([
        [
          'main refuses',
          async () => ({ success: false, error: 'Failed to save settings: disk full' }),
          'Failed to save settings: disk full',
        ],
        [
          'the call fails',
          async () => {
            throw new Error('gone');
          },
          'gone',
        ],
      ])('says why when %s, and keeps offering', async (_, answer, message) => {
        showConfirm.mockResolvedValue(true);
        const { wizard } = setup({ integration: noKeyring });
        window.electronAPI.setKeepSignInWithoutKeyring.mockImplementation(answer);
        wizard.sync();
        await click('Next');

        await click('Stay signed in without a keyring');

        expect(wizard.status).toEqual({ message, type: 'error' });
        expect(button('Stay signed in without a keyring')).toBeTruthy();
      });

      it('says it is on, without the offer, for a setup that already chose it', async () => {
        const { wizard } = setup({ integration: noKeyring, config: keeping() });
        wizard.sync();
        await click('Next');

        expect(notice().textContent).toContain('saved on this computer without one');
        expect(button('Stay signed in without a keyring')).toBeUndefined();
        expect(button('Restart widget')).toBeUndefined();

        typeUrl('ha.local:8123');
        await click('Next');
        expect(notice().textContent).toContain('saved on this computer without one');
      });
    });
  });

  describe('the access-token route', () => {
    async function openAuthorizeStep(wizard, typed = 'ha.local:8123') {
      wizard.sync();
      await click('Next');
      typeUrl(typed);
      await click('Next');
      expect(heading()).toBe('Authorize in Home Assistant');
    }
    const tokenRoute = () => document.getElementById('first-run-token-route');

    it("links to the typed Home Assistant's own page for making a token", async () => {
      const { wizard } = setup();
      await openAuthorizeStep(wizard, 'https://ha.example.com/lovelace');

      expect(tokenRoute().textContent).toContain(
        "Can't use the browser? Use an access token instead"
      );
      const link = tokenRoute().querySelector('a');
      expect(link.getAttribute('href')).toBe('https://ha.example.com/profile/security');

      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(click);
      await flushAsync();

      expect(click.defaultPrevented).toBe(true);
      expect(window.electronAPI.openExternal).toHaveBeenCalledWith(
        'https://ha.example.com/profile/security'
      );
    });

    it('opens Settings on the access token, with the typed address, and comes back', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"><input id="ha-url"></div>'
      );
      const { wizard, app } = setup();
      await openAuthorizeStep(wizard);

      await click('Enter an access token');

      expect(app.openTokenSettings).toHaveBeenCalledTimes(1);
      expect(app.openSettings).not.toHaveBeenCalled();
      expect(wizard.visible).toBe(false);
      expect(document.getElementById('ha-url').value).toBe('http://ha.local:8123');
      expect(wizard.sync()).toBe(false);

      document.getElementById('settings-modal').classList.add('hidden');
      await flushAsync();

      expect(wizard.visible).toBe(true);
      expect(heading()).toBe('Authorize in Home Assistant');
    });

    it('stops a browser sign-in that is waiting before leaving for the token', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"></div>'
      );
      let finish;
      const { wizard } = setup({
        oauth: () => new Promise((_, reject) => (finish = reject)),
      });
      await openAuthorizeStep(wizard);
      await click('Connect');

      await click('Enter an access token');

      expect(window.electronAPI.cancelHomeAssistantOAuth).toHaveBeenCalledTimes(1);
      finish(Object.assign(new Error('cancelled'), { code: 'OAUTH_CANCELLED' }));
      await flushAsync();
      expect(wizard.status).toEqual({ message: '', type: '' });
    });

    it('comes back at once when Settings never opened', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"></div>'
      );
      const { wizard, app } = setup();
      app.openTokenSettings.mockImplementation(async () => {});
      await openAuthorizeStep(wizard);

      await click('Enter an access token');

      expect(wizard.visible).toBe(true);
      expect(heading()).toBe('Authorize in Home Assistant');
    });

    it('stays quiet when the access token page cannot be opened', async () => {
      const { wizard } = setup();
      window.electronAPI.openExternal.mockResolvedValue({ success: false, error: 'no browser' });
      await openAuthorizeStep(wizard);

      tokenRoute().querySelector('a').click();
      await flushAsync();

      expect(wizard.status).toEqual({ message: '', type: '' });
      expect(tokenRoute().textContent).toContain('http://ha.local:8123/profile/security');
    });

    it('is offered on the authorize step only', async () => {
      const { wizard } = setup();
      wizard.sync();
      await flushAsync();
      expect(tokenRoute()).toBeNull();
      await click('Next');
      expect(tokenRoute()).toBeNull();
    });
  });
});
