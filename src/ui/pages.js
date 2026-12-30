/** Render page tabs, resolve dynamic page membership and persist tab ordering. */
import { MANUAL_PAGE_GRACE_MS, nextPage } from '../page-rules.js';
import state from '../state.js';
import {
  describeDynamicPageSource,
  isDynamicPage,
  resolveDynamicPageEntities,
} from '../dynamic-pages.js';
import websocket from '../websocket.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, getLocaleState, t } from '../i18n.js';
import { setLineIconContent } from '../entity-icons.js';
import { prefersReducedMotion, syncSlidingIndicator } from '../motion.js';
import { RIGHT_NOW_PAGE_ID, isRightNowPageEnabled } from '../right-now.js';
import { DEV_CLIMATE_DEMO_ENTITY_ID, isClimateDemoOverlayConfig } from '@dev-climate-demo';
import {
  addQuickAccessView,
  deleteQuickAccessView,
  getActiveQuickAccessTab,
  getQuickAccessStripOrder,
  getRightNowPageIndex,
  moveQuickAccessStripItem,
  moveQuickAccessView,
  normalizePageSource,
  renameQuickAccessView,
  RIGHT_NOW_STRIP_ID,
  setActiveQuickAccessView,
} from '../quick-access-tabs.js';
import {
  getQuickAccessTabOverflow,
  getQuickAccessTabRevealDelta,
  getQuickAccessTabWheelDelta,
} from '../quick-access-ui-helpers.js';
import { bindTabListKeyboard, getTextDirection } from '../tab-navigation.js';
import { duplicateQuickAccessView } from '../page-duplication.js';
import { normalizeComparisonGraphsConfig } from '../comparison-graphs.js';
import Sortable from 'sortablejs';
import { editState } from './edit-state.js';
import {
  pendingQuickAccessWrites,
  ensureQuickAccessConfig,
  setQuickAccessConfig,
} from './dashboard-config.js';
import {
  rightNowShownIds,
  rightNowPage,
  rightNowAlarmCount,
  isRightNowPageShowing,
  getRightNowEntityIds,
  updateRightNowAlarmVisibility,
  syncRightNowAlarmDot,
  showRightNowPage,
  leaveRightNowPage,
} from './right-now.js';
import {
  convertDynamicPageToManual,
  showEditPageSourceModal,
  showAddPageModal,
} from './callbacks.js';
import { announceQuickAccessChange, setChipIcon } from './navigation.js';

let pageSortableInstance = null; // The same for the page tabs, while reorganizing

let quickAccessViewIdCounter = 0;

function generateQuickAccessViewId() {
  quickAccessViewIdCounter += 1;
  const randomPart = Math.random().toString(36).slice(2, 8);
  return `view-${Date.now().toString(36)}-${quickAccessViewIdCounter}-${randomPart}`;
}

function formatDynamicPageSourceLabel(source) {
  const info = describeDynamicPageSource(source, {
    areas: state.AREAS,
    floors: state.FLOORS,
    labels: state.LABELS,
  });
  if (!info) return '';
  if (info.kind === 'floor') return t('Synced with floor: {{name}}', { name: info.name });
  if (info.kind === 'label') return t('Synced with label: {{name}}', { name: info.name });
  return t('Synced with area: {{name}}', { name: info.name });
}

function getResolvedQuickAccessTabEntityIds(tab, config = state.CONFIG) {
  if (!tab) return [];
  if (!isDynamicPage(tab)) return tab.entityIds || [];
  return resolveDynamicPageEntities(tab, {
    states: state.STATES,
    areas: state.AREAS,
    floors: state.FLOORS,
    labels: state.LABELS,
    entityRegistry: state.ENTITY_REGISTRY,
    deviceRegistry: state.DEVICE_REGISTRY,
    customEntityNames: config?.customEntityNames,
  });
}

