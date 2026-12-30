/** Build thermostat controls and bind temperature ranges shared with climate pins. */
import state from '../state.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, t } from '../i18n.js';
import {
  formatMeasurement,
  formatPercent,
  formatTemperature,
  HVAC_MODE_NAMES,
  titleCase,
} from '../format.js';
import { applyCloseButtonIcons } from '../icons.js';
import { createLineIcon } from '../entity-icons.js';
import { attachOpenInHomeAssistantHeaderButton } from '../ha-open-link.js';
import {
  getClimateControlCapabilities,
  callServiceWithUiRollback,
  entityDetailClosers,
  escapeHtmlAttribute,
} from './entities.js';
import { formatDesktopPinClimateModeLabel } from './pin-layout.js';
import {
  startOnHeading,
  activateAccessibleDialogModal,
  followDeviceDialog,
  showUnavailableDialogState,
  getDialogEntity,
  trackDeviceCommands,
  trackSliderGrip,
  queueControlChange,
} from './dialogs.js';
import { attachEntityTimelineHeaderButton } from './timeline.js';

// Labels for Home Assistant's standard HVAC, fan and preset modes in the climate dialog, translated
// where they are shown. Modes outside this list are integration-specific and shown as reported.
const CLIMATE_OPTION_LABELS = {
  ...HVAC_MODE_NAMES,
  on: 'On',
  low: 'Low',
  medium: 'Medium',
  middle: 'Middle',
  high: 'High',
  focus: 'Focus',
  diffuse: 'Diffuse',
  none: 'None',
  eco: 'Eco',
  away: 'Away',
  boost: 'Boost',
  comfort: 'Comfort',
  home: 'Home',
  sleep: 'Sleep',
  activity: 'Activity',
  vertical: 'Vertical',
  horizontal: 'Horizontal',
  both: 'Both',
};

const climateRangeControllers = new WeakMap();

function climateRangeMarkup(capabilities, { pin = false, unit = '' } = {}) {
  if (!capabilities.canSetRange) return '';
  // Both bounds share the entity's full scale so their thumbs sit where the values are.
  const scaleLabels = pin
    ? ''
    : `<span class="climate-slider-labels" aria-hidden="true">
        <span>${formatMeasurement(capabilities.minTemp, unit)}</span>
        <span>${formatMeasurement(capabilities.maxTemp, unit)}</span>
      </span>`;
  const rows = ['low', 'high']
    .map((bound) => {
      const low = bound === 'low';
      const label = low ? t('Heating target') : t('Cooling target');
      // A pin names each bound by its mode, as its mode buttons do: the HVAC action names it used
      // ("Heating", "Cooling") are states in the packs ("Calentando", "制热中") and ran long
      // ("Refroidissement").
      const visibleLabel = pin ? formatDesktopPinClimateModeLabel(low ? 'heat' : 'cool') : label;
      return `<label class="${pin ? 'desktop-pin-panel-slider-row' : 'climate-slider-wrapper'}">
      <span class="${pin ? 'desktop-pin-panel-slider-label' : 'climate-temp-label'}">${utils.escapeHtml(visibleLabel)}</span>
      <input type="range" class="${pin ? 'desktop-pin-panel-slider' : 'climate-slider'}" data-climate-range="${bound}"
        min="${capabilities.minTemp}" max="${capabilities.maxTemp}"
        step="${capabilities.temperatureStep}" value="${low ? capabilities.targetLow : capabilities.targetHigh}"
        aria-label="${utils.escapeHtml(label)}" />
      ${scaleLabels}
    </label>`;
    })
    .join('');
  // On a pin the two rows share one label column, so both tracks start and end where the other's
  // do: sized row by row, the cooling track began 33px later than the heating one in French and
  // was about 40% shorter, though both run over the same scale.
  return pin ? `<div class="desktop-pin-climate-range">${rows}</div>` : rows;
}

