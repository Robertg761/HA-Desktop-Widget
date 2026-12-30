/** Route clicks, hotkeys and detail requests to the appropriate entity dialog. */
import state from '../state.js';
import * as utils from '../utils.js';
import { hasLiveState } from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import entityHotkeys from '../entity-hotkeys.cjs';
import {
  describeEntity,
  getEntityDomain,
  emitUiDebug,
  runEntityAction,
  isEntityAvailable,
} from './entities.js';
import { isTimerLikeSensorEntity } from './sensors.js';
import { camera } from './camera-playback.js';
import { showSensorDetails } from './sensor-details.js';
import { showHelperControls, showAlarmPanelControls } from './helper-dialogs.js';
import { showTodoDetails, showCalendarDetails } from './task-details.js';
import { showUpdateDetails } from './update-details.js';
import { showMediaDetail } from './media-details.js';
import { confirmThenUnlock, toggleEntity } from './commands.js';
import { showBrightnessSlider } from './light.js';
import { showClimateControls } from './climate.js';
import { showFanControls } from './fan.js';
import { showCoverControls } from './cover.js';

function executeEntityPrimaryAction(entity, options = {}) {
  try {
    const liveEntity = state.STATES?.[entity?.entity_id] || entity;
    if (!liveEntity?.entity_id) return;

    const domain = getEntityDomain(liveEntity.entity_id);

    emitUiDebug('entity.primary_action', {
      entityId: liveEntity.entity_id,
      domain,
      source: options.source || 'unknown',
      state: liveEntity.state,
    });

    if (describeEntity(liveEntity).click === 'dialog') {
      if (domain === 'camera') {
        camera.openCamera(liveEntity.entity_id, { sourceTile: options.sourceElement });
      } else if (domain === 'sensor') {
        // A timer-like sensor opens its details too; its controls dialog would not.
        showSensorDetails(liveEntity);
      } else {
        openEntityControlsDialog(liveEntity);
      }
      return;
    }

    toggleEntity(liveEntity, { confirmUnlock: true });
  } catch (error) {
    console.error('Error executing entity primary action:', error);
    dialogs.showToast(t('Failed to toggle entity'), 'error', 3000);
  }
}

// Open the richest detail/control modal for an entity — the same modal a Quick
// Access tile shows on long-press. Returns false for domains without one
// (switches, locks, scenes, scripts, etc.) and never runs the primary action,
// so Shift+Enter and the Controls button cannot unlock or toggle anything.
function openEntityControls(entity) {
  try {
    const liveEntity = state.STATES?.[entity?.entity_id] || entity;
    if (!liveEntity?.entity_id) return false;

    // The palette stays reachable over a dialog, so the same entity can be asked for twice. Two
    // dialogs would share element ids (labels, sliders) and run two timers; bring the open one
    // forward instead.
    const alreadyOpen = findOpenEntityDialog(liveEntity.entity_id);
    if (alreadyOpen) {
      const heading = alreadyOpen.querySelector(
        '.modal-header h1, .modal-header h2, .modal-header h3'
      );
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
      return true;
    }
    const openBefore = new Set(document.querySelectorAll('.modal'));
    const opened = openEntityControlsDialog(liveEntity);
    if (opened) {
      const modal = [...document.querySelectorAll('.modal')].find((node) => !openBefore.has(node));
      if (modal) modal.dataset.dialogEntityId = liveEntity.entity_id;
    }
    return opened;
  } catch (error) {
    console.error('Error opening entity controls:', error);
    return false;
  }
}

function findOpenEntityDialog(entityId) {
  return [...document.querySelectorAll('.modal[data-dialog-entity-id]')].find(
    (modal) =>
      modal.dataset.dialogEntityId === entityId &&
      modal.isConnected &&
      !modal.classList.contains('modal-closing')
  );
}

