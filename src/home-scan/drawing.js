import { t } from '../i18n.js';
import { action, el, note, number, numeric } from './controls.js';
import { bounds, MAX_CORNERS, placeAt, validOutline } from './geometry.js';
import { template } from './layout.js';

// The image and its object URL live only in this editor. A known width for
// the whole image fixes its scale independently of the room being traced.
function blueprint({ signal, view, setPlan, read }) {
  const pick = el('input');
  pick.type = 'file';
  pick.accept = 'image/png,image/jpeg,image/webp';
  pick.hidden = true;
  const select = action(t('Choose floor plan image'), () => pick.click(), '', 'hs-compact');
  const problem = el('p', 'hs-warning');
  problem.setAttribute('role', 'status');
  const width = numeric(t('Image width (m)'), 0.1, 500, render);
  const x = numeric(t('Image origin X (m)'), -250, 250, render);
  const z = numeric(t('Image origin Z (m)'), -250, 250, render);
  const remove = action(t('Remove image'), () => clear(), '', 'hs-compact');
  const form = el(
    'div',
    'hs-stack',
    note(t('Enter the real width of the entire image. The image stays in this editor.')),
    el('div', 'hs-fields', width.element, x.element, z.element),
    remove
  );
  form.hidden = true;
  const element = el(
    'details',
    'hs-details',
    el('summary', '', t('Trace a floor plan')),
    pick,
    select,
    problem,
    form
  );
  let url, ratio;
  function release() {
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  function clear() {
    release();
    form.hidden = true;
    problem.textContent = '';
    view.update({ blueprint: null });
    view.fit();
  }
  function render() {
    if (!url || !ratio || [width, x, z].some((item) => !item.input.checkValidity())) return;
    const size = width.input.valueAsNumber;
    setPlan(true);
    view.update({
      blueprint: {
        url,
        x: x.input.valueAsNumber,
        z: z.input.valueAsNumber,
        width: size,
        depth: size * ratio,
      },
    });
    view.fit();
  }
  signal.addEventListener('abort', release, { once: true });
  pick.onchange = async () => {
    const file = pick.files?.[0];
    pick.value = '';
    if (!file || signal.aborted) return;
    clear();
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      file.size > 12 * 1024 * 1024
    ) {
      problem.textContent = t('Choose a PNG, JPEG or WebP image up to 12 MB.');
      return;
    }
    const image = new Image();
    const next = URL.createObjectURL(file);
    url = next;
    ratio = null;
    image.src = next;
    try {
      await image.decode();
      if (next !== url || signal.aborted) return;
      if (
        !image.naturalWidth ||
        !image.naturalHeight ||
        image.naturalWidth * image.naturalHeight > 64000000
      )
        throw new Error('image');
      ratio = image.naturalHeight / image.naturalWidth;
      const points = read().points;
      const origin = points.length ? bounds(points) : { x: 0, z: 0 };
      x.input.value = number(origin.x);
      z.input.value = number(origin.z);
      width.input.value = '';
      form.hidden = false;
      width.input.focus();
    } catch {
      if (next !== url || signal.aborted) return;
      clear();
      problem.textContent = t('Could not open this image. Try a smaller floor plan.');
    }
  };
  return element;
}

export function drawingTools(options) {
  const { read, change, setPlan, view } = options;
  const shapes = el('div', 'hs-row');
  for (const [key, label] of [
    ['rectangle', t('Rectangle')],
    ['l', t('L shape')],
    ['u', t('U shape')],
  ]) {
    shapes.append(
      action(
        label,
        () => {
          const { points } = read();
          const box = validOutline(points) ? bounds(points) : { x: 0, z: 0, width: 4, depth: 3 };
          const next = placeAt(template(key, box.width, box.depth), box);
          setPlan(true);
          if (change(next, { tracing: false })) view.fit(true);
        },
        '',
        'hs-compact'
      )
    );
  }
  const trace = action(
    t('Free trace'),
    () => {
      setPlan(true);
      view.freeze();
      change([], { tracing: true, doors: [], schematic: false });
      x.input.focus();
    },
    'pencil',
    'hs-compact'
  );
  shapes.append(trace);
  const x = numeric(t('Next X (m)'), -250, 250, () => {});
  const z = numeric(t('Next Z (m)'), -250, 250, () => {});
  for (const item of [x, z]) item.input.required = false;
  const add = action(
    t('Add point'),
    () => {
      const { points } = read();
      if (points.length >= MAX_CORNERS) return;
      for (const { input } of [x, z]) {
        if (input.value === '' || !input.reportValidity()) {
          input.focus();
          return;
        }
      }
      if (change([...points, [x.input.valueAsNumber, z.input.valueAsNumber]])) {
        view.reveal([x.input.valueAsNumber, z.input.valueAsNumber]);
        x.input.focus();
        x.input.select();
      }
    },
    'plus',
    'hs-compact'
  );
  z.input.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      add.click();
    }
  };
  const finish = action(
    t('Finish trace'),
    () => {
      if (change(read().points, { tracing: false })) view.fit(true);
    },
    'circle-check',
    'hs-compact'
  );
  const traceInputs = el(
    'div',
    'hs-stack',
    el('div', 'hs-fields', x.element, z.element),
    el('div', 'hs-row', add, finish)
  );
  const image = blueprint(options);
  const element = el('div', 'hs-stack', shapes, traceInputs, image);
  return {
    element,
    update({ points, tracing, hasReference, schematic }) {
      shapes.hidden = schematic;
      traceInputs.hidden = !tracing;
      trace.disabled = tracing && !points.length;
      add.disabled = points.length >= MAX_CORNERS;
      finish.disabled = !validOutline(points);
      image.hidden = hasReference || schematic;
    },
  };
}

// A starter room can be renamed, moved or linked without treating its
// schematic cell as a measurement. Both real dimensions must be supplied.
export function measureSchematic(read, change, persist, initial = []) {
  const width = numeric(t('Measured width (m)'), 0.12, 50, () => {});
  const depth = numeric(t('Measured depth (m)'), 0.12, 50, () => {});
  const height = numeric(t('Measured height (m)'), 1, 10, () => {});
  const inputs = [width.input, depth.input, height.input];
  const values = () =>
    inputs.map((input) => (Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null));
  for (const [i, input] of inputs.entries()) {
    input.required = false;
    if (Number.isFinite(initial[i])) input.value = initial[i];
    input.addEventListener('input', persist);
  }
  function apply() {
    for (const input of inputs) {
      if (!input.value || !input.reportValidity()) {
        input.focus();
        return false;
      }
    }
    const box = bounds(read().points);
    const [w, d, h] = values();
    const accepted = change(placeAt(template('rectangle', w, d), box), {
      schematic: false,
      height: h,
    });
    if (accepted) for (const input of inputs) input.value = '';
    return accepted;
  }
  const element = el(
    'div',
    'hs-stack',
    note(t('Unmeasured room. Enter its dimensions or rescan to replace the schematic.')),
    el('div', 'hs-fields', width.element, depth.element, height.element),
    action(t('Apply dimensions'), apply, 'ruler', 'hs-compact')
  );
  return { element, apply, values };
}
