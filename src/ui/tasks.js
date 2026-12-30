/** Normalize events, cache to-do lists and format their dashboard summaries. */
import state from '../state.js';
import * as utils from '../utils.js';
import { deviceSession, hasLiveState } from '../device-connection.js';
import { formatNumber, t } from '../i18n.js';
import { formatClockTime, formatDayAndTime, formatDayLabel } from '../format.js';
import { toFiniteNumber } from '../comparison-graphs.js';
import {
  isEntityAvailable,
  shouldBlockInteraction,
  todoItemsCacheByEntity,
  todoItemsPendingByEntity,
  ensureEntityCacheScope,
  callServiceWithResponse,
} from './entities.js';

const TODO_ITEMS_CACHE_TTL_MS = 2 * 60 * 1000;

const TODO_ITEMS_REFRESH_THROTTLE_MS = 30 * 1000;

function getTodoActiveCount(items = []) {
  if (!Array.isArray(items)) return 0;
  return items.filter((item) => item?.status === 'needs_action').length;
}

function getServiceEntityPayload(response, entityId) {
  if (!response || typeof response !== 'object') return null;
  if (entityId && response[entityId]) return response[entityId];
  const firstValue = Object.values(response)[0];
  return firstValue && typeof firstValue === 'object' ? firstValue : response;
}

function normalizeTodoItems(response, entityId) {
  const entityPayload = getServiceEntityPayload(response, entityId);
  const items = Array.isArray(entityPayload?.items)
    ? entityPayload.items
    : Array.isArray(response?.items)
      ? response.items
      : [];
  return items.filter((item) => item && typeof item === 'object');
}

function normalizeCalendarEvents(response, entityId) {
  const entityPayload = getServiceEntityPayload(response, entityId);
  const events = Array.isArray(entityPayload?.events)
    ? entityPayload.events
    : Array.isArray(response?.events)
      ? response.events
      : [];
  return events.filter((event) => event && typeof event === 'object');
}

function getEventDateValue(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return value.dateTime || value.date_time || value.date || null;
  return null;
}

const timeZoneFormatters = new Map();

// How far a time zone's wall clock is ahead of UTC at an instant, in milliseconds.
function getTimeZoneOffset(instant, timeZone) {
  let formatter = timeZoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    timeZoneFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map(({ type, value }) => [type, Number(value)])
  );
  const wallClock = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  return wallClock - (instant - (((instant % 1000) + 1000) % 1000));
}

// Calendar entities report start_time as Home Assistant's wall-clock time without an offset. Read
// it in Home Assistant's time zone, so a computer set to another zone still shows the right time.
// Times with an offset, and everything before get_config arrives, parse as usual.
function parseHomeAssistantDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  const timeZone = state.TIME_ZONE;
  if (!match || !timeZone) return new Date(value);
  // Seconds are optional ("2026-10-01 09:30"); a missing group must read as 0, not NaN.
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0));
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second);
  try {
    // Twice, so a time next to a daylight-saving change uses the offset in force at that time.
    let instant = wallClock - getTimeZoneOffset(wallClock, timeZone);
    instant = wallClock - getTimeZoneOffset(instant, timeZone);
    return new Date(instant);
  } catch {
    return new Date(value);
  }
}

function parseCalendarDate(value) {
  const dateValue = getEventDateValue(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue || '')) return null;
  const [year, month, day] = dateValue.split('-').map(Number);
  return new Date(year, month - 1, day);
}

// Event times read in hours and minutes, following the clock's 12/24-hour setting.
function formatEventTime(date) {
  return formatClockTime(date);
}

// An event's day for a list, in the words the tiles use: "Today", "Tomorrow", "Thu" within the
// week, else "Oct 12". An all-numeric date ("10/1/2026") has to be worked out by the reader.
function formatEventDate(date) {
  return formatDayLabel(date);
}

function formatDateTimeValue(value, { timeOnly = false } = {}) {
  const dateValue = getEventDateValue(value);
  if (!dateValue) return '--';
  const date = parseHomeAssistantDateTime(dateValue);
  if (Number.isNaN(date.getTime())) return String(dateValue);
  return timeOnly ? formatEventTime(date) : formatDayAndTime(date);
}

