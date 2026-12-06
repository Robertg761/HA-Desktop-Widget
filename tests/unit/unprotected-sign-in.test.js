/** @jest-environment node */
// The Unprotected sign-in's file: where a Linux desktop with no keyring keeps its Home Assistant
// sign-in once its user has chosen to. Run against a real temporary folder, because what matters
// about the file is where it is and who can open it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  UNPROTECTED_SIGN_IN_FILE,
  adoptUnprotectedToken,
  createUnprotectedSignIn,
  forgetUnprotectedToken,
  keepTokenUnprotected,
  keepsSignInWithoutKeyring,
  rememberUnprotectedSignIn,
  withdrawChoiceOffLinux,
} = require('../../src/unprotected-sign-in.cjs');

const oauth = {
  kind: 'oauth',
  baseUrl: 'http://ha.local:8123',
  clientId: 'http://127.0.0.1:1234',
  redirectUri: 'http://127.0.0.1:1234/callback',
  refreshToken: 'refresh-secret',
};
const posix = process.platform !== 'win32';

describe('the Unprotected sign-in file', () => {
  let profile;
  beforeEach(() => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-unprotected-'));
  });
  afterEach(() => {
    fs.rmSync(profile, { recursive: true, force: true });
  });

  it('lives in the profile folder and holds nothing until something is kept', () => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });

    expect(signIn.path).toBe(path.join(profile, UNPROTECTED_SIGN_IN_FILE));
    expect(signIn.read()).toBeNull();
    expect(fs.existsSync(signIn.path)).toBe(false);
  });

  it.each([
    ['an access token', { kind: 'token', token: 'long-lived-secret' }],
    ['a browser authorization', oauth],
  ])('keeps %s for the next start, in a file only its owner can open', (_, kept) => {
    createUnprotectedSignIn({ userDataPath: profile }).write(kept);

    const nextStart = createUnprotectedSignIn({ userDataPath: profile });
    expect(nextStart.read()).toEqual(kept);
    if (posix) expect(fs.statSync(nextStart.path).mode & 0o777).toBe(0o600);
    // Nothing is left beside it.
    expect(fs.readdirSync(profile)).toEqual([UNPROTECTED_SIGN_IN_FILE]);
  });

  it('tightens a file that was left open to others when it writes again', () => {
    if (!posix) return;
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    signIn.write({ kind: 'token', token: 'first' });
    fs.chmodSync(signIn.path, 0o644);

    signIn.write({ kind: 'token', token: 'second' });

    expect(fs.statSync(signIn.path).mode & 0o777).toBe(0o600);
  });

  it('holds one sign-in: keeping another replaces it', () => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    signIn.write({ kind: 'token', token: 'long-lived-secret' });

    signIn.write(oauth);

    expect(signIn.read()).toEqual(oauth);
    expect(fs.readFileSync(signIn.path, 'utf8')).not.toContain('long-lived-secret');
  });

  it('keeps only the fields of a sign-in', () => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });

    signIn.write({ ...oauth, accessToken: 'short-lived', expiresAt: 5 });

    expect(JSON.parse(fs.readFileSync(signIn.path, 'utf8'))).toEqual({ version: 1, ...oauth });
  });

  it('deletes the file when cleared, and clearing nothing is not an error', () => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    signIn.write(oauth);

    signIn.clear();
    signIn.clear();

    expect(signIn.read()).toBeNull();
    expect(fs.existsSync(signIn.path)).toBe(false);
  });

  it.each([
    ['nothing to keep', null],
    ['a token that is empty', { kind: 'token', token: '' }],
    ['an authorization missing its refresh token', { ...oauth, refreshToken: '' }],
    ['a kind it does not know', { kind: 'password', password: 'x' }],
  ])('refuses to write %s', (_, value) => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });

    expect(() => signIn.write(value)).toThrow('Not a Home Assistant sign-in');
    expect(fs.existsSync(signIn.path)).toBe(false);
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['another version', JSON.stringify({ version: 2, kind: 'token', token: 'x' })],
    ['a sign-in with a field missing', JSON.stringify({ version: 1, kind: 'oauth' })],
  ])('reads %s as nothing kept', (_, text) => {
    fs.writeFileSync(path.join(profile, UNPROTECTED_SIGN_IN_FILE), text);

    expect(createUnprotectedSignIn({ userDataPath: profile }).read()).toBeNull();
  });

  it('leaves the old sign-in whole, and no stray file, when a write fails', () => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    signIn.write({ kind: 'token', token: 'first' });
    const failing = createUnprotectedSignIn({
      userDataPath: profile,
      fs: {
        ...fs,
        renameSync: () => {
          throw new Error('disk full');
        },
      },
    });

    expect(() => failing.write({ kind: 'token', token: 'second' })).toThrow('disk full');

    expect(createUnprotectedSignIn({ userDataPath: profile }).read()).toEqual({
      kind: 'token',
      token: 'first',
    });
    expect(fs.readdirSync(profile)).toEqual([UNPROTECTED_SIGN_IN_FILE]);
  });
});

