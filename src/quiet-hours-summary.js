/**
 * The quiet hours summary: when a rule's quiet hours end, one notification counts the alerts they
 * held and names those still true. Held alerts live in recent alerts (`held: true`, with the raw
 * state each was held for); this module decides which of them are due and remembers, beside the
 * list and on this computer only, which were summarized, so a restart never repeats a summary.
 *
 * A held alert is due once the quiet hours it fell in have ended, and stays due until that rule's
 * next quiet hours start: a widget that was asleep or closed at the end of quiet hours shows the
 * summary when it next runs, but not a day late. A rule whose quiet hours are gone since (turned
 * off, or the rule deleted) makes its held alerts due at once, for a day. See
 * docs/adr/0007-quiet-hours-summarize-held-alerts.md.
 */

import { getQuietHoursAfter, isHeldAlertStillTrue } from './alert-rules.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'quiet-hours-summary';

/**
 * Sorts held alerts into those due now and those whose time to be summarized has passed.
 * @param {{
 *   entries: Array<{ id: string, entityId: string, at: number }>,
 *   rules?: Record<string, object>,
 *   summarized?: Set<string>,
 *   now: number,
 * }} options
 * @returns {{ due: Array<object>, missed: Array<object> }}
 */
function findDueHeldAlerts({ entries, rules = {}, summarized = new Set(), now }) {
  const due = [];
  const missed = [];
  entries.forEach((entry) => {
    if (summarized.has(entry.id)) return;
    const hours = getQuietHoursAfter(rules[entry.entityId]?.quietHours, entry.at) || {
      end: entry.at,
      nextStart: entry.at + DAY_MS,
    };
    if (now < hours.end) return;
    (now < hours.nextStart ? due : missed).push(entry);
  });
  return { due, missed };
}

/**
 * Due held alerts, one group per entity (its rule): the newest alert, how many there were, and
 * whether it is still true. Still true ones come first, then the newest.
 * @returns {Array<{ entityId: string, latest: object, count: number, stillTrue: boolean }>}
 */
function groupHeldAlerts(entries, { rules = {}, states = {} } = {}) {
  const groups = new Map();
  entries.forEach((entry) => {
    const group = groups.get(entry.entityId);
    if (!group) {
      groups.set(entry.entityId, { entityId: entry.entityId, latest: entry, count: 1 });
      return;
    }
    group.count += 1;
    if (entry.at > group.latest.at) group.latest = entry;
  });
  return [...groups.values()]
    .map((group) => ({
      ...group,
      stillTrue: isHeldAlertStillTrue(rules[group.entityId], group.latest, states[group.entityId]),
    }))
    .sort((a, b) => Number(b.stillTrue) - Number(a.stillTrue) || b.latest.at - a.latest.at);
}

/**
 * @param {{
 *   recentAlerts: { list: (filter?: object) => Array<object> },
 *   getRules: () => Record<string, object> | undefined,
 *   getStates: () => Record<string, object> | undefined,
 *   show: (summary: { count: number, groups: Array<object> }) => void,
 *   getStorageKey?: () => string,
 *   storage?: Storage | null,
 *   now?: () => number,
 * }} options
 */
function createQuietHoursSummary({
  recentAlerts,
  getRules,
  getStates,
  show,
  getStorageKey = () => `${STORAGE_PREFIX}:local`,
  storage = globalThis.localStorage,
  now = () => Date.now(),
}) {
  // What was summarized when storage cannot be used: it lasts until restart.
  const fallback = new Map();

  const readSummarized = (key) => {
    let ids = fallback.get(key);
    try {
      const raw = storage?.getItem(key);
      if (raw) ids = JSON.parse(raw)?.summarized;
    } catch {
      /* Unreadable: every held alert still due is summarized once more. */
    }
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  };

  const writeSummarized = (key, ids) => {
    fallback.set(key, ids);
    try {
      storage?.setItem(key, JSON.stringify({ summarized: ids }));
    } catch {
      /* Kept in memory until restart. */
    }
  };

  /**
   * Shows the summary of held alerts that are due, if there are any, and returns it (or null).
   * Called every minute while connected, and when the connection is made.
   */
  const check = () => {
    const entries = recentAlerts.list({ held: true });
    const key = getStorageKey();
    const summarized = readSummarized(key);
    const rules = getRules() || {};
    const { due, missed } = findDueHeldAlerts({ entries, rules, summarized, now: now() });
    if (due.length === 0 && missed.length === 0) return null;
    // Only ids still in the list are kept, so this never outgrows it. Written before showing: a
    // summary that fails to show must not be tried again every minute.
    const listed = new Set(entries.map((entry) => entry.id));
    writeSummarized(key, [
      ...[...summarized].filter((id) => listed.has(id)),
      ...[...due, ...missed].map((entry) => entry.id),
    ]);
    if (due.length === 0) return null;
    const summary = {
      count: due.length,
      groups: groupHeldAlerts(due, { rules, states: getStates() || {} }),
    };
    show(summary);
    return summary;
  };

  return { check };
}

/** The storage key beside a server's recent alerts list (`recent-alerts:<server>`). */
function quietHoursSummaryKey(recentAlertsStorageKey) {
  return String(recentAlertsStorageKey).replace(/^[^:]*/, STORAGE_PREFIX);
}

export { createQuietHoursSummary, findDueHeldAlerts, groupHeldAlerts, quietHoursSummaryKey };
