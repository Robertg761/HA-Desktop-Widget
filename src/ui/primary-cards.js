/** Render primary cards and track which entities need live updates. */
import state from '../state.js';
import * as utils from '../utils.js';
import { formatDate, t, translateDocument } from '../i18n.js';
import { formatClockTime, getClockDateOptions, getClockFaceTimeOptions } from '../format.js';
import { normalizePrimaryCards, PRIMARY_CARD_ENERGY, PRIMARY_CARD_NONE } from '../primary-cards.js';
import { getEnergyCardRows, hasEnergyCardEntities, normalizeEnergyCard } from '../energy-card.js';
import { getComparisonGraphEntityIds } from '../comparison-graphs.js';
import { emitUiDebug, getEntityForDisplay } from './entities.js';
import { isMediaTileVisible } from './media-card.js';
import { getActiveQuickAccessEntityIds } from './pages.js';
import { resolveSelectedWeatherEntityId, updateWeatherFromHA } from './weather.js';
import { isTimerLikeSensorEntity } from './sensors.js';
import { createControlElement, createUnavailableElement } from './tiles.js';

const visibleEntityIds = new Set();

let isTimeCardVisible = false;

let hasVisibleTimerEntities = false;

let weatherCardTemplate = null;

let timeCardTemplate = null;

function cachePrimaryCardTemplates() {
  if (!weatherCardTemplate) {
    const weatherCard = document.getElementById('weather-card');
    if (weatherCard) weatherCardTemplate = weatherCard.innerHTML;
  }
  if (!timeCardTemplate) {
    const timeCard = document.getElementById('time-card');
    if (timeCard) timeCardTemplate = timeCard.innerHTML;
  }
}

function getPrimaryCardSelections() {
  return normalizePrimaryCards(state.CONFIG?.primaryCards);
}

function addVisibleEntityCandidate(target, entityId) {
  if (!entityId || typeof entityId !== 'string') return;
  target.add(entityId);
  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  target.add(resolvedEntityId);
}

function isTimerEntityForLiveUpdates(entity) {
  return (
    !!entity?.entity_id &&
    (entity.entity_id.startsWith('timer.') || isTimerLikeSensorEntity(entity))
  );
}

function refreshVisibleTimerEntityFlag() {
  hasVisibleTimerEntities = Array.from(visibleEntityIds).some((entityId) =>
    isTimerEntityForLiveUpdates(state.STATES?.[entityId])
  );
}

function refreshVisibleEntityCache() {
  try {
    const nextVisibleIds = new Set();
    const favorites = getActiveQuickAccessEntityIds();
    favorites.forEach((entityId) => {
      addVisibleEntityCandidate(nextVisibleIds, entityId);
    });

    const [slotOne, slotTwo] = getPrimaryCardSelections();
    [slotOne, slotTwo].forEach((selection) => {
      if (
        selection &&
        selection !== PRIMARY_CARD_NONE &&
        selection !== 'weather' &&
        selection !== 'time' &&
        selection !== PRIMARY_CARD_ENERGY
      ) {
        addVisibleEntityCandidate(nextVisibleIds, selection);
      }
    });
    if ([slotOne, slotTwo].includes(PRIMARY_CARD_ENERGY)) {
      Object.values(normalizeEnergyCard(state.CONFIG?.energyCard)).forEach((entityId) => {
        if (entityId) addVisibleEntityCandidate(nextVisibleIds, entityId);
      });
    }
    isTimeCardVisible = slotOne === 'time' || slotTwo === 'time';

    // A selected weather entity can arrive after the first render, even after a fallback.
    addVisibleEntityCandidate(nextVisibleIds, state.CONFIG?.selectedWeatherEntity);
    addVisibleEntityCandidate(nextVisibleIds, resolveSelectedWeatherEntityId());

    addVisibleEntityCandidate(nextVisibleIds, state.CONFIG?.primaryMediaPlayer);

    // Sensors plotted inside a graph are visible even though they have no tile of their own.
    getComparisonGraphEntityIds(state.CONFIG || {}).forEach((entityId) => {
      addVisibleEntityCandidate(nextVisibleIds, entityId);
    });

    visibleEntityIds.clear();
    nextVisibleIds.forEach((entityId) => {
      visibleEntityIds.add(entityId);
    });

    refreshVisibleTimerEntityFlag();
  } catch (error) {
    console.error('Error refreshing visible entity cache:', error);
  }
}

