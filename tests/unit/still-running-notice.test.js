/** @jest-environment node */
// The X and the minimize button hide the widget instead of quitting it. The first time, the app
// says so and where to find it: once ever on Windows and macOS, once a run on a GNOME with no tray.
const { createStillRunningNotice } = require('../../src/still-running-notice.cjs');

function setup({ platform, trayMissing = false, gnome = false, supported = true, stored } = {}) {
  const shown = [];
  class Notification {
    constructor(options) {
      this.options = options;
      this.listeners = {};
    }
    static isSupported() {
      return notices.supported;
    }
    on(name, listener) {
      this.listeners[name] = listener;
    }
    show() {
      if (notices.failToShow) throw new Error('no notification service');
      // The system answers: it is on screen, it was refused, or (held) nothing yet.
      if (notices.refused) this.listeners.failed({}, 'notifications are turned off');
      else {
        shown.push(this);
        if (!notices.held) this.listeners.show();
      }
    }
  }
  const notices = { supported, failToShow: false, refused: false, held: false };
  // What a file beside the config would hold, shared by every "run" a test starts.
  const disk = stored || { told: false, unreadable: false, unwritable: false };
  const onClick = jest.fn();
  const log = { warn: jest.fn() };
  const run = () =>
    createStillRunningNotice({
      platform,
      Notification,
      translate: (key) => key,
      onClick,
      isTrayMissing: () => trayMissing,
      isGnome: () => gnome,
      store: {
        read: () => {
          if (disk.unreadable) throw new Error('damaged');
          return disk.told;
        },
        write: () => {
          if (disk.unwritable) throw new Error('read-only');
          disk.told = true;
        },
      },
      log,
    });
  return { notice: run(), run, shown, notices, disk, onClick, log };
}

describe.each([
  [
    'win32',
    'It is in the notification area, by the clock or under the ^ arrow there. Open the app again to bring it back.',
  ],
  ['darwin', 'It is in the menu bar. Open the app again to bring it back.'],
])('on %s', (platform, body) => {
  it('says once that the widget is still running, where it is and how to bring it back', () => {
    const { notice, shown, onClick } = setup({ platform });

    expect(notice.announce()).toBe(true);
    expect(notice.announce()).toBe(false);

    expect(shown).toHaveLength(1);
    expect(shown[0].options).toEqual({ title: 'HA Desktop Widget is still running', body });
    shown[0].listeners.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('never says it again on a later run', () => {
    const { notice, run, shown } = setup({ platform });
    notice.announce();

    const nextRun = run();
    expect(nextRun.announce()).toBe(false);
    expect(nextRun.announce()).toBe(false);

    expect(shown).toHaveLength(1);
  });

  it('waits for a hide it can be said at when notifications are not available', () => {
    const { notice, shown, notices, disk } = setup({ platform, supported: false });

    expect(notice.announce()).toBe(false);
    expect(disk.told).toBe(false);

    notices.supported = true;
    expect(notice.announce()).toBe(true);
    expect(shown).toHaveLength(1);
    expect(disk.told).toBe(true);
  });

  it('does not count a notification that could not be shown as said', () => {
    const { notice, shown, notices, disk, log } = setup({ platform });
    notices.failToShow = true;

    expect(notice.announce()).toBe(false);

    expect(disk.told).toBe(false);
    expect(log.warn).toHaveBeenCalled();
    // The next hide of the same run says it.
    notices.failToShow = false;
    expect(notice.announce()).toBe(true);
    expect(shown).toHaveLength(1);
    expect(disk.told).toBe(true);
  });

  it('says it again at the next hide when the system refused to show it', () => {
    const { notice, run, shown, notices, disk, log } = setup({ platform });
    notices.refused = true;

    expect(notice.announce()).toBe(false);

    expect(disk.told).toBe(false);
    expect(log.warn).toHaveBeenCalled();
    // Notifications were allowed in the meantime: this run, or a later one, still says it.
    notices.refused = false;
    expect(run().announce()).toBe(true);
    expect(notice.announce()).toBe(true);
    expect(shown).toHaveLength(2);
    expect(disk.told).toBe(true);
  });

  it('remembers it only once the system says the notice is on screen', () => {
    const { notice, shown, notices, disk } = setup({ platform });
    notices.held = true;

    expect(notice.announce()).toBe(true);
    expect(disk.told).toBe(false);
    // Asked for, so not asked for again in this run.
    expect(notice.announce()).toBe(false);

    shown[0].listeners.show();
    expect(disk.told).toBe(true);
  });

  it('says it rather than stay silent when what was said before cannot be read', () => {
    const { notice, shown, disk, log } = setup({ platform });
    disk.unreadable = true;

    expect(notice.announce()).toBe(true);

    expect(shown).toHaveLength(1);
    expect(log.warn).toHaveBeenCalled();
  });

  it('still says it once this run when it cannot be remembered', () => {
    const { notice, shown, disk, log } = setup({ platform });
    disk.unwritable = true;

    expect(notice.announce()).toBe(true);
    expect(notice.announce()).toBe(false);

    expect(shown).toHaveLength(1);
    expect(log.warn).toHaveBeenCalled();
  });
});

describe('on Linux', () => {
  it('says once a run, on GNOME with no tray, to open the widget from the app launcher', () => {
    const { notice, run, shown, disk, onClick } = setup({
      platform: 'linux',
      trayMissing: true,
      gnome: true,
    });

    expect(notice.announce()).toBe(true);
    expect(notice.announce()).toBe(false);

    expect(shown[0].options).toEqual({
      title: 'HA Desktop Widget is still running',
      body: 'Open it from your app launcher to bring it back. GNOME shows its tray icon only with an AppIndicator extension.',
    });
    shown[0].listeners.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    // There is still no icon to find on the next run, so it is said again then.
    expect(disk.told).toBe(false);
    expect(run().announce()).toBe(true);
    expect(shown).toHaveLength(2);
  });

  it.each([
    ['a tray is there', { trayMissing: false, gnome: true }],
    [
      'the desktop is not GNOME, whose bar may have its own tray',
      { trayMissing: true, gnome: false },
    ],
  ])('says nothing when %s', (_case, desktop) => {
    const { notice, shown } = setup({ platform: 'linux', ...desktop });

    expect(notice.announce()).toBe(false);
    expect(shown).toHaveLength(0);
  });

  it('says it on a later hide, once the tray turns out to be missing', () => {
    let trayMissing = false;
    const shown = [];
    class Notification {
      static isSupported() {
        return true;
      }
      constructor(options) {
        this.options = options;
      }
      on() {}
      show() {
        shown.push(this);
      }
    }
    const notice = createStillRunningNotice({
      platform: 'linux',
      Notification,
      translate: (key) => key,
      isTrayMissing: () => trayMissing,
      isGnome: () => true,
    });

    expect(notice.announce()).toBe(false);
    trayMissing = true;
    expect(notice.announce()).toBe(true);
    expect(shown).toHaveLength(1);
  });
});

it('says nothing on a platform it does not know', () => {
  const { notice, shown } = setup({ platform: 'freebsd', trayMissing: true, gnome: true });

  expect(notice.announce()).toBe(false);
  expect(shown).toHaveLength(0);
});