function syncDynamicPageBanner(container, activeTab, showingRightNow, resolvedCount) {
  let banner = document.getElementById('dynamic-page-banner');
  if (showingRightNow || !isDynamicPage(activeTab)) {
    banner?.remove();
    container.classList.remove('dynamic-page');
    return;
  }
  container.classList.add('dynamic-page');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'dynamic-page-banner';
    banner.className = 'dynamic-page-banner';
    container.before(banner);
  }
  const sourceLabel = formatDynamicPageSourceLabel(activeTab.source);
  const isEmpty = resolvedCount === 0;
  const signature = JSON.stringify([
    getLocaleState?.().locale || '',
    activeTab.id,
    activeTab.source?.kind || '',
    activeTab.source?.id || '',
    sourceLabel,
    editState.isReorganizeMode,
    isEmpty,
  ]);
  if (banner.dataset.signature === signature) return;
  banner.dataset.signature = signature;
  banner.classList.toggle('is-empty', isEmpty);

  const headerRow = document.createElement('div');
  headerRow.className = 'dynamic-page-banner-row';

  const badge = document.createElement('span');
  badge.className = 'dynamic-page-badge';
  const badgeIcon = document.createElement('span');
  badgeIcon.className = 'dynamic-page-badge-icon';
  badgeIcon.setAttribute('aria-hidden', 'true');
  setLineIconContent(badgeIcon, 'refresh-cw');
  const badgeText = document.createElement('span');
  badgeText.className = 'dynamic-page-badge-text';
  badgeText.dir = 'auto';
  badgeText.textContent = sourceLabel;
  badge.append(badgeIcon, badgeText);
  headerRow.appendChild(badge);

  if (editState.isReorganizeMode) {
    const actions = document.createElement('div');
    actions.className = 'dynamic-page-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-sm dynamic-page-edit-btn';
    editBtn.textContent = t('Edit source');
    editBtn.addEventListener('click', () => showEditPageSourceModal(activeTab.id));

    const unlinkBtn = document.createElement('button');
    unlinkBtn.type = 'button';
    unlinkBtn.className = 'btn btn-secondary btn-sm dynamic-page-unlink-btn';
    unlinkBtn.textContent = t('Convert to manual');
    unlinkBtn.addEventListener('click', () => void convertDynamicPageToManual(activeTab.id));

    actions.append(editBtn, unlinkBtn);
    headerRow.appendChild(actions);
  }

  const children = [headerRow];
  if (isEmpty) {
    const emptyMessage = document.createElement('p');
    emptyMessage.className = 'dynamic-page-empty';
    emptyMessage.textContent = t('No matching entities found in Home Assistant.');
    children.push(emptyMessage);
  }
  banner.replaceChildren(...children);
}

function getActiveQuickAccessEntityIds() {
  const config = ensureQuickAccessConfig();
  // What the page drew; only a render works it out again (see getRightNowEntityIds).
  if (isRightNowPageShowing(config))
    return rightNowPage ? rightNowShownIds : getRightNowEntityIds();
  const entityIds = getResolvedQuickAccessTabEntityIds(getActiveQuickAccessTab(config), config);
  if (isClimateDemoOverlayConfig(config) && !entityIds.includes(DEV_CLIMATE_DEMO_ENTITY_ID)) {
    return [DEV_CLIMATE_DEMO_ENTITY_ID, ...entityIds];
  }
  return entityIds;
}

// Likely page names, offered as quick picks when adding a Quick Access page. The Starter offers the
// home's own rooms instead (starterQuickPicks).
const QUICK_ACCESS_PAGE_PRESETS = [
  'Living Room',
  'Bedroom',
  'Kitchen',
  'Office',
  'Bathroom',
  'Garage',
];

let manualPagePauseUntil = 0;

function applyPageRules() {
  const config = state.CONFIG;
  if (!config?.pageRules?.length || pendingQuickAccessWrites) return;
  const target = nextPage({
    rules: config.pageRules,
    states: state.STATES,
    pageIds: getQuickAccessPageStripIds(config),
    current: isRightNowPageShowing() ? RIGHT_NOW_PAGE_ID : config.activeTabId,
    now: Date.now(),
    pausedUntil: manualPagePauseUntil,
    blocked: editState.isReorganizeMode || dialogs.hasOpenDialog(),
  });
  if (target) void switchQuickAccessPage(target, { automatic: true });
}

async function switchQuickAccessPage(tabId, { automatic = false } = {}) {
  if (!automatic) manualPagePauseUntil = Date.now() + MANUAL_PAGE_GRACE_MS;
  if (tabId === RIGHT_NOW_PAGE_ID) return showRightNowPage();
  // Choosing the page already shown changes nothing to save and nobody to tell. From the Right now
  // page, the page that was last chosen is shown again, also without a save.
  if (tabId === state.CONFIG?.activeTabId) {
    return leaveRightNowPage() ? { success: true } : { success: true, unchanged: true };
  }
  leaveRightNowPage({ render: false });
  const nextConfig = setActiveQuickAccessView(state.CONFIG, tabId);
  const result = await setQuickAccessConfig(nextConfig);
  if (result?.success !== false) {
    window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
  }
  return result;
}

