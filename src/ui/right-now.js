/** Track the live Right now page, alarm indicators and grouped actions. */
import state from '../state.js';
import configStore from '../config-store.js';
import { loadRoomRegistry } from '../room-dashboard.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import { hasLiveState } from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, getFormatLocale, getLocaleState, t } from '../i18n.js';
import { createLineIcon, setLineIconContent } from '../entity-icons.js';
import {
  RIGHT_NOW_PAGE_ID,
  buildRightNowPage,
  findRightNowAlarms,
  getRightNowTurnOffIds,
  isRightNowPageEnabled,
  mergeLingeringIds,
} from '../right-now.js';
import { getActiveQuickAccessTab } from '../quick-access-tabs.js';
import { QUICK_ACCESS_TAB_EDGE_INSET } from '../quick-access-ui-helpers.js';
import { editState } from './edit-state.js';
import { getEntityDomain, runEntityAction } from './entities.js';
import { renderQuickAccessConfigState, ensureQuickAccessConfig } from './dashboard-config.js';
import { rightNowState } from './right-now-state.js';
import { switchQuickAccessPage, exitReorganizeMode, renderQuickControls } from './callbacks.js';

// Home Assistant's entity registry, read the first time the page is shown, for hidden entities,
// a device's own settings and one entry per offline device. The page works from states alone
// until it arrives, or if it cannot be read.
let rightNowRegistry = null;

let rightNowRegistryRequest = null;

// What the page last drew, and when each tile that has since left it goes.
let rightNowShownIds = [];

let rightNowPage = null;

const rightNowLingerUntil = new Map();

let rightNowLingerTimer = null;

let rightNowRefreshTimer = null;

// Alarms going off, shared by the page strip and the fixed header.
let rightNowAlarmCount = 0;

let rightNowAlarmTimer = null;

let rightNowAlarmObserver = null;

// Long enough to see the switch-off land and to switch it back on.
const RIGHT_NOW_LINGER_MS = 5000;

const RIGHT_NOW_REFRESH_DELAY_MS = 150;

function isRightNowPageShowing(config = state.CONFIG) {
  return (
    rightNowState.rightNowSelected && isRightNowPageEnabled(config) && !editState.isReorganizeMode
  );
}

function loadRightNowRegistry() {
  if (rightNowRegistry || rightNowRegistryRequest || !websocket.isConnected?.()) return;
  rightNowRegistryRequest = loadRoomRegistry(websocket)
    .then((registry) => {
      rightNowRegistry = registry;
      if (isRightNowPageShowing()) renderQuickControls();
      // A hidden or disabled alarm leaves the dot too, once the registry says so.
      syncRightNowAlarmDot();
    })
    .catch((error) => {
      console.warn('[UI] Right now page is using states only:', error?.message || error);
    })
    .finally(() => {
      rightNowRegistryRequest = null;
    });
}

/** A renamed, hidden or re-assigned entity: the registry is read again when next needed. */
function invalidateRightNowRegistry() {
  rightNowRegistry = null;
  if (isRightNowPageShowing() || rightNowAlarmCount > 0) loadRightNowRegistry();
}

function computeRightNowPage() {
  return buildRightNowPage(state.STATES, rightNowRegistry, {
    getName: (entity) => utils.getEntityDisplayName(entity),
    batteryThreshold: state.CONFIG?.ui?.rightNowBatteryThreshold,
    hiddenEntities: state.CONFIG?.rightNowHiddenEntities,
    includeSwitches: state.CONFIG?.ui?.rightNowIncludeSwitches === true,
    includeUpdates: state.CONFIG?.ui?.rightNowIncludeUpdates !== false,
  });
}

async function hideEntityFromRightNow(entityId) {
  const normalizedId = typeof entityId === 'string' ? entityId.trim() : '';
  if (!normalizedId) return false;
  const current = Array.isArray(state.CONFIG?.rightNowHiddenEntities)
    ? state.CONFIG.rightNowHiddenEntities
    : [];
  if (current.includes(normalizedId)) return true;
  const nextHidden = [...current, normalizedId];
  const nextConfig = {
    ...(state.CONFIG || {}),
    rightNowHiddenEntities: nextHidden,
  };
  try {
    await configStore.update(nextConfig, { optimistic: true });
    rightNowLingerUntil.delete(normalizedId);
    if (isRightNowPageShowing()) renderQuickControls();
    dialogs.showToast(
      t('Hidden from Right now. Restore it in Settings > Dashboard.'),
      'info',
      4000
    );
    return true;
  } catch (error) {
    console.error('Failed to hide entity from Right now:', error);
    return false;
  }
}

