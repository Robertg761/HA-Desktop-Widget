/** Render the fan pin and reconcile speed adjustments with live state. */
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { entityIconMarkup, lineIconMarkup } from '../entity-icons.js';
import {
  runEntityAction,
  getEntityCapabilities,
  escapeHtmlAttribute,
  getDesktopPinControlInteraction,
} from './entities.js';
import { getDesktopPinCapabilitySignature } from './tile-options.js';
import {
  getDesktopPinFanRenderProfile,
  createDesktopPinPanelRoot,
  syncDesktopPinPanelName,
  getDesktopPinPanelHeaderMarkup,
  desktopPinButtonLabelMarkup,
} from './pin-layout.js';
import {
  setDesktopPinControlInteraction,
  scheduleDesktopPinControlInteractionRelease,
  bindDesktopPinButton,
  bindDesktopPinSlider,
  setDesktopPinPowerButtonState,
} from './pin-interactions.js';
import { markPresetButtons } from './dialogs.js';

function getDesktopPinFanValue(entity) {
  const capabilities = getEntityCapabilities(entity);
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const interactionValue = Number(interaction?.value);
  const rawPercent = Number(entity?.attributes?.percentage);
  const percentage = Number.isFinite(interactionValue)
    ? Math.max(0, Math.min(100, Math.round(interactionValue)))
    : Number.isFinite(rawPercent)
      ? Math.max(0, Math.min(100, Math.round(rawPercent)))
      : 0;
  // Some fans remember their last speed while off. Only a live slider preview overrides power.
  const isOn = interaction?.active ? percentage > 0 : entity?.state === 'on';
  return {
    percentage: isOn ? percentage : 0,
    isOn,
    canSetPercentage: !!capabilities.canSetPercentage,
  };
}

// The meter prints the speed, so the line under the name says only whether the fan runs, as the
// lamp pin's does. A fan running at a speed Home Assistant does not report (a preset mode leaves
// the percentage empty) is on at no known level: its meter says On, and no speed chip is marked,
// where it read "0%" and marked Off. The line under the name is empty then, as a switch pin's is,
// or the pin said On twice.
function getDesktopPinFanCopy({ percentage, isOn }, { canSetPercentage, compact }) {
  const level = !isOn ? 0 : canSetPercentage && percentage > 0 ? percentage : null;
  return {
    level,
    meterText: level > 0 ? formatPercent(level) : isOn ? t('On') : t('Off'),
    statusText: level === null ? '' : isOn ? t('On') : compact ? t('Ready') : t('Ready to start'),
  };
}

function applyDesktopPinFanVisualState(root, fanValue) {
  if (!root || !fanValue) return;
  const { percentage, isOn } = fanValue;
  const denseVariant = root.dataset.denseVariant || 'standard';
  const copy = getDesktopPinFanCopy(fanValue, {
    canSetPercentage: root.dataset.canSetPercentage === 'true',
    compact: denseVariant === 'tight' || denseVariant === 'micro',
  });
  root.dataset.state = isOn ? 'on' : 'off';
  root.style.setProperty(
    '--desktop-pin-progress',
    String(Math.max(0, Math.min(1, percentage / 100)))
  );

  const meterKpi = root.querySelector('.desktop-pin-fan-value');
  if (meterKpi) meterKpi.textContent = copy.meterText;

  const spinner = root.querySelector('.desktop-pin-fan-glyph');
  if (spinner) spinner.dataset.active = isOn ? 'true' : 'false';

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) {
    status.textContent = copy.statusText;
    status.hidden = !copy.statusText;
  }

  const slider = root.querySelector('.desktop-pin-fan-slider');
  if (slider && slider.value !== String(percentage)) {
    slider.value = String(percentage);
  }
  slider?.setAttribute('aria-valuetext', formatPercent(percentage));

  const power = root.querySelector('.desktop-pin-fan-power');
  if (power) setDesktopPinPowerButtonState(power, isOn);

  const presets = root.querySelectorAll('.desktop-pin-fan-preset');
  markPresetButtons(presets, copy.level ?? NaN, 'speed', { pin: true });
}

