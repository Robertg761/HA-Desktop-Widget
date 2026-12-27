import { t, formatNumber } from '../i18n.js';
import { formatMeasurement } from '../format.js';
import { el, field, numeric, number } from './controls.js';
import { wallLength, feetAndInches, toMetres } from './geometry.js';

export const metres = (length) => formatMeasurement(length, 'm', { maximumFractionDigits: 2 });
export const edgeLabel = (points, i) =>
  formatNumber(i + 1) +
  ' – ' +
  formatNumber(((i + 1) % points.length) + 1) +
  ' · ' +
  metres(wallLength(points, i));

// Keep one canonical measurement. Switching display units alone never
// rounds the underlying plan or triggers an undo entry.
function distance(label, min, max, onChange) {
  let current,
    imperial = false;
  const metric = numeric(label, min, max, commit);
  metric.input.step = 'any';
  const ft = numeric(t('Feet'), 0, Math.ceil(max / 0.3048), commit);
  ft.input.step = '1';
  const inch = numeric(t('Inches'), 0, 11.99, commit);
  const group = el('div', 'hs-fields', ft.element, inch.element);
  const element = el('div', 'hs-fields hs-distance', metric.element, group);
  for (const part of [ft, inch]) {
    part.input.setAttribute('aria-label', label + ' · ' + part.input.getAttribute('aria-label'));
    part.input.addEventListener('input', () => inch.input.setCustomValidity(''));
  }
  function commit() {
    if (imperial && (!ft.input.checkValidity() || !inch.input.checkValidity())) return;
    const value = imperial
      ? toMetres(ft.input.valueAsNumber, inch.input.valueAsNumber)
      : metric.input.valueAsNumber;
    if (!(value >= min && value <= max)) {
      inch.input.setCustomValidity(
        t('Enter a length between {{min}} and {{max}}.', { min: metres(min), max: metres(max) })
      );
      inch.input.reportValidity();
      return;
    }
    current = value;
    onChange(value);
  }
  function update(value = current, useFeet = imperial) {
    current = value;
    imperial = useFeet;
    metric.element.hidden = imperial;
    group.hidden = !imperial;
    inch.input.setCustomValidity('');
    metric.input.value = value == null ? '' : number(value);
    const [feet, inches] = value == null ? ['', ''] : feetAndInches(value);
    ft.input.value = feet;
    inch.input.value = inches;
  }
  return { element, update, input: () => (imperial ? ft.input : metric.input) };
}

