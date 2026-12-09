/**
 * Offers to move the Mac app into Applications when it was opened from somewhere else.
 *
 * Opened straight from its disk image the app is gone once the image is ejected, and Start at
 * login then points at a place that no longer exists; opened from Downloads it lasts until the
 * download is tidied away. Electron can move the running app and reopen it from Applications, so
 * the app asks before it loads anything. A no is remembered and never asked again on this Mac.
 */

const path = require('path');

const QUESTION = 'Move HA Desktop Widget to your Applications folder?';
const QUESTION_DETAIL =
  'It is not in your Applications folder. There it keeps working after the disk image is ejected or the download is deleted, and Start at login can find it.';
const MOVE = 'Move to Applications';
const STAY = "Don't Move";
const REPLACE_QUESTION = 'Applications already has a copy of HA Desktop Widget';
// Not "goes to the Trash": where the move needs a password, Electron deletes the copy outright.
const REPLACE_DETAIL = 'Replace it with this one? The copy in Applications is removed.';
const FAILED_TITLE = 'HA Desktop Widget could not be moved';
const FAILED_DETAIL = 'Drag it into the Applications folder in Finder instead. ({{error}})';

// What Electron throws when the password prompt for a protected Applications folder is cancelled.
// Its documentation says the call returns false; either way it is a no.
const AUTHORIZATION_CANCELLED = /rejected the authorization/i;

/**
 * @param {object} options
 * @param {string} options.platform - process.platform.
 * @param {Electron.App} options.app
 * @param {Electron.Dialog} options.dialog
 * @param {(key: string, vars?: object) => string} options.translate
 * @param {{read: () => (object | null), write: (note: object) => void, clear: () => void}}
 *   [options.store] - One small note kept between runs, on this computer only: `{declined: true}`
 *   after a no, `{restoreStartAtLogin: true}` across a move.
 * @param {(file: string) => boolean} [options.exists] - Whether something is at that path.
 * @param {() => void} [options.restoreStartAtLogin] - Turns Start at login on for the copy of the
 *   app that is running.
 * @param {object} [options.log]
 */
function createApplicationsFolderOffer({
  platform,
  app,
  dialog,
  translate,
  store = null,
  exists = () => false,
  restoreStartAtLogin = () => {},
  log = { warn() {} },
}) {
  let declinedThisRun = false;

  function readNote() {
    try {
      const note = store?.read?.();
      return note && typeof note === 'object' ? note : {};
    } catch (error) {
      // Better asked twice than never offered because of a file that could not be read.
      log.warn('Could not read the note about the Applications offer:', error?.message || error);
      return {};
    }
  }

  function writeNote(note) {
    try {
      store?.write?.(note);
    } catch (error) {
      log.warn('Could not keep a note about the Applications offer:', error?.message || error);
    }
  }

  function rememberDeclined() {
    declinedThisRun = true;
    writeNote({ declined: true });
  }

  function isInApplications() {
    return platform === 'darwin' && app.isPackaged && app.isInApplicationsFolder();
  }

  /** Where Electron would put the app: /Applications/<the bundle's own name>. */
  function installedCopyPath() {
    try {
      // <bundle>.app/Contents/MacOS/<executable>
      const bundle = path.posix.basename(path.posix.resolve(app.getPath('exe'), '../../..'));
      return bundle.endsWith('.app') ? path.posix.join('/Applications', bundle) : null;
    } catch {
      return null;
    }
  }

  function startsAtLogin() {
    try {
      return app.getLoginItemSettings().openAtLogin === true;
    } catch {
      return false;
    }
  }

  /** @returns {boolean} Whether the first button was chosen. */
  function ask(message, detail, buttons, defaultId = 0) {
    const chosen = dialog.showMessageBoxSync({
      type: 'question',
      message: translate(message),
      detail: translate(detail),
      buttons: buttons.map((button) => translate(button)),
      defaultId,
      cancelId: 1,
    });
    return chosen === 0;
  }

  // Return and Escape both keep the copy that is installed: it may be the newer one.
  const askToReplace = () => ask(REPLACE_QUESTION, REPLACE_DETAIL, ['Replace', 'Cancel'], 1);

  return {
    /**
     * Call once at startup, before the config is loaded. It waits for the answer.
     * @returns {'not-needed' | 'declined-before' | 'declined' | 'moved' | 'failed'} 'moved' means
     *   the app is quitting and reopening from Applications: start nothing more in this run.
     */
    offer() {
      // A copy run from the source code lives in node_modules and is not the app to move.
      if (platform !== 'darwin' || !app.isPackaged) return 'not-needed';
      try {
        if (app.isInApplicationsFolder()) return 'not-needed';
      } catch (error) {
        log.warn('Could not tell whether the app is in Applications:', error?.message || error);
        return 'not-needed';
      }
      if (declinedThisRun || readNote().declined === true) return 'declined-before';

      let accepted;
      // Electron asks its conflict handler about a copy already in Applications only when the
      // move needs no password. With one, it deletes that copy unasked. So the question is put
      // here first, on every Mac.
      let replaceAgreed = false;
      try {
        // The app has no Dock icon, and nothing of it is on screen yet to bring the question
        // forward with it.
        app.focus?.({ steal: true });
        accepted = ask(QUESTION, QUESTION_DETAIL, [MOVE, STAY]);
        const installedCopy = accepted ? installedCopyPath() : null;
        if (installedCopy && exists(installedCopy)) {
          replaceAgreed = askToReplace();
          accepted = replaceAgreed;
        }
      } catch (error) {
        log.warn('Could not offer to move the app to Applications:', error?.message || error);
        return 'failed';
      }
      if (!accepted) {
        rememberDeclined();
        return 'declined';
      }

      // Start at login was registered for the copy that is about to go. The copy in Applications
      // registers itself again when it starts: see settleAfterMove.
      if (startsAtLogin()) writeNote({ restoreStartAtLogin: true });

      try {
        const moved = app.moveToApplicationsFolder({
          // A running copy there is brought forward and this one quits, which is Electron's own
          // answer and needs no question. Electron carries on unless it is told exactly false.
          conflictHandler: (conflictType) =>
            conflictType !== 'exists' || replaceAgreed || askToReplace() === true,
        });
        if (moved) return 'moved';
        rememberDeclined();
        return 'declined';
      } catch (error) {
        const reason = error?.message || String(error);
        // Not tried again at every launch: what failed once (no rights, a full disk) fails again.
        rememberDeclined();
        if (AUTHORIZATION_CANCELLED.test(reason)) return 'declined';
        log.warn('Could not move the app to Applications:', reason);
        try {
          dialog.showErrorBox(translate(FAILED_TITLE), translate(FAILED_DETAIL, { error: reason }));
        } catch (dialogError) {
          log.warn('Could not say that the move failed:', dialogError?.message || dialogError);
        }
        return 'failed';
      }
    },

    /**
     * Call at every start that goes on to open the app. The first start from Applications after a
     * move turns Start at login back on, for the copy that is there now.
     * @returns {boolean} Whether Start at login was restored.
     */
    settleAfterMove() {
      try {
        if (!isInApplications() || readNote().restoreStartAtLogin !== true) return false;
        store?.clear?.();
        restoreStartAtLogin();
        return true;
      } catch (error) {
        log.warn('Could not restore Start at login after the move:', error?.message || error);
        return false;
      }
    },
  };
}

module.exports = { createApplicationsFolderOffer };
