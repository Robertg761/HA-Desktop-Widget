/** @jest-environment node */
// Keep sign-in without a keyring, in the main process: the choice itself (its IPC call), what a
// save and a start do with an access token once it is made, and what a start does when a keyring
// has appeared. The file is the real one, in a temporary profile folder; the browser
// authorization's side of it is covered in ha-oauth.test.js.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createMainConfigStore } = require('../helpers/main-config-store');
const { createProfileSyncHarness } = require('../helpers/profile-sync-devices.js');
const { useMainUpdateConfig } = require('../helpers/main-update-config.js');
const unprotected = require('../../src/unprotected-sign-in.cjs');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
const PLACEHOLDER = 'YOUR_LONG_LIVED_ACCESS_TOKEN';

function sliceMain(startMarker, endMarker) {
  const start = mainSource.indexOf(startMarker);
  const end = mainSource.indexOf(endMarker, start);
  if (start < 0 || end <= start) throw new Error(`Could not slice main.js from ${startMarker}`);
  return mainSource.slice(start, end);
}

const profiles = [];
afterEach(() => {
  profiles.splice(0).forEach((profile) => fs.rmSync(profile, { recursive: true, force: true }));
});

function createProfile() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-keep-sign-in-'));
  profiles.push(profile);
  return profile;
}

// main.js's own save, settle and IPC code over a profile folder. `keyring` is whether this start
// has one ('refusing' is one that says it is there and will not seal); `written` holds every config.json a save made.
function startMain({ profile = createProfile(), keyring = false, platform = 'linux', config }) {
  const handlers = {};
  const written = [];
  let sealed = 0;
  const oauthClient = {
    readCredentials: jest.fn(),
    keepSessionCredentials: jest.fn(),
    revoke: jest.fn(async () => ({ revokedRemotely: true })),
  };
  const context = {
    JSON,
    Buffer,
    handlers,
    ipcRoutes: { handle: (channel, handler) => (handlers[channel] = handler) },
    mainT: (text, vars = {}) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name]),
    sanitizeConfigForRenderer: (value) => JSON.parse(JSON.stringify(value)),
    buildRendererConfigAfterChange: () => JSON.parse(JSON.stringify(context.config)),
    emitConfigPersistenceWarnings: () => {},
    log: { warn: jest.fn(), info: () => {}, debug: () => {}, error: jest.fn() },
    preservedEncryptedTokenForRecovery: null,
    ensureConfigBackupBeforeFirstWrite: () => {},
    process: { platform },
    safeStorage: {
      isEncryptionAvailable: () => !!keyring,
      encryptString: (value) => {
        if (keyring === 'refusing') throw new Error('The keyring refused to seal it');
        // One that seals the start's check and then refuses the token itself.
        if (keyring === 'refusing-the-token' && value !== 'keyring check') {
          throw new Error('The keyring refused to seal it');
        }
        // One that seals whatever it is asked first and nothing after that.
        if (keyring === 'refusing-after-the-first') {
          sealed += 1;
          if (sealed > 1) throw new Error('The keyring refused to seal it');
        }
        return Buffer.from(`sealed:${value}`);
      },
    },
    isSecureProfileSyncStorageAvailable: jest.fn(() => !!keyring),
    getHomeAssistantOAuthClient: () => oauthClient,
    runSerializedConfigMutation: (mutation) => mutation(),
    clearHomeAssistantOAuthRefreshTimer: () => {},
    IS_DEV_MODE: false,
    app: { isPackaged: true },
    ...unprotected,
    unprotectedSignIn: unprotected.createUnprotectedSignIn({ userDataPath: profile }),
    config,
  };
  vm.createContext(context);
  vm.runInContext(
    [
      sliceMain(
        "const HOME_ASSISTANT_TOKEN_PLACEHOLDER = 'YOUR_LONG_LIVED_ACCESS_TOKEN';",
        'const HOME_ASSISTANT_OAUTH_REFRESH_SKEW_MS'
      ),
      sliceMain('function pruneConfig(', 'function quarantineCorruptConfig('),
      sliceMain('function encodeConfigForSave(', 'function emitConfigPersistenceWarnings('),
      sliceMain(
        "ipcRoutes.handle('clear-token-reset-reason'",
        'function normalizeHomeAssistantBaseUrlForIpc('
      ),
      sliceMain(
        "ipcRoutes.handle('disconnect-home-assistant-oauth'",
        "ipcRoutes.handle('get-desktop-companion-registration'"
      ),
    ]
      .join('\n')
      .replace(/^const /gm, 'var '),
    context
  );
  const { configStore, failNextWrite, writeCount } = createMainConfigStore(
    config,
    {},
    {
      encode: (current) => {
        const encoded = context.encodeConfigForSave(current);
        written.push(JSON.parse(encoded.text));
        return encoded;
      },
    }
  );
  context.configStore = configStore;
  // As main.js registers it: a save that fails puts the file back.
  configStore.beforeWrite(context.restoreUnprotectedSignInIfUnwritten);
  return {
    profile,
    config,
    written,
    oauthClient,
    failNextWrite,
    wroteToDisk: writeCount,
    log: context.log,
    configStore,
    askedAboutKeyring: context.isSecureProfileSyncStorageAvailable,
    filePath: context.unprotectedSignIn.path,
    unprotectedSignIn: context.unprotectedSignIn,
    kept: () => unprotected.createUnprotectedSignIn({ userDataPath: profile }).read(),
    setKeep: (enabled) => handlers['set-keep-sign-in-without-keyring']({}, enabled),
    disconnect: () => handlers['disconnect-home-assistant-oauth']({}),
    save: () => configStore.apply(() => {}, { origin: 'test' }),
    settle: () => context.settleUnprotectedSignIn(),
    // What the next start makes of the last file written, as loadConfig does for the token.
    nextStartConfig: () => {
      const loaded = JSON.parse(JSON.stringify(written[written.length - 1]));
      if (!loaded.homeAssistant.token) loaded.homeAssistant.token = PLACEHOLDER;
      unprotected.adoptUnprotectedToken(
        loaded,
        unprotected.createUnprotectedSignIn({ userDataPath: profile }),
        context.isPlaceholderOrEmptyToken
      );
      return context.reconcileTokenResetReason(loaded);
    },
  };
}