function scheduleRightNowLingerExpiry(expiry, now) {
  if (rightNowLingerTimer) clearTimeout(rightNowLingerTimer);
  rightNowLingerTimer = null;
  if (expiry === null) return;
  rightNowLingerTimer = setTimeout(
    () => {
      rightNowLingerTimer = null;
      if (isRightNowPageShowing()) renderQuickControls();
    },
    Math.max(0, expiry - now) + 20
  );
}

function getRightNowEntityIds() {
  const page = computeRightNowPage();
  const now = Date.now();
  const current = new Set(page.entityIds);
  rightNowShownIds.forEach((id) => {
    if (!current.has(id) && !rightNowLingerUntil.has(id)) {
      rightNowLingerUntil.set(id, now + RIGHT_NOW_LINGER_MS);
    }
  });
  rightNowLingerUntil.forEach((until, id) => {
    if (current.has(id) || until <= now) rightNowLingerUntil.delete(id);
  });
  const merged = mergeLingeringIds(rightNowShownIds, page.entityIds, rightNowLingerUntil, now);
  scheduleRightNowLingerExpiry(merged.nextExpiry, now);
  rightNowPage = page;
  rightNowShownIds = merged.entityIds;
  return merged.entityIds;
}

/**
 * Live state changes, from the renderer. The page is drawn again only when what belongs on it
 * changed: a tile that stays is kept up to date like any other.
 */
function refreshRightNowPage(changedEntityIds = []) {
  scheduleRightNowAlarmDotSync(changedEntityIds);
  if (!isRightNowPageShowing() || !changedEntityIds.length) return;
  // While tile changes are batched, the button must drop anything that went off or offline.
  // New targets join it once the page shows them.
  if (changedEntityIds.some((id) => rightNowPage?.groups.on.includes(id))) {
    syncRightNowTurnOffButton();
  }
  if (rightNowRefreshTimer) return;
  rightNowRefreshTimer = setTimeout(() => {
    rightNowRefreshTimer = null;
    if (!isRightNowPageShowing()) return;
    const next = computeRightNowPage();
    const drawn = rightNowShownIds.filter((id) => !rightNowLingerUntil.has(id));
    // A tile can move between groups, including Offline and Alarms, without changing position.
    const same =
      RIGHT_NOW_SUMMARY_GROUPS.every(
        ({ group }) => next.groups[group].length === rightNowPage?.groups[group].length
      ) &&
      next.entityIds.length === drawn.length &&
      next.entityIds.every((id, index) => id === drawn[index]);
    if (!same) renderQuickControls();
  }, RIGHT_NOW_REFRESH_DELAY_MS);
}

// Only these can raise or clear an alarm (see right-now.js).
function canChangeRightNowAlarms(entityId) {
  return (
    typeof entityId === 'string' &&
    (entityId.startsWith('binary_sensor.') || entityId.startsWith('alarm_control_panel.'))
  );
}

function scheduleRightNowAlarmDotSync(changedEntityIds = []) {
  if (rightNowAlarmTimer || !changedEntityIds.some(canChangeRightNowAlarms)) return;
  rightNowAlarmTimer = setTimeout(() => {
    rightNowAlarmTimer = null;
    syncRightNowAlarmDot();
  }, RIGHT_NOW_REFRESH_DELAY_MS);
}

// Only an explicit press leaves the person's page. The strip itself can be above or below the
// window, even when Right now is already selected. Bring the tab and the alarms under it into view.
function openRightNowAlarms() {
  exitReorganizeMode();
  void switchQuickAccessPage(RIGHT_NOW_PAGE_ID);
  const tab = document.getElementById('quick-access-tab-right-now');
  tab?.focus({ preventScroll: true });
  tab?.scrollIntoView?.({ block: 'start', inline: 'nearest' });
}

