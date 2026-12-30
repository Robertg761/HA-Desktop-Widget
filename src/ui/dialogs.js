/** Manage focus, connection changes and command tracking for open device dialogs. */
import state from '../state.js';
import * as utils from '../utils.js';
import {
  deviceSession,
  hasLiveState,
  showDeviceConnection,
  subscribeDeviceConnection,
} from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { applyCloseButtonIcons } from '../icons.js';
import { lineIconMarkup } from '../entity-icons.js';
import { attachOpenInHomeAssistantHeaderButton } from '../ha-open-link.js';
import {
  entityDetailClosers,
  entityDetailModalClosers,
  ensureEntityCacheScope,
  escapeHtmlAttribute,
} from './entities.js';

let dialogModalIdCounter = 0;

// Pop-ups whose controls act on a device with one keypress (a cover, a light, a fan) or whose
// sliders hold off live updates while focused start on their heading, so a stray key cannot move a
// garage door and the first update from Home Assistant still lands. Tab reaches the first control.
function startOnHeading(modal, focusSelector = null) {
  return () => {
    const requested = focusSelector && modal.querySelector(focusSelector);
    if (requested) return requested;
    const heading = modal.querySelector('.modal-header h1, .modal-header h2, .modal-header h3');
    if (heading) heading.tabIndex = -1;
    return heading;
  };
}

// Opens one of the entity pop-ups through the shared dialog helper. The pop-up's heading names it,
// and focus starts on its first control rather than on the header's Close button; content added
// after this call can name a better first stop with `data-initial-focus`.
function activateAccessibleDialogModal(
  modal,
  { titleIdPrefix = 'dialog-title', dismiss, initialFocus, replaces = null, entityId = '' } = {}
) {
  if (!modal) return;
  // openEntityControls finds the open dialog for an entity by this tag, so a dialog that is rebuilt
  // in place (it gains a control) must carry it too, or asking for the entity again would open a
  // second dialog beside the rebuilt one.
  if (entityId) modal.dataset.dialogEntityId = entityId;
  dialogModalIdCounter += 1;
  const titleElement = modal.querySelector('h1, h2, h3');
  if (titleElement && !titleElement.id) {
    titleElement.id = `${titleIdPrefix}-${dialogModalIdCounter}`;
  }
  dialogs.openDialog(modal, {
    display: null,
    labelledBy: titleElement || undefined,
    initialFocus,
    dismiss,
    replaces,
  });
  // A dialog rebuilt in place (the entity gained a control) opens where the old one was scrolled.
  const scrolled = replaces?.querySelector('.modal-body')?.scrollTop;
  const body = modal.querySelector('.modal-body');
  if (scrolled && body) body.scrollTop = scrolled;
}

// Connection loss and a new snapshot matter even when the device's state string is unchanged.
// Keep those changes with the dialog's existing live updates and stop both subscriptions together.
function followDeviceDialog(
  modal,
  entity,
  refresh,
  { cancelPending, services = false, isMember } = {}
) {
  const id = entity.entity_id;
  const heading = startOnHeading(modal);
  const updateConnection = () => {
    if (!hasLiveState(id)) {
      cancelPending?.();
      // A disabled slider drops focus to the page. Put it somewhere safe before disabling it,
      // without taking it from a palette or another dialog that may be above this one.
      const active = document.activeElement;
      if (
        modal.contains(active) &&
        active.closest('.modal-body, .modal-footer') &&
        !active.closest('.btn-neutral, [data-unavailable-keep], a')
      ) {
        heading()?.focus({ preventScroll: true });
      }
    }
    showDeviceConnection(modal, id, heading);
  };
  updateConnection();
  const stopConnection = subscribeDeviceConnection((change) => {
    if (change.entityId && change.entityId !== id && !isMember?.(change.entityId)) return;
    if (change.services && !services) return;
    if (!modal.isConnected || modal.classList.contains('modal-closing')) return;
    updateConnection();
    refresh?.(state.STATES?.[id], { connectionChanged: true });
  });
  const stopEntity =
    refresh &&
    state.subscribeEntity(id, (next) => {
      if (!next || next.state === 'unavailable') cancelPending?.();
      refresh(next);
    });
  return () => {
    stopConnection();
    stopEntity?.();
  };
}

