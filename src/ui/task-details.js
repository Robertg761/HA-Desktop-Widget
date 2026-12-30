/** Display calendar events and edit items in to-do lists. */
import state from '../state.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import { deviceSession, hasLiveState } from '../device-connection.js';
import { t } from '../i18n.js';
import { createLineIcon } from '../entity-icons.js';
import {
  isEntityAvailable,
  getTodoCapabilities,
  handleServiceError,
  todoItemsCacheByEntity,
  callServiceWithResponse,
} from './entities.js';
import { normalizeCalendarEvents, formatCalendarEventRange, fetchTodoItems } from './tasks.js';
import {
  followDeviceDialog,
  showUnavailableDialogState,
  trackDeviceCommands,
  createEntityDetailModal,
} from './dialogs.js';

// Callers that can tell the entity was deleted pass `getEntity`, so a late response or a click
// never falls back to the opening snapshot.
const liveTodoEntity = (entity) => state.STATES?.[entity.entity_id] || entity;

// Ticking or adding an item changes the list's count in Home Assistant, which the dialog hears as a
// state change and would answer with a second read of a list it is already re-reading. The number
// of changes the person has started and not yet seen the list for is kept per list.
const todoLocalChanges = new WeakMap();

function startTodoLocalChange(container) {
  todoLocalChanges.set(container, (todoLocalChanges.get(container) || 0) + 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    todoLocalChanges.set(container, Math.max(0, (todoLocalChanges.get(container) || 1) - 1));
  };
}

const hasTodoLocalChange = (container) => (todoLocalChanges.get(container) || 0) > 0;

function renderTodoItemsInto(container, entity, items, getEntity = () => liveTodoEntity(entity)) {
  if (!container) return;
  container.innerHTML = '';

  const list = document.createElement('div');
  list.className = 'todo-items-list';

  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'entity-detail-empty';
    empty.textContent = t('No active items');
    list.appendChild(empty);
  } else {
    items.forEach((item) => {
      const row = document.createElement('label');
      row.className = 'todo-item-row';
      row.dataset.status = item.status || 'needs_action';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = item.status === 'completed';
      checkbox.disabled = !item.uid || !getTodoCapabilities(entity).canUpdate;
      if (item.uid) checkbox.dataset.uid = item.uid;

      const summary = document.createElement('span');
      summary.className = 'todo-item-summary';
      summary.textContent = item.summary || t('Untitled item');

      checkbox.addEventListener('change', async () => {
        const current = getEntity();
        if (!getTodoCapabilities(current).canUpdate) {
          checkbox.checked = item.status === 'completed';
          return;
        }
        checkbox.disabled = true;
        checkbox.dataset.pending = 'true';
        const started = deviceSession();
        const endLocalChange = startTodoLocalChange(container);
        try {
          await websocket.callService('todo', 'update_item', {
            entity_id: entity.entity_id,
            item: item.uid,
            status: checkbox.checked ? 'completed' : 'needs_action',
          });
          if (started !== deviceSession()) return;
          await loadTodoItemsInto(container, entity, { focusUid: item.uid, getEntity });
        } catch (error) {
          handleServiceError(error, utils.getEntityDisplayName(entity), started);
          if (started !== deviceSession()) return;
          checkbox.checked = !checkbox.checked;
          delete checkbox.dataset.pending;
          checkbox.disabled = !getTodoCapabilities(getEntity()).canUpdate;
          checkbox.focus();
        } finally {
          endLocalChange();
        }
      });

      row.appendChild(checkbox);
      row.appendChild(summary);
      list.appendChild(row);
    });
  }

  container.appendChild(list);
}

// A status line in a detail dialog's list area (Loading..., Unavailable), set like the empty list.
function showDetailMessage(container, text) {
  const message = document.createElement('div');
  message.className = 'entity-detail-empty';
  message.textContent = text;
  container.replaceChildren(message);
}