function isRightNowAlarmDotVisible() {
  const dot = document.querySelector('.right-now-alarm-dot');
  const strip = dot?.closest('.quick-access-tab-scroll');
  if (!strip) return false;
  const box = dot.getBoundingClientRect();
  const view = strip.getBoundingClientRect();
  const panel = strip.closest('.widget-content')?.getBoundingClientRect();
  // A number under the strip's fade can be unreadable even when it fits inside the scroll box.
  // The two edges are physical in both reading directions, like getQuickAccessTabOverflow.
  const { overflow } = strip.dataset;
  const left = overflow === 'left' || overflow === 'both' ? QUICK_ACCESS_TAB_EDGE_INSET : 0;
  const right = overflow === 'right' || overflow === 'both' ? QUICK_ACCESS_TAB_EDGE_INSET : 0;
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.left >= Math.max(0, view.left + left) &&
    box.right <= Math.min(window.innerWidth, view.right - right) &&
    box.top >= Math.max(0, panel?.top ?? 0, view.top) &&
    box.bottom <= Math.min(window.innerHeight, panel?.bottom ?? window.innerHeight, view.bottom)
  );
}

function updateRightNowAlarmVisibility() {
  const action = document.getElementById('right-now-alarm-btn');
  // If the strip comes back into view, keep a focused shortcut until the person leaves it.
  if (!action || action === document.activeElement) return;
  action.classList.toggle('hidden', isRightNowAlarmDotVisible());
}

function syncRightNowAlarmButton(count, text) {
  const controls = document.querySelector('.header-controls');
  if (!controls) return;
  let action = document.getElementById('right-now-alarm-btn');
  if (!rightNowAlarmCount) {
    if (action === document.activeElement) {
      document.getElementById('command-palette-btn')?.focus({ preventScroll: true });
    }
    action?.remove();
    return;
  }
  if (!action) {
    action = document.createElement('button');
    action.type = 'button';
    action.id = 'right-now-alarm-btn';
    action.className = 'control-btn';
    action.setAttribute('aria-controls', 'quick-controls');
    action.append(createLineIcon('siren'), document.createElement('span'));
    action.addEventListener('click', openRightNowAlarms);
    action.addEventListener('blur', updateRightNowAlarmVisibility);
    controls.prepend(action);
  }
  const label = `${text}\n${t('Show the Right now page')}`;
  if (action.title !== label) {
    action.querySelector('span').textContent = count;
    action.title = label;
    action.setAttribute('aria-label', label);
  }
  updateRightNowAlarmVisibility();
}

async function announceRightNowAlarms(count, text) {
  const live = document.getElementById('right-now-alarm-live');
  if (!live) return;
  // The first registry read can remove hidden sensors from the count. Give it one refresh
  // interval to settle before speaking, without holding up the visible alarm or waiting on a
  // slow connection. A newer count supersedes this one, including a clear before we spoke.
  if (count && !rightNowRegistry && rightNowRegistryRequest) {
    await Promise.race([
      rightNowRegistryRequest,
      new Promise((resolve) => setTimeout(resolve, RIGHT_NOW_REFRESH_DELAY_MS)),
    ]);
  }
  if (count !== rightNowAlarmCount || (!count && !live.textContent) || live.textContent === text)
    return;
  live.textContent = text;
}

/** The dot and its shortcut count exactly the alarms the page lists. See ADR 0003. */
function syncRightNowAlarmDot() {
  const previous = rightNowAlarmCount;
  const enabled = isRightNowPageEnabled(state.CONFIG);
  rightNowAlarmCount = enabled ? findRightNowAlarms(state.STATES, rightNowRegistry).length : 0;
  if (!previous && !rightNowAlarmCount) return;
  // Read once an alarm is seen, so a hidden or disabled one does not keep the dot lit.
  if (rightNowAlarmCount > 0) loadRightNowRegistry();
  const count = formatNumber(rightNowAlarmCount);
  const text = t('Alarms going off: {{count}}', { count });
  if (previous !== rightNowAlarmCount) {
    void announceRightNowAlarms(rightNowAlarmCount, enabled ? text : '');
  }

  // In Reorganize mode the page can only be moved. Keep its drag hint and use the header alone.
  const button = document.querySelector('.right-now-tab-link[role="tab"]');
  let dot = button?.querySelector('.right-now-alarm-dot');
  button?.classList.toggle('has-alarms', rightNowAlarmCount > 0);
  if (!rightNowAlarmCount || !button) {
    rightNowAlarmObserver?.disconnect();
    dot?.remove();
    if (button) button.title = t('What is on, open or needs attention right now');
    syncRightNowAlarmButton(count, text);
    return;
  }
  if (!dot) {
    dot = document.createElement('span');
    dot.className = 'right-now-alarm-dot';
    const value = document.createElement('span');
    value.className = 'right-now-alarm-dot-count';
    value.setAttribute('aria-hidden', 'true');
    const spoken = document.createElement('span');
    spoken.className = 'sr-only';
    dot.append(value, spoken);
    button.appendChild(dot);
    // The whole strip can leave the viewport on a vertical scroll or a change above it. Follow
    // the new dot after each rebuild, releasing the one on the previous strip.
    if (typeof IntersectionObserver === 'function') {
      rightNowAlarmObserver ??= new IntersectionObserver(updateRightNowAlarmVisibility, {
        threshold: 1,
      });
      rightNowAlarmObserver.disconnect();
      rightNowAlarmObserver.observe(dot);
    }
  }
  if (button.title !== text) {
    dot.querySelector('.right-now-alarm-dot-count').textContent = count;
    dot.querySelector('.sr-only').textContent = text;
    button.title = text;
  }
  syncRightNowAlarmButton(count, text);
}

