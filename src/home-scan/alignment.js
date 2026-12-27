import { t, formatNumber } from '../i18n.js';
import { action, el, field, note, numeric, number } from './controls.js';
import { edgeLabel, metres } from './measurements.js';
import { validOutline, wallLength } from './geometry.js';
import { alignWalls, intersections } from './layout.js';

function chooseWall(control, points) {
  const index = control.selectedIndex;
  control.replaceChildren(...points.map((_, i) => new Option(edgeLabel(points, i), String(i))));
  control.selectedIndex = Math.max(0, Math.min(index, points.length - 1));
}

export function alignmentTools({ read, change, neighbors, view, setPlan }) {
  const doorWall = el('select');
  const offset = numeric(t('Distance from first corner (m)'), 0, 71, () => {});
  offset.input.required = false;
  const doorList = el('div', 'hs-stack');
  function resetOffset() {
    const length = wallLength(read().points, doorWall.selectedIndex);
    offset.input.max = String(Math.ceil(length * 100) / 100);
    offset.input.value = number(length / 2);
  }
  doorWall.onchange = resetOffset;
  const add = action(
    t('Add doorway'),
    () => {
      const { points, doors } = read();
      if (!offset.input.value || !offset.input.reportValidity() || doors.length >= 48) return;
      const edge = doorWall.selectedIndex;
      const fraction = Math.min(1, offset.input.valueAsNumber / wallLength(points, edge));
      if (!doors.some((d) => d.edge === edge && Math.abs(d.fraction - fraction) < 0.001))
        change(points, { doors: [...doors, { edge, fraction }] });
      setPlan(true);
    },
    'plus',
    'hs-compact'
  );
  const doorways = el(
    'details',
    'hs-details',
    el('summary', '', t('Doorways')),
    el(
      'div',
      'hs-stack',
      el('div', 'hs-fields', field(t('Doorway wall'), doorWall), offset.element),
      add,
      doorList
    )
  );
  const adjacent = el('select'),
    moving = el('select'),
    fixed = el('select'),
    pair = el('select');
  const description = el('p', 'hs-note');
  description.setAttribute('role', 'status');
  const walls = el(
    'div',
    'hs-fields',
    field(t('This wall'), moving),
    field(t('Other wall'), fixed)
  );
  const pairing = field(t('Align by'), pair);
  const preview = action(
    t('Preview join'),
    () => {
      const { points, doors } = read();
      const target = others[adjacent.selectedIndex];
      if (!target) return;
      const [i, j] = pair.value.split('-').map(Number);
      const result =
        pair.value === 'walls'
          ? alignWalls(points, { edge: moving.selectedIndex }, target.points, {
              edge: fixed.selectedIndex,
            })
          : alignWalls(points, doors[i], target.points, target.doors[j]);
      if (!validOutline(result.points)) {
        reset();
        description.textContent = t('Keep the outline inside the plan and avoid crossing walls.');
        return;
      }
      const conflicts = neighbors().flatMap((room) => intersections(result.points, room.points));
      setPlan(true);
      view.update({ preview: result.points, overlaps: conflicts });
      view.fit();
      description.textContent = t('Rotation {{angle}}° · {{room}}', {
        angle: formatNumber(result.turns * 90, { maximumFractionDigits: 1 }),
        room: target.name,
      });
      if (conflicts.length) description.textContent += ' · ' + t('Overlapping rooms');
      proposal = result;
      apply.disabled = false;
    },
    '',
    'hs-compact'
  );
  const apply = action(
    t('Apply join'),
    () => {
      if (!proposal) return;
      const { points, turns } = proposal;
      change(points, { turns: read().turns + turns });
    },
    'circle-check',
    'hs-compact'
  );
  const joins = el(
    'details',
    'hs-details',
    el('summary', '', t('Join rooms')),
    el(
      'div',
      'hs-stack',
      field(t('Join to room'), adjacent),
      pairing,
      walls,
      description,
      el('div', 'hs-row', preview, apply)
    )
  );
  const snap = el('input');
  snap.type = 'checkbox';
  snap.checked = true;
  const automatic = el('label', 'hs-row hs-note', snap, t('Snap nearby parallel walls'));
  const element = el('div', 'hs-stack', doorways, joins, automatic);
  let others = [],
    proposal;
  function reset() {
    if (proposal) view.update({ preview: null, overlaps: conflicts(read().points) }, false);
    proposal = null;
    apply.disabled = true;
    description.textContent = '';
  }
  function conflicts(points) {
    return validOutline(points)
      ? neighbors().flatMap((room) => intersections(points, room.points))
      : [];
  }
  function chooseNeighbor() {
    reset();
    const other = others[adjacent.selectedIndex];
    if (!other) return;
    chooseWall(fixed, other.points);
    const { doors } = read();
    pair.replaceChildren(new Option(t('Wall centers'), 'walls'));
    doors.forEach((_, i) =>
      other.doors?.forEach((_, j) => {
        pair.add(
          new Option(
            t('Doorway {{from}} to doorway {{to}}', {
              from: formatNumber(i + 1),
              to: formatNumber(j + 1),
            }),
            i + '-' + j
          )
        );
      })
    );
    pairing.hidden = pair.options.length === 1;
    walls.hidden = false;
  }
  adjacent.onchange = chooseNeighbor;
  pair.onchange = () => {
    reset();
    walls.hidden = pair.value !== 'walls';
  };
  fixed.onchange = moving.onchange = reset;
  joins.ontoggle = () => {
    if (!joins.open) reset();
  };
  return {
    element,
    snap,
    conflicts,
    update({ points, doors, hasReference, schematic }) {
      reset();
      element.hidden = hasReference || schematic || !validOutline(points);
      if (element.hidden) return;
      chooseWall(doorWall, points);
      resetOffset();
      add.disabled = doors.length >= 48;
      doorList.replaceChildren(
        ...doors.map(({ edge, fraction }, i) =>
          el(
            'div',
            'hs-row',
            note(
              t('Doorway {{number}}', { number: formatNumber(i + 1) }) +
                ' · ' +
                edgeLabel(points, edge) +
                ' · ' +
                metres(wallLength(points, edge) * fraction)
            ),
            action(
              t('Remove'),
              () => change(points, { doors: doors.filter((_, j) => i !== j) }),
              '',
              'hs-compact'
            )
          )
        )
      );
      others = neighbors().filter((room) => !room.schematic);
      joins.hidden = automatic.hidden = !others.length;
      if (!others.length) return;
      chooseWall(moving, points);
      const index = adjacent.selectedIndex;
      adjacent.replaceChildren(...others.map((room, i) => new Option(room.name, String(i))));
      adjacent.selectedIndex = Math.max(0, Math.min(index, others.length - 1));
      chooseNeighbor();
    },
  };
}