// Reloading replaces the list, so the checkbox or Retry button that started it is gone and focus
// falls to <body>. `focusUid` (an item uid, or true for the first control) puts it back.
//
// "Loading..." is for a list that has nothing in it yet. One that already shows items keeps them
// (dimmed) until the new ones are ready: replacing the list with a line of text made the dialog
// collapse and re-centre on every tick, and lost the scroll position of a long list.
async function loadTodoItemsInto(
  container,
  entity,
  { focusUid = null, getEntity = () => liveTodoEntity(entity) } = {}
) {
  const started = deviceSession();
  if (!hasLiveState(entity.entity_id)) {
    const items = todoItemsCacheByEntity.get(entity.entity_id)?.items;
    if (items) renderTodoItemsInto(container, getEntity(), items, getEntity);
    else showDetailMessage(container, t('Not connected to Home Assistant'));
    return;
  }
  const scroller = container.closest('.modal-body') || container;
  const scrollTop = scroller.scrollTop;
  const hadItems = container.querySelector('.todo-items-list') !== null;
  if (hadItems) container.dataset.refreshing = 'true';
  else showDetailMessage(container, t('Loading...'));
  try {
    const items = await fetchTodoItems(entity.entity_id, { force: true });
    if (
      started !== deviceSession() ||
      !container.isConnected ||
      container.closest('.modal-closing')
    )
      return;
    renderTodoItemsInto(container, getEntity(), items, getEntity);
    scroller.scrollTop = scrollTop;
  } catch {
    if (
      started !== deviceSession() ||
      !container.isConnected ||
      container.closest('.modal-closing')
    )
      return;
    const message = document.createElement('p');
    message.className = 'entity-detail-error';
    message.setAttribute('role', 'alert');
    message.textContent = t('Unable to load items');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn-secondary';
    retry.textContent = t('Retry');
    retry.onclick = () => {
      void loadTodoItemsInto(container, entity, { focusUid: true, getEntity });
    };
    container.replaceChildren(message, retry);
  } finally {
    if (started === deviceSession()) delete container.dataset.refreshing;
  }
  if (!focusUid || !container.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body && !container.contains(active)) return;
  const controls = Array.from(container.querySelectorAll('input, button')).filter(
    (control) => !control.disabled
  );
  const target =
    controls.find((control) => control.dataset.uid === focusUid) ||
    controls[0] ||
    container.closest('.modal')?.querySelector('.todo-add-form input');
  target?.focus();
}

