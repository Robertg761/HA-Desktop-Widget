/** Edit comparison graph series, ranges and layout in Quick Access. */
import state from '../state.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, t } from '../i18n.js';
import { compareNames, formatList } from '../format.js';
import { renderEntityIcon } from '../entity-icons.js';
import { getActiveQuickAccessTab } from '../quick-access-tabs.js';
import {
  COMPARISON_GRAPH_HOURS_OPTIONS,
  COMPARISON_GRAPH_SPAN_OPTIONS,
  MAX_COMPARISON_GRAPH_SERIES,
  addComparisonGraph,
  normalizeComparisonGraphHours,
  normalizeComparisonGraphSpan,
  getGraphSeriesAttribute,
  getSeriesColorSlot,
  groupSeriesByUnit,
  isGraphableEntity,
  readGraphSeriesUnit,
  removeComparisonGraph,
  updateComparisonGraph,
} from '../comparison-graphs.js';
import { entityDetailModalClosers } from './entities.js';
import { ensureQuickAccessConfig, setQuickAccessConfig } from './dashboard-config.js';
import { getComparisonGraphById } from './graphs.js';
import { renderQuickControls } from './callbacks.js';
import { createEntityDetailModal } from './dialogs.js';

/**
 * The unit a series is measured in, falling back to the Home Assistant temperature unit for
 * attribute-backed entities that don't declare one.
 *
 * @param {?Object} entity
 * @returns {string} e.g. `°C`, or an empty string when unknown.
 */
function getGraphSeriesUnitFor(entity) {
  return readGraphSeriesUnit(entity, {
    fallbackTemperatureUnit: state.UNIT_SYSTEM?.temperature || '',
  });
}

// A weather integration is usually named something like "Forecast Home", which says nothing about
// the outside temperature it provides — the one series a comparison graph most often wants. These
// aliases make it findable by the words people actually type.
const GRAPH_SEARCH_ALIASES = {
  weather: 'outside outdoor weather forecast temperature',
  climate: 'thermostat climate temperature',
};

/**
 * Extra search terms for an entity, so it can be found by what it measures rather than only by its
 * name.
 *
 * @param {Object} entity
 * @returns {string} Space-separated aliases, or an empty string.
 */
function getGraphSearchAlias(entity) {
  const domain = typeof entity?.entity_id === 'string' ? entity.entity_id.split('.')[0] : '';
  return GRAPH_SEARCH_ALIASES[domain] || '';
}

/**
 * Persists a config that contains comparison graph changes, then re-renders the grid.
 *
 * @param {Object} nextConfig
 * @returns {Promise<Object>}
 */
function persistComparisonGraphConfig(nextConfig) {
  const persistence = setQuickAccessConfig(nextConfig, { render: false });
  renderQuickControls();
  return persistence;
}

/**
 * Creates an empty comparison graph in the active view and opens its editor.
 *
 * @returns {Promise<void>}
 */
async function addComparisonGraphTile() {
  const config = ensureQuickAccessConfig();
  const activeTab = getActiveQuickAccessTab(config);
  const nextConfig = addComparisonGraph(config, {
    name: t('Comparison graph'),
    entityIds: [],
    tabId: activeTab?.id,
  });
  const result = await persistComparisonGraphConfig(nextConfig);
  if (!result.success) return;

  const added = (result.config?.comparisonGraphs || nextConfig.comparisonGraphs || []).at(-1);
  if (added) showComparisonGraphModal(added.id);
}

/**
 * Opens the comparison graph editor: rename, set width, add/remove entities, delete.
 *
 * The picker lists numeric sensors plus attribute-backed entities (weather, climate), shows each
 * one's unit so a mismatched scale is visible before it is added, and enforces the series cap.
 *
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @returns {void}
 */