/**
 * An entity Home Assistant reports as unavailable keeps its pop-up (so its name and last values
 * stay readable) but says so up front and disables the controls, instead of showing "Off" and
 * sliders that would only fail. Dialogs that follow live state call this again after each update,
 * so the note and disabled controls also clear when the entity comes back.
 */
function showUnavailableDialogState(modal, entity) {
  if (!modal) return;
  const unavailable = entity?.state === 'unavailable';
  const offline = !hasLiveState(entity?.entity_id);
  if (!unavailable) {
    modal.classList.remove('entity-unavailable');
    modal.querySelector('.dialog-unavailable-note')?.remove();
  }
  if (!unavailable && !offline) {
    // Only re-enable what this disabled; controls a device can't use stay disabled.
    modal.querySelectorAll('[data-unavailable-disabled]').forEach((control) => {
      control.disabled = false;
      delete control.dataset.unavailableDisabled;
    });
    return;
  }
  const body = modal.querySelector('.modal-body');
  if (!body) return;
  if (unavailable && !modal.classList.contains('entity-unavailable')) {
    modal.classList.add('entity-unavailable');
    const note = document.createElement('div');
    note.className = 'dialog-unavailable-note';
    note.setAttribute('role', 'status');
    note.innerHTML = `
    <span class="dialog-unavailable-note-icon" aria-hidden="true">${lineIconMarkup('wifi-off')}</span>
    <span class="dialog-unavailable-note-text">
      <strong>${utils.escapeHtml(t('{{name}} is unavailable.', { name: utils.getEntityDisplayName(entity) }))}</strong>
      <span>${utils.escapeHtml(t("Home Assistant can't reach it right now. Try again once it's back."))}</span>
    </span>`;
    body.prepend(note);
  }
  // A sensor's history and the dialog's way out stay usable. Keep the last reported readout
  // visible during an outage, including when it was an on/off device without a slider.
  const controls = [
    ...modal.querySelectorAll(
      '.modal-body :is(input, button, select, textarea), .modal-footer button'
    ),
  ].filter(
    (control) => !control.disabled && !control.closest('[data-unavailable-keep], .btn-neutral')
  );
  controls.forEach((control) => {
    control.dataset.unavailableDisabled = 'true';
  });
  dialogs.disableControlsKeepingFocus(controls);
  if (!unavailable) return;
  modal
    .querySelectorAll('#brightness-value-large, #fan-speed-value, #cover-position-value')
    .forEach((value) => {
      value.textContent = t('Unavailable');
    });
}

// What a dialog shows for an entity Home Assistant has dropped: the snapshot it opened with,
// marked unavailable, so the dialog dims and disables its controls (showUnavailableDialogState)
// instead of keeping live-looking ones that would only fail.
function getDialogEntity(nextEntity, openedEntity) {
  if (nextEntity) return nextEntity;
  return {
    ...openedEntity,
    state: 'unavailable',
    attributes: {
      friendly_name: openedEntity.attributes?.friendly_name,
      supported_features: openedEntity.attributes?.supported_features,
    },
  };
}

// A selector that finds the control that has focus again in a dialog built to replace this one.
function getDialogFocusSelector(modal) {
  const focused = modal.contains(document.activeElement) ? document.activeElement : null;
  if (!focused) return null;
  if (focused.id) return `#${focused.id}`;
  const group = focused.closest?.('[data-chip-group]')?.dataset.chipGroup;
  for (const attribute of ['data-preset', 'data-speed', 'data-action', 'data-color', 'data-mode']) {
    const value = focused.getAttribute(attribute);
    if (value === null) continue;
    const selector = `[${attribute}="${value.replace(/["\\]/g, '\\$&')}"]`;
    return group ? `[data-chip-group="${group}"] ${selector}` : selector;
  }
  return null;
}

