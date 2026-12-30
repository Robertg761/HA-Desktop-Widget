/** Coordinate drag, keyboard moves and tile actions in Reorganize mode. */
import state from '../state.js';
import { syncQuickAdjust } from '../quick-adjust.js';
import { isDynamicPage } from '../dynamic-pages.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, t, translateDocument } from '../i18n.js';
import { createLineIcon, lineIconMarkup } from '../entity-icons.js';
import { isLeaving } from '../motion.js';
import accelerators from '../accelerators.cjs';
import {
  getActiveQuickAccessTab,
  moveTileToQuickAccessView,
  removeEntityFromQuickAccessView,
  reorderQuickAccessView,
} from '../quick-access-tabs.js';
import {
  getNextQuickAccessFocusIndex,
  getNextQuickAccessFocusIndexByLayout,
} from '../quick-access-ui-helpers.js';
import { isComparisonGraphId, removeComparisonGraph } from '../comparison-graphs.js';
import Sortable from 'sortablejs';
import { editState } from './edit-state.js';
import { clearAllPressTimers, shouldBlockInteraction } from './entities.js';
import {
  showConfigPersistenceError,
  ensureQuickAccessConfig,
  setQuickAccessConfig,
} from './dashboard-config.js';
import { isRightNowPageShowing, leaveRightNowPage } from './right-now.js';
import {
  syncDynamicPageBanner,
  getActiveQuickAccessEntityIds,
  fitQuickAccessActionLabels,
  renderQuickAccessTabs,
} from './pages.js';
import {
  isDevelopmentClimateOverlayEntity,
  announceQuickAccessChange,
  setChipIcon,
} from './navigation.js';
import { closeAddPageModal } from './page-editor.js';
import { showRenameModal } from './tile-editor.js';
import {
  isEntityDesktopPinned,
  getDesktopPinSupportProfile,
  getDesktopPinSupportInfo,
} from './tile-options.js';
import { getDesktopPinUnsupportedMessage } from './desktop-pins.js';
import { renderQuickControls } from './callbacks.js';
import { applyQuickAccessDeviceActions, updateExistingUnavailableControl } from './tiles.js';
import { openEntityControls } from './actions.js';

// Set when a drag in the current reorganize session actually changed a page's order.
let quickAccessOrderChanged = false;

let sortableInstance = null; // SortableJS instance for reorganize mode

let quickAccessRovingIndex = 0;

function getQuickAccessTiles() {
  const container = document.getElementById('quick-controls');
  if (!container) return [];
  return Array.from(container.querySelectorAll('.control-item[data-entity-id]')).filter(
    (tile) => !isLeaving(tile) && !tile.inert
  );
}

function getQuickAccessGridColumnCount(container) {
  if (!container || typeof window?.getComputedStyle !== 'function') return 1;
  const columns = window.getComputedStyle(container).gridTemplateColumns || '';
  const count = columns.split(' ').filter(Boolean).length;
  return count > 0 ? count : 1;
}

// Only one tile is in the tab order. Reorganize replaces its device action with Move, while
// Pin, Edit and Remove stay separate stops, just as Controls is outside Reorganize.
function getQuickAccessFocusTarget(tile) {
  return (
    tile.querySelector(
      editState.isReorganizeMode ? '.tile-reorder-button' : '.tile-primary-button'
    ) || tile
  );
}

function syncQuickAccessRovingTabIndex(preferredTile = null) {
  const visibleTiles = getQuickAccessTiles();
  if (!visibleTiles.length) {
    quickAccessRovingIndex = 0;
    return;
  }

  const preferredIndex = preferredTile ? visibleTiles.indexOf(preferredTile) : -1;
  if (preferredIndex >= 0) {
    quickAccessRovingIndex = preferredIndex;
  } else {
    quickAccessRovingIndex = Math.min(Math.max(quickAccessRovingIndex, 0), visibleTiles.length - 1);
  }

  visibleTiles.forEach((tile, index) => {
    const target = getQuickAccessFocusTarget(tile);
    if (target !== tile) tile.removeAttribute('tabindex');
    target.setAttribute('tabindex', index === quickAccessRovingIndex ? '0' : '-1');
  });
}

function focusQuickAccessTile(tile, control = getQuickAccessFocusTarget(tile)) {
  syncQuickAccessRovingTabIndex(tile);
  control.focus();
}

function tileControlSelector(control) {
  return [
    '.rename-btn',
    '.remove-btn',
    '.desktop-pin-quick-toggle',
    '.tile-reorder-button',
    '.tile-details-button',
    '.tile-adjust',
    '.tile-primary-button',
  ].find((selector) => control.matches(selector));
}

