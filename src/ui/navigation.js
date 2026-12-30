/** Share Quick Access search, visual feedback and screen reader announcements. */
import state from '../state.js';
import * as utils from '../utils.js';
import { setLineIconContent } from '../entity-icons.js';
import { DEV_CLIMATE_DEMO_ENTITY_ID, isClimateDemoOverlayConfig } from '@dev-climate-demo';

function isDevelopmentClimateOverlayEntity(entityId) {
  return entityId === DEV_CLIMATE_DEMO_ENTITY_ID && isClimateDemoOverlayConfig(state.CONFIG);
}

// The rows a search keeps, in their order, matched as every entity picker and the command
// palette match: by name, loosely, and by id, which is not a word to abbreviate. A list whose rows
// say more under the name (a room, a kind) is searched by that too, as it is written.
function filterEntityRows(rows, query, getName, getEntityId, getDetail = null) {
  return utils.filterSearchMatches(
    rows,
    (row) =>
      utils.getSearchScore(getName(row), query) +
      utils.getSearchScore(getEntityId(row), query, { fuzzy: false }) +
      (getDetail ? utils.getSearchScore(getDetail(row), query, { fuzzy: false }) : 0)
  );
}

// Says something to screen readers without showing anything.
function announceQuickAccessChange(message) {
  let region = document.getElementById('quick-access-announcer');
  if (!region) {
    region = document.createElement('div');
    region.id = 'quick-access-announcer';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    document.body.appendChild(region);
  }
  region.textContent = message;
}

// The Reorganize chips (edit, duplicate, remove) draw with the same line icons as the pin beside
// them, so a tile's three round buttons share one weight and style.
function setChipIcon(button, name, size) {
  const icon = setLineIconContent(button, name);
  icon.setAttribute('width', String(size));
  icon.setAttribute('height', String(size));
}

// Says a list has nothing to show, to screen readers as well as on screen. The words go into a
// live region that has been in the page since the list was first drawn: one inserted together with
// its text is announced unreliably, and a search would insert a new one each time it found
// nothing. The drawn copy is hidden from them so nothing is read twice. An empty message clears it.
function setEntityListEmpty(list, message = '') {
  let region = list.parentElement.querySelector(':scope > .entity-selector-status');
  if (!region) {
    region = document.createElement('div');
    region.className = 'entity-selector-status sr-only';
    region.setAttribute('role', 'status');
    list.after(region);
  }
  // The same words again (another letter typed, still nothing found) are not said again.
  if (region.textContent !== message) region.textContent = message;
  if (!message) return;
  const empty = document.createElement('p');
  empty.className = 'entity-selector-empty';
  empty.setAttribute('aria-hidden', 'true');
  empty.textContent = message;
  list.appendChild(empty);
}

function triggerActivationFeedback(entityId) {
  try {
    const tile = document.querySelector(`[data-entity-id="${entityId}"]`);
    if (tile) {
      tile.classList.add('activating');
      setTimeout(() => {
        tile.classList.remove('activating');
      }, 600);
    }
  } catch (error) {
    console.error('Error triggering activation feedback:', error);
  }
}

export {
  isDevelopmentClimateOverlayEntity,
  filterEntityRows,
  announceQuickAccessChange,
  setChipIcon,
  setEntityListEmpty,
  triggerActivationFeedback,
};
