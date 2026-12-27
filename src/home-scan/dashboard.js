import { t, formatNumber } from '../i18n.js';
import { renderKeepingFocus } from '../dialogs.js';
import state from '../state.js';
import { createLineIcon } from '../entity-icons.js';
import { clusterChooser, groupedRows, searchControls } from './device-list.js';
import { attentionPanel } from './home-view.js';
import { roomReadings } from './markers.js';
import { MAX_ROOMS, roomModel } from './geometry.js';
import { action, area, el, field, heading, note, scene } from './controls.js';
import { discover, inventory, activeRoom, catalogChanged } from './devices.js';
import { connectionNotice, downloadFile } from './setup.js';

export function dashboard({
  body,
  footer,
  project,
  initial,
  watch,
  live,
  actions,
  simulate,
  preferences,
}) {
  const { rooms } = project;
  const prior = preferences.read();
  let selected = initial,
    focused = !!prior.focused,
    catalog,
    assigned,
    loose,
    claimed,
    models,
    visible;
  const level = () => rooms[selected].floorId || '';
  const selector = el('select');
  const floors = field(t('Floor'), selector);
  const savedView = (extra = {}) => preferences.save({ focused, ...extra }, rooms[selected]);
  const expanded = new Set();
  const rowElements = new Map();
  const attention = attentionPanel(state, rooms, (index) => {
    focused = true;
    select(index);
    body.scrollTop = 0;
  });
  const choice = el('div', 'hs-stack hs-chooser');
  const chooser = clusterChooser(
    choice,
    () => models[visible.indexOf(selected)].devices,
    (d) => {
      if (!live.open(d)) actions.devices(selected, d.id);
    }
  );
  const filters = searchControls(() => {
    chooser.close();
    updateLive();
  });
  const { frame, controls, view } = scene({
    plan: !!prior.plan,
    ...(Number.isFinite(prior.angle) && { angle: prior.angle }),
    onView: (plan, angle) => savedView({ plan, angle }),
    cluster: (ids) => chooser.open(ids),
    rooms: [rooms[selected]],
    selected: 0,
    select: (i) => select(visible[i]),
    device: (id) => {
      const d = assigned[selected].find((device) => device.id === id);
      if (d && !live.open(d)) actions.devices(selected, id);
    },
  });
  const glance = el('div', 'hs-row hs-glance');
  frame.append(glance);
  const chips = el('div', 'hs-row hs-chips');
  const summary = el('div', 'hs-row hs-summary');
  const readings = el('div', 'hs-stack hs-readings');
  const notice = el('div', 'hs-stack');
  const offline = el('div', 'hs-stack');
  const focus = action(
    t('Focus room'),
    () => {
      focused = !focused;
      savedView();
      refresh();
    },
    'box',
    'hs-compact'
  );
  const exportModel = action(
    t('Export OBJ'),
    () => {
      const floorRooms = rooms.filter((r) => !r.schematic && (r.floorId || '') === level());
      downloadFile(roomModel(floorRooms), 'text/plain', '3D Home.obj');
    },
    'box',
    'hs-compact'
  );
  controls.append(focus, exportModel);
  const edit = action(t('Edit room'), () => actions.edit(selected), 'pencil');
  const add = action(t('Add room'), () => actions.capture(selected), 'plus', 'hs-primary');
  add.disabled = rooms.length >= MAX_ROOMS;
  const organize = action(
    t('Place devices'),
    () => actions.devices(selected),
    'map-pin',
    'hs-primary'
  );
  const setup = action(
    t('Room checklist'),
    () => actions.checklist(selected),
    'list-checks',
    'hs-compact'
  );
  const manage = action(t('Manage home'), () => actions.manage(selected), 'settings', 'hs-compact');
  const pin = action(
    t('Pin floor'),
    () => {
      const pinned = preferences.read().pinned;
      savedView({ pinned: pinned === level() ? undefined : level() });
      updateFavorite();
    },
    '',
    'hs-compact'
  );
  const favorite = action(
    '',
    () => {
      const target = rooms.findIndex((room) => (room.floorId || '') === preferences.read().pinned);
      if (target >= 0) {
        focused = false;
        select(target);
      }
    },
    '',
    'hs-compact'
  );
  function updateFavorite() {
    const pinned = preferences.read().pinned;
    const here = pinned === level();
    pin.hidden = selector.options.length < 2;
    pin.setAttribute('aria-pressed', String(here));
    pin.textContent = here ? t('Unpin floor') : t('Pin floor');
    const exists = [...selector.options].find((option) => option.value === pinned);
    favorite.hidden = !exists || here;
    if (exists) favorite.textContent = t('Go to {{floor}}', { floor: exists.textContent });
  }
  const source = el('select');
  const ambient = field(t('Temperature source'), source);
  source.onchange = () => {
    const current = models[visible.indexOf(selected)];
    actions.ambient(
      selected,
      current.sources.find((d) => d.id === source.value)
    );
  };
  function updateSource(room) {
    ambient.hidden = !room.ambient && room.sources.length < 2;
    if (ambient.hidden) return;
    const placeholder =
      room.sources.filter((d) => d.kind === 'temperature').length > 1
        ? t('Choose a sensor')
        : t('Automatic');
    const options = [new Option(placeholder, '')];
    for (const device of room.sources)
      options.push(
        new Option(
          device.name + ' · ' + device.id + (!device.available ? ' · ' + t('Unavailable') : ''),
          device.id
        )
      );
    if (room.ambient && !room.sourceId) {
      const missing = new Option(room.ambient.name + ' · ' + t('Unavailable'), 'missing');
      missing.disabled = true;
      options.push(missing);
    }
    source.replaceChildren(...options);
    source.value = room.ambient ? room.sourceId || 'missing' : '';
  }
  const top = el('div', 'hs-row hs-home-tools', floors, pin, favorite, setup, manage);
  if (simulate) top.append(action(t('Simulate activity'), simulate, 'activity', 'hs-compact'));
  body.append(
    top,
    offline,
    attention.element,
    frame,
    choice,
    controls,
    chips,
    summary,
    ambient,
    notice,
    filters.element,
    readings
  );
  footer.append(edit, add, organize);
  selector.onchange = () => {
    const index = rooms.findIndex((room) => (room.floorId || '') === selector.value);
    if (index !== -1) {
      focused = false;
      select(index);
    }
  };
  function select(index) {
    if (!Number.isInteger(index) || !rooms[index]) return;
    selected = index;
    savedView();
    filters.reset();
    refresh();
  }
  function deviceRow(d) {
    const row = el('div', 'hs-row hs-device-row');
    const label = d.name + ' · ' + d.value;
    const open = action(
      label,
      () => {
        if (!live.open(d)) actions.devices(selected, d.id);
      },
      d.icon,
      'hs-decorated'
    );
    open.dataset.focusKey = 'room-info-' + d.id;
    open.title = d.name;
    row.append(open);
    if (d.pin?.reviewPosition && !d.missing && !d.unconfirmed)
      row.append(
        action(t('Check position'), () => actions.devices(selected, d.id), 'map-pin', 'hs-compact')
      );
    if (d.unconfirmed && !d.missing)
      row.append(
        action(
          t('Review link'),
          () => actions.devices(selected, d.id),
          'triangle-alert',
          'hs-compact'
        )
      );
    else if (d.missing && catalog.devices.length)
      row.append(
        action(
          t('Replace'),
          () => actions.devices(selected, d.id, 'replace'),
          'refresh-cw',
          'hs-compact'
        )
      );
    else if (['light', 'switch'].includes(d.domain)) {
      const toggle = action(
        d.active ? t('Turn off') : t('Turn on'),
        () => live.toggle(d),
        'power',
        'hs-device hs-compact'
      );
      toggle.dataset.focusKey = 'hs-room-' + d.id;
      toggle.setAttribute('aria-pressed', String(d.active));
      toggle.setAttribute('aria-label', toggle.textContent + ' · ' + d.name);
      toggle.disabled = !d.available || !['on', 'off'].includes(d.entity.state);
      row.append(toggle);
    } else if (!d.available) open.disabled = true;
    rowElements.set(d.id, row);
    return row;
  }
  function refresh() {
    chooser.close();
    updateFavorite();
    const floor = rooms.map((_, i) => i).filter((i) => (rooms[i].floorId || '') === level());
    visible = focused ? [selected] : floor;
    focus.hidden = floor.length < 2;
    exportModel.disabled = !floor.some((i) => !rooms[i].schematic);
    focus.textContent = focused ? t('Show floor') : t('Focus room');
    focus.setAttribute('aria-pressed', String(focused));
    selector.value = level();
    updateLive();
    const current = models[visible.indexOf(selected)];
    renderKeepingFocus(chips, () => {
      chips.replaceChildren(
        ...floor.map((i) => {
          const label = action(rooms[i].name, () => select(i), '', 'hs-compact');
          label.setAttribute('aria-pressed', String(i === selected));
          label.dataset.focusKey = 'select-room-' + i;
          return label;
        })
      );
    });
    chips.hidden = floor.length === 1;
    summary.replaceChildren(
      heading(current.name),
      el('bdi', 'hs-area', current.schematic ? t('Unmeasured') : area(current.points))
    );
    const contents = [];
    if (floor.some((i) => rooms[i].schematic))
      contents.push(note(t('Unmeasured rooms are schematic and left out of OBJ exports.')));
    if (current.schematic)
      contents.push(action(t('Measure room'), () => actions.edit(selected), 'ruler', 'hs-compact'));
    const pending = catalog.areas.find((area) => area.id === project.pending);
    if (pending && rooms.length < MAX_ROOMS && !rooms.some((room) => room.areaId === pending.id)) {
      contents.push(
        action(
          t('Resume') + ' · ' + pending.label,
          () => actions.capture(selected, pending.id),
          'play',
          'hs-compact'
        )
      );
    }
    if (live.online() && current.areaId && !catalog.areas.some((a) => a.id === current.areaId))
      contents.push(
        note(t('This area is no longer available. Choose a new area or keep the room unlinked.'))
      );
    if (!current.devices.length)
      contents.push(
        note(
          t('No devices linked. Choose Place devices to add one, or edit the room to link an area.')
        )
      );
    else {
      const count = current.devices.filter((d) => !d.pin).length;
      if (count)
        contents.push(
          note(
            count === 1
              ? t('1 device ready to place')
              : t('{{count}} devices ready to place', { count: formatNumber(count) })
          )
        );
      if (live.online() && current.devices.some((d) => d.missing))
        contents.push(
          note(t('A saved device is missing. Check the connection or choose a replacement.'))
        );
    }
    const unassigned = loose.filter((d) => d.unassigned);
    if (unassigned.length)
      contents.push(
        action(
          unassigned.length === 1
            ? t('1 unassigned device')
            : t('{{count}} unassigned devices', { count: formatNumber(unassigned.length) }),
          () => actions.devices(selected, null, true),
          'plus',
          'hs-compact'
        )
      );
    renderKeepingFocus(notice, () => notice.replaceChildren(...contents));
  }
  // An update from an upstairs sensor should not steal focus or rebuild
  // the floor being viewed. Keep every unaffected button in place as well.
  function updateLive(changes) {
    attention.update(assigned, live.online(), changes);
    const dirty = changes && new Set(changes.map(({ entityId }) => claimed.get(entityId)));
    if (dirty && !visible.some((i) => dirty.has(i))) return;
    const online = live.online();
    models = visible.map((i, pos) =>
      dirty && !dirty.has(i) ? models[pos] : activeRoom(rooms[i], assigned[i], state, online)
    );
    const active = visible.indexOf(selected);
    const shown = filters.active()
      ? models.map((model, i) =>
          i !== active ? model : { ...model, markers: model.markers.filter(filters.matches) }
        )
      : models;
    view.update({ rooms: shown, selected: active }, !changes);
    if (dirty && !dirty.has(selected)) return;
    const current = models[active];
    updateSource(current);
    filters.element.hidden = current.devices.length < 2 && !filters.active();
    glance.replaceChildren(
      ...roomReadings(current).map(([icon, text]) =>
        el('span', 'hs-row', createLineIcon(icon), el('bdi', '', text))
      )
    );
    glance.hidden = !glance.hasChildNodes();
    renderKeepingFocus(readings, () => {
      if (!changes) {
        rowElements.clear();
        const rows = current.devices.filter(filters.matches);
        readings.replaceChildren(...groupedRows(rows, deviceRow, expanded, filters.active()));
        if (!rows.length && filters.active()) readings.append(note(t('No matching devices')));
      } else {
        const ids = new Set(changes.map(({ entityId }) => entityId));
        for (const d of current.devices)
          if (ids.has(d.id)) {
            const previous = rowElements.get(d.id);
            if (previous) previous.replaceWith(deviceRow(d));
          }
      }
    });
  }
  function reconnect() {
    catalog = discover(state, project);
    const links = inventory(project, catalog);
    assigned = links.assigned;
    loose = links.loose;
    claimed = links.claimed;
    const used = new Set(rooms.map((room) => room.floorId || ''));
    floors.hidden = used.size === 1 && used.has('');
    selector.replaceChildren();
    if (used.has('')) selector.add(new Option(t('Main floor'), ''));
    for (const floor of catalog.floors.values())
      if (used.has(floor.id)) selector.add(new Option(floor.name, floor.id));
    connectionNotice(offline, live, true);
    refresh();
  }
  reconnect();
  watch(reconnect, (changes) => {
    if (catalogChanged(catalog, changes)) reconnect();
    else updateLive(changes);
  });
}
