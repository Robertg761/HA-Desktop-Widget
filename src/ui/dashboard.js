/** Coordinate dashboard renders and reconcile live entity changes with visible controls. */
import state from '../state.js';
import { syncQuickAdjust } from '../quick-adjust.js';
import * as utils from '../utils.js';
import { hasLiveState, subscribeDeviceConnection } from '../device-connection.js';
import { t } from '../i18n.js';
import { lineIconMarkup } from '../entity-icons.js';
import { animateEnter, animateLayoutChange, captureLayout, isLeaving, pulse } from '../motion.js';
import { RIGHT_NOW_PAGE_ID } from '../right-now.js';
import { getActiveQuickAccessTab } from '../quick-access-tabs.js';
import { isComparisonGraphId } from '../comparison-graphs.js';
import { editState } from './edit-state.js';
import {
  emitUiDebug,
  entityActions,
  todoItemsPendingByEntity,
  ensureEntityCacheScope,
  clearDesktopPinControlInteraction,
  clearDesktopPinLightInteraction,
} from './entities.js';
import { ensureQuickAccessConfig } from './dashboard-config.js';
import {
  isRightNowPageShowing,
  getRightNowEntityIds,
  syncRightNowTurnOffButton,
  syncRightNowSummary,
} from './right-now.js';
import {
  syncDynamicPageBanner,
  getActiveQuickAccessEntityIds,
  getQuickAccessPageStripIds,
  renderQuickAccessTabs,
} from './pages.js';
import {
  syncQuickAccessRovingTabIndex,
  focusQuickAccessTile,
  tileControlSelector,
  pickedUpTile,
  setPickedUpTile,
  setupQuickAccessGridKeyboardNavigation,
  addRemoveButtons,
  addButtonsToElement,
} from './reorganize.js';
import {
  refreshVisibleTimerEntityFlag,
  refreshVisibleEntityCache,
  syncPrimaryCardState,
  refreshEnergyCards,
  renderPrimaryCards,
} from './primary-cards.js';
import { getControlRenderSignature, getUnavailableControlSignature } from './tile-status.js';
import { isFiniteNumericSensorState, fetchSensorHistoryBatch, releaseTile } from './sensors.js';
import {
  getComparisonGraphById,
  getComparisonGraphSignature,
  createComparisonGraphTile,
  hydrateComparisonGraphTile,
  applyComparisonGraphSpans,
  refreshComparisonGraphTiles,
} from './graphs.js';
import { camera } from './camera-playback.js';
import { getQuickAccessTileChartType } from './tile-options.js';
import {
  updateExistingDesktopPinPanelControl,
  createDesktopPinControlElement,
} from './desktop-pins.js';
import {
  updateExistingMediaPlayerControl,
  createControlElement,
  createUnavailableElement,
  updateExistingUnavailableControl,
  updateExistingQuickAccessControl,
} from './tiles.js';
import { updateWeatherFromHA } from './weather.js';
import { updateMediaTile } from './media-card.js';

subscribeDeviceConnection(({ connection, entityId }) => {
  if (connection || entityId) {
    document.querySelectorAll('#quick-controls .control-item').forEach((tile) => {
      if (!entityId || tile.dataset.entityId === entityId) syncQuickAdjust(tile);
    });
  }
  if (!connection) return;
  if (!hasLiveState()) {
    entityActions.cancelPending();
    todoItemsPendingByEntity.clear();
  }
  // Losing the connection changes which devices can be switched off without changing any state.
  if (isRightNowPageShowing()) syncRightNowTurnOffButton();
});

// --- Core UI Rendering ---
function renderActiveTab() {
  try {
    renderPrimaryCards();
    renderQuickControls();
    updateWeatherFromHA();
    updateMediaTile();
    refreshVisibleEntityCache();
    if (Object.keys(state.STATES).length === 0) {
      showSetupIfNeeded();
    }
  } catch (error) {
    console.error('[UI] Error rendering active tab:', error);
  }
}

