/** Show speed, preset, direction and oscillation controls supported by the fan. */
import state from '../state.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { applyCloseButtonIcons } from '../icons.js';
import { lineIconMarkup } from '../entity-icons.js';
import { attachOpenInHomeAssistantHeaderButton } from '../ha-open-link.js';
import {
  getEntityCapabilities,
  callServiceWithUiRollback,
  entityDetailClosers,
  escapeHtmlAttribute,
  getLocalizedEntityStateLabel,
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
import { toggleEntity } from './commands.js';
import { attachEntityTimelineHeaderButton } from './timeline.js';

// The speeds a fan really has. Home Assistant reports a fan's percentage_step (33.3 for three
// speeds), and a slider that moves in whole percents offers values between them that the fan rounds
// to something else, so the slider counts the fan's own speeds when it has few. Percent for a fan
// whose step is a percent or less.
function getFanSpeedSteps(attributes = {}) {
  const step = Number(attributes.percentage_step);
  if (!Number.isFinite(step) || step <= 1 || step > 100) return null;
  return { step, count: Math.round(100 / step) };
}

function showFanControls(fanEntity, { replaces = null, focusSelector = null } = {}) {
  try {
    const capabilities = getEntityCapabilities(fanEntity);
    const name = utils.escapeHtml(utils.getEntityDisplayName(fanEntity));
    const speedSteps = getFanSpeedSteps(fanEntity.attributes);
    // The slider's own unit: the fan's speeds, or percent. Everything else speaks percent.
    const speedToPercent = (position) =>
      speedSteps ? Math.min(100, Math.round(position * speedSteps.step)) : position;
    const percentToSpeed = (percent) =>
      speedSteps ? Math.min(speedSteps.count, Math.round(percent / speedSteps.step)) : percent;
    const sliderMax = speedSteps ? speedSteps.count : 100;
    const currentSpeedValue = Number(fanEntity.attributes.percentage);
    const currentSpeed = Number.isFinite(currentSpeedValue)
      ? Math.max(0, Math.min(100, Math.round(currentSpeedValue)))
      : 0;
    const isOn = fanEntity.state === 'on';
    // Presets on the fan's own speeds: a third, two thirds and all of them.
    const presetPercents = speedSteps
      ? [
          ...new Set(
            [
              Math.ceil(speedSteps.count / 3),
              Math.ceil((speedSteps.count * 2) / 3),
              speedSteps.count,
            ].map(speedToPercent)
          ),
        ]
      : [33, 66, 100];
    const presetLabels =
      presetPercents.length === 3
        ? [t('Low'), t('Medium'), t('High')]
        : presetPercents.length === 2
          ? [t('Low'), t('High')]
          : [t('High')];
    // What the controls were built from; a different set (the fan came back from unavailable, an
    // integration reported its speeds late) rebuilds the dialog.
    const getFanSignature = (entity) =>
      JSON.stringify([
        getEntityCapabilities(entity).canSetPercentage,
        getFanSpeedSteps(entity.attributes)?.count ?? null,
      ]);
    const openedSignature = getFanSignature(fanEntity);

    const modal = document.createElement('div');
    modal.className = 'modal fan-modal';
    modal.innerHTML = `
      <div class="modal-content fan-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="fan-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="fan-content">
            <div class="fan-icon-wrapper">
              <div class="fan-icon ${isOn ? 'spinning' : ''}" id="fan-icon">${lineIconMarkup('fan')}</div>
            </div>
            <div class="fan-speed-value" id="fan-speed-value">${capabilities.canSetPercentage ? formatPercent(currentSpeed) : utils.escapeHtml(getLocalizedEntityStateLabel(fanEntity.state))}</div>
            <div class="fan-speed-label">${utils.escapeHtml(capabilities.canSetPercentage ? t('Fan speed') : t('State'))}</div>

            ${
              capabilities.canSetPercentage
                ? `<div class="fan-slider-wrapper">
              <input
                type="range"
                min="0"
                max="${sliderMax}"
                step="1"
                value="${percentToSpeed(currentSpeed)}"
                id="fan-slider"
                class="fan-slider"
                aria-label="${escapeHtmlAttribute(t('Fan speed'))}"
                aria-valuetext="${escapeHtmlAttribute(formatPercent(currentSpeed))}"
              />
            </div>

            <div class="fan-presets">
              <button class="fan-preset-btn" data-speed="0">${utils.escapeHtml(t('Off'))}</button>
              ${presetPercents
                .map(
                  (percent, index) =>
                    `<button class="fan-preset-btn" data-speed="${percent}">${utils.escapeHtml(presetLabels[index])}</button>`
                )
                .join('')}
            </div>`
                : `<p class="control-capability-note">${utils.escapeHtml(t('This fan only turns on and off.'))}</p>`
            }
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="fan-cancel">${utils.escapeHtml(t('Close'))}</button>
          ${
            capabilities.canSetPercentage
              ? ''
              : `<button class="btn btn-primary" id="fan-power">${utils.escapeHtml(isOn ? t('Turn off') : t('Turn on'))}</button>`
          }
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, fanEntity);
    attachOpenInHomeAssistantHeaderButton(modal, fanEntity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'fan-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: fanEntity.entity_id,
    });
    showUnavailableDialogState(modal, fanEntity);

    const slider = modal.querySelector('#fan-slider');
    const speedValue = modal.querySelector('#fan-speed-value');
    const fanIcon = modal.querySelector('#fan-icon');
    const closeBtn = modal.querySelector('#fan-close');
    const cancelBtn = modal.querySelector('#fan-cancel');
    const presetButtons = modal.querySelectorAll('.fan-preset-btn');
    // The number beside the slider is also what a screen reader says for it: "67%", not "2".
    const setSpeedReadout = (percent) => {
      const text = formatPercent(percent);
      if (speedValue) speedValue.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const isSliderHeld = trackSliderGrip(slider, () =>
      syncFromEntity(state.STATES?.[fanEntity.entity_id])
    );
    let confirmedSpeed = currentSpeed;
    let speedDebounceTimer = null;
    let fanCommandRevision = 0;
    const fanCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const callFanService = (service, data, rollback) => {
      const revision = ++fanCommandRevision;
      const finish = fanCommands.begin();
      return callServiceWithUiRollback(fanEntity, 'fan', service, data, () => {
        if (revision === fanCommandRevision) rollback?.();
      }).then((result) => {
        if (!finish()) return result;
        // Apply a state Home Assistant pushed while this command was pending, after its handler.
        if (missedLiveUpdate) setTimeout(() => syncFromEntity(state.STATES?.[fanEntity.entity_id]));
        return { ...result, ok: result.ok && revision === fanCommandRevision };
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
      speedDebounceTimer?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;
    const powerBtn = modal.querySelector('#fan-power');
    if (powerBtn) {
      powerBtn.onclick = () => {
        toggleEntity(state.STATES?.[fanEntity.entity_id] || fanEntity);
        closeModal();
      };
    }

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Update icon based on speed
    const updateIcon = (speed) => {
      if (slider) markPresetButtons(presetButtons, speed, 'speed');
      if (!fanIcon) return;
      if (speed > 0) {
        fanIcon.classList.add('spinning');
      } else {
        fanIcon.classList.remove('spinning');
      }
    };

    if (slider) markPresetButtons(presetButtons, currentSpeed, 'speed');

    // Slider behavior with debounce
    if (slider) {
      slider.addEventListener('input', (e) => {
        const speed = speedToPercent(parseInt(e.target.value, 10));
        setSpeedReadout(speed);
        updateIcon(speed);

        speedDebounceTimer?.cancel();
        speedDebounceTimer = queueControlChange(slider, 200, () => {
          speedDebounceTimer = null;
          const service = speed > 0 ? 'set_percentage' : 'turn_off';
          const serviceData =
            speed > 0
              ? { entity_id: fanEntity.entity_id, percentage: speed }
              : { entity_id: fanEntity.entity_id };
          callFanService(service, serviceData, () => {
            slider.value = String(percentToSpeed(confirmedSpeed));
            setSpeedReadout(confirmedSpeed);
            updateIcon(confirmedSpeed);
          }).then(({ ok }) => {
            if (ok) confirmedSpeed = speed;
          });
        });
      });
    }

    // Follow Home Assistant while open, but never under a pending command or a held slider.
    const syncFromEntity = (latest) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, fanEntity);
      if (nextEntity.state !== 'unavailable' && getFanSignature(nextEntity) !== openedSignature) {
        // The controls were decided when the dialog opened, so rebuild it in place, keeping focus.
        isClosing = true;
        speedDebounceTimer?.cancel();
        entityDetailClosers.delete(closeModal);
        unsubscribe();
        showFanControls(nextEntity, {
          replaces: modal,
          focusSelector: getDialogFocusSelector(modal),
        });
        modal.remove();
        return;
      }
      syncFanControls(nextEntity);
      // After the values, which would otherwise write over "Unavailable".
      showUnavailableDialogState(modal, nextEntity);
    };
    const syncFanControls = (nextEntity) => {
      if (powerBtn) {
        powerBtn.textContent = nextEntity.state === 'on' ? t('Turn off') : t('Turn on');
      }
      missedLiveUpdate = fanCommands.pending;
      if (missedLiveUpdate || speedDebounceTimer) return;
      const percentage = Number(nextEntity.attributes?.percentage);
      const speed =
        nextEntity.state === 'on' && Number.isFinite(percentage)
          ? Math.max(0, Math.min(100, Math.round(percentage)))
          : 0;
      if (!slider) {
        if (speedValue) speedValue.textContent = getLocalizedEntityStateLabel(nextEntity.state);
        updateIcon(nextEntity.state === 'on' ? 1 : 0);
        return;
      }
      confirmedSpeed = speed;
      if (isSliderHeld()) return;
      slider.value = String(percentToSpeed(speed));
      setSpeedReadout(speed);
      updateIcon(speed);
    };
    unsubscribe = followDeviceDialog(modal, fanEntity, syncFromEntity, {
      cancelPending: () => {
        speedDebounceTimer?.cancel();
        speedDebounceTimer = null;
        fanCommandRevision += 1;
      },
    });
    // Preset buttons
    presetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const speed = parseInt(btn.getAttribute('data-speed'), 10);
        if (slider) {
          slider.value = String(percentToSpeed(speed));
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    });

    // Close on backdrop click
  } catch (error) {
    console.error('Error showing fan controls:', error);
  }
}

export { showFanControls };
