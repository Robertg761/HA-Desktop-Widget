/** @jest-environment node */
// How main.js uses src/applications-folder-offer.cjs: where a "no" is kept, which runs are never
// asked, and that the question comes before there is a window to lose.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createApplicationsFolderOffer } = require('../../src/applications-folder-offer.cjs');

const source = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
const start = source.indexOf('const applicationsFolderOfferFile = ');
const wiring = source.slice(
  start,
  source.indexOf('\n}\n', source.indexOf('function settleApplicationsFolderMove()', start)) + 3
);

let userDataPath;
beforeEach(() => {
  userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'applications-folder-'));
});
afterEach(() => fs.rmSync(userDataPath, { recursive: true, force: true }));

function load({
  answer = 1,
  dev = false,
  smokeTest = false,
  isolated = false,
  atLogin = false,
  inApplications = false,
  moveError = '',
  profile = userDataPath,
} = {}) {
  const app = {
    isPackaged: true,
    isInApplicationsFolder: () => inApplications,
    getPath: () =>
      '/Volumes/HA Desktop Widget/HA Desktop Widget.app/Contents/MacOS/HA Desktop Widget',
    getLoginItemSettings: () => ({ openAtLogin: false }),
    focus: jest.fn(),
    moveToApplicationsFolder: jest.fn(() => {
      if (moveError) throw new Error(moveError);
      return true;
    }),
  };
  const dialog = { showMessageBoxSync: jest.fn(() => answer), showErrorBox: jest.fn() };
  const context = {
    process: { platform: 'darwin' },
    fs,
    path,
    userDataPath: profile,
    serverDirectory: profile,
    CONFIG_FILE_NAME: 'config.json',
    app,
    dialog,
    createApplicationsFolderOffer,
    IS_DEV_MODE: dev,
    IS_SMOKE_TEST_MODE: smokeTest,
    IS_ISOLATED_PROFILE: isolated,
    openedAtLogin: () => atLogin,
    loginItem: { setOpenAtLogin: jest.fn(() => ({ success: true })) },
    localizationService: {
      translate: jest.fn(
        (language, key, vars = {}) => `${language}: ${key.replace('{{error}}', vars.error)}`
      ),
    },
    // The config is not loaded yet when the question is asked.
    config: undefined,
    log: { warn: jest.fn() },
  };
  vm.runInNewContext(wiring, context);
  return { context, app, dialog };
}
const noteFile = () => path.join(userDataPath, 'applications-folder-offer.json');

it('found the wiring in main.js', () => {
  expect(start).toBeGreaterThan(-1);
  expect(wiring).toContain('function offerApplicationsFolder()');
});

it('asks a first run in the language of the system, and says the app is leaving on a yes', () => {
  const { context, app, dialog } = load({ answer: 0 });

  expect(context.offerApplicationsFolder()).toBe(true);
  expect(dialog.showMessageBoxSync.mock.calls[0][0]).toMatchObject({
    message: 'auto: Move HA Desktop Widget to your Applications folder?',
    buttons: ['auto: Move to Applications', "auto: Don't Move"],
  });
  expect(app.moveToApplicationsFolder).toHaveBeenCalledTimes(1);
});

it('leaves nothing behind on a yes, so the copy in Applications starts as a first run', () => {
  const { context } = load({ answer: 0 });

  context.offerApplicationsFolder();

  expect(fs.readdirSync(userDataPath)).toEqual([]);
});

it('asks someone who chose a language in that language, read from the config on disk', () => {
  fs.writeFileSync(
    path.join(userDataPath, 'config.json'),
    JSON.stringify({ ui: { language: 'fr' } })
  );
  const { context, dialog } = load();

  context.offerApplicationsFolder();

  expect(dialog.showMessageBoxSync.mock.calls[0][0].message).toBe(
    'fr: Move HA Desktop Widget to your Applications folder?'
  );
});

it.each([
  ['is damaged', 'not json'],
  ['names no language', JSON.stringify({ ui: {} })],
  ['names something that is not a language', JSON.stringify({ ui: { language: 7 } })],
])('asks in the language of the system when the config %s', (_name, text) => {
  fs.writeFileSync(path.join(userDataPath, 'config.json'), text);
  const { context, dialog } = load();

  context.offerApplicationsFolder();

  expect(dialog.showMessageBoxSync.mock.calls[0][0].message).toMatch(/^auto: /);
});

it('keeps a no on a first run, whose folder does not exist yet', () => {
  const profile = path.join(userDataPath, 'not-made-yet');
  const first = load({ profile });
  expect(first.context.offerApplicationsFolder()).toBe(false);
  expect(first.context.log.warn).not.toHaveBeenCalled();

  const second = load({ profile });
  second.context.offerApplicationsFolder();
  expect(second.dialog.showMessageBoxSync).not.toHaveBeenCalled();
});

