/** Bind brightness, colour and temperature controls in the light dialog. */
import state from '../state.js';
import * as utils from '../utils.js';
import { hasLiveState } from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { hexToRgb } from '../color-math.js';
import { t } from '../i18n.js';
import { formatKelvin, formatPercent } from '../format.js';
import { applyCloseButtonIcons } from '../icons.js';
import { lineIconMarkup, setLineIconContent } from '../entity-icons.js';
import { attachOpenInHomeAssistantHeaderButton } from '../ha-open-link.js';
import {
  LIGHT_COLOR_PRESETS,
  getLightColorTempRange,
  getInitialLightColorTempKelvin,
  supportsLightColor,
  supportsLightColorTemp,
} from './light-values.js';
import {
  describeEntity,
  getEntityDomain,
  runEntityAction,
  getEntityCapabilities,
  callServiceWithUiRollback,
  entityDetailClosers,
  escapeHtmlAttribute,
  translateInContext,
} from './entities.js';
import {
  startOnHeading,
  activateAccessibleDialogModal,
  followDeviceDialog,
  showUnavailableDialogState,
  getDialogEntity,
  getDialogFocusSelector,
  trackDeviceCommands,
  trackSliderGrip,
  markPresetButtons,
  queueControlChange,
} from './dialogs.js';
import { clampRange } from './media-time.js';
import { attachEntityTimelineHeaderButton } from './timeline.js';

