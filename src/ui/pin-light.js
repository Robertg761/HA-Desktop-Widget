/** Bind brightness gestures and reconcile pending changes on light pins. */
import state from '../state.js';
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { entityIconMarkup, lineIconMarkup } from '../entity-icons.js';
import {
  desktopPinLightInteractionState,
  runEntityAction,
  getEntityCapabilities,
  shouldBlockInteraction,
  escapeHtmlAttribute,
  clearDesktopPinLightInteraction,
} from './entities.js';
import { DESKTOP_PIN_LIGHT_PRESETS, getDesktopPinLayoutProfile } from './pin-layout.js';
import { getDesktopPinCapabilitySignature } from './tile-options.js';
import {
  stopDesktopPinEvent,
  bindDesktopPinButton,
  setDesktopPinPowerButtonState,
} from './pin-interactions.js';
import { toggleEntity } from './commands.js';
import { markPresetButtons } from './dialogs.js';

function getLightBrightnessPercent(entity) {
  if (entity?.state !== 'on') {
    return 0;
  }
  const rawBrightness = Number(entity?.attributes?.brightness);
  if (!Number.isFinite(rawBrightness) || rawBrightness <= 0) {
    return 100;
  }
  return utils.brightnessToPercent(rawBrightness);
}

function getDesktopPinLightLayout() {
  return getDesktopPinLayoutProfile('light').layout;
}

function getDesktopPinLightInteraction(entityId) {
  if (!entityId) return null;
  return desktopPinLightInteractionState.get(entityId) || null;
}

function setDesktopPinLightInteraction(entityId, nextState = {}) {
  if (!entityId) return null;
  const current = desktopPinLightInteractionState.get(entityId) || {};
  const merged = { ...current, ...nextState };
  desktopPinLightInteractionState.set(entityId, merged);
  return merged;
}

function scheduleDesktopPinLightInteractionRelease(entityId, delayMs = 260) {
  if (!entityId) return;
  const current = desktopPinLightInteractionState.get(entityId);
  if (!current) return;
  if (current.releaseTimer) {
    clearTimeout(current.releaseTimer);
  }
  const releaseTimer = setTimeout(() => {
    clearDesktopPinLightInteraction(entityId);
  }, delayMs);
  desktopPinLightInteractionState.set(entityId, {
    ...current,
    active: false,
    releaseTimer,
  });
}

function applyDesktopPinLightVisualState(root, { isOn, brightnessPct }) {
  if (!root) return;

  const safePct = Math.max(0, Math.min(100, Math.round(Number(brightnessPct) || 0)));
  root.dataset.state = isOn ? 'on' : 'off';
  root.style.setProperty('--desktop-pin-light-level', String(safePct / 100));
  root.style.setProperty(
    '--desktop-pin-light-glow-opacity',
    isOn ? String((0.14 + (safePct / 100) * 0.28).toFixed(3)) : '0.06'
  );

  const meterValue = root.querySelector('.desktop-pin-light-meter-value');
  if (meterValue) {
    meterValue.textContent = formatPercent(safePct);
  }

  const brightnessFill = root.querySelector('.desktop-pin-light-brightness-fill');
  if (brightnessFill) {
    brightnessFill.style.width = `${safePct}%`;
  }

  // The brightness block prints the level, so the line under the name says only whether the lamp
  // is on. A lamp without brightness has no such line: its state fills the body instead.
  root
    .querySelectorAll('.desktop-pin-light-status, .desktop-pin-light-state-value')
    .forEach((element) => {
      element.textContent = isOn ? t('On') : t('Off');
    });

  const powerButton = root.querySelector('.desktop-pin-light-power');
  if (powerButton) setDesktopPinPowerButtonState(powerButton, isOn);

  const presets = root.querySelectorAll('.desktop-pin-light-preset');
  markPresetButtons(presets, safePct, 'brightness', { pin: true });

  const slider = root.querySelector('.desktop-pin-light-slider');
  if (slider && slider.value !== String(safePct)) {
    slider.value = String(safePct);
  }
  // A screen reader says what the slider reads, with its unit, not the bare number.
  slider?.setAttribute('aria-valuetext', formatPercent(safePct));
}

function updateExistingDesktopPinLightControl(root, entity) {
  if (!root || !entity?.entity_id || !root.classList.contains('desktop-pin-light-control')) {
    return false;
  }

  const interaction = getDesktopPinLightInteraction(entity.entity_id);
  const capabilitySignature = getDesktopPinCapabilitySignature(entity);
  if (root.dataset.capabilitySignature !== capabilitySignature) {
    root.replaceWith(createDesktopPinLightControlElement(entity));
    return true;
  }
  const layout = getDesktopPinLightLayout();
  const interactionBrightness = Number(interaction?.brightnessPct);
  const brightnessPct = Number.isFinite(interactionBrightness)
    ? Math.max(0, Math.min(100, Math.round(interactionBrightness)))
    : getLightBrightnessPercent(entity);
  const isOn = interaction?.active ? brightnessPct > 0 : entity.state === 'on' || brightnessPct > 0;

  root.dataset.layout = layout;
  root.dataset.entityId = entity.entity_id;

  const displayName = utils.getEntityDisplayName(entity);
  const name = root.querySelector('.desktop-pin-light-name');
  if (name) {
    name.textContent = displayName;
  }
  root.title = displayName;

  applyDesktopPinLightVisualState(root, { isOn, brightnessPct });
  return true;
}

