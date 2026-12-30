/** Create pages, edit their sources and restore saved dashboard layouts. */
import state from '../state.js';
import { dashboardSnapshot } from '../dashboard-history.js';
import {
  PAGE_CONTROL_DOMAINS,
  STARTER_PAGE_SIZE,
  entitiesForArea,
  entityAreaIds,
  loadOptionalPageSources,
  loadRoomRegistry,
  orderForPage,
  pickerRowDescriber,
  planStarter,
  selectableEntityIds,
  starterPageEntityIds,
  starterQuickPicks,
  waitForRoomConnection,
} from '../room-dashboard.js';
import {
  describeDynamicPageSource,
  entitiesForFloor,
  entitiesForLabel,
  isDynamicPage,
  resolveDynamicPageEntities,
} from '../dynamic-pages.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, t } from '../i18n.js';
import { compareNames } from '../format.js';
import { applyCloseButtonIcons } from '../icons.js';
import {
  getActiveQuickAccessTab,
  normalizePageSource,
  normalizeQuickAccessConfig,
  setQuickAccessViewSource,
} from '../quick-access-tabs.js';
import { editState } from './edit-state.js';
import { getEntityDomain, escapeHtmlAttribute } from './entities.js';
import {
  persistAuthoritativeConfig,
  renderQuickAccessConfigState,
  pendingQuickAccessWrites,
  ensureQuickAccessConfig,
  setQuickAccessConfig,
} from './dashboard-config.js';
import {
  getResolvedQuickAccessTabEntityIds,
  QUICK_ACCESS_PAGE_PRESETS,
  focusActiveQuickAccessPage,
  createQuickAccessPages,
} from './pages.js';
import { filterEntityRows } from './navigation.js';

// The room and starter lists can name every entity in a large home, and the first dialog a new
// user without rooms sees lists them all. Like the other pickers it draws the first rows of the
// list and narrows it a moment after typing pauses, instead of building and filtering thousands
// of rows on every key.
const ROOM_LIST_MAX_ROWS = 100;

const ROOM_SEARCH_DELAY_MS = 150;

function populatePageSourceSelect(
  selectEl,
  registry,
  { includeEmptyOption = false, emptyLabel = '', currentSource = null } = {}
) {
  selectEl.replaceChildren();
  if (includeEmptyOption) {
    selectEl.add(new Option(emptyLabel, ''));
  }
  const areas = [...(registry?.areas || [])].sort((a, b) => compareNames(a.name, b.name));
  const floors = [...(registry?.floors || [])].sort((a, b) => compareNames(a.name, b.name));
  const labels = [...(registry?.labels || [])].sort((a, b) => compareNames(a.name, b.name));
  const useGroups =
    floors.length > 0 ||
    labels.length > 0 ||
    currentSource?.kind === 'floor' ||
    currentSource?.kind === 'label';

  const makeOption = (name, value, kind, id) => {
    const option = new Option(name, value);
    option.dataset.sourceKind = kind;
    option.dataset.sourceId = id;
    return option;
  };

  if (!useGroups) {
    areas.forEach((area) => {
      selectEl.add(makeOption(area.name, area.area_id, 'area', area.area_id));
    });
  } else {
    if (areas.length) {
      const group = document.createElement('optgroup');
      group.label = t('Areas');
      areas.forEach((area) => {
        group.appendChild(makeOption(area.name, area.area_id, 'area', area.area_id));
      });
      selectEl.appendChild(group);
    }
    if (floors.length) {
      const group = document.createElement('optgroup');
      group.label = t('Floors');
      floors.forEach((floor) => {
        group.appendChild(
          makeOption(floor.name, `floor:${floor.floor_id}`, 'floor', floor.floor_id)
        );
      });
      selectEl.appendChild(group);
    }
    if (labels.length) {
      const group = document.createElement('optgroup');
      group.label = t('Labels');
      labels.forEach((label) => {
        group.appendChild(
          makeOption(label.name, `label:${label.label_id}`, 'label', label.label_id)
        );
      });
      selectEl.appendChild(group);
    }
  }

  if (currentSource?.kind && currentSource?.id) {
    const expectedValue =
      currentSource.kind === 'area'
        ? currentSource.id
        : `${currentSource.kind}:${currentSource.id}`;
    const hasOption = [...selectEl.options].some(
      (option) =>
        option.dataset.sourceKind === currentSource.kind &&
        option.dataset.sourceId === currentSource.id
    );
    if (!hasOption) {
      const info = describeDynamicPageSource(currentSource, {
        areas: registry?.areas || state.AREAS,
        floors: registry?.floors || state.FLOORS,
        labels: registry?.labels || state.LABELS,
      });
      selectEl.add(
        makeOption(
          info?.name || currentSource.id,
          expectedValue,
          currentSource.kind,
          currentSource.id
        )
      );
    }
    selectEl.value = expectedValue;
  }
}

function readSelectedPageSource(selectEl, registry) {
  const value = selectEl?.value || '';
  if (!value) return null;
  const selectedOption = selectEl.selectedOptions?.[0];
  if (selectedOption?.dataset?.sourceKind && selectedOption?.dataset?.sourceId) {
    return normalizePageSource({
      kind: selectedOption.dataset.sourceKind,
      id: selectedOption.dataset.sourceId,
    });
  }
  if (value.startsWith('floor:')) {
    return normalizePageSource({ kind: 'floor', id: value.slice('floor:'.length) });
  }
  if (value.startsWith('label:')) {
    return normalizePageSource({ kind: 'label', id: value.slice('label:'.length) });
  }
  if (registry?.areas?.some((entry) => entry.area_id === value) || state.AREAS?.[value]) {
    return normalizePageSource({ kind: 'area', id: value });
  }
  return null;
}

async function convertDynamicPageToManual(tabId) {
  const config = ensureQuickAccessConfig();
  const tab = config.customTabs.find((entry) => entry.id === tabId);
  if (!tab || !isDynamicPage(tab)) return { success: false };
  const resolvedIds = getResolvedQuickAccessTabEntityIds(tab, config);
  const nextConfig = setQuickAccessViewSource(config, tabId, null, { entityIds: resolvedIds });
  const result = await setQuickAccessConfig(nextConfig);
  if (result.success) {
    dialogs.showToast(t('Page converted to manual'), 'info', 1800);
  }
  return result;
}