// --- Quick Access page tabs ---
// The pages sit in a strip inside the bar (#quick-access-tabs). The bar is the pill, or the
// editing row; the strip is what scrolls, so the bar keeps its shape and the Add page button
// beside it can never be scrolled out of reach.

function getQuickAccessTabScroller(tabBar) {
  let scroller = tabBar.querySelector(':scope > .quick-access-tab-scroll');
  if (scroller) return scroller;

  scroller = document.createElement('div');
  scroller.className = 'quick-access-tab-scroll';
  tabBar.appendChild(scroller);
  bindQuickAccessTabScroller(scroller);
  return scroller;
}

// Tells the stylesheet which edges have more pages beyond them, so it can fade them.
function updateQuickAccessTabOverflow(scroller) {
  const { left, right } = getQuickAccessTabOverflow({
    scrollLeft: scroller.scrollLeft,
    scrollWidth: scroller.scrollWidth,
    clientWidth: scroller.clientWidth,
    direction: getTextDirection(scroller),
  });
  const overflow = left && right ? 'both' : left ? 'left' : right ? 'right' : '';
  if (overflow) scroller.dataset.overflow = overflow;
  else delete scroller.dataset.overflow;
  if (rightNowAlarmCount) updateRightNowAlarmVisibility();
}

// Scrolls the strip so the active page is fully in view. The strip is scrolled itself, never with
// scrollIntoView, which would also move the panel around it. While the strip has no layout (the
// window is hidden) there is nothing to measure; its resize observer calls this again once it has.
function revealActiveQuickAccessTab(scroller) {
  const active = scroller.querySelector('.quick-access-tab.active');
  if (!active || !scroller.clientWidth) return;

  const view = scroller.getBoundingClientRect();
  const box = active.getBoundingClientRect();
  const delta = getQuickAccessTabRevealDelta({
    itemLeft: box.left - view.left,
    itemRight: box.right - view.left,
    viewWidth: scroller.clientWidth,
    direction: getTextDirection(scroller),
  });
  if (delta) {
    // The first reveal (the window just opened) jumps; later ones glide, like the pill does.
    const behavior =
      scroller.dataset.revealed === 'true' && !prefersReducedMotion() ? 'smooth' : 'auto';
    const left = scroller.scrollLeft + delta;
    if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ left, behavior });
    else scroller.scrollLeft = left;
  }
  scroller.dataset.revealed = 'true';
}

function bindQuickAccessTabScroller(scroller) {
  // The arrows move focus along the pages and choose the one reached (not while reorganizing,
  // when the pages are buttons in a group). The switch rebuilds the bar, which puts focus back on
  // the button for the same page.
  bindTabListKeyboard(scroller, '.quick-access-tab-link');
  scroller.addEventListener('keydown', handleQuickAccessPageMoveKeydown);
  scroller.addEventListener('scroll', () => updateQuickAccessTabOverflow(scroller), {
    passive: true,
  });
  // A plain wheel only turns vertically, so it scrolls the row sideways. At either end it lets
  // go, and the panel behind scrolls as usual.
  scroller.addEventListener(
    'wheel',
    (event) => {
      const direction = getTextDirection(scroller);
      const delta = getQuickAccessTabWheelDelta(event, scroller.clientWidth, direction);
      if (!delta) return;
      const { left, right } = getQuickAccessTabOverflow({
        scrollLeft: scroller.scrollLeft,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        direction,
      });
      if (delta > 0 ? !right : !left) return;
      event.preventDefault();
      scroller.scrollLeft += delta;
    },
    { passive: false }
  );
  if (typeof ResizeObserver === 'function') {
    // A resized window or a wider label can push the active page out of view, and a strip drawn
    // while the window was hidden gets its first layout here.
    new ResizeObserver(() => {
      revealActiveQuickAccessTab(scroller);
      updateQuickAccessTabOverflow(scroller);
    }).observe(scroller);
  }
}

// Reorganize mode without a mouse: Alt and Left or Right move the page whose tab (or one of its
// buttons) has focus one place along, as they move a tile. The rebuild gives focus back.
function handleQuickAccessPageMoveKeydown(event) {
  if (!editState.isReorganizeMode) return;
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  // In the field a page is renamed in, Option and an arrow move the caret a word on a Mac; the
  // field sits inside its tab, so without this the page moved and the rename ended.
  if (event.target?.matches?.('input, textarea, [contenteditable="true"]')) return;
  const tabId = event.target?.closest?.('.quick-access-tab')?.dataset.tab;
  const order = getQuickAccessPageStripIds(ensureQuickAccessConfig());
  const index = order.indexOf(tabId);
  if (index < 0) return;

  event.preventDefault();
  const forward =
    (event.key === 'ArrowRight') !== (getTextDirection(event.currentTarget) === 'rtl');
  moveQuickAccessPage(tabId, index + (forward ? 1 : -1));
}

