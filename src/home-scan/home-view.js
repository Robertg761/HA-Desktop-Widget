import { buildRightNowPage, classifyRightNowEntity } from '../right-now.js';
import { entityAreaIds } from '../room-dashboard.js';
import { getEntityDisplayName, getEntityDisplayState } from '../utils.js';
import { t } from '../i18n.js';
import { renderKeepingFocus } from '../dialogs.js';
import { action, el, heading, note } from './controls.js';

// These are per-computer display choices. Never export them with a plan.
export function viewStore(storage, key) {
  const id = '3d-view:' + key.slice('3d-home:'.length);
  let value = {};
  try {
    const data = JSON.parse(storage?.getItem(id));
    if (data?.version === 1) {
      value = { plan: !!data.plan, focused: !!data.focused };
      if (Number.isFinite(data.angle)) value.angle = data.angle % (2 * Math.PI);
      if (typeof data.pinned === 'string' && data.pinned.length <= 160) value.pinned = data.pinned;
      if (typeof data.floor === 'string' && typeof data.room === 'string') {
        value.floor = data.floor;
        value.room = data.room;
      }
    }
  } catch {
    /* Start with the first room if a setting cannot be read. */
  }
  const label = (room) => (room.areaId ? 'area:' + room.areaId : 'room:' + room.name);
  function save(change, room) {
    if (room) {
      value.room = label(room);
      value.floor = room.floorId || '';
    }
    Object.assign(value, change);
    try {
      storage?.setItem(id, JSON.stringify({ version: 1, ...value }));
    } catch {
      /* A display preference should not block editing. */
    }
  }
  function initial(rooms) {
    const selected = rooms.findIndex(
      (room) => label(room) === value.room && (room.floorId || '') === value.floor
    );
    return selected >= 0
      ? selected
      : Math.max(
          0,
          rooms.findIndex((room) => (room.floorId || '') === value.pinned)
        );
  }
  function clear() {
    value = {};
    storage?.removeItem(id);
  }
  return { initial, save, clear, read: () => value };
}

const important = new Set([
  'alarms',
  'unlocked',
  'open',
  'problems',
  'battery',
  'offline',
  'updates',
]);
function rightNowOptions(state) {
  return {
    getName: getEntityDisplayName,
    batteryThreshold: state.CONFIG?.ui?.rightNowBatteryThreshold,
    hiddenEntities: state.CONFIG?.rightNowHiddenEntities,
    includeUpdates: state.CONFIG?.ui?.rightNowIncludeUpdates !== false,
  };
}

// Use the widget's own classification, diagnostic exceptions, hidden-entity
// rules, thresholds and device-level offline deduplication. Alarm panels and
// diagnostics may be absent from the marker catalog but still have HA areas.
export function attentionItems(state, rooms, assigned) {
  const registry = state.ENTITY_REGISTRY || [];
  const { groups } = buildRightNowPage(
    state.STATES,
    { entities: registry },
    rightNowOptions(state)
  );
  const byArea = entityAreaIds(registry, state.DEVICE_REGISTRY || []);
  const linked = new Map();
  assigned.forEach((list, index) => {
    for (const d of list) if (!d.missing && !d.unconfirmed) linked.set(d.id, index);
  });
  const items = [];
  for (const group of important)
    for (const id of groups[group]) {
      const entity = state.STATES[id];
      const area = byArea.get(id);
      const index = linked.get(id) ?? (area ? rooms.findIndex((room) => room.areaId === area) : -1);
      if (group !== 'alarms' && rooms[index]?.hidden?.includes(id)) continue;
      if (index < 0 && !['alarms', 'unlocked', 'problems'].includes(group)) continue;
      items.push({
        id,
        group,
        index,
        name: getEntityDisplayName(entity),
        value: getEntityDisplayState(entity),
      });
    }
  return items;
}
export function attentionPanel(state, rooms, select) {
  const element = el('section', 'hs-stack hs-attention');
  element.setAttribute('aria-label', t('Right now'));
  const labels = {
    alarms: t('Alarms'),
    unlocked: t('Unlocked'),
    open: t('Open'),
    problems: t('Problems'),
    battery: t('Low battery'),
    offline: t('Offline'),
    updates: t('Updates'),
  };
  let active = new Set(),
    last;
  function update(assigned, online, changes) {
    if (
      changes &&
      !changes.some(
        ({ entityId, entity }) =>
          active.has(entityId) ||
          entity?.state === 'unavailable' ||
          important.has(classifyRightNowEntity(entity, rightNowOptions(state)))
      )
    )
      return;
    const items = online ? attentionItems(state, rooms, assigned) : [];
    const signature = JSON.stringify(items);
    if (signature === last) return;
    last = signature;
    active = new Set(items.map((item) => item.id));
    element.hidden = !items.length;
    renderKeepingFocus(element, () => {
      element.replaceChildren();
      if (!items.length) return;
      element.append(heading(t('Right now')));
      for (const item of items) {
        const { id, group, index, name, value } = item;
        const label = [
          ...new Set([labels[group], rooms[index]?.name, name, value].filter(Boolean)),
        ].join(' · ');
        const row =
          index >= 0
            ? action(
                label,
                () => select(index),
                group === 'alarms' ? 'siren' : 'map-pin',
                'hs-compact'
              )
            : note(label);
        row.dataset.focusKey = 'attention-' + id;
        row.dataset.attention = group;
        element.append(row);
      }
    });
  }
  return { element, update };
}