function updateEntityInUI(entity, options = {}) {
  try {
    ensureEntityCacheScope();
    if (!entity) return;
    // An update from Home Assistant settles an on/off change it confirms; one the runner sent
    // itself (skipQueueReconcile) is drawn as it is.
    const renderEntity =
      options.skipQueueReconcile === true ? entity : entityActions.observe(entity);

    // Keep timer tick eligibility current as visible entity attributes change live.
    refreshVisibleTimerEntityFlag();

    // Update weather card if this is a weather entity
    if (renderEntity.entity_id.startsWith('weather.')) {
      updateWeatherFromHA();
    }

    // Update media tile if this is the primary media player
    if (renderEntity.entity_id === state.CONFIG.primaryMediaPlayer) {
      updateMediaTile();
    }

    // A sensor plotted in a graph usually has no tile of its own, so repaint the graph directly.
    refreshComparisonGraphTiles(renderEntity);
    refreshEnergyCards(renderEntity.entity_id);

    const items = document.querySelectorAll(
      `.control-item[data-entity-id="${renderEntity.entity_id}"]`
    );
    items.forEach((item) => {
      const isDesktopPin = item.dataset.desktopPin === 'true';
      if (item.dataset.primaryCard === 'true') {
        const card = item.closest('.primary-entity-card');
        if (card) syncPrimaryCardState(card, renderEntity);
      }
      if (isDesktopPin && updateExistingDesktopPinPanelControl(item, renderEntity)) {
        return;
      }
      const isPrimary = item.dataset.primaryCard === 'true';
      const isQuickAccessTile = !isDesktopPin && !isPrimary && !!item.closest('#quick-controls');
      const updatedMedia = updateExistingMediaPlayerControl(item, renderEntity);
      const nextSignature = updatedMedia ? null : getControlRenderSignature(renderEntity);
      if (
        updatedMedia ||
        (item.dataset.renderSignature === nextSignature &&
          updateExistingQuickAccessControl(item, renderEntity, {
            context: isQuickAccessTile ? 'quick-access' : 'default',
          }))
      ) {
        if (editState.isReorganizeMode && isQuickAccessTile) addButtonsToElement(item);
        return;
      }
      const newControl = isDesktopPin
        ? createDesktopPinControlElement(renderEntity)
        : createControlElement(renderEntity, {
            context: isQuickAccessTile ? 'quick-access' : 'default',
          });
      if (!isDesktopPin) {
        newControl.dataset.renderSignature = nextSignature;
      }
      if (isPrimary) {
        newControl.dataset.primaryCard = 'true';
      }
      // Preserve reorganize-mode classes if active
      if (item.classList.contains('reorganize-mode')) {
        newControl.classList.add('reorganize-mode');
      }
      const focused = document.activeElement;
      const hadFocus = item.contains(focused);
      const focusedControl = hadFocus ? tileControlSelector(focused) : null;
      const wasActive = item.dataset.active === 'true';
      releaseTile(item);
      item.replaceWith(newControl);
      if (isQuickAccessTile && !wasActive && newControl.dataset.active === 'true') {
        pulse(newControl.querySelector('.control-icon'));
      }

      // If in reorganize mode, add buttons to the newly created element
      // Note: SortableJS automatically handles drag behavior for all children
      if (editState.isReorganizeMode && isQuickAccessTile) {
        if (item === pickedUpTile) setPickedUpTile(newControl);
        addButtonsToElement(newControl);
      }
      if (hadFocus) {
        // Editing buttons must exist before restoring their focus. If an action
        // disappeared, focus the tile rather than a different device action.
        const target =
          (focusedControl && newControl.querySelector(focusedControl)) ||
          newControl.querySelector('.tile-reorder-button') ||
          newControl;
        target.tabIndex = 0;
        target.focus();
      }
    });
    syncQuickAccessRovingTabIndex(
      document.activeElement?.closest?.('#quick-controls .control-item')
    );
  } catch (error) {
    console.error('Error updating entity in UI:', error);
  }
}

// A pin applies the value it is about to send straight to the DOM. The interaction that holds it
// only expires, without re-rendering, so after a rejected command the pin would keep showing the
// value that never took effect until some unrelated update arrived. Drop the optimistic state and
// draw what Home Assistant last reported. Without a pin on the page this does nothing.
// If a second command on the same pin is still in flight, this also drops its optimistic value; the
// state update that command causes, or its own failure, draws the right value a moment later.
function resyncDesktopPinFromState(entityId) {
  if (!entityId) return;
  clearDesktopPinControlInteraction(entityId);
  clearDesktopPinLightInteraction(entityId);
  const entity = state.STATES?.[entityId];
  if (!entity) return;
  try {
    document.querySelectorAll('.desktop-pin-control').forEach((root) => {
      if (root.dataset.entityId === entityId) updateExistingDesktopPinPanelControl(root, entity);
    });
  } catch (error) {
    console.error('Failed to restore desktop pin state after a failed command:', error);
  }
}

// --- Quick Controls ---
function prefetchQuickAccessSensorHistory(entityIds) {
  const chartIds = entityIds.filter((entityId) => {
    if (isComparisonGraphId(entityId)) return false;
    const entity = state.STATES[utils.resolveEntityId(entityId, state.STATES) || entityId];
    return (
      !!entity &&
      isFiniteNumericSensorState(entity) &&
      getQuickAccessTileChartType(entity.entity_id) !== 'none'
    );
  });
  if (chartIds.length) {
    fetchSensorHistoryBatch(chartIds).catch(() => {
      /* Each tile reports its own failure when it reads the cache. */
    });
  }
}