function notifyRightNowPageChanged() {
  window.dispatchEvent(new CustomEvent('quick-access-right-now-changed'));
}

function showRightNowPage() {
  if (!isRightNowPageEnabled(state.CONFIG) || editState.isReorganizeMode) return { success: false };
  if (rightNowState.rightNowSelected) return { success: true, unchanged: true };
  rightNowState.rightNowSelected = true;
  rightNowPage = null;
  rightNowShownIds = [];
  rightNowLingerUntil.clear();
  loadRightNowRegistry();
  renderQuickAccessConfigState();
  notifyRightNowPageChanged();
  return { success: true };
}

/** Back to the person's own page, for whatever edits it: reorganizing, adding tiles. */
function leaveRightNowPage({ render = true } = {}) {
  if (!rightNowState.rightNowSelected) return false;
  rightNowState.rightNowSelected = false;
  rightNowPage = null;
  rightNowShownIds = [];
  rightNowLingerUntil.clear();
  scheduleRightNowLingerExpiry(null, 0);
  if (render) {
    renderQuickAccessConfigState();
    notifyRightNowPageChanged();
  }
  return true;
}

function rightNowTurnOffLabel(ids) {
  const count = formatNumber(ids.length);
  const hasLights = ids.some((id) => getEntityDomain(id) === 'light');
  const hasFans = ids.some((id) => getEntityDomain(id) === 'fan');
  if (hasLights && hasFans) return t('Turn off lights and fans ({{count}})', { count });
  if (hasLights) return t('Turn off lights ({{count}})', { count });
  return t('Turn off fans ({{count}})', { count });
}

// Keep the same button and its focus as targets change. Its text is also its accessible name.
// Return the ids behind that label for the click to act on.
function syncRightNowTurnOffButton(
  summary = document.getElementById('right-now-summary'),
  candidates = rightNowPage?.groups.on
) {
  if (!summary) return [];
  // Kept favorites can still read "on" before this connection has reported them.
  const ids = getRightNowTurnOffIds(state.STATES, candidates).filter(hasLiveState);
  let button = summary.querySelector('.right-now-all-off');
  // A single light or fan already has its own tile.
  if (ids.length < 2) {
    button?.remove();
    return [];
  }
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary btn-sm right-now-all-off';
    summary.appendChild(button);
  }
  button.onclick = () => void turnOffRightNowDevices(button, ids);
  const label = rightNowTurnOffLabel(ids);
  if (button.textContent !== label) button.textContent = label;
  return ids;
}

async function turnOffRightNowDevices(button, shownIds) {
  if (!button.isConnected) return;
  // A change between frames can remove a target, but cannot add one the label left out.
  const entities = syncRightNowTurnOffButton(button.parentElement, shownIds).map(
    (id) => state.STATES[id]
  );
  if (!entities.length) return;
  const reenable = dialogs.disableControlsKeepingFocus([button]);
  try {
    // Each through the action runner, as a tile click is: the tiles show off at once, and a
    // failure is reported there.
    await Promise.all(entities.map((entity) => runEntityAction(entity, 'turn_off')));
  } finally {
    reenable();
  }
}

