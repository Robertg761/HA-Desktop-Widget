import { localWindowStartDay, normalizeAlertState } from './alert-rules.js';

export const MANUAL_PAGE_GRACE_MS = 5 * 60 * 1000;

function matches(rule, states, date) {
  if (rule.kind === 'entity') {
    const target = normalizeAlertState(rule.state);
    return target && normalizeAlertState(states?.[rule.entityId]?.state) === target;
  }
  if (rule.kind !== 'schedule') return false;
  const day = localWindowStartDay(rule, date);
  return (
    day !== null && (rule.days == null || (Array.isArray(rule.days) && rule.days.includes(day)))
  );
}

// Reconcile current conditions after a clock tick, HA update or interruption. A higher-priority
// match on the current page still wins, so overlapping rules never bounce between pages.
export function nextPage({ rules, states, pageIds, current, now, pausedUntil = 0, blocked }) {
  if (blocked || now < pausedUntil || !Array.isArray(rules)) return null;
  const date = new Date(now);
  const winner = rules.find(
    (rule) => rule?.enabled && pageIds.includes(rule.pageId) && matches(rule, states, date)
  );
  return winner && winner.pageId !== current ? winner.pageId : null;
}