function bindClimateRangeControls(root, entity, capabilities, onChange, unit = '') {
  const low = root.querySelector('[data-climate-range="low"]');
  const high = root.querySelector('[data-climate-range="high"]');
  if (!low || !high) return null;
  let confirmed = { low: capabilities.targetLow, high: capabilities.targetHigh };
  let revision = 0;
  let timer;
  let pending = false;
  const edited = new Set();
  // A service response can precede the device report. Protect each changed
  // bound against stale reports until it is echoed, with a bounded grace period.
  const awaitingEcho = new Map();
  const serviceData = () => {
    for (const input of edited) {
      awaitingEcho.set(input, { value: Number(input.value), until: Date.now() + 8000 });
    }
    edited.clear();
    return {
      entity_id: entity.entity_id,
      target_temp_low: displayedRange.low,
      target_temp_high: displayedRange.high,
    };
  };
  let displayedRange = confirmed;
  let draggedInput = null;
  // A screen reader says each target with its unit ("20 °C"), as it does for the single target.
  const describe = (range) => {
    low.setAttribute('aria-valuetext', formatTemperature(range.low, unit));
    high.setAttribute('aria-valuetext', formatTemperature(range.high, unit));
  };
  const apply = (range) => {
    displayedRange = range;
    low.value = String(range.low);
    high.value = String(range.high);
    describe(range);
    onChange(range);
  };
  // A thumb the user is dragging or has focused keeps its value when Home Assistant reports a
  // change; it catches up once released or left.
  const isHeld = (input) => input === draggedInput || document.activeElement === input;
  const applyAroundHeld = (range) => {
    apply({
      low: isHeld(low) ? Number(low.value) : range.low,
      high: isHeld(high) ? Number(high.value) : range.high,
    });
  };
  const controller = {
    sync(range) {
      for (const [input, sent] of awaitingEcho) {
        if (Date.now() >= sent.until || (input === low ? range.low : range.high) === sent.value)
          awaitingEcho.delete(input);
      }
      if (
        (edited.size || awaitingEcho.size) &&
        Number.isFinite(range.low) &&
        Number.isFinite(range.high)
      ) {
        // Rebase the untouched bound on changes from another controller.
        confirmed = range;
        const next = {
          low: edited.has(low) ? displayedRange.low : (awaitingEcho.get(low)?.value ?? range.low),
          high: edited.has(high)
            ? displayedRange.high
            : (awaitingEcho.get(high)?.value ?? range.high),
        };
        if (next.low > next.high) {
          controller.cancel();
          apply(range);
        } else {
          // The queued call holds this same draft until it is sent.
          Object.assign(displayedRange, next);
          apply(displayedRange);
        }
      } else if (pending) onChange(displayedRange);
      else {
        confirmed = range;
        applyAroundHeld(range);
      }
    },
    cancel() {
      timer?.cancel();
      revision += 1;
      pending = false;
      draggedInput = null;
      edited.clear();
      awaitingEcho.clear();
    },
  };
  [low, high].forEach((input) => {
    const release = () => {
      if (draggedInput === input) draggedInput = null;
      if (!pending && !awaitingEcho.size) applyAroundHeld(confirmed);
    };
    input.addEventListener('pointerdown', () => {
      draggedInput = input;
    });
    input.addEventListener('pointerup', release);
    input.addEventListener('pointercancel', release);
    input.addEventListener('blur', release);
    input.addEventListener('input', (event) => {
      event.stopPropagation();
      // The bounds cannot cross: the dragged thumb stops at the other one.
      if (Number(low.value) > Number(high.value)) {
        if (input === low) low.value = high.value;
        else high.value = low.value;
      }
      const range = { low: Number(low.value), high: Number(high.value) };
      if (!Number.isFinite(range.low) || !Number.isFinite(range.high) || range.low > range.high)
        return;
      const requestRevision = ++revision;
      edited.add(input);
      pending = true;
      apply(range);
      timer?.cancel();
      timer = queueControlChange(input, 300, async () => {
        const { ok } = await callServiceWithUiRollback(
          entity,
          'climate',
          'set_temperature',
          serviceData(),
          () => {
            if (requestRevision === revision) {
              awaitingEcho.clear();
              apply(confirmed);
            }
          }
        );
        if (requestRevision !== revision) return;
        pending = false;
        if (ok) confirmed = range;
      });
    });
  });
  climateRangeControllers.set(root, controller);
  apply(confirmed);
  return controller;
}