// Puts a tile where another is, the other making way, and saves the order like a drag does.
function moveQuickAccessTile(tile, target, control) {
  const tiles = getQuickAccessTiles();
  const index = tiles.indexOf(tile);
  const targetIndex = tiles.indexOf(target);
  if (index < 0 || targetIndex < 0 || index === targetIndex) return;

  setPickedUpTile(null);
  tile.parentElement.insertBefore(tile, targetIndex > index ? target.nextSibling : target);
  saveQuickAccessOrder(tile);
  // Moving the node drops its focus. Keep the same button under the keyboard at its new place.
  focusQuickAccessTile(tile, control);
  announceQuickAccessChange(
    t('Moved to position {{position}} of {{total}}', {
      position: formatNumber(targetIndex + 1),
      total: formatNumber(tiles.length),
    })
  );
}

// Reorganize mode without a mouse: Alt and an arrow key move the tile that has focus (or one of its
// buttons) to where its neighbour in that direction is.
function handleQuickAccessReorderKeydown(event) {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const tile = event.target?.closest?.('#quick-controls .control-item[data-entity-id]');
  if (!tile) return;

  event.preventDefault();
  const tiles = getQuickAccessTiles();
  const index = tiles.indexOf(tile);
  let targetIndex = getNextQuickAccessFocusIndexByLayout(
    tiles.map((item) => item.getBoundingClientRect()),
    index,
    event.key
  );
  if (targetIndex < 0) {
    // Nothing is laid out to go by: a step is a place in the order.
    targetIndex = getNextQuickAccessFocusIndex(
      index,
      tiles.length,
      event.key,
      1,
      window.getComputedStyle(tile.parentElement).direction || document.documentElement.dir
    );
  }
  moveQuickAccessTile(tile, tiles[targetIndex], event.target);
}

// --- Moving a tile to another page ---

// Moves a tile on the page on screen to the end of another page. The page on screen stays (the
// person may be clearing several tiles off it), and a short note says where the tile went.
function moveQuickAccessTileToPage(entityId, pageId) {
  const config = ensureQuickAccessConfig();
  if (isRightNowPageShowing(config)) return Promise.resolve(null);
  const from = getActiveQuickAccessTab(config);
  const to = config.customTabs.find((tab) => tab.id === pageId);
  const nextConfig = moveTileToQuickAccessView(config, entityId, from?.id, pageId);
  if (!to || JSON.stringify(nextConfig.customTabs) === JSON.stringify(config.customTabs)) {
    return Promise.resolve(null);
  }
  return setQuickAccessConfig(nextConfig).then((result) => {
    if (result.success)
      dialogs.showToast(t('Moved to {{page}}', { page: to.name }), 'success', 1600);
    return result;
  });
}

// While a tile is dragged, the tab of another of the person's pages under the pointer is where it
// goes if dropped there. Native drags report the pointer with dragover; touch and pen drags, which
// Sortable draws itself, with pointer and touch moves.
let tileDropPageTab = null;

const TILE_DROP_EVENTS = ['dragover', 'drop', 'dragleave', 'pointermove', 'touchmove'];

function findTileDropPageTab(point) {
  if (!point || typeof document.elementFromPoint !== 'function') return null;
  const tab = document
    .elementFromPoint(point.x, point.y)
    ?.closest?.('#quick-access-tabs .quick-access-tab');
  const config = ensureQuickAccessConfig();
  const pageId = tab?.dataset.tab;
  if (!pageId || pageId === config.activeTabId) return null;
  return config.customTabs.some((page) => page.id === pageId) ? tab : null;
}

function getEventPoint(event) {
  const source = event?.touches?.[0] || event?.changedTouches?.[0] || event;
  return Number.isFinite(source?.clientX) && Number.isFinite(source?.clientY)
    ? { x: source.clientX, y: source.clientY }
    : null;
}

function setTileDropPageTab(tab) {
  if (tileDropPageTab === tab) return;
  tileDropPageTab?.classList.remove('tile-drop-target');
  tileDropPageTab = tab;
  tab?.classList.add('tile-drop-target');
}

function trackTileDropTarget(event) {
  // Leaving the window drops nothing on a tab.
  if (event.type === 'dragleave') {
    if (!event.relatedTarget) setTileDropPageTab(null);
    return;
  }
  if (event.type !== 'drop') setTileDropPageTab(findTileDropPageTab(getEventPoint(event)));
  // Over a tab the drop is allowed (no "not here" cursor), and the browser does nothing of its own
  // with what was dropped.
  if (tileDropPageTab && (event.type === 'dragover' || event.type === 'drop')) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  }
}

function startTileDropTracking() {
  setTileDropPageTab(null);
  TILE_DROP_EVENTS.forEach((name) =>
    document.addEventListener(name, trackTileDropTarget, { capture: true, passive: false })
  );
}

// Ends the tracking and returns the page the tile was dropped on, if any.
function stopTileDropTracking(endEvent) {
  TILE_DROP_EVENTS.forEach((name) =>
    document.removeEventListener(name, trackTileDropTarget, { capture: true })
  );
  // A touch drag's last move can be its end.
  const tab = tileDropPageTab || findTileDropPageTab(getEventPoint(endEvent));
  setTileDropPageTab(null);
  return tab?.dataset.tab || null;
}