// Where a tile's next event falls. Home Assistant's calendar entity reports the next event even
// when it is days away, so a time alone ("10:00 PM") would read as today: any other day gets its
// weekday or date in front ("Tomorrow 10:00 PM", "Thu 10:00 PM", "Oct 12, 10:00 PM").
function formatCalendarTileStart(startTime, { allDay = false, ongoing = false } = {}) {
  const dateValue = getEventDateValue(startTime);
  if (!dateValue) return '';
  const allDayDate = parseCalendarDate(dateValue);
  // Calendar entities report all-day events as a midnight start_time plus all_day: true.
  if (allDay || allDayDate) {
    const day = allDayDate || parseHomeAssistantDateTime(dateValue);
    // An all-day event that is on now says so; on another day its date is what matters.
    if (
      ongoing ||
      Number.isNaN(day.getTime()) ||
      day.toDateString() === new Date().toDateString()
    ) {
      return t('All day');
    }
    return formatDayLabel(day);
  }
  const date = parseHomeAssistantDateTime(dateValue);
  if (Number.isNaN(date.getTime())) return String(dateValue);
  return date.toDateString() === new Date().toDateString()
    ? formatEventTime(date)
    : formatDayAndTime(date);
}

function formatCalendarEventRange(event) {
  const startDate = parseCalendarDate(event?.start || event?.start_time);
  if (startDate) {
    const endDate = parseCalendarDate(event?.end || event?.end_time);
    if (endDate) endDate.setDate(endDate.getDate() - 1);
    const dates =
      endDate && endDate > startDate
        ? `${formatEventDate(startDate)} – ${formatEventDate(endDate)}`
        : formatEventDate(startDate);
    return `${dates} · ${t('All day')}`;
  }
  const startValue = event?.start || event?.start_time;
  const endValue = event?.end || event?.end_time;
  const startAt = parseHomeAssistantDateTime(getEventDateValue(startValue) || NaN);
  const endAt = parseHomeAssistantDateTime(getEventDateValue(endValue) || NaN);
  // An event that ends the same day shows its date once.
  const sameDay =
    !Number.isNaN(startAt.getTime()) &&
    !Number.isNaN(endAt.getTime()) &&
    startAt.toDateString() === endAt.toDateString();
  const start = formatDateTimeValue(startValue);
  const end = formatDateTimeValue(endValue, { timeOnly: sameDay });
  if (!end || end === '--') return start;
  return `${start} – ${end}`;
}

function getCachedTodoItems(entityId) {
  ensureEntityCacheScope();
  const cached = todoItemsCacheByEntity.get(entityId);
  return Array.isArray(cached?.items) ? cached.items : null;
}

function getTodoTileCountLabel(entity) {
  const stateCount = toFiniteNumber(entity?.state);
  if (stateCount !== null && stateCount >= 0) return formatTodoActiveCount(stateCount);
  if (!isEntityAvailable(entity)) return t('Unavailable');
  const cachedItems = getCachedTodoItems(entity?.entity_id);
  if (cachedItems) return formatTodoActiveCount(getTodoActiveCount(cachedItems));

  return t('-- active');
}

function formatTodoActiveCount(count) {
  return count === 1 ? t('1 active') : t('{{count}} active', { count: formatNumber(count) });
}

function updateTodoTileCount(entityId) {
  const items = document.querySelectorAll(
    `.control-item.todo-entity[data-entity-id="${entityId}"]`
  );
  items.forEach((item) => {
    const entity = state.STATES?.[entityId];
    const countEl = item.querySelector('.todo-active-count');
    if (countEl && entity) countEl.textContent = getTodoTileCountLabel(entity);
    if (entity && !shouldBlockInteraction(item)) {
      item.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    }
  });
}

