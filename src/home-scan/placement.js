import { renderKeepingFocus, showConfirm, showToast } from '../dialogs.js';
import { t, formatNumber } from '../i18n.js';
import state from '../state.js';
import { action, undoLabel, el, field, heading, note, numeric, number, scene } from './controls.js';
import {
  activeRoom,
  catalogChanged,
  assignPin,
  discover,
  inventory,
  readDevice,
  removeDevice,
  suggestLayout,
} from './devices.js';
import { categoryChoice, clusterChooser, groupedRows, matchesDevice } from './device-list.js';
import { bounds } from './geometry.js';
import { MAX_PINS, MOUNTS } from './project.js';
import { anchored, atWindow, movePin, suggestPin } from './position.js';

const mounts = () => ({
  ceiling: t('Ceiling'),
  wall: t('Wall'),
  floor: t('Floor surface'),
  window: t('Window'),
  free: t('Free placement'),
});

// The placement screen edits an isolated draft. Previewing, positioning,
// replacing and verifying a link never call an HA service on their own.
export function placeDevices({
  body,
  footer,
  signal,
  watch,
  project,
  index,
  initial,
  startPicker,
  resume,
  autosave,
  save,
  back,
  live,
}) {
  let draft = resume || project,
    catalog,
    assigned,
    claimed,
    blocked,
    loose,
    current = initial,
    history = [],
    picker = false,
    replacing = false,
    limit = 40;
  const room = () => draft.rooms[index];
  const { frame, controls, view, setPlan, navigation } = scene({
    rooms: [room()],
    selected: 0,
    plan: true,
    placement: true,
    device: select,
    cluster: (ids) => chooser.open(ids),
    position: positionAt,
  });
  frame.classList.add('hs-editing');
  const choice = el('div', 'hs-stack hs-chooser');
  const chooser = clusterChooser(
    choice,
    () => activeRoom(room(), assigned[index], state, live.online()).devices,
    (device) => select(device.id)
  );
  const expanded = new Set();
  const title = heading(room().name);
  const count = note('');
  const status = el('p', 'hs-warning');
  status.setAttribute('role', 'status');
  const editor = el('div', 'hs-stack hs-place-form');
  const tools = el('div', 'hs-row hs-actions');
  const rows = el('div', 'hs-stack hs-pick-list');
  const query = el('input');
  query.type = 'search';
  query.placeholder = t('Search devices');
  query.setAttribute('aria-label', query.placeholder);
  const filter = el('select');
  filter.add(new Option(t('Unassigned'), 'loose'));
  filter.add(new Option(t('All devices'), 'all'));
  const category = categoryChoice();
  const pickerFilter = field(t('Devices'), filter);
  const kindField = field(t('Filter'), category);
  const search = el('div', 'hs-fields', pickerFilter, kindField, field(t('Search'), query));
  const nextUnverified = action(
    t('Next device'),
    () => {
      const list = assigned[index],
        at = list.findIndex((device) => device.id === current);
      const next = [...list.slice(at + 1), ...list.slice(0, at)].find(
        (device) => !device.pin?.verified || device.missing
      );
      if (next) {
        select(next.id);
        body.scrollTop = 0;
      }
    },
    'arrow-right',
    'hs-compact'
  );
  const auto = action(
    t('Place automatically'),
    () => {
      const next = suggestLayout(room(), assigned[index], MAX_PINS);
      updateRoom(next);
    },
    'layout-grid',
    'hs-compact'
  );
  const undo = action(
    undoLabel(),
    () => {
      const last = history.pop();
      if (last) {
        draft = last.project;
        autosave(draft);
        current = last.current;
        picker = false;
        refresh();
      }
    },
    'undo-2',
    'hs-compact'
  );
  const add = action(t('Add device'), () => pick(false), 'plus', 'hs-compact');
  const exitPicker = action(
    t('Back'),
    () => {
      picker = false;
      query.value = '';
      refresh();
    },
    '',
    'hs-compact'
  );
  tools.append(auto, add, nextUnverified, exitPicker);
  const done = action(t('Save layout'), () => save(draft), 'circle-check', 'hs-primary');
  const toolbar = el('div', 'hs-row hs-toolbar', controls, undo);
  body.append(
    title,
    count,
    frame,
    choice,
    toolbar,
    navigation,
    status,
    tools,
    editor,
    search,
    rows
  );
  footer.append(action(t('Discard layout changes'), back), done);
  let readout, testReading, wasAvailable, couldFlash;

  function pick(replace) {
    picker = true;
    category.value = 'all';
    replacing = replace;
    filter.value = !replace && loose.some((device) => device.unassigned) ? 'loose' : 'all';
    query.value = '';
    limit = 40;
    refresh();
    query.focus();
  }
  function edit(next, id = current) {
    history.push({ project: draft, current });
    history = history.slice(-32);
    draft = next;
    if (picker) query.value = '';
    autosave(draft);
    current = id;
    picker = false;
    refresh();
  }
  function updateRoom(next, id = current) {
    const rooms = draft.rooms.slice();
    rooms[index] = next;
    edit({ ...draft, rooms }, id);
  }
  const selected = () => assigned[index].find((d) => d.id === current);
  function select(id) {
    current = id;
    picker = false;
    refresh();
  }
  function pinFor(device) {
    const pin = device.pin || suggestPin(room(), device, room().pins?.length || 0);
    return pin.windowId
      ? atWindow(
          pin,
          room().pins.find((p) => p.id === pin.windowId)
        )
      : pin;
  }
  function put(device, pin) {
    if (!device.pin && (room().pins?.length || 0) >= MAX_PINS) {
      status.textContent = t('This room is full. Remove a marker to add another.');
      return;
    }
    edit(
      assignPin(
        draft,
        index,
        { ...pin, id: device.id, name: device.name, registryId: device.registryId || undefined },
        device.pin?.id || device.id,
        device.kind
      ),
      device.id
    );
  }
  function positionAt(id, point) {
    const device = assigned[index].find((d) => d.id === id);
    if (!device || device.unconfirmed) return;
    put(device, movePin(room(), { ...pinFor(device), windowId: undefined }, point));
  }
  function draw() {
    const model = activeRoom(room(), assigned[index], state, live.online());
    const device = selected();
    if (!picker && device && !device.missing && !device.pin) {
      model.markers.push({ ...readDevice(device, state, live.online()), pin: pinFor(device) });
    }
    if (!picker)
      model.markers = model.markers.filter((d) => matchesDevice(d, query.value, category.value));
    view.update({
      rooms: [model],
      currentDevice:
        !picker && device && !device.unconfirmed && model.markers.some((m) => m.id === device.id)
          ? device.id
          : null,
    });
    if (readout && device) {
      const value = readDevice(device, state, live.online()).value;
      readout.textContent = value;
      if (testReading && testReading.textContent !== value) testReading.textContent = value;
    }
    for (const button of rows.querySelectorAll('[data-reading]')) {
      const found = catalog.byId.get(button.dataset.reading);
      if (found && (picker || !assigned[index].find((row) => row.id === found.id)?.missing))
        button.textContent = readDevice(found, state, live.online()).value;
    }
  }
  function renderEditor() {
    editor.replaceChildren();
    readout = testReading = null;
    if (picker) {
      editor.append(
        note(
          replacing
            ? t('Choose a replacement. The new device will keep the marker position.')
            : t('Choose a device to link here. Its Home Assistant area will stay unchanged.')
        )
      );
      return;
    }
    const item = selected();
    if (!item) {
      editor.append(note(t('Add a device to place it on the floor plan.')));
      return;
    }
    const device = readDevice(item, state, live.online());
    wasAvailable = device.available;
    couldFlash = live.canFlash(device);
    readout = el('bdi', 'hs-reading', device.value);
    editor.append(el('div', 'hs-row hs-summary', heading(device.name), readout));
    const replace = action(t('Replace device'), () => pick(true), 'refresh-cw', 'hs-compact');
    const remove = action(
      t('Remove from room'),
      () => {
        updateRoom(removeDevice(room(), device), null);
      },
      'minus',
      'hs-compact hs-danger'
    );
    if (device.unconfirmed && !device.missing) {
      const confirm = action(
        t('Confirm link'),
        async () => {
          const before = draft;
          const accepted = await showConfirm(
            t('Confirm device link?'),
            t('Link {{saved}} to {{current}} ({{id}})? This enables live controls.', {
              saved: device.pin.name,
              current: device.name,
              id: device.id,
            }),
            { confirmText: t('Confirm link'), confirmClass: 'btn-primary' }
          );
          const fresh = discover(state, draft).byId.get(device.id);
          if (
            !accepted ||
            signal.aborted ||
            before !== draft ||
            current !== device.id ||
            !fresh ||
            fresh.registryId !== device.registryId ||
            !live.online()
          )
            return;
          put(device, { ...device.pin, unconfirmed: false, verified: false });
        },
        'circle-check',
        'hs-primary hs-compact'
      );
      confirm.disabled = !live.online();
      editor.append(
        el(
          'p',
          'hs-warning',
          t('Only the entity ID matches. Check the device before enabling controls.')
        ),
        note(device.pin.name + ' → ' + device.name + ' · ' + device.id),
        el('div', 'hs-row', confirm, replace, remove)
      );
      return;
    }
    if (device.missing && live.online())
      editor.append(note(t('This device is missing or hidden. Replace it to reuse its position.')));
    const pin = pinFor(device);
    if (pin.reviewPosition)
      editor.append(
        el('p', 'hs-warning', t('The room shape changed. Check this position before verifying it.'))
      );
    const place = action(
      t('Place here'),
      () => put(device, pin),
      'map-pin',
      'hs-primary hs-compact'
    );
    const location = anchored(room(), pin);
    const box = bounds(room().points);
    const mount = el('select');
    for (const key of MOUNTS) mount.add(new Option(mounts()[key], key));
    mount.value = pin.mount;
    mount.onchange = () =>
      put(
        device,
        movePin(room(), { ...pin, mount: mount.value, windowId: undefined }, location.point)
      );
    const position = el('details', 'hs-details');
    position.open = !!positionOpen;
    position.ontoggle = () => {
      if (position.isConnected) positionOpen = position.open;
    };
    const x = numeric(t('X position (m)'), 0, Number(number(box.width)), (value) =>
      positionAt(device.id, [value + box.x, location.point[1]])
    );
    const z = numeric(t('Z position (m)'), 0, Number(number(box.depth)), (value) =>
      positionAt(device.id, [location.point[0], value + box.z])
    );
    x.input.value = number(location.point[0] - box.x);
    z.input.value = number(location.point[1] - box.z);
    const height = numeric(t('Height (m)'), 0, Number(number(room().height)), (value) =>
      put(device, { ...pin, height: value })
    );
    height.input.value = number(location.height);
    height.input.disabled = ['ceiling', 'floor'].includes(pin.mount) || !!pin.windowId;
    const direction = numeric(t('Direction (°)'), 0, 360, (value) =>
      put(device, { ...pin, angle: value % 360 })
    );
    direction.input.value = number(pin.angle);
    direction.element.hidden = !['camera', 'motion'].includes(device.kind);
    const specifics = el(
      'div',
      'hs-fields',
      field(t('Mount'), mount),
      height.element,
      direction.element
    );
    if (room().schematic) {
      height.element.hidden = position.hidden = true;
      editor.append(
        note(
          t(
            'Unmeasured room. Position markers on the plan or measure the room for exact distances.'
          )
        )
      );
    }
    if (device.kind === 'blind') {
      const win = el('select');
      win.add(new Option(t('Choose a position'), ''));
      for (const d of assigned[index].filter((d) => d.kind === 'window' && d.pin))
        win.add(new Option(d.name, d.pin.id));
      if (pin.windowId && ![...win.options].some((o) => o.value === pin.windowId))
        win.add(new Option(t('Missing device'), pin.windowId));
      win.value = pin.windowId || '';
      win.onchange = () => {
        const anchor = assigned[index].find((d) => d.pin?.id === win.value)?.pin;
        put(device, { ...atWindow(pin, anchor), windowId: anchor?.id });
      };
      specifics.append(field(t('Link to window'), win));
      if (win.options.length === 1)
        specifics.append(note(t('Place a window sensor first to link these blinds.')));
    }
    position.append(el('summary', '', t('Position')), el('div', 'hs-fields', x.element, z.element));
    const actions = el('div', 'hs-row');
    if (!device.pin) actions.append(place);
    const tests = el('div', 'hs-row');
    testReading = el('bdi', 'hs-reading', device.value);
    testReading.setAttribute('role', 'status');
    const testPanel = el(
      'details',
      'hs-details hs-test',
      el('summary', '', t('Test device')),
      el(
        'div',
        'hs-stack',
        el(
          'div',
          'hs-row hs-summary',
          el('strong', '', device.name + ' · ' + device.id),
          testReading
        ),
        note(
          t(
            'Live tests take effect immediately. Discarding the layout only undoes placement and link edits.'
          )
        ),
        tests
      )
    );
    const testing = () =>
      testPanel.open && testPanel.isConnected && current === device.id && !signal.aborted;
    if (live.canOpen(device)) {
      const open = action(
        live.hasControls(device) ? t('Controls') : t('Activity'),
        () => testing() && live.open(device),
        'sliders-horizontal',
        'hs-compact'
      );
      open.disabled = !device.available;
      tests.append(open);
    }
    if (device.domain === 'switch' || device.domain === 'light') {
      const toggle = action(
        t('Toggle'),
        async () => {
          if (!testing()) return;
          toggle.disabled = true;
          try {
            await live.toggle(device);
          } finally {
            if (testing()) toggle.disabled = !readDevice(item, state, live.online()).available;
          }
        },
        'power',
        'hs-compact'
      );
      toggle.disabled = !device.available;
      tests.append(toggle);
    }
    if (couldFlash) {
      const identify = action(
        t('Flash light'),
        async () => {
          if (!testing()) return;
          identify.disabled = true;
          try {
            const accepted = await showConfirm(
              t('Flash light?'),
              t('Send a short flash to {{name}} now?', { name: device.name }),
              { confirmText: t('Flash light') }
            );
            if (accepted && testing()) {
              if (await live.flash(device)) showToast(t('Flash requested'), 'success');
            }
          } finally {
            identify.disabled = false;
          }
        },
        'lightbulb',
        'hs-compact'
      );
      identify.disabled = !device.available;
      tests.append(identify);
    }
    const verify = action(
      pin.verified ? t('Verified') : t('Mark verified'),
      () => {
        const fresh = readDevice(item, state, live.online());
        if (fresh.available || pin.verified)
          put(device, { ...pin, verified: !pin.verified, reviewPosition: false });
      },
      'circle-check',
      'hs-compact'
    );
    verify.disabled = !device.available && !pin.verified;
    verify.setAttribute('aria-pressed', String(!!pin.verified));
    if (!device.missing) actions.append(verify);
    const more = el('details', 'hs-details');
    more.append(
      el('summary', '', t('Device link')),
      note(device.id),
      el('div', 'hs-row', replace, remove)
    );
    editor.append(
      note(
        t(
          'Drag a marker or click the plan to place it. Check the live reading or test its controls before marking it verified.'
        )
      ),
      specifics,
      position,
      actions
    );
    if (device.missing) {
      if (catalog.devices.length) actions.append(replace);
      actions.append(remove);
    } else editor.append(more);
    if (tests.hasChildNodes()) editor.append(testPanel);
  }

  let positionOpen = false;
  async function attach(device) {
    const previous = replacing ? selected() : null;
    const before = draft;
    const from = claimed.get(device.id);
    if (from !== undefined && from !== index) {
      const accepted = await showConfirm(
        t('Move device?'),
        t('Move {{name}} from {{room}} to this room?', {
          name: device.name,
          room: draft.rooms[from].name,
        }),
        { confirmText: t('Move') }
      );
      if (!accepted || signal.aborted || before !== draft || !picker) return;
    }
    const fresh = discover(state, draft).byId.get(device.id);
    if (!fresh || fresh.registryId !== device.registryId || !canPick(device)) {
      refresh();
      return;
    }
    const pin = previous?.pin
      ? pinFor(previous)
      : suggestPin(room(), device, room().pins?.length || 0);
    if (!previous?.pin && (room().pins?.length || 0) >= MAX_PINS) {
      status.textContent = t('This room is full. Remove a marker to add another.');
      return;
    }
    const next = {
      ...pin,
      id: device.id,
      name: device.name,
      registryId: device.registryId || undefined,
      verified: false,
      unconfirmed: false,
      windowId: device.kind === 'blind' ? pin.windowId : undefined,
    };
    edit(
      assignPin(draft, index, next, previous?.pin?.id || previous?.id || next.id, device.kind),
      device.id
    );
    setPlan(true);
    body.scrollTop = 0;
  }
  function canPick(device) {
    if (blocked.has(device.id)) return false;
    const owner = claimed.get(device.id);
    if (owner === undefined) return true;
    // Moving a new device that reused a missing link's ID would erase the
    // original marker. Repair that link through Replace in its own room.
    if (owner !== index)
      return !assigned[owner].some(
        (row) => row.id === device.id && (row.missing || row.unconfirmed)
      );
    if (!replacing) return false;
    if (device.id === current) return !!selected()?.missing;
    return !assigned[index].find((row) => row.id === device.id)?.pin;
  }
  function renderRows() {
    const term = query.value.toLocaleLowerCase().trim();
    const group = filter.value.startsWith('area:') ? filter.value.slice(5) : null;
    const source = group
      ? catalog.byArea.get(group) || []
      : filter.value === 'all'
        ? catalog.devices
        : loose.filter((device) => device.unassigned);
    const labels = new Map(catalog.areas.map((a) => [a.id, a.label]));
    const choices = picker
      ? source.filter(
          (d) =>
            canPick(d) &&
            [d.name, d.id, labels.get(d.areaId)].join(' ').toLocaleLowerCase().includes(term)
        )
      : assigned[index].filter((d) => matchesDevice(d, term, category.value));
    renderKeepingFocus(rows, () => {
      rows.replaceChildren();
      if (!choices.length && (picker || term || category.value !== 'all'))
        rows.append(note(t('No matching devices')));
      rows.append(
        ...groupedRows(
          choices.slice(0, limit),
          (item) => {
            const device = readDevice(item, state, live.online());
            const button = action(
              device.name,
              () => {
                if (picker) void attach(device);
                else {
                  select(device.id);
                  body.scrollTop = 0;
                }
              },
              device.icon,
              'hs-device-choice'
            );
            button.dataset.focusKey = 'pick-' + device.id;
            if (!picker) button.setAttribute('aria-pressed', String(current === item.id));
            const summary = el('span', 'hs-entry-name', el('strong', '', device.name));
            // Keep the entity id visible for duplicate names. Never insert HA text as HTML.
            const roomName = draft.rooms[claimed.get(item.id)]?.name;
            const area = catalog.areas.find((a) => a.id === item.areaId)?.label;
            if (picker)
              summary.append(note([roomName || area, device.id].filter(Boolean).join(' · ')));
            else
              summary.append(
                note(
                  device.unconfirmed
                    ? t('Review link')
                    : device.pin?.reviewPosition
                      ? t('Check position')
                      : device.pin?.verified
                        ? t('Verified')
                        : device.pin
                          ? t('Placed')
                          : t('Not placed')
                )
              );
            button.lastChild.remove();
            const value = el('bdi', 'hs-reading', device.value);
            value.dataset.reading = device.id;
            button.append(summary, value);
            return button;
          },
          expanded,
          !!term || category.value !== 'all'
        )
      );
      if (choices.length > limit)
        rows.append(
          action(t('Show more'), () => {
            limit += 40;
            renderRows();
          })
        );
    });
  }
  function refresh() {
    catalog = discover(state, draft);
    const links = inventory(draft, catalog);
    if (assigned && links.renamed.has(current)) current = links.renamed.get(current);
    ({ project: draft, assigned, claimed, loose, blocked } = links);
    const list = assigned[index];
    if (!selected()) current = list.find((d) => d.missing)?.id || list[0]?.id;
    count.textContent = t('{{count}} placed · {{verified}} verified', {
      count: formatNumber(room().pins?.length || 0),
      verified: formatNumber(list.filter((d) => d.pin?.verified && !d.missing).length),
    });
    status.textContent = live.online()
      ? ''
      : t('Offline. Saved positions are available. Controls will return after reconnecting.');
    chooser.close();
    const remaining = list.filter((d) => !d.pin).length;
    const full = (room().pins?.length || 0) >= MAX_PINS;
    if (full && remaining)
      count.textContent +=
        ' · ' + t('{{count}} unplaced at the marker limit', { count: formatNumber(remaining) });
    search.hidden = !picker && list.length < 2 && !query.value && category.value === 'all';
    pickerFilter.hidden = exitPicker.hidden = !picker;
    kindField.hidden = picker;
    auto.hidden = picker || !remaining || full;
    add.hidden = picker;
    nextUnverified.hidden =
      picker || !list.some((d) => d.id !== current && (!d.pin?.verified || d.missing));
    const previous = filter.value;
    filter.querySelector('optgroup')?.remove();
    const areas = el('optgroup');
    areas.label = t('Areas');
    for (const area of catalog.areas) {
      if (catalog.byArea.get(area.id)?.some(canPick))
        areas.append(new Option(area.label, 'area:' + area.id));
    }
    if (areas.hasChildNodes()) filter.append(areas);
    filter.value = previous;
    if (!filter.value) filter.value = 'all';
    undo.disabled = !history.length;
    done.disabled = picker;
    renderKeepingFocus(editor, renderEditor);
    renderRows();
    draw();
  }
  query.oninput =
    filter.onchange =
    category.onchange =
      () => {
        limit = 40;
        chooser.close();
        renderRows();
        draw();
      };
  refresh();
  if (startPicker || (!assigned[index].length && catalog.devices.length))
    pick(startPicker === 'replace');
  watch(refresh, (changes) => {
    if (catalogChanged(catalog, changes)) {
      refresh();
      return;
    }
    if (
      !changes.some(({ entityId }) =>
        picker ? catalog.byId.has(entityId) : claimed.get(entityId) === index
      )
    )
      return;
    const item = selected();
    if (!picker && item) {
      const fresh = readDevice(item, state, live.online());
      if (wasAvailable !== fresh.available || couldFlash !== live.canFlash(fresh))
        renderKeepingFocus(editor, renderEditor);
    }
    draw();
  });
}
