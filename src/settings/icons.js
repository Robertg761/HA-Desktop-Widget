/** Manage per-entity icon choices, picker focus and pending overrides. */
import { paginate, renderListPager } from '../list-pager.js';
import state from '../state.js';
import log from '../logger.js';
import { showToast, showConfirm } from '../dialogs.js';
import * as utils from '../utils.js';
import { renderEntityIcon, setLineIconContent } from '../entity-icons.js';
import { formatNumber, t } from '../i18n.js';
import {
  customEntityIconNamesMissing,
  customEntityIconPickersAskedForNames,
  normalizeCustomEntityIcon,
  isCustomEntityIconCatalogCurrent,
  ensureCustomEntityIconChoicesLoaded,
  getFilteredCustomEntityIconChoices,
} from './icon-search.js';
import {
  syncPersonalizationSectionHeight,
  focusListControl,
  preserveListFocus,
} from './sections.js';
import { getPrimaryCardEntityOptions } from './cards.js';
import { markSettingsTouched } from './session.js';

const iconsDraft = {
  pendingCustomEntityIcons: {},
  customEntityIconPickerQueryByEntityId: {},
  lastCustomEntityIconAction: null,
  customEntityIconPage: 0,
};

let activeCustomEntityIconPicker = null;

let customEntityIconSearchTimer;

function getCustomEntityIconPickerQuery(entityId) {
  if (!entityId) return '';
  return iconsDraft.customEntityIconPickerQueryByEntityId[entityId] || '';
}

function setCustomEntityIconPickerQuery(entityId, queryValue) {
  if (!entityId) return;
  const next = String(queryValue || '').trim();
  if (!next) {
    delete iconsDraft.customEntityIconPickerQueryByEntityId[entityId];
    return;
  }
  iconsDraft.customEntityIconPickerQueryByEntityId[entityId] = next;
}

function syncCustomEntityIconPickerQueryFromInput(entityId, rawInputValue) {
  const nextValue = String(rawInputValue || '').trim();
  const pendingIcon = getPendingCustomIcon(entityId) || '';
  if (!nextValue || nextValue === pendingIcon) {
    setCustomEntityIconPickerQuery(entityId, '');
    return;
  }
  setCustomEntityIconPickerQuery(entityId, nextValue);
}

function refocusCustomEntityIconInput(section, entityId) {
  if (!section || !entityId) return;
  const refreshedInput = section.querySelector(`[data-custom-icon-input="${entityId}"]`);
  if (!refreshedInput) return;
  const cursorPosition = refreshedInput.value.length;
  focusListControl(refreshedInput);
  if (typeof refreshedInput.setSelectionRange === 'function') {
    refreshedInput.setSelectionRange(cursorPosition, cursorPosition);
  }
}

function normalizeCustomEntityIconMap(customEntityIcons) {
  if (
    !customEntityIcons ||
    typeof customEntityIcons !== 'object' ||
    Array.isArray(customEntityIcons)
  ) {
    return {};
  }

  return Object.entries(customEntityIcons).reduce((acc, [entityId, icon]) => {
    if (typeof entityId !== 'string') return acc;
    const trimmedEntityId = entityId.trim();
    const normalizedIcon = normalizeCustomEntityIcon(icon);
    if (!trimmedEntityId || !normalizedIcon) return acc;
    acc[trimmedEntityId] = normalizedIcon;
    return acc;
  }, {});
}

function getSavedCustomEntityIcons() {
  return normalizeCustomEntityIconMap(state.CONFIG?.customEntityIcons);
}

function setPendingCustomEntityIcons(customEntityIcons) {
  iconsDraft.pendingCustomEntityIcons = normalizeCustomEntityIconMap(customEntityIcons);
}

function getPendingCustomEntityIconsForSave() {
  return { ...iconsDraft.pendingCustomEntityIcons };
}

function getPendingCustomIcon(entityId) {
  if (!entityId) return null;
  return iconsDraft.pendingCustomEntityIcons[entityId] || null;
}

