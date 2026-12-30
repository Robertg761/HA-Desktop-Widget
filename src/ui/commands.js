/** Confirm sensitive actions and report one-shot activations to the dashboard. */
import state from '../state.js';
import { getScriptFields } from '../script-fields.js';
import * as utils from '../utils.js';
import {
  deviceSession,
  hasLiveServices,
  hasLiveState,
  subscribeDeviceConnection,
} from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { describeEntity, getEntityDomain, emitUiDebug, runEntityAction } from './entities.js';
import { announceQuickAccessChange, triggerActivationFeedback } from './navigation.js';
import { showScriptFieldsForm } from './helper-dialogs.js';
import { openEntityControls } from './callbacks.js';

// The question is about the device as it was when asked. Cancel it when that session ends,
// including when a confirmation click and a disconnect occur on the same turn.
async function confirmDeviceAction(entity, title, message, options) {
  if (!hasLiveState(entity.entity_id)) return false;
  const started = deviceSession();
  const unsubscribe = subscribeDeviceConnection(() => {
    if (!hasLiveState(entity.entity_id)) document.getElementById('confirm-cancel-btn')?.click();
  });
  try {
    const confirmed = await dialogs.showConfirm(title, message, options);
    return confirmed === true && started === deviceSession();
  } finally {
    unsubscribe();
  }
}

// Unlocking a door is the one toggle that cannot be taken back by pressing it again, so a click on
// a tile asks first, and so does an Unlock hotkey (executeHotkeyAction). Locking stays one click.
async function confirmThenUnlock(entity) {
  const name = utils.getEntityDisplayName(entity);
  const confirmed = await confirmDeviceAction(
    entity,
    t('Unlock {{name}}', { name }),
    t('Are you sure?'),
    {
      confirmText: t('Unlock'),
      confirmClass: 'btn-primary',
    }
  );
  if (!confirmed) return;
  // The lock may have changed while the question was open.
  const live = state.STATES?.[entity.entity_id];
  if (live?.state === 'locked') toggleEntity(live);
}

// What a click on the entity's tile runs, when it runs something rather than open a dialog.
function toggleEntity(entity, { confirmUnlock = false } = {}) {
  try {
    entity = state.STATES?.[entity?.entity_id] || entity;
    const description = describeEntity(entity);
    if (!description.available) return;
    // A script that asks for fields is filled in first; one that asks for none runs on this click.
    if (getEntityDomain(entity.entity_id) === 'script') {
      // The new state can arrive before the service that declares the script's inputs.
      if (hasLiveState(entity.entity_id) && !hasLiveServices()) return;
      const fields = getScriptFields(state.SERVICES, entity.entity_id);
      if (fields) {
        showScriptFieldsForm(entity, fields);
        return;
      }
    }
    // A tap while offline can still show the last reading, but can never queue a toggle.
    if (!hasLiveState(entity.entity_id)) {
      if (description.controls) openEntityControls(entity);
      return;
    }
    if (description.confirm && confirmUnlock) {
      void confirmThenUnlock(entity);
      return;
    }
    const activates = description.click === 'activate';
    // Add activation animation for scenes, scripts and buttons
    if (activates) triggerActivationFeedback(entity.entity_id);
    return runEntityAction(entity, 'toggle').then((outcome) => {
      // A scene, script or button changes nothing a tile shows, and its pulse is motion that
      // reduced-motion settings drop, so a screen reader is told it ran.
      if (activates && outcome.ok && outcome.sent && outcome.result?.success !== false) {
        announceQuickAccessChange(
          t('Activated {{name}}', { name: utils.getEntityDisplayName(entity) })
        );
      }
      return outcome;
    });
  } catch (error) {
    console.error('Error toggling entity:', error);
    emitUiDebug('entity.toggle_exception', {
      entityId: entity?.entity_id || null,
      error: error?.message || String(error),
    });
    dialogs.showToast(t('Failed to toggle entity'), 'error', 3000);
  }
}

export { confirmDeviceAction, confirmThenUnlock, toggleEntity };