function rgbToHex(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return '#FFFFFF';
  const channels = rgb
    .slice(0, 3)
    .map((channel) => clampRange(Math.round(Number(channel) || 0), 0, 255));
  return `#${channels
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

// Follow every light the group declares, including ones missing from a partial snapshot.
function getLightGroupMemberIds(light) {
  const members = light.attributes?.entity_id;
  return Array.isArray(members)
    ? [
        ...new Set(
          members.filter(
            (id) =>
              typeof id === 'string' && id !== light.entity_id && getEntityDomain(id) === 'light'
          )
        ),
      ]
    : [];
}

function showBrightnessSlider(light, { replaces = null, focusSelector = null } = {}) {
  try {
    const name = utils.escapeHtml(utils.getEntityDisplayName(light));
    const currentBrightness =
      light.state === 'on' ? utils.brightnessToPercent(light.attributes.brightness) : 0;
    const canSetBrightness = getEntityCapabilities(light).canSetBrightness;
    // What the controls were built from; a different set (the light came back from unavailable,
    // an integration reported its colour modes late) rebuilds the dialog.
    const getLightSignature = (entity) => {
      const capabilities = getEntityCapabilities(entity);
      const attributes = entity.attributes || {};
      return JSON.stringify([
        capabilities.canSetBrightness,
        supportsLightColorTemp(attributes) && getLightColorTempRange(attributes),
        supportsLightColor(attributes),
        capabilities.canSetEffect && attributes.effect_list,
        getLightGroupMemberIds(entity),
      ]);
    };
    const openedSignature = getLightSignature(light);
    const lightAttributes = light.attributes || {};
    const showColorTempControl = supportsLightColorTemp(lightAttributes);
    const showColorControl = supportsLightColor(lightAttributes);
    const colorTempRange = getLightColorTempRange(lightAttributes);
    // A light in RGB mode has no colour temperature; the slider says so instead of showing the
    // range's middle as if it were a reading.
    const reportedColorTemp = getInitialLightColorTempKelvin(lightAttributes, colorTempRange);
    const midpointColorTemp = Math.round((colorTempRange.min + colorTempRange.max) / 2);
    const currentColorTemp = reportedColorTemp ?? midpointColorTemp;
    const currentColorHex = rgbToHex(lightAttributes.rgb_color);
    const colorTempMarkup = showColorTempControl
      ? `
            <div class="brightness-color-temp">
              <div class="brightness-control-heading">
                <span>${utils.escapeHtml(t('Color temperature'))}</span>
                <span id="light-color-temp-value">${reportedColorTemp === null ? '—' : formatKelvin(reportedColorTemp)}</span>
              </div>
              <input
                type="range"
                min="${colorTempRange.min}"
                max="${colorTempRange.max}"
                step="50"
                value="${currentColorTemp}"
                id="light-color-temp-slider"
                class="light-color-temp-slider${reportedColorTemp === null ? ' is-unset' : ''}"
                aria-label="${escapeHtmlAttribute(t('Color temperature'))}"
                ${reportedColorTemp === null ? '' : `aria-valuetext="${escapeHtmlAttribute(formatKelvin(reportedColorTemp))}"`}
              />
              <div class="brightness-slider-labels">
                <span>${utils.escapeHtml(translateInContext('Color temperature: Warm', 'Warm'))}</span>
                <span>${utils.escapeHtml(translateInContext('Color temperature: Cool', 'Cool'))}</span>
              </div>
            </div>
        `
      : '';
    const colorControlMarkup = showColorControl
      ? `
            <div class="brightness-color-picker">
              <div class="brightness-control-heading">
                <span>${utils.escapeHtml(t('Color'))}</span>
              </div>
              <div class="brightness-color-row">
                <input
                  type="color"
                  value="${escapeHtmlAttribute(currentColorHex)}"
                  id="light-color-picker"
                  class="light-color-picker"
                  aria-label="${escapeHtmlAttribute(t('Light color'))}"
                />
                <div class="light-color-swatches">
                  ${LIGHT_COLOR_PRESETS.map(
                    ({ hex, name }) => `
                    <button
                      class="light-color-swatch"
                      type="button"
                      data-color="${escapeHtmlAttribute(hex)}"
                      style="--swatch-color: ${escapeHtmlAttribute(hex)}"
                      title="${escapeHtmlAttribute(t(name))}"
                      aria-label="${escapeHtmlAttribute(t('Set light color {{color}}', { color: t(name) }))}"
                      aria-pressed="${hex.toLowerCase() === currentColorHex.toLowerCase() ? 'true' : 'false'}"
                    ></button>
                  `
                  ).join('')}
                </div>
              </div>
            </div>
        `
      : '';

    const effectList = Array.isArray(lightAttributes.effect_list)
      ? lightAttributes.effect_list.filter((item) => typeof item === 'string' && item.trim())
      : [];
    const currentEffect = typeof lightAttributes.effect === 'string' ? lightAttributes.effect : '';
    // The light's own list says how to end an effect ("None", "off", "Solid"), so no entry is added
    // for that. The empty one only shows while no effect of the list is running, and is not offered.
    const effectControlMarkup = describeEntity(light).capabilities.canSetEffect
      ? `
            <div class="light-effect-control">
              <div class="brightness-control-heading">
                <label for="light-effect-select">${utils.escapeHtml(t('Effect'))}</label>
              </div>
              <select id="light-effect-select" class="form-control">
                <option value="" disabled hidden ${effectList.includes(currentEffect) ? '' : 'selected'}>${utils.escapeHtml(t('None'))}</option>
                ${effectList
                  .map(
                    (effect) =>
                      `<option value="${escapeHtmlAttribute(effect)}" ${effect === currentEffect ? 'selected' : ''}>${utils.escapeHtml(effect)}</option>`
                  )
                  .join('')}
              </select>
            </div>
        `
      : '';

    const groupMemberIds = getLightGroupMemberIds(light);
    const groupMembersMarkup = groupMemberIds.length
      ? `
            <details class="light-group-members" id="light-group-members">
              <summary></summary>
              <ul class="light-group-list">
                ${groupMemberIds
                  .map(
                    (id, index) => `
                <li class="light-group-member" data-entity-id="${escapeHtmlAttribute(id)}">
                  <span class="light-group-name" id="light-group-name-${index}"></span>
                  <input type="range" min="0" max="100" class="brightness-slider light-group-slider" aria-labelledby="light-group-name-${index}" hidden />
                  <button type="button" class="btn btn-secondary btn-sm light-group-toggle" aria-labelledby="light-group-name-${index}"></button>
                </li>`
                  )
                  .join('')}
              </ul>
            </details>
        `
      : '';

    const modal = document.createElement('div');
    modal.className = 'modal brightness-modal';
    modal.innerHTML = `
      <div class="modal-content brightness-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="brightness-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="brightness-content">
            <div class="brightness-icon-wrapper">
              <div class="brightness-icon" id="brightness-icon">${lineIconMarkup('lightbulb')}</div>
            </div>
            <div class="brightness-value-large" id="brightness-value-large">${canSetBrightness ? formatPercent(currentBrightness) : utils.escapeHtml(t(light.state === 'on' ? 'On' : 'Off'))}</div>
            <div class="brightness-label">${utils.escapeHtml(t(canSetBrightness ? 'Brightness' : 'State'))}</div>
            ${
              canSetBrightness
                ? `<div class="brightness-slider-wrapper">
              <input
                type="range"
                min="0"
                max="100"
                value="${currentBrightness}"
                id="brightness-slider"
                class="brightness-slider"
                aria-label="${escapeHtmlAttribute(t('Brightness'))}"
                aria-valuetext="${escapeHtmlAttribute(formatPercent(currentBrightness))}"
              />
            </div>
            <div class="brightness-presets">
              ${[25, 50, 75, 100]
                .map(
                  (preset) =>
                    `<button class="brightness-preset-btn" data-preset="${preset}">${utils.escapeHtml(formatPercent(preset))}</button>`
                )
                .join('')}
            </div>
            `
                : ''
            }
            ${colorTempMarkup}
            ${colorControlMarkup}
            ${effectControlMarkup}
            ${groupMembersMarkup}
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="brightness-cancel">${utils.escapeHtml(t('Close'))}</button>
          <button class="btn btn-primary" id="turn-off-btn">${utils.escapeHtml(t('Turn off'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, light);
    attachOpenInHomeAssistantHeaderButton(modal, light);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'brightness-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: light.entity_id,
    });

    const slider = modal.querySelector('#brightness-slider');
    const valueLarge = modal.querySelector('#brightness-value-large');
    const icon = modal.querySelector('#brightness-icon');
    const closeBtn = modal.querySelector('#brightness-close');
    const cancelBtn = modal.querySelector('#brightness-cancel');
    const turnOffBtn = modal.querySelector('#turn-off-btn');
    const presetButtons = modal.querySelectorAll('.brightness-preset-btn');
    const colorTempSlider = modal.querySelector('#light-color-temp-slider');
    const colorTempValue = modal.querySelector('#light-color-temp-value');
    const colorPicker = modal.querySelector('#light-color-picker');
    const colorSwatches = modal.querySelectorAll('.light-color-swatch');
    const effectSelect = modal.querySelector('#light-effect-select');
    const memberList = modal.querySelector('.light-group-list');
    const memberRows = [...modal.querySelectorAll('.light-group-member')];
    // Draws each member as Home Assistant last reported it, leaving a slider alone while it is held.
    const renderGroupMembers = () => {
      if (!memberList) return;
      let count = 0;
      memberRows.forEach((row) => {
        const member = state.STATES?.[row.dataset.entityId];
        const nameEl = row.querySelector('.light-group-name');
        const memberSlider = row.querySelector('.light-group-slider');
        const toggle = row.querySelector('.light-group-toggle');
        if (!member) {
          row.remove();
          return;
        }
        if (!row.parentElement) memberList.insertBefore(row, memberList.children[count] || null);
        count += 1;
        const description = describeEntity(member);
        const isOn = member.state === 'on';
        nameEl.textContent = utils.getEntityDisplayName(member);
        toggle.textContent = isOn ? t('On') : t('Off');
        toggle.setAttribute('aria-pressed', String(isOn));
        const enabled =
          description.available &&
          hasLiveState(member.entity_id) &&
          hasLiveState(light.entity_id) &&
          !modal.classList.contains('entity-unavailable');
        toggle.disabled = !enabled;
        memberSlider.hidden = !description.capabilities.canSetBrightness;
        memberSlider.disabled = !enabled || memberSlider.hidden;
        if (document.activeElement !== memberSlider) {
          const percent = isOn ? utils.brightnessToPercent(member.attributes?.brightness) : 0;
          memberSlider.value = String(percent);
          memberSlider.setAttribute('aria-valuetext', formatPercent(percent));
        }
      });
      memberList.parentElement.hidden = count === 0;
      memberList.previousElementSibling.textContent = t('Group members ({{count}})', { count });
    };
    memberRows.forEach((row) => {
      const id = row.dataset.entityId;
      row.querySelector('.light-group-toggle').addEventListener('click', () => {
        const member = state.STATES?.[id];
        if (member) void runEntityAction(member, 'toggle');
      });
      const memberSlider = row.querySelector('.light-group-slider');
      memberSlider.addEventListener('input', () => {
        const member = state.STATES?.[id];
        memberSlider.setAttribute('aria-valuetext', formatPercent(Number(memberSlider.value)));
        if (member && !memberSlider.disabled)
          void runEntityAction(member, 'brightness', Number(memberSlider.value));
      });
    });
    renderGroupMembers();
    // The big number is also what a screen reader says for the slider: "80%", not "80".
    const setReadout = (text) => {
      if (valueLarge) valueLarge.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const showColorTemp = (kelvin) => {
      if (colorTempValue) colorTempValue.textContent = kelvin === null ? '—' : formatKelvin(kelvin);
      if (kelvin === null) colorTempSlider?.removeAttribute('aria-valuetext');
      else colorTempSlider?.setAttribute('aria-valuetext', formatKelvin(kelvin));
    };
    const catchUp = () => syncFromEntity(state.STATES?.[light.entity_id]);
    const isSliderHeld = trackSliderGrip(slider, catchUp);
    const isColorTempHeld = trackSliderGrip(colorTempSlider, catchUp);

    // Track current light state
    let lightIsOn = light.state === 'on';
    let confirmedLightIsOn = lightIsOn;
    let confirmedBrightness = currentBrightness;
    // Null while the light reports none: nothing to roll back to or to write back.
    let confirmedColorTemp = reportedColorTemp;
    let confirmedColorHex = currentColorHex;
    // Shown optimistically by Turn On, which lets the light restore its own last brightness.
    let lastOnBrightness = currentBrightness;
    let brightnessDebounceTimer = null;
    let colorTempDebounceTimer = null;
    let colorDebounceTimer = null;
    let lightCommandRevision = 0;
    const lightCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const cancelPendingLightCommands = () => {
      brightnessDebounceTimer?.cancel();
      colorTempDebounceTimer?.cancel();
      colorDebounceTimer?.cancel();
      brightnessDebounceTimer = colorTempDebounceTimer = colorDebounceTimer = null;
      lightCommandRevision += 1;
    };
    const callLightService = (service, data, rollback) => {
      const revision = ++lightCommandRevision;
      const finish = lightCommands.begin();
      return callServiceWithUiRollback(light, 'light', service, data, () => {
        if (revision === lightCommandRevision) rollback?.();
      }).then((result) => {
        if (!finish()) return result;
        // Apply a state Home Assistant pushed while this command was pending, after its handler.
        if (missedLiveUpdate) setTimeout(() => syncFromEntity(state.STATES?.[light.entity_id]));
        return { ...result, ok: result.ok && revision === lightCommandRevision };
      });
    };
    const hasPendingLightCommand = () =>
      !!(brightnessDebounceTimer || colorTempDebounceTimer || colorDebounceTimer) ||
      lightCommands.pending;

    // Update turn off/on button text
    const updateTurnButton = () => {
      if (!canSetBrightness && valueLarge) valueLarge.textContent = lightIsOn ? t('On') : t('Off');
      if (turnOffBtn) {
        turnOffBtn.textContent = lightIsOn ? t('Turn off') : t('Turn on');
      }
    };
    updateTurnButton();
    // After updateTurnButton, which would otherwise write "Off" over "Unavailable".
    showUnavailableDialogState(modal, light);

    // Close handlers
    let isClosing = false;
    let unsubscribe = () => {};
    const closeModal = () => {
      if (isClosing) return;
      isClosing = true;
      entityDetailClosers.delete(closeModal);
      unsubscribe();
      brightnessDebounceTimer?.cancel();
      colorTempDebounceTimer?.cancel();
      colorDebounceTimer?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Update icon and accent based on brightness
    // One bulb whose glow follows the level (see .brightness-icon in styles.css); off swaps in
    // the struck-through bulb.
    const updateIconAndAccent = (value) => {
      markPresetButtons(presetButtons, value, 'preset');
      if (!icon) return;
      const iconName = value === 0 ? 'lightbulb-off' : 'lightbulb';
      if (icon.firstElementChild?.dataset.icon !== iconName) setLineIconContent(icon, iconName);
      if (value === 0) icon.className = 'brightness-icon brightness-off';
      else if (value <= 25) icon.className = 'brightness-icon brightness-low';
      else if (value <= 50) icon.className = 'brightness-icon brightness-mid';
      else if (value <= 75) icon.className = 'brightness-icon brightness-high';
      else icon.className = 'brightness-icon brightness-max';
    };

    // Slider behavior with debounce
    if (slider) {
      const applyValue = (value) => {
        setReadout(formatPercent(value));
        updateIconAndAccent(value);
        if (value > 0) lastOnBrightness = value;
        brightnessDebounceTimer?.cancel();
        brightnessDebounceTimer = queueControlChange(slider, 120, () => {
          brightnessDebounceTimer = null;
          const brightness = Math.round((value / 100) * 255);
          const nextIsOn = brightness > 0;
          const service = nextIsOn ? 'turn_on' : 'turn_off';
          const serviceData = nextIsOn
            ? { entity_id: light.entity_id, brightness }
            : { entity_id: light.entity_id };
          callLightService(service, serviceData, () => {
            lightIsOn = confirmedLightIsOn;
            slider.value = String(confirmedBrightness);
            setReadout(formatPercent(confirmedBrightness));
            updateIconAndAccent(confirmedBrightness);
            updateTurnButton();
          }).then(({ ok }) => {
            if (!ok) return;
            confirmedBrightness = value;
            confirmedLightIsOn = nextIsOn;
            lightIsOn = nextIsOn;
            updateTurnButton();
          });
        });
      };
      slider.addEventListener('input', (e) => {
        const value = parseInt(e.target.value, 10) || 0;
        applyValue(value);
      });
      // Initialize icon/accent
      updateIconAndAccent(currentBrightness);
    }

    // Presets
    presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = parseInt(btn.getAttribute('data-preset'), 10) || 0;
        const sliderEl = modal.querySelector('#brightness-slider');
        if (sliderEl) {
          sliderEl.value = String(preset);
          sliderEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    });

    if (colorTempSlider) {
      colorTempSlider.addEventListener('input', (e) => {
        const kelvin = clampRange(
          Math.round(Number(e.target.value)),
          colorTempRange.min,
          colorTempRange.max
        );
        showColorTemp(kelvin);
        colorTempSlider.classList.remove('is-unset');
        colorTempDebounceTimer?.cancel();
        colorTempDebounceTimer = queueControlChange(colorTempSlider, 150, () => {
          colorTempDebounceTimer = null;
          lightIsOn = true;
          updateTurnButton();
          callLightService(
            'turn_on',
            {
              entity_id: light.entity_id,
              color_temp_kelvin: kelvin,
            },
            () => {
              lightIsOn = confirmedLightIsOn;
              colorTempSlider.value = String(confirmedColorTemp ?? midpointColorTemp);
              showColorTemp(confirmedColorTemp);
              colorTempSlider.classList.toggle('is-unset', confirmedColorTemp === null);
              updateTurnButton();
            }
          ).then(({ ok }) => {
            if (!ok) return;
            confirmedColorTemp = kelvin;
            confirmedLightIsOn = true;
          });
        });
      });
    }

    const applyColor = (hexColor) => {
      const rgb = hexToRgb(hexColor);
      if (!rgb) return;
      if (colorPicker) colorPicker.value = rgbToHex([rgb.r, rgb.g, rgb.b]);
      colorDebounceTimer?.cancel();
      colorDebounceTimer = queueControlChange(colorPicker, 150, () => {
        colorDebounceTimer = null;
        lightIsOn = true;
        updateTurnButton();
        callLightService(
          'turn_on',
          {
            entity_id: light.entity_id,
            rgb_color: [rgb.r, rgb.g, rgb.b],
          },
          () => {
            lightIsOn = confirmedLightIsOn;
            if (colorPicker) colorPicker.value = confirmedColorHex;
            markSwatches(confirmedColorHex);
            updateTurnButton();
          }
        ).then(({ ok }) => {
          if (!ok) return;
          confirmedColorHex = rgbToHex([rgb.r, rgb.g, rgb.b]);
          confirmedLightIsOn = true;
        });
      });
    };

    if (colorPicker) {
      colorPicker.addEventListener('input', (e) => {
        applyColor(e.target.value);
        markSwatches(e.target.value);
      });
    }

    // The swatch that matches the colour now chosen is marked, so a row of colours shows where it is.
    const markSwatches = (hexColor) => {
      colorSwatches.forEach((btn) => {
        const selected = btn.dataset.color.toLowerCase() === String(hexColor).toLowerCase();
        btn.classList.toggle('active', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
    };
    markSwatches(currentColorHex);

    colorSwatches.forEach((btn) => {
      btn.addEventListener('click', () => {
        applyColor(btn.getAttribute('data-color'));
        markSwatches(btn.dataset.color);
      });
    });

    // Turn off/on button
    if (turnOffBtn) {
      turnOffBtn.onclick = () => {
        cancelPendingLightCommands();
        const previousLightIsOn = confirmedLightIsOn;
        const previousBrightness = confirmedBrightness;
        if (lightIsOn) {
          lightIsOn = false;
          if (slider) slider.value = '0';
          setReadout(formatPercent(0));
          updateIconAndAccent(0);
          callLightService('turn_off', { entity_id: light.entity_id }, () => {
            lightIsOn = previousLightIsOn;
            if (slider) slider.value = String(previousBrightness);
            setReadout(formatPercent(previousBrightness));
            updateIconAndAccent(previousBrightness);
            updateTurnButton();
          }).then(({ ok }) => {
            if (!ok) return;
            confirmedLightIsOn = false;
            confirmedBrightness = 0;
          });
        } else {
          // Like Home Assistant's own toggle, send no brightness so the light restores its
          // last level; show the last level seen here until the live state confirms it.
          lightIsOn = true;
          const targetValue = lastOnBrightness > 0 ? lastOnBrightness : 100;
          if (slider) slider.value = String(targetValue);
          setReadout(formatPercent(targetValue));
          updateIconAndAccent(targetValue);
          callLightService('turn_on', { entity_id: light.entity_id }, () => {
            lightIsOn = previousLightIsOn;
            if (slider) slider.value = String(previousBrightness);
            setReadout(formatPercent(previousBrightness));
            updateIconAndAccent(previousBrightness);
            updateTurnButton();
          }).then(({ ok }) => {
            if (!ok) return;
            confirmedLightIsOn = true;
            confirmedBrightness = targetValue;
          });
        }
        updateTurnButton();
      };
    }

    // Follow Home Assistant while open (e.g. an external turn-off), but never under a pending
    // command or a focused control.
    const syncFromEntity = (latest, { connectionChanged = false } = {}) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, light);
      if (nextEntity.state !== 'unavailable' && getLightSignature(nextEntity) !== openedSignature) {
        // The controls were decided when the dialog opened, so rebuild it in place, keeping focus.
        isClosing = true;
        cancelPendingLightCommands();
        entityDetailClosers.delete(closeModal);
        unsubscribe();
        showBrightnessSlider(nextEntity, {
          replaces: modal,
          focusSelector: getDialogFocusSelector(modal),
        });
        modal.remove();
        return;
      }
      syncLightControls(nextEntity, connectionChanged);
      // After the values and turn button, which would otherwise write over "Unavailable".
      showUnavailableDialogState(modal, nextEntity);
      renderGroupMembers();
    };
    const syncLightControls = (nextEntity, connectionChanged) => {
      // Only a state pushed while a command is in flight can reflect it; replay that one later.
      missedLiveUpdate = lightCommands.pending;
      if (hasPendingLightCommand()) return;
      const attributes = nextEntity.attributes || {};
      const isOn = nextEntity.state === 'on';
      const brightness = isOn ? utils.brightnessToPercent(attributes.brightness) : 0;
      lightIsOn = confirmedLightIsOn = isOn;
      confirmedBrightness = brightness;
      if (brightness > 0) lastOnBrightness = brightness;
      if (slider && !isSliderHeld()) {
        slider.value = String(brightness);
        setReadout(formatPercent(brightness));
        updateIconAndAccent(brightness);
      }
      // A light that reports no colour temperature (off, in RGB mode, or a reading that is not a
      // positive number) leaves the slider as it is, so it does not flip to unset each time the
      // light is switched off.
      const liveColorTemp = getInitialLightColorTempKelvin(attributes, colorTempRange);
      if (colorTempSlider && !isColorTempHeld() && (liveColorTemp !== null || connectionChanged)) {
        confirmedColorTemp = liveColorTemp;
        colorTempSlider.value = String(liveColorTemp ?? midpointColorTemp);
        showColorTemp(liveColorTemp);
        colorTempSlider.classList.toggle('is-unset', liveColorTemp === null);
      }
      if (
        colorPicker &&
        document.activeElement !== colorPicker &&
        (attributes.rgb_color || connectionChanged)
      ) {
        confirmedColorHex = rgbToHex(attributes.rgb_color);
        colorPicker.value = confirmedColorHex;
        markSwatches(confirmedColorHex);
      }
      if (effectSelect && document.activeElement !== effectSelect) {
        const liveEffect = typeof attributes.effect === 'string' ? attributes.effect : '';
        effectSelect.value = effectList.includes(liveEffect) ? liveEffect : '';
      }
      updateTurnButton();
    };
    if (effectSelect) {
      effectSelect.addEventListener('change', () => {
        const nextEffect = effectSelect.value;
        if (!nextEffect) return;
        lightIsOn = true;
        updateTurnButton();
        void callLightService('turn_on', { entity_id: light.entity_id, effect: nextEffect }).then(
          ({ ok }) => {
            if (ok) confirmedLightIsOn = true;
          }
        );
      });
    }
    const stopFollowingLight = followDeviceDialog(modal, light, syncFromEntity, {
      cancelPending: cancelPendingLightCommands,
      isMember: (id) => groupMemberIds.includes(id),
    });
    const stopFollowingMembers = groupMemberIds.map((id) =>
      state.subscribeEntity(id, () => {
        if (modal.isConnected && !isClosing) renderGroupMembers();
      })
    );
    unsubscribe = () => {
      stopFollowingLight();
      stopFollowingMembers.forEach((stop) => stop());
    };
    // The colour picker's own popup keeps focus while it is open, and is skipped until it closes.
    colorPicker?.addEventListener('blur', catchUp);

    // Close on backdrop click only when clicking the overlay
  } catch (error) {
    console.error('Error showing brightness slider:', error);
  }
}

export { showBrightnessSlider };
