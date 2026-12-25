import websocket from './websocket.js';
import state from './state.js';
import { compareNames, formatClockDateTime, formatRelativeTime as formatAge } from './format.js';
import { formatNumber, t } from './i18n.js';
import {
  notificationMarkdownToPlainText,
  renderNotificationMarkdown,
} from './notification-markdown.js';
import { closeDialog, openDialog, renderKeepingFocus, showConfirm, showToast } from './dialogs.js';
import recentAlerts from './recent-alerts.js';
import alertSnooze from './alert-snooze.js';
import { entityIconMarkup, lineIconMarkup } from './entity-icons.js';
import { getEntityDisplayName, getEntityDisplayState } from './utils.js';

const DEFAULT_NOTIFICATION_TITLE = 'Home Assistant';
const MAX_BELL_COUNT = 99;
// How long an open panel goes before it says "5 min. ago" where it said "4 min. ago".
const RELATIVE_TIME_REFRESH_MS = 60000;
const REPAIR_SEVERITY_RANK = Object.freeze({
  critical: 3,
  error: 2,
  warning: 1,
});

let activeNotifications = new Map();
let activeRepairs = [];
let repairsRequestInFlight = null;
let unsubscribePersistentNotifications = null;
let repairsListenerAttached = false;
let notificationUiInitialized = false;
let relativeTimeTimer = null;
// The panel's tab: 'alerts' (recent alerts) or 'home-assistant' (Home Assistant's notifications).
let activeTab = 'alerts';
// Opens an entity's controls; returns false for an entity that has none. Given by the renderer.
let openEntity = () => false;

function toSafeString(value) {
  return typeof value === 'string' ? value : '';
}

function normalizeRepairSeverity(value) {
  const normalized = toSafeString(value).trim().toLowerCase();
  if (normalized === 'critical' || normalized === 'error' || normalized === 'warning') {
    return normalized;
  }
  return 'warning';
}

function humanizeRepairKey(value) {
  const spaced = toSafeString(value).trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!spaced) return '';
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function normalizeRepairIssue(issue) {
  if (!issue || typeof issue !== 'object') return null;
  if (issue.ignored === true || issue.active === false) return null;
  const rawDomain = toSafeString(issue.domain).trim();
  const domain = toSafeString(issue.issue_domain).trim() || rawDomain;
  const issueId = toSafeString(issue.issue_id).trim();
  const translationKey = toSafeString(issue.translation_key).trim();
  if (!issueId && !domain && !translationKey) return null;

  return {
    domain,
    rawDomain,
    issue_id: issueId,
    severity: normalizeRepairSeverity(issue.severity),
    translation_key: translationKey,
    title:
      humanizeRepairKey(translationKey) ||
      humanizeRepairKey(issueId) ||
      humanizeRepairKey(domain) ||
      t('Repair issue'),
    created: toSafeString(issue.created).trim(),
    breaks_in_ha_version: toSafeString(issue.breaks_in_ha_version).trim(),
  };
}