// The ids along the page strip as drawn: the pages, with the Right now page at its place when it
// is on.
function getQuickAccessPageStripIds(config) {
  return isRightNowPageEnabled(config)
    ? getQuickAccessStripOrder(config).map((id) =>
        id === RIGHT_NOW_STRIP_ID ? RIGHT_NOW_PAGE_ID : id
      )
    : (config.customTabs || []).map((tab) => tab.id);
}

// Puts a page, or the Right now page, at another place along the page strip and says where it
// went. The page on screen stays the one on screen.
function moveQuickAccessPage(tabId, toIndex) {
  const config = ensureQuickAccessConfig();
  const nextConfig = isRightNowPageEnabled(config)
    ? moveQuickAccessStripItem(
        config,
        tabId === RIGHT_NOW_PAGE_ID ? RIGHT_NOW_STRIP_ID : tabId,
        toIndex
      )
    : moveQuickAccessView(config, tabId, toIndex);
  const before = getQuickAccessPageStripIds(config);
  const after = getQuickAccessPageStripIds(nextConfig);
  if (before.join('\n') === after.join('\n')) return null;
  const pending = setQuickAccessConfig(nextConfig);
  announceQuickAccessChange(
    t('Moved to position {{position}} of {{total}}', {
      position: formatNumber(after.indexOf(tabId) + 1),
      total: formatNumber(after.length),
    })
  );
  return pending;
}

// While reorganizing, the page tabs can be dragged along the strip. Sortable moves the tab on
// screen; the drop saves the order, and the rebuild that follows draws the pages as saved.
function syncQuickAccessPageSorting(scroller, reorganizing) {
  if (!reorganizing) {
    pageSortableInstance?.destroy();
    pageSortableInstance = null;
    return;
  }
  if (pageSortableInstance && pageSortableInstance.el === scroller) return;
  pageSortableInstance?.destroy();
  pageSortableInstance = Sortable.create(scroller, {
    animation: 150,
    direction: 'horizontal',
    draggable: '.quick-access-tab',
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    dragClass: 'sortable-drag',
    // The edit buttons and the rename field do their own work.
    filter: '.qa-tab-btn, .qa-tab-rename-input',
    preventOnFilter: false,
    onEnd: (event) => {
      const tabId = event.item?.dataset.tab;
      if (!tabId || event.oldDraggableIndex === event.newDraggableIndex) return;
      moveQuickAccessPage(tabId, event.newDraggableIndex);
    },
  });
}

// The buttons the bar rebuilds. Which one has focus is remembered so the rebuild can give it back
// to its twin; the rename field is not among them, as it ends by handing focus back itself.
const QUICK_ACCESS_TAB_CONTROLS = [
  'quick-access-tab-link',
  'qa-tab-rename',
  'qa-tab-sync',
  'qa-tab-duplicate',
  'qa-tab-delete',
];

function getFocusedQuickAccessTabControl(scroller) {
  const focused = document.activeElement;
  const tab = focused && scroller.contains(focused) ? focused.closest('.quick-access-tab') : null;
  if (!tab) return null;
  return {
    tabId: tab.dataset.tab,
    className: QUICK_ACCESS_TAB_CONTROLS.find((name) => focused.classList.contains(name)),
  };
}

function restoreQuickAccessTabFocus(scroller, control) {
  if (!control?.className) return;
  const tab = [...scroller.querySelectorAll('.quick-access-tab')].find(
    (element) => element.dataset.tab === control.tabId
  );
  const target =
    tab?.querySelector(`.${control.className}`) || tab?.querySelector('.quick-access-tab-link');
  target?.focus({ preventScroll: true });
}

// Leave room for the page name, its three edit buttons, both fades and the two header gaps.
// A synced page has another button and a sync icon. Reserve those throughout reorganizing
// so the actions stay in place when switching pages.
function fitQuickAccessActionLabels(header) {
  const toolbar = header?.querySelector('.section-buttons');
  const addButton = header?.querySelector('.qa-tab-add');
  if (!toolbar || !addButton) return;

  toolbar.classList.remove('icons-only');
  const remaining = header.clientWidth - addButton.offsetWidth - toolbar.offsetWidth;
  const hasSyncControls =
    editState.isReorganizeMode && state.CONFIG?.customTabs?.some(isDynamicPage);
  toolbar.classList.toggle('icons-only', remaining < (hasSyncControls ? 224 : 184));
}

