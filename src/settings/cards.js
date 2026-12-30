/** Edit primary cards, energy readings and entities hidden from Right now. */
import { paginate, renderListPager } from '../list-pager.js';
import state from '../state.js';
import * as utils from '../utils.js';
import { entityIconMarkup } from '../entity-icons.js';
import {
  PRIMARY_CARD_DEFAULTS,
  PRIMARY_CARD_ENERGY,
  PRIMARY_CARD_NONE,
  normalizePrimaryCards,
} from '../primary-cards.js';
import {
  ENERGY_CARD_ROLES,
  getEnergyCardCandidates,
  normalizeEnergyCard,
  suggestEnergyCardEntities,
} from '../energy-card.js';
import { formatNumber, t } from '../i18n.js';
import { compareNames } from '../format.js';
import {
  hydratedPersonalizationSections,
  syncSegmentedIndicators,
  syncPersonalizationSectionHeight,
  preserveListFocus,
} from './sections.js';
import { markSettingsTouched } from './session.js';

const cardsDraft = {
  pendingPrimaryCards: null,
  pendingEnergyCard: null,
  primaryCardPage: 0,
};

function getPendingPrimaryCards() {
  return normalizePrimaryCards(cardsDraft.pendingPrimaryCards || state.CONFIG?.primaryCards);
}

function getPrimaryCardEntityOptions(filter = '') {
  const normalizedFilter = filter.toLowerCase();
  const scored = Object.values(state.STATES || {})
    .filter(
      (entity) => !entity.entity_id.startsWith('sun.') && !entity.entity_id.startsWith('zone.')
    )
    .map((entity) => {
      if (!normalizedFilter) return { entity, score: 1 };
      const nameScore = utils.getSearchScore(utils.getEntityDisplayName(entity), normalizedFilter);
      const idScore = utils.getSearchScore(entity.entity_id, normalizedFilter, { fuzzy: false });
      return { entity, score: nameScore + idScore };
    });
  return utils.filterSearchMatches(scored).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareNames(utils.getEntityDisplayName(a.entity), utils.getEntityDisplayName(b.entity));
  });
}

// "(default)" belongs to the slot, not the item: Weather is Card 1's default and Time is Card 2's,
// so after swapping them neither card claims it.
function getPrimaryCardDisplay(selection, slotIndex) {
  if (selection === PRIMARY_CARD_NONE) return t('Hidden');
  if (selection === PRIMARY_CARD_ENERGY) return t('Energy');
  if (selection === 'weather') return slotIndex === 0 ? t('Weather (default)') : t('Weather');
  if (selection === 'time') return slotIndex === 1 ? t('Time (default)') : t('Time');
  const entity = state.STATES?.[selection];
  if (entity) return `${utils.getEntityDisplayName(entity)} (${selection})`;
  return t('Unavailable: {{entityId}}', { entityId: selection });
}

function updatePrimaryCardSummary() {
  const selections = getPendingPrimaryCards();
  const cardOne = document.getElementById('primary-card-1-current');
  const cardTwo = document.getElementById('primary-card-2-current');
  if (cardOne) cardOne.textContent = getPrimaryCardDisplay(selections[0], 0);
  if (cardTwo) cardTwo.textContent = getPrimaryCardDisplay(selections[1], 1);
}

function updatePrimaryCardActionButtons() {
  const selections = getPendingPrimaryCards();
  document.querySelectorAll('[data-primary-card][data-primary-value]').forEach((btn) => {
    const cardIndex = Number(btn.dataset.primaryCard);
    const value = btn.dataset.primaryValue;
    const isActive = selections[cardIndex] === value;
    btn.classList.toggle('btn-primary', isActive);
    btn.classList.toggle('btn-secondary', !isActive);
    // The fill is the only visual cue; this is what a screen reader hears.
    btn.setAttribute('aria-pressed', String(isActive));
  });
  syncSegmentedIndicators(document.getElementById('settings-modal') || document);
}

let primaryCardSearchTimer;

function renderPrimaryCardsEntityList() {
  const list = document.getElementById('primary-cards-list');
  if (list) preserveListFocus(list, renderPrimaryCardsEntityRows);
}