function normalizeRepairsIssues(response) {
  const rawList = Array.isArray(response)
    ? response
    : Array.isArray(response?.result?.issues)
      ? response.result.issues
      : Array.isArray(response?.issues)
        ? response.issues
        : [];
  const seen = new Set();
  const issues = [];
  rawList.forEach((raw) => {
    const normalized = normalizeRepairIssue(raw);
    if (!normalized) return;
    const dedupeKey = `${normalized.rawDomain || normalized.domain}:${normalized.issue_id || normalized.translation_key}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    issues.push(normalized);
  });
  return issues.sort((a, b) => {
    const severityDelta =
      (REPAIR_SEVERITY_RANK[b.severity] || 0) - (REPAIR_SEVERITY_RANK[a.severity] || 0);
    if (severityDelta !== 0) return severityDelta;
    const bTime = Date.parse(b.created);
    const aTime = Date.parse(a.created);
    const safeBTime = Number.isFinite(bTime) ? bTime : 0;
    const safeATime = Number.isFinite(aTime) ? aTime : 0;
    if (safeBTime !== safeATime) return safeBTime - safeATime;
    return compareNames(`${a.domain}:${a.title}`, `${b.domain}:${b.title}`);
  });
}

function resolveRepairsUrl() {
  const baseUrl = String(
    websocket.getActiveUrl?.() || state.CONFIG?.homeAssistant?.url || ''
  ).trim();
  if (!baseUrl) return null;
  try {
    const url = new URL('/config/repairs', baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function getRepairSeverityLabel(severity) {
  switch (severity) {
    case 'critical':
      return t('Critical');
    case 'error':
      return t('Error');
    default:
      return t('Warning');
  }
}

function isUnsupportedOrUnauthorizedRepairsError(error) {
  const code = toSafeString(error?.code || error?.error?.code).toLowerCase();
  return code === 'unknown_command' || code === 'unauthorized';
}

function fetchRepairsIssues() {
  if (typeof websocket.request !== 'function') return Promise.resolve(activeRepairs);
  if (typeof websocket.isConnected === 'function' && !websocket.isConnected()) {
    return Promise.resolve(activeRepairs);
  }
  if (repairsRequestInFlight) return repairsRequestInFlight;

  repairsRequestInFlight = Promise.resolve()
    .then(() => websocket.request({ type: 'repairs/list_issues' }))
    .then((response) => {
      if (!response || response.success === false) {
        if (isUnsupportedOrUnauthorizedRepairsError(response)) {
          activeRepairs = [];
          renderPersistentNotifications();
        }
        return activeRepairs;
      }
      activeRepairs = normalizeRepairsIssues(response);
      renderPersistentNotifications();
      return activeRepairs;
    })
    .catch((error) => {
      if (isUnsupportedOrUnauthorizedRepairsError(error)) {
        activeRepairs = [];
        renderPersistentNotifications();
      }
      return activeRepairs;
    })
    .finally(() => {
      repairsRequestInFlight = null;
    });

  return repairsRequestInFlight;
}

function normalizePersistentNotification(notification, fallbackId = '') {
  const notificationId = toSafeString(notification?.notification_id) || String(fallbackId || '');
  if (!notificationId) return null;

  return {
    notification_id: notificationId,
    title: toSafeString(notification?.title),
    message: toSafeString(notification?.message),
    created_at: toSafeString(notification?.created_at),
  };
}

function normalizeNotificationCollection(notifications = {}) {
  const normalized = [];
  Object.entries(notifications || {}).forEach(([notificationId, notification]) => {
    const nextNotification = normalizePersistentNotification(notification, notificationId);
    if (nextNotification) normalized.push(nextNotification);
  });
  return normalized;
}

function applyPersistentNotificationEvent(currentNotifications, event = {}) {
  const nextNotifications =
    event.type === 'current' ? new Map() : new Map(currentNotifications || []);
  const added = [];

  if (event.type === 'current' || event.type === 'added' || event.type === 'updated') {
    normalizeNotificationCollection(event.notifications).forEach((notification) => {
      const wasKnown = nextNotifications.has(notification.notification_id);
      nextNotifications.set(notification.notification_id, notification);
      if (event.type === 'added' && !wasKnown) {
        added.push(notification);
      }
    });
  } else if (event.type === 'removed') {
    Object.keys(event.notifications || {}).forEach((notificationId) => {
      nextNotifications.delete(notificationId);
    });
  }

  return {
    notifications: nextNotifications,
    added,
  };
}

// How long ago a notification arrived, in the language's own relative time ("5 min. ago",
// "hace 5 min", "قبل 5 دقائق"), and "just now" for the first minute.
function formatRelativeTime(createdAt, now = Date.now()) {
  const timestamp = Date.parse(createdAt);
  if (!Number.isFinite(timestamp)) return '';
  // One stamped ahead of this computer's clock is just now, not "in 2 minutes".
  return formatAge(Math.min(timestamp, now), { now });
}

function getSortedNotifications() {
  return Array.from(activeNotifications.values()).sort((a, b) => {
    const bTime = Date.parse(b.created_at);
    const aTime = Date.parse(a.created_at);
    const safeBTime = Number.isFinite(bTime) ? bTime : 0;
    const safeATime = Number.isFinite(aTime) ? aTime : 0;
    return safeBTime - safeATime;
  });
}

function showPersistentDesktopNotification(notification) {
  try {
    // Home Assistant's own notifications can be kept out of the desktop's notification area; they
    // still arrive in the bell's list. This is not the entity alerts switch, and works with it off.
    if (state.CONFIG?.entityAlerts?.persistentNotifications === false) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const title = notification.title || DEFAULT_NOTIFICATION_TITLE;
    const desktopNotification = new Notification(title, {
      // The system toast draws plain text, so the Markdown syntax goes and its words stay.
      body: notificationMarkdownToPlainText(notification.message),
      tag: `ha-persistent-notification-${notification.notification_id}`,
      requireInteraction: false,
    });
    desktopNotification.onclick = () => {
      openPersistentNotificationsPanel();
      window.electronAPI?.showWindow?.().catch((error) => {
        console.error('Error showing widget from notification:', error);
      });
    };
  } catch (error) {
    console.error('Error showing persistent notification:', error);
  }
}

function getBellElements() {
  return {
    button: document.getElementById('persistent-notifications-btn'),
    count: document.getElementById('persistent-notifications-count'),
  };
}

function closePersistentNotificationsPanel() {
  const modal = document.getElementById('persistent-notifications-modal');
  if (!modal) return Promise.resolve();
  const wasOpen = !modal.classList.contains('hidden');
  if (!wasOpen) return Promise.resolve();
  clearInterval(relativeTimeTimer);
  relativeTimeTimer = null;
  return closeDialog(modal);
}

// The ages are worked out when a row is built, and a panel left open would go on saying "just now".
function refreshRelativeTimes() {
  document
    .querySelectorAll('#persistent-notifications-modal .persistent-notification-time')
    .forEach((element) => {
      element.textContent = formatRelativeTime(element.dataset.createdAt);
    });
}

function isPanelOpen() {
  const modal = document.getElementById('persistent-notifications-modal');
  return !!modal && !modal.classList.contains('hidden');
}

/**
 * The tab the bell opens on: Alerts when an alert arrived since it was last looked at, otherwise
 * Home Assistant's notifications when there are any, otherwise Alerts.
 */
function chooseOpeningTab() {
  if (recentAlerts.unseenCount() > 0) return 'alerts';
  return activeNotifications.size > 0 || activeRepairs.length > 0 ? 'home-assistant' : 'alerts';
}

/**
 * Opens the bell's panel. `tab` picks the tab ('alerts' or 'home-assistant') instead of the one the
 * bell would choose, and `held` (on Alerts) scrolls to the newest alert quiet hours held back.
 */
function openPersistentNotificationsPanel({ tab, held = false } = {}) {
  const modal = document.getElementById('persistent-notifications-modal');
  if (!modal) return;
  const wasOpen = isPanelOpen();
  selectTab(tab === 'alerts' || tab === 'home-assistant' ? tab : chooseOpeningTab());
  renderAll();
  void fetchRepairsIssues();
  // The first Dismiss on Home Assistant's tab, as before there were tabs; the Open Repairs button
  // when only repairs are shown; the tab itself on Alerts, whose rows only open an entity.
  modal.querySelectorAll('[data-initial-focus]').forEach((element) => {
    element.removeAttribute('data-initial-focus');
  });
  const openRepairsButton = document.getElementById('open-ha-repairs-btn');
  const initialFocus =
    (activeTab === 'home-assistant' &&
      (document.querySelector('#persistent-notifications-list .persistent-notification-dismiss') ||
        (activeRepairs.length > 0 &&
          openRepairsButton &&
          !openRepairsButton.classList.contains('hidden') &&
          openRepairsButton))) ||
    getTabButtons().find((button) => button.dataset.notificationTab === activeTab);
  initialFocus?.setAttribute('data-initial-focus', '');
  if (!wasOpen) {
    // Visibility is class-driven; an inline display would fight both `.hidden` and the exit
    // animation the shared close helper runs.
    openDialog(modal, {
      display: null,
      // The bell goes away with the last notification, so focus needs somewhere else to land.
      focusFallback: '#settings-btn',
      dismiss: closePersistentNotificationsPanel,
    });
    clearInterval(relativeTimeTimer);
    relativeTimeTimer = setInterval(refreshRelativeTimes, RELATIVE_TIME_REFRESH_MS);
  }
  if (activeTab === 'alerts') recentAlerts.markSeen();
  if (held && activeTab === 'alerts') {
    document
      .querySelector('#recent-alerts-list .recent-alert-item.is-held')
      ?.scrollIntoView?.({ block: 'nearest' });
  }
}

/** Opens the bell's panel on its Alerts tab; `held` scrolls to the alerts quiet hours held back. */
function openRecentAlerts({ held = false } = {}) {
  openPersistentNotificationsPanel({ tab: 'alerts', held });
}

function getTabButtons() {
  return Array.from(document.querySelectorAll('#notification-tabs [data-notification-tab]'));
}

// Shows one tab's panel and footer. Looking at the Alerts tab is what makes its alerts seen.
function selectTab(tab, { focus = false } = {}) {
  activeTab = tab;
  getTabButtons().forEach((button) => {
    const selected = button.dataset.notificationTab === tab;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', selected ? 'true' : 'false');
    // One tab stop for the row; the arrow keys move between tabs.
    button.tabIndex = selected ? 0 : -1;
    document
      .getElementById(button.getAttribute('aria-controls'))
      ?.classList.toggle('hidden', !selected);
    if (selected && focus) button.focus();
  });
}

function showTab(tab, options) {
  selectTab(tab, options);
  renderAll();
}

function handleTabKeydown(event) {
  const buttons = getTabButtons();
  const index = buttons.indexOf(event.target.closest?.('[data-notification-tab]'));
  if (index < 0) return;
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
  const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[event.key];
  let next = null;
  if (step) next = buttons[(index + step + buttons.length) % buttons.length];
  else if (event.key === 'Home') next = buttons[0];
  else if (event.key === 'End') next = buttons.at(-1);
  if (!next) return;
  event.preventDefault();
  showTab(next.dataset.notificationTab, { focus: true });
}

// A button waiting on Home Assistant says so with aria-disabled rather than `disabled`, and ignores
// presses until the answer comes. Chromium moves focus to <body> the moment a focused button is
// disabled, so the list Home Assistant's removal rebuilds had no focus left to keep, and the next
// Tab started again at the top of the panel. A button that keeps focus hands it on to the next
// notification when its row goes, and still has it if the call fails.
function isPending(button) {
  return button?.getAttribute('aria-disabled') === 'true';
}

function setPending(button, pending) {
  if (!button) return;
  if (pending) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
}

function dismissPersistentNotification(notificationId, button) {
  if (!notificationId || isPending(button)) return;
  setPending(button, true);

  websocket
    .callService('persistent_notification', 'dismiss', {
      notification_id: notificationId,
    })
    .catch((error) => {
      setPending(button, false);
      console.error('Error dismissing persistent notification:', error);
      // The button just came back with nothing said, which looks like a click that did nothing.
      showToast(t('Could not dismiss notification'), 'error');
    });
}

// Only dismiss the IDs counted in the question. A global dismissal would also
// clear notifications arriving during confirmation or while the request travels.
async function dismissAllPersistentNotifications(button) {
  const ids = Array.from(activeNotifications.keys());
  if (ids.length < 2 || isPending(button)) return;
  const confirmed = await showConfirm(
    t('Dismiss all notifications?'),
    t('This clears {{count}} notifications in Home Assistant, on every device.', {
      count: formatNumber(ids.length),
    }),
    { confirmText: t('Dismiss all'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;
  // The question hands focus back to this button as it closes, so it must still be able to take it.
  setPending(button, true);
  try {
    let failed = false;
    // Bound the number of concurrent requests even after a long outage.
    const batchSize = 10;
    for (let i = 0; i < ids.length; i += batchSize) {
      const results = await Promise.allSettled(
        ids
          .slice(i, i + batchSize)
          .filter((id) => activeNotifications.has(id))
          .map((id) =>
            websocket.callService('persistent_notification', 'dismiss', { notification_id: id })
          )
      );
      if (results.some((result) => result.status === 'rejected')) failed = true;
    }
    if (failed) throw new Error('dismiss failed');
  } catch (error) {
    console.error('Error dismissing all persistent notifications:', error);
    showToast(t('Could not dismiss notifications'), 'error');
  } finally {
    setPending(button, false);
  }
}

function createNotificationListItem(notification) {
  const item = document.createElement('div');
  item.className = 'persistent-notification-item';

  const content = document.createElement('div');
  content.className = 'persistent-notification-content';

  const title = document.createElement('div');
  title.className = 'persistent-notification-title';
  title.textContent = notification.title || DEFAULT_NOTIFICATION_TITLE;

  const message = document.createElement('div');
  message.className = 'persistent-notification-message';
  renderNotificationMarkdown(message, notification.message, {
    baseUrl: websocket.getActiveUrl?.() || state.CONFIG?.homeAssistant?.url,
    openLink: (url) => {
      window.electronAPI?.openExternal?.(url)?.catch?.((error) => {
        console.error('Error opening notification link:', error);
      });
    },
  });

  const time = document.createElement('div');
  time.className = 'persistent-notification-time';
  time.dataset.createdAt = notification.created_at;
  time.textContent = formatRelativeTime(notification.created_at);
  // "5m ago" says how long, not when; the exact time is on hover.
  const createdAt = new Date(notification.created_at);
  if (Number.isFinite(createdAt.getTime())) {
    time.title = formatClockDateTime(createdAt);
  }

  content.appendChild(title);
  if (notification.message) content.appendChild(message);
  if (time.textContent) content.appendChild(time);

  const dismissButton = document.createElement('button');
  dismissButton.type = 'button';
  dismissButton.className = 'btn btn-secondary btn-sm persistent-notification-dismiss';
  dismissButton.textContent = t('Dismiss');
  // Several rows of "Dismiss" are told apart by the notification each one clears.
  dismissButton.setAttribute(
    'aria-label',
    t('Dismiss {{title}}', { title: notification.title || DEFAULT_NOTIFICATION_TITLE })
  );
  dismissButton.dataset.focusKey = `notification:${notification.notification_id}`;
  dismissButton.addEventListener('click', () => {
    dismissPersistentNotification(notification.notification_id, dismissButton);
  });

  item.appendChild(content);
  item.appendChild(dismissButton);
  return item;
}

function formatCount(count) {
  return count > MAX_BELL_COUNT ? `${formatNumber(MAX_BELL_COUNT)}+` : formatNumber(count);
}

function setTabCount(id, count) {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = count > 0 ? formatCount(count) : '';
  element.classList.toggle('hidden', count === 0);
}

/**
 * The bell shows while there is anything to read on either tab. Its number is what is new:
 * Home Assistant's notifications (each waits to be dismissed) and the alerts not seen yet. Seen
 * alerts keep the bell without a number.
 */
function renderBell() {
  const notificationCount = activeNotifications.size;
  const repairCount = activeRepairs.length;
  const haCount = notificationCount + repairCount;
  const unseen = recentAlerts.unseenCount();
  const hasAlerts = recentAlerts.list().length > 0;
  const visible = haCount > 0 || hasAlerts;
  const count = haCount + unseen;
  const { button, count: countElement } = getBellElements();

  if (button) {
    button.classList.toggle('hidden', !visible);
    button.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  if (countElement) {
    countElement.textContent = count > 0 ? formatCount(count) : '';
    countElement.classList.toggle('hidden', count === 0);
  }

  setTabCount('recent-alerts-unseen', unseen);
  setTabCount('persistent-notifications-tab-count', haCount);
}

function createRepairIssueItem(issue) {
  const item = document.createElement('div');
  item.className = 'ha-repair-item';

  const header = document.createElement('div');
  header.className = 'ha-repair-item-header';

  const severity = document.createElement('span');
  severity.className = `ha-repair-severity severity-${issue.severity}`;
  severity.textContent = getRepairSeverityLabel(issue.severity);
  header.appendChild(severity);

  if (issue.domain) {
    const domain = document.createElement('span');
    domain.className = 'ha-repair-domain';
    domain.textContent = issue.domain;
    header.appendChild(domain);
  }

  const title = document.createElement('div');
  title.className = 'ha-repair-title';
  title.textContent = issue.title;

  item.append(header, title);

  const metaItems = [];
  if (issue.created) {
    const age = formatRelativeTime(issue.created);
    if (age) {
      const time = document.createElement('span');
      time.className = 'persistent-notification-time ha-repair-time';
      time.dataset.createdAt = issue.created;
      time.textContent = age;
      const createdAt = new Date(issue.created);
      if (Number.isFinite(createdAt.getTime())) {
        time.title = formatClockDateTime(createdAt);
      }
      metaItems.push(time);
    }
  }
  if (issue.breaks_in_ha_version) {
    const breaks = document.createElement('span');
    breaks.className = 'ha-repair-breaks';
    breaks.textContent = t('Breaks in {{version}}', { version: issue.breaks_in_ha_version });
    metaItems.push(breaks);
  }
  if (metaItems.length > 0) {
    const meta = document.createElement('div');
    meta.className = 'ha-repair-meta';
    meta.append(...metaItems);
    item.appendChild(meta);
  }

  return item;
}

function renderRepairs() {
  const section = document.getElementById('ha-repairs-section');
  const list = document.getElementById('ha-repairs-list');
  if (!section || !list) return;

  const hasRepairs = activeRepairs.length > 0;
  section.classList.toggle('hidden', !hasRepairs);
  section.classList.toggle('has-separator', hasRepairs && activeNotifications.size > 0);

  const openButton = document.getElementById('open-ha-repairs-btn');
  if (openButton) {
    openButton.classList.toggle('hidden', !resolveRepairsUrl());
  }

  if (!hasRepairs) {
    list.replaceChildren();
    return;
  }

  list.replaceChildren(...activeRepairs.map(createRepairIssueItem));
}

// One recent alert: the entity's icon, what happened and how long ago. Clicking it opens the
// entity's controls, or says what the entity is now when it has none; it never runs an action.
function createRecentAlertItem(entry) {
  const entity = state.STATES?.[entry.entityId];
  const item = document.createElement(entity ? 'button' : 'div');
  item.className = 'persistent-notification-item recent-alert-item';
  item.classList.toggle('is-held', entry.held);
  item.dataset.focusKey = `alert:${entry.id}`;
  if (entity) {
    item.type = 'button';
    item.addEventListener('click', () => {
      if (openEntity(entity)) return;
      const live = state.STATES?.[entry.entityId] || entity;
      showToast(
        t('{{name}}: {{state}}', {
          name: getEntityDisplayName(live),
          state: getEntityDisplayState(live),
        }),
        'info',
        3000
      );
    });
  }

  const icon = document.createElement('span');
  icon.className = 'recent-alert-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = entity ? entityIconMarkup(entity) : lineIconMarkup('bell');

  const content = document.createElement('span');
  content.className = 'persistent-notification-content';

  const message = document.createElement('span');
  message.className = 'persistent-notification-title recent-alert-message';
  message.textContent = entry.message;
  content.appendChild(message);

  const at = new Date(entry.at);
  const time = document.createElement('span');
  time.className = 'persistent-notification-time';
  time.dataset.createdAt = at.toISOString();
  time.textContent = formatRelativeTime(time.dataset.createdAt);
  time.title = formatClockDateTime(at);
  content.appendChild(time);

  if (entry.held) {
    const held = document.createElement('span');
    held.className = 'recent-alert-held';
    held.textContent = t('During quiet hours');
    content.appendChild(held);
  }

  item.append(icon, content);

  const hasRule = Boolean(state.CONFIG?.entityAlerts?.alerts?.[entry.entityId]);
  if (!hasRule) return item;

  const row = document.createElement('div');
  row.className = 'recent-alert-row';
  const snoozed = alertSnooze.isSnoozed(entry.entityId);
  const snoozeButton = document.createElement('button');
  snoozeButton.type = 'button';
  snoozeButton.className = `btn btn-secondary btn-sm recent-alert-snooze${snoozed ? ' is-snoozed' : ''}`;
  snoozeButton.textContent = snoozed ? t('Unsnooze') : t('Snooze 1h');
  const displayName = entity ? getEntityDisplayName(entity) : entry.entityId;
  snoozeButton.setAttribute(
    'aria-label',
    snoozed
      ? t('Resume alerts for {{name}}', { name: displayName })
      : t('Snooze alerts for {{name}} for 1 hour', { name: displayName })
  );
  snoozeButton.dataset.focusKey = `alert-snooze:${entry.id}`;
  snoozeButton.addEventListener('click', () => {
    if (alertSnooze.isSnoozed(entry.entityId)) {
      alertSnooze.clear(entry.entityId);
      showToast(t('Resumed alerts for {{name}}', { name: displayName }), 'info', 2500);
    } else {
      alertSnooze.snooze(entry.entityId);
      showToast(t('Snoozed alerts for {{name}} for 1 hour', { name: displayName }), 'info', 3000);
    }
  });
  row.append(item, snoozeButton);
  return row;
}

function renderRecentAlerts() {
  const entries = recentAlerts.list();
  const list = document.getElementById('recent-alerts-list');
  const empty = document.getElementById('recent-alerts-empty');
  const onTab = activeTab === 'alerts';

  const toolbar = document.getElementById('recent-alerts-toolbar');
  if (toolbar) {
    toolbar.classList.toggle('hidden', !onTab || entries.length === 0);
    const summary = document.getElementById('recent-alerts-summary');
    // One alert needs no count, as one notification does not.
    if (summary) {
      summary.textContent =
        entries.length < 2
          ? ''
          : t('{{count}} alerts in the last 7 days', { count: formatNumber(entries.length) });
    }
  }

  if (list && empty) {
    renderKeepingFocus(list, () => {
      list.replaceChildren(...entries.map(createRecentAlertItem));
      empty.classList.toggle('hidden', entries.length !== 0);
    });
  }

  // Seen once someone is looking: the panel is open on this tab.
  if (onTab && isPanelOpen()) recentAlerts.markSeen();
}

function renderAll() {
  renderRecentAlerts();
  renderPersistentNotifications();
}

function renderPersistentNotifications() {
  const notifications = getSortedNotifications();
  const count = notifications.length;
  const repairCount = activeRepairs.length;
  renderBell();

  // A long backlog gets its size and one way to clear it; one or two notifications do not need either.
  const toolbar = document.getElementById('persistent-notifications-toolbar');
  if (toolbar) {
    toolbar.classList.toggle('hidden', activeTab !== 'home-assistant' || count < 2);
    const summary = document.getElementById('persistent-notifications-summary');
    if (summary) summary.textContent = t('{{count}} notifications', { count: formatNumber(count) });
  }

  const list = document.getElementById('persistent-notifications-list');
  const empty = document.getElementById('persistent-notifications-empty');
  if (!list || !empty) return;

  // Dismissing one rebuilds the list under the focused Dismiss button; focus moves to the next
  // notification's button rather than to the page behind the panel.
  renderKeepingFocus(list, () => {
    list.replaceChildren();
    list.classList.toggle('hidden', count === 0 && repairCount > 0);
    empty.classList.toggle('hidden', count !== 0 || repairCount !== 0);
    notifications.forEach((notification) => {
      list.appendChild(createNotificationListItem(notification));
    });
    // A message can hold links, and one comes before its Dismiss button in the order of the page.
    // The panel still opens on the first Dismiss, where it opened when messages were plain text.
    list.querySelector('.persistent-notification-dismiss')?.setAttribute('data-initial-focus', '');
  });

  renderRepairs();

  // Nothing left on either tab: the bell goes, and so does its panel.
  if (count === 0 && repairCount === 0 && recentAlerts.list().length === 0) {
    closePersistentNotificationsPanel();
  }
}

function handlePersistentNotificationEvent(event) {
  const { notifications, added } = applyPersistentNotificationEvent(activeNotifications, event);
  activeNotifications = notifications;
  renderPersistentNotifications();
  added.forEach(showPersistentDesktopNotification);
}

function wirePersistentNotificationsUI() {
  if (notificationUiInitialized) return;
  notificationUiInitialized = true;

  const { button } = getBellElements();
  if (button) {
    button.addEventListener('click', () => openPersistentNotificationsPanel());
  }

  getTabButtons().forEach((tabButton) => {
    tabButton.addEventListener('click', () => showTab(tabButton.dataset.notificationTab));
  });
  document.getElementById('notification-tabs')?.addEventListener('keydown', handleTabKeydown);

  // Nothing in Home Assistant changes, so the list empties without a question.
  document.getElementById('clear-recent-alerts')?.addEventListener('click', () => {
    recentAlerts.clear();
  });

  recentAlerts.subscribe(() => {
    renderRecentAlerts();
    renderBell();
    if (
      !isPanelOpen() ||
      recentAlerts.list().length > 0 ||
      activeNotifications.size > 0 ||
      activeRepairs.length > 0
    ) {
      return;
    }
    closePersistentNotificationsPanel();
  });

  alertSnooze.subscribe(() => {
    if (isPanelOpen()) renderRecentAlerts();
  });

  const openRepairsButton = document.getElementById('open-ha-repairs-btn');
  if (openRepairsButton) {
    openRepairsButton.addEventListener('click', () => {
      const repairsUrl = resolveRepairsUrl();
      if (!repairsUrl) return;
      window.electronAPI?.openExternal?.(repairsUrl)?.catch?.((error) => {
        console.error('Error opening Home Assistant Repairs:', error);
      });
    });
  }

  const closeButton = document.getElementById('close-persistent-notifications');
  if (closeButton) {
    closeButton.addEventListener('click', closePersistentNotificationsPanel);
  }

  const dismissAllButton = document.getElementById('dismiss-all-notifications');
  if (dismissAllButton) {
    dismissAllButton.addEventListener('click', () =>
      dismissAllPersistentNotifications(dismissAllButton)
    );
  }
}

function handleWebSocketMessage(msg) {
  if (msg?.type === 'auth_ok') {
    void fetchRepairsIssues();
  }
}

/**
 * @param {{ openEntity?: (entity: object) => boolean }} [options] - `openEntity` opens an entity's
 *   controls from a recent alert and says whether it had any.
 */
function initializePersistentNotifications({ openEntity: open } = {}) {
  if (typeof open === 'function') openEntity = open;
  wirePersistentNotificationsUI();
  renderAll();

  if (!repairsListenerAttached && typeof websocket.on === 'function') {
    repairsListenerAttached = true;
    websocket.on('message', handleWebSocketMessage);
  }
  if (typeof websocket.isConnected === 'function' && websocket.isConnected()) {
    void fetchRepairsIssues();
  }

  if (unsubscribePersistentNotifications || typeof websocket.subscribeMessage !== 'function') {
    return;
  }

  unsubscribePersistentNotifications = websocket.subscribeMessage(
    { type: 'persistent_notification/subscribe' },
    handlePersistentNotificationEvent
  );
}

export {
  applyPersistentNotificationEvent,
  fetchRepairsIssues,
  formatRelativeTime,
  initializePersistentNotifications,
  normalizeRepairsIssues,
  openRecentAlerts,
  resolveRepairsUrl,
};