// The page the grid last showed, so a page switch can slide the tiles in from the side of the
// tab that was picked, and whether the one-time entrance has played.
let lastRenderedQuickAccessPage = null;

let quickAccessEntrancePlayed = false;

function playQuickAccessPageMotion(container, config) {
  // Pages slide in from the side they sit on along the strip, the Right now page at its place.
  const pageId = isRightNowPageShowing(config) ? RIGHT_NOW_PAGE_ID : config.activeTabId;
  const index = getQuickAccessPageStripIds(config).indexOf(pageId);
  const previous = lastRenderedQuickAccessPage;
  lastRenderedQuickAccessPage = { id: pageId, index };
  if (editState.isReorganizeMode || !container.children.length) return;

  if (previous && previous.id !== pageId) {
    animateEnter(container.children, { direction: index >= previous.index ? 1 : -1 });
    return;
  }
  // The first time real tiles appear, let them rise in once.
  if (!quickAccessEntrancePlayed && Object.keys(state.STATES || {}).length > 0) {
    quickAccessEntrancePlayed = true;
    animateEnter(container.children, { direction: 0 });
  }
}

function renderQuickControls() {
  try {
    ensureEntityCacheScope();
    const container = document.getElementById('quick-controls');
    if (!container) {
      console.error('[UI] Quick controls container not found');
      return;
    }

    const config = ensureQuickAccessConfig();
    renderQuickAccessTabs(config);

    const showingRightNow = isRightNowPageShowing(config);
    // The Right now page changes under the person as things switch on and off, so its tiles come
    // and go gently: measured before anything moves (the summary above can change height too).
    const layoutBefore =
      showingRightNow && lastRenderedQuickAccessPage?.id === RIGHT_NOW_PAGE_ID
        ? captureLayout(container)
        : null;
    const favorites = showingRightNow ? getRightNowEntityIds() : getActiveQuickAccessEntityIds();
    syncRightNowSummary(container, showingRightNow);
    syncDynamicPageBanner(
      container,
      getActiveQuickAccessTab(config),
      showingRightNow,
      favorites.length
    );
    // One recorder request for every chart on the page. The per-tile fetches issued while the
    // tiles mount then join this in-flight request instead of each sending their own.
    prefetchQuickAccessSensorHistory(favorites);
    // A reconnect can replace either end of a keyboard move. Focus can be on the
    // destination, even while a different tile is picked up.
    const focusedTile =
      editState.isReorganizeMode && lastRenderedQuickAccessPage?.id === config.activeTabId
        ? document.activeElement?.closest('#quick-controls .control-item')
        : null;
    const focusedControl = focusedTile && tileControlSelector(document.activeElement);
    const desiredNodes = [];
    const existingNodesById = new Map();
    container.querySelectorAll('.control-item[data-entity-id]').forEach((node) => {
      if (!node || !node.dataset?.entityId || isLeaving(node)) return;
      if (!existingNodesById.has(node.dataset.entityId)) {
        existingNodesById.set(node.dataset.entityId, node);
      }
    });

    // Iterate through ALL favorited entity IDs (not just those in STATES)
    // This ensures unavailable entities are still shown with an error state
    favorites.forEach((entityId) => {
      // Comparison graphs are tiles backed by config, not by an entity, so they must be handled
      // before the STATES lookup — otherwise they resolve to nothing and render as unavailable.
      if (isComparisonGraphId(entityId)) {
        const graph = getComparisonGraphById(entityId);
        const existingGraphNode = existingNodesById.get(entityId);
        const graphSignature = graph ? getComparisonGraphSignature(graph) : 'graph|missing';

        if (existingGraphNode && existingGraphNode.dataset.renderSignature === graphSignature) {
          // Re-attempt the history fetch (throttled) — the first one may have run before the
          // WebSocket was connected.
          hydrateComparisonGraphTile(existingGraphNode, entityId, { renderNow: false });
          desiredNodes.push(existingGraphNode);
          existingNodesById.delete(entityId);
          return;
        }

        desiredNodes.push(createComparisonGraphTile(entityId));
        return;
      }

      const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
      const entity = state.STATES[resolvedEntityId];
      emitUiDebug('quick_access.render_tile', {
        requestedEntityId: entityId,
        resolvedEntityId,
        entityFound: !!entity,
        state: entity?.state || null,
        domain: resolvedEntityId.includes('.') ? resolvedEntityId.split('.')[0] : null,
      });

      const renderedEntityId = entity ? resolvedEntityId : entityId;
      const existingNode = existingNodesById.get(renderedEntityId);
      const nextSignature = entity
        ? getControlRenderSignature(entity)
        : getUnavailableControlSignature(entityId);

      if (
        existingNode &&
        existingNode.dataset.renderSignature === nextSignature &&
        (entity
          ? updateExistingQuickAccessControl(existingNode, entity, { context: 'quick-access' })
          : updateExistingUnavailableControl(existingNode, entityId))
      ) {
        desiredNodes.push(existingNode);
        existingNodesById.delete(renderedEntityId);
        return;
      }

      if (entity) {
        // Entity exists in STATES - render normally
        const control = createControlElement(entity, { context: 'quick-access' });
        control.dataset.renderSignature = nextSignature;
        desiredNodes.push(control);
      } else {
        // Entity does not exist in STATES - render unavailable state
        const control = createUnavailableElement(entityId);
        control.dataset.renderSignature = nextSignature;
        desiredNodes.push(control);
      }
    });

    desiredNodes.forEach((node, index) => {
      const currentAtIndex = container.children[index];
      if (currentAtIndex !== node) {
        container.insertBefore(node, currentAtIndex || null);
      }
    });

    const kept = new Set(desiredNodes);
    Array.from(container.children).forEach((removed) => {
      // A tile still fading out of the Right now page takes itself away when it is done, unless
      // the page is left before then.
      if (kept.has(removed) || (isLeaving(removed) && showingRightNow)) return;
      // Released while it is still on the page: Chromium keeps a loaded <img> that had its source
      // cleared after it was detached, and with it the whole tile (about a hundred nodes) for every
      // page switch.
      releaseTile(removed);
      container.removeChild(removed);
    });
    camera.pruneCameraPreviews?.();

    if (editState.isReorganizeMode) {
      if (lastRenderedQuickAccessPage?.id !== config.activeTabId) setPickedUpTile(null);
      else if (pickedUpTile && !pickedUpTile.isConnected) {
        // Pinning or changing a tile's options can replace it without changing the page.
        setPickedUpTile(
          desiredNodes.find((node) => node.dataset.entityId === pickedUpTile.dataset.entityId) ||
            null
        );
      }
      container.classList.add('reorganize-mode');
      addRemoveButtons();
      if (focusedTile && document.activeElement === document.body) {
        const tile = desiredNodes.find(
          (node) => node.dataset.entityId === focusedTile.dataset.entityId
        );
        if (tile) {
          const control = focusedControl && tile.querySelector(focusedControl);
          focusQuickAccessTile(tile, control && !control.disabled ? control : undefined);
        }
      }
    }
    // After insertion, so the grid's real column count is known.
    applyComparisonGraphSpans(container);
    animateLayoutChange(container, layoutBefore);
    playQuickAccessPageMotion(container, config);
    setupQuickAccessGridKeyboardNavigation();
    syncQuickAccessRovingTabIndex();
    refreshVisibleEntityCache();
  } catch (error) {
    console.error('[UI] Error rendering quick controls:', error, error.stack);
  }
}

