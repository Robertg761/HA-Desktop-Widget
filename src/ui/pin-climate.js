/** Render a climate pin and reconcile setpoints with live readings. */
import state from '../state.js';
import * as utils from '../utils.js';
import { formatNumber, isolateLtr, t } from '../i18n.js';
import { formatMeasurement, formatTemperature } from '../format.js';
import {
  getClimateControlCapabilities,
  runEntityAction,
  escapeHtmlAttribute,
  translateInContext,
} from './entities.js';
import { getDesktopPinCapabilitySignature } from './tile-options.js';
import {
  formatDesktopPinClimateModeLabel,
  formatDesktopPinClimateStatus,
  getDesktopPinClimateRenderProfile,
  createDesktopPinPanelRoot,
  syncDesktopPinPanelName,
  getDesktopPinPanelHeaderMarkup,
  createDesktopPinButtonMarkup,
  getOptionalFiniteControlNumber,
  getDesktopPinClimateValue,
} from './pin-layout.js';
import {
  setDesktopPinControlInteraction,
  scheduleDesktopPinControlInteractionRelease,
  bindDesktopPinButton,
  bindDesktopPinSlider,
} from './pin-interactions.js';
import {
  climateRangeControllers,
  climateRangeMarkup,
  bindClimateRangeControls,
} from './climate.js';