describe('a write the widget did not live to finish', () => {
  let profile;
  beforeEach(() => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-unprotected-'));
  });
  afterEach(() => {
    fs.rmSync(profile, { recursive: true, force: true });
  });
  // What a crash between writing and moving leaves beside the file.
  const leaveTemporaryFile = () => {
    const leftover = path.join(profile, `${UNPROTECTED_SIGN_IN_FILE}.tmp`);
    fs.writeFileSync(leftover, '{"version":1,"kind":"token","token":"half-written"}');
    return leftover;
  };

  it('is not read as a sign-in, and the next write replaces it', () => {
    leaveTemporaryFile();
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    expect(signIn.read()).toBeNull();

    signIn.write({ kind: 'token', token: 'whole' });

    expect(fs.readdirSync(profile)).toEqual([UNPROTECTED_SIGN_IN_FILE]);
    expect(createUnprotectedSignIn({ userDataPath: profile }).read()).toEqual({
      kind: 'token',
      token: 'whole',
    });
  });

  it('is deleted with the file, and when there is no file', () => {
    const leftover = leaveTemporaryFile();

    createUnprotectedSignIn({ userDataPath: profile }).clear();

    expect(fs.existsSync(leftover)).toBe(false);
    expect(fs.readdirSync(profile)).toEqual([]);
  });

  it('is on disk before it replaces the file', () => {
    const calls = [];
    const signIn = createUnprotectedSignIn({
      userDataPath: profile,
      fs: {
        ...fs,
        fsyncSync: (fd) => {
          calls.push('fsync');
          return fs.fsyncSync(fd);
        },
        renameSync: (from, to) => {
          calls.push('rename');
          return fs.renameSync(from, to);
        },
      },
    });

    signIn.write({ kind: 'token', token: 'durable' });

    expect(calls).toEqual(['fsync', 'rename']);
  });
});

describe('a save that fails after changing the Unprotected sign-in', () => {
  let profile;
  beforeEach(() => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-unprotected-'));
  });
  afterEach(() => {
    fs.rmSync(profile, { recursive: true, force: true });
  });

  it('takes out a token the save put in', () => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    const restore = rememberUnprotectedSignIn(signIn);
    signIn.write({ kind: 'token', token: 'never-saved' });

    restore();

    expect(signIn.read()).toBeNull();
    expect(fs.existsSync(signIn.path)).toBe(false);
  });

  it.each([
    ['replaced', (signIn) => signIn.write({ kind: 'token', token: 'newer' })],
    ['deleted', (signIn) => signIn.clear()],
  ])('puts back what the save %s', (_, change) => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    signIn.write(oauth);
    const restore = rememberUnprotectedSignIn(signIn);
    change(signIn);

    restore();

    expect(createUnprotectedSignIn({ userDataPath: profile }).read()).toEqual(oauth);
  });

  it('writes nothing when the save left the file alone', () => {
    const signIn = createUnprotectedSignIn({ userDataPath: profile });
    signIn.write(oauth);
    const written = fs.statSync(signIn.path).mtimeMs;
    const restore = rememberUnprotectedSignIn(signIn);

    restore();

    expect(fs.statSync(signIn.path).mtimeMs).toBe(written);
  });
});

describe('the choice on a system that is not Linux', () => {
  const choosing = () => ({
    homeAssistant: { url: 'http://ha.local', keepSignInWithoutKeyring: true },
  });

  it.each(['win32', 'darwin'])('is withdrawn at load on %s', (platform) => {
    const config = choosing();

    expect(withdrawChoiceOffLinux(config, platform)).toBe(true);

    expect(config.homeAssistant).toEqual({ url: 'http://ha.local' });
    expect(keepsSignInWithoutKeyring(config)).toBe(false);
  });

  it('stands on Linux, and nothing is withdrawn where it was never made', () => {
    const config = choosing();
    expect(withdrawChoiceOffLinux(config, 'linux')).toBe(false);
    expect(config.homeAssistant.keepSignInWithoutKeyring).toBe(true);

    expect(withdrawChoiceOffLinux({ homeAssistant: {} }, 'win32')).toBe(false);
    expect(withdrawChoiceOffLinux({}, 'darwin')).toBe(false);
  });
});

