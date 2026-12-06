/** @jest-environment node */
// A Mac app opened straight from its disk image, or from Downloads, breaks when the image is
// ejected or the download is tidied away. The app offers to move itself to Applications instead.
const { createApplicationsFolderOffer } = require('../../src/applications-folder-offer.cjs');

const QUESTION = 'Move HA Desktop Widget to your Applications folder?';
const REPLACE_QUESTION = 'Applications already has a copy of HA Desktop Widget';

const EXE =
  '/Volumes/HA Desktop Widget 4.3.0/HA Desktop Widget.app/Contents/MacOS/HA Desktop Widget';
const INSTALLED = '/Applications/HA Desktop Widget.app';

/**
 * A Mac as the offer sees it.
 * @param {object} [mac]
 * @param {string} [mac.platform]
 * @param {boolean} [mac.packaged]
 * @param {boolean} [mac.inApplications]
 * @param {string[]} [mac.answers] - The button pressed on each question, in order.
 * @param {boolean} [mac.installedCopy] - A copy of the app is already in Applications.
 * @param {'exists' | 'existsAndRunning'} [mac.conflict] - What Electron reports about that copy
 *   when the move needs no password. With a password it reports nothing and deletes the copy.
 * @param {string} [mac.moveError] - The move throws this.
 * @param {boolean} [mac.moveRefused] - The move comes back false.
 * @param {boolean} [mac.startsAtLogin] - Start at login is on for the copy that is running.
 * @param {object} [mac.disk] - The note beside the config, shared between runs.
 */
function setup({
  platform = 'darwin',
  packaged = true,
  inApplications = false,
  answers = [],
  installedCopy = false,
  conflict = null,
  moveError = '',
  moveRefused = false,
  startsAtLogin = false,
  disk = {},
} = {}) {
  const calls = [];
  const questions = [];
  const errors = [];
  const pending = [...answers];
  const mac = { inApplications };
  const app = {
    isPackaged: packaged,
    isInApplicationsFolder: jest.fn(() => mac.inApplications),
    getPath: jest.fn(() => EXE),
    getLoginItemSettings: jest.fn(() => ({ openAtLogin: startsAtLogin })),
    focus: jest.fn((options) => calls.push(['focus', options])),
    moveToApplicationsFolder: jest.fn(({ conflictHandler } = {}) => {
      calls.push(['move']);
      // Electron stops only on exactly false; anything else carries on and replaces the copy.
      if (conflict && conflictHandler(conflict) === false) return false;
      if (moveError) throw new Error(moveError);
      return !moveRefused;
    }),
  };
  const dialog = {
    showMessageBoxSync: jest.fn((options) => {
      calls.push(['ask', options.message]);
      questions.push(options);
      const answer = pending.shift();
      const index = options.buttons.indexOf(answer);
      if (index < 0) throw new Error(`No button "${answer}" on "${options.message}"`);
      return index;
    }),
    showErrorBox: jest.fn((title, content) => errors.push({ title, content })),
  };
  const log = { warn: jest.fn() };
  const restoreStartAtLogin = jest.fn();
  const run = () =>
    createApplicationsFolderOffer({
      platform,
      app,
      dialog,
      translate: (key, vars = {}) =>
        key.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(vars[name])),
      store: {
        read: () => {
          if (disk.unreadable) throw new Error('unreadable');
          return disk.note || null;
        },
        write: (note) => {
          if (disk.unwritable) throw new Error('read-only');
          disk.note = note;
        },
        clear: () => {
          delete disk.note;
        },
      },
      exists: (file) => installedCopy && file === INSTALLED,
      restoreStartAtLogin,
      log,
    });
  return { run, app, dialog, calls, questions, errors, disk, log, mac, restoreStartAtLogin };
}