function updateCustomEntityIconSummary() {
  const summaryEl = document.getElementById('custom-entity-icons-summary');
  if (!summaryEl) return;
  const count = Object.keys(iconsDraft.pendingCustomEntityIcons).length;
  // Nothing to reset with no icons set; the button says so instead of claiming it cleared them.
  const resetAll = document.getElementById('custom-entity-icons-reset-all');
  if (resetAll) resetAll.disabled = count === 0;
  if (count === 0) {
    summaryEl.textContent = t('No custom icons configured.');
    return;
  }
  summaryEl.textContent =
    count === 1
      ? t('1 custom icon configured.')
      : t('{{count}} custom icons configured.', { count: formatNumber(count) });
}

// What CLDR calls the emoji in the interface's language ("Glühbirne"), else the English words
// written for it here, else its code point.
function getCustomEntityIconChoiceLabel(choice) {
  if (choice.label) return choice.label;
  if (choice.aliases.length) {
    const visibleAliases = choice.aliases.slice(0, 4).join(', ');
    return choice.aliases.length > 4 ? `${visibleAliases}, ...` : visibleAliases;
  }
  const codepointLabel = choice.codepointTerms.find((term) => term.startsWith('u+'));
  return codepointLabel ? codepointLabel.toUpperCase() : t('Emoji');
}

// A grid of every emoji (nearly four thousand) is slow to build and a mile to scroll, so the picker
// shows the best matches and asks for a query to narrow the rest.
const CUSTOM_ENTITY_ICON_PICKER_LIMIT = 120;

function renderCustomEntityIconPickerChoices(pickerEl, entityId, filterValue = '') {
  if (!pickerEl) return;

  // Not loaded yet, or loaded with the names of the language the interface showed before.
  if (!isCustomEntityIconCatalogCurrent()) {
    pickerEl.innerHTML = '';
    const loadingState = document.createElement('div');
    loadingState.className = 'custom-entity-icon-picker-meta';
    loadingState.textContent = t('Loading icon catalog...');
    pickerEl.appendChild(loadingState);
    ensureCustomEntityIconChoicesLoaded()
      .then(() => {
        if (!pickerEl.isConnected) return;
        // This picker has just asked; names that did not come are asked for by the next one.
        customEntityIconPickersAskedForNames.add(pickerEl);
        renderCustomEntityIconPickerChoices(pickerEl, entityId, filterValue);
      })
      .catch((error) => {
        log.error('Failed to load custom icon catalog:', error);
        if (!pickerEl.isConnected) return;
        pickerEl.innerHTML = '';
        const errorState = document.createElement('div');
        errorState.className = 'custom-entity-icon-picker-empty';
        errorState.textContent = t('Failed to load icon catalog.');
        pickerEl.appendChild(errorState);
      });
    return;
  }

  // Names that failed to load are asked for again once per picker. It shows what was found without
  // them meanwhile, and is drawn again for the words typed by then if they come.
  if (customEntityIconNamesMissing && !customEntityIconPickersAskedForNames.has(pickerEl)) {
    customEntityIconPickersAskedForNames.add(pickerEl);
    ensureCustomEntityIconChoicesLoaded()
      .then(() => {
        if (customEntityIconNamesMissing || !pickerEl.isConnected) return;
        renderCustomEntityIconPickerChoices(
          pickerEl,
          entityId,
          getCustomEntityIconPickerQuery(entityId)
        );
      })
      .catch((error) => log.warn('Could not load the emoji names:', error));
  }

  const filteredChoices = getFilteredCustomEntityIconChoices(filterValue);
  pickerEl.innerHTML = '';

  // Nothing matched: one line that says so and what to try, not a count of zero above a second line.
  if (!filteredChoices.length) {
    const emptyState = document.createElement('div');
    emptyState.className = 'custom-entity-icon-picker-empty';
    emptyState.setAttribute('role', 'status');
    emptyState.textContent = t(
      'No icons match “{{query}}”. Try a simpler word, or paste an emoji.',
      { query: filterValue }
    );
    pickerEl.appendChild(emptyState);
    return;
  }

  const shownChoices = filteredChoices.slice(0, CUSTOM_ENTITY_ICON_PICKER_LIMIT);
  const summary = document.createElement('div');
  summary.className = 'custom-entity-icon-picker-meta';
  // The count changes as the query does; saying so lets a screen reader follow the narrowing.
  summary.setAttribute('aria-live', 'polite');
  if (filteredChoices.length > shownChoices.length) {
    summary.textContent = t(
      'Showing the first {{shown}} of {{count}} icons. Type to narrow them.',
      {
        shown: formatNumber(shownChoices.length),
        count: formatNumber(filteredChoices.length),
      }
    );
  } else {
    // Every match is shown, so the line counts the matches. It once gave the whole catalogue as a
    // total ("1 of 3,946 icons for “bulb”"), which read as 3,946 icons matching.
    summary.textContent =
      filteredChoices.length === 1
        ? t('1 icon matches “{{query}}”.', { query: filterValue })
        : t('{{count}} icons match “{{query}}”.', {
            count: formatNumber(filteredChoices.length),
            query: filterValue,
          });
  }
  pickerEl.appendChild(summary);

  const grid = document.createElement('div');
  grid.className = 'custom-entity-icon-picker-grid';
  // The choices are buttons, not options: a listbox needs role="option" children.
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', t('Choose icon for {{entityId}}', { entityId }));
  grid.addEventListener('keydown', handleCustomEntityIconGridKeydown);

  shownChoices.forEach((choice, index) => {
    const choiceBtn = document.createElement('button');
    choiceBtn.type = 'button';
    choiceBtn.className = 'custom-entity-icon-choice';
    // One Tab stop for the grid, whatever its size; the arrow keys move within it.
    choiceBtn.tabIndex = index === 0 ? 0 : -1;
    choiceBtn.textContent = choice.icon;
    const choiceLabel = getCustomEntityIconChoiceLabel(choice);
    choiceBtn.title = choiceLabel;
    choiceBtn.dataset.customIconChoice = choice.icon;
    choiceBtn.dataset.customIconChoiceEntity = entityId;
    choiceBtn.setAttribute('aria-label', `${choiceLabel} (${choice.icon})`);
    grid.appendChild(choiceBtn);
  });

  pickerEl.appendChild(grid);
}