const tokenConfig = (homeAssistant = {}) => ({
  homeAssistant: {
    url: 'http://ha.local:8123',
    token: 'my-token',
    authMethod: 'token',
    ...homeAssistant,
  },
});
const oauthConfig = (homeAssistant = {}) => ({
  homeAssistant: { url: 'http://ha.local:8123', authMethod: 'oauth', ...homeAssistant },
});
const posix = process.platform !== 'win32';

describe('choosing to keep sign-in without a keyring', () => {
  it('is off until chosen: a token that cannot be sealed is kept nowhere', async () => {
    const main = startMain({ config: tokenConfig() });

    await main.save();

    expect(main.written[0].homeAssistant.token).toBeUndefined();
    expect(main.written[0].tokenResetReason).toBe('not_persisted');
    expect(fs.existsSync(main.filePath)).toBe(false);
  });

  it('keeps the access token in use in the owner-only file, never in config.json', async () => {
    const main = startMain({ config: tokenConfig() });

    const result = await main.setKeep(true);

    expect(result.success).toBe(true);
    expect(result.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
    expect(main.kept()).toEqual({ kind: 'token', token: 'my-token' });
    expect(path.dirname(main.filePath)).toBe(main.profile);
    if (posix) expect(fs.statSync(main.filePath).mode & 0o777).toBe(0o600);
    const saved = main.written[main.written.length - 1];
    expect(JSON.stringify(saved)).not.toContain('my-token');
    expect(saved.homeAssistant.keepSignInWithoutKeyring).toBe(true);
    // Nothing is missing, so the file gives no reason to ask for the token again.
    expect(saved.tokenResetReason).toBeUndefined();
  });

  it('is still signed in at the next start', async () => {
    const main = startMain({ config: tokenConfig() });
    await main.setKeep(true);

    const next = main.nextStartConfig();

    expect(next.homeAssistant.token).toBe('my-token');
    expect(next.tokenResetReason).toBeUndefined();
  });

  it('keeps a token entered after the choice was made', async () => {
    const main = startMain({ config: tokenConfig({ token: PLACEHOLDER }) });
    await main.setKeep(true);
    expect(fs.existsSync(main.filePath)).toBe(false);

    main.config.homeAssistant.token = 'entered-later';
    await main.save();

    expect(main.kept()).toEqual({ kind: 'token', token: 'entered-later' });
  });

  it.each([
    ['Windows', 'win32', false],
    ['macOS', 'darwin', false],
    ['Linux with a keyring', 'linux', true],
  ])('cannot be turned on on %s, where the keyring keeps it', async (_, platform, keyring) => {
    const main = startMain({ config: tokenConfig(), platform, keyring });

    const result = await main.setKeep(true);

    expect(result).toMatchObject({
      success: false,
      error: 'A system keyring is available, so your sign-in is already kept there.',
    });
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
    expect(fs.existsSync(main.filePath)).toBe(false);
  });

  it.each([[undefined], ['true'], [1], [null]])('refuses %p as a choice', async (value) => {
    const main = startMain({ config: tokenConfig() });

    await expect(main.setKeep(value)).resolves.toMatchObject({ success: false });
    expect(main.written).toHaveLength(0);
  });

  it('is not turned on when the choice cannot be saved', async () => {
    const main = startMain({ config: tokenConfig() });
    main.failNextWrite('disk full');

    const result = await main.setKeep(true);

    expect(result).toMatchObject({ success: false, error: 'Failed to save settings: disk full' });
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
    // The save had already put the token in the file: it is taken out again with the choice.
    expect(fs.existsSync(main.filePath)).toBe(false);
  });

  it('puts the file back when a save that changed the token fails', async () => {
    const main = startMain({ config: tokenConfig() });
    await main.setKeep(true);
    main.failNextWrite('disk full');

    const result = await main.configStore.apply(
      (current) => {
        current.homeAssistant.token = 'newer-token';
      },
      { origin: 'test' }
    );

    expect(result.success).toBe(false);
    expect(main.config.homeAssistant.token).toBe('my-token');
    expect(main.kept()).toEqual({ kind: 'token', token: 'my-token' });
  });

  it('has a browser sign-in that is running saved again (turned off, then on, in one session)', async () => {
    const main = startMain({ config: oauthConfig() });

    await expect(main.setKeep(true)).resolves.toMatchObject({ success: true });

    expect(main.oauthClient.keepSessionCredentials).toHaveBeenCalledTimes(1);
  });

  it('stays off, and says why, when the running sign-in cannot be saved', async () => {
    const main = startMain({ config: oauthConfig() });
    main.oauthClient.keepSessionCredentials.mockImplementation(() => {
      throw new Error('read-only folder');
    });

    const result = await main.setKeep(true);

    expect(result.success).toBe(false);
    expect(result.error).toBe('Failed to save settings: read-only folder');
    expect(result.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
    expect(main.written[main.written.length - 1].homeAssistant.keepSignInWithoutKeyring).toBe(
      undefined
    );
    expect(main.log.warn).toHaveBeenCalledWith(
      'Could not save the running Home Assistant authorization:',
      expect.any(Error)
    );
  });

  it('asks nothing of the browser sign-in for an access token, or when turned off', async () => {
    const withToken = startMain({ config: tokenConfig() });
    await withToken.setKeep(true);
    expect(withToken.oauthClient.keepSessionCredentials).not.toHaveBeenCalled();

    const turnedOff = startMain({ config: oauthConfig({ keepSignInWithoutKeyring: true }) });
    await turnedOff.setKeep(false);
    expect(turnedOff.oauthClient.keepSessionCredentials).not.toHaveBeenCalled();
  });

  it('says the token is not kept when the file cannot be written', async () => {
    const profile = createProfile();
    // A folder where the file should be: it cannot be replaced by one.
    fs.mkdirSync(path.join(profile, unprotected.UNPROTECTED_SIGN_IN_FILE));
    const main = startMain({ profile, config: tokenConfig() });

    await main.setKeep(true);

    const saved = main.written[main.written.length - 1];
    expect(saved.tokenResetReason).toBe('not_persisted');
    expect(JSON.stringify(saved)).not.toContain('my-token');
    expect(main.log.warn).toHaveBeenCalledWith(
      'Could not keep the token in the unprotected sign-in file:',
      // Replacing a folder with a file fails as EISDIR on Linux and macOS, EPERM on Windows.
      expect.objectContaining({ code: expect.stringMatching(/^(EISDIR|EPERM)$/) })
    );
  });
});

describe('turning keep sign-in without a keyring off', () => {
  it('deletes the file, and the next start asks for the token again', async () => {
    const main = startMain({ config: tokenConfig() });
    await main.setKeep(true);

    const result = await main.setKeep(false);

    expect(result.success).toBe(true);
    expect(result.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
    expect(fs.existsSync(main.filePath)).toBe(false);
    // This session keeps working with the token it has.
    expect(main.config.homeAssistant.token).toBe('my-token');
    const next = main.nextStartConfig();
    expect(next.homeAssistant.token).toBe(PLACEHOLDER);
    expect(next.tokenResetReason).toBe('not_persisted');
  });

  it('deletes a browser authorization kept there too', async () => {
    const main = startMain({
      config: oauthConfig({ keepSignInWithoutKeyring: true }),
    });
    unprotected.createUnprotectedSignIn({ userDataPath: main.profile }).write({
      kind: 'oauth',
      baseUrl: 'http://ha.local:8123',
      clientId: 'http://127.0.0.1:1/',
      redirectUri: 'http://127.0.0.1:1/oauth/callback',
      refreshToken: 'refresh',
    });

    await main.setKeep(false);

    expect(fs.existsSync(main.filePath)).toBe(false);
  });

  it('says so when the file cannot be deleted', async () => {
    const profile = createProfile();
    const filePath = path.join(profile, unprotected.UNPROTECTED_SIGN_IN_FILE);
    fs.mkdirSync(filePath);
    const main = startMain({ profile, config: tokenConfig({ keepSignInWithoutKeyring: true }) });

    const result = await main.setKeep(false);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/^Could not delete the saved sign-in file: /);
  });
});

describe('disconnecting a browser sign-in', () => {
  it('leaves the choice on for the sign-in that comes next', async () => {
    const main = startMain({
      config: oauthConfig({ keepSignInWithoutKeyring: true, oauthStatus: 'connected' }),
    });

    await expect(main.disconnect()).resolves.toMatchObject({ success: true });

    expect(main.config.homeAssistant).toEqual({
      url: 'http://ha.local:8123',
      // Disconnecting keeps the fallback address with the primary one.
      fallbackUrl: '',
      token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
      tokenEncrypted: false,
      authMethod: 'token',
      keepSignInWithoutKeyring: true,
    });
    expect(main.written[main.written.length - 1].homeAssistant.keepSignInWithoutKeyring).toBe(true);
    expect(main.oauthClient.revoke).toHaveBeenCalledTimes(1);
  });

  it('does not make the choice for a setup that never did', async () => {
    const main = startMain({ keyring: true, config: oauthConfig({ oauthStatus: 'connected' }) });

    await main.disconnect();

    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
  });
});

describe('a token kept without a keyring that is the sign-in no longer', () => {
  it('is deleted when the token is removed, so it does not come back at the next start', async () => {
    const main = startMain({ config: tokenConfig() });
    await main.setKeep(true);

    main.config.homeAssistant.token = PLACEHOLDER;
    await main.save();

    expect(fs.existsSync(main.filePath)).toBe(false);
    expect(main.nextStartConfig().homeAssistant.token).toBe(PLACEHOLDER);
  });

  it('is deleted when the setup signs in through the browser instead', async () => {
    const main = startMain({ config: tokenConfig() });
    await main.setKeep(true);

    main.config.homeAssistant.authMethod = 'oauth';
    await main.save();

    expect(fs.existsSync(main.filePath)).toBe(false);
  });

  it('leaves a browser authorization in the file alone', async () => {
    const main = startMain({ config: oauthConfig({ keepSignInWithoutKeyring: true }) });
    const authorization = {
      kind: 'oauth',
      baseUrl: 'http://ha.local:8123',
      clientId: 'http://127.0.0.1:1/',
      redirectUri: 'http://127.0.0.1:1/oauth/callback',
      refreshToken: 'refresh',
    };
    unprotected.createUnprotectedSignIn({ userDataPath: main.profile }).write(authorization);

    await main.save();

    expect(main.kept()).toEqual(authorization);
  });
});

describe('a start, once the keyring can be asked about', () => {
  it('never asks about the keyring for a setup that did not make the choice', async () => {
    const main = startMain({ config: tokenConfig(), keyring: true });

    await expect(main.settle()).resolves.toBe(false);

    expect(main.askedAboutKeyring).not.toHaveBeenCalled();
    expect(main.written).toHaveLength(0);
  });

  it('deletes a file left behind without the choice', async () => {
    const main = startMain({ config: tokenConfig() });
    unprotected
      .createUnprotectedSignIn({ userDataPath: main.profile })
      .write({ kind: 'token', token: 'left-behind' });

    await main.settle();

    expect(fs.existsSync(main.filePath)).toBe(false);
  });

  it('changes nothing while there is still no keyring', async () => {
    const main = startMain({ config: tokenConfig() });
    await main.setKeep(true);
    const writes = main.written.length;

    await expect(main.settle()).resolves.toBe(false);

    expect(main.kept()).toEqual({ kind: 'token', token: 'my-token' });
    expect(main.written).toHaveLength(writes);
  });

  it('moves the token into the keyring, deletes the file and withdraws the choice', async () => {
    const earlier = startMain({ config: tokenConfig() });
    await earlier.setKeep(true);
    // The next start, with a keyring: the token was read from the file at load.
    const main = startMain({
      profile: earlier.profile,
      keyring: true,
      config: tokenConfig({ keepSignInWithoutKeyring: true }),
    });

    await expect(main.settle()).resolves.toBe(true);

    const saved = main.written[main.written.length - 1];
    expect(saved.homeAssistant.tokenEncrypted).toBe(true);
    expect(saved.homeAssistant.token).toBe(Buffer.from('sealed:my-token').toString('base64'));
    expect(saved.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
    expect(fs.existsSync(main.filePath)).toBe(false);
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
  });

  it('keeps the file when the sealed token could not be written to config.json', async () => {
    const earlier = startMain({ config: tokenConfig() });
    await earlier.setKeep(true);
    const main = startMain({
      profile: earlier.profile,
      keyring: true,
      config: tokenConfig({ keepSignInWithoutKeyring: true }),
    });
    main.failNextWrite('disk full');

    await expect(main.settle()).resolves.toBe(false);

    expect(main.kept()).toEqual({ kind: 'token', token: 'my-token' });
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
  });

  it('leaves the token, the file and the choice alone when the keyring will not seal', async () => {
    const earlier = startMain({ config: tokenConfig() });
    await earlier.setKeep(true);
    const main = startMain({
      profile: earlier.profile,
      keyring: 'refusing',
      config: tokenConfig({ keepSignInWithoutKeyring: true }),
    });

    await expect(main.settle()).resolves.toBe(false);

    expect(main.written).toHaveLength(0);
    expect(main.kept()).toEqual({ kind: 'token', token: 'my-token' });
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
    expect(main.oauthClient.readCredentials).not.toHaveBeenCalled();
  });

  it('writes nothing when the keyring seals a check but not the token', async () => {
    const earlier = startMain({ config: tokenConfig() });
    await earlier.setKeep(true);
    const main = startMain({
      profile: earlier.profile,
      keyring: 'refusing-the-token',
      config: tokenConfig({ keepSignInWithoutKeyring: true }),
    });

    await expect(main.settle()).resolves.toBe(false);

    expect(main.written).toHaveLength(0);
    expect(main.kept()).toEqual({ kind: 'token', token: 'my-token' });
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
  });

  it('writes nothing when the keyring refuses the token for the save', async () => {
    const earlier = startMain({ config: tokenConfig() });
    await earlier.setKeep(true);
    const main = startMain({
      profile: earlier.profile,
      keyring: 'refusing-after-the-first',
      config: tokenConfig({ keepSignInWithoutKeyring: true }),
    });

    await expect(main.settle()).resolves.toBe(false);

    // config.json never says the choice is off while the file is the token's only copy: the save
    // that would withdraw it is not made, and the next start finds the file and the choice.
    expect(main.written).toHaveLength(0);
    expect(main.wroteToDisk()).toBe(0);
    expect(main.kept()).toEqual({ kind: 'token', token: 'my-token' });
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
    expect(main.log.warn).toHaveBeenCalledWith(
      'The choice to keep the sign-in without a keyring stays on:',
      'The keyring refused to seal it'
    );
    // Only that one save had to seal: a later one keeps the token in the file as usual.
    await main.save();
    const saved = main.written[main.written.length - 1];
    expect(saved.homeAssistant.keepSignInWithoutKeyring).toBe(true);
    expect(saved.tokenResetReason).toBeUndefined();
    expect(main.nextStartConfig().homeAssistant.token).toBe('my-token');
  });

  it('keeps the choice while the browser authorization is still in the file', async () => {
    const authorization = {
      kind: 'oauth',
      baseUrl: 'http://ha.local:8123',
      clientId: 'http://127.0.0.1:1234/',
      redirectUri: 'http://127.0.0.1:1234/callback',
      refreshToken: 'refresh-secret',
    };
    const profile = createProfile();
    unprotected.createUnprotectedSignIn({ userDataPath: profile }).write(authorization);
    const main = startMain({
      profile,
      keyring: true,
      config: oauthConfig({ keepSignInWithoutKeyring: true }),
    });
    // The client could not seal it, so it did not delete it either.
    main.oauthClient.readCredentials.mockReturnValue(authorization);

    await expect(main.settle()).resolves.toBe(false);

    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
    expect(main.kept()).toEqual(authorization);
    expect(main.written).toHaveLength(0);
  });

  it('has the OAuth client move a browser authorization into the keyring', async () => {
    const main = startMain({
      keyring: true,
      config: oauthConfig({ keepSignInWithoutKeyring: true }),
    });

    await expect(main.settle()).resolves.toBe(true);

    expect(main.oauthClient.readCredentials).toHaveBeenCalledTimes(1);
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
  });

  it('puts a moved authorization back in the file when the choice could not be withdrawn', async () => {
    const authorization = {
      kind: 'oauth',
      baseUrl: 'http://ha.local:8123',
      clientId: 'http://127.0.0.1:1234/',
      redirectUri: 'http://127.0.0.1:1234/callback',
      refreshToken: 'refresh-secret',
    };
    const profile = createProfile();
    unprotected.createUnprotectedSignIn({ userDataPath: profile }).write(authorization);
    const main = startMain({
      profile,
      keyring: true,
      config: oauthConfig({ keepSignInWithoutKeyring: true }),
    });
    // As the client does, through the store it shares with main: sealed into the keyring, and
    // the unprotected copy deleted.
    main.oauthClient.readCredentials.mockImplementation(() => {
      main.unprotectedSignIn.clear();
      return authorization;
    });
    main.failNextWrite('disk full');

    await expect(main.settle()).resolves.toBe(false);

    // config.json still holds the choice, and a start without a keyring finds the sign-in.
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
    expect(main.kept()).toEqual(authorization);
  });

  it('still withdraws the choice when the authorization cannot be read', async () => {
    const main = startMain({
      keyring: true,
      config: oauthConfig({ keepSignInWithoutKeyring: true }),
    });
    main.oauthClient.readCredentials.mockImplementation(() => {
      throw new Error('unreadable');
    });

    await expect(main.settle()).resolves.toBe(true);
    expect(main.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
  });
});

// The real update-config handler: a Settings save echoes the whole homeAssistant block back.
describe('a config sent back by the renderer', () => {
  const harness = createProfileSyncHarness();
  beforeEach(() => harness.setup());
  afterEach(() => harness.teardown());

  it('cannot make the choice', async () => {
    const device = useMainUpdateConfig(harness.createDevice('desktop', { syncing: false }));

    await device.saveSettings({
      edit: (config) => {
        config.homeAssistant = { ...config.homeAssistant, keepSignInWithoutKeyring: true };
      },
    });

    expect(device.config.homeAssistant.keepSignInWithoutKeyring).toBeUndefined();
  });

  it('cannot withdraw it', async () => {
    const device = useMainUpdateConfig(harness.createDevice('desktop', { syncing: false }));
    device.config.homeAssistant = {
      ...device.config.homeAssistant,
      keepSignInWithoutKeyring: true,
    };

    await device.saveSettings({
      edit: (config) => {
        delete config.homeAssistant.keepSignInWithoutKeyring;
      },
    });

    expect(device.config.homeAssistant.keepSignInWithoutKeyring).toBe(true);
  });
});

// loadConfig and the start-up sequence are not run here: these hold their order in place.
describe('where a start uses the Unprotected sign-in', () => {
  const between = (startMarker, endMarker) => sliceMain(startMarker, endMarker);

  it('withdraws the choice off Linux, then reads the kept token, before the reason is worked out', () => {
    const load = between('function loadConfig(', 'function enableDevelopmentClimateDemo(');
    const withdraw = load.indexOf('withdrawChoiceOffLinux(config, process.platform)');
    const adopt = load.indexOf('adoptUnprotectedToken(config, unprotectedSignIn');
    const reconcile = load.indexOf('reconcileTokenResetReason(config)', adopt);

    expect(withdraw).toBeGreaterThan(-1);
    expect(adopt).toBeGreaterThan(withdraw);
    expect(reconcile).toBeGreaterThan(adopt);
  });

  it('drops the choice from an imported legacy config before its first save', () => {
    const load = between('function loadConfig(', 'function enableDevelopmentClimateDemo(');
    const legacy = load.slice(load.indexOf('// Migrate legacy config if present in app directory'));
    const drop = legacy.indexOf('delete config.homeAssistant.keepSignInWithoutKeyring');
    const save = legacy.indexOf("configStore.save({ origin: 'startup' })");

    expect(drop).toBeGreaterThan(-1);
    expect(save).toBeGreaterThan(drop);
    // Nothing between the import and that save writes the config first.
    expect(legacy.slice(0, drop)).not.toContain('configStore.save(');
  });

  it('settles the file before the saved browser sign-in is restored', () => {
    const startup = between(
      'function schedulePostWindowStartupTasks(',
      'syncDesktopPinWindowsWithConfig()'
    );
    const settle = startup.indexOf('await settleUnprotectedSignIn()');
    const restore = startup.indexOf('startHomeAssistantOAuthRestore()');

    expect(settle).toBeGreaterThan(-1);
    expect(restore).toBeGreaterThan(settle);
  });

  it('puts the file back after any save that fails', () => {
    expect(mainSource).toContain('configStore.beforeWrite(restoreUnprotectedSignInIfUnwritten);');
  });
});