// Add page stays beside the scrolling strip in and out of reorganize mode. Keeping one button
// between renders preserves focus.
function syncQuickAccessAddPageButton(tabBar) {
  let addBtn = tabBar.nextElementSibling?.classList.contains('qa-tab-add')
    ? tabBar.nextElementSibling
    : null;

  if (!addBtn) {
    addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'qa-tab-add';
    setLineIconContent(addBtn, 'file-plus');
    addBtn.appendChild(document.createElement('span'));
    addBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      // A home whose one page is still empty has its first page to make: the Starter fills that
      // page, as the empty dashboard's own button does, where a page added beside it would leave
      // the empty one in front. While reorganizing, Add page adds a page and no more. Nor without
      // a connection: the Starter waits for Home Assistant before it lets anything be saved, and
      // the empty dashboard offers it only once connected.
      const pages = state.CONFIG?.customTabs || [];
      const firstPageToMake =
        !editState.isReorganizeMode &&
        pages.length === 1 &&
        !pages[0].entityIds?.length &&
        !!websocket.isConnected?.();
      showAddPageModal({ starter: firstPageToMake });
    });
    tabBar.after(addBtn);
    // The strip itself resizes when the labels go away. Watch the header and Add page, whose
    // widths don't depend on that decision.
    if (typeof ResizeObserver === 'function') {
      const header = tabBar.parentElement;
      const observer = new ResizeObserver(() => fitQuickAccessActionLabels(header));
      observer.observe(header);
      observer.observe(addBtn);
    }
  }
  addBtn.title = t('Add page');
  addBtn.setAttribute('aria-label', t('Add page'));
  addBtn.querySelector('span').textContent = t('Add page');
}