function closeEditPageSourceModal() {
  const modal = document.getElementById('edit-page-source-modal');
  if (modal) void dialogs.closeDialog(modal, { remove: true, animate: false });
}

function showEditPageSourceModal(tabId) {
  closeEditPageSourceModal();
  const config = ensureQuickAccessConfig();
  const tab = config.customTabs.find((entry) => entry.id === tabId);
  if (!tab) return;

  const modal = document.createElement('div');
  modal.id = 'edit-page-source-modal';
  modal.className = 'modal edit-page-source-modal';
  modal.setAttribute('aria-labelledby', 'edit-page-source-title');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h2 id="edit-page-source-title">${utils.escapeHtml(t('Page sync'))}</h2>
        <button class="close-btn" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
      </div>
      <div class="modal-body">
        <p class="workflow-description">${utils.escapeHtml(
          t('Entities added or removed in Home Assistant will update this page automatically.')
        )}</p>
        <div class="form-group">
          <label for="edit-page-source-select">${utils.escapeHtml(t('Sync source'))}</label>
          <select id="edit-page-source-select" class="form-control"></select>
        </div>
      </div>
      <div class="modal-footer">
        <button id="edit-page-source-unlink-btn" type="button" class="btn btn-secondary">${utils.escapeHtml(t('Convert to manual page'))}</button>
        <button id="edit-page-source-cancel-btn" type="button" class="btn btn-secondary btn-neutral">${utils.escapeHtml(t('Cancel'))}</button>
        <button id="edit-page-source-save-btn" type="button" class="btn btn-primary">${utils.escapeHtml(t('Save'))}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);

  const selectEl = modal.querySelector('#edit-page-source-select');
  const unlinkBtn = modal.querySelector('#edit-page-source-unlink-btn');
  const cancelBtn = modal.querySelector('#edit-page-source-cancel-btn');
  const saveBtn = modal.querySelector('#edit-page-source-save-btn');
  const closeBtn = modal.querySelector('.close-btn');

  let registry = {
    areas: Object.values(state.AREAS || {}),
    floors: Object.values(state.FLOORS || {}),
    labels: Object.values(state.LABELS || {}),
    entities: state.ENTITY_REGISTRY || [],
    devices: state.DEVICE_REGISTRY || [],
  };
  populatePageSourceSelect(selectEl, registry, { currentSource: tab.source || null });

  let inFlight = false;
  const setInFlight = (busy) => {
    inFlight = busy;
    [...modal.querySelectorAll('select, button')].forEach((control) => {
      control.disabled = busy;
    });
  };
  const close = () => {
    if (!inFlight) void dialogs.closeDialog(modal, { remove: true });
  };

  unlinkBtn.onclick = async () => {
    if (inFlight) return;
    setInFlight(true);
    const result = await convertDynamicPageToManual(tabId);
    if (result.success) {
      void dialogs.closeDialog(modal, { remove: true });
      return;
    }
    if (modal.isConnected) setInFlight(false);
  };

  saveBtn.onclick = async () => {
    if (inFlight) return;
    const nextSource = readSelectedPageSource(selectEl, registry);
    if (!nextSource) return;
    setInFlight(true);
    const latestConfig = ensureQuickAccessConfig();
    const latestTab = latestConfig.customTabs.find((entry) => entry.id === tabId);
    const resolvedIds = resolveDynamicPageEntities(
      { ...(latestTab || tab), source: nextSource },
      {
        states: state.STATES,
        areas: registry.areas,
        floors: registry.floors,
        labels: registry.labels,
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        customEntityNames: latestConfig?.customEntityNames,
      }
    );
    const nextConfig = setQuickAccessViewSource(latestConfig, tabId, nextSource, {
      entityIds: resolvedIds,
    });
    const result = await setQuickAccessConfig(nextConfig);
    if (result.success) {
      dialogs.showToast(t('Page sync updated'), 'success', 1600);
      void dialogs.closeDialog(modal, { remove: true });
      return;
    }
    if (modal.isConnected) setInFlight(false);
  };
  cancelBtn.onclick = close;
  closeBtn.onclick = close;

  dialogs.openDialog(modal, {
    display: null,
    initialFocus: selectEl,
    dismiss: close,
  });

  if (websocket.isConnected?.()) {
    Promise.all([
      loadRoomRegistry(websocket).catch(() => null),
      loadOptionalPageSources(websocket, {
        floors: registry.floors,
        labels: registry.labels,
      }),
    ])
      .then(([roomRegistry, optional]) => {
        if (!modal.isConnected) return;
        const selectedBefore = readSelectedPageSource(selectEl, registry) || tab.source || null;
        if (roomRegistry) {
          registry = {
            areas: roomRegistry.areas,
            entities: roomRegistry.entities,
            devices: roomRegistry.devices,
            floors: optional.floors,
            labels: optional.labels,
          };
        } else {
          registry = {
            ...registry,
            floors: optional.floors,
            labels: optional.labels,
          };
        }
        populatePageSourceSelect(selectEl, registry, { currentSource: selectedBefore });
      })
      .catch(() => {});
  }
}

// Teardown rather than a user-facing dismissal: this runs before re-opening the dialog and when
// reorganize mode exits, so it detaches immediately instead of animating out over a replacement.
function closeAddPageModal() {
  closeEditPageSourceModal();
  const modal = document.getElementById('add-page-modal');
  if (modal) void dialogs.closeDialog(modal, { remove: true, animate: false });
}

