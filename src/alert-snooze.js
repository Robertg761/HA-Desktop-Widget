/**
 * Temporary per-entity alert snoozes stored in localStorage, keyed per Home Assistant server.
 * Snoozing an alert rule suppresses its pop-up cards and desktop notifications until expiry
 * without deleting or modifying the saved rule.
 */

import state from './state.js';

const DEFAULT_ALERT_SNOOZE_MS = 60 * 60 * 1000;
const MAX_ALERT_SNOOZE_MS = 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'alert-snoozes';

function alertSnoozesKey(config) {
  try {
    const url = new URL(config?.homeAssistant?.url);
    return `${STORAGE_PREFIX}:${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return `${STORAGE_PREFIX}:local`;
  }
}

function createAlertSnoozeStore({
  storage = globalThis.localStorage,
  getStorageKey = () => alertSnoozesKey(null),
  now = () => Date.now(),
} = {}) {
  const listeners = new Set();
  const fallback = new Map();

  const prune = (entries, timestamp) => {
    /** @type {Record<string, number>} */
    const cleaned = {};
    Object.entries(entries || {}).forEach(([entityId, until]) => {
      if (typeof entityId === 'string' && entityId && Number.isFinite(until) && until > timestamp) {
        cleaned[entityId] = until;
      }
    });
    return cleaned;
  };

  const read = () => {
    const key = getStorageKey();
    let stored = fallback.get(key);
    try {
      const raw = storage?.getItem(key);
      if (raw) stored = JSON.parse(raw);
    } catch {
      /* Start clean if storage is unreadable. */
    }
    return prune(stored && typeof stored === 'object' ? stored : {}, now());
  };

  const write = (entries) => {
    const key = getStorageKey();
    const cleaned = prune(entries, now());
    fallback.set(key, cleaned);
    try {
      if (Object.keys(cleaned).length === 0) storage?.removeItem(key);
      else storage?.setItem(key, JSON.stringify(cleaned));
    } catch {
      /* Keep in memory until restart when storage is unavailable. */
    }
    listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.error('Error notifying alert snooze listener:', error);
      }
    });
  };

  return {
    snooze(entityId, durationMs = DEFAULT_ALERT_SNOOZE_MS) {
      if (typeof entityId !== 'string' || !entityId) return 0;
      const clampedMs = Math.max(
        60 * 1000,
        Math.min(MAX_ALERT_SNOOZE_MS, Number(durationMs) || DEFAULT_ALERT_SNOOZE_MS)
      );
      const until = now() + clampedMs;
      const current = read();
      current[entityId] = until;
      write(current);
      return until;
    },
    clear(entityId) {
      if (typeof entityId !== 'string' || !entityId) return false;
      const current = read();
      if (!(entityId in current)) return false;
      delete current[entityId];
      write(current);
      return true;
    },
    getUntil(entityId, timestamp = now()) {
      if (typeof entityId !== 'string' || !entityId) return 0;
      const current = read();
      const until = current[entityId];
      return Number.isFinite(until) && until > timestamp ? until : 0;
    },
    isSnoozed(entityId, timestamp = now()) {
      return this.getUntil(entityId, timestamp) > timestamp;
    },
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const alertSnooze = createAlertSnoozeStore({
  getStorageKey: () => alertSnoozesKey(state.CONFIG),
});

export default alertSnooze;
export { DEFAULT_ALERT_SNOOZE_MS, MAX_ALERT_SNOOZE_MS, alertSnoozesKey, createAlertSnoozeStore };
