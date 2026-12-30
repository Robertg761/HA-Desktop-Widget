/** Render and refresh discrete controls and readouts for desktop pins. */
import state from '../state.js';
import * as utils from '../utils.js';
import { formatNumber, t } from '../i18n.js';
import {
  formatClockTime,
  formatMeasurement,
  formatNumberEntityValue,
  formatTemperature,
} from '../format.js';
import {
  getWeatherConditionLabel,
  normalizeWeatherCondition,
  renderWeatherIcon,
} from '../weather-icons.js';
import {
  entityIconMarkup,
  getEntityIconDescriptor,
  lineIconMarkup,
  renderEntityIcon,
} from '../entity-icons.js';
import { createPressConfirmation, preventRepeatedEnter } from '../press-confirmation.js';
import {
  describeEntity,
  getEntityDomain,
  runEntityAction,
  escapeHtmlAttribute,
  hasEntityService,
  translateInContext,
  getDesktopPinControlInteraction,
} from './entities.js';
import { getQuickAccessSensorDisplayParts } from './sensors.js';
import { camera, cameraPinSocket } from './camera-playback.js';
import { getCameraPreviewPreference } from './tile-options.js';
import {
  requestDesktopPinFocusMain,
  requestDesktopPinOpenDetails,
  setDesktopPinControlInteraction,
  scheduleDesktopPinControlInteractionRelease,
  bindDesktopPinButton,
  bindDesktopPinSlider,
  setDesktopPinPowerButtonState,
} from './pin-interactions.js';
import {
  createDesktopPinPanelRoot,
  syncDesktopPinPanelName,
  getDesktopPinPanelHeaderMarkup,
  desktopPinButtonLabelMarkup,
  setDesktopPinButtonLabel,
  createDesktopPinButtonMarkup,
  syncDesktopPinPanelRootState,
} from './pin-layout.js';
import { toggleEntity } from './commands.js';
import { triggerActivationFeedback } from './navigation.js';

// The verb a scene, script or lock pin's button shows. A switch's button is the power icon instead.
function getDesktopPinToggleVerb(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  if (domain === 'lock') return entity.state === 'locked' ? t('Unlock') : t('Lock');
  return t('Run');
}

// Whether a toggle pin's power button is lit. A valve reports open and closed, and a water heater
// its operation mode (eco, electric, performance...) or off, so "on" alone left both dark for ever.
function isDesktopPinToggleOn(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const entityState = entity?.state;
  if (domain === 'lock') return entityState === 'locked';
  if (domain === 'valve') return entityState === 'open' || entityState === 'opening';
  if (domain === 'water_heater') {
    return !!entityState && !['off', 'unavailable', 'unknown'].includes(entityState);
  }
  return entityState === 'on';
}

// A lock's button names the action it takes ("Unlock"), so its label says which lock. Other toggles
// show their state as the label, which is the whole of their name.
function getDesktopPinToggleActionAriaLabel(entity) {
  if (getEntityDomain(entity?.entity_id) !== 'lock') return '';
  const name = utils.getEntityDisplayName(entity);
  return entity.state === 'locked' ? t('Unlock {{name}}', { name }) : t('Lock {{name}}', { name });
}

// A pinned lock sits on the desktop, easy to hit by accident, and a pin window is too small for the
// confirmation dialog a tile asks. Unlocking from one takes two presses: the first turns its button
// into "Confirm" for a few seconds, and the second within them unlocks.
const pinUnlockConfirmation = createPressConfirmation({
  ask(button) {
    const label = button.querySelector('.desktop-pin-panel-button-label')?.textContent ?? '';
    const ariaLabel = button.getAttribute('aria-label') || '';
    setDesktopPinButtonLabel(button, t('Confirm'));
    if (ariaLabel) button.setAttribute('aria-label', `${t('Confirm')}: ${ariaLabel}`);
    return () => {
      setDesktopPinButtonLabel(button, label);
      if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
    };
  },
});