describe('keepsSignInWithoutKeyring', () => {
  it.each([
    [{ homeAssistant: { keepSignInWithoutKeyring: true } }, true],
    [{ homeAssistant: { keepSignInWithoutKeyring: 'true' } }, false],
    [{ homeAssistant: {} }, false],
    [{}, false],
    [null, false],
  ])('reads %p as %p', (config, expected) => {
    expect(keepsSignInWithoutKeyring(config)).toBe(expected);
  });
});

// The access token's way in and out of the file, as main.js uses it at start and at each save.
describe('an access token in the Unprotected sign-in', () => {
  const PLACEHOLDER = 'YOUR_LONG_LIVED_ACCESS_TOKEN';
  const isMissingToken = (token) => !token || token === PLACEHOLDER;
  const keeping = (homeAssistant = {}, rest = {}) => ({
    homeAssistant: { keepSignInWithoutKeyring: true, authMethod: 'token', ...homeAssistant },
    ...rest,
  });
  // The file, in memory.
  function createFile(kept = null) {
    let held = kept;
    return {
      read: () => held,
      write: jest.fn((signIn) => {
        held = signIn;
      }),
      clear: jest.fn(() => {
        held = null;
      }),
    };
  }

  describe('at start', () => {
    it.each([[undefined], [''], [PLACEHOLDER]])(
      'is given to a config whose own token is %p',
      (token) => {
        const config = keeping({ token }, { tokenResetReason: 'not_persisted' });

        expect(
          adoptUnprotectedToken(
            config,
            createFile({ kind: 'token', token: 'kept' }),
            isMissingToken
          )
        ).toBe(true);

        expect(config.homeAssistant.token).toBe('kept');
        expect(config.tokenResetReason).toBeUndefined();
      }
    );

    it.each([
      ['has not chosen to keep its sign-in', { keepSignInWithoutKeyring: false }],
      ['signs in through the browser', { authMethod: 'oauth' }],
      ['has a sealed token of its own', { token: 'c2VhbGVk', tokenEncrypted: true }],
      ['has a token of its own', { token: 'typed-this-session' }],
    ])('is not given to a config that %s', (_, homeAssistant) => {
      const config = keeping({ token: PLACEHOLDER, ...homeAssistant });
      const before = JSON.stringify(config);

      expect(
        adoptUnprotectedToken(config, createFile({ kind: 'token', token: 'kept' }), isMissingToken)
      ).toBe(false);

      expect(JSON.stringify(config)).toBe(before);
    });

    it('is not made out of a browser authorization kept there', () => {
      const config = keeping({ token: PLACEHOLDER });

      expect(adoptUnprotectedToken(config, createFile(oauth), isMissingToken)).toBe(false);
      expect(config.homeAssistant.token).toBe(PLACEHOLDER);
    });
  });

  describe('at save', () => {
    it('is kept when the setup chose that, replacing whatever the file held', () => {
      const file = createFile(oauth);

      expect(keepTokenUnprotected(keeping(), 'typed', file)).toBe(true);

      expect(file.read()).toEqual({ kind: 'token', token: 'typed' });
    });

    it('is not written again when the file already holds it', () => {
      const file = createFile({ kind: 'token', token: 'typed' });

      expect(keepTokenUnprotected(keeping(), 'typed', file)).toBe(true);

      expect(file.write).not.toHaveBeenCalled();
    });

    it.each([
      ['the setup has not chosen to', { homeAssistant: {} }, 'typed'],
      ['there is no token', keeping(), ''],
    ])('is kept nowhere when %s', (_, config, token) => {
      const file = createFile();

      expect(keepTokenUnprotected(config, token, file)).toBe(false);

      expect(file.write).not.toHaveBeenCalled();
    });
  });

  describe('when it is no longer the sign-in', () => {
    it('is deleted', () => {
      const file = createFile({ kind: 'token', token: 'kept' });

      expect(forgetUnprotectedToken(file)).toBe(true);
      expect(file.read()).toBeNull();
    });

    it.each([
      ['a browser authorization', oauth],
      ['nothing', null],
    ])('leaves %s in the file alone', (_, kept) => {
      const file = createFile(kept);

      expect(forgetUnprotectedToken(file)).toBe(false);
      expect(file.clear).not.toHaveBeenCalled();
    });
  });
});
