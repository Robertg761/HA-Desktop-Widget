'use strict';

/* global process, setInterval, clearInterval */

const DEFAULT_IDLE_THRESHOLD_SECONDS = 300;
const DEFAULT_POLL_INTERVAL_MS = 30 * 1000;
const MAX_IDLE_SECONDS = 8640000;

function clampIdleSeconds(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(MAX_IDLE_SECONDS, Math.floor(num));
}

/**
 * Tracks lightweight desktop presence signals via Electron's `powerMonitor`
 * (screen lock/unlock, active/idle, battery/AC, suspend/resume).
 *
 * Strictly opt-in: attaches zero listeners and runs no timers while disabled.
 *
 * Electron sends `lock-screen` and `unlock-screen` on macOS and Windows only. Elsewhere nothing
 * says whether the screen is locked, so the snapshot leaves `screen_locked` out there: "false"
 * would tell Home Assistant the screen is unlocked while the computer sits locked.
 */
const LOCK_EVENT_PLATFORMS = new Set(['darwin', 'win32']);

function createPcPresenceMonitor({
  powerMonitor,
  onChange = null,
  idleThresholdSeconds = DEFAULT_IDLE_THRESHOLD_SECONDS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  platform = process.platform,
  log = globalThis.console,
} = {}) {
  const reportsScreenLock = LOCK_EVENT_PLATFORMS.has(platform);
  const threshold = Math.max(
    10,
    Math.floor(Number(idleThresholdSeconds) || DEFAULT_IDLE_THRESHOLD_SECONDS)
  );
  const intervalMs = Math.max(5000, Math.floor(Number(pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS));

  let enabled = false;
  let screenLocked = false;
  let suspended = false;
  let idleSeconds = 0;
  let onBattery = null;
  let lastUserActive = true;
  let pollTimer = null;

  const readIdleSeconds = () => {
    try {
      if (typeof powerMonitor?.getSystemIdleTime === 'function') {
        return clampIdleSeconds(powerMonitor.getSystemIdleTime());
      }
    } catch (error) {
      log?.debug?.('Failed to read system idle time:', error?.message || error);
    }
    return idleSeconds;
  };

  const readOnBattery = () => {
    try {
      if (typeof powerMonitor?.isOnBatteryPower === 'function') {
        return Boolean(powerMonitor.isOnBatteryPower());
      }
    } catch (error) {
      log?.debug?.('Failed to read battery power status:', error?.message || error);
    }
    return onBattery;
  };

  const buildSnapshot = () => {
    if (!enabled) return null;
    const currentIdle = readIdleSeconds();
    idleSeconds = currentIdle;
    const userActive = !screenLocked && !suspended && currentIdle < threshold;
    lastUserActive = userActive;
    const snapshot = {
      user_active: userActive,
      idle_seconds: currentIdle,
      suspended,
    };
    if (reportsScreenLock) snapshot.screen_locked = screenLocked;
    if (typeof onBattery === 'boolean') {
      snapshot.on_battery = onBattery;
    }
    return snapshot;
  };

  const emitChange = () => {
    if (!enabled || typeof onChange !== 'function') return;
    try {
      onChange(buildSnapshot());
    } catch (error) {
      log?.warn?.('PC presence change listener failed:', error?.message || error);
    }
  };

  const handleLockScreen = () => {
    screenLocked = true;
    emitChange();
  };
  const handleUnlockScreen = () => {
    screenLocked = false;
    emitChange();
  };
  const handleSuspend = () => {
    suspended = true;
    emitChange();
  };
  const handleResume = () => {
    suspended = false;
    emitChange();
  };
  const handleOnBattery = () => {
    onBattery = true;
    emitChange();
  };
  const handleOnAc = () => {
    onBattery = false;
    emitChange();
  };

  const events = [
    ...(reportsScreenLock
      ? [
          ['lock-screen', handleLockScreen],
          ['unlock-screen', handleUnlockScreen],
        ]
      : []),
    ['suspend', handleSuspend],
    ['resume', handleResume],
    ['on-battery', handleOnBattery],
    ['on-ac', handleOnAc],
  ];

  const pollIdle = () => {
    if (!enabled) return;
    const previousActive = lastUserActive;
    const currentIdle = readIdleSeconds();
    idleSeconds = currentIdle;
    const currentActive = !screenLocked && !suspended && currentIdle < threshold;
    if (currentActive !== previousActive) {
      lastUserActive = currentActive;
      emitChange();
    }
  };

  const attach = () => {
    if (powerMonitor && typeof powerMonitor.on === 'function') {
      events.forEach(([name, handler]) => {
        try {
          powerMonitor.on(name, handler);
        } catch (error) {
          log?.warn?.(`Could not subscribe to powerMonitor ${name}:`, error?.message || error);
        }
      });
    }
    onBattery = readOnBattery();
    idleSeconds = readIdleSeconds();
    lastUserActive = !screenLocked && !suspended && idleSeconds < threshold;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollIdle, intervalMs);
    pollTimer.unref?.();
  };

  const detach = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (powerMonitor && typeof powerMonitor.removeListener === 'function') {
      events.forEach(([name, handler]) => {
        try {
          powerMonitor.removeListener(name, handler);
        } catch {
          /* Ignore listener cleanup failures. */
        }
      });
    }
  };

  return {
    isEnabled: () => enabled,
    setEnabled(nextEnabled) {
      const target = nextEnabled === true;
      if (target === enabled) return false;
      enabled = target;
      if (enabled) {
        attach();
      } else {
        detach();
      }
      return true;
    },
    getSnapshot: buildSnapshot,
    pollIdle,
    dispose() {
      enabled = false;
      detach();
    },
  };
}

module.exports = {
  DEFAULT_IDLE_THRESHOLD_SECONDS,
  DEFAULT_POLL_INTERVAL_MS,
  createPcPresenceMonitor,
};