export function measurementTools({ setPlan, view, onLens, onScale }) {
  const units = el('select');
  units.add(new Option(t('Metres'), 'm'));
  units.add(new Option(t('Feet and inches'), 'ft'));
  const lens = distance(t('Lens height (m)'), 0.5, 2.5, onLens);
  const wall = el('select');
  const checkWall = el('select');
  const measured = distance(t('Measured length (m)'), 0.12, 70.72, (value) =>
    onScale(wall.selectedIndex, value)
  );
  const other = distance(t('Second length (m)'), 0.12, 70.72, (value) => {
    actual = value;
    compare();
  });
  const difference = el('p', 'hs-warning');
  difference.setAttribute('role', 'status');
  const panel = el(
    'details',
    'hs-details',
    el('summary', '', t('Scale from one wall')),
    el(
      'div',
      'hs-stack',
      el('div', 'hs-fields', field(t('Reference wall'), wall), measured.element),
      el('div', 'hs-fields', field(t('Check another wall'), checkWall), other.element),
      difference
    )
  );
  const element = el(
    'div',
    'hs-stack',
    el('div', 'hs-fields', field(t('Units'), units), lens.element),
    panel
  );
  let points = [],
    actual = null;
  function compare() {
    other.element.hidden = !checkWall.value;
    difference.textContent = '';
    if (!checkWall.value || !actual || !points[+checkWall.value]) return;
    const prediction = wallLength(points, +checkWall.value);
    // Allow for rounding and small tape-measure errors. This is a warning,
    // never a second scale factor that silently changes the first wall.
    const mismatch = Math.abs(prediction - actual) > Math.max(0.05, actual * 0.03);
    difference.className = mismatch ? 'hs-warning' : 'hs-note';
    difference.textContent = mismatch
      ? t(
          'The plan shows {{plan}} but you measured {{actual}}. Check these corners for distortion.',
          { plan: metres(prediction), actual: metres(actual) }
        )
      : t('The second measurement agrees with the plan.');
  }
  function resetCheck() {
    actual = null;
    other.update(null, units.value === 'ft');
    compare();
  }
  function focusWall() {
    if (panel.open) setPlan(true);
    const i = wall.selectedIndex;
    if (i >= 0 && points[i]) measured.update(wallLength(points, i), units.value === 'ft');
    for (const option of checkWall.options)
      option.disabled = option.value === wall.value && !!option.value;
    if (checkWall.value === wall.value) {
      checkWall.value = '';
      resetCheck();
    }
    view.update({ edge: panel.open ? i : null }, false);
  }
  wall.addEventListener('change', focusWall);
  panel.addEventListener('toggle', focusWall);
  checkWall.addEventListener('change', resetCheck);
  units.onchange = () => {
    for (const item of [lens, measured, other]) item.update(undefined, units.value === 'ft');
  };
  return {
    element,
    difference,
    select(edge) {
      wall.selectedIndex = edge;
      panel.open = true;
      focusWall();
      measured.input().focus();
      measured.input().select();
    },
    valid() {
      const invalid = [...element.querySelectorAll('input')].find(
        (input) => !input.closest('[hidden]') && !input.checkValidity()
      );
      if (!invalid) return true;
      panel.open = true;
      invalid.reportValidity();
      return false;
    },
    update(next, height, valid, showLens) {
      const feet = units.value === 'ft';
      lens.element.hidden = !showLens;
      lens.update(height, feet);
      panel.hidden = !valid;
      element.hidden = !showLens && !valid;
      if (!valid) return null;
      const first = Math.max(0, Math.min(wall.selectedIndex, next.length - 1));
      const previous = points.length === next.length ? checkWall.value : '';
      if (!previous) actual = null;
      points = next;
      const options = () => points.map((_, i) => new Option(edgeLabel(points, i), String(i)));
      wall.replaceChildren(...options());
      wall.selectedIndex = first;
      measured.update(wallLength(points, first), feet);
      checkWall.replaceChildren(new Option(t('Optional'), ''), ...options());
      checkWall.options[first + 1].disabled = true;
      checkWall.value = previous;
      other.update(actual, feet);
      compare();
      return panel.open ? first : null;
    },
  };
}

export function wallReview(walls = [], onConfirm, recheck = false) {
  const weak = walls.flatMap(({ gaps }, index) => (gaps.length ? [index] : []));
  const checked = el('input');
  checked.type = 'checkbox';
  checked.onchange = onConfirm;
  const label = (i) => formatNumber(i + 1) + '–' + formatNumber(((i + 1) % walls.length) + 1);
  const warning = el(
    'div',
    'hs-stack hs-warning',
    el(
      'p',
      '',
      recheck
        ? t('The original scan had gaps. Check the recovered outline before using it.')
        : t(
            'Walls {{walls}} have gaps in the scan. Check the dashed spans for missing corners or trace the outline.',
            { walls: weak.map(label).join(', ') }
          )
    ),
    el('label', 'hs-row', checked, t('I checked these walls'))
  );
  warning.hidden = !weak.length && !recheck;
  const list = el(
    'details',
    'hs-details',
    el('summary', '', t('Wall coverage')),
    ...walls.map(({ points, coverage }, i) =>
      el(
        'p',
        '',
        t('Wall {{wall}} · {{points}} points · {{coverage}} observed', {
          wall: label(i),
          points: formatNumber(points),
          coverage: formatNumber(coverage, { style: 'percent', maximumFractionDigits: 0 }),
        })
      )
    )
  );
  list.hidden = !walls.length;
  const element = el('div', 'hs-stack', warning, list);
  const description = warning.querySelector('p');
  const initial = description.textContent;
  return {
    element,
    weak: !warning.hidden,
    ready: () => warning.hidden || checked.checked,
    update(revised) {
      // Labels such as 1–2 still refer to the scan, even if a free trace
      // has completely changed the number and order of the corners.
      if (!walls.length) return;
      description.textContent = revised
        ? t('The dashed lines show gaps in the original scan. Check your revised outline.')
        : initial;
      list.querySelector('summary').textContent = revised
        ? t('Original wall coverage')
        : t('Wall coverage');
    },
  };
}