// Reorganize mode without dragging: select a tile, then the tile that should take its place. The
// selection ends with the move, with Escape, or with leaving reorganize mode.
let pickedUpTile = null;

let lastQuickAccessDragEnd = 0;

function syncQuickAccessMoveState(move) {
  const tile = move.parentElement;
  const name = tile.getAttribute('aria-label');
  const destination = pickedUpTile && pickedUpTile !== tile;
  move.title = destination
    ? t('Move {{name}} to the position of {{target}}', {
        name: pickedUpTile.getAttribute('aria-label'),
        target: name,
      })
    : t('Move {{name}}', { name });
  move.setAttribute('aria-label', move.title);
  if (destination) move.removeAttribute('aria-pressed');
  else move.setAttribute('aria-pressed', String(tile === pickedUpTile));
  tile.classList.toggle('reorder-picked', tile === pickedUpTile);
}

function syncQuickAccessMoveTargets() {
  document
    .querySelectorAll('#quick-controls .tile-reorder-button')
    .forEach(syncQuickAccessMoveState);
}

function setPickedUpTile(tile) {
  if (tile === pickedUpTile) return;
  pickedUpTile?.classList.remove('reorder-picked');
  pickedUpTile = tile;
  syncQuickAccessMoveTargets();
}

function cancelQuickAccessMove() {
  const tile = pickedUpTile;
  setPickedUpTile(null);
  focusQuickAccessTile(tile);
  announceQuickAccessChange(t('Move canceled'));
}

function handleQuickAccessReorderClick(event) {
  if (!editState.isReorganizeMode) return;
  // A drag that ends over a tile can still be followed by a click.
  if (Date.now() - lastQuickAccessDragEnd < 400) return;
  const tile = event.target?.closest?.('#quick-controls .control-item[data-entity-id]');
  // Pin, Edit and Remove do their own work. A click on the tile or its Move button is the
  // same selection, including a button activated by assistive technology.
  if (!tile || tile.inert || event.target.closest('button:not(.tile-reorder-button)')) return;
  selectQuickAccessTileForMove(tile);
}

function selectQuickAccessTileForMove(tile) {
  if (!pickedUpTile?.isConnected) {
    setPickedUpTile(tile);
    focusQuickAccessTile(tile);
    // Said, not shown: the highlight on the tile is the cue, and a toast would cover the tiles
    // that come next.
    announceQuickAccessChange(
      t(
        'Picked up {{name}}. Select the tile whose place it should take, or press Escape to cancel.',
        { name: getQuickAccessTileLabel(tile) }
      )
    );
    return;
  }
  if (pickedUpTile === tile) cancelQuickAccessMove();
  else moveQuickAccessTile(pickedUpTile, tile);
}

function handleQuickAccessGridKeydown(event) {
  if (editState.isReorganizeMode) {
    if (event.altKey) return handleQuickAccessReorderKeydown(event);
    // The other buttons keep their native Enter/Space and leave the plain arrows alone.
    if (!event.target?.matches?.('.tile-reorder-button')) return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const tile = event.target?.closest?.('#quick-controls .control-item');
  if (!tile) return;

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    // A held key repeats about 30 times a second: one press is one action, not a script run
    // dozens of times or a cover flipping between open and stop.
    if (event.repeat) return;
    if (editState.isReorganizeMode) {
      if (!event.shiftKey) selectQuickAccessTileForMove(tile);
    } else if (event.shiftKey) {
      const entity = state.STATES?.[tile.dataset.entityId];
      if (entity && !shouldBlockInteraction(tile)) openEntityControls(entity);
    } else {
      tile.click();
    }
    return;
  }

  const navigationKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!navigationKeys.includes(event.key)) return;

  const container = document.getElementById('quick-controls');
  const visibleTiles = getQuickAccessTiles();
  const currentIndex = visibleTiles.indexOf(tile);
  if (!container || currentIndex < 0) return;

  event.preventDefault();
  // Wide tiles (media players, graphs, spans) make the tile one step on in the DOM a different tile
  // from the one next to it on screen, so the arrows follow where the tiles are drawn.
  let nextIndex = getNextQuickAccessFocusIndexByLayout(
    visibleTiles.map((item) => item.getBoundingClientRect()),
    currentIndex,
    event.key
  );
  if (nextIndex < 0) {
    // Nothing is laid out to go by; count in DOM order.
    nextIndex = getNextQuickAccessFocusIndex(
      currentIndex,
      visibleTiles.length,
      event.key,
      getQuickAccessGridColumnCount(container),
      window.getComputedStyle(container).direction || document.documentElement.dir
    );
    // Left and right stay within the row, and never jump to the far edge of the next one.
    if (
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      Math.abs(
        (visibleTiles[nextIndex] || tile).getBoundingClientRect().top -
          tile.getBoundingClientRect().top
      ) > 1
    ) {
      return;
    }
  }
  const nextTile = visibleTiles[nextIndex];
  if (!nextTile) return;

  focusQuickAccessTile(nextTile);
}