function createDesktopPinToggleEntityControlElement(entity) {
  const domain = getEntityDomain(entity.entity_id);
  const isSceneLike = domain === 'scene' || domain === 'script';
  const isLock = domain === 'lock';
  const isOn = isDesktopPinToggleOn(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-toggle-control'], {
    domain,
    state: entity.state,
  });
  const icon = entityIconMarkup(entity);
  const isSwitch = !isSceneLike && !isLock;
  const toggleActionAriaLabel = getDesktopPinToggleActionAriaLabel(entity);

  // The meter says the state in large type, so the header carries only the name.
  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: isSceneLike ? t('Tap to trigger') : '',
        // The button below already names the action, so only scenes get a header note.
        asideMarkup: isSceneLike
          ? `<div class="desktop-pin-panel-kpi">${utils.escapeHtml(t('Ready'))}</div>`
          : '',
      })}
      <div class="desktop-pin-panel-body desktop-pin-toggle-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${icon}</div>
          <div class="desktop-pin-panel-kpi">${utils.escapeHtml(isSceneLike ? t('Run') : utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions">
          <button class="desktop-pin-panel-button desktop-pin-toggle-action" type="button" data-active="false"${toggleActionAriaLabel ? ` aria-label="${escapeHtmlAttribute(toggleActionAriaLabel)}"` : ''}>${
            isSwitch
              ? `<span class="desktop-pin-panel-button-icon">${lineIconMarkup('power')}</span>`
              : desktopPinButtonLabelMarkup(getDesktopPinToggleVerb(entity))
          }</button>
        </div>
      </div>
    </div>
  `;

  const action = root.querySelector('.desktop-pin-toggle-action');
  // A switch's button is the power icon, lit while the switch is on, as the light and fan pins'
  // is. A lock's names what it does and is never drawn as the selected one: "Unlock" lit up while
  // the door was locked read as if it were unlocked.
  if (isSwitch) setDesktopPinPowerButtonState(action, isOn);
  if (isLock) action.addEventListener('keydown', preventRepeatedEnter);
  bindDesktopPinButton(action, () => {
    const live = state.STATES?.[entity.entity_id] || entity;
    if (isLock && live.state === 'locked' && !pinUnlockConfirmation.confirm(action)) return;
    // A water heater has no toggle of its own: it is switched on or off by name.
    if (domain === 'water_heater') {
      void runEntityAction(live, isDesktopPinToggleOn(live) ? 'turn_off' : 'turn_on');
      return;
    }
    toggleEntity(live);
  });

  return root;
}

function updateExistingDesktopPinToggleEntityControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-toggle-control') || !entity?.entity_id) {
    return false;
  }

  const domain = getEntityDomain(entity.entity_id);
  const isSceneLike = domain === 'scene' || domain === 'script';
  const isLock = domain === 'lock';
  const isOn = isDesktopPinToggleOn(entity);
  const isSwitch = !isSceneLike && !isLock;
  const displayState = utils.getEntityDisplayState(entity);

  syncDesktopPinPanelRootState(root, entity, {
    domain,
  });

  syncDesktopPinPanelName(root, entity);

  const headerKpi = root.querySelector('.desktop-pin-panel-topline .desktop-pin-panel-kpi');
  const meterKpi = root.querySelector('.desktop-pin-panel-meter .desktop-pin-panel-kpi');
  if (headerKpi) headerKpi.textContent = t('Ready');
  if (meterKpi) meterKpi.textContent = isSceneLike ? t('Run') : displayState;

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const action = root.querySelector('.desktop-pin-toggle-action');
  if (action && isSwitch) {
    setDesktopPinPowerButtonState(action, isOn);
  } else if (action) {
    // Something changed the lock while its button asked to be confirmed: the question is stale.
    if (!(isLock && isOn)) pinUnlockConfirmation.cancel(action);
    // A button that is asking keeps asking until it is answered or times out.
    if (!pinUnlockConfirmation.isAsking(action)) {
      setDesktopPinButtonLabel(action, getDesktopPinToggleVerb(entity));
      const ariaLabel = getDesktopPinToggleActionAriaLabel(entity);
      if (ariaLabel) action.setAttribute('aria-label', ariaLabel);
    }
  }

  return true;
}

function cameraPinMode(entityId) {
  return getCameraPreviewPreference(entityId) ?? 'live';
}

function createDesktopPinCameraControlElement(entity) {
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-camera-control'], {
    domain: 'camera',
    state: entity.state,
  });
  const mode = cameraPinMode(entity.entity_id);
  root.dataset.cameraPreviewRefresh = mode;
  root.classList.toggle('camera-preview-tile', mode !== 'off');
  root.innerHTML = `
    <div class="camera-tile-visual" aria-hidden="true">
      ${
        mode === 'off'
          ? `<div class="camera-tile-fallback">${entityIconMarkup(entity)}</div>`
          : `
        <video class="camera-tile-preview-video" muted autoplay playsinline></video>
        <img class="camera-tile-preview-image" alt="" decoding="async">
        <img class="camera-tile-preview-image" alt="" decoding="async">`
      }
    </div>
    <div class="desktop-pin-camera-bar">
      <span class="desktop-pin-panel-name"></span>
      <span class="camera-tile-preview-status" role="status"></span>
      <div class="desktop-pin-camera-actions">
        <button class="desktop-pin-camera-mute" type="button" hidden></button>
        ${mode !== 'off' ? `<button class="desktop-pin-camera-reconnect" type="button" aria-label="${escapeHtmlAttribute(t('Reconnect camera'))}" title="${escapeHtmlAttribute(t('Reconnect camera'))}">${lineIconMarkup('refresh-cw')}</button>` : ''}
        <button class="desktop-pin-camera-open" type="button" aria-label="${escapeHtmlAttribute(t('Expand'))}" title="${escapeHtmlAttribute(t('Expand'))}">${lineIconMarkup('external-link')}</button>
      </div>
    </div>
  `;
  syncDesktopPinPanelName(root, entity);
  bindDesktopPinButton(root.querySelector('.desktop-pin-camera-open'), () => {
    requestDesktopPinOpenDetails(entity.entity_id);
  });
  bindDesktopPinButton(root.querySelector('.desktop-pin-camera-reconnect'), () => {
    camera.refreshCameraPreview(entity.entity_id, { force: true });
  });
  return root;
}

function mountDesktopPinCamera(root, entity) {
  const mode = root.dataset.cameraPreviewRefresh;
  if (mode !== 'off') camera.mountCameraPreview?.(root, entity.entity_id, mode, cameraPinSocket);
}

function updateExistingDesktopPinCameraControl(root, entity) {
  if (root.dataset.cameraPreviewRefresh !== cameraPinMode(entity.entity_id)) return false;
  syncDesktopPinPanelRootState(root, entity, { domain: 'camera' });
  syncDesktopPinPanelName(root, entity);
  mountDesktopPinCamera(root, entity);
  return true;
}

// What a sensor measures, by Home Assistant's device class. The caption "Sensor" under a sensor
// pin's name says nothing, so the common classes say what the reading is; any other keeps the
// domain name. "Humidity" is the same word everywhere it is used; the others have their own keys
// because "Power", "Current" and "Motion" mean something else in some languages ("On/Off",
// "present", "movement detected").
const DESKTOP_PIN_DEVICE_CLASS_LABELS = Object.freeze({
  temperature: 'Device class: Temperature',
  humidity: 'Humidity',
  power: 'Device class: Power',
  energy: 'Device class: Energy',
  battery: 'Device class: Battery',
  pressure: 'Device class: Pressure',
  illuminance: 'Device class: Illuminance',
  voltage: 'Device class: Voltage',
  current: 'Device class: Current',
  door: 'Device class: Door',
  window: 'Device class: Window',
  motion: 'Device class: Motion',
  occupancy: 'Device class: Occupancy',
});

function getDesktopPinSensorKicker(entity) {
  const key = DESKTOP_PIN_DEVICE_CLASS_LABELS[entity?.attributes?.device_class];
  if (!key) return utils.getEntityTypeDescription(entity);
  return translateInContext(key, key.replace('Device class: ', ''));
}

// The reading a sensor pin shows. Quick Access tiles round a numeric sensor to its precision, so
// the pin does too: unrounded template and Riemann sensors send a dozen decimals.
function getDesktopPinSensorValueText(entity) {
  return getQuickAccessSensorDisplayParts(entity)?.text ?? utils.getEntityDisplayState(entity);
}

function createDesktopPinSensorControlElement(entity) {
  const isBinary = entity.entity_id.startsWith('binary_sensor.');
  const value = getDesktopPinSensorValueText(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-sensor-control'], {
    domain: isBinary ? 'binary_sensor' : 'sensor',
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getDesktopPinSensorKicker(entity),
        asideMarkup: '',
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value" title="${escapeHtmlAttribute(value)}">${utils.escapeHtml(value)}</div>
        </div>
      </div>
    </div>
  `;

  return root;
}

function updateExistingDesktopPinSensorControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-sensor-control') || !entity?.entity_id) {
    return false;
  }

  const isBinary = entity.entity_id.startsWith('binary_sensor.');
  syncDesktopPinPanelRootState(root, entity, {
    domain: isBinary ? 'binary_sensor' : 'sensor',
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getDesktopPinSensorKicker(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) {
    const valueText = getDesktopPinSensorValueText(entity);
    value.textContent = valueText;
    value.title = valueText;
  }

  return true;
}

function getDesktopPinTimerStatusLabel(entity) {
  if (utils.getTimerStatusLabel) return t(utils.getTimerStatusLabel(entity));
  const rawState = typeof entity?.state === 'string' ? entity.state.trim() : '';
  return rawState ? rawState.charAt(0).toUpperCase() + rawState.slice(1) : t('Idle');
}

// Compares against the English status and its translation, so the check holds whether or not the
// shared timer helper already translates its label.
function isDesktopPinTimerStatus(entity, status) {
  const label = getDesktopPinTimerStatusLabel(entity);
  return label === status || label === t(status);
}

function getDesktopPinTimerTileTitle(entity) {
  return t('{{name}} · Timer', { name: utils.getEntityDisplayName(entity) });
}

// The badge carries the run state, so the readout is always a plain countdown — no
// pause glyph or status word competing with the digits.
function getDesktopPinTimerDisplay(entity) {
  const remainingSeconds = getDesktopPinTimerRemainingSeconds(entity);
  if (remainingSeconds == null) {
    return isDesktopPinTimerStatus(entity, 'Finished') ? '0:00' : '—';
  }
  return utils.formatDuration(remainingSeconds * 1000);
}

function getDesktopPinTimerRemainingFraction(entity) {
  return utils.getTimerRemainingFraction ? utils.getTimerRemainingFraction(entity) : null;
}

function getDesktopPinTimerRemainingSeconds(entity) {
  return utils.getTimerRemainingSeconds ? utils.getTimerRemainingSeconds(entity) : null;
}

const DESKTOP_PIN_TIMER_URGENT_SECONDS = 60;

// The countdown is sized to fill the tile, so a longer readout has to step down a size
// to keep fitting: "0:22" gets the full treatment, "1:02:45" does not.
function getDesktopPinTimerReadoutScale(display) {
  const length = String(display || '').length;
  if (length <= 4) return 1;
  if (length === 5) return 0.86;
  if (length === 6) return 0.72;
  return 0.6;
}

function getDesktopPinTimerEndsAtLabel(entity) {
  const remainingSeconds = getDesktopPinTimerRemainingSeconds(entity);
  if (remainingSeconds == null || remainingSeconds <= 0) return '';

  const endsAt = new Date(Date.now() + remainingSeconds * 1000);
  return t('Ends {{time}}', { time: formatClockTime(endsAt) });
}

function applyDesktopPinTimerVisualState(root, entity) {
  if (!root) return;

  const display = getDesktopPinTimerDisplay(entity);
  const remainingSeconds = getDesktopPinTimerRemainingSeconds(entity);
  const isRunning = isDesktopPinTimerStatus(entity, 'Running');

  const readout = root.querySelector('.desktop-pin-timer-readout');
  if (readout) {
    readout.textContent = display;
    readout.style.setProperty(
      '--desktop-pin-timer-readout-scale',
      String(getDesktopPinTimerReadoutScale(display))
    );
  }

  // Running timers are self-evident from the moving digits, so the badge is kept for the
  // states that are not — paused, finished, idle.
  const badge = root.querySelector('.desktop-pin-timer-badge');
  if (badge) {
    badge.textContent = t(getDesktopPinTimerStatusLabel(entity));
    badge.classList.toggle('hidden', isRunning);
  }

  const pulse = root.querySelector('.desktop-pin-timer-pulse');
  if (pulse) pulse.classList.toggle('hidden', !isRunning);

  const endsAt = root.querySelector('.desktop-pin-timer-endsat');
  if (endsAt) {
    const endsAtLabel = isRunning ? getDesktopPinTimerEndsAtLabel(entity) : '';
    endsAt.textContent = endsAtLabel;
    endsAt.classList.toggle('hidden', !endsAtLabel);
  }

  root.dataset.urgent =
    isRunning && remainingSeconds != null && remainingSeconds <= DESKTOP_PIN_TIMER_URGENT_SECONDS
      ? 'true'
      : 'false';

  // Only timers that report a total duration can show how far along they are.
  const remainingFraction = getDesktopPinTimerRemainingFraction(entity);
  const progressFill = root.querySelector('.desktop-pin-timer-progress-fill');
  if (progressFill) {
    progressFill.style.width = `${((remainingFraction ?? 0) * 100).toFixed(1)}%`;
  }
  const progress = root.querySelector('.desktop-pin-timer-progress');
  if (progress) progress.classList.toggle('hidden', remainingFraction == null);
}

function createDesktopPinTimerControlElement(entity) {
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-timer-control'], {
    domain: 'timer',
    state: entity.state,
    title: getDesktopPinTimerTileTitle(entity),
  });

  root.innerHTML = `
    <div class="desktop-pin-timer-shell">
      <div class="desktop-pin-timer-header">
        <span class="desktop-pin-timer-pulse hidden" aria-hidden="true"></span>
        <div class="desktop-pin-panel-name desktop-pin-timer-name">${utils.escapeHtml(utils.getEntityDisplayName(entity))}</div>
      </div>
      <div class="desktop-pin-timer-hero">
        <div class="desktop-pin-panel-value desktop-pin-timer-readout" role="timer" aria-live="off"></div>
        <div class="desktop-pin-timer-endsat hidden"></div>
        <div class="desktop-pin-timer-badge hidden"></div>
      </div>
    </div>
    <div class="desktop-pin-timer-progress hidden">
      <div class="desktop-pin-timer-progress-fill" style="width: 0%"></div>
    </div>
  `;

  applyDesktopPinTimerVisualState(root, entity);

  return root;
}

function updateExistingDesktopPinTimerControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-timer-control') || !entity?.entity_id) {
    return false;
  }

  syncDesktopPinPanelRootState(root, entity, {
    domain: 'timer',
    title: getDesktopPinTimerTileTitle(entity),
  });

  const name = root.querySelector('.desktop-pin-timer-name');
  if (name) name.textContent = utils.getEntityDisplayName(entity);

  applyDesktopPinTimerVisualState(root, entity);

  return true;
}

function getDesktopPinActionCtaLabel(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  if (domain === 'automation') return t('Trigger');
  if (describeEntity(entity).service === 'press') return t('Press');
  return t('Run');
}

function getDesktopPinActionAriaLabel(entity) {
  const domain = getEntityDomain(entity?.entity_id);
  const name = utils.getEntityDisplayName(entity);
  if (domain === 'automation') return t('Trigger {{name}}', { name });
  if (describeEntity(entity).service === 'press') return t('Press {{name}}', { name });
  return t('Run {{name}}', { name });
}

function createDesktopPinActionControlElement(entity) {
  const ctaLabel = getDesktopPinActionCtaLabel(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-action-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  // The meter shows the entity's state (whether an automation is switched on), not the verb the
  // button below already shows. A header "Ready" said the same whether it was on or off.
  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-action-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-action-primary',
            label: ctaLabel,
            ariaLabel: getDesktopPinActionAriaLabel(entity),
            active: false,
          })}
        </div>
      </div>
    </div>
  `;

  bindDesktopPinButton(root.querySelector('.desktop-pin-action-primary'), () => {
    triggerActivationFeedback(entity.entity_id);
    runEntityAction(entity, 'trigger');
  });

  return root;
}

function updateExistingDesktopPinActionControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-action-control') || !entity?.entity_id) {
    return false;
  }

  const ctaLabel = getDesktopPinActionCtaLabel(entity);
  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = utils.getEntityDisplayState(entity);

  const button = root.querySelector('.desktop-pin-action-primary');
  const buttonLabel = button?.querySelector('.desktop-pin-panel-button-label');
  if (buttonLabel) buttonLabel.textContent = ctaLabel;

  return true;
}

function getDesktopPinNumericSpec(entity) {
  const attrs = entity?.attributes || {};
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const rawMin = Number(attrs.min);
  const rawMax = Number(attrs.max);
  const rawStep = Number(attrs.step);
  const hasBounds = Number.isFinite(rawMin) && Number.isFinite(rawMax) && rawMax > rawMin;
  const fallbackStep = hasBounds ? Math.max((rawMax - rawMin) / 20, 1) : 1;
  const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : fallbackStep;
  const liveValue = Number(entity?.state);
  const interactionValue = Number(interaction?.value);
  let value = Number.isFinite(interactionValue) ? interactionValue : liveValue;

  if (!Number.isFinite(value)) {
    value = hasBounds ? rawMin : 0;
  }
  if (hasBounds) {
    value = Math.max(rawMin, Math.min(rawMax, value));
  }

  return {
    min: rawMin,
    max: rawMax,
    step,
    value,
    hasBounds,
    unit: attrs.unit_of_measurement || '',
  };
}

function formatDesktopPinNumericValue(value, entity, options = {}) {
  const spec = options.spec || getDesktopPinNumericSpec(entity);
  const safeValue = Number(value);
  if (!Number.isFinite(safeValue)) {
    return utils.getEntityDisplayState(entity);
  }

  return formatNumberEntityValue(safeValue, entity, { step: spec.step });
}

function createDesktopPinNumericControlElement(entity) {
  const spec = getDesktopPinNumericSpec(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-numeric-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  const meterMarkup = `
    <div class="desktop-pin-panel-meter">
      <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
      <div class="desktop-pin-panel-value">${utils.escapeHtml(formatDesktopPinNumericValue(spec.value, entity, { spec }))}</div>
    </div>
  `;
  const controlsMarkup = spec.hasBounds
    ? `
      <div class="desktop-pin-panel-slider-row">
        <span class="desktop-pin-panel-slider-label">${utils.escapeHtml(formatDesktopPinNumericValue(spec.min, entity, { spec }))}</span>
      <input class="desktop-pin-panel-slider desktop-pin-numeric-slider" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${spec.value}" aria-label="${escapeHtmlAttribute(t('{{name}} value', { name: utils.getEntityDisplayName(entity) }))}" />
        <span class="desktop-pin-panel-slider-label">${utils.escapeHtml(formatDesktopPinNumericValue(spec.max, entity, { spec }))}</span>
      </div>
    `
    : `
      <div class="desktop-pin-panel-actions desktop-pin-numeric-actions">
        ${createDesktopPinButtonMarkup({
          className: 'desktop-pin-panel-button desktop-pin-numeric-step',
          label: '\u2212',
          ariaLabel: t('Decrease {{name}}', { name: utils.getEntityDisplayName(entity) }),
          action: 'decrease',
        })}
        ${createDesktopPinButtonMarkup({
          className: 'desktop-pin-panel-button desktop-pin-numeric-step',
          label: '+',
          ariaLabel: t('Increase {{name}}', { name: utils.getEntityDisplayName(entity) }),
          action: 'increase',
        })}
      </div>
    `;

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        ${meterMarkup}
        ${controlsMarkup}
      </div>
    </div>
  `;

  const slider = root.querySelector('.desktop-pin-numeric-slider');
  if (slider) {
    slider.setAttribute(
      'aria-valuetext',
      formatDesktopPinNumericValue(spec.value, entity, { spec })
    );
    bindDesktopPinSlider(slider, {
      entityId: entity.entity_id,
      getImmediateValue: (target) => Number(target?.value),
      applyVisualValue: (nextValue) => {
        const formatted = formatDesktopPinNumericValue(nextValue, entity, { spec });
        const value = root.querySelector('.desktop-pin-panel-value');
        if (value) value.textContent = formatted;
        slider.setAttribute('aria-valuetext', formatted);
      },
      queueValue: (nextValue) => runEntityAction(entity, 'set_value', nextValue),
      releaseDelayMs: 360,
    });
  }

  root.querySelectorAll('.desktop-pin-numeric-step').forEach((button) => {
    bindDesktopPinButton(button, () => {
      // The control outlives the entity it was built from, so step from the value it shows now
      // (a step still settling counts) rather than the one it had when it was created.
      const liveEntity = state.STATES?.[entity.entity_id] || entity;
      const liveSpec = getDesktopPinNumericSpec(liveEntity);
      const delta = button.dataset.action === 'decrease' ? -liveSpec.step : liveSpec.step;
      const nextValue = liveSpec.value + delta;
      setDesktopPinControlInteraction(entity.entity_id, { value: nextValue, active: false });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 360);
      runEntityAction(liveEntity, 'set_value', nextValue);
      updateExistingDesktopPinNumericControl(root, {
        ...liveEntity,
        state: String(nextValue),
      });
    });
  });

  return root;
}

function updateExistingDesktopPinNumericControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-numeric-control') || !entity?.entity_id) {
    return false;
  }

  const spec = getDesktopPinNumericSpec(entity);
  const hasSlider = !!root.querySelector('.desktop-pin-numeric-slider');
  if (hasSlider !== spec.hasBounds) {
    root.replaceWith(createDesktopPinNumericControlElement(entity));
    return true;
  }
  const formattedValue = formatDesktopPinNumericValue(spec.value, entity, { spec });
  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = formattedValue;

  const slider = root.querySelector('.desktop-pin-numeric-slider');
  if (slider) {
    slider.min = String(spec.min);
    slider.max = String(spec.max);
    slider.step = String(spec.step);
    slider.value = String(spec.value);
    slider.setAttribute('aria-valuetext', formattedValue);
  }

  return true;
}

function getDesktopPinEnumOptions(entity) {
  return Array.isArray(entity?.attributes?.options)
    ? entity.attributes.options.filter((option) => typeof option === 'string' && option.trim())
    : [];
}

function getDesktopPinEnumState(entity) {
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const selectedOption =
    typeof interaction?.option === 'string' ? interaction.option : entity?.state;
  const options = getDesktopPinEnumOptions(entity);
  const currentIndex = Math.max(0, options.indexOf(selectedOption));
  return {
    options,
    currentOption: options[currentIndex] || selectedOption || '',
    currentIndex,
  };
}

