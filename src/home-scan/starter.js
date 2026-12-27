import state from '../state.js';
import { t, formatNumber } from '../i18n.js';
import { renderKeepingFocus } from '../dialogs.js';
import { discover, inventory, suggestLayout } from './devices.js';
import { MAX_ROOMS, placeBeside, rectangle } from './geometry.js';
import { MAX_PINS, replaceRoom } from './project.js';
import { action, el, heading, note } from './controls.js';

export function starterMap(project, catalog, selected) {
  let next = project;
  for (const area of catalog.areas) {
    if (
      !selected.has(area.id) ||
      next.rooms.length >= MAX_ROOMS ||
      next.rooms.some((room) => room.areaId === area.id)
    )
      continue;
    const neighbors = next.rooms.filter((room) => (room.floorId || '') === area.floorId);
    const floor = catalog.floors.get(area.floorId);
    // These are uniform display cells. Schematic rooms have no physical
    // dimensions, area or OBJ until the user supplies measurements.
    const room = {
      name: area.name,
      areaId: area.id,
      schematic: true,
      points: placeBeside(rectangle(4, 3), neighbors),
      height: 2.5,
      ...(floor && { floorId: floor.id }),
    };
    next = replaceRoom(next, next.rooms.length, room, floor);
  }
  const { assigned } = inventory(next, catalog);
  return {
    ...next,
    rooms: next.rooms.map((room, i) =>
      i < project.rooms.length ? room : suggestLayout(room, assigned[i], MAX_PINS)
    ),
  };
}

export function starterSetup({ body, footer, project, watch, write, home, back }) {
  const chosen = new Set();
  const max = MAX_ROOMS - project.rooms.length;
  let first = true,
    available = [];
  const group = el('div', 'hs-stack');
  const count = note('');
  count.setAttribute('role', 'status');
  const create = action(
    t('Build map'),
    () => {
      const next = starterMap(project, discover(state, project), chosen);
      if (next.rooms.length > project.rooms.length && write(next)) home(project.rooms.length);
      else refresh();
    },
    'house',
    'hs-primary'
  );
  const all = action(
    t('Select all'),
    () => {
      for (const area of available) {
        if (chosen.size >= max) break;
        chosen.add(area.id);
      }
      refresh();
    },
    '',
    'hs-compact'
  );
  const none = action(
    t('Clear selection'),
    () => {
      chosen.clear();
      refresh();
    },
    '',
    'hs-compact'
  );
  function update() {
    count.textContent = t('{{count}} selected · room limit {{limit}}', {
      count: formatNumber(chosen.size),
      limit: formatNumber(max),
    });
    create.disabled = !chosen.size;
    all.disabled = chosen.size >= Math.min(available.length, max);
    none.disabled = !chosen.size;
    for (const box of group.querySelectorAll('input'))
      box.disabled = !box.checked && chosen.size >= max;
  }
  function refresh() {
    const catalog = discover(state, project);
    available = catalog.areas.filter((a) => !project.rooms.some((room) => room.areaId === a.id));
    for (const id of chosen) if (!available.some((a) => a.id === id)) chosen.delete(id);
    const groups = new Map();
    for (const area of available) {
      if (first && chosen.size < max && !project.skipped.includes(area.id)) chosen.add(area.id);
      if (!groups.has(area.floorId)) groups.set(area.floorId, []);
      const box = el('input');
      box.type = 'checkbox';
      box.checked = chosen.has(area.id);
      box.dataset.focusKey = 'area-' + area.id;
      box.onchange = () => {
        if (box.checked) chosen.add(area.id);
        else chosen.delete(area.id);
        update();
      };
      groups.get(area.floorId).push(
        el(
          'label',
          'hs-row hs-entry',
          box,
          el('strong', 'hs-entry-name', area.name),
          note(
            t('{{count}} devices', {
              count: formatNumber(catalog.byArea.get(area.id)?.length || 0),
            })
          )
        )
      );
    }
    first = false;
    renderKeepingFocus(group, () => {
      group.replaceChildren();
      for (const [id, items] of groups)
        group.append(heading(catalog.floors.get(id)?.name || t('Main floor')), ...items);
      if (!available.length) group.append(note(t('No matching rooms')));
    });
    update();
  }
  body.append(
    heading(t('Build from areas')),
    note(
      t(
        'Start with unmeasured rooms and suggested device locations. Measure each room later for dimensions and export.'
      )
    ),
    el('div', 'hs-row', all, none),
    count,
    group
  );
  footer.append(action(t('Back'), back), create);
  refresh();
  watch(refresh);
}
