import { closeDialog, openDialog } from './dialogs.js';
import { renderEntityIcon } from './entity-icons.js';
import {
  formatClockDateTime,
  formatClockTime,
  formatDateState,
  formatRelativeTime,
  getClockFaceTimeOptions,
} from './format.js';
import { formatNumber, t } from './i18n.js';
import { applyCloseButtonIcons } from './icons.js';
import {
  getEntityDisplayName,
  getEntityDisplayState,
  getEntityTypeDescription,
  getLocalizedStateName,
} from './utils.js';

const TIMELINE_PERIODS = Object.freeze([
  [1, '1 hour'],
  [6, '6 hours'],
  [24, '24 hours'],
  [168, '7 days'],
]);

const TIMELINE_CACHE_TTL_MS = 60000;
const MAX_TIMELINE_ENTRIES = 200;

const DANGER_BINARY_CLASSES = new Set([
  'smoke',
  'carbon_monoxide',
  'gas',
  'heat',
  'moisture',
  'safety',
]);
const WARNING_BINARY_CLASSES = new Set(['problem', 'tamper', 'battery']);
const ACTIVE_STATES = new Set([
  'on',
  'open',
  'opening',
  'unlocked',
  'unlocking',
  'home',
  'playing',
  'above_horizon',
  'active',
  'running',
  'heating',
  'cooling',
  'cleaning',
  'armed_home',
  'armed_away',
  'armed_night',
  'armed_custom_bypass',
  'armed_vacation',
]);
const DANGER_STATES = new Set(['triggered', 'jammed']);
const MUTED_STATES = new Set(['unavailable', 'unknown', '']);

let timelineTitleCounter = 0;

/**
 * Parse a timestamp from a Home Assistant logbook or history entry into epoch milliseconds.
 * @param {Object} entry
 * @returns {number|null}
 */
