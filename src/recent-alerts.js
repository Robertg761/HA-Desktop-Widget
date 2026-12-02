/**
 * Recent alerts: what the alert rules raised on this computer, so an alert that went off while
 * nobody was looking (a 4-second toast, a system notification, a pop-up card) can still be read
 * later in the bell's Alerts tab.
 *
 * The list is kept in this computer's localStorage, one list per Home Assistant server, and is not
 * part of profile sync: alert rules are evaluated by each computer on its own, so another computer
 * has its own list. It holds the newest {@link RECENT_ALERT_LIMIT} alerts from the last
 * {@link RECENT_ALERT_MAX_AGE_MS}; older ones are dropped as the list is read or written.
 *
 * An entry is `{ id, entityId, message, at, held, state? }`: `message` is the alert's text as it was
 * shown ("Front door is now Open"), `at` the time in epoch milliseconds, `held` says that quiet hours
 * held the alert back, so it was listed without being shown, and `state` is the raw Home Assistant
 * state the alert was about ("on"), so it can be compared with the entity as it is now.
 */

import state from './state.js';

const RECENT_ALERT_LIMIT = 50;
const RECENT_ALERT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'recent-alerts';

/** The storage key of a server's list, as the other per-server lists in localStorage name it. */
function recentAlertsKey(config) {
  try {
    const url = new URL(config?.homeAssistant?.url);
    return `${STORAGE_PREFIX}:${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return `${STORAGE_PREFIX}:local`;
  }
}

function normalizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const { id, entityId, message, at } = entry;
  if (typeof id !== 'string' || !id) return null;
  if (typeof entityId !== 'string' || typeof message !== 'string') return null;
  if (!Number.isFinite(at)) return null;
  const normalized = { id, entityId, message, at, held: entry.held === true };
  if (typeof entry.state === 'string') normalized.state = entry.state;
  return normalized;
}

/** Newest first, at most the limit, and nothing older than the age limit. */
function pruneEntries(entries, now) {
  const oldest = now - RECENT_ALERT_MAX_AGE_MS;
  return entries
    .filter((entry) => entry.at >= oldest)
    .sort((a, b) => b.at - a.at)
    .slice(0, RECENT_ALERT_LIMIT);
}

/**
 * @param {{
 *   storage?: Storage | null,
 *   getStorageKey?: () => string,
 *   now?: () => number,
 * }} [options]
 */
function createRecentAlerts({
  storage = globalThis.localStorage,
  getStorageKey = () => recentAlertsKey(null),
  now = () => Date.now(),
} = {}) {
  const listeners = new Set();
  // The list when storage cannot be used (a private profile, a full disk): it lasts until restart.
  const fallback = new Map();
  let sequence = 0;

  const read = () => {
    const key = getStorageKey();
    let stored = fallback.get(key);
    try {
      const raw = storage?.getItem(key);
      if (raw) stored = JSON.parse(raw);
    } catch {
      /* A list that cannot be read starts again empty. */
    }
    const entries = Array.isArray(stored?.entries)
      ? stored.entries.map(normalizeEntry).filter(Boolean)
      : [];
    return {
      entries: pruneEntries(entries, now()),
      seenAt: Number.isFinite(stored?.seenAt) ? stored.seenAt : 0,
    };
  };

  const write = (list) => {
    const key = getStorageKey();
    fallback.set(key, list);
    try {
      storage?.setItem(key, JSON.stringify(list));
    } catch {
      /* The list in memory still has it until restart. */
    }
    listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.error('Error updating recent alerts:', error);
      }
    });
  };

  /**
   * Adds an alert to the list and returns the entry, or null when it is not one.
   * @param {{ entityId: string, message: string, at?: number, held?: boolean, state?: string }} alert
   */
  const record = ({ entityId, message, at = now(), held = false, state: rawState } = {}) => {
    sequence += 1;
    const entry = normalizeEntry({
      id: `${at.toString(36)}-${sequence.toString(36)}`,
      entityId,
      message,
      at,
      held,
      state: rawState,
    });
    if (!entry) return null;
    const list = read();
    write({ ...list, entries: pruneEntries([entry, ...list.entries], now()) });
    return entry;
  };

  /**
   * The list, newest first. `since` keeps entries at or after that time; `held` keeps only the
   * alerts quiet hours held back (true) or only those that were shown (false).
   * @param {{ since?: number, held?: boolean }} [filter]
   */
  const list = ({ since, held } = {}) =>
    read().entries.filter(
      (entry) =>
        (!Number.isFinite(since) || entry.at >= since) &&
        (typeof held !== 'boolean' || entry.held === held)
    );

  /** How many alerts arrived after the list was last looked at. */
  const unseenCount = () => {
    const { entries, seenAt } = read();
    return entries.filter((entry) => entry.at > seenAt).length;
  };

  /** Notes that every alert in the list has been seen. */
  const markSeen = () => {
    const current = read();
    const seenAt = Math.max(current.seenAt, current.entries[0]?.at ?? 0);
    if (seenAt === current.seenAt) return;
    write({ ...current, seenAt });
  };

  /** Empties the list on this computer. Nothing in Home Assistant changes. */
  const clear = () => {
    const current = read();
    if (current.entries.length === 0) return;
    write({ entries: [], seenAt: Math.max(current.seenAt, current.entries[0].at) });
  };

  /** Calls `listener` after every change to the list; returns the function that stops it. */
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return { record, list, unseenCount, markSeen, clear, subscribe };
}

// The app's one list, for the server it is connected to now.
const recentAlerts = createRecentAlerts({ getStorageKey: () => recentAlertsKey(state.CONFIG) });

export default recentAlerts;
export {
  RECENT_ALERT_LIMIT,
  RECENT_ALERT_MAX_AGE_MS,
  createRecentAlerts,
  pruneEntries,
  recentAlertsKey,
};