function createDesktopPinLightControlElement(entity) {
  const div = document.createElement('div');
  const capabilities = getEntityCapabilities(entity);
  const layout = getDesktopPinLightLayout();
  const interaction = getDesktopPinLightInteraction(entity?.entity_id);
  const interactionBrightness = Number(interaction?.brightnessPct);
  const brightnessPct = Number.isFinite(interactionBrightness)
    ? Math.max(0, Math.min(100, Math.round(interactionBrightness)))
    : getLightBrightnessPercent(entity);
  const isOn = interaction?.active
    ? brightnessPct > 0
    : entity?.state === 'on' || brightnessPct > 0;
  const entityName = utils.getEntityDisplayName(entity);
  const displayName = utils.escapeHtml(entityName);

  div.className = 'control-item desktop-pin-control desktop-pin-light-control';
  div.dataset.desktopPin = 'true';
  div.dataset.entityId = entity.entity_id;
  div.dataset.layout = layout;
  div.dataset.canSetBrightness = capabilities.canSetBrightness ? 'true' : 'false';
  div.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);
  // The name wraps to two lines and is then cut, so the tooltip carries the whole of it.
  div.title = entityName;
  div.innerHTML = `
    <div class="desktop-pin-light-shell">
      <div class="desktop-pin-light-topline">
        <div class="desktop-pin-light-glyph">${entityIconMarkup(entity)}</div>
        <div class="desktop-pin-light-meta">
          <div class="desktop-pin-light-name">${displayName}</div>
          ${capabilities.canSetBrightness ? '<div class="desktop-pin-light-status"></div>' : ''}
        </div>
        <button class="desktop-pin-power desktop-pin-light-power" type="button">${lineIconMarkup('power')}</button>
      </div>
      ${
        capabilities.canSetBrightness
          ? `<div class="desktop-pin-light-brightness">
        <div class="desktop-pin-light-brightness-head">
          <div class="desktop-pin-light-brightness-copy">
            <div class="desktop-pin-light-brightness-label">${utils.escapeHtml(t('Brightness'))}</div>
            <div class="desktop-pin-light-meter-value">${formatPercent(brightnessPct)}</div>
          </div>
        </div>
        <div class="desktop-pin-panel-progress desktop-pin-light-brightness-track">
          <div class="desktop-pin-panel-progress-fill desktop-pin-light-brightness-fill"></div>
          <input class="desktop-pin-light-slider" type="range" min="0" max="100" step="1" value="${brightnessPct}" aria-label="${escapeHtmlAttribute(t('Light brightness'))}" />
        </div>
      </div>
      <div class="desktop-pin-light-presets">
        ${DESKTOP_PIN_LIGHT_PRESETS.map(
          (percent) =>
            `<button class="desktop-pin-light-preset" type="button" data-brightness="${percent}" aria-label="${escapeHtmlAttribute(t('{{percent}}% brightness', { percent }))}">${formatPercent(percent)}</button>`
        ).join('')}
      </div>`
          : `<div class="desktop-pin-panel-meter desktop-pin-light-state">
        <div class="desktop-pin-light-state-value"></div>
      </div>`
      }
    </div>
  `;

  applyDesktopPinLightVisualState(div, { isOn, brightnessPct });

  const stopEvent = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const slider = div.querySelector('.desktop-pin-light-slider');
  if (slider) {
    slider.addEventListener(
      'pointerdown',
      (event) => {
        event.stopPropagation();
        setDesktopPinLightInteraction(entity.entity_id, {
          active: true,
          brightnessPct: Number(slider.value),
        });
      },
      true
    );

    ['pointerdown', 'mousedown', 'click'].forEach((eventName) => {
      slider.addEventListener(
        eventName,
        (event) => {
          event.stopPropagation();
        },
        true
      );
    });

    slider.addEventListener('input', (event) => {
      event.stopPropagation();
      const nextPct = Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0)));
      setDesktopPinLightInteraction(entity.entity_id, {
        active: true,
        brightnessPct: nextPct,
      });
      applyDesktopPinLightVisualState(div, { isOn: nextPct > 0, brightnessPct: nextPct });
      runEntityAction(entity, 'brightness', nextPct);
    });

    ['change', 'pointerup', 'pointercancel'].forEach((eventName) => {
      slider.addEventListener(
        eventName,
        () => {
          scheduleDesktopPinLightInteractionRelease(entity.entity_id);
        },
        true
      );
    });
  }

  div.querySelectorAll('.desktop-pin-light-preset').forEach((button) => {
    ['pointerdown', 'mousedown'].forEach((eventName) => {
      button.addEventListener(eventName, stopEvent, true);
    });
    button.addEventListener(
      'click',
      (event) => {
        stopEvent(event);
        const nextPct = Number(button.dataset.brightness || 0);
        setDesktopPinLightInteraction(entity.entity_id, {
          active: false,
          brightnessPct: nextPct,
        });
        scheduleDesktopPinLightInteractionRelease(entity.entity_id);
        applyDesktopPinLightVisualState(div, { isOn: nextPct > 0, brightnessPct: nextPct });
        runEntityAction(entity, 'brightness', nextPct);
      },
      true
    );
  });

  bindDesktopPinButton(div.querySelector('.desktop-pin-light-power'), () => {
    toggleEntity(state.STATES?.[entity.entity_id] || entity);
  });

  div.addEventListener(
    'click',
    (event) => {
      if (typeof event.button === 'number' && event.button !== 0) return;
      if (shouldBlockInteraction(div)) {
        stopDesktopPinEvent(event, true);
        return;
      }

      const target = event.target;
      // A dimming click that lands a few pixels off the track must not switch the light off.
      if (
        target instanceof Element &&
        target.closest('.desktop-pin-light-brightness, .desktop-pin-light-presets')
      ) {
        return;
      }

      stopDesktopPinEvent(event, true);
      toggleEntity(state.STATES?.[entity.entity_id] || entity);
    },
    true
  );

  return div;
}

export { updateExistingDesktopPinLightControl, createDesktopPinLightControlElement };