function setupQuickAccessGridKeyboardNavigation() {
  const container = document.getElementById('quick-controls');
  if (!container || container.dataset.keyboardNavigationBound === 'true') return;
  container.addEventListener('keydown', handleQuickAccessGridKeydown);
  // Capturing, as the tiles stop their own clicks while reorganizing.
  container.addEventListener('click', handleQuickAccessReorderClick, true);
  container.dataset.keyboardNavigationBound = 'true';
}

function syncReorganizeButton() {
  const button = document.getElementById('reorganize-quick-controls-btn');
  if (!button) return;

  // A language change while reorganizing must keep the Done action and its Escape hint.
  const name = editState.isReorganizeMode
    ? 'Save and exit reorganize mode (Esc)'
    : 'Reorganize Quick Access';
  button.dataset.i18nTitle = name;
  // Voice controls should accept the words printed on the button, even when only its icon fits.
  button.dataset.i18nAriaLabel = editState.isReorganizeMode ? 'Done' : 'Edit';
  button.classList.toggle('reorganize-active', editState.isReorganizeMode);
  const label = document.createElement('span');
  label.className = 'qa-action-label';
  label.dataset.i18n = button.dataset.i18nAriaLabel;
  button.replaceChildren(createLineIcon(editState.isReorganizeMode ? 'check' : 'pencil'), label);
  translateDocument(button);
  fitQuickAccessActionLabels(button.closest('.quick-access-header'));
}

function toggleReorganizeMode() {
  try {
    // Clear any active long-press timers to prevent state inconsistency
    clearAllPressTimers();

    // The Right now page has nothing to arrange: reorganizing works on the person's own page, which
    // is drawn first so the drag and the saved order are about its tiles.
    if (!editState.isReorganizeMode) leaveRightNowPage();

    editState.isReorganizeMode = !editState.isReorganizeMode;
    const container = document.getElementById('quick-controls');
    const focusedTile = document.activeElement?.closest('#quick-controls .control-item');
    syncReorganizeButton();

    if (editState.isReorganizeMode) {
      quickAccessOrderChanged = false;
      lastQuickAccessDragEnd = 0;
      container.classList.add('reorganize-mode');

      // Initialize SortableJS for drag-and-drop
      sortableInstance = Sortable.create(container, {
        animation: 150,
        ghostClass: 'sortable-ghost',
        chosenClass: 'sortable-chosen',
        dragClass: 'sortable-drag',
        handle: '.control-item', // Allow dragging by any part of the item
        filter: '.remove-btn, .rename-btn, .desktop-pin-quick-toggle', // Ignore edit controls
        preventOnFilter: false, // Allow clicks on filtered elements
        onStart: () => startTileDropTracking(),
        onEnd: (evt) => {
          lastQuickAccessDragEnd = Date.now();
          setPickedUpTile(null);
          // Dropped on another page's tab: the tile goes to that page, and the order it was
          // dragged through on the way is not saved (the redraw puts it back).
          const pageId = stopTileDropTracking(evt?.originalEvent);
          const entityId = evt?.item?.dataset?.entityId;
          if (pageId && entityId) {
            void moveQuickAccessTileToPage(entityId, pageId);
            return;
          }
          // SortableJS has already reordered the DOM
          // Just save the new order (pass moved item for duplicate cleanup)
          saveQuickAccessOrder(evt?.item || null);
          syncQuickAccessRovingTabIndex(evt?.item);
        },
      });

      addRemoveButtons();
      // A status region must be in the page before the first pickup is announced.
      announceQuickAccessChange('');
      addEscapeKeyListener();
      window.electronAPI.setDesktopPinEditMode(true).catch((error) => {
        console.error('Failed to enable desktop pin edit mode:', error);
      });
      // A notice, not a question: passive, so it cannot swallow the first drag it sits over. The
      // Alt key is named as this keyboard prints it: Option on a Mac.
      dialogs.showToast(
        t('Reorganize mode on. Drag or press {{modifier}}+arrow keys to reorder. Esc to finish.', {
          modifier: accelerators.formatAccelerator('Alt', window.electronAPI?.platform),
        }),
        'info',
        4500,
        { passive: true }
      );
    } else {
      // Destroy Sortable instance
      if (sortableInstance) {
        sortableInstance.destroy();
        sortableInstance = null;
      }

      closeAddPageModal();
      setPickedUpTile(null);
      announceQuickAccessChange('');
      container.classList.remove('reorganize-mode');
      saveQuickAccessOrder();
      removeRemoveButtons();
      removeEscapeKeyListener();
      window.electronAPI.setDesktopPinEditMode(false).catch((error) => {
        console.error('Failed to disable desktop pin edit mode:', error);
      });
      if (quickAccessOrderChanged) {
        dialogs.showToast(t('Quick Access order saved'), 'success', 2000);
      }
      quickAccessOrderChanged = false;
    }

    // Entering from a tile's menu or finishing with Escape replaces the focused action. The
    // header's Reorganize/Done button, on the other hand, keeps focus when used directly.
    syncQuickAccessRovingTabIndex(focusedTile);
    if (focusedTile && !focusedTile.inert) getQuickAccessFocusTarget(focusedTile).focus();

    // Refresh the tab bar and dynamic page banner so page-management affordances
    // reflect the new reorganize state.
    const config = ensureQuickAccessConfig();
    renderQuickAccessTabs(config);
    syncDynamicPageBanner(
      container,
      getActiveQuickAccessTab(config),
      isRightNowPageShowing(config),
      getActiveQuickAccessEntityIds().length
    );
  } catch (error) {
    console.error('Error toggling reorganize mode:', error);
  }
}