function isEntityVisible(entityId) {
  if (!entityId || typeof entityId !== 'string') return false;
  if (visibleEntityIds.size === 0) return true;
  if (visibleEntityIds.has(entityId)) return true;

  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  return visibleEntityIds.has(resolvedEntityId);
}

function getTickTargets() {
  const primaryPlayer = state.CONFIG?.primaryMediaPlayer;
  const mediaEntity = primaryPlayer ? state.STATES?.[primaryPlayer] : null;
  return {
    timeVisible: isTimeCardVisible,
    hasVisibleTimers: hasVisibleTimerEntities,
    mediaEntity: isMediaTileVisible && mediaEntity?.state === 'playing' ? mediaEntity : null,
  };
}

// The primary light card's warm icon and glow key on the card's own data-state, and the card
// outlives the control inside it, so every repaint of that control has to refresh it too.
function syncPrimaryCardState(cardEl, entity) {
  const displayState = getEntityForDisplay(entity)?.state;
  if (displayState) {
    cardEl.dataset.state = displayState;
  } else {
    cardEl.removeAttribute('data-state');
  }
}

function renderPrimaryEntityCard(cardEl, entityId) {
  if (!cardEl) return;

  const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
  const entity = state.STATES[resolvedEntityId];
  emitUiDebug('primary.render_entity_card', {
    requestedEntityId: entityId,
    resolvedEntityId,
    entityFound: !!entity,
  });
  const control = entity ? createControlElement(entity) : createUnavailableElement(entityId);

  control.dataset.primaryCard = 'true';
  if (!entity && control.classList.contains('repairable')) {
    control.setAttribute('tabindex', '0');
    control.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      control.click();
    });
  }

  cardEl.classList.add('primary-entity-card');
  cardEl.classList.toggle('primary-light-card', resolvedEntityId.startsWith('light.'));
  cardEl.dataset.primaryType = 'entity';
  cardEl.dataset.entityId = resolvedEntityId;
  syncPrimaryCardState(cardEl, entity);

  cardEl.innerHTML = '';
  cardEl.appendChild(control);
}

function renderPrimaryCard(cardEl, selection, slotIndex) {
  if (!cardEl) return;

  cardEl.dataset.primarySlot = String(slotIndex);
  cardEl.classList.remove(
    'weather-card',
    'time-card',
    'entity-card',
    'primary-entity-card',
    'primary-light-card',
    'energy-card',
    'unavailable-entity',
    'primary-card-hidden'
  );
  cardEl.removeAttribute('data-entity-id');
  cardEl.removeAttribute('data-state');
  ['tabindex', 'role', 'aria-label', 'aria-haspopup', 'aria-keyshortcuts'].forEach((name) =>
    cardEl.removeAttribute(name)
  );
  cardEl.title = '';

  if (selection === PRIMARY_CARD_NONE) {
    cardEl.dataset.primaryType = 'none';
    cardEl.classList.add('primary-card-hidden');
    cardEl.innerHTML = '';
    return;
  }

  if (selection === 'weather') {
    cardEl.dataset.primaryType = 'weather';
    cardEl.classList.add('weather-card');
    cardEl.title = t('Click to view weather forecast');
    cardEl.innerHTML = weatherCardTemplate || '';
    // Keyboard users open the weather picker with Enter, Space, Shift+Enter or the menu key.
    cardEl.tabIndex = 0;
    cardEl.setAttribute('role', 'button');
    cardEl.setAttribute('aria-haspopup', 'dialog');
    cardEl.setAttribute('aria-keyshortcuts', 'Enter Space Shift+Enter');
    // The markup was saved in the startup language; relabel its icons for the current one.
    translateDocument(cardEl);
    return;
  }

  if (selection === 'time') {
    cardEl.dataset.primaryType = 'time';
    cardEl.classList.add('time-card');
    cardEl.title = t('Current time');
    cardEl.innerHTML = timeCardTemplate || '';
    translateDocument(cardEl);
    return;
  }

  if (selection === PRIMARY_CARD_ENERGY) {
    renderEnergyCard(cardEl);
    return;
  }

  renderPrimaryEntityCard(cardEl, selection);
}

/**
 * Draws the Energy card: one row per sensor chosen in Settings, in a fixed order. The card is
 * redrawn from state whenever one of its sensors reports (see refreshEnergyCards).
 */