function openEntityControlsDialog(liveEntity) {
  try {
    const domain = getEntityDomain(liveEntity.entity_id);
    const isTimer = domain === 'timer' || isTimerLikeSensorEntity(liveEntity);

    switch (domain) {
      case 'alarm_control_panel':
        showAlarmPanelControls(liveEntity);
        return true;
      case 'camera':
        camera.openCamera(liveEntity.entity_id);
        return true;
      case 'light':
        showBrightnessSlider(liveEntity);
        return true;
      case 'climate':
        showClimateControls(liveEntity);
        return true;
      case 'fan':
        showFanControls(liveEntity);
        return true;
      case 'cover':
        showCoverControls(liveEntity);
        return true;
      case 'media_player':
        showMediaDetail(liveEntity);
        return true;
      case 'todo':
        showTodoDetails(liveEntity);
        return true;
      case 'calendar':
        showCalendarDetails(liveEntity);
        return true;
      case 'sensor':
        if (isTimer) return false;
        showSensorDetails(liveEntity);
        return true;
      case 'number':
      case 'input_number':
      case 'select':
      case 'input_select':
      case 'text':
      case 'input_text':
      case 'date':
      case 'time':
      case 'input_datetime':
      case 'vacuum':
        showHelperControls(liveEntity);
        return true;
      case 'update':
        showUpdateDetails(liveEntity);
        return true;
      default:
        return false;
    }
  } catch (error) {
    console.error('Error opening entity controls:', error);
    return false;
  }
}

// The command palette opens an entity's controls when it has any. A result with none, for a kind of
// device the palette has explicit commands for (turn on, run, lock), says what the entity is now
// and changes nothing: the command acts, so a stray Enter never switches a machine unseen. The
// palette decides that by the kind of device (hasCommand), not by the commands it lists at that
// moment: it lists none for a switch whose state is unknown, nor before Home Assistant has sent
// its services, and Enter must not switch those either. Locks and alarm panels get neither, since
// the palette offers named commands for those. A device the palette has no command for (a button,
// a timer) still runs its own action, as it always has: the result is the only way to reach it
// from there. The palette itself has already kept out of here the rows with nothing to open or
// run (command-palette.js hasEntityAction).
function openEntityDetailModal(entity, options = {}) {
  try {
    if (openEntityControls(entity)) return;
    const liveEntity = state.STATES?.[entity?.entity_id] || entity;
    if (['lock', 'alarm_control_panel'].includes(getEntityDomain(liveEntity?.entity_id))) return;
    if (!liveEntity?.entity_id) return;
    if (options.source === 'command-palette' && options.hasCommand) {
      dialogs.showToast(
        t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(liveEntity),
          state: utils.getEntityDisplayState(liveEntity),
        }),
        'info',
        3000
      );
      return;
    }
    executeEntityPrimaryAction(liveEntity, options);
  } catch (error) {
    console.error('Error opening entity detail modal:', error);
  }
}

function executeHotkeyAction(entity, action) {
  try {
    entity = state.STATES?.[entity?.entity_id] || entity;
    if (!hasLiveState(entity?.entity_id) || !isEntityAvailable(entity)) return;
    // An action the domain does not offer (a toggle saved on a lock by an older version) runs as
    // the domain's first, which Settings shows for it.
    action = entityHotkeys.resolveEntityHotkeyAction(entity.entity_id, action);
    if (action === 'toggle') {
      toggleEntity(entity);
    } else if (action === 'unlock') {
      // It asks first, as a click on the tile does. The chord can be pressed while the widget is
      // hidden, where nobody would see the question, so the widget comes up to ask it.
      if (describeEntity(entity).confirm) {
        window.electronAPI?.showWindow?.()?.catch?.((error) => {
          console.warn('Could not bring the widget up to ask about unlocking:', error);
        });
        void confirmThenUnlock(entity);
      }
    } else {
      runEntityAction(entity, action);
    }
  } catch (error) {
    console.error(
      `Error executing hotkey action '${action}' for entity ${entity.entity_id}:`,
      error
    );
    dialogs.showToast(t('Failed to execute hotkey action'), 'error', 3000);
  }
}

export {
  executeEntityPrimaryAction,
  openEntityControls,
  openEntityDetailModal,
  executeHotkeyAction,
};
