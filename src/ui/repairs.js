/** Explain unavailable controls and let the user replace entity references. */
import state from '../state.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, t } from '../i18n.js';
import { compareNames } from '../format.js';
import { applyCloseButtonIcons } from '../icons.js';
import {
  persistAuthoritativeEntityIdReplacement,
  showConfigPersistenceError,
} from './dashboard-config.js';
import { filterEntityRows, setEntityListEmpty } from './navigation.js';
import { renderPrimaryCards, renderActiveTab } from './callbacks.js';
import { updateWeatherFromHA } from './weather.js';
import { updateMediaTile } from './media-card.js';

/**
 * Whether an unavailable tile can offer the repair picker.
 *
 * The picker lists replacements out of `state.STATES`, so it is only useful once Home Assistant
 * has actually delivered its entities. While the connection is down (or has not completed its
 * first `get_states` yet) every favorite renders as unavailable, and advertising "Click to repair"
 * on all of them would only open a dialog saying there is nothing to pick.
 *
 * @returns {boolean}
 */
function canRepairUnavailableEntities() {
  return Object.keys(state.STATES || {}).length > 0;
}

/**
 * Apply the unavailable tile's label, tooltip, and accessible name, gated on whether repair is
 * currently possible. Shared by the create and reuse paths so a tile rendered while disconnected
 * picks up the repair affordance as soon as entities arrive.
 *
 * @param {HTMLElement} div - The unavailable tile element.
 * @param {string} entityId - The unavailable entity ID.
 * @param {string} displayName - The name shown on the tile.
 */
function applyUnavailableRepairAffordance(div, entityId, displayName) {
  const repairable = canRepairUnavailableEntities();
  div.classList.toggle('repairable', repairable);
  const unavailableState = div.querySelector('.unavailable-state');
  if (unavailableState) {
    unavailableState.textContent = repairable ? t('Click to repair') : t('Unavailable');
  }
  div.setAttribute(
    'aria-label',
    repairable
      ? t('{{name}} is unavailable. Click to choose its replacement.', { name: displayName })
      : t('{{name}} is unavailable.', { name: displayName })
  );
  div.title = repairable
    ? t('Entity {{entityId}} is unavailable. Click to repair it.', { entityId })
    : t(
        'Entity {{entityId}} is unavailable. It may have been deleted or renamed in Home Assistant.',
        {
          entityId,
        }
      );
}

/**
 * Offer to repair an entity that is gone from Home Assistant, from somewhere other than its tile
 * (the Omarchy bar's panel). Nothing to repair against until Home Assistant has delivered its
 * entities, the same condition the tile itself waits for.
 */
function openUnavailableEntityRepair(entityId) {
  if (!canRepairUnavailableEntities()) return;
  openEntityRepairModal(entityId);
}

// Rows the repair picker draws, and how long it waits after typing before it searches. The same
// numbers as Manage Quick Access, which pages 50 at a time and waits 150 ms.
const REPAIR_PICKER_MAX_ROWS = 50;

const REPAIR_PICKER_SEARCH_DELAY_MS = 150;