/**
 * Leaves Reorganize mode if it is on. Main calls for this when it ended the pins' edit mode itself
 * (it hid the window, taking the exit controls with it), so the dashboard does not come back
 * reorganizing while the pins are no longer editable.
 */
function exitReorganizeMode() {
  if (editState.isReorganizeMode) toggleReorganizeMode();
}

/** Turns Reorganize mode on if it is off: the tile menu's Reorganize item, which never toggles. */
function enterReorganizeMode() {
  if (!editState.isReorganizeMode) toggleReorganizeMode();
}

/** Opens a Quick Access tile's settings, as its pencil in Reorganize mode does: the tile menu. */
function openTileSettings(entityId) {
  showRenameModal(entityId);
}

function addRemoveButtons() {
  try {
    const controls = document.querySelectorAll('#quick-controls .control-item');
    controls.forEach((item) => {
      addButtonsToElement(item);
    });
  } catch (error) {
    console.error('Error adding remove buttons:', error);
  }
}

function removeRemoveButtons() {
  try {
    document.querySelectorAll('#quick-controls .control-item').forEach((item) => {
      item
        .querySelectorAll('.remove-btn, .rename-btn, .desktop-pin-quick-toggle')
        .forEach((btn) => btn.remove());
      restoreQuickAccessTileActions(item);
    });
  } catch (error) {
    console.error('Error removing remove buttons:', error);
  }
}

// What a tile is called, for the labels of its edit buttons.
function getQuickAccessTileLabel(item) {
  const name = item.querySelector('.control-name, .comparison-graph-title')?.textContent.trim();
  return name || item.dataset.entityId || '';
}

// A device's controls and title keep getting refreshed while the page is being arranged.
// Expose only the actions that work now, including on single-action tiles and placeholders.
function syncQuickAccessMoveButton(item, name) {
  syncQuickAdjust(item);
  let move = item.querySelector('.tile-reorder-button');
  if (!move) {
    move = document.createElement('button');
    move.type = 'button';
    move.className = 'tile-reorder-button';
    move.tabIndex = -1;
    move.setAttribute(
      'aria-keyshortcuts',
      'Enter Space Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown'
    );
    move.setAttribute(
      'aria-description',
      t(
        'Press Enter or Space to pick up or drop a tile. Use the arrow keys to choose a position. Escape cancels. {{modifier}}+arrow keys move the tile directly.',
        {
          modifier: accelerators.formatAccelerator('Alt', window.electronAPI?.platform),
        }
      )
    );
    item.prepend(move);
  }
  if (item.hasAttribute('title')) {
    move.dataset.deviceTitle = item.title;
    item.removeAttribute('title');
  }
  item.setAttribute('role', 'group');
  item.setAttribute('aria-label', name);
  // A rename of the picked tile also changes the action on every destination.
  if (item === pickedUpTile) syncQuickAccessMoveTargets();
  else syncQuickAccessMoveState(move);
  item.removeAttribute('tabindex');
  item.removeAttribute('aria-keyshortcuts');
  item.removeAttribute('aria-describedby');
  item.querySelectorAll('.tile-primary-button, .tile-details-button').forEach((button) => {
    button.hidden = true;
    button.tabIndex = -1;
    button.removeAttribute('aria-keyshortcuts');
  });
  const unavailable = item.querySelector('.unavailable-state');
  if (unavailable) {
    item.classList.remove('repairable');
    unavailable.textContent = t('Unavailable');
  }
}