function queueDesktopPinEnumSelection(entity, direction) {
  const entityId = entity?.entity_id;
  if (!entityId) return;
  // The control is reused across updates, so the entity it was built from goes stale.
  const enumState = getDesktopPinEnumState(state.STATES?.[entityId] || entity);
  if (!enumState.options.length) return;

  const directionOffset = direction === 'previous' ? -1 : 1;
  const nextIndex = Math.max(
    0,
    Math.min(enumState.options.length - 1, enumState.currentIndex + directionOffset)
  );
  const nextOption = enumState.options[nextIndex];
  if (!nextOption || nextOption === enumState.currentOption) return;

  setDesktopPinControlInteraction(entityId, { option: nextOption, active: false });
  scheduleDesktopPinControlInteractionRelease(entityId, 520);

  runEntityAction(entity, direction === 'previous' ? 'previous_option' : 'next_option', nextOption);
}

function createDesktopPinEnumControlElement(entity) {
  const enumState = getDesktopPinEnumState(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-enum-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(enumState.currentOption || t('Unknown'))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-enum-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-enum-step',
            label: t('Prev'),
            ariaLabel: t('Previous option for {{name}}', {
              name: utils.getEntityDisplayName(entity),
            }),
            action: 'previous',
          })}
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-enum-step',
            label: t('Next'),
            ariaLabel: t('Next option for {{name}}', { name: utils.getEntityDisplayName(entity) }),
            action: 'next',
          })}
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll('.desktop-pin-enum-step').forEach((button) => {
    bindDesktopPinButton(button, () => {
      queueDesktopPinEnumSelection(entity, button.dataset.action);
      const liveEntity = state.STATES?.[entity.entity_id] || entity;
      updateExistingDesktopPinEnumControl(root, {
        ...liveEntity,
        state: getDesktopPinControlInteraction(entity.entity_id)?.option || liveEntity.state,
      });
    });
  });

  return root;
}

function updateExistingDesktopPinEnumControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-enum-control') || !entity?.entity_id) {
    return false;
  }

  const enumState = getDesktopPinEnumState(entity);
  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = enumState.currentOption || t('Unknown');

  return true;
}

function createDesktopPinPresenceControlElement(entity) {
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-presence-control'], {
    domain: getEntityDomain(entity.entity_id),
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-presence-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-presence-focus',
            label: t('Open widget'),
            ariaLabel: t('Focus main widget for {{name}}', {
              name: utils.getEntityDisplayName(entity),
            }),
          })}
        </div>
      </div>
    </div>
  `;

  bindDesktopPinButton(root.querySelector('.desktop-pin-presence-focus'), () => {
    requestDesktopPinFocusMain(entity.entity_id);
  });

  return root;
}

function updateExistingDesktopPinPresenceControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-presence-control') || !entity?.entity_id) {
    return false;
  }

  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  const displayState = utils.getEntityDisplayState(entity);
  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = displayState;

  return true;
}

function getDesktopPinWeatherStats(entity) {
  const attrs = entity?.attributes || {};
  const stats = [];
  if (attrs.humidity != null) {
    stats.push(t('{{percent}}% humidity', { percent: formatNumber(attrs.humidity) }));
  }
  if (attrs.wind_speed != null) {
    const unit = attrs.wind_speed_unit || state.UNIT_SYSTEM?.wind_speed || '';
    stats.push(formatMeasurement(attrs.wind_speed, unit));
  }
  if (attrs.pressure != null && stats.length < 2) {
    const unit = attrs.pressure_unit || state.UNIT_SYSTEM?.pressure || '';
    stats.push(formatMeasurement(attrs.pressure, unit));
  }
  return stats.slice(0, 2);
}

// A stat is cut with an ellipsis when its translation is long ("81 % Luftfeuchtigkeit"), so its
// title carries all of it.
function getDesktopPinWeatherStatMarkup(stat) {
  const text = utils.escapeHtml(stat);
  return `<div class="desktop-pin-panel-stat" title="${escapeHtmlAttribute(stat)}"><div class="desktop-pin-panel-stat-label">${text}</div></div>`;
}

// The glyph is the current condition, as the weather card draws it, unless the user or Home
// Assistant gave the entity an icon of its own: the weather domain's own icon is a sun behind a
// cloud, which was wrong on a cloudy day and at night.
function renderDesktopPinWeatherGlyph(glyph, entity) {
  if (!glyph) return;
  [...glyph.classList]
    .filter((name) => name.startsWith('weather-icon'))
    .forEach((name) => glyph.classList.remove(name));
  if (getEntityIconDescriptor(entity).kind !== 'line') {
    delete glyph.dataset.weatherCondition;
    renderEntityIcon(glyph, entity);
    return;
  }
  const condition = normalizeWeatherCondition(entity?.state);
  // The card's classes carry the colours for each condition.
  glyph.classList.add('weather-icon', `weather-icon-${condition}`);
  // renderEntityIcon skips a redraw when its key is unchanged, and the condition replaced its icon.
  delete glyph.dataset.iconKey;
  delete glyph.dataset.iconKind;
  if (glyph.dataset.weatherCondition !== condition || !glyph.firstElementChild) {
    renderWeatherIcon(glyph, condition, { size: 20 });
  }
}

function createDesktopPinWeatherControlElement(entity) {
  const stats = getDesktopPinWeatherStats(entity);
  const temperature = entity?.attributes?.temperature;
  const temperatureUnit =
    entity?.attributes?.temperature_unit || state.UNIT_SYSTEM?.temperature || '';
  const temperatureValue =
    temperature != null
      ? formatTemperature(temperature, temperatureUnit)
      : utils.getEntityDisplayState(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-weather-control'], {
    domain: 'weather',
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getWeatherConditionLabel(entity.state),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph"></div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(temperatureValue)}</div>
        </div>
        <div class="desktop-pin-weather-stats">
          ${stats.map(getDesktopPinWeatherStatMarkup).join('')}
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-weather-actions">
          ${createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-weather-focus',
            label: t('Open widget'),
            ariaLabel: t('Focus main widget for {{name}}', {
              name: utils.getEntityDisplayName(entity),
            }),
          })}
        </div>
      </div>
    </div>
  `;

  renderDesktopPinWeatherGlyph(root.querySelector('.desktop-pin-panel-glyph'), entity);

  bindDesktopPinButton(root.querySelector('.desktop-pin-weather-focus'), () => {
    requestDesktopPinFocusMain(entity.entity_id);
  });

  return root;
}

function updateExistingDesktopPinWeatherControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-weather-control') || !entity?.entity_id) {
    return false;
  }

  const stats = getDesktopPinWeatherStats(entity);
  const temperature = entity?.attributes?.temperature;
  const temperatureUnit =
    entity?.attributes?.temperature_unit || state.UNIT_SYSTEM?.temperature || '';
  const temperatureValue =
    temperature != null
      ? formatTemperature(temperature, temperatureUnit)
      : utils.getEntityDisplayState(entity);

  syncDesktopPinPanelRootState(root, entity, {
    domain: 'weather',
  });

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getWeatherConditionLabel(entity.state);

  renderDesktopPinWeatherGlyph(root.querySelector('.desktop-pin-panel-glyph'), entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = temperatureValue;

  const statsContainer = root.querySelector('.desktop-pin-weather-stats');
  if (statsContainer) {
    statsContainer.innerHTML = stats.map(getDesktopPinWeatherStatMarkup).join('');
  }

  return true;
}

function getDesktopPinVacuumActionConfig(entity) {
  const stateValue = typeof entity?.state === 'string' ? entity.state.trim().toLowerCase() : '';
  const hasPause = hasEntityService(entity, 'pause');
  const hasReturn = hasEntityService(entity, 'return_to_base');
  // A vacuum written before START and STOP existed is switched on and off instead.
  const startService = ['start', 'turn_on'].find((service) => hasEntityService(entity, service));
  const stopService = ['stop', 'turn_off'].find((service) => hasEntityService(entity, service));

  const name = utils.getEntityDisplayName(entity);
  const makeServiceAction = (label, ariaLabel, serviceName) => ({
    label,
    ariaLabel,
    type: 'service',
    serviceName,
  });
  const focusAction = {
    label: t('Open widget'),
    ariaLabel: t('Focus main widget for {{name}}', { name }),
    type: 'focus-main',
  };
  const returnAction = hasReturn
    ? makeServiceAction(t('Return'), t('Return {{name}}', { name }), 'return_to_base')
    : focusAction;
  const stopAction = stopService
    ? makeServiceAction(t('Stop'), t('Stop {{name}}', { name }), stopService)
    : focusAction;

  // A vacuum that can only be switched on and off reports "on" while it works.
  if (stateValue === 'cleaning' || stateValue === 'on') {
    return {
      primary: hasPause
        ? makeServiceAction(t('Pause'), t('Pause {{name}}', { name }), 'pause')
        : stopAction,
      secondary: returnAction,
    };
  }

  if (stateValue === 'paused') {
    return {
      primary: startService
        ? makeServiceAction(t('Resume'), t('Resume {{name}}', { name }), startService)
        : focusAction,
      secondary: returnAction,
    };
  }

  if (stateValue === 'returning') {
    return { primary: stopAction, secondary: returnAction };
  }

  return {
    primary: startService
      ? makeServiceAction(t('Start'), t('Start {{name}}', { name }), startService)
      : focusAction,
    secondary: null,
  };
}

