import { t, formatNumber } from '../i18n.js';
import { showConfirm } from '../dialogs.js';
import { measurementTools, metres, wallReview } from './measurements.js';
import state from '../state.js';
import { floorList, areasForSetup } from './devices.js';
import { drawingTools, measureSchematic } from './drawing.js';
import { alignmentTools } from './alignment.js';
import { remapDoors, snapToWall, intersections } from './layout.js';
import { videoCopy } from './setup.js';
import { adjustedPins } from './position.js';
import {
  action,
  undoLabel,
  el,
  heading,
  note,
  field,
  numeric,
  number,
  area,
  scene,
} from './controls.js';
import {
  MAX_CORNERS,
  validOutline,
  validTrace,
  bounds,
  resize,
  rotateQuarter,
  mirrorRoom,
  translate,
  placeAt,
  placeBeside,
  rectangle,
  calibrate,
  wallLength,
} from './geometry.js';

const scaleBy = (points, factor) => points.map((p) => p.map((n) => n * factor));

// Marked views can be checked against the original recording and optionally
// reprocessed from the pixels alone. No video URL survives leaving the editor.
function referenceVideo(source, api, signal) {
  const review = el('details', 'hs-details');
  if (!source?.file) return review;
  const video = el('video', 'hs-video');
  video.controls = true;
  video.muted = true;
  video.preload = 'metadata';
  video.playsInline = true;
  const url = URL.createObjectURL(source.file);
  video.src = url;
  const marks = (source.marks || []).map(({ time }, i) =>
    action(
      formatNumber(i + 1),
      () => {
        video.pause();
        video.currentTime = time;
      },
      '',
      'hs-compact'
    )
  );
  const rebuild = action(
    t('Rebuild from video'),
    () => source.rebuild?.(),
    'refresh-cw',
    'hs-compact'
  );
  rebuild.hidden = true;
  if (source.rebuild)
    api
      .roomEngineReady()
      .then((ready) => {
        rebuild.hidden = !ready && !api.installRoomEngine;
      })
      .catch(() => {});
  review.append(
    el('summary', '', t('Review video')),
    video,
    el('div', 'hs-row', ...marks, rebuild)
  );
  review.addEventListener('toggle', () => {
    if (!review.open) video.pause();
  });
  signal.addEventListener(
    'abort',
    () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    },
    { once: true }
  );
  return review;
}