function restoreQuickAccessTileActions(item) {
  const entityId = item.dataset.entityId;
  if (isDevelopmentClimateOverlayEntity(entityId)) item.inert = false;
  const move = item.querySelector('.tile-reorder-button');
  if (!move) return;
  if (move.dataset.deviceTitle !== undefined) item.title = move.dataset.deviceTitle;
  move.remove();
  syncQuickAdjust(item);
  if (isComparisonGraphId(entityId)) return;
  item.querySelectorAll('.tile-primary-button, .tile-details-button').forEach((button) => {
    button.hidden = false;
    button.removeAttribute('tabindex');
  });
  applyQuickAccessDeviceActions(item, getQuickAccessTileLabel(item));
  if (item.classList.contains('unavailable-entity'))
    updateExistingUnavailableControl(item, entityId);
}

function addButtonsToElement(item) {
  try {
    if (!item || item.dataset.primaryCard === 'true') return;
    if (isDevelopmentClimateOverlayEntity(item.dataset.entityId)) {
      item.inert = true;
      return;
    }

    // A placeholder stands in for something Home Assistant has not reported: there is nothing
    // to edit or pin, only to remove.
    const isPlaceholder = item.classList.contains('unavailable-entity');

    // Add rename button
    if (!isPlaceholder && !item.querySelector('.rename-btn')) {
      const renameBtn = document.createElement('button');
      renameBtn.className = 'rename-btn';
      setChipIcon(renameBtn, 'pencil', 14);
      renameBtn.title = t('Edit tile settings');
      renameBtn.setAttribute('draggable', 'false');
      renameBtn.addEventListener(
        'mousedown',
        (e) => {
          e.stopPropagation();
        },
        true
      );
      renameBtn.addEventListener(
        'dragstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          return false;
        },
        true
      );
      renameBtn.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          e.preventDefault();
          showRenameModal(item.dataset.entityId);
        },
        true
      );
      item.appendChild(renameBtn);
    }

    // Add remove button (synced pages follow Home Assistant membership, so tiles are not removed individually)
    const activeTabIsDynamic = isDynamicPage(getActiveQuickAccessTab(state.CONFIG));
    if (!activeTabIsDynamic && !item.querySelector('.remove-btn')) {
      const removeBtn = document.createElement('button');
      removeBtn.className = 'remove-btn';
      setChipIcon(removeBtn, 'x', 16);
      // Named as the dialog it opens is: the tile goes from this page, not from every page.
      removeBtn.title = t('Remove tile');
      removeBtn.setAttribute('draggable', 'false');
      removeBtn.addEventListener(
        'mousedown',
        (e) => {
          e.stopPropagation();
        },
        true
      );
      removeBtn.addEventListener(
        'dragstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          return false;
        },
        true
      );
      removeBtn.addEventListener(
        'click',
        async (e) => {
          e.stopPropagation();
          e.preventDefault();

          const entityId = item.dataset.entityId;
          // Removing a graph tile deletes the graph, so it says that, with the words of the
          // editor's own Delete. Any other tile is named as the tile shows itself: its custom
          // name, or the name a missing entity's placeholder carries, never a bare id.
          const confirmed = await (isComparisonGraphId(entityId)
            ? dialogs.showConfirm(t('Delete graph'), t('This removes the graph and its tile.'), {
                confirmText: t('Delete'),
                confirmClass: 'btn-danger',
              })
            : dialogs.showConfirm(
                // The question below names the page; the title does not claim a wider scope.
                t('Remove tile'),
                // Removing a tile takes it off the page it is on; the same entity on another page stays.
                t('Remove “{{name}}” from “{{page}}”?', {
                  name: getQuickAccessTileLabel(item),
                  page: getActiveQuickAccessTab(state.CONFIG)?.name || '',
                }),
                { confirmText: t('Remove'), confirmClass: 'btn-danger' }
              ));

          if (confirmed) {
            await removeFromQuickAccess(entityId);
          }
        },
        true
      );
      item.appendChild(removeBtn);
    }

    // The buttons are named for their tile, as the icons inside them only say "Edit" and "Close".
    // Tiles are reused when renamed, so this runs every time.
    const tileName = getQuickAccessTileLabel(item);
    syncQuickAccessMoveButton(item, tileName);
    item
      .querySelector('.rename-btn')
      ?.setAttribute('aria-label', t('Edit settings for {{name}}', { name: tileName }));
    const pageName = getActiveQuickAccessTab(state.CONFIG)?.name || '';
    item
      .querySelector('.remove-btn')
      ?.setAttribute(
        'aria-label',
        t('Remove {{name}} from {{page}}', { name: tileName, page: pageName })
      );

    if (!isPlaceholder) syncQuickAccessControlButton(item, item.dataset.entityId);
  } catch (error) {
    console.error('Error adding buttons to element:', error);
  }
}