function renderPrimaryCardsEntityRows() {
  const list = document.getElementById('primary-cards-list');
  const searchInput = document.getElementById('primary-cards-search');
  if (!list || !searchInput) return;

  const filter = searchInput.value || '';
  const selections = getPendingPrimaryCards();
  const scoredEntities = getPrimaryCardEntityOptions(filter);

  list.innerHTML = '';

  if (!scoredEntities.length) {
    list.innerHTML = `<div class="no-entities-message">${utils.escapeHtml(t('No matching entities found.'))}</div>`;
    return;
  }

  const shown = paginate(scoredEntities, cardsDraft.primaryCardPage);
  cardsDraft.primaryCardPage = shown.page;
  shown.items.forEach(({ entity }) => {
    const item = document.createElement('div');
    item.className = 'entity-item';

    const icon = entityIconMarkup(entity);
    const displayName = utils.escapeHtml(utils.getEntityDisplayName(entity));
    const entityId = utils.escapeHtml(entity.entity_id);
    const entityIdAttr = utils.escapeHtmlAttribute(entity.entity_id);

    const isCardOne = selections[0] === entity.entity_id;
    const isCardTwo = selections[1] === entity.entity_id;

    const cardLabel = (isSet, index) =>
      utils.escapeHtml(
        isSet
          ? t('Card {{index}} ✓', { index: formatNumber(index) })
          : t('Set card {{index}}', { index: formatNumber(index) })
      );
    const cardOneLabel = cardLabel(isCardOne, 1);
    const cardTwoLabel = cardLabel(isCardTwo, 2);
    const cardOneClass = isCardOne ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
    const cardTwoClass = isCardTwo ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
    const cardOneDisabled = isCardOne ? 'aria-disabled="true"' : '';
    const cardTwoDisabled = isCardTwo ? 'aria-disabled="true"' : '';

    item.innerHTML = `
      <div class="entity-item-main">
        <span class="entity-icon">${icon}</span>
        <div class="entity-item-info">
          <span class="entity-name">${displayName}</span>
          <span class="entity-id" title="${entityIdAttr}">${entityId}</span>
        </div>
      </div>
      <div class="primary-cards-list-actions">
        <button class="${cardOneClass}" type="button" data-primary-assign="0" data-entity-id="${entityIdAttr}" ${cardOneDisabled}>${cardOneLabel}</button>
        <button class="${cardTwoClass}" type="button" data-primary-assign="1" data-entity-id="${entityIdAttr}" ${cardTwoDisabled}>${cardTwoLabel}</button>
      </div>
    `;
    // Two buttons per entity, and a screen reader hears "Set Card 1" a hundred times; the group
    // says which entity they are for.
    const actionGroup = item.querySelector('.primary-cards-list-actions');
    actionGroup.setAttribute('role', 'group');
    actionGroup.setAttribute('aria-label', utils.getEntityDisplayName(entity));

    list.appendChild(item);
  });

  renderListPager(list, {
    page: shown.page,
    pageCount: shown.pageCount,
    onChange: (page) => {
      cardsDraft.primaryCardPage = page;
      renderPrimaryCardsEntityList();
    },
  });

  syncPersonalizationSectionHeight(document.getElementById('primary-cards-section'));
}

function getPendingEnergyCard() {
  return normalizeEnergyCard(cardsDraft.pendingEnergyCard || state.CONFIG?.energyCard);
}

// Fills the roles that have no sensor with the ones that look like they fit, the first time the
// Energy card is chosen. Roles that already have a sensor are left alone.
function suggestPendingEnergyCard() {
  const current = getPendingEnergyCard();
  const suggestions = suggestEnergyCardEntities(state.STATES);
  const next = Object.fromEntries(
    ENERGY_CARD_ROLES.map((role) => [role, current[role] || suggestions[role] || null])
  );
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  cardsDraft.pendingEnergyCard = next;
  markSettingsTouched('energyCard');
}

// The sensor pickers show only while a card is set to Energy.
function renderEnergyCardSettings() {
  const group = document.getElementById('energy-card-settings');
  if (!group) return;
  group.hidden = !getPendingPrimaryCards().includes(PRIMARY_CARD_ENERGY);
  if (group.hidden) return;
  const current = getPendingEnergyCard();
  const candidates = getEnergyCardCandidates(state.STATES).sort((a, b) =>
    compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b))
  );
  group.querySelectorAll('select[data-energy-role]').forEach((select) => {
    const role = select.dataset.energyRole;
    const chosen = current[role];
    select.replaceChildren(new Option(t('Not set'), ''));
    const ids = new Set();
    candidates.forEach((entity) => {
      ids.add(entity.entity_id);
      select.add(
        new Option(`${utils.getEntityDisplayName(entity)} (${entity.entity_id})`, entity.entity_id)
      );
    });
    // A sensor that is chosen but not in the list (gone, or not a power sensor) stays selectable.
    if (chosen && !ids.has(chosen)) select.add(new Option(chosen, chosen));
    select.value = chosen || '';
  });
}

function setPendingPrimaryCards(value, options = {}) {
  cardsDraft.pendingPrimaryCards = normalizePrimaryCards(value);
  updatePrimaryCardSummary();
  updatePrimaryCardActionButtons();
  renderEnergyCardSettings();
  const shouldRenderList = options.renderList !== false;
  if (shouldRenderList) {
    renderPrimaryCardsEntityList();
    hydratedPersonalizationSections.add('primary-cards-section');
  }
}