function showComparisonGraphModal(graphId) {
  const initial = getComparisonGraphById(graphId);
  if (!initial) return;

  // Closing waits for a save that is still going, so a rename that began when the name field lost
  // focus (the click on Done) is finished, not dropped, and the dialog then closes on that click.
  let pendingSave = Promise.resolve();
  const modal = createEntityDetailModal({
    className: 'comparison-graph-modal',
    title: t('Edit comparison graph'),
    beforeClose: () => pendingSave,
  });
  const body = modal.querySelector('.modal-body');
  if (!body) return;
  const removeGraphModal = () => entityDetailModalClosers.get(modal)?.();

  const nameGroup = document.createElement('div');
  nameGroup.className = 'form-group';
  const nameLabel = document.createElement('label');
  nameLabel.textContent = t('Graph name');
  nameLabel.htmlFor = `comparison-graph-name-${graphId}`;
  const nameInput = document.createElement('input');
  nameInput.id = nameLabel.htmlFor;
  nameInput.type = 'text';
  nameInput.className = 'form-control';
  nameInput.maxLength = 40;
  nameInput.value = initial.name;
  nameGroup.appendChild(nameLabel);
  nameGroup.appendChild(nameInput);
  body.appendChild(nameGroup);

  const widthGroup = document.createElement('div');
  widthGroup.className = 'form-group';
  const widthLabel = document.createElement('label');
  widthLabel.textContent = t('Width');
  widthLabel.htmlFor = `comparison-graph-width-${graphId}`;
  const widthSelect = document.createElement('select');
  widthSelect.id = widthLabel.htmlFor;
  widthSelect.className = 'form-control';
  COMPARISON_GRAPH_SPAN_OPTIONS.forEach((option) => {
    const optionEl = document.createElement('option');
    optionEl.value = String(option);
    optionEl.textContent = t('{{count}} tiles wide', { count: formatNumber(option) });
    widthSelect.appendChild(optionEl);
  });
  widthSelect.value = String(normalizeComparisonGraphSpan(initial.span));
  widthGroup.appendChild(widthLabel);
  widthGroup.appendChild(widthSelect);
  body.appendChild(widthGroup);

  const rangeGroup = document.createElement('div');
  rangeGroup.className = 'form-group';
  const rangeLabel = document.createElement('label');
  rangeLabel.textContent = t('Time range');
  rangeLabel.htmlFor = `comparison-graph-range-${graphId}`;
  const rangeSelect = document.createElement('select');
  rangeSelect.id = rangeLabel.htmlFor;
  rangeSelect.className = 'form-control';
  COMPARISON_GRAPH_HOURS_OPTIONS.forEach((option) => {
    const optionEl = document.createElement('option');
    optionEl.value = String(option);
    optionEl.textContent = t(
      { 6: '6 hours', 24: '24 hours', 168: '7 days', 720: '30 days' }[option]
    );
    rangeSelect.appendChild(optionEl);
  });
  rangeSelect.value = String(normalizeComparisonGraphHours(initial.hours));
  rangeGroup.appendChild(rangeLabel);
  rangeGroup.appendChild(rangeSelect);
  body.appendChild(rangeGroup);

  const warning = document.createElement('div');
  warning.className = 'comparison-graph-warning';
  warning.hidden = true;
  body.appendChild(warning);

  const hint = document.createElement('div');
  hint.className = 'form-help comparison-graph-hint';
  body.appendChild(hint);

  // The group spaces the field like the others above it.
  const searchGroup = document.createElement('div');
  searchGroup.className = 'form-group';
  const search = document.createElement('input');
  search.type = 'text';
  search.className = 'form-control';
  search.spellcheck = false;
  search.placeholder = t('Search sensors...');
  search.setAttribute('aria-label', t('Search sensors...'));
  searchGroup.appendChild(search);
  body.appendChild(searchGroup);

  const listGroup = document.createElement('div');
  listGroup.className = 'form-group';
  const list = document.createElement('div');
  list.className = 'entity-selector-list';
  listGroup.appendChild(list);
  body.appendChild(listGroup);

  // The footer sits outside the scrolling body so Done and Delete stay in view.
  const footer = document.createElement('div');
  footer.className = 'modal-footer comparison-graph-modal-footer';
  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'btn btn-danger';
  deleteBtn.textContent = t('Delete graph');
  footer.appendChild(deleteBtn);
  // Changes save as they are made; Done just says so and closes.
  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.className = 'btn btn-primary';
  doneBtn.textContent = t('Done');
  footer.appendChild(doneBtn);
  modal.querySelector('.modal-content')?.appendChild(footer);

  const modalCloseBtn = modal.querySelector('.close-btn');
  doneBtn.addEventListener('click', () => modalCloseBtn?.click());
  // Saves run one at a time, and a click on a row while one is running is ignored. Nothing is
  // disabled meanwhile: disabling the focused control drops the keyboard to <body>, and Done and
  // Close would swallow the click that arrives after the field's own change event.
  let graphMutationInFlight = false;
  const setGraphMutationInFlight = (inFlight) => {
    graphMutationInFlight = inFlight;
    list.setAttribute('aria-busy', String(inFlight));
  };

  // The sensors the graph had when the editor opened lead the list, and stay where they are as
  // sensors are added and removed: re-sorting the selection to the top on every change moved the
  // row that was just clicked away and slid its neighbour under the pointer.
  const openedWith = new Set(initial.entityIds);

  const reconcileEditor = () => {
    const current = getComparisonGraphById(graphId);
    if (!current) {
      removeGraphModal();
      return;
    }
    nameInput.value = current.name;
    widthSelect.value = String(normalizeComparisonGraphSpan(current.span));
    rangeSelect.value = String(normalizeComparisonGraphHours(current.hours));
  };

  const persistEditorConfig = async (nextConfig, { reconcileOnFailure = true } = {}) => {
    if (graphMutationInFlight) {
      return { success: false, ignored: true, isCurrent: false };
    }

    setGraphMutationInFlight(true);
    const run = (async () => {
      try {
        const result = await persistComparisonGraphConfig(nextConfig);
        if (!result.success && result.isCurrent !== false && reconcileOnFailure) {
          reconcileEditor();
        }
        return result;
      } finally {
        if (modal.isConnected) {
          setGraphMutationInFlight(false);
          renderList();
        }
      }
    })();
    pendingSave = run.catch(() => {});
    return run;
  };
  const save = (changes) =>
    persistEditorConfig(updateComparisonGraph(state.CONFIG, graphId, changes));

  const renderUnitState = (graph) => {
    const { groups, hasMismatch } = groupSeriesByUnit(
      graph.entityIds.map((entityId) => ({
        entityId,
        unit: getGraphSeriesUnitFor(state.STATES?.[entityId]),
      }))
    );

    warning.hidden = !hasMismatch;
    if (hasMismatch) {
      const units = formatList(groups.map((group) => group.unit || t('no unit')));
      warning.textContent = t(
        'Mixed units ({{units}}). Each unit is scaled separately, so compare curves within a unit only.',
        { units }
      );
    }

    // "3 of 7" read as a total of seven sensors in the home; the limit is on the graph. At the
    // limit every Add is disabled, and the line says why.
    hint.textContent =
      graph.entityIds.length >= MAX_COMPARISON_GRAPH_SERIES
        ? t('Maximum reached. Remove a sensor to add another.')
        : t('Up to {{max}} sensors. Selected: {{count}}.', {
            count: formatNumber(graph.entityIds.length),
            max: formatNumber(MAX_COMPARISON_GRAPH_SERIES),
          });
  };

  const renderList = () => {
    const graph = getComparisonGraphById(graphId);
    if (!graph) {
      removeGraphModal();
      return;
    }

    renderUnitState(graph);

    const filter = search.value.trim().toLowerCase();
    const selected = new Set(graph.entityIds);
    const atCapacity = graph.entityIds.length >= MAX_COMPARISON_GRAPH_SERIES;

    // Numeric sensors plus attribute-backed entities (weather / climate), so the outside
    // temperature from a weather integration can be graphed alongside room sensors.
    const scored = Object.values(state.STATES || {})
      .filter(isGraphableEntity)
      .map((entity) => {
        if (!filter) return { entity, score: 1 };
        const score =
          utils.getSearchScore(utils.getEntityDisplayName(entity), filter) +
          utils.getSearchScore(entity.entity_id, filter, { fuzzy: false }) +
          utils.getSearchScore(getGraphSearchAlias(entity), filter);
        return { entity, score };
      });
    const candidates = utils.filterSearchMatches(scored).sort((a, b) => {
      const aSelected = openedWith.has(a.entity.entity_id);
      const bSelected = openedWith.has(b.entity.entity_id);
      if (aSelected !== bSelected) return aSelected ? -1 : 1;

      // Surface the weather entity near the top: it is the outside temperature, which is the
      // series a comparison graph most often wants, and its name ("Forecast Home") gives no clue.
      if (!filter) {
        const aWeather = a.entity.entity_id.startsWith('weather.');
        const bWeather = b.entity.entity_id.startsWith('weather.');
        if (aWeather !== bWeather) return aWeather ? -1 : 1;
      }

      if (b.score !== a.score) return b.score - a.score;
      return compareNames(
        utils.getEntityDisplayName(a.entity),
        utils.getEntityDisplayName(b.entity)
      );
    });

    // The list is rebuilt after every add and remove, and the sensor just toggled moves. The
    // keyboard follows it, or goes to the search field when that sensor is no longer listed, and
    // the list stays scrolled where it was.
    const scrollTop = list.scrollTop;
    dialogs.renderKeepingFocus(
      list,
      () => {
        list.textContent = '';
        renderCandidates(candidates);
      },
      { fallback: search }
    );
    list.scrollTop = scrollTop;

    function renderCandidates(rows) {
      if (!rows.length) {
        const empty = document.createElement('div');
        empty.className = 'no-entities-message';
        // A search that found nothing is not a home without numeric sensors.
        empty.textContent = filter
          ? t('No sensors match “{{query}}”', { query: search.value.trim() })
          : t('No numeric sensors found');
        list.appendChild(empty);
        return;
      }
      rows.forEach(({ entity }) => appendCandidate(entity));
    }

    function appendCandidate(entity) {
      const entityId = entity.entity_id;
      const isSelected = selected.has(entityId);
      const unit = getGraphSeriesUnitFor(entity);

      const item = document.createElement('div');
      item.className = isSelected ? 'entity-item selected' : 'entity-item';

      const main = document.createElement('div');
      main.className = 'entity-item-main';

      const icon = document.createElement('span');
      icon.className = 'entity-icon';
      renderEntityIcon(icon, entity);

      const info = document.createElement('div');
      info.className = 'entity-item-info';

      const name = document.createElement('span');
      name.className = 'entity-name';
      name.id = `comparison-graph-sensor-${entityId}`;
      name.textContent = utils.getEntityDisplayName(entity);

      // For attribute-backed entities the entity id alone doesn't say what gets plotted, so name
      // the attribute: a weather entity contributes the outside temperature.
      const meta = document.createElement('span');
      meta.className = 'entity-id';
      const attribute = getGraphSeriesAttribute(entityId);
      meta.textContent = attribute ? t('Outside temperature · {{id}}', { id: entityId }) : entityId;
      if (attribute && !entityId.startsWith('weather.')) {
        meta.textContent = t('Current temperature · {{id}}', { id: entityId });
      }

      info.appendChild(name);
      info.appendChild(meta);
      main.appendChild(icon);
      main.appendChild(info);

      // A sensor in the graph carries the colour of its line, as in the legend.
      if (isSelected) {
        const swatch = document.createElement('span');
        swatch.className = 'comparison-graph-swatch';
        swatch.style.background = `var(--chart-series-${getSeriesColorSlot(graph.entityIds.indexOf(entityId))})`;
        main.appendChild(swatch);
      }

      // The unit gets its own element rather than being appended to the entity id — ids are long
      // enough that the ellipsis would swallow it, and the unit is the thing you need to see
      // *before* adding a sensor to a shared scale.
      const unitBadge = document.createElement('span');
      unitBadge.className = 'comparison-graph-unit';
      unitBadge.textContent = unit || t('no unit');

      const button = document.createElement('button');
      button.type = 'button';
      button.className = `entity-selector-btn ${isSelected ? 'remove' : 'add'}`;
      button.textContent = isSelected ? t('Remove') : t('Add');
      // A column of identical Add or Remove buttons says nothing; the sensor's name does.
      button.setAttribute('aria-describedby', name.id);
      button.dataset.focusKey = `graph-sensor:${entityId}`;
      button.disabled = !isSelected && atCapacity;
      button.addEventListener('click', async () => {
        if (graphMutationInFlight) return;
        const current = getComparisonGraphById(graphId);
        if (!current) return;

        if (isSelected) {
          await save({ entityIds: current.entityIds.filter((id) => id !== entityId) });
        } else {
          const units = new Set(
            current.entityIds.map((id) => getGraphSeriesUnitFor(state.STATES?.[id])).filter(Boolean)
          );
          if (unit && units.size && !units.has(unit)) {
            dialogs.showToast(
              t('{{unit}} does not match the other sensors — it will be scaled on its own.', {
                unit,
              }),
              'warning',
              3500
            );
          }
          await save({ entityIds: [...current.entityIds, entityId] });
        }
      });

      item.appendChild(main);
      item.appendChild(unitBadge);
      item.appendChild(button);
      list.appendChild(item);
    }
  };

  nameInput.addEventListener('change', async () => {
    await save({ name: nameInput.value });
    // A blank name keeps the old one, so show it again instead of leaving the field empty.
    if (modal.isConnected) reconcileEditor();
  });
  widthSelect.addEventListener('change', async () => {
    await save({ span: Number(widthSelect.value) });
  });
  rangeSelect.addEventListener('change', async () => {
    await save({ hours: Number(rangeSelect.value) });
  });
  search.addEventListener('input', renderList);

  deleteBtn.addEventListener('click', async () => {
    if (graphMutationInFlight) return;
    const confirmed = await dialogs.showConfirm(
      t('Delete graph'),
      t('This removes the graph and its tile.'),
      { confirmText: t('Delete'), confirmClass: 'btn-danger' }
    );
    if (!confirmed || graphMutationInFlight) return;
    const result = await persistEditorConfig(removeComparisonGraph(state.CONFIG, graphId), {
      reconcileOnFailure: false,
    });
    if (result.success && modal.isConnected) removeGraphModal();
  });

  renderList();
}

export { addComparisonGraphTile, showComparisonGraphModal };
