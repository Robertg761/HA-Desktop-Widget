/** @jest-environment node */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { openServerRegistry } = require('../../src/server-registry.cjs');
const { HomeAssistantOAuthClient } = require('../../src/ha-oauth.cjs');
const { createUnprotectedSignIn } = require('../../src/unprotected-sign-in.cjs');

let root;
const restart = (commit) => commit();
const launch = () => openServerRegistry(root);
const add = () => launch().change({ action: 'add', name: 'Cabin' }, restart);
const switchTo = (id) => launch().change({ action: 'switch', id }, restart);
const remove = (id) => launch().change({ action: 'remove', id });
const configPath = () => path.join(launch().activeDirectory, 'config.json');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-servers-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('legacy config is adopted in place and round trips encrypted tokens, URLs and pages independently', async () => {
  const home = JSON.stringify({
    homeAssistant: {
      url: 'https://home.test',
      fallbackUrl: 'https://away.test',
      tokenEncrypted: true,
      token: 'ciphertext',
    },
    customTabs: [{ name: 'Home lights' }],
  });
  fs.writeFileSync(path.join(root, 'config.json'), home);
  expect(launch().activeDirectory).toBe(root);
  expect(launch().snapshot().servers).toHaveLength(1);
  const { activeId } = await add();
  expect(fs.existsSync(configPath())).toBe(false);
  fs.mkdirSync(launch().activeDirectory, { recursive: true });
  const cabin = JSON.stringify({
    homeAssistant: { url: 'https://cabin.test', tokenEncrypted: true, token: 'another' },
    customTabs: [],
  });
  fs.writeFileSync(configPath(), cabin);
  await launch().change({ action: 'rename', id: activeId, name: 'Office' });
  await switchTo('original');
  expect(fs.readFileSync(configPath(), 'utf8')).toBe(home);
  await switchTo(activeId);
  expect(fs.readFileSync(configPath(), 'utf8')).toBe(cabin);
  expect(launch().snapshot().servers[1].name).toBe('Office');
  expect(fs.readFileSync(path.join(root, 'servers.json'), 'utf8')).not.toMatch(
    /token|https|customTabs/
  );
});

function oauth() {
  return new HomeAssistantOAuthClient({
    userDataPath: launch().activeDirectory,
    safeStorage: { encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() },
    isSecureStorageAvailable: () => true,
  });
}
function signIn(refreshToken) {
  oauth().writeCredentials({
    baseUrl: 'https://ha.test',
    clientId: 'http://localhost:1234/',
    redirectUri: 'http://localhost:1234/oauth/callback',
    refreshToken,
  });
}

test.each([true, false])(
  'credentials are scoped by ID even at identical URLs, purge original=%s',
  async (original) => {
    signIn('home-secret');
    const first = oauth();
    const { activeId } = await add();
    expect(oauth().readCredentials()).toBeNull();
    signIn('second-secret');
    expect(first.readCredentials().refreshToken).toBe('home-secret');
    expect(oauth().readCredentials().refreshToken).toBe('second-secret');
    if (original) await switchTo('original');
    const victim = oauth();
    const dir = launch().activeDirectory;
    const plain = createUnprotectedSignIn({ userDataPath: dir });
    plain.write({ kind: 'token', token: 'linux-secret' });
    for (const file of ['config.json', 'config.backup.json', 'config.pre-save.123.json']) {
      fs.writeFileSync(path.join(dir, file), 'sealed');
    }
    await switchTo(original ? activeId : 'original');
    await remove(original ? 'original' : activeId);
    for (const file of [
      victim.credentialsPath,
      plain.path,
      path.join(dir, 'config.json'),
      path.join(dir, 'config.backup.json'),
      path.join(dir, 'config.pre-save.123.json'),
    ]) {
      expect(fs.existsSync(file)).toBe(false);
    }
    expect(oauth().readCredentials().refreshToken).toBe(original ? 'second-secret' : 'home-secret');
    expect(launch().snapshot().servers).toHaveLength(1);
  }
);

