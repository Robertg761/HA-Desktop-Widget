import state from './state.js';
import { deviceSession, hasLiveState } from './device-connection.js';
import { formatPercent, formatTemperature } from './format.js';
import { brightnessToPercent, getEntityDisplayName } from './utils.js';
import { toFiniteNumber } from './comparison-graphs.js';
import { t } from './i18n.js';
import actions from './entity-actions.cjs';
import climate from './climate-controls.cjs';

const controls = new WeakMap();

function adjustment(entity) {
  if (!entity || ['off', 'unknown', 'unavailable', 'standby'].includes(entity.state)) return null;
  const { domain, capabilities } = actions.describeEntity(entity);
  const a = entity.attributes || {};
  const percent = (action, label, value, step = 1) =>
    value === null || value < 0 || value > 100
      ? null
      : { action, label, value, min: 0, max: 100, step, format: formatPercent };
  switch (domain) {
    case 'light':
      if (capabilities.canSetBrightness && toFiniteNumber(a.brightness) > 0)
        return percent('brightness', t('Brightness'), brightnessToPercent(a.brightness));
      break;
    case 'fan': {
      const step = toFiniteNumber(a.percentage_step);
      if (capabilities.canSetPercentage)
        return percent(
          'percentage',
          t('Fan speed'),
          toFiniteNumber(a.percentage),
          step >= 1 && step <= 100 ? step : 1
        );
      break;
    }
    case 'cover':
      if (capabilities.canSetPosition)
        return percent('position', t('Position'), toFiniteNumber(a.current_position));
      break;
    case 'media_player': {
      const volume = toFiniteNumber(a.volume_level);
      if (capabilities.canSetVolume && volume !== null)
        return percent('volume', t('Volume'), Math.round(volume * 100));
      break;
    }
    case 'climate': {
      const unit =
        a.temperature_unit || a.unit_of_measurement || state.UNIT_SYSTEM?.temperature || '°C';
      const c = climate.getClimateControlCapabilities(entity, { unit });
      if (c.canSetTemperature)
        return {
          action: 'temperature',
          label: t('Target temperature'),
          min: c.minTemp,
          max: c.maxTemp,
          step: c.temperatureStep,
          value: c.targetTemp,
          format: (value) => formatTemperature(value, unit),
        };
      break;
    }
  }
  return null;
}

export function syncQuickAdjust(tile) {
  controls.get(tile)?.();
}

// Keep the native range alive across reports, including while it has keyboard focus.
// Only an actual grip or an unconfirmed edit owns the thumb.
export function bindQuickAdjust(tile, { blocked, run, flush, view }) {
  const id = tile.dataset.entityId;
  const live = () => state.STATES?.[id];
  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'tile-adjust';
  const readout = document.createElement('span');
  readout.className = 'tile-adjust-value';
  readout.setAttribute('aria-hidden', 'true');
  let grip = null;
  let preview = null;
  let expiry;
  let spec;
  let revision = 0;
  const writable = () => !blocked() && hasLiveState(id);
  const describe = () => {
    const text = spec.format(Number(input.value));
    input.setAttribute('aria-valuetext', text);
    readout.textContent = text;
    input.title = [spec.label, text, t('Shift + scroll to adjust')].join(' · ');
  };
  const clearPreview = () => {
    clearTimeout(expiry);
    preview = null;
    readout.hidden = true;
  };
  const sync = () => {
    const next = writable() && adjustment(view(live()));
    if (!next || next.min !== spec?.min || next.max !== spec?.max || next.step !== spec?.step) {
      revision += 1;
      clearPreview();
      grip = null;
    }
    spec = next;
    if (!spec) {
      input.disabled = true;
      input.remove();
      readout.remove();
      return;
    }
    input.disabled = false;
    if (!input.parentNode) tile.append(input, readout);
    input.setAttribute(
      'aria-label',
      t('{{name}}: {{state}}', { name: getEntityDisplayName(live()), state: spec.label })
    );
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    if (preview?.value === spec.value) clearPreview();
    if (!grip && !preview) input.value = String(spec.value);
    describe();
  };
  controls.set(tile, sync);
  sync();

  const edit = () => {
    if (!spec || !writable() || !adjustment(live())) return sync();
    const { action } = spec;
    const value = Number(input.value);
    const session = deviceSession();
    const started = revision;
    const pending = { value };
    preview = pending;
    describe();
    readout.hidden = false;
    const revert = () => {
      if (preview !== pending) return;
      clearPreview();
      sync();
    };
    clearTimeout(expiry);
    expiry = setTimeout(revert, 8000);
    void run(live(), action, action === 'volume' ? value / 100 : value, {
      canSend: () =>
        started === revision &&
        session === deviceSession() &&
        writable() &&
        adjustment(live())?.action === action,
    }).then(({ ok }) => {
      if (!ok) revert();
    });
  };

  // A release outside the track can produce a click on the common ancestor.
  // Only suppress the click from this gesture, never a keyboard activation.
  let scrubbing = false;
  tile.addEventListener(
    'pointerdown',
    (event) => {
      scrubbing = event.target === input;
    },
    true
  );
  tile.addEventListener(
    'click',
    (event) => {
      if (scrubbing && event.detail) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
      scrubbing = false;
    },
    true
  );
  for (const type of [
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'click',
    'keydown',
    'keyup',
    'input',
    'change',
  ]) {
    input.addEventListener(type, (event) => event.stopPropagation());
  }
  input.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !spec || !writable()) return;
    grip = { session: deviceSession() };
    input.setPointerCapture?.(event.pointerId);
  });
  input.addEventListener('input', edit);
  const release = (event) => {
    if (!grip) return;
    const current = grip.session === deviceSession();
    grip = null;
    if (current && preview && writable() && event.type === 'pointerup') flush(id, spec.action);
    sync();
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'])
    input.addEventListener(type, release);

  // A trackpad can emit many tiny pixel deltas for one turn. Accumulate them
  // before stepping, without carrying movement into the next gesture.
  let distance = 0;
  let lastWheel = -Infinity;
  tile.addEventListener(
    'wheel',
    (event) => {
      if (
        !event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.defaultPrevented ||
        !event.deltaY ||
        event.deltaX ||
        grip ||
        !spec ||
        !writable() ||
        !adjustment(live()) ||
        event.target.closest('button:not(.tile-primary-button)')
      )
        return;
      event.preventDefault();
      if (event.timeStamp - lastWheel > 250 || distance * event.deltaY < 0) distance = 0;
      lastWheel = event.timeStamp;
      distance += event.deltaY;
      if (!event.deltaMode && Math.abs(distance) < 24) return;
      distance = 0;
      const previous = input.value;
      const steps = spec.step === 1 && spec.action !== 'temperature' ? 5 : 1;
      if (event.deltaY < 0) input.stepUp(steps);
      else input.stepDown(steps);
      if (input.value !== previous) input.dispatchEvent(new Event('input', { bubbles: true }));
    },
    { passive: false }
  );
}