function renderQuickAccessTabs(config = ensureQuickAccessConfig()) {
  const tabBar = document.getElementById('quick-access-tabs');
  if (!tabBar) return;
  const scroller = getQuickAccessTabScroller(tabBar);

  const tabs = config.customTabs || [];
  const reorganizing = editState.isReorganizeMode;
  const focusedControl = getFocusedQuickAccessTabControl(scroller);
  const scrollLeft = scroller.scrollLeft;

  // Clear everything but the sliding pill: the bar is rebuilt on every switch (often twice, once
  // for the optimistic update and once for the saved config), and replacing the pill would cut
  // its slide short.
  [...scroller.children].forEach((child) => {
    if (!child.classList.contains('sliding-indicator')) child.remove();
  });
  tabBar.classList.toggle('reorganize', reorganizing);
  syncQuickAccessPageSorting(scroller, reorganizing);

  // In normal mode, only surface tabs once there is more than one page, or the Right now page
  // beside the one. In reorganize mode, always show the bar so pages can be renamed and moved; the
  // Right now page is among them there too, to be moved like a page. Add page is beside the bar
  // either way.
  const withRightNow = isRightNowPageEnabled(config);
  const rightNowShowing = isRightNowPageShowing(config);
  const shouldShow = reorganizing || tabs.length > 1 || withRightNow;
  tabBar.classList.toggle('hidden', !shouldShow);
  syncQuickAccessAddPageButton(tabBar);

  // The pages are tabs for the grid below only outside reorganize mode. While reorganizing the
  // bar also holds the rename, duplicate and delete buttons, which a tab list may not contain.
  const asTabs = shouldShow && !reorganizing;
  scroller.setAttribute('role', asTabs ? 'tablist' : 'group');
  scroller.setAttribute('aria-label', t('Quick Access views'));
  const panel = document.getElementById('quick-controls');
  if (asTabs) {
    // Named for the active tab, below.
    panel?.setAttribute('role', 'tabpanel');
  } else {
    panel?.removeAttribute('role');
    panel?.removeAttribute('aria-labelledby');
  }

  if (!shouldShow) {
    syncRightNowAlarmDot();
    syncSlidingIndicator(scroller, null);
    updateQuickAccessTabOverflow(scroller);
    return;
  }

  // A tab list has one tab stop and the arrow keys reach the rest: the active page, or the first.
  // While reorganizing the pages are plain buttons beside their own edit buttons, and every one
  // of them can be tabbed to.
  const stopId = rightNowShowing
    ? RIGHT_NOW_PAGE_ID
    : tabs.some((tab) => tab.id === config.activeTabId)
      ? config.activeTabId
      : tabs[0]?.id;

  const rightNowIndex = withRightNow ? getRightNowPageIndex(config) : -1;
  tabs.forEach((tab, index) => {
    if (index === rightNowIndex) {
      scroller.appendChild(createRightNowTab({ active: rightNowShowing, stopId, panel, asTabs }));
    }
    const isActive = tab.id === config.activeTabId && !rightNowShowing;
    const isSynced = isDynamicPage(tab);
    const syncLabel = isSynced ? formatDynamicPageSourceLabel(tab.source) : '';

    const tabEl = document.createElement('div');
    tabEl.className = 'quick-access-tab';
    tabEl.classList.toggle('active', isActive);
    tabEl.classList.toggle('is-dynamic', isSynced);
    tabEl.dataset.tab = tab.id;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tab-link quick-access-tab-link';
    button.classList.toggle('active', isActive);
    button.id = `quick-access-tab-${index}`;
    button.dataset.tab = tab.id;
    button.tabIndex = !asTabs || tab.id === stopId ? 0 : -1;
    if (isSynced) {
      const syncIcon = document.createElement('span');
      syncIcon.className = 'quick-access-tab-sync-icon';
      syncIcon.setAttribute('aria-hidden', 'true');
      setLineIconContent(syncIcon, 'refresh-cw');
      button.appendChild(syncIcon);
    }
    const label = document.createElement('span');
    label.className = 'quick-access-tab-label';
    // A name is in whatever script the person typed, which need not be the interface's: it is
    // aligned and cut short from its own start.
    label.dir = 'auto';
    label.textContent = tab.name;
    button.appendChild(label);
    if (asTabs) {
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
      button.setAttribute('aria-controls', 'quick-controls');
      if (isActive) panel?.setAttribute('aria-labelledby', button.id);
    } else if (isActive) {
      button.setAttribute('aria-current', 'page');
    }
    // A long name is cut short with an ellipsis; the tooltip has all of it.
    const baseTitle = syncLabel ? `${tab.name}\n${syncLabel}` : tab.name;
    button.title = reorganizing
      ? `${baseTitle}\n${t('Double-click to rename')}\n${t('Drag to move')}`
      : baseTitle;
    button.addEventListener('click', () => switchQuickAccessPage(tab.id));

    if (reorganizing) {
      button.addEventListener('dblclick', (event) => {
        event.preventDefault();
        event.stopPropagation();
        beginInlineTabRename(tab.id, button);
      });
    }

    tabEl.appendChild(button);

    if (reorganizing && isActive) {
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'qa-tab-btn qa-tab-rename';
      renameBtn.title = t('Rename page');
      renameBtn.setAttribute('aria-label', t('Rename page'));
      setChipIcon(renameBtn, 'pencil', 12);
      renameBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        beginInlineTabRename(tab.id, button);
      });
      tabEl.appendChild(renameBtn);

      if (isSynced) {
        const syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.className = 'qa-tab-btn qa-tab-sync';
        syncBtn.title = t('Edit page sync');
        syncBtn.setAttribute('aria-label', t('Edit page sync'));
        setChipIcon(syncBtn, 'refresh-cw', 12);
        syncBtn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          showEditPageSourceModal(tab.id);
        });
        tabEl.appendChild(syncBtn);
      }

      const duplicateBtn = document.createElement('button');
      duplicateBtn.type = 'button';
      duplicateBtn.className = 'qa-tab-btn qa-tab-duplicate';
      duplicateBtn.title = t('Duplicate page');
      duplicateBtn.setAttribute('aria-label', t('Duplicate page'));
      setChipIcon(duplicateBtn, 'copy', 12);
      duplicateBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void duplicateQuickAccessPage(tab.id);
      });
      tabEl.appendChild(duplicateBtn);

      if (tabs.length > 1) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'qa-tab-btn qa-tab-delete';
        deleteBtn.title = t('Delete page');
        deleteBtn.setAttribute('aria-label', t('Delete page'));
        setChipIcon(deleteBtn, 'x', 12);
        deleteBtn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          deleteQuickAccessPage(tab.id);
        });
        tabEl.appendChild(deleteBtn);
      }
    }

    scroller.appendChild(tabEl);
  });

  if (rightNowIndex === tabs.length) {
    scroller.appendChild(createRightNowTab({ active: rightNowShowing, stopId, panel, asTabs }));
  }
  syncRightNowAlarmDot();

  // A rebuild must not move a strip the person has scrolled; only the active page's visibility
  // may (below).
  scroller.scrollLeft = scrollLeft;

  // A pill slides between pages; reorganize mode keeps its own editing highlight.
  syncSlidingIndicator(
    scroller,
    reorganizing ? null : scroller.querySelector('.quick-access-tab-link.active')
  );
  restoreQuickAccessTabFocus(scroller, focusedControl);
  revealActiveQuickAccessTab(scroller);
  updateQuickAccessTabOverflow(scroller);
}