// The action config carries translated labels and aria-labels (see getDesktopPinVacuumActionConfig).
function getDesktopPinVacuumActionButtonsMarkup(actionConfig) {
  return `
    ${createDesktopPinButtonMarkup({
      className: 'desktop-pin-panel-button desktop-pin-vacuum-action',
      label: actionConfig.primary.label,
      ariaLabel: actionConfig.primary.ariaLabel,
      action: 'primary',
    })}
    ${
      actionConfig.secondary
        ? createDesktopPinButtonMarkup({
            className: 'desktop-pin-panel-button desktop-pin-vacuum-action',
            label: actionConfig.secondary.label,
            ariaLabel: actionConfig.secondary.ariaLabel,
            action: 'secondary',
          })
        : ''
    }
  `;
}

function runDesktopPinVacuumAction(entity, actionConfig) {
  if (!entity?.entity_id || !actionConfig) return;
  if (actionConfig.type === 'focus-main') {
    requestDesktopPinFocusMain(entity.entity_id);
    return;
  }
  runEntityAction(entity, actionConfig.serviceName);
}

function createDesktopPinVacuumControlElement(entity) {
  const actionConfig = getDesktopPinVacuumActionConfig(entity);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-vacuum-control'], {
    domain: 'vacuum',
    state: entity.state,
  });

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: utils.getEntityTypeDescription(entity),
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-value">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>
        </div>
        <div class="desktop-pin-panel-actions desktop-pin-vacuum-actions">
          ${getDesktopPinVacuumActionButtonsMarkup(actionConfig)}
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll('.desktop-pin-vacuum-action').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const config =
        button.dataset.action === 'secondary' ? actionConfig.secondary : actionConfig.primary;
      runDesktopPinVacuumAction(entity, config);
    });
  });

  return root;
}

function updateExistingDesktopPinVacuumControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-vacuum-control') || !entity?.entity_id) {
    return false;
  }

  const actionConfig = getDesktopPinVacuumActionConfig(entity);
  syncDesktopPinPanelRootState(root, entity, {
    domain: 'vacuum',
  });

  const displayState = utils.getEntityDisplayState(entity);
  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = displayState;

  const actions = root.querySelector('.desktop-pin-vacuum-actions');
  if (actions) {
    actions.innerHTML = getDesktopPinVacuumActionButtonsMarkup(actionConfig);
    actions.querySelectorAll('.desktop-pin-vacuum-action').forEach((button) => {
      bindDesktopPinButton(button, () => {
        const config =
          button.dataset.action === 'secondary' ? actionConfig.secondary : actionConfig.primary;
        runDesktopPinVacuumAction(entity, config);
      });
    });
  }

  return true;
}

export {
  createDesktopPinToggleEntityControlElement,
  updateExistingDesktopPinToggleEntityControl,
  createDesktopPinCameraControlElement,
  mountDesktopPinCamera,
  updateExistingDesktopPinCameraControl,
  createDesktopPinSensorControlElement,
  updateExistingDesktopPinSensorControl,
  getDesktopPinTimerDisplay,
  createDesktopPinTimerControlElement,
  updateExistingDesktopPinTimerControl,
  createDesktopPinActionControlElement,
  updateExistingDesktopPinActionControl,
  createDesktopPinNumericControlElement,
  updateExistingDesktopPinNumericControl,
  queueDesktopPinEnumSelection,
  createDesktopPinEnumControlElement,
  updateExistingDesktopPinEnumControl,
  createDesktopPinPresenceControlElement,
  updateExistingDesktopPinPresenceControl,
  createDesktopPinWeatherControlElement,
  updateExistingDesktopPinWeatherControl,
  getDesktopPinVacuumActionConfig,
  runDesktopPinVacuumAction,
  createDesktopPinVacuumControlElement,
  updateExistingDesktopPinVacuumControl,
};
