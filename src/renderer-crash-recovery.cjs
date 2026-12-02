'use strict';

/**
 * How many times a crashed renderer is brought back before the widget stops trying.
 *
 * The widget runs for weeks, and a renderer can die under it: the OOM killer during long camera
 * previews, a GPU or driver reset, a Chromium crash. Without recovery the window stays blank, pins
 * read "disconnected", and alerts, tray readings and entity hotkeys stop until a manual relaunch.
 * Bringing it back is right once; doing it forever is a loop that burns CPU and hides the problem,
 * so after `limit` crashes inside `windowMs` the widget gives up and says so.
 *
 * The main window recovers by restarting the app, which starts a new process, so its history
 * travels in an environment variable (see readCrashHistory / formatCrashHistory).
 */

const RENDERER_CRASH_LIMIT = 3;
const RENDERER_CRASH_WINDOW_MS = 5 * 60 * 1000;
const RENDERER_CRASH_HISTORY_ENV = 'HA_WIDGET_RENDERER_CRASHES';

/**
 * @param {object} [options]
 * @param {number[]} [options.history] times of earlier crashes, from before a restart
 * @param {() => number} [options.now]
 */
function createCrashBudget({
  history = [],
  now = () => Date.now(),
  limit = RENDERER_CRASH_LIMIT,
  windowMs = RENDERER_CRASH_WINDOW_MS,
} = {}) {
  let crashes = history.filter(Number.isFinite);
  const recent = () => {
    const at = now();
    crashes = crashes.filter((time) => time <= at && at - time < windowMs);
    return at;
  };
  return {
    /** Counts a crash. True when bringing the renderer back is still within the budget. */
    record() {
      const at = recent();
      crashes.push(at);
      return crashes.length <= limit;
    },
    /** The crashes that still count, oldest first. */
    history() {
      recent();
      return crashes.slice();
    },
    reset() {
      crashes = [];
    },
  };
}

function readCrashHistory(env) {
  return String(env?.[RENDERER_CRASH_HISTORY_ENV] || '')
    .split(',')
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
}

function formatCrashHistory(history) {
  return history.map((time) => String(Math.round(time))).join(',');
}

/** One line for the log: why Chromium says the renderer went, and its exit code. */
function describeRendererGone(details) {
  const reason = details?.reason || 'unknown';
  const exitCode = Number.isFinite(details?.exitCode) ? details.exitCode : 'unknown';
  return `reason: ${reason}, exit code: ${exitCode}`;
}

module.exports = {
  RENDERER_CRASH_LIMIT,
  RENDERER_CRASH_WINDOW_MS,
  RENDERER_CRASH_HISTORY_ENV,
  createCrashBudget,
  readCrashHistory,
  formatCrashHistory,
  describeRendererGone,
};