function renderEnergyCard(cardEl) {
  cardEl.dataset.primaryType = PRIMARY_CARD_ENERGY;
  cardEl.classList.add('energy-card');
  cardEl.setAttribute('role', 'group');
  cardEl.setAttribute('aria-label', t('Energy'));
  cardEl.textContent = '';

  const content = document.createElement('div');
  content.className = 'energy-card-content';
  const title = document.createElement('span');
  title.className = 'energy-card-title';
  title.textContent = t('Energy');
  content.appendChild(title);

  const rows = getEnergyCardRows(state.CONFIG?.energyCard, state.STATES);
  if (!rows.length) {
    const empty = document.createElement('span');
    empty.className = 'energy-card-empty';
    empty.textContent = t('Choose energy sensors in Settings.');
    content.appendChild(empty);
    cardEl.appendChild(content);
    return;
  }

  const labels = {
    solarEntity: t('Solar'),
    gridEntity: t('Grid'),
    batteryEntity: t('Battery'),
    homeEntity: t('Home'),
  };
  const list = document.createElement('dl');
  list.className = 'energy-card-rows';
  rows.forEach((row) => {
    const entity = state.STATES?.[row.entityId];
    const item = document.createElement('div');
    item.className = 'energy-card-row';
    item.dataset.role = row.role;
    if (entity) item.title = utils.getEntityDisplayName(entity);

    const label = document.createElement('dt');
    label.className = 'energy-card-label';
    label.textContent = labels[row.role];
    const value = document.createElement('dd');
    value.className = 'energy-card-value';
    value.textContent = row.text ?? t('No data');
    item.append(label, value);

    if (row.direction) {
      const direction = document.createElement('span');
      direction.className = 'energy-card-direction';
      direction.dataset.direction = row.direction;
      direction.textContent = row.direction === 'import' ? t('Importing') : t('Exporting');
      value.appendChild(direction);
    }
    list.appendChild(item);
  });
  content.appendChild(list);
  cardEl.appendChild(content);
}

/** Redraws an Energy card when one of its sensors changes. */
function refreshEnergyCards(entityId) {
  if (!hasEnergyCardEntities(state.CONFIG?.energyCard)) return;
  if (!Object.values(normalizeEnergyCard(state.CONFIG.energyCard)).includes(entityId)) return;
  document
    .querySelectorAll('.status-card[data-primary-type="energy"]')
    .forEach((cardEl) => renderEnergyCard(cardEl));
}

function renderPrimaryCards() {
  try {
    const weatherCard = document.getElementById('weather-card');
    const timeCard = document.getElementById('time-card');
    if (!weatherCard || !timeCard) return;
    const grid = document.querySelector('.status-grid');

    cachePrimaryCardTemplates();

    const [slotOne, slotTwo] = getPrimaryCardSelections();
    renderPrimaryCard(weatherCard, slotOne, 1);
    renderPrimaryCard(timeCard, slotTwo, 2);

    if (grid) {
      const visibleCount = [slotOne, slotTwo].filter(
        (selection) => selection !== PRIMARY_CARD_NONE
      ).length;
      grid.classList.toggle('single-card', visibleCount === 1);
      grid.classList.toggle('primary-cards-hidden', visibleCount === 0);
      grid.classList.remove('primary-cards-weather-only');
    }

    if (slotOne === 'weather' || slotTwo === 'weather') {
      updateWeatherFromHA();
    }
    isTimeCardVisible = slotOne === 'time' || slotTwo === 'time';
    // The renderer's tick keeps the clock current; this only draws it once for a card that has just
    // appeared.
    if (isTimeCardVisible) updateTimeDisplay();
    refreshVisibleEntityCache();
  } catch (error) {
    console.error('[UI] Error rendering primary cards:', error);
  }
}

function updateTimeDisplay() {
  try {
    const now = new Date();
    const timeEl = document.getElementById('current-time');
    const dateEl = document.getElementById('current-date');

    // A 12-hour clock reads "7:31 AM" like every other time label; a 24-hour one keeps "07:31".
    // The text changes once a minute, and writing the same text again still replaces the node.
    const time = formatClockTime(now, getClockFaceTimeOptions());
    const date = formatDate(now, getClockDateOptions());
    if (timeEl && timeEl.textContent !== time) timeEl.textContent = time;
    if (dateEl && dateEl.textContent !== date) dateEl.textContent = date;
  } catch (error) {
    console.error('Error updating time display:', error);
  }
}

export {
  hasVisibleTimerEntities,
  refreshVisibleTimerEntityFlag,
  refreshVisibleEntityCache,
  isEntityVisible,
  getTickTargets,
  syncPrimaryCardState,
  refreshEnergyCards,
  renderPrimaryCards,
  updateTimeDisplay,
};