async function removeFromQuickAccess(entityId) {
  try {
    const pageName = getActiveQuickAccessTab(state.CONFIG)?.name || '';
    // Removing a graph tile deletes the graph itself — leaving it behind would strand config that
    // has no way back into the UI.
    const nextConfig = isComparisonGraphId(entityId)
      ? removeComparisonGraph(state.CONFIG, entityId)
      : removeEntityFromQuickAccessView(
          state.CONFIG,
          entityId,
          getActiveQuickAccessTab(state.CONFIG)?.id
        );
    const result = await setQuickAccessConfig(nextConfig, { render: false });
    if (!result.success) return result;

    // Re-render
    renderQuickControls();
    if (editState.isReorganizeMode) {
      const container = document.getElementById('quick-controls');
      container.classList.add('reorganize-mode');
      addRemoveButtons();
    }

    dialogs.showToast(t('Removed from “{{page}}”', { page: pageName }), 'success', 2000);
    return result;
  } catch (error) {
    console.error('Error removing from quick access:', error);
    showConfigPersistenceError(error);
    return { success: false, error };
  }
}

function saveQuickAccessOrder(movedItem = null) {
  try {
    const container = document.getElementById('quick-controls');
    if (!container) return;

    const items = Array.from(container.querySelectorAll('.control-item'));
    const movedId = movedItem?.dataset?.entityId || null;

    // Remove any leftover sortable ghost/duplicate elements before saving order
    items.forEach((item) => {
      const entityId = item.dataset.entityId;
      if (item.classList.contains('sortable-ghost')) {
        item.remove();
        return;
      }
      if (movedId && entityId === movedId && item !== movedItem) {
        item.remove();
      }
    });

    const seen = new Set();
    const newOrder = [];

    items.forEach((item) => {
      if (!item.isConnected) return;
      const entityId = item.dataset.entityId;
      if (isDevelopmentClimateOverlayEntity(entityId)) return;
      if (!entityId || seen.has(entityId)) {
        if (item.isConnected) item.remove();
        return;
      }
      seen.add(entityId);
      newOrder.push(entityId);
    });

    const activeTab = getActiveQuickAccessTab(ensureQuickAccessConfig());
    const nextConfig = reorderQuickAccessView(state.CONFIG, activeTab?.id, newOrder);
    const nextTab = getActiveQuickAccessTab(nextConfig);
    if (JSON.stringify(nextTab?.entityIds) === JSON.stringify(activeTab?.entityIds)) return;
    quickAccessOrderChanged = true;

    // Save to config
    setQuickAccessConfig(nextConfig, { render: false });
  } catch (error) {
    console.error('Error saving quick access order:', error);
  }
}

function syncQuickAccessControlButton(control, entityId) {
  if (!control || !entityId) return;
  // A graph is not an entity, so it can't be pinned to the desktop as one.
  if (isComparisonGraphId(entityId)) return;

  let button = control.querySelector('.desktop-pin-quick-toggle');
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'desktop-pin-quick-toggle';
    button.dataset.desktopPinQuickToggle = entityId;
    button.setAttribute('draggable', 'false');

    ['pointerdown', 'mousedown', 'dblclick', 'contextmenu'].forEach((eventName) => {
      button.addEventListener(
        eventName,
        (event) => {
          event.preventDefault();
          event.stopPropagation();
        },
        true
      );
    });

    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      await toggleDesktopPinFromQuickAccess(entityId);
    });

    // First in tab order, as it is on screen (the pin sits at the tile's start).
    control.insertBefore(button, control.querySelector('.rename-btn'));
  }

  const isPinned = isEntityDesktopPinned(entityId);
  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  const supportProfile = getDesktopPinSupportProfile(state.STATES?.[resolvedEntityId] || entityId);
  control.dataset.desktopPinned = isPinned ? 'true' : 'false';
  control.dataset.desktopPinSupported = supportProfile.supported ? 'true' : 'false';
  button.dataset.active = isPinned ? 'true' : 'false';
  button.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
  button.disabled = !isPinned && !supportProfile.supported;
  button.setAttribute('aria-disabled', !isPinned && !supportProfile.supported ? 'true' : 'false');
  button.title = isPinned
    ? t('Unpin from desktop')
    : supportProfile.supported
      ? t('Pin to desktop')
      : getDesktopPinUnsupportedMessage(resolvedEntityId);
  // An icon rather than a word: "Pinned" in German or French ran under the edit buttons. The
  // name stays the same whatever the state; aria-pressed says whether it is pinned.
  button.setAttribute(
    'aria-label',
    t('Pin {{name}} to desktop', { name: getQuickAccessTileLabel(control) })
  );
  const iconName = isPinned || supportProfile.supported ? 'pin' : 'pin-off';
  if (button.dataset.icon !== iconName) {
    button.innerHTML = lineIconMarkup(iconName);
    button.dataset.icon = iconName;
  }
}

function focusQuickAccessPinToggle(entityId) {
  const button = Array.from(
    document.querySelectorAll('#quick-controls .desktop-pin-quick-toggle')
  ).find((candidate) => candidate.dataset.desktopPinQuickToggle === entityId);
  const tile = button?.closest('.control-item');
  if (tile) focusQuickAccessTile(tile, button.disabled ? undefined : button);
}

