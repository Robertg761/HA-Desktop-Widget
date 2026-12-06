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

function setup({
  config = unconfigured(),
  entities = false,
  oauth,
  waitNoticeDelayMs = 4000,
} = {}) {
  let current = config;
  const app = {
    getConfig: () => current,
    applyConfig: jest.fn((next) => {
      current = next;
    }),
    hasDashboardEntities: jest.fn(() => entities),
    startConfiguredRuntime: jest.fn(),
    openSettings: jest.fn(),
    refreshLocale: jest.fn(async () => {}),
    renderCurrentMode: jest.fn(),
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
    getDesktopIntegration: jest.fn(async () => ({ hyprland: false })),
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

  it('detours to Settings and comes back once Settings closes without a connection', async () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="settings-modal"></div>');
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
});