function parseTimelineTimestamp(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const candidates = [
    entry.when,
    entry.lc,
    entry.last_changed,
    entry.lu,
    entry.last_updated,
    entry.timestamp,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw > 1e11 ? raw : raw * 1000;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const numeric = Number(raw);
      if (Number.isFinite(numeric)) {
        return numeric > 1e11 ? numeric : numeric * 1000;
      }
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/**
 * Format a historical state value for display using the entity's domain and static metadata.
 * Avoids leaking live dynamic attributes (such as a light's current brightness or a thermostat's
 * current temperature) onto older timeline entries.
 * @param {Object} entity
 * @param {unknown} rawState
 * @param {Object|null} [entryAttributes]
 * @returns {string}
 */
function formatTimelineEntryState(entity, rawState, entryAttributes = null) {
  const stateText =
    typeof rawState === 'string'
      ? rawState.trim()
      : rawState == null
        ? ''
        : String(rawState).trim();
  if (!stateText) return '';
  if (!entity?.entity_id) return getLocalizedStateName(stateText);

  const domain = entity.entity_id.split('.')[0];
  const lower = stateText.toLowerCase();
  if (lower === 'unavailable' || lower === 'unknown') {
    return getLocalizedStateName(stateText, { domain });
  }

  const staticAttributes = entity.attributes || {};
  switch (domain) {
    case 'binary_sensor':
      return getEntityDisplayState({
        entity_id: entity.entity_id,
        state: stateText,
        attributes: {
          device_class: entryAttributes?.device_class ?? staticAttributes.device_class,
        },
      });
    case 'light':
      return getEntityDisplayState({
        entity_id: entity.entity_id,
        state: stateText,
        attributes:
          entryAttributes && entryAttributes.brightness != null
            ? { brightness: entryAttributes.brightness }
            : {},
      });
    case 'climate':
    case 'water_heater':
      return getLocalizedStateName(stateText, { domain });
    case 'scene':
    case 'button':
    case 'input_button':
      if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(stateText)) {
        return formatDateState(stateText);
      }
      return getLocalizedStateName(stateText, { domain });
    case 'sensor':
      return getEntityDisplayState({
        entity_id: entity.entity_id,
        state: stateText,
        attributes: {
          device_class: entryAttributes?.device_class ?? staticAttributes.device_class,
          unit_of_measurement:
            entryAttributes?.unit_of_measurement ?? staticAttributes.unit_of_measurement,
          state_class: entryAttributes?.state_class ?? staticAttributes.state_class,
          suggested_display_precision:
            entryAttributes?.suggested_display_precision ??
            staticAttributes.suggested_display_precision,
        },
      });
    default:
      return getEntityDisplayState({
        entity_id: entity.entity_id,
        state: stateText,
        attributes: {
          device_class: entryAttributes?.device_class ?? staticAttributes.device_class,
          unit_of_measurement:
            entryAttributes?.unit_of_measurement ?? staticAttributes.unit_of_measurement,
          step: entryAttributes?.step ?? staticAttributes.step,
        },
      });
  }
}

/**
 * Determine a visual status tone for a timeline row's marker dot.
 * @param {Object} entity
 * @param {string} rawState
 * @returns {'active'|'inactive'|'warning'|'danger'|'muted'}
 */
function getTimelineEntryTone(entity, rawState) {
  const lower = typeof rawState === 'string' ? rawState.trim().toLowerCase() : '';
  if (MUTED_STATES.has(lower)) return 'muted';
  if (DANGER_STATES.has(lower)) return 'danger';
  const domain = entity?.entity_id?.split('.')[0] || '';
  if (domain === 'binary_sensor' && lower === 'on') {
    const deviceClass = String(entity?.attributes?.device_class || '').toLowerCase();
    if (DANGER_BINARY_CLASSES.has(deviceClass)) return 'danger';
    if (WARNING_BINARY_CLASSES.has(deviceClass)) return 'warning';
  }
  if (domain === 'lock' && (lower === 'unlocked' || lower === 'unlocking' || lower === 'open')) {
    return 'warning';
  }
  if (ACTIVE_STATES.has(lower)) return 'active';
  return 'inactive';
}

/**
 * Sort entries chronologically, deduplicate consecutive identical states, and return newest-first.
 * Keeps the earliest timestamp of each consecutive identical state run so each entry marks when
 * that state began.
 * @param {Array<{timestamp: number, state: string, displayState: string, message: string, contextUserId: string|null}>} entries
 * @returns {Array<{timestamp: number, state: string, displayState: string, message: string, contextUserId: string|null}>}
 */
function deduplicateTimelineEntries(entries) {
  if (!Array.isArray(entries) || !entries.length) return [];
  const valid = entries
    .filter(
      (entry) =>
        entry &&
        Number.isFinite(entry.timestamp) &&
        (entry.state !== '' || entry.displayState !== '' || entry.message !== '')
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  const deduped = [];
  for (const entry of valid) {
    const previous = deduped[deduped.length - 1];
    if (previous) {
      if (entry.state !== '' && previous.state === entry.state) {
        if (entry.message === '' || entry.message === previous.message) {
          continue;
        }
      } else if (
        entry.state === '' &&
        previous.state === '' &&
        entry.message === previous.message &&
        entry.timestamp === previous.timestamp
      ) {
        continue;
      }
    }
    deduped.push(entry);
  }

  return deduped.reverse().slice(0, MAX_TIMELINE_ENTRIES);
}

/**
 * Normalize Home Assistant `logbook/get_events` response entries for an entity.
 * @param {Object|Array} response
 * @param {Object} entity
 * @returns {Array<{timestamp: number, state: string, displayState: string, message: string, contextUserId: string|null}>}
 */
function normalizeLogbookEvents(response, entity) {
  const rawList = response?.result ?? response;
  if (!Array.isArray(rawList)) return [];
  const targetId = entity?.entity_id || '';
  const entries = rawList
    .filter((item) => !targetId || !item?.entity_id || item.entity_id === targetId)
    .map((item) => {
      const timestamp = parseTimelineTimestamp(item);
      if (timestamp === null) return null;
      const state =
        typeof item.state === 'string'
          ? item.state.trim()
          : item.state != null
            ? String(item.state).trim()
            : '';
      const message = typeof item.message === 'string' ? item.message.trim() : '';
      const contextUserId =
        typeof item.context_user_id === 'string' && item.context_user_id.trim()
          ? item.context_user_id.trim()
          : typeof item.context?.user_id === 'string' && item.context.user_id.trim()
            ? item.context.user_id.trim()
            : null;
      const displayState = formatTimelineEntryState(entity, state, item.attributes || null);
      return { timestamp, state, displayState, message, contextUserId };
    })
    .filter(Boolean);
  return deduplicateTimelineEntries(entries);
}

/**
 * Normalize Home Assistant `history/history_during_period` response entries for an entity.
 * Supports keyed map (`{ [entityId]: [...] }`), bare array (`[...]`), and nested array (`[[...]]`).
 * @param {Object|Array} response
 * @param {Object} entity
 * @returns {Array<{timestamp: number, state: string, displayState: string, message: string, contextUserId: string|null}>}
 */
function normalizeHistoryEvents(response, entity) {
  const result = response?.result ?? response;
  const entityId = entity?.entity_id || '';
  let rawList = [];
  if (Array.isArray(result)) {
    rawList = Array.isArray(result[0]) ? result[0] : result;
  } else if (result && typeof result === 'object' && Array.isArray(result[entityId])) {
    rawList = result[entityId];
  }
  if (!rawList.length) return [];

  const entries = rawList
    .map((item) => {
      const timestamp = parseTimelineTimestamp(item);
      if (timestamp === null) return null;
      const rawState = item?.s ?? item?.state;
      const state =
        typeof rawState === 'string'
          ? rawState.trim()
          : rawState != null
            ? String(rawState).trim()
            : '';
      if (!state) return null;
      const contextUserId =
        typeof item?.context?.user_id === 'string' && item.context.user_id.trim()
          ? item.context.user_id.trim()
          : typeof item?.context_user_id === 'string' && item.context_user_id.trim()
            ? item.context_user_id.trim()
            : null;
      const displayState = formatTimelineEntryState(
        entity,
        state,
        item?.a || item?.attributes || null
      );
      return { timestamp, state, displayState, message: '', contextUserId };
    })
    .filter(Boolean);
  return deduplicateTimelineEntries(entries);
}

/**
 * Fetch timeline events for an entity from `logbook/get_events`, automatically falling back to
 * `history/history_during_period` if logbook is unavailable or returns no events.
 * @param {Object} params
 * @param {Object} params.entity
 * @param {{request: Function}} params.websocket
 * @param {number} params.start - Period start in epoch ms.
 * @param {number} params.end - Period end in epoch ms.
 * @returns {Promise<{entries: Array, source: 'logbook'|'history', start: number, end: number}>}
 */
async function fetchEntityTimeline({ entity, websocket, start, end }) {
  const entityId = entity?.entity_id;
  if (!entityId) throw new Error('Entity ID is required');
  if (typeof websocket?.request !== 'function') {
    throw new Error('WebSocket client is unavailable');
  }
  const startIso = new Date(start).toISOString();
  const endIso = new Date(end).toISOString();

  let logbookFailed = false;
  let logbookError = null;
  try {
    const logbookResponse = await websocket.request({
      type: 'logbook/get_events',
      start_time: startIso,
      end_time: endIso,
      entity_ids: [entityId],
    });
    if (logbookResponse?.success === false) {
      logbookFailed = true;
      logbookError = new Error(logbookResponse.error?.message || 'Logbook request failed');
    } else {
      const entries = normalizeLogbookEvents(logbookResponse, entity);
      if (entries.length > 0) {
        return { entries, source: 'logbook', start, end };
      }
    }
  } catch (error) {
    logbookFailed = true;
    logbookError = error;
  }

  try {
    const historyResponse = await websocket.request({
      type: 'history/history_during_period',
      start_time: startIso,
      end_time: endIso,
      entity_ids: [entityId],
      minimal_response: true,
      no_attributes: true,
      include_start_time_state: false,
      significant_changes_only: true,
    });
    if (historyResponse?.success === false) {
      throw new Error(historyResponse.error?.message || 'History request failed');
    }
    const entries = normalizeHistoryEvents(historyResponse, entity);
    if (entries.length > 0) {
      return { entries, source: 'history', start, end };
    }
    return { entries: [], source: logbookFailed ? 'history' : 'logbook', start, end };
  } catch (historyError) {
    if (!logbookFailed) {
      // Logbook succeeded with an empty list; don't turn an unavailable history component into an error.
      return { entries: [], source: 'logbook', start, end };
    }
    throw historyError || logbookError;
  }
}

function isSameCalendarDay(timestampA, timestampB) {
  const a = new Date(timestampA);
  const b = new Date(timestampB);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Format the clock timestamp beside a timeline entry: clock time only for today, short date + time
 * for earlier days.
 * @param {number} timestamp
 * @param {number} now
 * @returns {string}
 */
function formatTimelineClockLabel(timestamp, now) {
  if (isSameCalendarDay(timestamp, now)) {
    return formatClockTime(timestamp);
  }
  return formatClockDateTime(timestamp, {
    month: 'short',
    day: 'numeric',
    ...getClockFaceTimeOptions(),
  });
}

function renderTimelineEntries(list, entries, entity, currentNow) {
  const fragment = document.createDocumentFragment();
  for (const entry of entries) {
    const item = document.createElement('li');
    item.className = 'entity-timeline-item';
    item.dataset.tone = getTimelineEntryTone(entity, entry.state);

    const rail = document.createElement('span');
    rail.className = 'entity-timeline-rail';
    rail.setAttribute('aria-hidden', 'true');
    const dot = document.createElement('span');
    dot.className = 'entity-timeline-dot';
    rail.append(dot);

    const content = document.createElement('div');
    content.className = 'entity-timeline-item-body';

    const mainRow = document.createElement('div');
    mainRow.className = 'entity-timeline-item-main';

    const stateEl = document.createElement('span');
    stateEl.className = 'entity-timeline-state';
    const primaryLabel = entry.displayState || entry.message;
    stateEl.textContent = primaryLabel;

    const relativeEl = document.createElement('span');
    relativeEl.className = 'entity-timeline-relative';
    relativeEl.textContent = formatRelativeTime(entry.timestamp, { now: currentNow });

    mainRow.append(stateEl, relativeEl);
    content.append(mainRow);

    const metaRow = document.createElement('div');
    metaRow.className = 'entity-timeline-item-meta';

    const showMessage = entry.message && entry.message.toLowerCase() !== primaryLabel.toLowerCase();
    if (showMessage) {
      const messageEl = document.createElement('span');
      messageEl.className = 'entity-timeline-message';
      messageEl.textContent = entry.message;
      metaRow.append(messageEl);
    }

    const timeEl = document.createElement('time');
    timeEl.className = 'entity-timeline-time';
    timeEl.dateTime = new Date(entry.timestamp).toISOString();
    timeEl.textContent = formatTimelineClockLabel(entry.timestamp, currentNow);
    timeEl.title = formatClockDateTime(entry.timestamp);
    metaRow.append(timeEl);

    content.append(metaRow);
    item.append(rail, content);
    fragment.append(item);
  }
  list.replaceChildren(fragment);
}

/**
 * Mount the selectable period controls, status region, and chronological activity timeline list
 * into a dialog body (following the conventions of `mountSensorHistoryDetail`).
 * @param {Object} options
 * @param {HTMLElement} options.body
 * @param {HTMLElement} options.modal
 * @param {Object} options.entity
 * @param {{request: Function}} options.websocket
 * @param {() => number} [options.now]
 */
function mountEntityTimeline({ body, modal, entity, websocket, now = () => Date.now() }) {
  const controls = document.createElement('div');
  controls.className = 'sensor-history-controls entity-timeline-controls';
  // An unavailable entity still has historical activity worth inspecting.
  controls.dataset.unavailableKeep = 'true';

  const label = document.createElement('label');
  label.textContent = t('History period');

  const periodSelect = document.createElement('select');
  periodSelect.className = 'form-control';
  TIMELINE_PERIODS.forEach(([hours, text]) => {
    periodSelect.add(new Option(t(text), String(hours)));
  });
  periodSelect.value = '24';
  label.append(periodSelect);

  const refresh = document.createElement('button');
  refresh.type = 'button';
  refresh.className = 'btn btn-secondary';
  refresh.textContent = t('Refresh');
  controls.append(label, refresh);

  const status = document.createElement('p');
  status.className = 'sensor-history-summary entity-timeline-status';
  status.setAttribute('role', 'status');

  const list = document.createElement('ol');
  list.className = 'entity-timeline-list';
  list.setAttribute('aria-label', t('Activity timeline'));
  list.hidden = true;

  const dates = document.createElement('p');
  dates.className = 'sensor-history-summary entity-timeline-range';

  body.append(controls, status, list, dates);

  let revision = 0;
  const cache = new Map();

  const load = async (force = false) => {
    const requestRevision = ++revision;
    const hours = Number(periodSelect.value);
    const currentNow = now();
    status.textContent = t('Loading activity...');
    // Keep the previous list in place while loading so the dialog height does not jump.
    list.classList.add('is-loading');
    list.setAttribute('aria-busy', 'true');
    // aria-disabled rather than disabled so keyboard focus stays inside the dialog's focus trap.
    refresh.setAttribute('aria-disabled', 'true');

    try {
      let data = cache.get(hours);
      if (force || !data || currentNow - data.end > TIMELINE_CACHE_TTL_MS) {
        const end = currentNow;
        const start = end - hours * 3600000;
        data = await fetchEntityTimeline({ entity, websocket, start, end });
        cache.set(hours, data);
      }
      if (!modal.isConnected || revision !== requestRevision) return;

      if (!data.entries.length) {
        status.textContent = t('No recorded activity in this period.');
        list.hidden = true;
        list.replaceChildren();
        dates.textContent = '';
        refresh.textContent = t('Refresh');
        return;
      }

      status.textContent = t('Events: {{count}}', { count: formatNumber(data.entries.length) });
      renderTimelineEntries(list, data.entries, entity, now());
      list.hidden = false;

      const periodFormat = {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        ...getClockFaceTimeOptions(),
      };
      dates.textContent = `${formatClockDateTime(data.start, periodFormat)} – ${formatClockDateTime(data.end, periodFormat)}`;
      refresh.textContent = t('Refresh');
    } catch (error) {
      console.warn('Entity activity timeline request failed:', error);
      if (!modal.isConnected || revision !== requestRevision) return;
      status.textContent = t(
        'Could not load activity. Check your connection and recorder, then retry.'
      );
      list.hidden = true;
      list.replaceChildren();
      dates.textContent = '';
      refresh.textContent = t('Retry');
    } finally {
      if (revision === requestRevision) {
        refresh.removeAttribute('aria-disabled');
        list.classList.remove('is-loading');
        list.removeAttribute('aria-busy');
      }
    }
  };

  periodSelect.onchange = () => void load();
  refresh.onclick = () => {
    if (refresh.getAttribute('aria-disabled') !== 'true') void load(true);
  };
  void load();

  return {
    reload: (force = true) => load(force),
    cache,
  };
}

/**
 * Open a modal displaying the live summary and chronological activity timeline for an entity.
 * Uses `openDialog()` / `closeDialog()` from `src/dialogs.js` for focus trapping and Escape handling.
 * @param {Object} options
 * @param {Object} options.entity
 * @param {{request: Function}} options.websocket
 * @param {(entityId: string, listener: Function) => Function} [options.subscribeEntity]
 * @param {(entityId: string) => Object|undefined} [options.getEntity]
 * @param {Function} [options.onClose]
 * @param {() => number} [options.now]
 * @returns {{modal: HTMLElement, close: Function}}
 */
function openEntityTimelineModal({
  entity,
  websocket,
  subscribeEntity = null,
  getEntity = null,
  onClose = null,
  now = () => Date.now(),
}) {
  const modal = document.createElement('div');
  modal.className = 'modal entity-timeline-modal';
  if (entity?.entity_id) modal.dataset.timelineEntityId = entity.entity_id;

  const content = document.createElement('div');
  content.className = 'modal-content entity-detail-modal-content entity-timeline-modal-content';

  const header = document.createElement('div');
  header.className = 'modal-header';

  const titleEl = document.createElement('h2');
  timelineTitleCounter += 1;
  titleEl.id = `entity-timeline-title-${timelineTitleCounter}`;
  titleEl.textContent = getEntityDisplayName(entity);

  const closeBtn = document.createElement('button');
  closeBtn.className = 'close-btn';
  closeBtn.type = 'button';
  closeBtn.textContent = '×';
  closeBtn.title = t('Close');
  closeBtn.setAttribute('aria-label', t('Close'));

  header.append(titleEl, closeBtn);

  const body = document.createElement('div');
  body.className = 'modal-body';

  const summary = document.createElement('div');
  summary.className = 'entity-timeline-summary';

  const iconEl = document.createElement('div');
  iconEl.className = 'entity-timeline-summary-icon';
  iconEl.setAttribute('aria-hidden', 'true');

  const summaryText = document.createElement('div');
  summaryText.className = 'entity-timeline-summary-text';

  const currentStateEl = document.createElement('span');
  currentStateEl.className = 'entity-timeline-summary-state';

  const typeEl = document.createElement('span');
  typeEl.className = 'entity-timeline-summary-type';

  summaryText.append(currentStateEl, typeEl);
  summary.append(iconEl, summaryText);
  body.append(summary);

  content.append(header, body);
  modal.append(content);

  let removed = false;
  const updateSummary = () => {
    const current = removed
      ? { ...entity, state: 'unavailable' }
      : (entity?.entity_id && getEntity?.(entity.entity_id)) || entity;
    titleEl.textContent = getEntityDisplayName(current);
    renderEntityIcon(iconEl, current);
    currentStateEl.textContent = getEntityDisplayState(current);
    typeEl.textContent = getEntityTypeDescription(current);
  };

  let unsubscribe = () => {};
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    unsubscribe();
    onClose?.();
    void closeDialog(modal, { remove: true });
  };

  closeBtn.onclick = close;
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);

  if (typeof subscribeEntity === 'function' && entity?.entity_id) {
    unsubscribe = subscribeEntity(entity.entity_id, (next) => {
      removed = !next;
      if (modal.isConnected) updateSummary();
    });
  }
  updateSummary();

  openDialog(modal, {
    display: null,
    labelledBy: titleEl,
    dismiss: close,
  });

  mountEntityTimeline({ body, modal, entity, websocket, now });

  return { modal, close };
}

export {
  TIMELINE_PERIODS,
  TIMELINE_CACHE_TTL_MS,
  MAX_TIMELINE_ENTRIES,
  parseTimelineTimestamp,
  formatTimelineEntryState,
  getTimelineEntryTone,
  deduplicateTimelineEntries,
  normalizeLogbookEvents,
  normalizeHistoryEvents,
  fetchEntityTimeline,
  formatTimelineClockLabel,
  mountEntityTimeline,
  openEntityTimelineModal,
};