// `firstRun` is the Starter opened by the First-run wizard straight after sign-in: nobody asked for
// this dialog, so it says where the newcomer is and that the page can wait.
function showAddPageModal({ starter = false, firstRun = false } = {}) {
  closeAddPageModal();

  // The starter dialog fills the empty page on screen rather than adding one. Beside other pages
  // that page already has a name, which stays, and the dialog says it fills the page; as the only
  // page it is the first-run page, named after the room chosen.
  const activePage = starter ? getActiveQuickAccessTab(state.CONFIG) : null;
  const fillsNamedPage =
    !!activePage && !activePage.entityIds.length && (state.CONFIG.customTabs?.length ?? 0) > 1;
  const dialogTitle = fillsNamedPage ? t('Fill this page') : t('Add page');

  const modal = document.createElement('div');
  modal.id = 'add-page-modal';
  modal.className = 'modal add-page-modal';
  modal.setAttribute('aria-labelledby', 'add-page-title');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h2 id="add-page-title">${utils.escapeHtml(dialogTitle)}</h2>
        <button class="close-btn" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
      </div>
      <div class="modal-body">
        ${
          firstRun
            ? `<p id="add-page-intro" class="workflow-description">${utils.escapeHtml(
                t(
                  'Your connection is saved. Choose what goes on your first page. You can change it later.'
                )
              )}</p>`
            : ''
        }
        <div class="form-group">
          <label for="add-page-name">${utils.escapeHtml(t('Page name'))}</label>
          <input type="text" id="add-page-name" class="form-control" maxlength="40" value="${escapeHtmlAttribute(fillsNamedPage ? activePage.name : '')}" placeholder="${escapeHtmlAttribute(t('Enter page name'))}">
          <p id="add-page-name-error" class="form-help add-page-name-error" role="alert" hidden>${utils.escapeHtml(t('Enter page name'))}</p>
        </div>
        <div class="form-group" hidden>
          <span id="add-page-chips-label" class="form-label">${utils.escapeHtml(t('Quick picks'))}</span>
          <div class="qa-add-chips" role="group" aria-labelledby="add-page-chips-label"></div>
        </div>
      </div>
      <div class="modal-footer">
        <button id="add-page-cancel-btn" class="btn btn-secondary btn-neutral">${utils.escapeHtml(firstRun ? t('Skip for now') : t('Cancel'))}</button>
        <button id="add-page-save-btn" class="btn btn-primary">${utils.escapeHtml(dialogTitle)}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);

  const roomGroup = document.createElement('div');
  roomGroup.className = 'form-group room-dashboard';
  const roomLabel = document.createElement('label');
  roomLabel.htmlFor = 'add-page-room';
  roomLabel.textContent = t('Start with a room');
  const roomSelect = document.createElement('select');
  roomSelect.id = 'add-page-room';
  roomSelect.className = 'form-control';
  roomSelect.add(new Option(t('Empty page'), ''));
  const roomStatus = document.createElement('p');
  roomStatus.setAttribute('role', 'status');
  const roomEntities = document.createElement('div');
  roomEntities.className = 'room-entity-list';
  const loadRooms = document.createElement('button');
  loadRooms.type = 'button';
  loadRooms.className = 'btn btn-secondary';
  loadRooms.textContent = t('Load rooms');
  // The Starter in a home too big for one page: the rooms as a list to tick, each becoming a page
  // and each saying how much there is to control in it, in place of the one-room picker above.
  const roomsLabel = document.createElement('span');
  roomsLabel.id = 'add-page-rooms-label';
  roomsLabel.className = 'form-label';
  roomsLabel.textContent = t('Rooms');
  roomsLabel.hidden = true;
  const roomsHelp = document.createElement('p');
  roomsHelp.id = 'add-page-rooms-help';
  roomsHelp.textContent = t('Each room you select becomes a page.');
  roomsHelp.hidden = true;
  const roomChecks = document.createElement('div');
  roomChecks.className = 'starter-room-list';
  roomChecks.setAttribute('role', 'group');
  roomChecks.setAttribute('aria-labelledby', roomsLabel.id);
  roomChecks.setAttribute('aria-describedby', roomsHelp.id);
  roomChecks.hidden = true;
  const syncSourceLabel = document.createElement('label');
  syncSourceLabel.className = 'room-sync-source';
  const syncSourceCheckbox = document.createElement('input');
  syncSourceCheckbox.type = 'checkbox';
  syncSourceCheckbox.id = 'add-page-sync-source';
  const syncSourceText = document.createElement('span');
  syncSourceText.className = 'room-sync-source-text';
  syncSourceText.textContent = t('Keep in sync with Home Assistant');
  syncSourceLabel.append(syncSourceCheckbox, syncSourceText);
  syncSourceLabel.hidden = true;
  const syncSourceHint = document.createElement('p');
  syncSourceHint.className = 'room-sync-hint';
  syncSourceHint.textContent = t(
    'Entities added or removed in Home Assistant will update this page automatically.'
  );
  syncSourceHint.hidden = true;
  roomGroup.append(
    roomLabel,
    roomSelect,
    roomsLabel,
    roomsHelp,
    roomChecks,
    loadRooms,
    syncSourceLabel,
    syncSourceHint,
    roomStatus,
    roomEntities
  );
  const deviceSearch = document.createElement('input');
  deviceSearch.type = 'search';
  deviceSearch.className = 'form-control room-device-search';
  // Entity names and ids, not prose: no spelling squiggles or menus on them.
  deviceSearch.spellcheck = false;
  deviceSearch.setAttribute('autocapitalize', 'off');
  deviceSearch.placeholder = t('Search entities');
  deviceSearch.setAttribute('aria-label', t('Search entities'));
  // Under the list: how many rows a long list leaves out.
  const roomListNote = document.createElement('p');
  roomListNote.className = 'room-list-note';
  roomListNote.setAttribute('role', 'status');
  roomEntities.after(roomListNote);
  // The list as data: every entity the room (or "All entities") offers, named once, in name order,
  // and the ones ticked. A tick belongs to its entity, so it outlives a search that hides its row
  // and a long list that does not draw it.
  let listRows = [];
  let ticked = new Set();
  // What a row says under its name (pickerRowDescriber), for the list on screen.
  let describeRow = () => '';
  let statusBeforeNoMatches = null;
  const renderRoomRows = () => {
    const query = deviceSearch.value.trim();
    const matches = query
      ? filterEntityRows(
          listRows,
          query,
          (row) => row.name,
          (row) => row.id,
          // "Kitchen" finds the kitchen's rows in a list of the whole home.
          (row) => describeRow(row)
        )
      : listRows;
    roomEntities.replaceChildren(
      ...matches.slice(0, ROOM_LIST_MAX_ROWS).map((row) => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = row.id;
        checkbox.checked = ticked.has(row.id);
        const text = document.createElement('span');
        text.className = 'room-entity-text';
        const name = document.createElement('span');
        name.className = 'room-entity-name';
        name.textContent = row.name;
        text.appendChild(name);
        const detail = describeRow(row);
        if (detail) {
          const line = document.createElement('span');
          line.className = 'room-entity-detail';
          line.textContent = detail;
          // The space is for the row read as one name ("Garage door Garage · Cover").
          text.append(' ', line);
        }
        label.append(checkbox, text);
        return label;
      })
    );
    roomListNote.textContent =
      matches.length > ROOM_LIST_MAX_ROWS
        ? t('Showing the first {{shown}} of {{count}} entities. Type to narrow them.', {
            shown: formatNumber(ROOM_LIST_MAX_ROWS),
            count: formatNumber(matches.length),
          })
        : '';
    // Say so when the search matches nothing, and bring the previous hint back after.
    if (listRows.length && !matches.length) {
      statusBeforeNoMatches ??= roomStatus.textContent;
      roomStatus.textContent = t('No matching entities found.');
    } else if (statusBeforeNoMatches !== null) {
      roomStatus.textContent = statusBeforeNoMatches;
      statusBeforeNoMatches = null;
    }
  };
  let searchTimer = null;
  deviceSearch.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderRoomRows, ROOM_SEARCH_DELAY_MS);
  });
  deviceSearch.hidden = true;
  roomGroup.insertBefore(deviceSearch, roomEntities);
  // With no room chosen the starter lists every entity Home Assistant has: persons, automations,
  // updates and zones among them. It opens on the ones a first page is made of, and this shows the
  // rest.
  const showAllLabel = document.createElement('label');
  showAllLabel.className = 'room-show-all';
  const showAll = document.createElement('input');
  showAll.type = 'checkbox';
  showAllLabel.append(showAll, document.createTextNode(t('Show all entities')));
  showAllLabel.hidden = true;
  roomGroup.insertBefore(showAllLabel, deviceSearch);
  modal.querySelector('.modal-body').appendChild(roomGroup);
  let registry = null;
  let availableStates = state.STATES;
  // What the Starter opens on in this home (planStarter), once its rooms have loaded.
  let starterPlan = null;
  // The Starter's own choice for the list on screen, in the order it made it.
  let suggestedIds = [];
  const preview = document.createElement('div');
  preview.className = 'room-dashboard-preview';
  // Only the count is announced. The rows under it are rebuilt on every toggle, and a live region
  // around them read up to ten of them out again each time. The count stays in the page for the
  // dialog's whole life, so its text changes in place: a live region that is inserted together
  // with its text is announced unreliably.
  const title = document.createElement('p');
  title.setAttribute('role', 'status');
  preview.appendChild(title);
  const clearPreviewRows = () => {
    while (preview.lastChild !== title) preview.lastChild.remove();
  };
  roomGroup.appendChild(preview);
  // What the page gets: the ticked entities of this list, searched away or not. Lights and
  // switches first and media players last, and within a kind what was suggested (what is on, what
  // was used lately) before what the person added from the list.
  const selectedIds = () => {
    const suggested = suggestedIds.filter((id) => ticked.has(id));
    const added = listRows
      .filter((row) => ticked.has(row.id) && !suggested.includes(row.id))
      .map((row) => row.id);
    return orderForPage([...suggested, ...added]);
  };
  // With two or more rooms ticked there is a page for each, filled with the Starter's choice for
  // that room. One room, or none, is the single page whose list is on screen.
  // The room that was on screen when a second one was ticked keeps what the person chose for it
  // there (its entities, and a name they typed): {areaId, name, ids, ticked}.
  let keptPage = null;
  const tickedRooms = () =>
    roomChecks.hidden
      ? []
      : [...roomChecks.querySelectorAll('input:checked')].map((box) =>
          starterPlan.rooms.find((room) => room.areaId === box.value)
        );
  const getSelectedSource = () => readSelectedPageSource(roomSelect, registry);
  const getSyncedPreviewIds = (source) => {
    if (!source || !registry) return [];
    return resolveDynamicPageEntities(
      { source, entityIds: [] },
      {
        states: availableStates,
        areas: registry.areas,
        floors: registry.floors || [],
        labels: registry.labels || [],
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        customEntityNames: state.CONFIG?.customEntityNames,
      }
    );
  };
  const roomPages = () => {
    const rooms = tickedRooms();
    if (rooms.length < 2) return [];
    const syncRooms = syncSourceCheckbox.checked && !syncSourceLabel.hidden;
    return rooms.map((room) => {
      const source = syncRooms ? { kind: 'area', id: room.areaId } : null;
      if (keptPage?.areaId === room.areaId) {
        return {
          name: keptPage.name || room.name,
          entityIds: source ? getSyncedPreviewIds(source) : keptPage.ids,
          ...(source ? { source } : {}),
        };
      }
      if (source) {
        return {
          name: room.name,
          entityIds: getSyncedPreviewIds(source),
          source,
        };
      }
      const ids = entitiesForArea(room.areaId, registry.entities, registry.devices, availableStates)
        .map((id) => ({ id, name: utils.getEntityDisplayName(availableStates[id]) }))
        .sort((a, b) => compareNames(a.name, b.name))
        .map((row) => row.id);
      return {
        name: room.name,
        entityIds: starterPageEntityIds(ids, registry.entities, availableStates),
      };
    });
  };
  const entityCount = (count) =>
    count === 1 ? t('1 entity') : t('{{count}} entities', { count: formatNumber(count) });
  const updatePreview = () => {
    const pages = roomPages();
    if (pages.length) {
      title.textContent = t('Page preview: {{count}} pages', {
        count: formatNumber(pages.length),
      });
      clearPreviewRows();
      pages.forEach((page) => {
        const tile = document.createElement('div');
        tile.className = 'room-preview-tile';
        tile.textContent = `${page.name} — ${entityCount(page.entityIds.length)}`;
        preview.appendChild(tile);
      });
      return;
    }
    const activeSource =
      syncSourceCheckbox.checked && !syncSourceLabel.hidden ? getSelectedSource() : null;
    const selected = activeSource ? getSyncedPreviewIds(activeSource) : selectedIds();
    title.textContent =
      selected.length === 1
        ? t('Page preview: 1 entity')
        : t('Page preview: {{count}} entities', { count: formatNumber(selected.length) });
    clearPreviewRows();
    selected.slice(0, 8).forEach((value) => {
      const tile = document.createElement('div');
      tile.className = 'room-preview-tile';
      const entity = availableStates[value];
      tile.textContent = `${utils.getEntityDisplayName(entity)} — ${utils.getEntityDisplayState(entity)}`;
      preview.appendChild(tile);
    });
    const remaining = selected.length - 8;
    if (remaining > 0) {
      const more = document.createElement('p');
      more.textContent =
        remaining === 1
          ? t('And 1 more entity')
          : t('And {{count}} more entities', { count: formatNumber(remaining) });
      preview.appendChild(more);
    }
  };
  const syncManualListVisibility = () => {
    const several = tickedRooms().length > 1;
    const syncedSingle = !several && syncSourceCheckbox.checked && !syncSourceLabel.hidden;
    syncSourceHint.hidden = !syncSourceCheckbox.checked || syncSourceLabel.hidden;
    if (several) return;
    roomEntities.hidden = syncedSingle;
    roomListNote.hidden = syncedSingle;
    roomStatus.hidden = syncedSingle;
    deviceSearch.hidden = syncedSingle || !listRows.length;
    if (syncedSingle) showAllLabel.hidden = true;
  };
  syncSourceCheckbox.addEventListener('change', () => {
    syncManualListVisibility();
    updatePreview();
  });
  roomEntities.addEventListener('change', (event) => {
    const box = event.target;
    if (box?.type !== 'checkbox') return;
    if (box.checked) ticked.add(box.value);
    else ticked.delete(box.value);
    updatePreview();
  });
  // Showing more or fewer entities rebuilds the list but keeps the ticks: what was ticked stays
  // ticked and what was cleared stays cleared, and an entity the list stops showing keeps its tick
  // (out of the page and the preview while hidden) for when it is shown again.
  showAll.addEventListener('change', () => {
    const keptTicks = ticked;
    // The status line (rooms unavailable, say) is about the rooms, not about this list.
    const status = roomStatus.textContent;
    roomSelect.onchange();
    roomStatus.textContent = status;
    ticked = keptTicks;
    renderRoomRows();
    updatePreview();
  });
  // Remember the name we filled in from a room so a name the user typed is never overwritten.
  let autoFilledName = '';
  loadRooms.onclick = async () => {
    // Pressed from the keyboard, the button is about to be disabled, which drops focus to <body>.
    // It gets focus back if it is still there (as Retry), and the room picker it filled if not.
    const pressedWithFocus = document.activeElement === loadRooms;
    const enableControls = dialogs.disableControlsKeepingFocus([
      loadRooms,
      starter ? saveBtn : null,
    ]);
    roomStatus.textContent = t('Loading rooms...');
    try {
      if (starter) {
        if (!websocket.isConnected()) roomStatus.textContent = t('Connecting to Home Assistant...');
        if (!(await waitForRoomConnection(websocket, () => modal.isConnected))) return;
        roomStatus.textContent = t('Loading rooms...');
        const response = await websocket.request({ type: 'get_states' });
        if (response?.success === false || !Array.isArray(response?.result))
          throw new Error('states unavailable');
        availableStates = Object.fromEntries(
          response.result.map((entity) => [entity.entity_id, entity])
        );
      }
      let registryUnavailable = false;
      try {
        registry = await loadRoomRegistry(websocket);
      } catch (error) {
        if (!starter) throw error;
        // State access does not require administrator registry permissions.
        registry = { areas: [], entities: [], devices: [] };
        registryUnavailable = true;
      }
      const optionalSources = registryUnavailable
        ? { floors: [], labels: [] }
        : await loadOptionalPageSources(websocket, {
            floors: Object.values(state.FLOORS || {}),
            labels: Object.values(state.LABELS || {}),
          });
      registry.floors = optionalSources.floors;
      registry.labels = optionalSources.labels;
      if (!modal.isConnected) return;
      if (!registryUnavailable) {
        if (registry.areas.length && !Object.keys(state.AREAS || {}).length) {
          state.setAreas(Object.fromEntries(registry.areas.map((a) => [a.area_id, a])));
        }
        if (registry.floors.length && !Object.keys(state.FLOORS || {}).length) {
          state.setFloors(Object.fromEntries(registry.floors.map((f) => [f.floor_id, f])));
        }
        if (registry.labels.length && !Object.keys(state.LABELS || {}).length) {
          state.setLabels(Object.fromEntries(registry.labels.map((l) => [l.label_id, l])));
        }
        if (registry.entities.length && !state.ENTITY_REGISTRY?.length) {
          state.setEntityRegistry(registry.entities);
        }
        if (registry.devices.length && !state.DEVICE_REGISTRY?.length) {
          state.setDeviceRegistry(registry.devices);
        }
      }
      if (!starter) availableStates = state.STATES;
      registry.areas.sort((a, b) => compareNames(a.name, b.name));
      const hasExtraSources = registry.floors.length > 0 || registry.labels.length > 0;
      roomLabel.textContent = hasExtraSources
        ? t('Start with a room, floor, or label')
        : t('Start with a room');
      populatePageSourceSelect(roomSelect, registry, {
        includeEmptyOption: true,
        emptyLabel: starter ? t('All entities') : t('Empty page'),
      });
      roomEntities.replaceChildren();
      const hasAnySource =
        registry.areas.length > 0 || registry.floors.length > 0 || registry.labels.length > 0;
      roomStatus.textContent = hasAnySource ? '' : t('No rooms found in Home Assistant.');
      loadRooms.hidden = true;
      if (starter) {
        starterPlan = planStarter(
          registry.areas,
          registry.entities,
          registry.devices,
          availableStates,
          compareNames
        );
        if (fillsNamedPage) {
          // Not the home's first page: the other pages already hold what they hold, so this one
          // starts from one room, the way Add page does, and not from the whole home.
          starterPlan = { ...starterPlan, mode: 'room', startAreaId: starterPlan.busiestAreaId };
        }
        showRoomChecks(starterPlan.mode === 'rooms');
        // The quick picks are this home's rooms, the ones with the most to control. The list of
        // rooms to tick already is every one of them, so there they are left out.
        showQuickPicks(
          starterPlan.mode === 'rooms'
            ? []
            : starterQuickPicks(starterPlan.rooms).map((room) => ({
                name: room.name,
                areaId: room.areaId,
              }))
        );
        // A small home opens on all of it and a home with no rooms on a choice from all of it;
        // both are the list with no room chosen.
        roomSelect.value = starterPlan.startAreaId;
        roomSelect.onchange();
        if (registryUnavailable) {
          roomStatus.textContent = t('Rooms are unavailable. Choose from your entities instead.');
        } else if (!registry.areas.length) {
          roomStatus.textContent = t(
            'No rooms are set up in Home Assistant yet. Choose from your entities instead.'
          );
        }
        saveBtn.disabled = false;
      } else if (registry.areas.length) {
        // Add page in a home with rooms: its quick picks are those rooms too, once they are in.
        // A likely name that is no room of this home ("Office") would name the page and leave
        // the room that was chosen, and its entities, as they were. Any room can start a page
        // here, so the ones with nothing to control are picks too, after the ones with something.
        const controls = new Map(
          planStarter(
            registry.areas,
            registry.entities,
            registry.devices,
            availableStates,
            compareNames
          ).rooms.map((room) => [room.areaId, room.count])
        );
        showQuickPicks(
          starterQuickPicks(
            registry.areas.map((area) => ({
              areaId: area.area_id,
              name: area.name,
              count: controls.get(area.area_id) || 0,
            }))
          ).map((room) => ({ name: room.name, areaId: room.areaId }))
        );
      }
    } catch (error) {
      if (!modal.isConnected) return;
      if (error?.code === 'registry_unavailable') {
        // Home Assistant refused the request; retrying cannot succeed without new permissions.
        roomStatus.textContent = error.message;
        loadRooms.hidden = true;
        return;
      }
      roomStatus.textContent = t(
        'Could not load rooms. Check your connection and permissions, then retry.'
      );
      loadRooms.textContent = t('Retry');
    } finally {
      // A failed load must not leave the dialog unable to save: an empty page is still a page.
      if (!submissionInFlight) {
        enableControls();
        // A hidden button cannot keep focus; the person has not moved on if focus has gone nowhere.
        const active = document.activeElement;
        const lost = !active || active === document.body || active === loadRooms;
        if (pressedWithFocus && loadRooms.hidden && modal.isConnected && lost) {
          (roomChecks.hidden ? roomSelect : roomChecks.querySelector('input'))?.focus();
        }
      }
    }
  };
  roomSelect.onchange = () => {
    // Reconnect replaces the state map while an existing dialog can stay open.
    // Starter mode owns its explicit get_states snapshot instead.
    if (!starter) availableStates = state.STATES;
    roomEntities.replaceChildren();
    roomListNote.textContent = '';
    title.textContent = '';
    clearPreviewRows();
    statusBeforeNoMatches = null;
    // A different room is a different list; ticks from the last one do not follow it.
    listRows = [];
    ticked = new Set();
    describeRow = () => '';
    suggestedIds = [];
    if ((!roomSelect.value && !starter) || !registry) {
      roomStatus.textContent = '';
      deviceSearch.hidden = true;
      syncSourceLabel.hidden = true;
      syncSourceHint.hidden = true;
      roomEntities.hidden = false;
      roomListNote.hidden = false;
      roomStatus.hidden = false;
      return;
    }
    const selectedSource = getSelectedSource();
    syncSourceLabel.hidden = !selectedSource;
    const sourceInfo = selectedSource
      ? describeDynamicPageSource(selectedSource, {
          areas: registry.areas,
          floors: registry.floors || [],
          labels: registry.labels || [],
        })
      : null;
    if (!input.value.trim() || input.value === autoFilledName) {
      setPageName(sourceInfo?.name || (starter ? t('My entities') : ''));
      autoFilledName = input.value;
    }
    const unscoped = !selectedSource && starter;
    let ids = [];
    if (unscoped) {
      ids = selectableEntityIds(availableStates, registry.entities);
    } else if (selectedSource?.kind === 'floor') {
      ids = entitiesForFloor(selectedSource.id, {
        areas: registry.areas,
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        states: availableStates,
      });
    } else if (selectedSource?.kind === 'label') {
      ids = entitiesForLabel(selectedSource.id, {
        entityRegistry: registry.entities,
        deviceRegistry: registry.devices,
        states: availableStates,
      });
    } else if (selectedSource?.kind === 'area') {
      ids = entitiesForArea(
        selectedSource.id,
        registry.entities,
        registry.devices,
        availableStates
      );
    }
    // Only the controllable kinds, unless asked for more or there is nothing else to show.
    // The kinds of entity a first page is made of (room-dashboard.js) are listed first.
    const controllableIds = ids.filter((id) => PAGE_CONTROL_DOMAINS.includes(getEntityDomain(id)));
    showAllLabel.hidden = !unscoped || controllableIds.length === ids.length;
    if (unscoped && !showAll.checked && controllableIds.length) ids = controllableIds;
    let emptySourceMessage = t('No available entities in this room.');
    if (selectedSource?.kind === 'floor') {
      emptySourceMessage = t('No available entities on this floor.');
    } else if (selectedSource?.kind === 'label') {
      emptySourceMessage = t('No available entities with this label.');
    }
    roomStatus.textContent = ids.length ? t('Choose the entities to include.') : emptySourceMessage;
    // Each name is worked out once: sorting asked for it again at every comparison.
    listRows = ids
      .map((id) => {
        const name = utils.getEntityDisplayName(availableStates[id]);
        return { id, name };
      })
      .sort((a, b) => compareNames(a.name, b.name));
    // Under each name: its room and what kind of entity it is. One room's list leaves the room
    // out, which every row of it would repeat.
    const areaNames = new Map(registry.areas.map((entry) => [entry.area_id, entry.name]));
    const includeRoomInDetail = unscoped || selectedSource?.kind !== 'area';
    const areaIds = includeRoomInDetail
      ? entityAreaIds(registry.entities, registry.devices)
      : new Map();
    describeRow = pickerRowDescriber(listRows, {
      roomOf: (id) => areaNames.get(areaIds.get(id)),
      kindOf: (id) => utils.getEntityTypeDescription(availableStates[id]),
    });
    // Suggest available devices you can control; sensors, buttons and a device's own settings
    // stay optional. A small home's Starter suggests all of them, and everything else a page of
    // eight (starterPageEntityIds says which eight).
    const sortedIds = listRows.map((row) => row.id);
    const everything = unscoped && starterPlan?.mode === 'everything';
    suggestedIds = starterPageEntityIds(
      sortedIds,
      registry.entities,
      availableStates,
      everything ? Infinity : STARTER_PAGE_SIZE
    );
    ticked = new Set(suggestedIds);
    // What is suggested heads the list, in the order the page will have it, and the rest follows
    // by name: in a long list the ticks would otherwise be scattered through rows that are not
    // even drawn.
    const rowsById = new Map(listRows.map((row) => [row.id, row]));
    listRows = [
      ...suggestedIds.map((id) => rowsById.get(id)),
      ...listRows.filter((row) => !ticked.has(row.id)),
    ];
    deviceSearch.hidden = !ids.length;
    renderRoomRows();
    syncManualListVisibility();
    updatePreview();
  };
  const input = modal.querySelector('#add-page-name');
  const nameError = modal.querySelector('#add-page-name-error');
  const clearNameError = () => {
    nameError.hidden = true;
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  };
  // A name filled in for the person (a room, a quick pick) answers a missing-name error the way
  // typing one would, since setting .value fires no input event. An empty fill is still missing.
  const setPageName = (name) => {
    input.value = name;
    if (name.trim()) clearNameError();
  };
  const saveBtn = modal.querySelector('#add-page-save-btn');
  const cancelBtn = modal.querySelector('#add-page-cancel-btn');
  const closeBtn = modal.querySelector('.close-btn');

  // The Starter's room list. Ticking one room, or none, leaves the dialog as it is for one page:
  // its name, and its entities to choose from. Two or more are a page each, named after the room
  // and filled for it, so the name field and the one list give way to the list of pages.
  const nameGroup = input.closest('.form-group');
  function showRoomChecks(show) {
    roomChecks.hidden = !show;
    roomsLabel.hidden = !show;
    roomsHelp.hidden = !show;
    roomLabel.hidden = show;
    roomSelect.hidden = show;
    roomChecks.replaceChildren(
      ...(show ? starterPlan.rooms : []).map((room) => {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = room.areaId;
        checkbox.checked = room.areaId === starterPlan.startAreaId;
        const name = document.createElement('span');
        name.className = 'starter-room-name';
        name.textContent = room.name;
        const count = document.createElement('span');
        count.className = 'starter-room-count';
        count.textContent =
          room.count === 1
            ? t('1 control')
            : t('{{count}} controls', { count: formatNumber(room.count) });
        // The space is for the row read as one name ("Attic 11 controls"); it takes no room.
        label.append(checkbox, name, ' ', count);
        return label;
      })
    );
    // A long list of rooms scrolls in its own box, so the entities and the preview under it stay
    // within reach; the room it starts on (not always the first) is brought into view in it.
    const startRow = roomChecks.querySelector('input:checked')?.closest('label');
    if (startRow) {
      const offset = startRow.getBoundingClientRect().top - roomChecks.getBoundingClientRect().top;
      roomChecks.scrollTop += offset - (roomChecks.clientHeight - startRow.offsetHeight) / 2;
    }
  }
  let showingSeveralRooms = false;
  const syncRoomTicks = () => {
    const rooms = tickedRooms();
    const several = rooms.length > 1;
    const wasSeveral = showingSeveralRooms;
    showingSeveralRooms = several;
    if (several && !wasSeveral) {
      const typedName = input.value.trim() !== autoFilledName.trim() ? input.value.trim() : '';
      keptPage = roomSelect.value
        ? { areaId: roomSelect.value, name: typedName, ids: selectedIds(), ticked }
        : null;
    }
    if (keptPage && !rooms.some((room) => room.areaId === keptPage.areaId)) keptPage = null;
    [nameGroup, roomEntities, roomListNote, roomStatus].forEach((element) => {
      element.hidden = several;
    });
    saveBtn.textContent = several
      ? t('Add {{count}} pages', { count: formatNumber(rooms.length) })
      : dialogTitle;
    if (several) {
      clearNameError();
      deviceSearch.hidden = true;
      showAllLabel.hidden = true;
      syncSourceLabel.hidden = false;
      syncSourceHint.hidden = !syncSourceCheckbox.checked;
      updatePreview();
      return;
    }
    // Back to one page: the room that is left, or every entity with none.
    roomSelect.value = rooms[0]?.areaId || '';
    roomSelect.onchange();
    if (keptPage) {
      // The room that is left is the one the person had edited: its ticks are as they left them.
      ({ ticked } = keptPage);
      keptPage = null;
      renderRoomRows();
      updatePreview();
    }
  };
  roomChecks.addEventListener('change', syncRoomTicks);

  let submissionInFlight = false;
  const setSubmissionInFlight = (inFlight) => {
    submissionInFlight = inFlight;
    [...modal.querySelectorAll('input, select, button')].forEach((control) => {
      if (control) control.disabled = inFlight;
    });
  };
  // The launcher the focus trap remembered can be gone by the time the dialog closes: the empty
  // dashboard's button goes with the page it filled, and leaving reorganize mode redraws the
  // header. Fall back so keyboard focus is not dropped.
  const restoreLauncherFocus = () => {
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const addPage = document.querySelector('.qa-tab-add');
      // Outside reorganize mode the launcher that went away was the empty dashboard's button, and
      // the page it filled is where the person is now.
      if (editState.isReorganizeMode && addPage) addPage.focus();
      else focusActiveQuickAccessPage();
    }, 0);
  };
  const closeOptions = {
    remove: true,
    onClosed: () => {
      clearTimeout(searchTimer);
      restoreLauncherFocus();
    },
  };
  const close = () => {
    if (!submissionInFlight) void dialogs.closeDialog(modal, closeOptions);
  };
  const submit = async () => {
    if (submissionInFlight || saveBtn.disabled) return;
    const name = (input?.value || '').trim();
    // Pages for several rooms are named after their rooms.
    if (!name && roomPages().length < 2) {
      // Say what is missing, in words and in the field's own state, and put the caret there.
      nameError.hidden = false;
      input?.setAttribute('aria-invalid', 'true');
      input?.setAttribute('aria-describedby', nameError.id);
      input?.focus();
      return;
    }
    setSubmissionInFlight(true);
    const pages = roomPages();
    let payloadPages = pages;
    if (!payloadPages.length) {
      const source =
        syncSourceCheckbox.checked && !syncSourceLabel.hidden ? getSelectedSource() : null;
      const entityIds = source
        ? resolveDynamicPageEntities(
            { source, entityIds: selectedIds() },
            {
              states: availableStates,
              areas: registry?.areas || [],
              floors: registry?.floors || [],
              labels: registry?.labels || [],
              entityRegistry: registry?.entities || [],
              deviceRegistry: registry?.devices || [],
              customEntityNames: state.CONFIG?.customEntityNames,
            }
          )
        : selectedIds();
      payloadPages = [{ name, entityIds, ...(source ? { source } : {}) }];
    }
    const result = await createQuickAccessPages(payloadPages, { fillEmptyPage: starter });
    if (result.success) {
      void dialogs.closeDialog(modal, closeOptions);
      return;
    }
    if (modal.isConnected) {
      setSubmissionInFlight(false);
      // With several rooms ticked the name field is hidden, and a hidden field takes no focus.
      (pages.length ? saveBtn : input)?.focus();
    }
  };

  // Quick picks: a name for the page and, where the home has a room for it, that room's entities,
  // in one click. They are the home's own rooms once those have loaded: "Office" in a home with
  // no office only renamed the page and left another room's entities ticked. Until then, and in
  // a home with no rooms, Add page offers likely names, which name the page and no more; the
  // Starter is a newcomer's first dialog and offers nothing until the rooms are in.
  const chipsRow = modal.querySelector('.qa-add-chips');
  function showQuickPicks(picks) {
    chipsRow.replaceChildren(
      ...picks.map(({ name, areaId }) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'qa-add-chip';
        chip.dataset.name = name;
        if (areaId) chip.dataset.area = areaId;
        chip.textContent = name;
        return chip;
      })
    );
    chipsRow.closest('.form-group').hidden = !picks.length;
  }
  showQuickPicks(starter ? [] : QUICK_ACCESS_PAGE_PRESETS.map((preset) => ({ name: t(preset) })));
  chipsRow.addEventListener('click', (event) => {
    const chip = event.target.closest?.('.qa-add-chip');
    if (!chip || !input) return;
    setPageName(chip.dataset.name || chip.textContent || '');
    // One of the home's rooms is that room, by its id: two rooms can share a name. A likely name
    // (shown only while no rooms are known) names the page and no more.
    const area =
      chip.dataset.area && registry?.areas.find((entry) => entry.area_id === chip.dataset.area);
    if (area) {
      // The name came from a room, whether or not the room was already the one chosen: a room
      // chosen after this renames the page, as it does after any name the dialog filled in.
      const chipName = input.value;
      autoFilledName = chipName;
      if (roomSelect.value !== area.area_id) {
        roomSelect.value = area.area_id;
        roomSelect.onchange();
        setPageName(chipName);
        autoFilledName = chipName;
      }
    }
    input.focus();
  });

  if (saveBtn) saveBtn.onclick = submit;
  if (cancelBtn) cancelBtn.onclick = close;
  if (closeBtn) closeBtn.onclick = close;

  if (input) input.addEventListener('input', clearNameError);

  // The page name is where typing starts; Enter in it (or in the device search) adds the page.
  dialogs.openDialog(modal, {
    display: null,
    initialFocus: input,
    ...(firstRun ? { describedBy: 'add-page-intro' } : {}),
    dismiss: close,
    onEnter: (event) => {
      if (event.target === input) void submit();
    },
  });
  if (starter || websocket.isConnected?.()) void loadRooms.onclick();
}