// A pending edit holds off live updates only on its own connection. A late answer must not
// hold back fresh readings or finish a newer edit that is using the same control.
function trackDeviceCommands() {
  let session = deviceSession();
  let count = 0;
  return {
    get pending() {
      return session === deviceSession() && count > 0;
    },
    begin() {
      const started = deviceSession();
      if (session !== started) {
        session = started;
        count = 0;
      }
      count += 1;
      return () => {
        if (started !== deviceSession()) return false;
        count -= 1;
        return true;
      };
    },
  };
}

// Whether a slider's thumb is held. A live update must not move the thumb from under the pointer,
// but focus is the wrong test: a range input keeps focus after a drag, so the value the device
// settled on was never shown. `onRelease` is where the dialog catches up once the pointer lets go.
function trackSliderGrip(slider, onRelease) {
  let held = null;
  if (!slider) return () => false;
  slider.addEventListener('pointerdown', () => {
    held = deviceSession();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach((type) =>
    slider.addEventListener(type, () => {
      held = null;
      onRelease?.();
    })
  );
  return () => held === deviceSession();
}

// `beforeClose` lets a dialog with work in flight finish it before the user's close takes effect
// (the comparison graph editor saves as it goes). Closing programmatically skips the wait.
function createEntityDetailModal({
  className,
  title,
  entity = null,
  onClose = null,
  beforeClose = null,
}) {
  ensureEntityCacheScope();
  const modal = document.createElement('div');
  modal.className = `modal ${className}`;
  modal.innerHTML = `
    <div class="modal-content entity-detail-modal-content">
      <div class="modal-header">
        <h2></h2>
        <button class="close-btn" type="button" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
      </div>
      <div class="modal-body"></div>
    </div>
  `;
  const titleEl = modal.querySelector('h2');
  if (titleEl) titleEl.textContent = title;

  let closing = false;
  const closeModal = () => {
    if (closing) return;
    closing = true;
    entityDetailClosers.delete(closeModal);
    onClose?.();
    void dialogs.closeDialog(modal, { remove: true });
  };
  entityDetailClosers.add(closeModal);
  entityDetailModalClosers.set(modal, closeModal);
  const requestClose = async () => {
    if (closing) return;
    if (beforeClose) await beforeClose();
    closeModal();
  };
  const closeBtn = modal.querySelector('.close-btn');
  if (closeBtn) closeBtn.onclick = requestClose;
  document.body.appendChild(modal);
  applyCloseButtonIcons(modal);
  if (entity) attachOpenInHomeAssistantHeaderButton(modal, entity);
  activateAccessibleDialogModal(modal, {
    titleIdPrefix: 'entity-detail-title',
    dismiss: requestClose,
  });
  return modal;
}

// Marks the preset chip that matches the level now shown (25%, 50%..., Low, Medium...), so a row of
// presets shows where the slider is and a screen reader hears which one is on. A dialog's chips
// take the .active look; a pin's are drawn from data-active, like its other selected buttons.
function markPresetButtons(buttons, level, dataName, { pin = false } = {}) {
  const shown = Math.round(Number(level));
  buttons.forEach((button) => {
    const selected = Number(button.dataset[dataName]) === shown;
    if (pin) button.dataset.active = selected ? 'true' : 'false';
    else button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
}

// A slider emits input during the drag and change when the value is committed.
// Send that last value immediately so closing the dialog cannot discard it.
function queueControlChange(input, delay, send) {
  if (input?.disabled) return null;
  const started = deviceSession();
  const cancel = () => {
    clearTimeout(timeout);
    input?.removeEventListener('change', commit);
  };
  const commit = () => {
    cancel();
    if (started === deviceSession() && !input?.disabled) void send();
  };
  const timeout = setTimeout(commit, delay);
  input?.addEventListener('change', commit);
  return { cancel };
}

export {
  startOnHeading,
  activateAccessibleDialogModal,
  followDeviceDialog,
  showUnavailableDialogState,
  getDialogEntity,
  getDialogFocusSelector,
  trackDeviceCommands,
  trackSliderGrip,
  createEntityDetailModal,
  markPresetButtons,
  queueControlChange,
};