describe('when there is nothing to offer', () => {
  it.each(['win32', 'linux'])('asks nothing on %s', (platform) => {
    const { run, app, dialog } = setup({ platform });

    expect(run().offer()).toBe('not-needed');
    expect(dialog.showMessageBoxSync).not.toHaveBeenCalled();
    expect(app.isInApplicationsFolder).not.toHaveBeenCalled();
  });

  it('asks nothing of a copy run from the source code', () => {
    const { run, dialog } = setup({ packaged: false });

    expect(run().offer()).toBe('not-needed');
    expect(dialog.showMessageBoxSync).not.toHaveBeenCalled();
  });

  it('asks nothing when the app is already in Applications', () => {
    const { run, dialog, app } = setup({ inApplications: true });

    expect(run().offer()).toBe('not-needed');
    expect(dialog.showMessageBoxSync).not.toHaveBeenCalled();
    expect(app.moveToApplicationsFolder).not.toHaveBeenCalled();
  });

  it('asks nothing when the Mac cannot say where the app is', () => {
    const { run, dialog, app } = setup();
    app.isInApplicationsFolder.mockImplementation(() => {
      throw new Error('no bundle');
    });

    expect(run().offer()).toBe('not-needed');
    expect(dialog.showMessageBoxSync).not.toHaveBeenCalled();
  });
});

describe('opened from the disk image', () => {
  it('offers the move, with moving as the answer Return gives and Escape as a no', () => {
    const { run, questions } = setup({ answers: ['Move to Applications'] });

    run().offer();

    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({
      type: 'question',
      message: QUESTION,
      buttons: ['Move to Applications', "Don't Move"],
      defaultId: 0,
      cancelId: 1,
    });
    expect(questions[0].detail).toBe(
      'It is not in your Applications folder. There it keeps working after the disk image is ejected or the download is deleted, and Start at login can find it.'
    );
  });

  it('brings the app to the front before it asks, so the question is not behind Finder', () => {
    const { run, calls } = setup({ answers: ["Don't Move"] });

    run().offer();

    expect(calls.slice(0, 2)).toEqual([
      ['focus', { steal: true }],
      ['ask', QUESTION],
    ]);
  });

  it('moves the app on a yes, and remembers nothing: there is nothing left to ask', () => {
    const { run, app, disk, errors } = setup({ answers: ['Move to Applications'] });

    expect(run().offer()).toBe('moved');
    expect(app.moveToApplicationsFolder).toHaveBeenCalledTimes(1);
    expect(disk.note).toBeUndefined();
    expect(errors).toEqual([]);
  });

  it('leaves the app where it is on a no, and does not ask on any later run', () => {
    const mac = setup({ answers: ["Don't Move"] });

    expect(mac.run().offer()).toBe('declined');
    expect(mac.app.moveToApplicationsFolder).not.toHaveBeenCalled();
    expect(mac.disk.note).toEqual({ declined: true });

    expect(mac.run().offer()).toBe('declined-before');
    expect(mac.run().offer()).toBe('declined-before');
    expect(mac.dialog.showMessageBoxSync).toHaveBeenCalledTimes(1);
  });

  it('asks once in a run even when asked for twice', () => {
    const { run, dialog } = setup({ answers: ["Don't Move"], disk: { unwritable: true } });
    const offer = run();

    offer.offer();
    expect(offer.offer()).toBe('declined-before');
    expect(dialog.showMessageBoxSync).toHaveBeenCalledTimes(1);
  });

  it('offers again to someone who said yes before and opens a newer download', () => {
    const mac = setup({ answers: ['Move to Applications', 'Move to Applications'] });

    mac.run().offer();
    expect(mac.run().offer()).toBe('moved');
    expect(mac.dialog.showMessageBoxSync).toHaveBeenCalledTimes(2);
  });
});

