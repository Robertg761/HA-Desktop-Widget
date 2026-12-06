/** @jest-environment node */
// How main.js uses src/still-running-notice.cjs: where "already told" is kept, when it stays
// silent, and which ways of hiding the window say it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createStillRunningNotice } = require('../../src/still-running-notice.cjs');

const source = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');
const start = source.indexOf('const stillRunningNoticeFile = ');
const wiring = source.slice(
  start,
  source.indexOf("/**\n * The title bar's minimize button.", start)
);

let userDataPath;
beforeEach(() => {
  userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'still-running-'));
});
afterEach(() => fs.rmSync(userDataPath, { recursive: true, force: true }));

function load({ platform = 'win32', smokeTest = false, quitting = false } = {}) {
  const shown = [];
  class ElectronNotification {
    constructor(options) {
      this.options = options;
      this.listeners = {};
    }
    static isSupported() {
      return true;
    }
    on(name, listener) {
      this.listeners[name] = listener;
    }
    show() {
      shown.push(this);
      this.listeners.show();
    }
  }
  const context = {
    process: { platform },
    fs,
    path,
    userDataPath,
    createStillRunningNotice,
    ElectronNotification,
    IS_SMOKE_TEST_MODE: smokeTest,
    isQuitting: quitting,
    trayHostMissing: true,
    isGnome: () => true,
    mainT: (key) => `translated: ${key}`,
    showMainWindowFromTray: jest.fn(),
    log: { warn: jest.fn() },
  };
  vm.runInNewContext(wiring, context);
  return { context, shown };
}
const noticeFile = () => path.join(userDataPath, 'still-running-notice.json');

it('says it in the language of the app, and a click brings the widget back', () => {
  const { context, shown } = load({ platform: 'darwin' });

  context.announceStillRunning();

  expect(shown).toHaveLength(1);
  expect(shown[0].options).toEqual({
    title: 'translated: HA Desktop Widget is still running',
    body: 'translated: It is in the menu bar. Open the app again to bring it back.',
  });
  shown[0].listeners.click();
  expect(context.showMainWindowFromTray).toHaveBeenCalledTimes(1);
});

it('remembers beside the config that Windows was told, and stays silent on every run after', () => {
  const first = load();
  first.context.announceStillRunning();
  expect(first.shown).toHaveLength(1);
  expect(JSON.parse(fs.readFileSync(noticeFile(), 'utf8'))).toEqual({ told: true });

  const next = load();
  next.context.announceStillRunning();
  expect(next.shown).toHaveLength(0);
});

it('says it despite a notice file that cannot be read', () => {
  fs.writeFileSync(noticeFile(), '{"told": tr');
  const { context, shown } = load();

  context.announceStillRunning();

  expect(shown).toHaveLength(1);
  expect(context.log.warn).toHaveBeenCalled();
});

it('tells GNOME with no tray every run, and keeps no file for it', () => {
  const first = load({ platform: 'linux' });
  first.context.announceStillRunning();
  const next = load({ platform: 'linux' });
  next.context.announceStillRunning();

  expect(first.shown).toHaveLength(1);
  expect(next.shown).toHaveLength(1);
  expect(fs.existsSync(noticeFile())).toBe(false);
});

it.each([
  ['a packaging check that closes the window itself', { smokeTest: true }],
  ['the app is quitting', { quitting: true }],
])('says nothing during %s, and leaves the notice for a real hide', (_case, options) => {
  const { context, shown } = load(options);

  context.announceStillRunning();

  expect(shown).toHaveLength(0);
  expect(fs.existsSync(noticeFile())).toBe(false);
});