const RIGHT_NOW_SUMMARY_GROUPS = [
  { group: 'alarms', label: 'Alarms', icon: 'siren' },
  { group: 'on', label: 'On', icon: 'lightbulb' },
  { group: 'media', label: 'Playing', icon: 'music' },
  { group: 'timers', label: 'Timers', icon: 'timer' },
  { group: 'open', label: 'Open', icon: 'door-open' },
  { group: 'unlocked', label: 'Unlocked', icon: 'lock-open' },
  { group: 'problems', label: 'Problems', icon: 'circle-x' },
  { group: 'battery', label: 'Low battery', icon: 'battery' },
  { group: 'updates', label: 'Updates', icon: 'refresh-cw' },
  { group: 'offline', label: 'Offline', icon: 'triangle-alert' },
];

// The line above the tiles: how many of each kind, and a way to switch off lights and fans. With
// nothing on the page it says so, in place of the tiles.
function syncRightNowSummary(container, showing) {
  let summary = document.getElementById('right-now-summary');
  if (!showing) {
    summary?.remove();
    container.classList.remove('right-now-page');
    return;
  }
  container.classList.add('right-now-page');
  if (!summary) {
    summary = document.createElement('div');
    summary.id = 'right-now-summary';
    summary.className = 'right-now-summary';
    container.before(summary);
  }
  const groups = rightNowPage?.groups || {};
  const total = rightNowPage?.entityIds?.length || 0;
  const signature = JSON.stringify([
    getLocaleState().activeLocale,
    getFormatLocale(),
    RIGHT_NOW_SUMMARY_GROUPS.map(({ group }) => groups[group]?.length || 0),
  ]);
  if (summary.dataset.signature === signature) {
    // The same On count can now be two fans in place of two lights.
    if (total) syncRightNowTurnOffButton(summary);
    return;
  }
  summary.dataset.signature = signature;
  summary.classList.toggle('is-empty', total === 0);

  if (total === 0) {
    const icon = document.createElement('span');
    icon.className = 'right-now-empty-icon';
    icon.setAttribute('aria-hidden', 'true');
    setLineIconContent(icon, 'circle-check');
    const title = document.createElement('p');
    title.className = 'right-now-empty-title';
    title.textContent = t('Nothing needs you right now');
    const message = document.createElement('p');
    message.className = 'right-now-empty-message';
    message.textContent = t(
      'Smoke and leak alarms, lights left on, open doors and windows, running timers, device problems, low batteries and offline devices show up here.'
    );
    summary.replaceChildren(icon, title, message);
    return;
  }

  const chips = document.createElement('ul');
  chips.className = 'right-now-chips';
  chips.setAttribute('aria-label', t('Right now'));
  RIGHT_NOW_SUMMARY_GROUPS.forEach(({ group, label, icon }) => {
    const count = groups[group]?.length || 0;
    if (!count) return;
    const chip = document.createElement('li');
    chip.className = 'right-now-chip';
    chip.dataset.group = group;
    const glyph = document.createElement('span');
    glyph.className = 'right-now-chip-icon';
    glyph.setAttribute('aria-hidden', 'true');
    setLineIconContent(glyph, icon);
    const value = document.createElement('span');
    value.className = 'right-now-chip-count';
    value.textContent = formatNumber(count);
    const text = document.createElement('span');
    text.className = 'right-now-chip-label';
    text.textContent = t(label);
    chip.append(glyph, value, text);
    chips.appendChild(chip);
  });
  const previousChips = summary.querySelector('.right-now-chips');
  if (previousChips) previousChips.replaceWith(chips);
  else summary.replaceChildren(chips);
  syncRightNowTurnOffButton(summary);
}

// The pages a tile's menu offers to move it to: every page of the person's own but the one it is
// on. None for a tile that is on no page (the Right now page's, a primary card's).
function getTileMovePages(tile) {
  const config = ensureQuickAccessConfig();
  if (!tile?.closest?.('#quick-controls') || isRightNowPageShowing(config)) return [];
  const from = getActiveQuickAccessTab(config);
  if (!from?.entityIds.includes(tile.dataset.entityId)) return [];
  return config.customTabs
    .filter((tab) => tab.id !== from.id)
    .map((tab) => ({ id: tab.id, name: tab.name }));
}

export {
  rightNowShownIds,
  rightNowPage,
  rightNowAlarmCount,
  isRightNowPageShowing,
  invalidateRightNowRegistry,
  hideEntityFromRightNow,
  getRightNowEntityIds,
  refreshRightNowPage,
  updateRightNowAlarmVisibility,
  syncRightNowAlarmDot,
  showRightNowPage,
  leaveRightNowPage,
  syncRightNowTurnOffButton,
  syncRightNowSummary,
  getTileMovePages,
};
