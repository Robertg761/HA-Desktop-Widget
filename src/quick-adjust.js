import state from './state.js';
import { deviceSession, hasLiveState } from './device-connection.js';
import { formatPercent, formatTemperature } from './format.js';
import { brightnessToPercent } from './utils.js';
import { toFiniteNumber } from './comparison-graphs.js';
import actions from './entity-actions.cjs';
import climate from './climate-controls.cjs';

const controls = new WeakMap();

function adjustment(entity) {
  if (!entity || ['off', 'unknown', 'unavailable', 'standby'].includes(entity.state)) return null;
  const { domain, capabilities } = actions.describeEntity(entity);
  const a = entity.attributes || {};
  const percent = (action, value, step = 1) =>
    value === null || value < 0 || value > 100
      ? null
      : { action, value, min: 0, max: 100, step, format: formatPercent };
  switch (domain) {
    case 'light':
      if (capabilities.canSetBrightness && toFiniteNumber(a.brightness) > 0)
        return percent('brightness', brightnessToPercent(a.brightness));
      break;
    case 'fan': {
      const step = toFiniteNumber(a.percentage_step);
      if (capabilities.canSetPercentage)
        return percent(
          'percentage',

          toFiniteNumber(a.percentage),
          step >= 1 && step <= 100 ? step : 1
        );
      break;
    }
    case 'cover':
      if (capabilities.canSetPosition)
        return percent('position', toFiniteNumber(a.current_position));
      break;
    case 'media_player': {
      const volume = toFiniteNumber(a.volume_level);
      if (capabilities.canSetVolume && volume !== null)
        return percent('volume', Math.round(volume * 100));
      break;
    }
    case 'climate': {
      const unit =
        a.temperature_unit || a.unit_of_measurement || state.UNIT_SYSTEM?.temperature || '°C';
      const c = climate.getClimateControlCapabilities(entity, { unit });
      if (c.canSetTemperature)
        return {
          action: 'temperature',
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

export function bindQuickAdjust(tile, { blocked, run, view }) {
  const id = tile.dataset.entityId;
  const live = () => state.STATES?.[id];
  const readout = document.createElement('span');
  readout.className = 'tile-adjust-value';
  readout.setAttribute('aria-hidden', 'true');
  readout.hidden = true;
  tile.append(readout);
  let preview = null;
  let expiry;
  let spec;
  let revision = 0;
  const writable = () => !blocked() && hasLiveState(id);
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
    }
    spec = next;
    if (preview && preview.value === spec?.value) clearPreview();
  };
  controls.set(tile, sync);
  sync();

  const edit = (value) => {
    const { action } = spec;
    const session = deviceSession();
    const started = revision;
    const pending = { value };
    preview = pending;
    readout.textContent = spec.format(value);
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
      const previous = preview?.value ?? spec.value;
      const { min, max, step, action } = spec;
      const steps = step === 1 && action !== 'temperature' ? 5 : 1;
      const index = Math.round((previous - min) / step);
      const last = Math.floor((max - min) / step + 1e-9);
      const next = Math.max(0, Math.min(last, index + (event.deltaY < 0 ? steps : -steps)));
      const value = Number((min + next * step).toFixed(8));
      if (value !== previous) edit(value);
    },
    { passive: false }
  );
}