function applyDesktopPinClimateVisualState(root, climateValue) {
  if (!root || !climateValue) return;
  const { currentTemp, targetTemp, mode, unit } = climateValue;
  root.dataset.state = mode || 'off';
  const hasTargetRange =
    Number.isFinite(targetTemp) &&
    Number.isFinite(climateValue.minTemp) &&
    Number.isFinite(climateValue.maxTemp);
  root.style.setProperty(
    '--desktop-pin-progress',
    hasTargetRange
      ? String(
          Math.max(
            0,
            Math.min(
              1,
              (targetTemp - climateValue.minTemp) /
                Math.max(1, climateValue.maxTemp - climateValue.minTemp)
            )
          )
        )
      : '0'
  );

  const target = root.querySelector('.desktop-pin-climate-target-value');
  if (target) target.textContent = formatTemperature(targetTemp, unit);

  const current = root.querySelector('.desktop-pin-climate-current-value');
  if (current) current.textContent = formatTemperature(currentTemp, unit);

  const compactCurrent = root.querySelector('.desktop-pin-climate-inline-copy');
  if (compactCurrent) {
    compactCurrent.textContent =
      currentTemp == null
        ? t('No live room temperature')
        : t('Now {{temperature}}', {
            temperature: isolateLtr(formatTemperature(currentTemp, unit)),
          });
  }

  const headerKpi = root.querySelector('.desktop-pin-climate-kpi');
  if (headerKpi) {
    headerKpi.textContent = formatTemperature(targetTemp ?? currentTemp, unit);
  }

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) {
    status.textContent = formatDesktopPinClimateStatus(mode, root.dataset.compactStatus === 'true');
  }

  const slider = root.querySelector('.desktop-pin-climate-slider');
  if (slider && slider.value !== String(targetTemp)) {
    slider.value = String(targetTemp);
  }
  slider?.setAttribute('aria-valuetext', formatTemperature(targetTemp, unit));

  root.querySelectorAll('.desktop-pin-climate-mode').forEach((button) => {
    // Mode buttons carry their mode in data-action (see createDesktopPinButtonMarkup).
    const isActive = button.dataset.action === mode;
    button.dataset.active = isActive ? 'true' : 'false';
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
  if (climateValue.canSetRange) {
    climateRangeControllers
      .get(root)
      ?.sync({ low: climateValue.targetLow, high: climateValue.targetHigh });
  }
}

function createDesktopPinClimateControlElement(entity) {
  const renderProfile = getDesktopPinClimateRenderProfile(entity);
  const { climateValue } = renderProfile;
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-climate-control'], {
    domain: 'climate',
    state: climateValue.mode,
  });
  const climateStatus = formatDesktopPinClimateStatus(
    climateValue.mode,
    renderProfile.compactStatus
  );
  const currentSummary = utils.escapeHtml(
    climateValue.currentTemp == null
      ? t('No live room temperature')
      : t('Now {{temperature}}', {
          temperature: isolateLtr(formatTemperature(climateValue.currentTemp, climateValue.unit)),
        })
  );
  const currentTempText = utils.escapeHtml(
    formatTemperature(climateValue.currentTemp, climateValue.unit)
  );
  const targetTempText = utils.escapeHtml(
    formatTemperature(climateValue.targetTemp, climateValue.unit)
  );
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.compactStatus = renderProfile.compactStatus ? 'true' : 'false';
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: climateStatus,
        asideMarkup: renderProfile.showHeaderKpi
          ? `<div class="desktop-pin-panel-kpi desktop-pin-climate-kpi">${utils.escapeHtml(
              formatTemperature(
                climateValue.targetTemp ?? climateValue.currentTemp,
                climateValue.unit
              )
            )}</div>`
          : '',
      })}
      <div class="desktop-pin-panel-body">
        ${
          !renderProfile.showTargetBox
            ? ''
            : renderProfile.showCurrentStat
              ? `
          <div class="desktop-pin-climate-summary">
            <div class="desktop-pin-panel-stat">
              <span class="desktop-pin-panel-stat-label">${utils.escapeHtml(t('Current'))}</span>
              <span class="desktop-pin-climate-current-value">${currentTempText}</span>
            </div>
            <div class="desktop-pin-panel-stat desktop-pin-panel-stat-emphasis">
              <span class="desktop-pin-panel-stat-label">${utils.escapeHtml(t('Target'))}</span>
              <span class="desktop-pin-climate-target-value">${targetTempText}</span>
            </div>
          </div>
        `
              : `
          <div class="desktop-pin-panel-stat desktop-pin-panel-stat-emphasis desktop-pin-climate-target-stat">
            <span class="desktop-pin-panel-stat-label">${utils.escapeHtml(t('Target'))}</span>
            <span class="desktop-pin-climate-target-value">${targetTempText}</span>
          </div>
        `
        }
        ${renderProfile.showCompactCurrent ? `<div class="desktop-pin-panel-caption desktop-pin-climate-inline-copy">${currentSummary}</div>` : ''}
        ${
          climateValue.canSetTemperature
            ? `<div class="desktop-pin-panel-slider-row ${renderProfile.showSliderLabels ? '' : 'desktop-pin-panel-slider-row-solo'}">
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(translateInContext('Color temperature: Cool', 'Cool'))}</span>` : ''}
          <input class="desktop-pin-panel-slider desktop-pin-climate-slider" type="range" min="${climateValue.minTemp}" max="${climateValue.maxTemp}" step="${climateValue.targetTempStep}" value="${climateValue.targetTemp}" aria-label="${escapeHtmlAttribute(t('Target temperature'))}" />
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Warm'))}</span>` : ''}
        </div>`
            : ''
        }
        ${climateRangeMarkup(getClimateControlCapabilities(entity), { pin: true })}
        ${
          renderProfile.modesToShow.length
            ? `<div class="desktop-pin-panel-actions desktop-pin-climate-modes">
          ${renderProfile.modesToShow
            .map((mode) =>
              createDesktopPinButtonMarkup({
                className: 'desktop-pin-panel-button desktop-pin-climate-mode',
                label: formatDesktopPinClimateModeLabel(mode),
                ariaLabel: t('Set mode to {{mode}}', {
                  mode: formatDesktopPinClimateModeLabel(mode),
                }),
                action: mode,
                active: mode === climateValue.mode,
                pressed: mode === climateValue.mode,
                title: formatDesktopPinClimateModeLabel(mode),
              })
            )
            .join('')}
        </div>`
            : ''
        }
      </div>
    </div>
  `;

  bindClimateRangeControls(
    root,
    entity,
    getClimateControlCapabilities(entity),
    (range) => {
      const text = `${formatNumber(range.low)}–${formatMeasurement(range.high, climateValue.unit)}`;
      root
        .querySelectorAll('.desktop-pin-climate-target-value, .desktop-pin-climate-kpi')
        .forEach((element) => {
          element.textContent = text;
        });
    },
    climateValue.unit
  );
  applyDesktopPinClimateVisualState(root, climateValue);

  const liveEntity = () => state.STATES?.[entity.entity_id] || entity;
  const slider = root.querySelector('.desktop-pin-climate-slider');
  bindDesktopPinSlider(slider, {
    entityId: entity.entity_id,
    getImmediateValue: (input) =>
      getOptionalFiniteControlNumber(input?.value) ?? climateValue.targetTemp,
    applyVisualValue: (nextValue) => {
      applyDesktopPinClimateVisualState(root, {
        ...getDesktopPinClimateValue(liveEntity()),
        targetTemp: nextValue,
      });
    },
    queueValue: (nextValue) => {
      runEntityAction(entity, 'temperature', nextValue);
    },
  });

  root.querySelectorAll('.desktop-pin-climate-mode').forEach((button) => {
    button.dataset.mode = button.dataset.action;
    bindDesktopPinButton(button, () => {
      const mode = button.dataset.mode || button.textContent.trim();
      climateRangeControllers.get(root)?.cancel();
      setDesktopPinControlInteraction(entity.entity_id, { mode, active: false });
      applyDesktopPinClimateVisualState(root, { ...getDesktopPinClimateValue(liveEntity()), mode });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 700);
      runEntityAction(entity, 'hvac_mode', mode);
    });
  });

  return root;
}

function updateExistingDesktopPinClimateControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-climate-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinClimateRenderProfile(entity);
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity)
  ) {
    climateRangeControllers.get(root)?.cancel();
    root.replaceWith(createDesktopPinClimateControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.compactStatus = renderProfile.compactStatus ? 'true' : 'false';
  syncDesktopPinPanelName(root, entity);
  applyDesktopPinClimateVisualState(root, renderProfile.climateValue);
  return true;
}

export { createDesktopPinClimateControlElement, updateExistingDesktopPinClimateControl };