export function editRoom({
  body,
  footer,
  project,
  index,
  source,
  resume,
  autosave,
  videoSaved,
  save,
  remove,
  back,
  api,
  signal,
  watch,
  areaId,
  rescan,
}) {
  const rooms = project.rooms;
  const existing = rooms[index];
  let floors = floorList(project, state);
  let areas = areasForSetup(state, floors);
  const initialArea = areas.find((a) => a.id === areaId);
  const initialScale = source?.marked || source?.recovered ? 1 : (source?.lens ?? 1.5) / 1.5;
  const coverage = wallReview(source?.walls, sync, resume?.requiresCheck);
  const draft = resume ||
    existing || {
      name: initialArea?.name || t('Room {{number}}', { number: formatNumber(rooms.length + 1) }),
      height: source?.ceiling ? Math.max(1, Math.min(10, source.ceiling * initialScale)) : 2.5,
      areaId: areaId || '',
    };
  const original = resume
    ? resume.points
    : source
      ? scaleBy(source.outline, initialScale)
      : existing?.points || rectangle(4, 3);
  const trace = original.length === 0;
  let level = resume?.level ?? existing?.floorId ?? (existing ? '' : initialArea?.floorId || '');
  let turns = resume?.turns || 0;
  let mirrored = resume?.mirrored || false;
  let schematic = resume?.schematic ?? (!!existing?.schematic && !source);
  let doors =
    resume?.doors ||
    (source && existing
      ? remapDoors(existing.doors || [], existing.points, original)
      : existing?.doors || []);
  const neighbors = () => rooms.filter((room, i) => i !== index && (room.floorId || '') === level);
  let points = existing || source || resume ? original : placeBeside(original, neighbors());
  let height = draft.height,
    lens = resume?.lens ?? source?.lens ?? 1.5,
    referenceScale = initialScale,
    hasReference = !!source,
    history = [];
  let tracing = resume?.tracing ?? trace;
  const name = el('input');
  name.type = 'text';
  name.maxLength = 64;
  name.value = draft.name;
  name.required = true;
  name.autocomplete = 'off';
  const areaChoice = el('select');
  const levelChoice = el('select');
  const newFloor = el('input');
  newFloor.type = 'text';
  newFloor.value = resume?.floorName || '';
  newFloor.required = true;
  newFloor.maxLength = 80;
  const newField = field(t('Floor name'), newFloor);
  const linkInfo = note('');
  let linked = draft.areaId,
    suggestedName = draft.name;
  function persist() {
    if (signal.aborted) return;
    autosave({
      points,
      height,
      lens,
      turns,
      mirrored,
      doors,
      tracing,
      schematic,
      name: name.value,
      dimensions: schematic ? measuredRoom.values() : undefined,
      areaId: linked,
      level,
      floorName: newFloor.value,
      review: hasReference,
      requiresCheck: hasReference && coverage.weak,
    });
  }
  for (const input of [name, newFloor]) {
    input.addEventListener('input', persist);
    input.addEventListener('change', persist);
  }
  function refreshChoices() {
    floors = floorList(project, state);
    areas = areasForSetup(state, floors);
    areaChoice.replaceChildren(new Option(t('No area'), ''));
    for (const a of areas) {
      const option = new Option(a.label, a.id);
      option.disabled =
        a.id !== linked && rooms.some((other, i) => i !== index && other.areaId === a.id);
      areaChoice.add(option);
    }
    const missing = linked && !areas.some((a) => a.id === linked);
    if (missing) areaChoice.add(new Option(t('Missing area') + ' · ' + linked, linked));
    areaChoice.value = linked;
    levelChoice.replaceChildren(new Option(t('Main floor'), ''));
    for (const f of floors.values()) levelChoice.add(new Option(f.name, f.id));
    levelChoice.add(new Option(t('New floor'), 'new'));
    levelChoice.value = level;
    newField.hidden = level !== 'new';
    linkInfo.textContent = missing
      ? t('This area is no longer available. Choose a new area or keep the room unlinked.')
      : !linked
        ? t('You can place devices from any area after saving.')
        : '';
    linkInfo.hidden = !linkInfo.textContent;
  }
  refreshChoices();
  watch(refreshChoices);
  function changeLevel(next) {
    if (level === next) return;
    level = next;
    levelChoice.value = level;
    newField.hidden = level !== 'new';
    if (!existing && !hasReference && validOutline(points))
      points = placeBeside(points, neighbors());
    sync();
    persist();
  }
  areaChoice.addEventListener('change', () => {
    linked = areaChoice.value;
    const target = areas.find((a) => a.id === linked);
    if (target && name.value === suggestedName && !existing)
      name.value = suggestedName = target.name;
    if (target?.floorId) changeLevel(target.floorId);
    refreshChoices();
    persist();
  });
  levelChoice.onchange = () => changeLevel(levelChoice.value);
  const problem = el('p', 'hs-warning');
  problem.setAttribute('role', 'status');
  function problemText() {
    problem.textContent = t('Keep the outline inside the plan and avoid crossing walls.');
  }
  function snapshot() {
    return {
      points,
      lens,
      height,
      turns,
      mirrored,
      doors,
      hasReference,
      tracing,
      referenceScale,
      schematic,
    };
  }
  function change(next, extra = {}) {
    if (!((extra.tracing ?? tracing) ? validTrace(next) : validOutline(next))) {
      sync();
      problemText();
      return false;
    }
    history.push(snapshot());
    history = history.slice(-60);
    doors = extra.doors ?? remapDoors(doors, points, next);
    schematic = extra.schematic ?? schematic;
    points = next;
    tracing = extra.tracing ?? tracing;
    referenceScale = extra.referenceScale ?? referenceScale;
    turns = extra.turns ?? turns;
    mirrored = extra.mirrored ?? mirrored;
    height = extra.height ?? height;
    lens = extra.lens ?? lens;
    sync();
    persist();
    return true;
  }
  const currentRooms = () => {
    const room = { points, height, doors, schematic };
    if (hasReference) return [room];
    const all = rooms.slice();
    all[index] = room;
    return all.filter((r, i) => i === index || (r.floorId || '') === level);
  };
  const reference = () =>
    hasReference && source.cloud
      ? {
          cloud: scaleBy(source.cloud, referenceScale),
          path: scaleBy(source.path || [], referenceScale),
          lens: 1.5 * referenceScale,
          weakSpans: (source.walls || []).flatMap(({ gaps }, i) => {
            const a = source.outline[i],
              b = source.outline[(i + 1) % source.outline.length];
            return gaps.map((span) =>
              span.map((fraction) => a.map((n, k) => (n + fraction * (b[k] - n)) * referenceScale))
            );
          }),
        }
      : { cloud: null, path: null, weakSpans: [] };
  const selected = () =>
    hasReference ? 0 : rooms.slice(0, index).filter((r) => (r.floorId || '') === level).length;
  const { frame, view, controls, setPlan, navigation } = scene({
    rooms: currentRooms(),
    selected: selected(),
    plan: !source || tracing || coverage.weak || !!existing || !!source.marked,
    editing: true,
    focusRoom: !source && !tracing && neighbors().length >= 5,
    trace: tracing,
    snap: (next) =>
      !hasReference && !schematic && !tracing && alignment.snap.checked && validOutline(next)
        ? snapToWall(
            next,
            neighbors().filter((room) => !room.schematic)
          )
        : next,
    collisions: (next) => (hasReference ? [] : alignment.conflicts(next)),
    selectWall: (edge) => measurements.select(edge),
    selectCorner: (index) => {
      if (tracing || cornerOptions.hidden) return;
      cornerOptions.open = true;
      selectCorner(index);
      cx.input.focus();
      cx.input.select();
    },
    ...reference(),
    change,
    add: (point) => {
      if (points.length >= MAX_CORNERS) return;
      change([...points, point]);
    },
  });
  frame.classList.add('hs-editing');
  const options = { read: snapshot, change, view, setPlan, signal, neighbors };
  const drawing = drawingTools(options);
  const alignment = alignmentTools(options);
  const measuredRoom = measureSchematic(snapshot, change, persist, resume?.dimensions);
  const overlapNote = el('p');
  const allowOverlap = el('input');
  allowOverlap.type = 'checkbox';
  const overlap = el(
    'div',
    'hs-stack hs-warning',
    overlapNote,
    el('label', 'hs-row', allowOverlap, t('Allow overlap on this floor'))
  );
  let overlapKey;
  allowOverlap.onchange = () => {
    saveButton.disabled = !allowOverlap.checked;
  };
  const undo = action(
    undoLabel(),
    () => {
      const prev = history.pop();
      if (!prev) return;
      ({
        points,
        lens,
        height,
        turns,
        mirrored,
        doors,
        hasReference,
        tracing,
        referenceScale,
        schematic,
      } = prev);
      if (hasReference || tracing) setPlan(true);
      sync();
      persist();
    },
    'undo-2',
    'hs-compact'
  );
  const rotate = action(
    t('Turn room'),
    () => change(rotateQuarter(points), { turns: turns + 1 }),
    'refresh-cw',
    'hs-compact'
  );
  const mirror = action(
    t('Mirror room'),
    () => change(mirrorRoom(points), { mirrored: !mirrored, turns: -turns }),
    '',
    'hs-compact'
  );
  const displacements = el('div', 'hs-stack hs-warning');
  displacements.setAttribute('role', 'status');
  const total = el('bdi', 'hs-area');
  const toolbar = el(
    'div',
    'hs-row hs-toolbar',
    controls,
    el('div', 'hs-row', undo, rotate, mirror)
  );
  const width = numeric(t('Width (m)'), 0.1, 50, (value) =>
    change(resize(points, value, bounds(points).depth))
  );
  const depth = numeric(t('Depth (m)'), 0.1, 50, (value) =>
    change(resize(points, bounds(points).width, value))
  );
  const ceiling = numeric(t('Wall height (m)'), 1, 10, (value) =>
    change(points, { height: value })
  );
  const x = numeric(t('X position (m)'), -250, 250, (value) =>
    change(translate(points, value - bounds(points).x, 0))
  );
  const z = numeric(t('Z position (m)'), -250, 250, (value) =>
    change(translate(points, 0, value - bounds(points).z))
  );
  function rescale(factor, nextLens = lens) {
    const ratio = referenceScale * factor;
    change(scaleBy(points, factor), {
      lens: nextLens,
      referenceScale: ratio,
      height:
        source?.ceiling && !existing ? Math.max(1, Math.min(10, source.ceiling * ratio)) : height,
    });
  }
  const measurements = measurementTools({
    view,
    setPlan,
    onLens: (value) => rescale(value / lens, value),
    onScale: (edge, length) =>
      hasReference
        ? rescale(length / wallLength(points, edge))
        : change(calibrate(points, edge, length)),
  });
  const positions = el('div', 'hs-fields', x.element, z.element);
  const dims = el('div', 'hs-fields', width.element, depth.element, ceiling.element);
  const metadata = el(
    'div',
    'hs-fields',
    field(t('Room name'), name),
    field(t('Home Assistant area'), areaChoice),
    field(t('Floor'), levelChoice),
    newField
  );
  const details = el('details', 'hs-details');
  const positionsLabel = el('summary', '', t('Position'));
  details.append(positionsLabel, positions);
  const adjust = el('div', 'hs-stack', metadata, linkInfo, dims, details);
  const review = referenceVideo(source, api, signal);
  review.classList.add('hs-source-video');
  const keepVideo = videoCopy(source?.file, videoSaved, true);
  const cornerOptions = el('details', 'hs-details');
  const cornerIndex = el('select');
  const editCorner = (axis, value) => {
    const selected = cornerIndex.selectedIndex;
    const next = points.slice();
    next[selected] = next[selected].slice();
    next[selected][axis] = value;
    change(next);
  };
  const cx = numeric(t('Corner X (m)'), -250, 250, (value) => editCorner(0, value));
  const cz = numeric(t('Corner Z (m)'), -250, 250, (value) => editCorner(1, value));
  function selectCorner(index) {
    if (index < 0 || !points.length) return;
    cornerIndex.selectedIndex = Math.min(index, points.length - 1);
    const [a, b] = points[cornerIndex.selectedIndex];
    cx.input.value = number(a);
    cz.input.value = number(b);
    length.input.value = number(wallLength(points, cornerIndex.selectedIndex));
    view.update({ highlight: cornerOptions.open ? cornerIndex.selectedIndex : null }, false);
  }
  cornerOptions.addEventListener('toggle', () => {
    if (cornerOptions.open) setPlan(true);
    selectCorner(cornerIndex.selectedIndex);
  });
  cornerIndex.addEventListener('change', () => selectCorner(cornerIndex.selectedIndex));
  const insert = action(
    t('Add corner'),
    () => {
      const i = cornerIndex.selectedIndex;
      const [a, b] = points[i],
        [u, v] = points[(i + 1) % points.length];
      const next = points.slice();
      next.splice(i + 1, 0, [(a + u) / 2, (b + v) / 2]);
      if (change(next)) selectCorner(i + 1);
    },
    'plus',
    'hs-compact'
  );
  const drop = action(
    t('Remove corner'),
    () => {
      change(points.filter((_, i) => i !== cornerIndex.selectedIndex));
    },
    '',
    'hs-compact'
  );
  const length = numeric(t('Wall length (m)'), 0.12, 70.72, (value) => {
    const edge = cornerIndex.selectedIndex;
    const end = (edge + 1) % points.length;
    const ratio = value / wallLength(points, edge);
    const next = points.slice();
    next[end] = points[edge].map((n, axis) => n + (points[end][axis] - n) * ratio);
    change(next);
  });
  cornerOptions.append(
    el('summary', '', t('Floor corners')),
    el('div', 'hs-fields', field(t('Corner'), cornerIndex), cx.element, cz.element, length.element),
    el('div', 'hs-row', insert, drop)
  );
  const explanation = note('');
  const sourceText = note('');
  const modeTitle = heading('');
  const saveButton = action(
    t('Save room'),
    () => {
      if (!name.value.trim()) {
        name.value = '';
        name.reportValidity();
        return;
      }
      if (schematic && measuredRoom.values().some((v) => v !== null) && !measuredRoom.apply())
        return;
      const invalid = [...body.querySelectorAll('input')].find(
        (input) => !input.closest('[hidden]') && !input.checkValidity()
      );
      if (invalid) {
        const group = invalid.closest('details');
        if (group) group.open = true;
        invalid.reportValidity();
        return;
      }
      if (!validOutline(points)) {
        problemText();
        return;
      }
      let floor = floors.get(level);
      if (level === 'new') {
        if (!newFloor.value.trim()) {
          newFloor.value = '';
          newFloor.reportValidity();
          return;
        }
        floor = { id: 'local:' + crypto.randomUUID(), name: newFloor.value.trim() };
      }
      const room = {
        ...existing,
        name: name.value.trim(),
        areaId: areaChoice.value,
        height,
        points,
      };
      if (!overlap.hidden && !allowOverlap.checked) return;
      if (schematic) room.schematic = true;
      else delete room.schematic;
      if (doors.length) room.doors = doors;
      else delete room.doors;
      if (floor) room.floorId = floor.id;
      else delete room.floorId;
      if (existing?.pins) room.pins = adjustedPins(existing, room, turns, mirrored).pins;
      save(room, floor);
    },
    'circle-check',
    'hs-primary'
  );
  const apply = action(
    t('Use outline'),
    () => {
      if (!validOutline(points) || !measurements.valid() || !coverage.ready()) return;
      history.push(snapshot());
      hasReference = false;
      tracing = false;
      review.open = false;
      cornerOptions.open = false;
      points = existing
        ? placeAt(points, bounds(existing.points))
        : placeBeside(points, neighbors());
      setPlan(true);
      sync();
      persist();
      name.focus();
      name.select();
    },
    'circle-check',
    'hs-primary'
  );
  const erase = action(
    t('Delete'),
    async () => {
      const accepted = await showConfirm(
        t('Delete room?'),
        t(
          'This removes the room and its device positions from this model. Home Assistant is unchanged.'
        ),
        { confirmText: t('Delete') }
      );
      if (accepted && !signal.aborted) remove();
    },
    '',
    'hs-danger'
  );
  erase.hidden = !existing || !!source;
  function sync() {
    const valid = validOutline(points);
    problem.textContent = '';
    apply.disabled = !valid || !coverage.ready();
    coverage.element.hidden = !hasReference || (!source?.walls?.length && !coverage.weak);
    if (hasReference && source.walls?.length) {
      const revised =
        points.length !== source.outline.length ||
        points.some((p, i) =>
          p.some((value, axis) => Math.abs(value - source.outline[i][axis] * referenceScale) > 1e-6)
        );
      coverage.update(revised);
    }
    undo.disabled = !history.length;
    total.textContent = schematic ? t('Unmeasured') : valid ? area(points) : '';
    drawing.update(snapshot());
    alignment.update(snapshot());
    measuredRoom.element.hidden = !schematic;
    dims.hidden = details.hidden = !valid || schematic;
    const collisions = [];
    const affected = [];
    if (valid && !hasReference)
      for (const other of neighbors()) {
        const pieces = intersections(points, other.points);
        if (pieces.length) {
          collisions.push(...pieces);
          affected.push(other.name);
        }
      }
    const nextKey = collisions.length ? JSON.stringify([points, level, affected]) : '';
    if (nextKey !== overlapKey) allowOverlap.checked = false;
    overlapKey = nextKey;
    overlap.hidden = !collisions.length;
    overlapNote.textContent = t('This room overlaps {{rooms}}. Move it or join a shared wall.', {
      rooms: affected.join(', '),
    });
    saveButton.disabled = !valid || (!overlap.hidden && !allowOverlap.checked);
    apply.hidden = !hasReference;
    saveButton.hidden = hasReference;
    adjust.hidden = hasReference;
    rotate.hidden = mirror.hidden = hasReference || !valid;
    const shifts =
      valid && !hasReference
        ? adjustedPins(existing, { points, height }, turns, mirrored).changes
        : [];
    displacements.hidden = !shifts.length;
    if (shifts.length) {
      displacements.replaceChildren(
        el(
          'p',
          '',
          t(
            'These devices need a new position check. The hollow marker shows the old position and the solid marker shows the new one.'
          )
        ),
        ...shifts.map((s) =>
          note(
            s.name +
              ' · ' +
              (s.clipped
                ? t('Height changed')
                : s.changedWall
                  ? t('Wall changed')
                  : t('Moved {{distance}}', { distance: metres(s.distance) }))
          )
        )
      );
    }
    const edge = measurements.update(
      points,
      lens,
      valid && !schematic,
      hasReference && source.floor !== false
    );
    review.hidden = !source?.file;
    cornerOptions.hidden = !valid || schematic;
    insert.disabled = points.length >= MAX_CORNERS;
    drop.disabled = points.length <= 3;
    modeTitle.textContent = tracing
      ? t('Trace the room')
      : hasReference
        ? t('Check the scan')
        : existing
          ? t('Edit room')
          : t('New room');
    sourceText.hidden = !hasReference;
    if (hasReference) {
      sourceText.textContent = source.recovered
        ? t('Recovered the outline. Videos and reference images stay out of drafts.')
        : source.marked
          ? t(
              'Projected from the floor corners you marked. Enter the height of the phone lens above the floor.'
            )
          : t('Matched {{count}} of {{total}} frames. The orange line shows the camera path.', {
              count: formatNumber(source.registered),
              total: formatNumber(source.frames),
            });
    }
    explanation.hidden = schematic;
    explanation.textContent =
      tracing && (!source || source.outline.length || source.recovered)
        ? t(
            'Click the plan or enter X and Z for each corner in order. Finish the trace when the outline closes.'
          )
        : tracing
          ? t(
              'No complete outline found. Click the floor plan to mark each corner in order. Check the scale against a known wall.'
            )
          : hasReference
            ? t('This is an estimate. Check the corners in the floor plan before using it.')
            : t(
                'Drag corners or move the room in the floor plan. Check all dimensions before saving.'
              );
    if (valid) {
      const box = bounds(points);
      for (const [control, value] of [
        [width, box.width],
        [depth, box.depth],
        [ceiling, height],
        [x, box.x],
        [z, box.z],
      ])
        control.input.value = number(value);
    }
    const i = Math.max(0, cornerIndex.selectedIndex);
    if (cornerIndex.options.length !== points.length) {
      cornerIndex.replaceChildren(
        ...points.map((_, j) => new Option(formatNumber(j + 1), String(j)))
      );
    }
    if (valid) {
      cornerIndex.selectedIndex = Math.min(i, points.length - 1);
      const [a, b] = points[cornerIndex.selectedIndex];
      cx.input.value = number(a);
      cz.input.value = number(b);
      length.input.value = number(wallLength(points, cornerIndex.selectedIndex));
    }
    view.update({
      rooms: currentRooms(),
      selected: selected(),
      trace: tracing,
      shifts,
      preview: null,
      overlaps: collisions,
      numbered: true,
      calibratable: valid && !schematic,
      edge,
      highlight: cornerOptions.open ? cornerIndex.selectedIndex : null,
      ...reference(),
    });
  }
  body.append(
    el('div', 'hs-row', modeTitle, total),
    sourceText,
    frame,
    toolbar,
    navigation,
    explanation,
    coverage.element,
    displacements,
    measuredRoom.element,
    drawing.element,
    review,
    keepVideo,
    adjust,
    measurements.element,
    cornerOptions,
    alignment.element,
    problem
  );
  if (existing && !source) body.append(action(t('Rescan room'), rescan, 'smartphone'));
  overlap.classList.add('hs-collision');
  footer.append(overlap, action(t('Cancel'), back), erase, apply, saveButton);
  sync();
  if (source && !resume) persist();
}
