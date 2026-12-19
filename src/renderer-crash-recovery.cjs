/* global setTimeout, clearTimeout */

'use strict';

/**
 * Brings crashed renderers back, within limits.
 *
 * The widget runs for weeks, and a renderer can die under it: the OOM killer during long camera
 * previews, a GPU or driver reset, a Chromium crash. Without recovery the window stays blank, pins
 * read "disconnected", and alerts, tray readings and entity hotkeys stop until a manual relaunch.
 * Bringing it back is right once; doing it forever is a loop that burns CPU and hides the problem.
 * So each recovery waits longer than the last (1, 4, then 16 seconds), and a fourth crash inside
 * five minutes gives up and says so, with a notification that tries again when clicked.
 *
 * The main window holds the Home Assistant connection, and a reload in place has left the widget
 * disconnected, so it recovers by restarting the app. That starts a new process, so its crash
 * history travels in an environment variable. A desktop pin only draws what main sends it, so it is
 * closed and made again from config, like any other pin.
 */

const RENDERER_CRASH_LIMIT = 3;
const RENDERER_CRASH_WINDOW_MS = 5 * 60 * 1000;
const RENDERER_RECOVERY_FIRST_DELAY_MS = 1000;
const RENDERER_RECOVERY_DELAY_GROWTH = 4;
const RENDERER_CRASH_HISTORY_ENV = 'HA_WIDGET_RENDERER_CRASHES';

/**
 * Counts crashes inside the window and says whether the next recovery is still allowed.
 *
 * @param {Object} [options]
 * @param {number[]} [options.history] Times of earlier crashes, from before a restart.
 * @param {() => number} [options.now]
 */
function createCrashBudget({ history = [], now = () => Date.now() } = {}) {
  let crashes = history.filter(Number.isFinite);
  const dropOldCrashes = (at) => {
    crashes = crashes.filter((time) => time <= at && at - time < RENDERER_CRASH_WINDOW_MS);
  };
  return {
    /**
     * Counts a crash.
     * @returns {{allowed: boolean, delayMs: number}} Whether to recover, and how long to wait first.
     */
    record() {
      const at = now();
      dropOldCrashes(at);
      crashes.push(at);
      const allowed = crashes.length <= RENDERER_CRASH_LIMIT;
      const delayMs =
        RENDERER_RECOVERY_FIRST_DELAY_MS * RENDERER_RECOVERY_DELAY_GROWTH ** (crashes.length - 1);
      return { allowed, delayMs: allowed ? delayMs : 0 };
    },
    /** @returns {number[]} The crashes that still count, oldest first. */
    history() {
      dropOldCrashes(now());
      return crashes.slice();
    },
    /** Forgets every crash: the user asked for a fresh try. */
    reset() {
      crashes = [];
    },
  };
}

/**
 * The crash times a restart passed on in the environment.
 * @param {Object} env
 * @returns {number[]}
 */
function readCrashHistory(env) {
  return String(env?.[RENDERER_CRASH_HISTORY_ENV] || '')
    .split(',')
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
}

/**
 * The crash times as the environment variable holds them.
 * @param {number[]} history
 * @returns {string}
 */
function formatCrashHistory(history) {
  return history.map((time) => String(Math.round(time))).join(',');
}

/** One line for the log: why Chromium says the renderer went, and its exit code. */
function describeRendererGone(details) {
  const reason = details?.reason || 'unknown';
  const exitCode = Number.isFinite(details?.exitCode) ? details.exitCode : 'unknown';
  return `reason: ${reason}, exit code: ${exitCode}`;
}

/**
 * Watches the main window and the desktop pins for a renderer that went, and brings it back.
 *
 * @param {Object} deps
 * @param {Object} deps.env process.env: the crash history is read from it (and removed, so nothing
 *   else this process starts inherits it) and written to it before a restart.
 * @param {() => Promise<void>} deps.restartApp Restarts the app, as the tray's Restart does.
 * @param {(entityId: string) => void} deps.closePin Closes a pin's window, keeping it in config.
 * @param {() => void} deps.recreatePins Makes a window for every pin in config that has none.
 * @param {(entityId: string) => boolean} deps.isPinned Whether the entity still has a pin.
 * @param {(entityId: string) => string} deps.pinName The name to show for a pin's entity.
 * @param {(notice: {title: string, body: string, onClick: Function}) => void} deps.notify
 * @param {() => boolean} deps.canRecover False while quitting, or in a smoke test.
 * @param {(text: string, vars?: Object) => string} deps.t
 * @param {Object} deps.log
 * @param {() => number} [deps.now]
 * @param {Function} [deps.setTimer]
 * @param {Function} [deps.clearTimer]
 */