describe('a copy already in Applications', () => {
  it('asks before the copy there is replaced, with keeping it as the answer Return gives', () => {
    const { run, questions, app, calls } = setup({
      answers: ['Move to Applications', 'Replace'],
      installedCopy: true,
      conflict: 'exists',
    });

    expect(run().offer()).toBe('moved');
    expect(app.moveToApplicationsFolder).toHaveBeenCalledTimes(1);
    // Asked once, by the offer itself and before the move starts, not again by Electron.
    expect(questions).toHaveLength(2);
    expect(calls.map(([name]) => name)).toEqual(['focus', 'ask', 'ask', 'move']);
    expect(questions[1]).toMatchObject({
      type: 'question',
      message: REPLACE_QUESTION,
      detail: 'Replace it with this one? The copy in Applications is removed.',
      buttons: ['Replace', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
  });

  it('asks on a Mac where the move needs a password, where Electron would delete the copy unasked', () => {
    // No `conflict`: with a password Electron never calls the conflict handler.
    const { run, questions, app } = setup({
      answers: ['Move to Applications', 'Cancel'],
      installedCopy: true,
    });

    expect(run().offer()).toBe('declined');
    expect(questions[1].message).toBe(REPLACE_QUESTION);
    expect(app.moveToApplicationsFolder).not.toHaveBeenCalled();
  });

  it('keeps the copy there on Cancel, and counts that as a no', () => {
    const mac = setup({
      answers: ['Move to Applications', 'Cancel'],
      installedCopy: true,
      conflict: 'exists',
    });

    expect(mac.run().offer()).toBe('declined');
    expect(mac.app.moveToApplicationsFolder).not.toHaveBeenCalled();
    expect(mac.disk.note).toEqual({ declined: true });
    expect(mac.errors).toEqual([]);
    expect(mac.run().offer()).toBe('declined-before');
  });

  it('looks for the copy under the name of the app that is running', () => {
    const { run, questions, app } = setup({
      answers: ['Move to Applications'],
      installedCopy: true,
    });
    app.getPath.mockReturnValue(
      '/Users/sam/Downloads/Widget Beta.app/Contents/MacOS/HA Desktop Widget'
    );

    expect(run().offer()).toBe('moved');
    expect(questions).toHaveLength(1);
  });

  it('still asks when Electron finds a copy the offer did not', () => {
    const { run, questions } = setup({
      answers: ['Move to Applications', 'Replace'],
      conflict: 'exists',
    });

    expect(run().offer()).toBe('moved');
    expect(questions[1].message).toBe(REPLACE_QUESTION);
  });

  it('tells Electron exactly false on Cancel, the only answer that stops it', () => {
    const { run, app } = setup({ answers: ['Move to Applications', 'Cancel'], conflict: 'exists' });

    expect(run().offer()).toBe('declined');
    const { conflictHandler } = app.moveToApplicationsFolder.mock.calls[0][0];
    expect(app.moveToApplicationsFolder.mock.results[0].value).toBe(false);
    expect(typeof conflictHandler('existsAndRunning')).toBe('boolean');
  });

  it('hands over to a copy there that is running, without a second question', () => {
    const { run, questions } = setup({
      answers: ['Move to Applications'],
      conflict: 'existsAndRunning',
    });

    expect(run().offer()).toBe('moved');
    expect(questions).toHaveLength(1);
  });

  it('moves without the second question when the app cannot say where it is', () => {
    const { run, app, questions } = setup({
      answers: ['Move to Applications'],
      installedCopy: true,
    });
    app.getPath.mockImplementation(() => {
      throw new Error('no path');
    });

    expect(run().offer()).toBe('moved');
    expect(questions).toHaveLength(1);
  });
});

describe('a move that does not happen', () => {
  it('takes a cancelled password prompt as a no, without an error', () => {
    const mac = setup({
      answers: ['Move to Applications'],
      moveError: 'User rejected the authorization request',
    });

    expect(mac.run().offer()).toBe('declined');
    expect(mac.errors).toEqual([]);
    expect(mac.disk.note).toEqual({ declined: true });
  });

  it('takes a move the Mac reports as not done as a no', () => {
    const mac = setup({ answers: ['Move to Applications'], moveRefused: true });

    expect(mac.run().offer()).toBe('declined');
    expect(mac.errors).toEqual([]);
    expect(mac.disk.note).toEqual({ declined: true });
  });

  it('says why a failed move failed and how to do it by hand, and does not try every launch', () => {
    const mac = setup({
      answers: ['Move to Applications'],
      moveError: 'Failed to copy current bundle to the applications folder',
    });

    expect(mac.run().offer()).toBe('failed');
    expect(mac.errors).toEqual([
      {
        title: 'HA Desktop Widget could not be moved',
        content:
          'Drag it into the Applications folder in Finder instead. (Failed to copy current bundle to the applications folder)',
      },
    ]);
    expect(mac.log.warn).toHaveBeenCalled();
    expect(mac.run().offer()).toBe('declined-before');
    expect(mac.dialog.showMessageBoxSync).toHaveBeenCalledTimes(1);
  });

  it('starts the app as it is when the question cannot be shown, and asks next time', () => {
    const mac = setup();
    mac.dialog.showMessageBoxSync.mockImplementation(() => {
      throw new Error('no window server');
    });

    expect(mac.run().offer()).toBe('failed');
    expect(mac.app.moveToApplicationsFolder).not.toHaveBeenCalled();
    expect(mac.disk.note).toBeUndefined();
    expect(mac.log.warn).toHaveBeenCalled();
  });
});

describe('the note that a no was given', () => {
  it('asks again rather than never, when the note cannot be read', () => {
    const { run, dialog, log } = setup({
      answers: ["Don't Move"],
      disk: { note: { declined: true }, unreadable: true },
    });

    expect(run().offer()).toBe('declined');
    expect(dialog.showMessageBoxSync).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalled();
  });

  it('carries on when the note cannot be written', () => {
    const { run, log } = setup({ answers: ["Don't Move"], disk: { unwritable: true } });

    expect(run().offer()).toBe('declined');
    expect(log.warn).toHaveBeenCalled();
  });

  it('works with no store at all', () => {
    const { app, dialog } = setup({ answers: ["Don't Move"] });
    const offer = createApplicationsFolderOffer({
      platform: 'darwin',
      app,
      dialog,
      translate: (key) => key,
    });

    expect(offer.offer()).toBe('declined');
    expect(offer.settleAfterMove()).toBe(false);
  });
});

describe('Start at login across the move', () => {
  it('is turned on again by the copy in Applications, once, when it was on before', () => {
    const mac = setup({ answers: ['Move to Applications'], startsAtLogin: true });

    expect(mac.run().offer()).toBe('moved');
    expect(mac.disk.note).toEqual({ restoreStartAtLogin: true });
    expect(mac.restoreStartAtLogin).not.toHaveBeenCalled();

    // The app reopens from Applications.
    mac.mac.inApplications = true;
    const reopened = mac.run();
    expect(reopened.offer()).toBe('not-needed');
    expect(reopened.settleAfterMove()).toBe(true);
    expect(mac.restoreStartAtLogin).toHaveBeenCalledTimes(1);
    expect(mac.disk.note).toBeUndefined();

    expect(mac.run().settleAfterMove()).toBe(false);
    expect(mac.restoreStartAtLogin).toHaveBeenCalledTimes(1);
  });

  it('is left alone when it was off', () => {
    const mac = setup({ answers: ['Move to Applications'] });

    mac.run().offer();
    mac.mac.inApplications = true;

    expect(mac.disk.note).toBeUndefined();
    expect(mac.run().settleAfterMove()).toBe(false);
    expect(mac.restoreStartAtLogin).not.toHaveBeenCalled();
  });

  it('waits for a start from Applications: the copy on the disk image is not the one to register', () => {
    const mac = setup({ answers: ['Move to Applications'], startsAtLogin: true });
    mac.run().offer();

    expect(mac.run().settleAfterMove()).toBe(false);
    expect(mac.restoreStartAtLogin).not.toHaveBeenCalled();
    expect(mac.disk.note).toEqual({ restoreStartAtLogin: true });
  });

  it('is not restored after a move that failed, which is remembered as a no instead', () => {
    const mac = setup({
      answers: ['Move to Applications'],
      startsAtLogin: true,
      moveError: 'Failed to copy current bundle to the applications folder',
    });

    expect(mac.run().offer()).toBe('failed');
    expect(mac.disk.note).toEqual({ declined: true });
  });

  it('does nothing for an app that was never moved, on any system', () => {
    for (const platform of ['darwin', 'win32', 'linux']) {
      const mac = setup({ platform, inApplications: true, disk: { note: { declined: true } } });
      expect(mac.run().settleAfterMove()).toBe(false);
      expect(mac.restoreStartAtLogin).not.toHaveBeenCalled();
      expect(mac.disk.note).toEqual({ declined: true });
    }
    const windows = setup({ platform: 'win32', disk: { note: { restoreStartAtLogin: true } } });
    expect(windows.run().settleAfterMove()).toBe(false);
    expect(windows.app.isInApplicationsFolder).not.toHaveBeenCalled();
  });

  it('carries on starting when Start at login cannot be restored', () => {
    const mac = setup({ inApplications: true, disk: { note: { restoreStartAtLogin: true } } });
    mac.restoreStartAtLogin.mockImplementation(() => {
      throw new Error('not allowed');
    });

    expect(mac.run().settleAfterMove()).toBe(false);
    expect(mac.log.warn).toHaveBeenCalled();
    // Not tried again at every start.
    expect(mac.disk.note).toBeUndefined();
  });
});