function showTodoDetails(entity) {
  try {
    if (!entity?.entity_id) return;
    let unsubscribe = () => {};
    const modal = createEntityDetailModal({
      className: 'todo-modal',
      title: utils.getEntityDisplayName(entity),
      entity,
      onClose: () => unsubscribe(),
    });
    const body = modal.querySelector('.modal-body');
    if (!body) return;

    const addForm = document.createElement('form');
    addForm.className = 'todo-add-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control';
    input.placeholder = t('Add item');
    input.setAttribute('aria-label', t('Add item'));
    const addButton = document.createElement('button');
    addButton.type = 'submit';
    addButton.className = 'btn btn-primary';
    addButton.textContent = t('Add');
    addForm.appendChild(input);
    addForm.appendChild(addButton);

    const listContainer = document.createElement('div');
    listContainer.className = 'todo-detail-list-container';
    showDetailMessage(listContainer, t('Loading...'));

    const commands = trackDeviceCommands();
    const readOnly = document.createElement('p');
    readOnly.className = 'control-capability-note';
    readOnly.textContent = t('This list is read-only.');
    let lastState = entity.state;
    // Once Home Assistant removes the entity, the opening snapshot must not keep writes enabled.
    let removed = false;
    const liveTodo = () =>
      removed ? { ...entity, state: 'unavailable' } : state.STATES?.[entity.entity_id] || entity;
    const refreshTodo = ({ connectionChanged = false } = {}) => {
      const current = liveTodo();
      showUnavailableDialogState(modal, current);
      const capabilities = getTodoCapabilities(current);
      if (!hasLiveState(current.entity_id)) delete listContainer.dataset.refreshing;
      input.disabled = commands.pending || !capabilities.canAdd;
      addButton.disabled = commands.pending || !capabilities.canAdd;
      readOnly.hidden =
        !hasLiveState(current.entity_id) ||
        !isEntityAvailable(current) ||
        capabilities.canAdd ||
        capabilities.canUpdate;
      // Equal counts on either side of a disconnect do not mean the same items are still there.
      if (connectionChanged || current.state !== lastState) {
        lastState = current.state;
        // The person's own change reads the list again itself, once the service call is done.
        if (
          hasLiveState(current.entity_id) &&
          isEntityAvailable(current) &&
          (connectionChanged || !hasTodoLocalChange(listContainer))
        ) {
          void loadTodoItemsInto(listContainer, current, { getEntity: liveTodo });
        }
      }
      listContainer.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
        checkbox.disabled =
          !!listContainer.dataset.refreshing ||
          !!checkbox.dataset.pending ||
          !checkbox.dataset.uid ||
          !capabilities.canUpdate;
      });
    };

    addForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (commands.pending || !getTodoCapabilities(liveTodo()).canAdd) return;
      const summary = input.value.trim();
      if (!summary) return;
      const started = deviceSession();
      const finish = commands.begin();
      const endLocalChange = startTodoLocalChange(listContainer);
      refreshTodo();
      try {
        await websocket.callService('todo', 'add_item', {
          entity_id: entity.entity_id,
          item: summary,
        });
        if (started !== deviceSession()) return;
        input.value = '';
        await loadTodoItemsInto(listContainer, entity, { getEntity: liveTodo });
      } catch (error) {
        handleServiceError(error, utils.getEntityDisplayName(entity), started);
      } finally {
        endLocalChange();
        if (finish()) {
          refreshTodo();
          if (input.isConnected && !input.disabled) input.focus();
        }
      }
    });

    body.appendChild(addForm);
    body.appendChild(readOnly);
    body.appendChild(listContainer);
    unsubscribe = followDeviceDialog(modal, entity, (next, options) => {
      removed = !next;
      refreshTodo(options);
    });
    refreshTodo();
    if (isEntityAvailable(entity)) {
      void loadTodoItemsInto(listContainer, entity, { getEntity: liveTodo });
    } else showDetailMessage(listContainer, t('Unavailable'));
  } catch (error) {
    console.error('Error showing todo details:', error);
  }
}

// Line breaks that HTML event descriptions (Google Calendar's among them) mark with tags.
const CALENDAR_DESCRIPTION_BREAK_TAGS = /<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr)>/gi;

/**
 * An event description as plain text. Some calendars send HTML, which the dialog would otherwise
 * show tag by tag. Tags become the line breaks they stood for and entities are decoded; the text
 * is parsed into an inert document, so nothing in it runs or loads.
 * @param {string} description - The event's description as Home Assistant reports it.
 * @returns {string}
 */