it('keeps a no beside the config, and no later run asks', () => {
  const first = load();
  expect(first.context.offerApplicationsFolder()).toBe(false);
  expect(JSON.parse(fs.readFileSync(noteFile(), 'utf8'))).toEqual({ declined: true });
  if (process.platform !== 'win32') expect(fs.statSync(noteFile()).mode & 0o777).toBe(0o600);

  const second = load({ answer: 0 });
  expect(second.context.offerApplicationsFolder()).toBe(false);
  expect(second.dialog.showMessageBoxSync).not.toHaveBeenCalled();
  expect(second.app.moveToApplicationsFolder).not.toHaveBeenCalled();
});

it('asks when the note is not one it wrote', () => {
  fs.writeFileSync(noteFile(), 'not json');
  const { context, dialog } = load();

  expect(context.offerApplicationsFolder()).toBe(false);
  expect(dialog.showMessageBoxSync).toHaveBeenCalledTimes(1);
});

it.each([
  ['a development run', { dev: true }],
  ['a packaging check, with nobody there to answer', { smokeTest: true }],
  ['a test profile', { isolated: true }],
  ['a start by macOS at login, behind what the person is doing', { atLogin: true }],
])('does not ask %s', (_name, flags) => {
  const { context, dialog, app } = load({ answer: 0, ...flags });

  expect(context.offerApplicationsFolder()).toBe(false);
  expect(dialog.showMessageBoxSync).not.toHaveBeenCalled();
  expect(app.moveToApplicationsFolder).not.toHaveBeenCalled();
  expect(fs.existsSync(noteFile())).toBe(false);
});

it('goes on starting the app after a move that failed, and says why in the language of the app', () => {
  fs.writeFileSync(
    path.join(userDataPath, 'config.json'),
    JSON.stringify({ ui: { language: 'es' } })
  );
  const { context, dialog } = load({ answer: 0, moveError: 'The disk is full' });

  // Not "moved": that would stop the startup and leave a running app with no window.
  expect(context.offerApplicationsFolder()).toBe(false);
  expect(dialog.showErrorBox).toHaveBeenCalledWith(
    'es: HA Desktop Widget could not be moved',
    'es: Drag it into the Applications folder in Finder instead. (The disk is full)'
  );
  expect(JSON.parse(fs.readFileSync(noteFile(), 'utf8'))).toEqual({ declined: true });
});

describe('the first start from Applications after a move', () => {
  it('turns Start at login back on through the Start at login setting, and drops the note', () => {
    fs.writeFileSync(noteFile(), JSON.stringify({ restoreStartAtLogin: true }));
    const { context } = load({ inApplications: true });

    context.settleApplicationsFolderMove();

    expect(context.loginItem.setOpenAtLogin).toHaveBeenCalledWith(true);
    expect(fs.existsSync(noteFile())).toBe(false);
  });

  it('touches nothing when there was no move', () => {
    const { context } = load({ inApplications: true });

    context.settleApplicationsFolderMove();

    expect(context.loginItem.setOpenAtLogin).not.toHaveBeenCalled();
  });

  it.each([
    ['a development run', { dev: true }],
    ['a packaging check', { smokeTest: true }],
    ['a test profile', { isolated: true }],
  ])('touches nothing in %s', (_name, flags) => {
    fs.writeFileSync(noteFile(), JSON.stringify({ restoreStartAtLogin: true }));
    const { context } = load({ inApplications: true, ...flags });

    context.settleApplicationsFolderMove();

    expect(context.loginItem.setOpenAtLogin).not.toHaveBeenCalled();
    expect(fs.existsSync(noteFile())).toBe(true);
  });
});

// What opening the app again does while the question is up is in main-window-startup.test.js.
it('asks before anything else starts, and stops starting up on a yes', () => {
  const startup = source.slice(source.indexOf('  .whenReady()\n'));
  // An instance that lost the single-instance lock is leaving and asks nothing. Everything after
  // the question (display watching, the config, the window) would otherwise run with it still up.
  expect(startup).toMatch(
    /if \(!gotSingleInstanceLock\) return;\n(?:\s*\/\/[^\n]*\n)+\s*if \(offerApplicationsFolder\(\)\) return;\n\s*settleApplicationsFolderMove\(\);\n\s*watchDisplayChanges\(\);/
  );
  const asked = startup.indexOf('if (offerApplicationsFolder()) return;');
  expect(asked).toBeLessThan(startup.indexOf('loadConfig({ deferSecureStorage: true });'));
  expect(asked).toBeLessThan(startup.indexOf('createWindow();'));
});

it('quits without saving a config that was never loaded', () => {
  // The quit that follows a move must not write a first config.json: see offerApplicationsFolder.
  expect(source).toMatch(
    /app\.on\('before-quit', \(event\) => \{\n\s*if \(!gotSingleInstanceLock \|\| !config\) return;/
  );
});