// The Right now page's tab, at its place among the person's own pages. It is marked with an icon,
// as it is not a page they made and cannot be renamed, duplicated or deleted. While reorganizing
// it can only be moved: its tiles are not the person's to arrange, so it does not open.
function createRightNowTab({ active, stopId, panel, asTabs = true }) {
  const tabEl = document.createElement('div');
  tabEl.className = 'quick-access-tab right-now-tab';
  tabEl.classList.toggle('active', active);
  tabEl.dataset.tab = RIGHT_NOW_PAGE_ID;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tab-link quick-access-tab-link right-now-tab-link';
  button.classList.toggle('active', active);
  button.id = 'quick-access-tab-right-now';
  button.dataset.tab = RIGHT_NOW_PAGE_ID;
  button.tabIndex = !asTabs || stopId === RIGHT_NOW_PAGE_ID ? 0 : -1;
  const icon = document.createElement('span');
  icon.className = 'right-now-tab-icon';
  icon.setAttribute('aria-hidden', 'true');
  setLineIconContent(icon, 'activity');
  const label = document.createElement('span');
  label.className = 'quick-access-tab-label';
  label.textContent = t('Right now');
  button.append(icon, label);
  if (!asTabs) {
    button.title = `${t('Right now')}\n${t('Drag to move')}`;
    button.setAttribute('aria-disabled', 'true');
    tabEl.appendChild(button);
    return tabEl;
  }
  button.title = t('What is on, open or needs attention right now');
  button.setAttribute('role', 'tab');
  button.setAttribute('aria-selected', active ? 'true' : 'false');
  button.setAttribute('aria-controls', 'quick-controls');
  if (active) panel?.setAttribute('aria-labelledby', button.id);
  button.addEventListener('click', () => switchQuickAccessPage(RIGHT_NOW_PAGE_ID));
  tabEl.appendChild(button);
  return tabEl;
}

function beginInlineTabRename(tabId, buttonEl) {
  if (!buttonEl || buttonEl.dataset.renaming === 'true') return;
  const currentName =
    buttonEl.querySelector('.quick-access-tab-label')?.textContent || buttonEl.textContent || '';
  buttonEl.dataset.renaming = 'true';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'qa-tab-rename-input';
  input.dir = 'auto';
  input.value = currentName;
  input.maxLength = 40;
  input.setAttribute('aria-label', t('Rename page'));

  buttonEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  // Enter and Escape hand focus back to the page's tab; leaving the field by clicking or tabbing
  // away keeps focus wherever the person went.
  const finish = (save, restoreFocus = false) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    if (save && value && value !== currentName) {
      const nextConfig = renameQuickAccessView(state.CONFIG, tabId, value);
      void setQuickAccessConfig(nextConfig).then((result) => {
        if (result.success) {
          dialogs.showToast(t('Page renamed'), 'success', 1600);
        }
      });
    } else {
      // Re-render to restore the tab label (revert or no-op change).
      renderQuickAccessTabs();
    }
    if (restoreFocus) {
      [...document.querySelectorAll('#quick-access-tabs .quick-access-tab-link')]
        .find((tab) => tab.dataset.tab === tabId)
        ?.focus({ preventScroll: true });
    }
  };

  input.addEventListener('keydown', (event) => {
    // The Enter that commits an input method's candidate is not the end of the rename.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      finish(true, true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation(); // do not exit reorganize mode mid-edit
      finish(false, true);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (event) => event.stopPropagation());
  input.addEventListener('dblclick', (event) => event.stopPropagation());
}

async function duplicateQuickAccessPage(tabId) {
  if (pendingQuickAccessWrites) {
    dialogs.showToast(t('Wait for the current dashboard save to finish.'), 'info', 1600);
    return;
  }
  const config = ensureQuickAccessConfig();
  if (!config.customTabs.some((tab) => tab.id === tabId)) return;
  const pending = setQuickAccessConfig(duplicateQuickAccessView(config, tabId));
  focusActiveQuickAccessPage();
  const result = await pending;
  if (result.success) {
    dialogs.showToast(t('Page duplicated'), 'success', 1600);
    window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
  }
  // Keep focus on the authoritative page after saving or rolling back a failed save.
  renderQuickAccessTabs();
  focusActiveQuickAccessPage();
}