function getCalendarDescriptionText(description) {
  if (typeof description !== 'string') return '';
  if (!/<[a-z!/][^>]*>|&[#a-z0-9]+;/i.test(description)) return description.trim();
  const marked = description.replace(CALENDAR_DESCRIPTION_BREAK_TAGS, (tag) => `${tag}\n`);
  const { body } = new DOMParser().parseFromString(marked, 'text/html');
  // Code, not words, even though textContent would include it.
  body.querySelectorAll('script, style, template').forEach((element) => element.remove());
  const text = body.textContent || '';
  return text
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderCalendarEventsInto(container, events) {
  if (!container) return;
  container.innerHTML = '';

  if (!events.length) {
    container.removeAttribute('role');
    const empty = document.createElement('div');
    empty.className = 'entity-detail-empty';
    empty.textContent = t('No upcoming events');
    container.appendChild(empty);
    return;
  }

  // The agenda is a list, so a screen reader can count it and step through it.
  container.setAttribute('role', 'list');
  events.forEach((event) => {
    const item = document.createElement('div');
    item.className = 'calendar-event-row';
    item.setAttribute('role', 'listitem');

    const summary = document.createElement('div');
    summary.className = 'calendar-event-summary';
    summary.textContent = event.summary || event.message || t('Untitled event');

    const time = document.createElement('div');
    time.className = 'calendar-event-time';
    time.textContent = formatCalendarEventRange(event);

    item.appendChild(summary);
    item.appendChild(time);

    // Where it is, which Home Assistant sends and the row used to drop.
    const locationText = typeof event.location === 'string' ? event.location.trim() : '';
    if (locationText) {
      const location = document.createElement('div');
      location.className = 'calendar-event-location';
      location.appendChild(createLineIcon('map-pin'));
      const locationName = document.createElement('span');
      locationName.textContent = locationText;
      location.appendChild(locationName);
      item.appendChild(location);
    }

    const descriptionText = getCalendarDescriptionText(event.description);
    if (descriptionText) {
      const description = document.createElement('div');
      description.className = 'calendar-event-description';
      description.textContent = descriptionText;
      item.appendChild(description);
    }

    container.appendChild(item);
  });
}

function showCalendarDetails(entity) {
  try {
    if (!entity?.entity_id) return;
    let unsubscribe;
    const modal = createEntityDetailModal({
      className: 'calendar-modal',
      title: utils.getEntityDisplayName(entity),
      entity,
      onClose: () => unsubscribe?.(),
    });
    const body = modal.querySelector('.modal-body');
    if (!body) return;

    // The list is not a live region, so a refresh does not read the whole agenda out again; this
    // line says what happened instead.
    const loadStatus = document.createElement('div');
    loadStatus.className = 'sr-only';
    loadStatus.setAttribute('role', 'status');
    const listContainer = document.createElement('div');
    listContainer.className = 'calendar-events-list';
    const toolbar = document.createElement('div');
    toolbar.className = 'calendar-toolbar';
    const range = document.createElement('p');
    range.className = 'modal-lead';
    range.textContent = t('Upcoming events for the next 7 days');
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'btn btn-secondary btn-sm';
    refresh.textContent = t('Refresh');
    toolbar.append(range, refresh);
    body.append(toolbar, listContainer, loadStatus);
    const loading = trackDeviceCommands();
    refresh.onclick = async () => {
      if (loading.pending || !hasLiveState(entity.entity_id)) return;
      const started = deviceSession();
      const finish = loading.begin();
      refresh.setAttribute('aria-busy', 'true');
      loadStatus.textContent = t('Loading...');
      listContainer.removeAttribute('role');
      showDetailMessage(listContainer, t('Loading...'));
      const start = new Date();
      const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
      try {
        const response = await callServiceWithResponse('calendar', 'get_events', {
          entity_id: entity.entity_id,
          start_date_time: start.toISOString(),
          end_date_time: end.toISOString(),
        });
        if (
          started !== deviceSession() ||
          !modal.isConnected ||
          modal.classList.contains('modal-closing')
        )
          return;
        const events = normalizeCalendarEvents(response, entity.entity_id);
        renderCalendarEventsInto(listContainer, events);
        loadStatus.textContent = events.length
          ? t('Upcoming events for the next 7 days')
          : t('No upcoming events');
        refresh.textContent = t('Refresh');
      } catch {
        if (
          started !== deviceSession() ||
          !modal.isConnected ||
          modal.classList.contains('modal-closing')
        )
          return;
        listContainer.removeAttribute('role');
        showDetailMessage(listContainer, t('Unable to load events'));
        loadStatus.textContent = t('Unable to load events');
        refresh.textContent = t('Retry');
      } finally {
        if (finish()) refresh.removeAttribute('aria-busy');
      }
    };
    // Keep the agenda readable during an outage. An empty calendar and one we could not
    // request are different, and the state string alone says nothing about upcoming events.
    const syncCalendar = () => {
      refresh.disabled = !hasLiveState(entity.entity_id);
      if (!refresh.disabled) {
        void refresh.onclick();
      } else {
        if (!listContainer.children.length || refresh.hasAttribute('aria-busy')) {
          loadStatus.textContent = t('Not connected to Home Assistant');
          showDetailMessage(listContainer, loadStatus.textContent);
        }
        refresh.removeAttribute('aria-busy');
      }
    };
    unsubscribe = followDeviceDialog(modal, entity, (_, options) => {
      if (options?.connectionChanged) syncCalendar();
    });
    syncCalendar();
  } catch (error) {
    console.error('Error showing calendar details:', error);
  }
}

export { showTodoDetails, getCalendarDescriptionText, showCalendarDetails };
