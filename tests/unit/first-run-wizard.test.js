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

  it('adds what to do if no browser opened once the wait notice delay has passed', async () => {
    const { wizard } = setup({ oauth: () => new Promise(() => {}), waitNoticeDelayMs: 0 });
    wizard.sync();
    await click('Next');
    typeUrl('http://ha.local:8123');
    await click('Next');
    button('Connect').click();
    await flushAsync();

    expect(wizard.status.type).toBe('pending');
    expect(wizard.status.message).toContain('If it did not open');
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