// "Pinned", and where the pin went when that is not beside the widget, where the person is
// looking: the top-right of a wide screen, or wherever the desktop put it. The new pin wears a
// ring meanwhile (renderer.js), which outlasts the longest of these.
function showDesktopPinnedToast(placement) {
  if (placement === 'top-right') {
    dialogs.showToast(t('Pinned to the top-right of your screen'), 'success', 3200);
  } else if (placement === 'desktop') {
    dialogs.showToast(
      t('Pinned. Your desktop environment chose the place: look for the highlighted tile.'),
      'success',
      4200
    );
  } else {
    dialogs.showToast(t('Pinned to desktop'), 'success', 1800);
  }
}

async function toggleDesktopPinFromQuickAccess(entityId) {
  if (!entityId) return { success: false, error: 'Missing entity ID' };

  const isPinned = isEntityDesktopPinned(entityId);
  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  const supportInfo = getDesktopPinSupportInfo(state.STATES?.[resolvedEntityId] || entityId);
  // Rebuilding the tiles detaches the focused Pin button; a keyboard user keeps their place.
  const hadFocus =
    document.activeElement?.dataset?.desktopPinQuickToggle === entityId &&
    !!document.activeElement.closest('#quick-controls');
  if (!isPinned && !supportInfo.supported) {
    dialogs.showToast(getDesktopPinUnsupportedMessage(resolvedEntityId), 'error', 2600);
    return { success: false, error: supportInfo.reason || 'Desktop pin not supported yet' };
  }
  try {
    const nextDesktopPins = { ...(state.CONFIG?.desktopPins || {}) };

    if (isPinned) {
      const result = await window.electronAPI.unpinEntityFromDesktop(entityId);
      if (!result?.success) {
        throw new Error(result?.error || 'Could not remove desktop pin');
      }
      delete nextDesktopPins[entityId];
      state.setConfig({
        ...state.CONFIG,
        desktopPins: nextDesktopPins,
      });
      renderQuickControls();
      if (editState.isReorganizeMode) {
        const container = document.getElementById('quick-controls');
        if (container) container.classList.add('reorganize-mode');
        addRemoveButtons();
      }
      if (hadFocus) focusQuickAccessPinToggle(entityId);
      dialogs.showToast(t('Removed desktop pin'), 'info', 1800);
      return { success: true, pinned: false, result };
    }

    const result = await window.electronAPI.pinEntityToDesktop(entityId, supportInfo);
    if (!result?.success) {
      throw new Error(result?.error || 'Could not pin tile to desktop');
    }

    nextDesktopPins[entityId] = result?.pinBounds || nextDesktopPins[entityId] || {};
    state.setConfig({
      ...state.CONFIG,
      desktopPins: nextDesktopPins,
    });

    renderQuickControls();
    if (editState.isReorganizeMode) {
      const container = document.getElementById('quick-controls');
      if (container) container.classList.add('reorganize-mode');
      addRemoveButtons();
    }
    if (hadFocus) focusQuickAccessPinToggle(entityId);

    showDesktopPinnedToast(result.placement);
    return { success: true, pinned: true, result };
  } catch (error) {
    console.error('Error toggling desktop pin from quick access:', error);
    dialogs.showToast(
      isPinned ? t('Could not remove desktop pin') : t('Could not pin tile to desktop'),
      'error',
      2600
    );
    return { success: false, error };
  }
}

// ESC key handler for reorganize mode
function handleEscapeKey(e) {
  if (e.key !== 'Escape' || !editState.isReorganizeMode) return;
  // Escape belongs to whatever is on top of the dashboard: a key a control or dialog already used,
  // an open dialog (the dialog helper closes it and stops the key, but a dialog opened any other
  // way would still reach here), or an inline rename in the page tabs.
  if (e.defaultPrevented || dialogs.hasOpenDialog()) return;
  if (document.querySelector('#quick-access-tabs .qa-tab-rename-input')) return;
  e.preventDefault();
  e.stopPropagation();
  // Holding the key that canceled the move must not also finish Reorganize.
  if (e.repeat) return;
  if (pickedUpTile?.isConnected) cancelQuickAccessMove();
  else toggleReorganizeMode();
}

function addEscapeKeyListener() {
  document.addEventListener('keydown', handleEscapeKey);
}

function removeEscapeKeyListener() {
  document.removeEventListener('keydown', handleEscapeKey);
}

export {
  syncQuickAccessRovingTabIndex,
  focusQuickAccessTile,
  tileControlSelector,
  moveQuickAccessTileToPage,
  pickedUpTile,
  setPickedUpTile,
  setupQuickAccessGridKeyboardNavigation,
  toggleReorganizeMode,
  exitReorganizeMode,
  enterReorganizeMode,
  openTileSettings,
  addRemoveButtons,
  addButtonsToElement,
  showDesktopPinnedToast,
};
