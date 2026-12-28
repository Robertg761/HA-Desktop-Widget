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
    offerNextSteps: jest.fn(),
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

  it.each(['Enter', 'Next'])(
    'reveals the rejected address after the error takes its space on %s',
    async (submit) => {
      const { wizard } = setup({ platform: 'darwin' });
      window.electronAPI.discoverHomeAssistant = jest.fn().mockResolvedValue({ servers: [] });
      wizard.sync();
      await click('Next');

      const input = document.getElementById('first-run-ha-url');
      const status = document.querySelector('.first-run-status');
      expect(input.nextElementSibling.id).toBe('first-run-discovery');
      expect(document.activeElement).toBe(input);
      input.scrollIntoView = jest.fn();
      typeUrl('invalid url');
      const submitAddress = () => {
        if (submit === 'Enter') {
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        } else {
          // A click in jsdom does not move focus to the button on its own.
          button('Next').focus();
          button('Next').click();
        }
      };
      submitAddress();

      expect(wizard.step).toBe(1);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('invalid url');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(document.getElementById(input.getAttribute('aria-describedby'))).toBe(status);
      expect(status.getAttribute('role')).toBe('alert');
      expect(status.textContent).toBe('Enter a valid Home Assistant URL before connecting.');
      expect(input.scrollIntoView).not.toHaveBeenCalled();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(input.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

      typeUrl('ha.local:8123');
      expect(input.hasAttribute('aria-invalid')).toBe(false);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
      expect(status.textContent).toBe('');
      submitAddress();
      expect(wizard.step).toBe(2);
      expect(document.querySelector('.first-run-url').textContent).toBe('http://ha.local:8123');
      expect(window.electronAPI.startHomeAssistantOAuth).not.toHaveBeenCalled();
    }
  );

  it.each(['focus moves', 'the address is corrected'])(
    'skips the queued scroll if %s before the next frame',
    async (change) => {
      const { wizard } = setup();
      wizard.sync();
      await click('Next');
      const input = document.getElementById('first-run-ha-url');
      input.scrollIntoView = jest.fn();
      button('Next').click();
      if (change === 'focus moves') button('Back').focus();
      else typeUrl('ha.local');

      await new Promise((resolve) => requestAnimationFrame(resolve));

      expect(document.activeElement).toBe(change === 'focus moves' ? button('Back') : input);
      expect(input.scrollIntoView).not.toHaveBeenCalled();
    }
  );

  it('keeps an invalid edit and its current explanation through a config update', async () => {
    const { wizard } = setup({ config: { homeAssistant: { url: 'http://old.local' } } });
    wizard.sync();
    await click('Next');
    typeUrl('invalid url');
    await click('Next');
    // Erasing the address is an edit too. It must not bring the saved address back.
    typeUrl('');
    expect(statusText()).toBe('Home Assistant URL cannot be empty');

    wizard.sync();
    const input = document.getElementById('first-run-ha-url');
    expect(input.value).toBe('');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')).textContent).toBe(
      'Home Assistant URL cannot be empty'
    );
    await click('Next');
    expect(wizard.step).toBe(1);
    expect(document.activeElement).toBe(input);
  });

  it('scans automatically on the address step and uses a picked server only after Next', async () => {
    const { wizard } = setup();
    const discover = jest.fn().mockResolvedValue({
      servers: [{ name: 'Kitchen', url: 'http://kitchen.local:8123' }],
    });
    window.electronAPI.discoverHomeAssistant = discover;
    wizard.sync();
    expect(discover).not.toHaveBeenCalled();
    await click('Next');
    expect(discover).toHaveBeenCalledTimes(1);
    await click('Next');
    expect(statusText()).toContain('Home Assistant URL cannot be empty');

    document.querySelector('#first-run-discovery .ha-discovery-item').click();
    const input = document.getElementById('first-run-ha-url');
    expect(input.value).toBe('http://kitchen.local:8123');
    expect(document.activeElement).toBe(input);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(statusText()).toBe('');
    expect(window.electronAPI.startHomeAssistantOAuth).not.toHaveBeenCalled();
    await click('Next');
    expect(document.querySelector('.first-run-url').textContent).toBe(input.value);
  });

  it('authorizes the address with its scheme added, then opens the Starter with no step between', async () => {
    const { wizard, app } = setup();
    wizard.sync();
    await click('Next');
    typeUrl('ha.local:8123');
    await click('Next');

    expect(heading()).toBe('Authorize in Home Assistant');
    expect(document.querySelector('.first-run-url').textContent).toBe('http://ha.local:8123');
    expect(ui.showAddPageModal).not.toHaveBeenCalled();

    await click('Connect');

    expect(window.electronAPI.startHomeAssistantOAuth).toHaveBeenCalledWith('http://ha.local:8123');
    expect(app.applyConfig).toHaveBeenCalledWith(connected('http://ha.local:8123'));
    expect(app.startConfiguredRuntime).toHaveBeenCalledTimes(1);
    // Nothing more to press: the wizard is gone and the Starter is up, saying it is the first page.
    expect(wizard.visible).toBe(false);
    expect(ui.showAddPageModal).toHaveBeenCalledTimes(1);
    expect(ui.showAddPageModal).toHaveBeenCalledWith({ starter: true, firstRun: true });
    expect(wizard.sync()).toBe(false);
  });

  it('starts the dashboard before the Starter opens, which waits for its connection', async () => {
    const { wizard, app } = setup();
    const order = [];
    app.startConfiguredRuntime.mockImplementation(() => order.push('runtime'));
    ui.showAddPageModal.mockImplementation(() => order.push('starter'));
    wizard.sync();
    await click('Next');
    typeUrl('ha.local:8123');
    await click('Next');

    await click('Connect');

    expect(order).toEqual(['runtime', 'starter']);
    ui.showAddPageModal.mockReset();
  });

  it('counts three steps', async () => {
    const { wizard } = setup();
    wizard.sync();
    const label = () => document.querySelector('.first-run-step-label').textContent;

    expect(label()).toBe('Step 1 of 3');
    await click('Next');
    expect(label()).toBe('Step 2 of 3');
    typeUrl('ha.local:8123');
    await click('Next');
    expect(label()).toBe('Step 3 of 3');
    expect(button('Connect')).toBeTruthy();
  });

  describe('the Next card', () => {
    it('is offered to an install with no pages when the wizard shows', () => {
      const { wizard, app } = setup();

      wizard.sync();

      expect(app.offerNextSteps).toHaveBeenCalledTimes(1);
    });

    it('is offered once for one showing, however often the configuration is looked at', () => {
      const { wizard, app } = setup();

      wizard.sync();
      wizard.sync();
      wizard.sync();

      expect(app.offerNextSteps).toHaveBeenCalledTimes(1);
    });

    it('is not offered to a setup that has pages and lost its connection', () => {
      const { wizard, app } = setup({ entities: true });

      expect(wizard.sync()).toBe(true);

      expect(app.offerNextSteps).not.toHaveBeenCalled();
    });

    it('is not offered to a setup the wizard never shows for', () => {
      const { wizard, app } = setup({ config: connected() });

      expect(wizard.sync()).toBe(false);

      expect(app.offerNextSteps).not.toHaveBeenCalled();
    });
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

    it('keeps Open again and Copy link when a config broadcast draws the step again', async () => {
      const { wizard } = await startWaiting({ waitNoticeDelayMs: 0 });
      reportProgress({ stage: 'waiting-for-approval', authorizationUrl: AUTHORIZE_URL });
      await flushAsync();
      expect(button('Open again')).toBeTruthy();

      // What the renderer does on every config broadcast (the system going dark, a new display).
      wizard.sync();
      await flushAsync();
      expect(wizard.status.message).toContain('If it did not open');
      expect(document.querySelectorAll('.first-run-browser-help')).toHaveLength(1);
      await click('Copy link');
      expect(window.electronAPI.writeClipboardText).toHaveBeenCalledWith(AUTHORIZE_URL);

      // Once the browser is back there is nothing to open, however often the step is drawn.
      reportProgress({ stage: 'finishing' });
      wizard.sync();
      expect(button('Open again')).toBeUndefined();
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

    it('says in one sentence on the welcome step that the hotkey comes once connected', async () => {
      const { wizard } = setup({ desktop: hyprland });
      wizard.sync();
      await flushAsync();

      const note = document.getElementById('first-run-desktop-note');
      expect(note.textContent).toBe(
        'On Hyprland the widget sits underneath normal windows. Once you are connected, it shows how to set a hotkey that brings it forward.'
      );
      // Setting one up means Settings and the Hyprland configuration: not a detour for the wizard.
      expect(button('Set up hotkeys')).toBeUndefined();
      expect(button('Check popup hotkey')).toBeUndefined();

      await click('Next');
      expect(document.getElementById('first-run-desktop-note')).toBeNull();
    });

    it.each([
      ['a setup that has pages', { entities: true }, undefined],
      ['an install that put the Next card away', {}, false],
    ])('points %s at Settings, where no card will show the hotkey', async (_, options, offer) => {
      const { wizard, app } = setup({ desktop: hyprland, ...options });
      app.offerNextSteps.mockReturnValue(offer);
      wizard.sync();
      await flushAsync();

      expect(document.getElementById('first-run-desktop-note').textContent).toBe(
        'On Hyprland the widget sits underneath normal windows. A popup hotkey, set in Settings > Hotkeys, brings it forward.'
      );
    });

    it('says nothing about hotkeys on another desktop', async () => {
      const { wizard } = setup();
      wizard.sync();
      await flushAsync();

      expect(document.getElementById('first-run-desktop-note')).toBeNull();
      expect(button('Set up hotkeys')).toBeUndefined();
    });

    it('goes on to the Starter like any other desktop, with no hotkey step of its own', async () => {
      const { wizard } = setup({ desktop: hyprland });
      wizard.sync();
      await flushAsync();
      await click('Next');
      typeUrl('ha.local:8123');
      await click('Next');

      await click('Connect');

      expect(wizard.visible).toBe(false);
      expect(ui.showAddPageModal).toHaveBeenCalledWith({ starter: true, firstRun: true });
      expect(button('Set up hotkeys')).toBeUndefined();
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

    it('keeps a restart failure separate from the address error it replaces', async () => {
      const { wizard } = setup({ integration: noKeyring });
      window.electronAPI.restartApp.mockRejectedValue(new Error('no'));
      wizard.sync();
      await click('Next');
      await click('Next');
      const input = document.getElementById('first-run-ha-url');
      expect(input.getAttribute('aria-invalid')).toBe('true');

      await click('Restart widget');

      expect(input.hasAttribute('aria-invalid')).toBe(false);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
      typeUrl('ha.local');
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

    it.each([
      ['Enter an access token', 'the access token'],
      ['Full settings', 'Settings'],
    ])('goes on to the Starter when %s ends with a connection', async (label) => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"><input id="ha-url"></div>'
      );
      const { wizard, setConfig } = setup();
      await openAuthorizeStep(wizard);
      await click(label);
      expect(ui.showAddPageModal).not.toHaveBeenCalled();

      // Saved in Settings, which then closes.
      setConfig(connected('http://ha.local:8123'));
      document.getElementById('settings-modal').classList.add('hidden');
      await flushAsync();

      expect(wizard.visible).toBe(false);
      expect(ui.showAddPageModal).toHaveBeenCalledTimes(1);
      expect(ui.showAddPageModal).toHaveBeenCalledWith({ starter: true, firstRun: true });
    });

    it('opens no Starter for a setup that has pages and signed in again with a token', async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="settings-modal" class="hidden"><input id="ha-url"></div>'
      );
      const { wizard, setConfig } = setup({ entities: true });
      await openAuthorizeStep(wizard);
      await click('Enter an access token');

      setConfig(connected('http://ha.local:8123'));
      document.getElementById('settings-modal').classList.add('hidden');
      await flushAsync();

      expect(wizard.visible).toBe(false);
      expect(ui.showAddPageModal).not.toHaveBeenCalled();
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