function openEntityRepairModal(staleEntityId) {
  if (typeof staleEntityId !== 'string' || !staleEntityId.trim()) return;

  // Teardown rather than a user-facing dismissal: the dialog is rebuilt from scratch on every
  // open, so a leftover instance detaches immediately instead of animating out alongside (and
  // under the same id as) its replacement.
  document.getElementById('entity-repair-modal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'entity-repair-modal';
  modal.className = 'modal';
  modal.setAttribute('aria-labelledby', 'entity-repair-title');

  const content = document.createElement('div');
  content.className = 'modal-content';
  const header = document.createElement('div');
  header.className = 'modal-header';
  const title = document.createElement('h2');
  title.id = 'entity-repair-title';
  title.textContent = t('Repair unavailable entity');
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'close-btn';
  closeButton.setAttribute('aria-label', t('Close'));
  closeButton.textContent = '×';
  header.append(title, closeButton);

  const body = document.createElement('div');
  body.className = 'modal-body';
  const explanation = document.createElement('p');
  explanation.className = 'modal-lead';
  explanation.textContent = t(
    'Choose the entity that replaces {{entityId}}. Favorites, pages, pins, hotkeys, alerts, graphs, and saved display settings will all be updated.',
    { entityId: staleEntityId }
  );
  const searchGroup = document.createElement('div');
  searchGroup.className = 'form-group';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'form-control';
  search.spellcheck = false;
  search.placeholder = t('Search replacement entities...');
  search.setAttribute('aria-label', t('Search replacement entities'));
  searchGroup.appendChild(search);
  const list = document.createElement('div');
  list.className = 'entity-selector-list';
  body.append(explanation, searchGroup, list);
  content.append(header, body);
  modal.appendChild(content);
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);

  let repairInFlight = false;
  const close = () => {
    if (repairInFlight) return;
    void dialogs.closeDialog(modal, { remove: true });
  };

  const persistReplacement = async (replacementEntityId) => {
    repairInFlight = true;
    const reenable = dialogs.disableControlsKeepingFocus(modal.querySelectorAll('button, input'));
    try {
      await persistAuthoritativeEntityIdReplacement(staleEntityId, replacementEntityId);
      renderActiveTab();
      renderPrimaryCards();
      updateWeatherFromHA();
      updateMediaTile();
      dialogs.showToast(
        t('Replaced {{oldEntityId}} with {{newEntityId}}', {
          oldEntityId: staleEntityId,
          newEntityId: replacementEntityId,
        }),
        'success',
        4000
      );
      repairInFlight = false;
      close();
    } catch (error) {
      repairInFlight = false;
      reenable();
      showConfigPersistenceError(error);
    }
  };

  // Every entity in the home can be a replacement, and the dialog used to build a row for each one on
  // every keystroke, sorting by a name it worked out afresh at each comparison. The names are worked
  // out once, the list shows the first rows, and a search runs once typing pauses.
  const staleDomain = staleEntityId.split('.')[0];
  const replacements = Object.values(state.STATES || {})
    .filter((entity) => entity?.entity_id && entity.entity_id !== staleEntityId)
    .map((entity) => {
      const name = utils.getEntityDisplayName(entity);
      return {
        entity,
        name,
        sameDomain: entity.entity_id.startsWith(`${staleDomain}.`),
      };
    })
    .sort((left, right) => {
      if (left.sameDomain !== right.sameDomain) return left.sameDomain ? -1 : 1;
      return compareNames(left.name, right.name);
    });

  const renderCandidates = () => {
    const query = search.value.trim();
    const matches = query
      ? filterEntityRows(
          replacements,
          query,
          (candidate) => candidate.name,
          (candidate) => candidate.entity.entity_id
        )
      : replacements;

    list.replaceChildren();
    setEntityListEmpty(list, matches.length ? '' : t('No matching replacement entities found.'));
    if (!matches.length) return;

    matches.slice(0, REPAIR_PICKER_MAX_ROWS).forEach(({ entity, name: displayName }) => {
      const item = document.createElement('div');
      item.className = 'entity-item';
      const main = document.createElement('div');
      main.className = 'entity-item-main';
      const info = document.createElement('div');
      info.className = 'entity-item-info';
      const name = document.createElement('span');
      name.className = 'entity-name';
      name.textContent = displayName;
      const id = document.createElement('span');
      id.className = 'entity-id';
      id.textContent = entity.entity_id;
      info.append(name, id);
      main.appendChild(info);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'entity-selector-btn add';
      button.dataset.entityId = entity.entity_id;
      button.textContent = t('Use');
      // A column of identical "Use" buttons says nothing; the entity's name does.
      button.setAttribute(
        'aria-label',
        t('Use {{name}}', { name: utils.getEntityDisplayName(entity) })
      );
      button.addEventListener('click', () => {
        void persistReplacement(entity.entity_id);
      });
      item.append(main, button);
      list.appendChild(item);
    });

    if (matches.length > REPAIR_PICKER_MAX_ROWS) {
      const more = document.createElement('p');
      more.className = 'entity-selector-empty';
      more.setAttribute('role', 'status');
      more.textContent = t(
        'Showing the first {{shown}} of {{count}} entities. Type to narrow them.',
        {
          shown: formatNumber(REPAIR_PICKER_MAX_ROWS),
          count: formatNumber(matches.length),
        }
      );
      list.appendChild(more);
    }
  };

  let searchTimer = null;
  closeButton.addEventListener('click', close);
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderCandidates, REPAIR_PICKER_SEARCH_DELAY_MS);
  });
  renderCandidates();
  // The search is the first thing to do here; without it focus would start on the close button.
  dialogs.openDialog(modal, {
    display: null,
    initialFocus: search,
    describedBy: explanation,
    dismiss: close,
  });
}

export {
  canRepairUnavailableEntities,
  applyUnavailableRepairAffordance,
  openUnavailableEntityRepair,
  openEntityRepairModal,
};