function createDesktopPinFanControlElement(entity) {
  const fanValue = getDesktopPinFanValue(entity);
  const capabilities = getEntityCapabilities(entity);
  const renderProfile = getDesktopPinFanRenderProfile();
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-fan-control'], {
    domain: 'fan',
    state: fanValue.isOn ? 'on' : 'off',
  });
  const copy = getDesktopPinFanCopy(fanValue, {
    canSetPercentage: !!capabilities.canSetPercentage,
    compact: renderProfile.isDenseTight || renderProfile.isDenseMicro,
  });
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.canSetPercentage = capabilities.canSetPercentage ? 'true' : 'false';
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: copy.statusText,
        keepStatus: true,
        asideMarkup: `
          <div class="desktop-pin-panel-aside">
            <button class="desktop-pin-power desktop-pin-fan-power" type="button">${lineIconMarkup('power')}</button>
          </div>
        `,
      })}
      <div class="desktop-pin-panel-body">
        <div class="desktop-pin-panel-meter">
          <div class="desktop-pin-fan-glyph" data-active="${fanValue.isOn ? 'true' : 'false'}">${entityIconMarkup(entity)}</div>
          <div class="desktop-pin-panel-kpi desktop-pin-fan-value">${utils.escapeHtml(copy.meterText)}</div>
        </div>
        ${
          capabilities.canSetPercentage
            ? `<div class="desktop-pin-panel-slider-row ${renderProfile.showSliderLabels ? '' : 'desktop-pin-panel-slider-row-solo'}">
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Still'))}</span>` : ''}
          <input class="desktop-pin-panel-slider desktop-pin-fan-slider" type="range" min="0" max="100" step="1" value="${fanValue.percentage}" aria-label="${escapeHtmlAttribute(t('Fan speed'))}" />
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Fast'))}</span>` : ''}
        </div>
        <div class="desktop-pin-panel-actions">
          ${renderProfile.presets
            .map(
              ({ value, label }) => `
            <button class="desktop-pin-panel-button desktop-pin-panel-chip desktop-pin-fan-preset" type="button" data-speed="${value}">${desktopPinButtonLabelMarkup(t(label))}</button>
          `
            )
            .join('')}
        </div>`
            : ''
        }
      </div>
    </div>
  `;

  applyDesktopPinFanVisualState(root, fanValue);

  bindDesktopPinButton(root.querySelector('.desktop-pin-fan-power'), () => {
    runEntityAction(entity, 'toggle');
  });

  bindDesktopPinSlider(root.querySelector('.desktop-pin-fan-slider'), {
    entityId: entity.entity_id,
    getImmediateValue: (input) => Math.max(0, Math.min(100, Math.round(Number(input?.value) || 0))),
    applyVisualValue: (nextValue) => {
      applyDesktopPinFanVisualState(root, { percentage: nextValue, isOn: nextValue > 0 });
    },
    queueValue: (nextValue) => {
      runEntityAction(entity, 'percentage', nextValue);
    },
  });

  root.querySelectorAll('.desktop-pin-fan-preset').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const nextValue = Number(button.dataset.speed || 0);
      setDesktopPinControlInteraction(entity.entity_id, { value: nextValue, active: false });
      applyDesktopPinFanVisualState(root, { percentage: nextValue, isOn: nextValue > 0 });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 280);
      runEntityAction(entity, 'percentage', nextValue);
    });
  });

  return root;
}

function updateExistingDesktopPinFanControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-fan-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinFanRenderProfile();
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity)
  ) {
    root.replaceWith(createDesktopPinFanControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  syncDesktopPinPanelName(root, entity);
  applyDesktopPinFanVisualState(root, getDesktopPinFanValue(entity));
  return true;
}

export { createDesktopPinFanControlElement, updateExistingDesktopPinFanControl };