function fetchTodoItems(entityId, { force = false } = {}) {
  const generation = ensureEntityCacheScope();
  if (!entityId || typeof callServiceWithResponse !== 'function') return Promise.resolve([]);
  const started = deviceSession();
  const now = Date.now();
  const cached = todoItemsCacheByEntity.get(entityId);
  if (!hasLiveState(entityId)) return Promise.resolve(cached?.items || []);
  if (!force && cached?.items && now - cached.fetchedAt < TODO_ITEMS_CACHE_TTL_MS) {
    return Promise.resolve(cached.items);
  }
  if (
    !force &&
    cached &&
    now - (cached.lastRequestedAt || cached.fetchedAt || 0) < TODO_ITEMS_REFRESH_THROTTLE_MS
  ) {
    return Promise.resolve(cached.items || []);
  }
  if (todoItemsPendingByEntity.has(entityId)) {
    const pendingRequest = todoItemsPendingByEntity.get(entityId);
    if (!force) return pendingRequest;
    // A mutation can complete while an older get_items request is still in flight. Let that
    // request settle, then issue a genuinely fresh read instead of caching its pre-mutation data.
    return pendingRequest
      .catch(() => {})
      .then(() =>
        started === deviceSession() && generation === ensureEntityCacheScope()
          ? fetchTodoItems(entityId, { force: true })
          : []
      );
  }

  todoItemsCacheByEntity.set(entityId, {
    ...(cached || {}),
    lastRequestedAt: now,
  });

  const request = callServiceWithResponse('todo', 'get_items', { entity_id: entityId })
    .then((response) => {
      if (started !== deviceSession() || generation !== ensureEntityCacheScope()) return [];
      const items = normalizeTodoItems(response, entityId);
      todoItemsCacheByEntity.set(entityId, {
        items,
        fetchedAt: Date.now(),
        lastRequestedAt: Date.now(),
      });
      updateTodoTileCount(entityId);
      return items;
    })
    .catch((error) => {
      console.warn('Unable to fetch todo items:', error);
      throw error;
    })
    .finally(() => {
      if (
        generation === ensureEntityCacheScope() &&
        todoItemsPendingByEntity.get(entityId) === request
      ) {
        todoItemsPendingByEntity.delete(entityId);
      }
    });

  todoItemsPendingByEntity.set(entityId, request);
  return request;
}

function renderTodoTileStateMarkup(entity) {
  return `<div class="control-state todo-active-count">${utils.escapeHtml(getTodoTileCountLabel(entity))}</div>`;
}

// The event's title and where it falls, apart, so the tile can cut a long title short and keep
// the day and time whole.
function getCalendarNextEventParts(entity) {
  const title = entity?.attributes?.message || t('No upcoming event');
  const start = formatCalendarTileStart(
    entity?.attributes?.start_time || entity?.attributes?.start,
    { allDay: entity?.attributes?.all_day === true, ongoing: entity?.state === 'on' }
  );
  return { title, start };
}

function getCalendarNextEventSummary(entity) {
  const { title, start } = getCalendarNextEventParts(entity);
  return start ? `${title} · ${start}` : title;
}

// "Dentist · Tomorrow 8:22 AM" in pieces. A narrow tile cuts a long title short with an ellipsis and
// moves the day and time to a second line before it would cut them, so the AM/PM never goes missing.
function getCalendarNextEventMarkup(entity) {
  const { title, start } = getCalendarNextEventParts(entity);
  const name = `<span class="calendar-next-event-title">${utils.escapeHtml(title)}</span>`;
  if (!start) return name;
  return (
    `<span class="calendar-next-event-lead">${name}<span class="calendar-next-event-sep"> · </span></span>` +
    `<span class="calendar-next-event-when">${utils.escapeHtml(start)}</span>`
  );
}

function renderCalendarTileStateMarkup(entity) {
  return `<div class="control-state calendar-next-event">${getCalendarNextEventMarkup(entity)}</div>`;
}

export {
  getTodoActiveCount,
  normalizeCalendarEvents,
  formatCalendarEventRange,
  getTodoTileCountLabel,
  fetchTodoItems,
  renderTodoTileStateMarkup,
  getCalendarNextEventSummary,
  getCalendarNextEventMarkup,
  renderCalendarTileStateMarkup,
};