test('a failed flush never commits a switch and a stale process keeps its original paths', async () => {
  const old = launch();
  await expect(
    old.change({ action: 'add', name: 'Work' }, () => {
      throw new Error('flush failed');
    })
  ).rejects.toThrow('flush failed');
  expect(launch().snapshot().activeId).toBe('original');
  await old.change({ action: 'add', name: 'Work' }, restart);
  expect(old.activeDirectory).toBe(root);
  expect(launch().activeDirectory).not.toBe(root);
});

test('rejects removal of active or unknown servers and refuses unsafe persisted paths', async () => {
  await expect(remove('original')).rejects.toThrow();
  await expect(remove('../')).rejects.toThrow();
  await expect(switchTo('unknown')).rejects.toThrow();
  fs.writeFileSync(
    path.join(root, 'servers.json'),
    JSON.stringify({ activeId: '..', servers: [{ id: '..', name: 'Bad' }] })
  );
  expect(launch).toThrow();
});

test('switch drains writes, tears down runtime, schedules a fresh process and exits the old renderer', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
  const slice = (start, end) =>
    source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  const order = [];
  const context = {
    process: { env: {} },
    serverRegistry: launch(),
    quitFinalizationStarted: false,
    freezePendingWindowBoundsForShutdown: jest.fn(),
    capturePendingWindowBoundsForShutdown: jest.fn(),
    profileSyncEngine: { pause: () => order.push('pause') },
    setTimeout,
    clearTimeout,
    QUIT_FINALIZATION_TIMEOUT_MS: 5000,
    configStore: {
      close: async (flush) => {
        order.push('drain');
        flush();
      },
      flushSync: () => {
        expect(launch().snapshot().activeId).toBe('original');
        order.push('flush');
        return { success: true };
      },
    },
    shutDownRuntimeAfterConfigFlush: () => order.push('shutdown'),
    isLayerShellChildProcess: false,
    getRelaunchOptions: () => ({}),
    app: { relaunch: () => order.push('relaunch'), exit: () => order.push('exit') },
    refreshTrayMenu: jest.fn(),
    log: { warn: jest.fn() },
  };
  vm.runInNewContext(
    slice(
      'async function flushConfigForBoundedExit(',
      'function shutDownRuntimeAfterConfigFlush('
    ) +
      slice('async function manageServer(', 'ipcRoutes.handle(') +
      slice('function finishRestart()', 'ipcRoutes.handle('),
    context
  );
  await context.manageServer({ action: 'add', name: 'Office' });
  expect(order).toEqual(['pause', 'drain', 'flush', 'shutdown', 'relaunch', 'exit']);
  expect(launch().snapshot().activeId).not.toBe('original');
});

test('failed registry replacement leaves credentials intact and interrupted removal resumes', async () => {
  signIn('original');
  const first = oauth();
  await add();
  const write = jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
    throw new Error('full');
  });
  try {
    await expect(remove('original')).rejects.toThrow('full');
  } finally {
    write.mockRestore();
  }
  expect(first.readCredentials().refreshToken).toBe('original');
  const registry = launch().snapshot();
  const interrupted = {
    ...registry,
    servers: registry.servers.slice(1),
    pendingRemoval: 'original',
  };
  fs.writeFileSync(path.join(root, 'servers.json'), JSON.stringify(interrupted));
  expect(launch().snapshot().servers).toHaveLength(1);
  expect(first.readCredentials()).toBeNull();
});

test('a development relaunch cannot overwrite the original server', async () => {
  const { cloneProductionProfile } = require('../../src/dev-profile-clone.cjs');
  const production = path.join(root, 'production');
  fs.mkdirSync(production);
  fs.writeFileSync(path.join(production, 'config.json'), 'production');
  fs.writeFileSync(configPath(), 'development');
  await add();
  cloneProductionProfile({ developmentUserDataPath: root, productionUserDataPath: production });
  expect(fs.readFileSync(path.join(root, 'config.json'), 'utf8')).toBe('development');
});
