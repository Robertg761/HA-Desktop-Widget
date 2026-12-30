/** Render the cover dialog and send position, tilt and stop commands. */
import state from '../state.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { applyCloseButtonIcons } from '../icons.js';
import { entityIconMarkup, lineIconMarkup } from '../entity-icons.js';
import { attachOpenInHomeAssistantHeaderButton } from '../ha-open-link.js';
import {
  getEntityCapabilities,
  callServiceWithUiRollback,
  entityDetailClosers,
  escapeHtmlAttribute,
  translateInContext,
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
  queueControlChange,
} from './dialogs.js';
import { attachEntityTimelineHeaderButton } from './timeline.js';

// How open a cover looks in its picture, 0 (shut) to 100 (open). A cover with no position (a garage
// door, a simple shutter) is drawn from its state, so it does not sit shut while the label says Open.
function coverVisualPercent(entity) {
  const raw = entity?.attributes?.current_position;
  const position = Number(raw);
  if (raw != null && Number.isFinite(position))
    return Math.max(0, Math.min(100, Math.round(position)));
  switch (entity?.state) {
    case 'open':
      return 100;
    case 'opening':
    case 'closing':
      return 50;
    default:
      return 0;
  }
}

function showCoverControls(coverEntity, { replaces = null, focusSelector = null } = {}) {
  try {
    const capabilities = getEntityCapabilities(coverEntity);
    // Close here moves the cover, so the footer's way out of the dialog says Done: a second Close
    // under it could not be told from the one that lowers the garage door.
    const availableActions = [
      capabilities.canClose
        ? { action: 'close_cover', icon: lineIconMarkup('chevron-down'), label: t('Close') }
        : null,
      capabilities.canStop
        ? { action: 'stop_cover', icon: lineIconMarkup('square'), label: t('Stop') }
        : null,
      capabilities.canOpen
        ? {
            action: 'open_cover',
            icon: lineIconMarkup('chevron-up'),
            label: translateInContext('Action: Open', 'Open'),
          }
        : null,
    ].filter(Boolean);
    const name = utils.escapeHtml(utils.getEntityDisplayName(coverEntity));
    const currentPositionValue = Number(coverEntity.attributes.current_position);
    const currentPosition = Number.isFinite(currentPositionValue)
      ? Math.max(0, Math.min(100, Math.round(currentPositionValue)))
      : 0;
    const visualPercent = coverVisualPercent(coverEntity);
    // What the controls were built from; a different set (the cover came back from unavailable, an
    // integration gained a position) rebuilds the dialog.
    const getCoverSignature = (entity) => {
      const next = getEntityCapabilities(entity);
      return JSON.stringify([
        next.canSetPosition,
        next.canOpen,
        next.canClose,
        next.canStop,
        next.canSetTiltPosition,
        next.canOpenTilt,
        next.canCloseTilt,
        next.canStopTilt,
      ]);
    };
    const openedSignature = getCoverSignature(coverEntity);
    const tiltActions = [
      capabilities.canCloseTilt
        ? {
            action: 'close_cover_tilt',
            icon: lineIconMarkup('chevron-down'),
            label: t('Close tilt'),
          }
        : null,
      capabilities.canStopTilt
        ? { action: 'stop_cover_tilt', icon: lineIconMarkup('square'), label: t('Stop tilt') }
        : null,
      capabilities.canOpenTilt
        ? { action: 'open_cover_tilt', icon: lineIconMarkup('chevron-up'), label: t('Open tilt') }
        : null,
    ].filter(Boolean);
    const hasTilt = capabilities.canSetTiltPosition || tiltActions.length > 0;
    const currentTiltValue = Number(coverEntity.attributes.current_tilt_position);
    const currentTilt = Number.isFinite(currentTiltValue)
      ? Math.max(0, Math.min(100, Math.round(currentTiltValue)))
      : 0;

    const modal = document.createElement('div');
    modal.className = 'modal cover-modal';
    modal.innerHTML = `
      <div class="modal-content cover-modal-content">
        <div class="modal-header">
          <h2>${name}</h2>
          <button class="close-btn" id="cover-close" type="button" title="${escapeHtmlAttribute(t('Close'))}" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="cover-content">
            <div class="cover-visual">
              <div class="cover-icon-container">
                <div class="cover-icon" id="cover-icon">${entityIconMarkup(coverEntity)}</div>
                <div class="cover-overlay" id="cover-overlay" style="height: ${100 - visualPercent}%"></div>
              </div>
            </div>
            <div class="cover-position-value" id="cover-position-value">${capabilities.canSetPosition ? formatPercent(currentPosition) : utils.escapeHtml(getLocalizedEntityStateLabel(coverEntity.state))}</div>
            <div class="cover-position-label">${utils.escapeHtml(capabilities.canSetPosition ? t('Position') : t('State'))}</div>

            ${
              capabilities.canSetPosition
                ? `<div class="cover-slider-wrapper">
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value="${currentPosition}"
                id="cover-slider"
                class="cover-slider"
                aria-label="${escapeHtmlAttribute(t('Cover position'))}"
                aria-valuetext="${escapeHtmlAttribute(formatPercent(currentPosition))}"
              />
              <div class="cover-slider-labels">
                <span>${utils.escapeHtml(t('Closed'))}</span>
                <span>${utils.escapeHtml(t('Open'))}</span>
              </div>
            </div>`
                : ''
            }

            ${
              availableActions.length
                ? `<div class="cover-actions">
              ${availableActions
                .map(
                  ({ action, icon, label }) => `
                <button class="cover-action-btn" type="button" data-action="${action}" aria-label="${escapeHtmlAttribute(t('{{label}} {{name}}', { label, name: utils.getEntityDisplayName(coverEntity) }))}">
                  <span class="cover-action-icon">${icon}</span>
                  <span class="cover-action-label">${utils.escapeHtml(label)}</span>
                </button>`
                )
                .join('')}
            </div>`
                : hasTilt
                  ? ''
                  : `<p class="control-capability-note">${utils.escapeHtml(t("This cover can't be moved from here."))}</p>`
            }
            ${
              hasTilt
                ? `<div class="cover-tilt">
              <div class="cover-position-label" id="cover-tilt-label">${utils.escapeHtml(t('Tilt'))}${capabilities.canSetTiltPosition ? ` <span id="cover-tilt-value">${formatPercent(currentTilt)}</span>` : ''}</div>
              ${
                capabilities.canSetTiltPosition
                  ? `<div class="cover-slider-wrapper">
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value="${currentTilt}"
                  id="cover-tilt-slider"
                  class="cover-slider"
                  aria-label="${escapeHtmlAttribute(t('Cover tilt'))}"
                  aria-valuetext="${escapeHtmlAttribute(formatPercent(currentTilt))}"
                />
              </div>`
                  : ''
              }
              ${
                tiltActions.length
                  ? `<div class="cover-actions cover-tilt-actions">
                ${tiltActions
                  .map(
                    ({ action, icon, label }) => `
                  <button class="cover-action-btn" type="button" data-action="${action}" aria-label="${escapeHtmlAttribute(t('{{label}} {{name}}', { label, name: utils.getEntityDisplayName(coverEntity) }))}">
                    <span class="cover-action-icon">${icon}</span>
                    <span class="cover-action-label">${utils.escapeHtml(label)}</span>
                  </button>`
                  )
                  .join('')}
              </div>`
                  : ''
              }
            </div>`
                : ''
            }
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary btn-neutral" id="cover-cancel">${utils.escapeHtml(t('Done'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);
    attachEntityTimelineHeaderButton(modal, coverEntity);
    attachOpenInHomeAssistantHeaderButton(modal, coverEntity);
    activateAccessibleDialogModal(modal, {
      titleIdPrefix: 'cover-title',
      dismiss: () => closeModal(),
      initialFocus: startOnHeading(modal, focusSelector),
      replaces,
      entityId: coverEntity.entity_id,
    });
    showUnavailableDialogState(modal, coverEntity);

    const slider = modal.querySelector('#cover-slider');
    const positionValue = modal.querySelector('#cover-position-value');
    // The number is also what a screen reader says for the slider: "67%", not "67".
    const setPositionReadout = (percent) => {
      const text = formatPercent(percent);
      if (positionValue) positionValue.textContent = text;
      slider?.setAttribute('aria-valuetext', text);
    };
    const coverOverlay = modal.querySelector('#cover-overlay');
    const closeBtn = modal.querySelector('#cover-close');
    const cancelBtn = modal.querySelector('#cover-cancel');
    const actionButtons = modal.querySelectorAll(
      '.cover-actions:not(.cover-tilt-actions) .cover-action-btn'
    );
    const tiltButtons = modal.querySelectorAll('.cover-tilt-actions .cover-action-btn');
    const tiltSlider = modal.querySelector('#cover-tilt-slider');
    const tiltValue = modal.querySelector('#cover-tilt-value');
    const setTiltReadout = (percent) => {
      const text = formatPercent(percent);
      if (tiltValue) tiltValue.textContent = text;
      tiltSlider?.setAttribute('aria-valuetext', text);
    };
    let confirmedTilt = currentTilt;
    let tiltDebounceTimer = null;
    const isTiltSliderHeld = trackSliderGrip(tiltSlider, () =>
      syncFromEntity(state.STATES?.[coverEntity.entity_id])
    );
    let confirmedPosition = currentPosition;
    let positionDebounceTimer = null;
    let coverCommandRevision = 0;
    const coverCommands = trackDeviceCommands();
    let missedLiveUpdate = false;
    const isSliderHeld = trackSliderGrip(slider, () =>
      syncFromEntity(state.STATES?.[coverEntity.entity_id])
    );
    const callCoverService = (service, data, rollback) => {
      const revision = ++coverCommandRevision;
      const finish = coverCommands.begin();
      return callServiceWithUiRollback(coverEntity, 'cover', service, data, () => {
        if (revision === coverCommandRevision) rollback?.();
      }).then((result) => {
        if (!finish()) return result;
        // Apply a state Home Assistant pushed while this command was pending, after its handler.
        if (missedLiveUpdate) {
          setTimeout(() => syncFromEntity(state.STATES?.[coverEntity.entity_id]));
        }
        return { ...result, ok: result.ok && revision === coverCommandRevision };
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
      positionDebounceTimer?.cancel();
      tiltDebounceTimer?.cancel();
      void dialogs.closeDialog(modal, { remove: true });
    };
    // An account or server change closes this dialog with its timers and subscription.
    entityDetailClosers.add(closeModal);
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;

    // Animate in
    setTimeout(() => modal.classList.add('modal-open'), 10);

    // Update visual overlay based on position
    const updateVisual = (position) => {
      if (coverOverlay) {
        coverOverlay.style.height = `${100 - position}%`;
      }
    };

    // Slider behavior with debounce
    if (slider) {
      slider.addEventListener('input', (e) => {
        const position = parseInt(e.target.value, 10);
        setPositionReadout(position);
        updateVisual(position);

        positionDebounceTimer?.cancel();
        positionDebounceTimer = queueControlChange(slider, 300, () => {
          positionDebounceTimer = null;
          callCoverService(
            'set_cover_position',
            {
              entity_id: coverEntity.entity_id,
              position: position,
            },
            () => {
              slider.value = String(confirmedPosition);
              setPositionReadout(confirmedPosition);
              updateVisual(confirmedPosition);
            }
          ).then(({ ok }) => {
            if (ok) confirmedPosition = position;
          });
        });
      });
    }

    if (tiltSlider) {
      tiltSlider.addEventListener('input', (e) => {
        const tilt = parseInt(e.target.value, 10);
        setTiltReadout(tilt);
        tiltDebounceTimer?.cancel();
        tiltDebounceTimer = queueControlChange(tiltSlider, 300, () => {
          tiltDebounceTimer = null;
          callCoverService(
            'set_cover_tilt_position',
            { entity_id: coverEntity.entity_id, tilt_position: tilt },
            () => {
              tiltSlider.value = String(confirmedTilt);
              setTiltReadout(confirmedTilt);
            }
          ).then(({ ok }) => {
            if (ok) confirmedTilt = tilt;
          });
        });
      });
    }

    tiltButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        tiltDebounceTimer?.cancel();
        tiltDebounceTimer = null;
        const action = btn.getAttribute('data-action');
        const previousTilt = confirmedTilt;
        // Open and close tilt run to the ends, so the slider goes there at once.
        const target =
          action === 'open_cover_tilt' ? 100 : action === 'close_cover_tilt' ? 0 : null;
        if (target !== null && tiltSlider) {
          tiltSlider.value = String(target);
          setTiltReadout(target);
        }
        callCoverService(action, { entity_id: coverEntity.entity_id }, () => {
          if (tiltSlider) {
            tiltSlider.value = String(previousTilt);
            setTiltReadout(previousTilt);
          }
        }).then(({ ok }) => {
          if (ok && target !== null) confirmedTilt = target;
        });
      });
    });

    // Action buttons
    actionButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        positionDebounceTimer?.cancel();
        positionDebounceTimer = null;
        const action = btn.getAttribute('data-action');
        const previousPosition = confirmedPosition;

        // Visual feedback
        const previousVisual = coverOverlay
          ? 100 - (parseFloat(coverOverlay.style.height) || 0)
          : previousPosition;
        if (action === 'open_cover' || action === 'close_cover') {
          const target = action === 'open_cover' ? 100 : 0;
          if (slider) {
            slider.value = String(target);
            setPositionReadout(target);
          }
          updateVisual(target);
        }
        callCoverService(action, { entity_id: coverEntity.entity_id }, () => {
          if (slider) {
            slider.value = String(previousPosition);
            setPositionReadout(previousPosition);
          }
          updateVisual(slider ? previousPosition : previousVisual);
        }).then(({ ok }) => {
          if (!ok) return;
          if (action === 'open_cover') confirmedPosition = 100;
          if (action === 'close_cover') confirmedPosition = 0;
        });
      });
    });

    // Follow Home Assistant while open (e.g. where Stop left the cover), but never under a
    // pending command or a focused slider.
    const syncFromEntity = (latest) => {
      if (!modal.isConnected || isClosing) {
        unsubscribe();
        return;
      }
      const nextEntity = getDialogEntity(latest, coverEntity);
      if (nextEntity.state !== 'unavailable' && getCoverSignature(nextEntity) !== openedSignature) {
        // The controls were decided when the dialog opened, so rebuild it in place, keeping focus.
        isClosing = true;
        positionDebounceTimer?.cancel();
        tiltDebounceTimer?.cancel();
        entityDetailClosers.delete(closeModal);
        unsubscribe();
        showCoverControls(nextEntity, {
          replaces: modal,
          focusSelector: getDialogFocusSelector(modal),
        });
        modal.remove();
        return;
      }
      syncCoverControls(nextEntity);
      // After the values, which would otherwise write over "Unavailable".
      showUnavailableDialogState(modal, nextEntity);
    };
    const syncTiltControls = (nextEntity) => {
      const tilt = Number(nextEntity.attributes?.current_tilt_position);
      if (!tiltSlider || nextEntity.attributes?.current_tilt_position == null) return;
      if (!Number.isFinite(tilt) || tiltDebounceTimer) return;
      confirmedTilt = Math.max(0, Math.min(100, Math.round(tilt)));
      if (isTiltSliderHeld()) return;
      tiltSlider.value = String(confirmedTilt);
      setTiltReadout(confirmedTilt);
    };
    const syncCoverControls = (nextEntity) => {
      missedLiveUpdate = coverCommands.pending;
      if (missedLiveUpdate || positionDebounceTimer) return;
      syncTiltControls(nextEntity);
      if (!slider) {
        if (positionValue)
          positionValue.textContent = getLocalizedEntityStateLabel(nextEntity.state);
        // The picture follows the state too: an open garage door is not drawn shut.
        updateVisual(coverVisualPercent(nextEntity));
        return;
      }
      const position = Number(nextEntity.attributes?.current_position);
      if (nextEntity.attributes?.current_position == null || !Number.isFinite(position)) return;
      confirmedPosition = Math.max(0, Math.min(100, Math.round(position)));
      if (isSliderHeld()) return;
      slider.value = String(confirmedPosition);
      setPositionReadout(confirmedPosition);
      updateVisual(confirmedPosition);
    };
    unsubscribe = followDeviceDialog(modal, coverEntity, syncFromEntity, {
      cancelPending: () => {
        positionDebounceTimer?.cancel();
        tiltDebounceTimer?.cancel();
        positionDebounceTimer = tiltDebounceTimer = null;
        coverCommandRevision += 1;
      },
    });
    // Close on backdrop click
  } catch (error) {
    console.error('Error showing cover controls:', error);
  }
}

export { showCoverControls };