// Puts a saved layout back: one picked in Restore dashboard, or the step Undo goes back to (`undo`).
async function restoreDashboard(layout, { activeTabId, undo = false } = {}) {
  if (pendingQuickAccessWrites)
    throw new Error(t('Wait for the current dashboard save to finish.'));
  const current = normalizeQuickAccessConfig(state.CONFIG);
  const next = normalizeQuickAccessConfig({ ...state.CONFIG, ...dashboardSnapshot(layout) });
  // Return to the page the layout was saved on, else stay put, else land on the page now in the
  // current page's position rather than jumping to the first one.
  const tabIds = next.customTabs.map((tab) => tab.id);
  const currentIndex = current.customTabs.findIndex((tab) => tab.id === current.activeTabId);
  next.activeTabId =
    [activeTabId, current.activeTabId].find((id) => tabIds.includes(id)) ??
    tabIds[Math.min(Math.max(currentIndex, 0), tabIds.length - 1)];
  // The layout this replaces gets a restore point of its own, however soon after an edit it comes.
  await persistAuthoritativeConfig(next, { wholeLayout: true, undone: undo });
  renderQuickAccessConfigState();
  if (state.CONFIG?.activeTabId !== current.activeTabId) {
    window.dispatchEvent(new CustomEvent('desktop-companion-page-changed'));
  }
}

export {
  convertDynamicPageToManual,
  showEditPageSourceModal,
  closeAddPageModal,
  showAddPageModal,
  restoreDashboard,
};
