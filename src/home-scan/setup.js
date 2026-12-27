import { renderKeepingFocus, showConfirm } from '../dialogs.js';
import { t, formatNumber } from '../i18n.js';
import state from '../state.js';
import { OUTLINE_LIMIT, parseOutline } from './transfer.js';
import { MAX_ROOMS } from './geometry.js';
import { discover, previewRestore } from './devices.js';
import { action, el, field, heading, note } from './controls.js';
import { PROJECT_LIMIT, parseProject, serializeProject } from './project.js';

export function downloadFile(data, type, name) {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Received clips live only in this dialog. Keep the same download option
// available while decoding, on failure and during geometry review.
export function videoCopy(file, onDownload, review = false) {
  const box = el('div', 'hs-stack');
  box.hidden = !file || file instanceof File;
  if (!box.hidden)
    box.append(
      note(
        review
          ? t('Only the outline is saved. Download the video before leaving to keep a copy.')
          : t('The video is only in this window. Download it before leaving to keep a copy.')
      ),
      action(
        t('Download video only'),
        () => {
          const ext =
            file.type === 'video/quicktime' ? 'mov' : file.type === 'video/webm' ? 'webm' : 'mp4';
          downloadFile(file, file.type, '3D-Home.' + ext);
          onDownload();
        },
        '',
        'hs-compact'
      )
    );
  return box;
}

const deviceCount = (count) =>
  count === 1 ? t('1 device') : t('{{count}} devices', { count: formatNumber(count) });
const roomCount = (count) =>
  count === 1 ? t('1 room') : t('{{count}} rooms', { count: formatNumber(count) });

function overview(catalog) {
  return t('{{areas}} · {{devices}} · {{count}} without an area', {
    areas:
      catalog.areas.length === 1
        ? t('1 area')
        : t('{{count}} areas', { count: formatNumber(catalog.areas.length) }),
    devices: deviceCount(catalog.devices.length),
    count: formatNumber(catalog.devices.filter((device) => device.unassigned).length),
  });
}
function progress(catalog, project) {
  const total = catalog.areas.length;
  const done = catalog.areas.filter((area) =>
    project.rooms.some((r) => r.areaId === area.id)
  ).length;
  const bar = el('progress', 'hs-progress');
  bar.max = total || 1;
  bar.value = done;
  const label = t('Areas mapped · {{count}} / {{total}}', {
    count: formatNumber(done),
    total: formatNumber(total),
  });
  bar.setAttribute('aria-label', label);
  return el('div', 'hs-stack hs-progress-label', note(label), bar);
}

export function connectionNotice(container, live, saved) {
  container.replaceChildren();
  if (live.online()) return;
  const connecting = live.connection?.() === 'connecting';
  container.append(
    el(
      'p',
      'hs-warning',
      connecting
        ? t('Connecting to Home Assistant...')
        : saved
          ? t('Offline. Saved positions are available. Controls will return after reconnecting.')
          : t('Home Assistant is disconnected')
    )
  );
  const buttons = el('div', 'hs-row');
  if (!connecting && live.retry && live.connection?.() !== 'auth-failed')
    buttons.append(action(t('Retry'), live.retry, 'refresh-cw', 'hs-compact'));
  if (live.settings)
    buttons.append(action(t('Open Settings'), live.settings, 'settings', 'hs-compact'));
  if (buttons.hasChildNodes()) container.append(buttons);
}

export function captureSetup({
  body,
  footer,
  watch,
  api,
  signal,
  home,
  project,
  areaId,
  existing,
  actions,
  example,
  live,
}) {
  const offline = el('div', 'hs-stack');
  const choose = el('select');
  const discovery = note('');
  const tips = note('');
  const areaField = field(t('Home Assistant area'), choose);
  const first = !project.rooms.length;
  const build = action(t('Build from areas'), actions.starter, 'house');
  let selected = areaId ?? project.pending;
  let touched = areaId !== undefined;
  choose.addEventListener('change', () => {
    touched = true;
    selected = choose.value;
    actions.remember(selected);
  });
  const refresh = () => {
    const catalog = discover(state, project);
    connectionNotice(offline, live, !!project.rooms.length);
    discovery.textContent = overview(catalog);
    const available = catalog.areas.filter((a) => !project.rooms.some((r) => r.areaId === a.id));
    choose.replaceChildren(new Option(t('No area'), ''));
    for (const a of available) choose.add(new Option(a.label, a.id));
    if (!touched) {
      // On launch the state snapshot can arrive before the area registry.
      // Restore the pending room when it appears, unless the user chose one.
      if (available.some((a) => a.id === project.pending)) selected = project.pending;
      else if (!available.some((a) => a.id === selected))
        selected = available.find((a) => !project.skipped.includes(a.id))?.id || '';
    }
    if (selected && !available.some((a) => a.id === selected))
      choose.add(new Option(selected, selected));
    choose.value = selected;
    areaField.hidden = !!existing || !available.length;
    build.hidden = !!existing || !available.length || project.rooms.length >= MAX_ROOMS;
    tips.textContent = existing
      ? t('Your current room and device positions stay in place until you save the new outline.')
      : catalog.areas.length
        ? t('Choose a room or start without an area. You can place devices after saving.')
        : t('No areas found. Draw or scan a room, then choose devices from the list.');
  };
  const pick = el('input');
  pick.type = 'file';
  pick.accept = 'video/*,.mov,.mp4,.webm';
  pick.hidden = true;
  pick.addEventListener('change', () => {
    if (pick.files?.[0] && !signal.aborted) actions.video(selected, pick.files[0]);
  });
  const outline = el('input');
  outline.type = 'file';
  outline.accept = '.json,application/json';
  outline.hidden = true;
  const problem = el('p', 'hs-warning');
  problem.setAttribute('role', 'alert');
  outline.onchange = async () => {
    const file = outline.files?.[0];
    outline.value = '';
    if (!file || signal.aborted) return;
    const area = selected;
    let capture;
    try {
      if (file.size <= OUTLINE_LIMIT) capture = parseOutline(await file.text());
    } catch {
      /* Keep setup available on a read error. */
    }
    if (signal.aborted) return;
    if (capture) actions.outline(area, capture);
    else problem.textContent = t('Choose a valid outline file downloaded from the phone scanner.');
  };
  const start = action(
    t('Scan with phone'),
    () => actions.scan(selected),
    'smartphone',
    'hs-primary'
  );
  start.id = 'hs-start';
  if (state.CONFIG?.developmentDemo?.homeScan && state.CONFIG.developmentDemo.sampleVideo)
    example.append(
      action(
        t('Try sample video'),
        () => actions.video(selected, null),
        'play',
        'hs-compact hs-try'
      )
    );
  const tools = el(
    'div',
    'hs-row hs-actions',
    action(t('Import video'), () => pick.click(), 'play'),
    action(t('Import outline'), () => outline.click(), 'ruler'),
    action(t('Draw room'), () => actions.draw(selected), 'pencil')
  );
  if (first) body.append(example);
  body.append(
    heading(existing ? t('Rescan {{room}}', { room: existing.name }) : t('Capture a room')),
    discovery,
    offline,
    build,
    areaField,
    tips,
    pick,
    outline,
    problem,
    start,
    tools,
    note(
      t(
        'Walk slowly along the edge of one room. Film the opposite walls, the floor and the doorway.'
      )
    )
  );
  const install = el('div', 'hs-stack hs-engine');
  body.append(install);
  if (api.roomEngineStatus) actions.engine(install);
  if (!existing)
    body.append(
      note(t('The model stays on this computer. Linking devices does not change Home Assistant.'))
    );
  if (!first) footer.append(action(t('Back'), home));
  if (!existing)
    footer.append(
      action(t('Room checklist'), actions.checklist, 'list-checks'),
      action(t('Manage home'), actions.manage, 'settings')
    );
  refresh();
  watch(refresh);
}

export function checklist({ body, footer, watch, home, read, write, capture, open, starter }) {
  const list = el('div', 'hs-stack');
  const query = el('input');
  query.type = 'search';
  query.placeholder = t('Search rooms');
  query.setAttribute('aria-label', query.placeholder);
  const summary = el('div', 'hs-stack');
  const search = el('div', 'hs-field', query);
  body.append(heading(t('Room checklist')), summary, search, list);
  function refresh() {
    const project = read();
    const catalog = discover(state, project);
    const full = project.rooms.length >= MAX_ROOMS;
    summary.replaceChildren(note(overview(catalog)));
    if (catalog.areas.length) {
      summary.append(progress(catalog, project));
      if (!full && catalog.areas.some((a) => !project.rooms.some((r) => r.areaId === a.id)))
        summary.append(action(t('Build from areas'), starter, 'house'));
    } else
      summary.append(
        note(t('No areas found. Draw or scan a room, then choose devices from the list.'))
      );
    if (full) summary.append(note(t('Room limit reached. Edit a saved room to make changes.')));
    const lower = query.value.trim().toLocaleLowerCase();
    const matches = (name) => name.toLocaleLowerCase().includes(lower);
    const entries = catalog.areas.map((a) => ({
      ...a,
      index: project.rooms.findIndex((room) => room.areaId === a.id),
      skipped: project.skipped.includes(a.id),
      pending: a.id === project.pending,
    }));
    project.rooms.forEach((room, index) => {
      if (!entries.some((a) => a.index === index))
        entries.push({ name: room.name, id: room.areaId, floorId: room.floorId || '', index });
    });
    const groups = new Map();
    for (const a of entries) {
      const room = project.rooms[a.index];
      const floor = catalog.floors.get(room ? room.floorId : a.floorId)?.name || t('Main floor');
      if (!matches([floor, a.name, room?.name].join(' '))) continue;
      if (!groups.has(floor)) groups.set(floor, []);
      const row = el('div', 'hs-row hs-entry');
      const name = room?.name || a.name;
      const label = room
        ? room.schematic
          ? t('Unmeasured')
          : a.name !== name
            ? a.name
            : t('Saved')
        : a.skipped
          ? t('Skipped')
          : a.pending
            ? t('Resume')
            : deviceCount(catalog.byArea.get(a.id)?.length || 0);
      row.append(el('div', 'hs-entry-name', el('strong', '', name), note(label)));
      if (room) row.append(action(t('Open'), () => open(a.index), 'circle-check', 'hs-compact'));
      else {
        const toggle = action(
          a.skipped ? t('Undo') : t('Skip'),
          () => {
            if (
              write({
                ...project,
                pending: a.id === project.pending ? '' : project.pending,
                skipped: a.skipped
                  ? project.skipped.filter((id) => id !== a.id)
                  : [...project.skipped, a.id],
              })
            )
              refresh();
          },
          '',
          'hs-compact'
        );
        toggle.dataset.focusKey = 'skip-' + a.id;
        const start = action(
          a.pending ? t('Resume') : t('Start'),
          () => capture(a.id),
          '',
          'hs-primary hs-compact'
        );
        start.disabled = full;
        row.append(toggle, start);
      }
      groups.get(floor).push(row);
    }
    renderKeepingFocus(list, () => {
      list.replaceChildren();
      for (const [name, rows] of groups) list.append(heading(name), ...rows);
      if (!groups.size && lower) list.append(note(t('No matching rooms')));
    });
  }
  const add = action(t('Add room'), () => capture(''), 'plus', 'hs-primary');
  add.disabled = read().rooms.length >= MAX_ROOMS;
  footer.append(action(t('Back'), home), add);
  query.oninput = refresh;
  refresh();
  watch(refresh);
}

export function manageHome({
  body,
  footer,
  signal,
  read,
  write,
  store,
  home,
  engine,
  manage,
  clear,
}) {
  const project = read();
  const error = el('p', 'hs-warning');
  error.setAttribute('role', 'status');
  const file = el('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.hidden = true;
  async function restore(next) {
    const preview = previewRestore(next, discover(state, next));
    const content = el(
      'div',
      'hs-stack hs-restore',
      note(
        t(
          'Restore {{rooms}} and the saved device links on this computer? Check the links before using controls.',
          { rooms: roomCount(next.rooms.length) }
        )
      )
    );
    for (const [title, items] of [
      [t('Confirmed links'), preview.groups.confirmed],
      [t('Ambiguous links'), preview.groups.ambiguous],
      [t('Missing links'), preview.groups.missing],
    ]) {
      const label = title + ' · ' + formatNumber(items.length);
      content.append(
        items.length ? el('details', '', el('summary', '', label), ...items.map(note)) : note(label)
      );
    }
    if (preview.groups.ambiguous.length)
      content.append(
        note(
          t(
            'Links matched only by entity ID stay read-only until you confirm them in Place devices.'
          )
        )
      );
    const accepted = await showConfirm(t('Replace this home?'), content, {
      confirmText: t('Restore'),
      confirmClass: 'btn-primary',
    });
    if (accepted && !signal.aborted && write(preview.project, true)) home(0);
  }
  file.onchange = async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    try {
      if (chosen.size > PROJECT_LIMIT * 3) throw new Error('limit');
      const model = parseProject(await chosen.text());
      if (!signal.aborted) await restore(model);
    } catch {
      error.textContent = t('This backup is invalid. Your current home has not changed.');
    }
  };
  const backup = action(
    t('Back up home'),
    () => downloadFile(serializeProject(project), 'application/json', '3D-Home.json'),
    'copy'
  );
  backup.disabled =
    !project.rooms.length && !project.skipped.length && !project.pending && !project.floors.length;
  body.append(
    heading(t('Manage home')),
    error,
    note(t('Backups include room names, shapes and device links. Keep the file private.')),
    file,
    el(
      'div',
      'hs-row hs-actions',
      backup,
      action(t('Restore backup'), () => file.click(), 'undo-2')
    )
  );
  try {
    const copies = store.copies();
    if (copies.length) {
      body.append(
        heading(t('Saved on this computer')),
        note(
          t(
            'Changed your Home Assistant address? Copy a saved layout here. The original stays available.'
          )
        )
      );
      for (const copy of copies) {
        const label = copy.previous ? t('Before the last restore') : copy.host || t('Local home');
        body.append(
          action(
            label + ' · ' + roomCount(copy.project.rooms.length),
            () => restore(copy.project),
            'house'
          )
        );
      }
    }
  } catch {
    error.textContent = t('Could not save this room on this computer.');
  }
  const local = project.floors.filter((f) => f.id.startsWith('local:'));
  if (local.length) body.append(heading(t('Floors')));
  for (const floor of local) {
    const name = el('input');
    name.value = floor.name;
    name.maxLength = 80;
    name.type = 'text';
    name.required = true;
    const rename = action(
      t('Rename'),
      () => {
        if (
          name.reportValidity() &&
          name.value.trim() &&
          write({
            ...project,
            floors: project.floors.map((f) =>
              f.id === floor.id ? { ...floor, name: name.value.trim() } : f
            ),
          })
        )
          manage();
      },
      'pencil',
      'hs-compact'
    );
    const row = el('div', 'hs-row', field(t('Floor name'), name), rename);
    if (!project.rooms.some((r) => r.floorId === floor.id))
      row.append(
        action(
          t('Delete'),
          () => {
            if (write({ ...project, floors: project.floors.filter((f) => f.id !== floor.id) }))
              manage();
          },
          '',
          'hs-compact hs-danger'
        )
      );
    body.append(row);
  }
  const section = el('div', 'hs-stack hs-engine');
  body.append(section);
  engine(section, true);
  if (!backup.disabled || store.damaged())
    body.append(
      action(
        t('Clear 3D Home'),
        async () => {
          const accepted = await showConfirm(
            t('Clear 3D Home?'),
            t(
              'Delete this layout and its previous restore copy from this computer? Home Assistant and exported files will stay unchanged.'
            ),
            { confirmText: t('Delete') }
          );
          if (accepted && !signal.aborted) clear();
        },
        'trash-2',
        'hs-compact hs-danger'
      )
    );
  footer.append(action(t('Back'), home));
}
