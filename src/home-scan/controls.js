import { createTextElement, createActionButton } from '../dom-elements.js';
import { createLineIcon } from '../entity-icons.js';
import { t } from '../i18n.js';
import { formatMeasurement } from '../format.js';
import { signedArea } from './geometry.js';
import { createViewer } from './viewer.js';

export function el(tag, cls = '', ...children) {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  item.append(...children);
  return item;
}

export const note = (text) => createTextElement('p', 'hs-note', text);
export const heading = (text) => createTextElement('h3', 'hs-heading', text);
export const number = (value) => String(Math.round(value * 100) / 100);
export function area(points) {
  return formatMeasurement(Math.abs(signedArea(points)), 'm²', { maximumFractionDigits: 1 });
}

// Some packs use the same short word for Undo and Cancel. The room
// editors expose both, so make their labels distinct even without icons.
export function undoLabel() {
  return t('Undo') === t('Cancel') ? t('Undo last change') : t('Undo');
}

export function action(label, fn, icon = '', style = '') {
  const button = createActionButton(label, 'hs-button ' + style, fn);
  if (icon) button.prepend(createLineIcon(icon));
  button.dataset.focusKey = 'hs-' + label;
  return button;
}

export function field(label, input) {
  if (!input.hasAttribute('aria-label')) input.setAttribute('aria-label', label);
  input.dataset.focusKey = 'hs-field-' + label;
  return el('label', 'hs-field', el('span', '', label), input);
}

export function numeric(label, min, max, change) {
  const input = el('input');
  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.step = '0.01';
  input.required = true;
  input.addEventListener('change', () => {
    if (input.reportValidity()) change(input.valueAsNumber);
  });
  return { input, element: field(label, input) };
}

export function scene(options) {
  const view = createViewer(options);
  let plan = !!options.plan;
  const frame = el('div', 'hs-viewport', view.element);
  const toggle = action('', () => {
    plan = !plan;
    update();
  });
  const turn = action(t('Rotate view'), () => view.turn(), 'refresh-cw', 'hs-compact');
  const controls = el('div', 'hs-row hs-tools', toggle, turn);
  const navigation = el('div', 'hs-row hs-navigation');
  const pan = action(
    t('Pan'),
    () => {
      const next = pan.getAttribute('aria-pressed') !== 'true';
      pan.setAttribute('aria-pressed', String(next));
      view.update({ pan: next }, false);
    },
    '',
    'hs-compact'
  );
  pan.setAttribute('aria-pressed', 'false');
  function zoom(label, symbol, factor) {
    const button = action(symbol, () => view.zoom(factor), '', 'hs-compact');
    button.setAttribute('aria-label', label);
    button.title = label;
    return button;
  }
  const expand = action(
    t('Expand'),
    () => {
      const expanded = expand.getAttribute('aria-pressed') !== 'true';
      expand.setAttribute('aria-pressed', String(expanded));
      expand.textContent = expanded ? t('Collapse') : t('Expand');
    },
    '',
    'hs-compact hs-workspace'
  );
  expand.setAttribute('aria-pressed', 'false');
  const fit = action(t('Fit floor'), () => view.fit(), '', 'hs-compact');
  const focus = action(t('Focus room'), () => view.fit(true), '', 'hs-compact');
  if (options.editing || options.placement) {
    navigation.append(zoom(t('Zoom out'), '−', 0.75), zoom(t('Zoom in'), '+', 4 / 3), pan, fit);
    if (options.editing) navigation.append(focus);
    navigation.append(expand);
    view.element.setAttribute(
      'aria-label',
      t('Room plan. Use arrow keys to pan, plus and minus to zoom, and zero to reset.')
    );
  }
  function update() {
    navigation.hidden = !plan;
    toggle.textContent = plan ? t('3D view') : t('Floor plan');
    toggle.prepend(createLineIcon(plan ? 'box' : 'ruler'));
    toggle.classList.add('hs-compact');
    turn.hidden = plan;
    view.update({ plan });
  }
  update();
  return {
    frame,
    view,
    controls,
    navigation,
    setPlan(value) {
      plan = value;
      update();
    },
  };
}