async function deleteQuickAccessPage(tabId) {
  const config = ensureQuickAccessConfig();
  if ((config.customTabs || []).length <= 1) return;
  const tab = config.customTabs.find((view) => view.id === tabId);
  if (!tab) return;

  const confirmed = await dialogs.showConfirm(
    t('Delete page'),
    // The page itself goes, with its tiles; the entities are still in Home Assistant, and on any other
    // page that shows them.
    t('Delete “{{name}}” and its tiles?', { name: tab.name }),
    { confirmText: t('Delete'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;

  const previousActiveTabId = state.CONFIG?.activeTabId;
  // A graph only the deleted page showed (a duplicated page's copy) goes with it; Undo restores
  // both from the saved layout.
  const nextConfig = normalizeComparisonGraphsConfig(deleteQuickAccessView(state.CONFIG, tabId));
  const pending = setQuickAccessConfig(nextConfig);
  // The deleted page's tab took the focused button with it.
  focusActiveQuickAccessPage();
  const result = await pending;
  if (result.success) {
    dialogs.showToast(t('Page deleted'), 'info', 1600);
    if (state.CONFIG?.activeTabId !== previousActiveTabId) {
      window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
    }
  }
}

// After the control that changed the pages is gone (a deleted tab, a closed starter), keep
// keyboard focus on the page now on screen: its tab when the tab bar shows, else its first tile.
function focusActiveQuickAccessPage() {
  setTimeout(() => {
    const active = document.activeElement;
    // Focus still in a dialog that is animating out (the delete confirmation) is about to drop.
    if (active && active !== document.body && !active.closest('.modal-closing')) return;
    const target =
      document.querySelector('#quick-access-tabs:not(.hidden) .quick-access-tab-link.active') ||
      document.querySelector(
        '#quick-controls button:not([disabled]), #quick-controls [tabindex]:not([tabindex="-1"])'
      );
    target?.focus();
  }, 0);
}

// One page, or several at once (the Starter makes one for each room ticked), in one save: one
// step for Undo, and no half-made set of pages if a save in the middle fails. The first of them
// is the page left showing.
function createQuickAccessPages(pages, { fillEmptyPage = false } = {}) {
  // First-run setup starts from the empty default page; fill that page rather than leaving it
  // empty beside the new one, still inviting the user to set up a page.
  const activePage = fillEmptyPage ? getActiveQuickAccessTab(state.CONFIG) : null;
  const fillsActivePage = !!activePage && !activePage.entityIds.length;
  // Filling the home's only page makes its first page, which to the person is a page added. An
  // empty page beside others is one they made and named: that one is updated.
  const fillsOnePageOfMany = fillsActivePage && (state.CONFIG.customTabs?.length ?? 0) > 1;
  let nextConfig = state.CONFIG;
  let firstPageId = null;
  pages.forEach(({ name, entityIds, source }, index) => {
    const fills = index === 0 && fillsActivePage;
    const normalizedSource = normalizePageSource(source);
    nextConfig = fills
      ? renameQuickAccessView(nextConfig, activePage.id, name)
      : addQuickAccessView(nextConfig, name, {
          idFactory: generateQuickAccessViewId,
          ...(normalizedSource ? { source: normalizedSource } : {}),
        });
    const pageId = fills ? activePage.id : nextConfig.activeTabId;
    const targetTab = nextConfig.customTabs.find((tab) => tab.id === pageId);
    targetTab.entityIds = entityIds;
    if (normalizedSource) targetTab.source = normalizedSource;
    else delete targetTab.source;
    firstPageId ??= pageId;
  });
  nextConfig.activeTabId = firstPageId;
  return setQuickAccessConfig(nextConfig).then((result) => {
    if (result.success) {
      let message = fillsOnePageOfMany ? t('Page updated') : t('Page added');
      if (pages.length > 1) {
        message = t('{{count}} pages added', { count: formatNumber(pages.length) });
      }
      dialogs.showToast(message, 'success', 1600);
      // Adding a page switches to it; filling the empty active page keeps the same page. Made
      // from the Right now page (Add page is offered there too), the page that was filled is
      // still the one to look at.
      if (fillsActivePage) leaveRightNowPage();
      else window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
    }
    return result;
  });
}

export {
  getResolvedQuickAccessTabEntityIds,
  syncDynamicPageBanner,
  getActiveQuickAccessEntityIds,
  QUICK_ACCESS_PAGE_PRESETS,
  applyPageRules,
  switchQuickAccessPage,
  getQuickAccessPageStripIds,
  fitQuickAccessActionLabels,
  renderQuickAccessTabs,
  focusActiveQuickAccessPage,
  createQuickAccessPages,
};