// `replaces` and `focusSelector` rebuild a dialog the user is looking at (a heat/cool mode swaps the
// slider for a range): the new one takes the old one's place and opener, focus stays on the same
// control, and the entrance is not replayed.
function showClimateControls(climateEntity, { replaces = null, focusSelector = null } = {}) {
  try {
    const attributes = climateEntity?.attributes || {};
    const capabilities = getClimateControlCapabilities(climateEntity);
    const name = utils.escapeHtml(utils.getEntityDisplayName(climateEntity));
    const currentTemp = capabilities.currentTemp;
    const targetTemp = capabilities.targetTemp;
    const currentMode = String(climateEntity.state || 'off');
    const minTemp = capabilities.minTemp;
    const maxTemp = capabilities.maxTemp;
    const rawTempUnit =
      attributes.temperature_unit ||
      attributes.unit_of_measurement ||
      state.UNIT_SYSTEM?.temperature ||
      '°C';
    const tempUnit = utils.escapeHtml(rawTempUnit);
    const hasCurrentHumidity =
      attributes.current_humidity !== undefined && attributes.current_humidity !== null;
    const currentHumidity = hasCurrentHumidity
      ? utils.escapeHtml(formatPercent(attributes.current_humidity))
      : '';
    const availableModes = capabilities.hvacModes;
    const availableFanModes = capabilities.fanModes;
    const availablePresetModes = capabilities.presetModes;
    const currentFanMode = String(attributes.fan_mode || '');
    const currentPresetMode = String(attributes.preset_mode || '');
    const availableSwingModes = capabilities.canSetSwingMode ? capabilities.swingModes : [];
    const currentSwingMode = String(attributes.swing_mode || '');
    const targetHumidity = capabilities.canSetHumidity ? capabilities.targetHumidity : null;
    const hasControls =
      capabilities.canSetTemperature ||
      capabilities.canSetRange ||
      capabilities.canSetHumidity ||
      availableSwingModes.length > 0 ||
      availableModes.length > 0 ||
      availableFanModes.length > 0 ||
      availablePresetModes.length > 0;

    const modal = document.createElement('div');
    modal.className = 'modal climate-modal';
    modal.innerHTML = `
      <div class="modal-content climate-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="climate-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="climate-content">
            <div class="climate-temp-display${capabilities.canSetRange ? ' is-range' : ''}">
              <div class="climate-current-temp">
                <div class="climate-temp-label">${utils.escapeHtml(t('Current'))}</div>
                <div class="climate-temp-value">${currentTemp === null ? '—' : formatMeasurement(currentTemp, tempUnit)}</div>
              </div>
              <div class="climate-target-temp">
                <div class="climate-temp-label">${utils.escapeHtml(t('Target'))}</div>
                <div class="climate-temp-value-large" id="climate-target-value">${targetTemp === null ? '—' : formatMeasurement(targetTemp, tempUnit)}</div>
              </div>
            </div>
            ${
              hasCurrentHumidity
                ? `
              <div class="climate-extra-stats">
                <div class="climate-stat">
                  <div class="climate-temp-label">${utils.escapeHtml(t('Humidity'))}</div>
                  <div class="climate-temp-value" id="climate-humidity-value">${currentHumidity}</div>
                </div>
              </div>
            `
                : ''
            }

            ${
              capabilities.canSetTemperature
                ? `<div class="climate-slider-wrapper">
              <input
                type="range"
                min="${minTemp}"
                max="${maxTemp}"
                step="${capabilities.temperatureStep}"
                value="${targetTemp}"
                id="climate-slider"
                class="climate-slider"
                aria-label="${escapeHtmlAttribute(t('Target temperature'))}"
                aria-valuetext="${escapeHtmlAttribute(formatMeasurement(targetTemp, rawTempUnit))}"
              />
              <div class="climate-slider-labels">
                <span>${formatMeasurement(minTemp, tempUnit)}</span>
                <span>${formatMeasurement(maxTemp, tempUnit)}</span>
              </div>
            </div>`
                : ''
            }

            ${climateRangeMarkup(capabilities, { unit: tempUnit })}
            ${
              targetHumidity !== null
                ? `<div class="climate-slider-wrapper climate-humidity-target">
              <div class="climate-modes-label" id="climate-humidity-target-label">${utils.escapeHtml(t('Target humidity'))} <span id="climate-humidity-target-value">${utils.escapeHtml(formatPercent(targetHumidity))}</span></div>
              <input
                type="range"
                min="${capabilities.minHumidity}"
                max="${capabilities.maxHumidity}"
                step="1"
                value="${targetHumidity}"
                id="climate-humidity-slider"
                class="climate-slider"
                aria-labelledby="climate-humidity-target-label"
                aria-valuetext="${escapeHtmlAttribute(formatPercent(targetHumidity))}"
              />
              <div class="climate-slider-labels">
                <span>${utils.escapeHtml(formatPercent(capabilities.minHumidity))}</span>
                <span>${utils.escapeHtml(formatPercent(capabilities.maxHumidity))}</span>
              </div>
            </div>`
                : ''
            }
            ${
              availableModes.length
                ? `<div class="climate-modes">
              <div class="climate-modes-label" id="climate-mode-label">${utils.escapeHtml(t('Mode'))}</div>
              <div class="climate-mode-buttons" id="climate-mode-buttons" role="group" aria-labelledby="climate-mode-label" data-chip-group="mode"></div>
            </div>`
                : ''
            }
            ${
              availableFanModes.length
                ? `
              <div class="climate-modes">
                <div class="climate-modes-label" id="climate-fan-label">${utils.escapeHtml(t('Fan'))}</div>
                <div class="climate-option-buttons" id="climate-fan-buttons" role="group" aria-labelledby="climate-fan-label" data-chip-group="fan"></div>
              </div>
            `
                : ''
            }
            ${
              availablePresetModes.length
                ? `
              <div class="climate-modes">
                <div class="climate-modes-label" id="climate-preset-label">${utils.escapeHtml(t('Preset'))}</div>
                <div class="climate-option-buttons" id="climate-preset-buttons" role="group" aria-labelledby="climate-preset-label" data-chip-group="preset"></div>
              </div>
            `
                : ''
            }
            ${
              availableSwingModes.length
                ? `
              <div class="climate-modes">
                <div class="climate-modes-label" id="climate-swing-label">${utils.escapeHtml(t('Swing'))}</div>
                <div class="climate-option-buttons" id="climate-swing-buttons" role="group" aria-labelledby="climate-swing-label" data-chip-group="swing"></div>
              </div>
            `
                : ''
            }
            ${
              // An unavailable entity advertises nothing; saying so under "is unavailable" contradicts it.
              hasControls || climateEntity.state === 'unavailable'
                ? ''
                : `<p class="climate-controls-unavailable control-capability-note">${utils.escapeHtml(t('This climate entity does not advertise controls that Home Assistant can safely change.'))}</p>`
            }
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="climate-cancel">${utils.escapeHtml(t('Close'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, climateEntity);
    attachOpenInHomeAssistantHeaderButton(modal, climateEntity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'climate-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: climateEntity.entity_id,
    });

    const slider = modal.querySelector('#climate-slider');
    const targetValue = modal.querySelector('#climate-target-value');
    const humidityValue = modal.querySelector('#climate-humidity-value');
    // The big target is also what a screen reader says for the slider: "22 °C", not "22".
    const setTargetReadout = (value) => {
      const text = formatMeasurement(value, rawTempUnit);
      if (targetValue) targetValue.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const isSliderHeld = trackSliderGrip(slider, () =>
      syncFromEntity(state.STATES?.[climateEntity.entity_id])
    );
    const currentTempValue = modal.querySelector('.climate-current-temp .climate-temp-value');
    const rangeController = bindClimateRangeControls(
      modal,
      climateEntity,
      capabilities,
      (range) => {
        targetValue.textContent = `${formatNumber(range.low)}–${formatMeasurement(range.high, tempUnit)}`;
      },
      tempUnit
    );
    const closeBtn = modal.querySelector('#climate-close');
    const cancelBtn = modal.querySelector('#climate-cancel');
    const modeButtonsContainer = modal.querySelector('#climate-mode-buttons');
    const fanButtonsContainer = modal.querySelector('#climate-fan-buttons');
    const presetButtonsContainer = modal.querySelector('#climate-preset-buttons');
    const swingButtonsContainer = modal.querySelector('#climate-swing-buttons');
    const humiditySlider = modal.querySelector('#climate-humidity-slider');
    const humidityTargetValue = modal.querySelector('#climate-humidity-target-value');
    const setHumidityReadout = (value) => {
      const text = formatPercent(value);
      if (humidityTargetValue) humidityTargetValue.textContent = text;
      humiditySlider?.setAttribute('aria-valuetext', text);
    };
    const isHumiditySliderHeld = trackSliderGrip(humiditySlider, () =>
      syncFromEntity(state.STATES?.[climateEntity.entity_id])
    );

    // Line icon names for the HVAC modes.
    function getModeIcon(mode) {
      const icons = {
        off: 'power',
        heat: 'flame',
        cool: 'snowflake',
        auto: 'refresh-cw',
        heat_cool: 'thermometer-sun',
        fan_only: 'fan',
        dry: 'droplet',
      };
      return icons[mode] || 'settings';
    }

    function formatModeLabel(mode) {
      const normalizedMode = String(mode ?? '').trim();
      if (!normalizedMode) return t('Mode');
      const knownLabel = CLIMATE_OPTION_LABELS[normalizedMode.toLowerCase()];
      if (knownLabel) return t(knownLabel);
      return titleCase(normalizedMode.replace(/[_-]+/g, ' '));
    }

    // A combined mode ("Heizen/Kühlen", "Chaud/Froid") is one word to the line breaker, and in a
    // narrow window it ran past both edges of its chip. A break after each slash lets it wrap the
    // way "Nur Ventilator" does; <wbr> leaves the text and the accessible name as they were.
    function setChipLabel(element, label) {
      label.split('/').forEach((part, index, parts) => {
        if (index > 0) element.append(document.createElement('wbr'));
        element.append(index < parts.length - 1 ? `${part}/` : part);
      });
    }

    if (modeButtonsContainer) {
      availableModes.forEach((mode) => {
        const modeValue = String(mode ?? '');
        const modeLabel = formatModeLabel(modeValue);
        const button = document.createElement('button');
        button.className = `climate-mode-btn ${modeValue === currentMode ? 'active' : ''}`.trim();
        button.dataset.mode = modeValue;
        button.title = modeLabel;
        button.setAttribute('aria-pressed', String(modeValue === currentMode));

        const icon = document.createElement('span');
        icon.className = 'climate-mode-icon';
        icon.appendChild(createLineIcon(getModeIcon(modeValue)));
        button.appendChild(icon);

        const label = document.createElement('span');
        label.className = 'climate-mode-label';
        setChipLabel(label, modeLabel);
        button.appendChild(label);

        modeButtonsContainer.appendChild(button);
      });
    }
    const modeButtons = modal.querySelectorAll('.climate-mode-btn');

    function createClimateOptionButtons(container, modes, currentValue, className) {
      if (!container) return;
      modes.forEach((mode) => {
        const modeValue = String(mode ?? '');
        const modeLabel = formatModeLabel(modeValue);
        const button = document.createElement('button');
        button.className = `${className} ${modeValue === currentValue ? 'active' : ''}`.trim();
        button.dataset.mode = modeValue;
        button.title = modeLabel;
        button.setAttribute('aria-pressed', String(modeValue === currentValue));
        setChipLabel(button, modeLabel);
        container.appendChild(button);
      });
    }

    createClimateOptionButtons(
      fanButtonsContainer,
      availableFanModes,
      currentFanMode,
      'climate-fan-mode-btn'
    );
    createClimateOptionButtons(
      presetButtonsContainer,
      availablePresetModes,
      currentPresetMode,
      'climate-preset-mode-btn'
    );
    createClimateOptionButtons(
      swingButtonsContainer,
      availableSwingModes,
      currentSwingMode,
      'climate-swing-mode-btn'
    );
    const swingModeButtons = modal.querySelectorAll('.climate-swing-mode-btn');
    const fanModeButtons = modal.querySelectorAll('.climate-fan-mode-btn');
    const presetModeButtons = modal.querySelectorAll('.climate-preset-mode-btn');
    // After the mode, fan-mode and preset buttons exist, so they are disabled too.
    showUnavailableDialogState(modal, climateEntity);
    // The readings and the mode that is on are what the dialog is opened for. Five modes take two
    // rows, and in the default window the second row (a heat pump's Heat/Cool and Fan only) began
    // under the fold, so the body scrolls just far enough to show it. Where that would scroll the
    // readings out of view too (a narrow window, larger text), the dialog opens at its top as
    // before. A dialog rebuilt in place keeps the scroll of the one it replaces.
    const activeMode = replaces ? null : modeButtonsContainer?.querySelector('.active');
    if (activeMode?.scrollIntoView) {
      const body = modal.querySelector('.modal-body');
      activeMode.scrollIntoView({ block: 'nearest' });
      const readings = modal.querySelector('.climate-temp-display')?.getBoundingClientRect();
      if (body && readings && readings.top < body.getBoundingClientRect().top) body.scrollTop = 0;
    }
    let confirmedTargetTemp = targetTemp;
    let confirmedMode = currentMode;
    let confirmedFanMode = currentFanMode;
    let confirmedPresetMode = currentPresetMode;
    let confirmedSwingMode = currentSwingMode;
    let confirmedHumidity = targetHumidity;
    let humidityDebounceTimer = null;
    let temperatureDebounceTimer = null;
    const temperatureCommands = trackDeviceCommands();
    const optionCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const setActiveClimateOption = (buttons, value) => {
      buttons.forEach((button) => {
        const isActive = button.getAttribute('data-mode') === value;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
      });
    };

    // Close handlers
    let isClosing = false;
    let unsubscribe = () => {};
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      unsubscribe();
      temperatureDebounceTimer?.cancel();
      humidityDebounceTimer?.cancel();
      rangeController?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    const controlSignature = (value, humidity) =>
      JSON.stringify([
        value.hvacModes,
        value.fanModes,
        value.presetModes,
        value.canSetHumidity,
        value.minHumidity,
        value.maxHumidity,
        value.canSetSwingMode ? value.swingModes : [],
        value.canSetTemperature,
        value.canSetRange,
        value.minTemp,
        value.maxTemp,
        value.temperatureStep,
        humidity != null,
      ]);
    // Follows Home Assistant through the entity's subscription, which also hears that it was
    // deleted and what a reconnect found, not only the changes a state event brings.
    const syncFromEntity = (latest, { connectionChanged = false } = {}) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, climateEntity);
      const next = getClimateControlCapabilities(nextEntity);
      const nextHumidity = nextEntity.attributes?.current_humidity;
      if (
        nextEntity.state !== 'unavailable' &&
        controlSignature(next, nextHumidity) !==
          controlSignature(capabilities, attributes.current_humidity)
      ) {
        const focused = modal.contains(document.activeElement) ? document.activeElement : null;
        // Mode, fan and preset chips share `data-mode`, so the group says which chip it was.
        const group = focused?.closest?.('[data-chip-group]')?.dataset.chipGroup;
        const nextFocusSelector = focused?.id
          ? `#${focused.id}`
          : focused?.dataset?.mode !== undefined && group
            ? `[data-chip-group="${group}"] [data-mode="${focused.dataset.mode}"]`
            : null;
        isClosing = true;
        temperatureDebounceTimer?.cancel();
        humidityDebounceTimer?.cancel();
        rangeController?.cancel();
        unsubscribe();
        entityDetailClosers.delete(closeModal);
        showClimateControls(nextEntity, { replaces: modal, focusSelector: nextFocusSelector });
        modal.remove();
      } else {
        if (connectionChanged) {
          confirmedMode = nextEntity.state;
          confirmedFanMode = String(nextEntity.attributes?.fan_mode || '');
          confirmedPresetMode = String(nextEntity.attributes?.preset_mode || '');
          confirmedSwingMode = String(nextEntity.attributes?.swing_mode || '');
        }
        rangeController?.sync({ low: next.targetLow, high: next.targetHigh });
        setActiveClimateOption(modeButtons, nextEntity.state);
        if (!optionCommands.pending) {
          setActiveClimateOption(fanModeButtons, String(nextEntity.attributes?.fan_mode || ''));
          setActiveClimateOption(swingModeButtons, String(nextEntity.attributes?.swing_mode || ''));
          if (humiditySlider && next.targetHumidity !== null && !humidityDebounceTimer) {
            confirmedHumidity = next.targetHumidity;
            if (!isHumiditySliderHeld()) {
              humiditySlider.value = String(next.targetHumidity);
              setHumidityReadout(next.targetHumidity);
            }
          }
          setActiveClimateOption(
            presetModeButtons,
            String(nextEntity.attributes?.preset_mode || '')
          );
        }
        if (currentTempValue) {
          currentTempValue.textContent =
            next.currentTemp === null ? '—' : formatMeasurement(next.currentTemp, tempUnit);
        }
        if (humidityValue && nextHumidity != null) {
          humidityValue.textContent = formatPercent(nextHumidity);
        }
        missedLiveUpdate = temperatureCommands.pending;
        if (slider && next.targetTemp !== null && !missedLiveUpdate && !temperatureDebounceTimer) {
          confirmedTargetTemp = next.targetTemp;
          if (!isSliderHeld()) {
            slider.value = String(next.targetTemp);
            setTargetReadout(next.targetTemp);
          }
        }
        showUnavailableDialogState(modal, nextEntity);
      }
    };
    unsubscribe = followDeviceDialog(modal, climateEntity, syncFromEntity, {
      cancelPending: () => {
        temperatureDebounceTimer?.cancel();
        humidityDebounceTimer?.cancel();
        temperatureDebounceTimer = humidityDebounceTimer = null;
        rangeController?.cancel();
      },
    });
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Temperature slider behavior with debounce
    if (slider) {
      slider.addEventListener('input', (e) => {
        const value = parseFloat(e.target.value);
        setTargetReadout(value);

        temperatureDebounceTimer?.cancel();
        temperatureDebounceTimer = queueControlChange(slider, 300, () => {
          temperatureDebounceTimer = null;
          const finish = temperatureCommands.begin();
          callServiceWithUiRollback(
            climateEntity,
            'climate',
            'set_temperature',
            {
              entity_id: climateEntity.entity_id,
              temperature: value,
            },
            () => {
              slider.value = String(confirmedTargetTemp);
              setTargetReadout(confirmedTargetTemp);
            }
          ).then(({ ok }) => {
            if (!finish()) return;
            if (ok) confirmedTargetTemp = value;
            // Apply a state Home Assistant pushed while this change was pending.
            if (missedLiveUpdate) syncFromEntity(state.STATES?.[climateEntity.entity_id]);
          });
        });
      });
    }

    if (humiditySlider) {
      humiditySlider.addEventListener('input', (e) => {
        const value = parseInt(e.target.value, 10);
        setHumidityReadout(value);
        humidityDebounceTimer?.cancel();
        humidityDebounceTimer = queueControlChange(humiditySlider, 300, () => {
          humidityDebounceTimer = null;
          const finish = optionCommands.begin();
          callServiceWithUiRollback(
            climateEntity,
            'climate',
            'set_humidity',
            { entity_id: climateEntity.entity_id, humidity: value },
            () => {
              humiditySlider.value = String(confirmedHumidity);
              setHumidityReadout(confirmedHumidity);
            }
          ).then(({ ok }) => {
            if (!finish()) return;
            if (ok) confirmedHumidity = value;
          });
        });
      });
    }

    swingModeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        setActiveClimateOption(swingModeButtons, mode);
        const finish = optionCommands.begin();
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_swing_mode',
          { entity_id: climateEntity.entity_id, swing_mode: mode },
          () => setActiveClimateOption(swingModeButtons, confirmedSwingMode)
        ).then(({ ok }) => {
          if (!finish()) return;
          if (ok) confirmedSwingMode = mode;
        });
      });
    });

    // Mode button handlers
    modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        temperatureDebounceTimer?.cancel();
        temperatureDebounceTimer = null;
        rangeController?.cancel();

        // Update UI immediately
        setActiveClimateOption(modeButtons, mode);

        // Call service
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_hvac_mode',
          {
            entity_id: climateEntity.entity_id,
            hvac_mode: mode,
          },
          () => setActiveClimateOption(modeButtons, confirmedMode)
        ).then(({ ok }) => {
          if (ok) confirmedMode = mode;
        });
      });
    });

    fanModeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        setActiveClimateOption(fanModeButtons, mode);
        const finish = optionCommands.begin();
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_fan_mode',
          {
            entity_id: climateEntity.entity_id,
            fan_mode: mode,
          },
          () => setActiveClimateOption(fanModeButtons, confirmedFanMode)
        ).then(({ ok }) => {
          if (!finish()) return;
          if (ok) confirmedFanMode = mode;
        });
      });
    });

    presetModeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        setActiveClimateOption(presetModeButtons, mode);
        const finish = optionCommands.begin();
        callServiceWithUiRollback(
          climateEntity,
          'climate',
          'set_preset_mode',
          {
            entity_id: climateEntity.entity_id,
            preset_mode: mode,
          },
          () => setActiveClimateOption(presetModeButtons, confirmedPresetMode)
        ).then(({ ok }) => {
          if (!finish()) return;
          if (ok) confirmedPresetMode = mode;
        });
      });
    });

    // Close on backdrop click
  } catch (error) {
    console.error('Error showing climate controls:', error);
  }
}

export {
  climateRangeControllers,
  climateRangeMarkup,
  bindClimateRangeControls,
  showClimateControls,
};