// Arrow keys, Home and End move through the icon grid, which is a single Tab stop. Up and Down jump
// a row, worked out from where the buttons are laid out.
function handleCustomEntityIconGridKeydown(event) {
  const choices = [...event.currentTarget.querySelectorAll('.custom-entity-icon-choice')];
  const current = choices.indexOf(event.target.closest('.custom-entity-icon-choice'));
  if (current < 0) return;
  // Scrolling the list can hide the anchored popover without blurring its choice.
  // A first press on a hidden choice should reveal it, never apply it unseen.
  const input = activeCustomEntityIconPicker?.input;
  if (event.key === 'Enter' || event.key === ' ') {
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    const choice = choices[current];
    const { left, top, width, height } = choice.getBoundingClientRect();
    if (
      height &&
      !choice.contains(document.elementFromPoint?.(left + width / 2, top + height / 2))
    ) {
      event.preventDefault();
      input?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      choice.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    return;
  }
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
  const firstRowTop = choices[0].offsetTop;
  const secondRowStart = choices.findIndex((button) => button.offsetTop !== firstRowTop);
  const rowLength = secondRowStart > 0 ? secondRowStart : choices.length;
  const steps = {
    ArrowRight: rtl ? -1 : 1,
    ArrowLeft: rtl ? 1 : -1,
    ArrowDown: rowLength,
    ArrowUp: -rowLength,
  };
  let next;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = choices.length - 1;
  else if (event.key in steps)
    next = Math.min(Math.max(current + steps[event.key], 0), choices.length - 1);
  else return;
  event.preventDefault();
  input?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  choices[current].tabIndex = -1;
  choices[next].tabIndex = 0;
  choices[next].focus();
}

function closeCustomEntityIconPicker({ restoreFocus = false } = {}) {
  if (!activeCustomEntityIconPicker) return;
  const { picker, input, toggle, opener } = activeCustomEntityIconPicker;
  activeCustomEntityIconPicker = null;
  input.removeAttribute('aria-controls');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.removeAttribute('aria-controls');
  picker.remove();
  if (restoreFocus) focusListControl(opener);
}

// Keep the picker in the row's Tab order, but draw it in the top layer so it neither stretches the
// list nor gets clipped by it. Keeping the actual input also keeps the caret and any composition.
function openCustomEntityIconPicker(input, opener = input) {
  closeCustomEntityIconPicker();
  const entityId = input.dataset.customIconInput;
  const controls = input.closest('.custom-entity-icon-controls');
  const toggle = controls.querySelector('[data-custom-icon-picker-toggle]');
  const picker = document.createElement('div');
  picker.id = 'custom-entity-icon-picker';
  picker.className = 'custom-entity-icon-picker';
  picker.dataset.customIconPicker = entityId;
  picker.setAttribute('popover', 'manual');
  const results = document.createElement('div');
  results.className = 'custom-entity-icon-picker-results';
  picker.appendChild(results);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close-btn';
  close.setAttribute('aria-label', t('Close'));
  setLineIconContent(close, 'x');
  close.addEventListener('click', () => closeCustomEntityIconPicker({ restoreFocus: true }));
  picker.appendChild(close);
  controls.appendChild(picker);
  input.setAttribute('aria-controls', picker.id);
  toggle.setAttribute('aria-expanded', 'true');
  toggle.setAttribute('aria-controls', picker.id);
  activeCustomEntityIconPicker = { picker, input, toggle, opener, results };
  renderCustomEntityIconPickerChoices(results, entityId, getCustomEntityIconPickerQuery(entityId));
  picker.showPopover?.();
  return picker;
}

// Page changes, searches for entities and edits rebuild the list. Opening and dismissing a picker
// leave every row, and the list's own scroll position, alone.
function renderCustomEntityIconsList({ keepPicker = false } = {}) {
  const list = document.getElementById('custom-entity-icons-list');
  if (!list) return;
  preserveListFocus(list, () => {
    const previous = keepPicker ? activeCustomEntityIconPicker : null;
    closeCustomEntityIconPicker();
    renderCustomEntityIconRows(previous);
  });
}

function renderCustomEntityIconRows(previous) {
  const list = document.getElementById('custom-entity-icons-list');
  const searchInput = document.getElementById('custom-entity-icons-search');
  if (!list || !searchInput) return;

  const filter = searchInput.value || '';
  const scoredEntities = getPrimaryCardEntityOptions(filter);
  list.innerHTML = '';

  if (!scoredEntities.length) {
    list.innerHTML = `<div class="no-entities-message">${utils.escapeHtml(t('No matching entities found.'))}</div>`;
    updateCustomEntityIconSummary();
    syncPersonalizationSectionHeight(document.getElementById('custom-entity-icons-section'));
    return;
  }

  const shown = paginate(scoredEntities, iconsDraft.customEntityIconPage);
  iconsDraft.customEntityIconPage = shown.page;
  shown.items.forEach(({ entity }) => {
    const entityId = entity.entity_id;
    const pendingIcon = getPendingCustomIcon(entityId);
    const pickerQuery = getCustomEntityIconPickerQuery(entityId);
    const hasCustomIcon = !!pendingIcon;
    const showAppliedIndicator =
      !!iconsDraft.lastCustomEntityIconAction &&
      iconsDraft.lastCustomEntityIconAction.entityId === entityId;

    const item = document.createElement('div');
    item.className = 'entity-item custom-entity-icon-item';

    const itemMain = document.createElement('div');
    itemMain.className = 'entity-item-main';

    const icon = document.createElement('span');
    icon.className = 'entity-icon custom-entity-icon-preview';
    // Without a custom icon the preview shows what the tile draws: the default line icon.
    if (pendingIcon) icon.textContent = pendingIcon;
    else renderEntityIcon(icon, entity, { ignoreCustomIcon: true });
    itemMain.appendChild(icon);

    const info = document.createElement('div');
    info.className = 'entity-item-info';

    const name = document.createElement('span');
    name.className = 'entity-name';
    name.textContent = utils.getEntityDisplayName(entity);
    info.appendChild(name);

    const entityIdLabel = document.createElement('span');
    entityIdLabel.className = 'entity-id';
    entityIdLabel.title = entityId;
    entityIdLabel.textContent = entityId;
    info.appendChild(entityIdLabel);

    if (hasCustomIcon) {
      const customBadge = document.createElement('span');
      customBadge.className = 'custom-entity-icon-badge';
      customBadge.textContent = t('Custom');
      info.appendChild(customBadge);
    }

    if (showAppliedIndicator) {
      const actionBadge = document.createElement('span');
      actionBadge.className = 'custom-entity-icon-action-badge';
      actionBadge.textContent =
        iconsDraft.lastCustomEntityIconAction.action === 'reset'
          ? t('Reset (unsaved)')
          : t('Applied (unsaved)');
      info.appendChild(actionBadge);
    }

    itemMain.appendChild(info);
    item.appendChild(itemMain);

    const controls = document.createElement('div');
    controls.className = 'custom-entity-icon-controls';

    const actions = document.createElement('div');
    actions.className = 'custom-entity-icon-actions';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'custom-entity-icon-input';
    input.placeholder = t('Search emoji or paste one');
    input.maxLength = 64;
    input.value = pickerQuery || pendingIcon || '';
    input.autocomplete = 'off';
    // Icon keywords and pasted emoji, not prose: no spelling squiggles or menus on them.
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('aria-label', t('Custom icon for {{entityId}}', { entityId }));
    input.dataset.customIconInput = entityId;
    actions.appendChild(input);

    const chooseBtn = document.createElement('button');
    chooseBtn.type = 'button';
    chooseBtn.className = 'btn btn-secondary btn-sm';
    chooseBtn.textContent = t('Search');
    chooseBtn.dataset.customIconPickerToggle = entityId;
    chooseBtn.setAttribute('aria-expanded', 'false');
    actions.appendChild(chooseBtn);

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-secondary btn-sm';
    applyBtn.textContent = t('Apply');
    applyBtn.dataset.customIconApply = entityId;
    actions.appendChild(applyBtn);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-secondary btn-neutral btn-sm';
    resetBtn.textContent = t('Reset');
    resetBtn.disabled = !hasCustomIcon;
    resetBtn.dataset.customIconReset = entityId;
    actions.appendChild(resetBtn);

    // Search, Apply and Reset repeat for every entity; the group says which one they belong to.
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', name.textContent);
    controls.appendChild(actions);

    item.appendChild(controls);
    list.appendChild(item);

    // A language change redraws the labels and reloads the emoji names while the picker is open.
    if (previous?.input.dataset.customIconInput === entityId) {
      const { value, selectionStart, selectionEnd, selectionDirection } = previous.input;
      input.value = value;
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      openCustomEntityIconPicker(input, previous.opener === previous.toggle ? chooseBtn : input);
    }
  });

  renderListPager(list, {
    page: shown.page,
    pageCount: shown.pageCount,
    onChange: (page) => {
      iconsDraft.customEntityIconPage = page;
      renderCustomEntityIconsList();
    },
  });

  updateCustomEntityIconSummary();
  syncPersonalizationSectionHeight(document.getElementById('custom-entity-icons-section'));
}

function applyCustomEntityIconFromInput(entityId, rawIcon) {
  if (!entityId) return;

  const trimmed = typeof rawIcon === 'string' ? rawIcon.trim() : '';
  const normalized = normalizeCustomEntityIcon(rawIcon);
  if (trimmed && !normalized) {
    showToast(t('Custom icon must be a single emoji.'), 'error', 3000);
    return;
  }
  // An empty field on a row with no icon has nothing to clear: no message, no unsaved badge, and
  // the setting is not marked edited.
  if (!normalized && !getPendingCustomIcon(entityId)) return;

  const next = { ...iconsDraft.pendingCustomEntityIcons };
  if (normalized) {
    next[entityId] = normalized;
    iconsDraft.lastCustomEntityIconAction = { entityId, action: 'apply' };
    showToast(t('Icon applied. Click Save and close to persist changes.'), 'success', 2200);
  } else {
    delete next[entityId];
    iconsDraft.lastCustomEntityIconAction = { entityId, action: 'reset' };
    showToast(t('Custom icon cleared. Click Save and close to persist changes.'), 'info', 2200);
  }
  iconsDraft.pendingCustomEntityIcons = next;
  markSettingsTouched('customEntityIcons');
  setCustomEntityIconPickerQuery(entityId, '');
  renderCustomEntityIconsList();
}

function resetCustomEntityIcon(entityId) {
  if (!entityId) return;
  if (!Object.prototype.hasOwnProperty.call(iconsDraft.pendingCustomEntityIcons, entityId)) return;
  const next = { ...iconsDraft.pendingCustomEntityIcons };
  delete next[entityId];
  iconsDraft.lastCustomEntityIconAction = { entityId, action: 'reset' };
  showToast(t('Custom icon reset. Click Save and close to persist changes.'), 'info', 2200);
  iconsDraft.pendingCustomEntityIcons = next;
  markSettingsTouched('customEntityIcons');
  setCustomEntityIconPickerQuery(entityId, '');
  renderCustomEntityIconsList();
}

async function resetAllCustomEntityIcons() {
  if (!Object.keys(iconsDraft.pendingCustomEntityIcons).length) return;
  // Every icon the person set is dropped at once, and Cancel on the Settings window would also drop
  // every other edit to get them back.
  const confirmed = await showConfirm(
    t('Reset all custom icons'),
    t('Remove every custom icon? Nothing changes for good until you select Save and close.'),
    { confirmText: t('Reset'), confirmClass: 'btn-danger' }
  );
  if (!confirmed) return;
  iconsDraft.pendingCustomEntityIcons = {};
  markSettingsTouched('customEntityIcons');
  iconsDraft.customEntityIconPickerQueryByEntityId = {};
  iconsDraft.lastCustomEntityIconAction = null;
  showToast(t('All custom icons cleared. Click Save and close to persist changes.'), 'info', 2400);
  renderCustomEntityIconsList();
}

function initCustomEntityIconsUI() {
  const section = document.getElementById('custom-entity-icons-section');
  if (!section || section.dataset.initialized) return;

  section.addEventListener('click', (event) => {
    const resetAllBtn = event.target.closest('#custom-entity-icons-reset-all');
    if (resetAllBtn) {
      void resetAllCustomEntityIcons();
      return;
    }

    const pickerToggleBtn = event.target.closest('[data-custom-icon-picker-toggle]');
    if (pickerToggleBtn) {
      const iconInput = pickerToggleBtn
        .closest('.custom-entity-icon-controls')
        .querySelector('[data-custom-icon-input]');
      syncCustomEntityIconPickerQueryFromInput(iconInput.dataset.customIconInput, iconInput.value);
      // Search still shows the matches if typing has already opened the picker.
      pickerToggleBtn.focus({ preventScroll: true });
      openCustomEntityIconPicker(iconInput, pickerToggleBtn);
      return;
    }

    const choiceBtn = event.target.closest(
      '[data-custom-icon-choice][data-custom-icon-choice-entity]'
    );
    if (choiceBtn) {
      const entityId = choiceBtn.dataset.customIconChoiceEntity;
      const icon = choiceBtn.dataset.customIconChoice;
      applyCustomEntityIconFromInput(entityId, icon || '');
      // The picker closed with the choice; the row's field is where to carry on.
      refocusCustomEntityIconInput(section, entityId);
      return;
    }

    const applyBtn = event.target.closest('[data-custom-icon-apply]');
    if (applyBtn) {
      const entityId = applyBtn.dataset.customIconApply;
      const input = section.querySelector(`[data-custom-icon-input="${entityId}"]`);
      applyCustomEntityIconFromInput(entityId, input?.value || '');
      focusListControl(section.querySelector(`[data-custom-icon-apply="${entityId}"]`));
      return;
    }

    const resetBtn = event.target.closest('[data-custom-icon-reset]');
    if (resetBtn) {
      const entityId = resetBtn.dataset.customIconReset;
      resetCustomEntityIcon(entityId);
      // Reset is disabled now that there is nothing to reset, so focus moves to the row's field.
      refocusCustomEntityIconInput(section, entityId);
    }
  });

  section.addEventListener('input', (event) => {
    const input = event.target.closest('[data-custom-icon-input]');
    if (!input) return;
    const entityId = input.dataset.customIconInput;
    syncCustomEntityIconPickerQueryFromInput(entityId, input.value);
    const query = getCustomEntityIconPickerQuery(entityId);
    if (activeCustomEntityIconPicker?.input !== input) {
      if (query) openCustomEntityIconPicker(input);
      return;
    }

    activeCustomEntityIconPicker.opener = input;
    renderCustomEntityIconPickerChoices(activeCustomEntityIconPicker.results, entityId, query);
  });

  section.addEventListener('focusout', (event) => {
    const active = activeCustomEntityIconPicker;
    if (!active) return;
    const controls = active.picker.parentElement;
    if (!controls.contains(event.target) || controls.contains(event.relatedTarget)) return;
    // Let focus settle when the destination is unknown. A later picker owns its own focus.
    setTimeout(() => {
      if (active !== activeCustomEntityIconPicker || controls.contains(document.activeElement))
        return;
      closeCustomEntityIconPicker();
    }, 0);
  });

  section.addEventListener('keydown', (event) => {
    // An input method uses Enter and Escape for its own candidate. Its last key can arrive with
    // isComposing already false and keyCode 229.
    if (event.isComposing || event.keyCode === 229) return;
    // Escape closes the open picker and nothing else. Left alone it would reach Settings and discard
    // every unsaved edit on every page, when all that was meant was to dismiss a grid.
    if (event.key === 'Escape' && activeCustomEntityIconPicker) {
      event.preventDefault();
      event.stopPropagation();
      closeCustomEntityIconPicker({ restoreFocus: true });
      return;
    }
    if (event.key !== 'Enter') return;
    const input = event.target.closest('[data-custom-icon-input]');
    if (!input) return;
    event.preventDefault();
    const entityId = input.dataset.customIconInput;
    const typed = input.value.trim();
    if (typed && !normalizeCustomEntityIcon(typed)) {
      // A keyword is a search, not an icon: show what it found and step into the matches, rather
      // than reporting that "lamp" is not a single emoji.
      syncCustomEntityIconPickerQueryFromInput(entityId, input.value);
      openCustomEntityIconPicker(input).querySelector('.custom-entity-icon-choice')?.focus();
      return;
    }
    applyCustomEntityIconFromInput(entityId, input.value || '');
  });

  // Rows are rebuilt for every query, so typing waits for a pause, as the top cards' search does.
  const searchInput = document.getElementById('custom-entity-icons-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      clearTimeout(customEntityIconSearchTimer);
      customEntityIconSearchTimer = setTimeout(() => {
        iconsDraft.customEntityIconPage = 0;
        renderCustomEntityIconsList();
        const list = document.getElementById('custom-entity-icons-list');
        if (list) list.scrollTop = 0;
      }, 150);
    });
  }

  section.dataset.initialized = 'true';
}

export {
  iconsDraft,
  customEntityIconSearchTimer,
  getSavedCustomEntityIcons,
  setPendingCustomEntityIcons,
  getPendingCustomEntityIconsForSave,
  updateCustomEntityIconSummary,
  closeCustomEntityIconPicker,
  renderCustomEntityIconsList,
  initCustomEntityIconsUI,
};