function initPrimaryCardsUI() {
  const section = document.getElementById('primary-cards-section');
  if (!section || section.dataset.initialized) return;

  const resetBtn = document.getElementById('primary-cards-reset');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      markSettingsTouched('primaryCards');
      setPendingPrimaryCards(PRIMARY_CARD_DEFAULTS);
    });
  }

  // The Card 1 / Card 2 choices sit beside the collapsible entity picker rather than inside it,
  // so listen on the group that holds both.
  const clickRoot = section.closest('.settings-group') || section;
  clickRoot.addEventListener('click', (event) => {
    const actionBtn = event.target.closest('[data-primary-card][data-primary-value]');
    if (actionBtn) {
      const cardIndex = Number(actionBtn.dataset.primaryCard);
      const value = actionBtn.dataset.primaryValue;
      const selections = getPendingPrimaryCards();
      selections[cardIndex] = value;
      markSettingsTouched('primaryCards');
      if (value === PRIMARY_CARD_ENERGY) suggestPendingEnergyCard();
      setPendingPrimaryCards(selections);
      return;
    }

    const assignBtn = event.target.closest('[data-primary-assign][data-entity-id]');
    if (assignBtn) {
      if (assignBtn.getAttribute('aria-disabled') === 'true') return;
      const cardIndex = Number(assignBtn.dataset.primaryAssign);
      const entityId = assignBtn.dataset.entityId;
      const selections = getPendingPrimaryCards();
      selections[cardIndex] = entityId;
      markSettingsTouched('primaryCards');
      setPendingPrimaryCards(selections);
    }
  });

  document.querySelectorAll('#energy-card-settings select[data-energy-role]').forEach((select) => {
    select.addEventListener('change', () => {
      cardsDraft.pendingEnergyCard = {
        ...getPendingEnergyCard(),
        [select.dataset.energyRole]: select.value || null,
      };
      markSettingsTouched('energyCard');
    });
  });

  const searchInput = document.getElementById('primary-cards-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      clearTimeout(primaryCardSearchTimer);
      cardsDraft.primaryCardPage = 0;
      primaryCardSearchTimer = setTimeout(() => {
        renderPrimaryCardsEntityList();
        // A new query starts at its first match, not wherever the last list was scrolled to.
        const list = document.getElementById('primary-cards-list');
        if (list) list.scrollTop = 0;
      }, 150);
    });
  }

  section.dataset.initialized = 'true';
}

let draftRightNowHiddenEntities = null;

function renderRightNowHiddenEntitiesSettings({ resetFromConfig = true } = {}) {
  const section = document.getElementById('right-now-hidden-section');
  const list = document.getElementById('right-now-hidden-list');
  const restoreAllBtn = document.getElementById('right-now-restore-all-btn');
  if (!section || !list) return;

  if (resetFromConfig) {
    draftRightNowHiddenEntities = Array.isArray(state.CONFIG?.rightNowHiddenEntities)
      ? [...state.CONFIG.rightNowHiddenEntities]
      : [];
  }
  const hiddenIds = Array.isArray(draftRightNowHiddenEntities) ? draftRightNowHiddenEntities : [];
  section.classList.toggle('hidden', hiddenIds.length === 0);
  list.replaceChildren();

  hiddenIds.forEach((entityId) => {
    const row = document.createElement('div');
    row.className = 'right-now-hidden-item';
    const entity = state.STATES?.[entityId];
    const displayName = entity ? utils.getEntityDisplayName(entity) : entityId;
    const label = document.createElement('span');
    label.className = 'right-now-hidden-name';
    label.textContent = displayName;
    label.title = entityId;
    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'btn btn-secondary btn-sm';
    restoreBtn.textContent = t('Show again');
    restoreBtn.addEventListener('click', () => {
      draftRightNowHiddenEntities = (draftRightNowHiddenEntities || []).filter(
        (id) => id !== entityId
      );
      renderRightNowHiddenEntitiesSettings({ resetFromConfig: false });
    });
    row.append(label, restoreBtn);
    list.appendChild(row);
  });

  if (restoreAllBtn) {
    restoreAllBtn.onclick = () => {
      draftRightNowHiddenEntities = [];
      renderRightNowHiddenEntitiesSettings({ resetFromConfig: false });
    };
  }
}

export {
  cardsDraft,
  getPendingPrimaryCards,
  getPrimaryCardEntityOptions,
  updatePrimaryCardSummary,
  primaryCardSearchTimer,
  renderPrimaryCardsEntityList,
  getPendingEnergyCard,
  setPendingPrimaryCards,
  initPrimaryCardsUI,
  draftRightNowHiddenEntities,
  renderRightNowHiddenEntitiesSettings,
};