function createRendererRecovery({
  env,
  restartApp,
  closePin,
  recreatePins,
  isPinned,
  pinName,
  notify,
  canRecover,
  t,
  log,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const mainCrashes = createCrashBudget({ history: readCrashHistory(env), now });
  delete env[RENDERER_CRASH_HISTORY_ENV];
  const pinCrashes = new Map();
  const pinTimers = new Map();
  // Pins already said to have been closed, so a crash loop is announced once, not at every config
  // change that makes the pin again.
  const pinsAnnounced = new Set();

  const pinBudget = (entityId) => {
    if (!pinCrashes.has(entityId)) pinCrashes.set(entityId, createCrashBudget({ now }));
    return pinCrashes.get(entityId);
  };

  function restart(budget) {
    env[RENDERER_CRASH_HISTORY_ENV] = formatCrashHistory(budget.history());
    restartApp().catch((error) => {
      delete env[RENDERER_CRASH_HISTORY_ENV];
      log.error('Could not restart after the renderer stopped:', error?.message || error);
      notify({
        title: t('HA Desktop Widget stopped working'),
        body: t('Its window crashed and could not be restarted. Click to try again.'),
        onClick: () => restart(mainCrashes),
      });
    });
  }

  function onMainWindowGone(details) {
    log.error(`The widget window's renderer stopped (${describeRendererGone(details)})`);
    if (!canRecover()) return;
    const { allowed, delayMs } = mainCrashes.record();
    if (!allowed) {
      log.error('The widget window keeps crashing; not restarting it again');
      notify({
        title: t('HA Desktop Widget stopped working'),
        body: t(
          'Its window crashed several times in a few minutes, so it was not restarted again. Click to restart it.'
        ),
        onClick: () => {
          // Asked for, so the restart starts with a clean slate.
          mainCrashes.reset();
          restart(mainCrashes);
        },
      });
      return;
    }
    setTimer(() => {
      if (canRecover()) restart(mainCrashes);
    }, delayMs);
  }

  function bringPinBack(entityId, delayMs) {
    clearTimer(pinTimers.get(entityId));
    pinTimers.set(
      entityId,
      setTimer(() => {
        pinTimers.delete(entityId);
        if (canRecover() && isPinned(entityId)) recreatePins();
      }, delayMs)
    );
  }

  function onPinGone(entityId, pinWindow, details) {
    log.error(`The desktop pin for ${entityId} stopped (${describeRendererGone(details)})`);
    if (!canRecover() || pinWindow.isDestroyed()) return;
    const { allowed, delayMs } = pinBudget(entityId).record();
    // Either way the crashed window goes, rather than stay on the desktop as a blank frame. A new
    // one is made from config only once this one is gone.
    pinWindow.once('closed', () => {
      if (allowed) {
        pinsAnnounced.delete(entityId);
        bringPinBack(entityId, delayMs);
        return;
      }
      log.error(`The desktop pin for ${entityId} keeps crashing; closing it`);
      if (pinsAnnounced.has(entityId)) return;
      pinsAnnounced.add(entityId);
      notify({
        title: t('A desktop pin stopped working'),
        body: t(
          'The desktop pin for {{name}} crashed several times in a few minutes, so it was closed. Click to bring it back.',
          { name: pinName(entityId) }
        ),
        onClick: () => {
          pinCrashes.get(entityId)?.reset();
          pinsAnnounced.delete(entityId);
          bringPinBack(entityId, 0);
        },
      });
    });
    closePin(entityId);
  }

  return {
    /** Recovers the main window when its renderer goes. */
    watchMainWindow(webContents) {
      webContents.on('render-process-gone', (_event, details) => onMainWindowGone(details));
    },
    /** Recovers a desktop pin when its renderer goes. */
    watchDesktopPin(entityId, pinWindow) {
      pinWindow.webContents.on('render-process-gone', (_event, details) =>
        onPinGone(entityId, pinWindow, details)
      );
    },
  };
}

module.exports = {
  RENDERER_CRASH_HISTORY_ENV,
  createCrashBudget,
  createRendererRecovery,
  readCrashHistory,
  formatCrashHistory,
  describeRendererGone,
};