// --- Misc UI ---
function showSetupIfNeeded() {
  try {
    const container = document.getElementById('quick-controls');
    if (!container) return;
    // An OAuth setup without a token is configured but waiting on its authorization; the
    // main window's connection panel explains that, so it never gets setup instructions.
    const needsSetup =
      !state.CONFIG ||
      !state.CONFIG.homeAssistant ||
      (state.CONFIG.homeAssistant.token === 'YOUR_LONG_LIVED_ACCESS_TOKEN' &&
        state.CONFIG.homeAssistant.authMethod !== 'oauth');
    // The connection panel owns connection progress. An empty state map can be followed by
    // individual updates, which need the saved tiles in the grid to replace them in place.
    if (!needsSetup) return;
    const detail = t(
      'Connect your Home Assistant server to start building a compact control panel for your desktop.'
    );
    container.innerHTML = `
      <div class="status-message" role="status">
        <span class="status-message-icon" aria-hidden="true">${lineIconMarkup('settings')}</span>
        <h3 class="status-message-title">${utils.escapeHtml(t('Set up your connection'))}</h3>
        <p class="status-message-detail">${utils.escapeHtml(detail)}</p>
        <button type="button" class="btn btn-secondary status-message-action">${utils.escapeHtml(t('Open Settings'))}</button>
      </div>`;
    container
      .querySelector('.status-message-action')
      ?.addEventListener('click', () => document.getElementById('settings-btn')?.click());
  } catch (error) {
    console.error('Error showing setup prompt:', error);
  }
}

function handleCameraModalClosed(event) {
  try {
    const entityId = event?.detail?.entityId;
    if (!entityId) return;
    const entity = state.STATES[entityId];
    if (entity) {
      updateEntityInUI(entity);
      camera.refreshCameraPreview(entityId, { force: true });
    }
  } catch (error) {
    console.error('Error refreshing camera tile after modal close:', error);
  }
}

document.addEventListener('camera-modal-closed', handleCameraModalClosed);

export { renderActiveTab, updateEntityInUI, resyncDesktopPinFromState, renderQuickControls };
