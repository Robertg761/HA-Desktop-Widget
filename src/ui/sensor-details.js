/** Open sensor history and keep its reading accessible during live updates. */
import state from '../state.js';
import { mountSensorHistoryDetail } from '../sensor-history-detail.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { renderEntityIcon } from '../entity-icons.js';
import {
  SENSOR_ANNOUNCE_INTERVAL_MS,
  isFiniteNumericSensorState,
  getQuickAccessSensorDisplayParts,
  normalizeSensorHistoryResponse,
  renderSensorDetailSparkline,
} from './sensors.js';
import { isEntityAvailable } from './entities.js';
import {
  followDeviceDialog,
  showUnavailableDialogState,
  createEntityDetailModal,
} from './dialogs.js';

// A reading that dropped out for a moment (unknown, unavailable) is still a number sensor: its
// unit or state class says so, and its history is what the person opening it wants to see.
function hasSensorHistory(entity) {
  if (isFiniteNumericSensorState(entity)) return true;
  if (entity?.state !== 'unavailable' && entity?.state !== 'unknown') return false;
  const attributes = entity.attributes || {};
  return (
    !!attributes.unit_of_measurement ||
    ['measurement', 'total', 'total_increasing'].includes(attributes.state_class)
  );
}

function showSensorDetails(entity) {
  try {
    if (entity?.entity_id && hasSensorHistory(entity)) {
      const display = getQuickAccessSensorDisplayParts(entity);
      let unsubscribe = () => {};
      let announceTimerToClear = () => {};
      const modal = createEntityDetailModal({
        className: 'sensor-detail-modal',
        title: utils.getEntityDisplayName(entity),
        entity,
        onClose: () => {
          unsubscribe();
          announceTimerToClear();
        },
      });
      const body = modal.querySelector('.modal-body');
      if (!body) return;

      const summary = document.createElement('div');
      summary.className = 'sensor-detail-summary';

      const icon = document.createElement('div');
      icon.className = 'sensor-detail-icon';
      renderEntityIcon(icon, entity);

      const readout = document.createElement('div');
      readout.className = 'sensor-detail-readout';

      const value = document.createElement('span');
      value.className = 'sensor-detail-value';
      value.textContent = display?.value || utils.getEntityDisplayState(entity);
      readout.appendChild(value);

      if (display?.unit) {
        const unit = document.createElement('span');
        unit.className = 'sensor-detail-unit';
        unit.textContent = display.unit;
        readout.appendChild(unit);
      }

      summary.appendChild(icon);
      summary.appendChild(readout);
      body.appendChild(summary);

      // Once Home Assistant removes the entity, show it as unavailable, not the opening reading.
      let removed = false;
      // A sensor that reports every second would have a screen reader reading all day, so what is
      // spoken is a line apart from the readout, and it changes at most once in a few seconds.
      const announcer = document.createElement('div');
      announcer.className = 'sr-only';
      announcer.setAttribute('role', 'status');
      summary.appendChild(announcer);
      let announcedAt = 0;
      let announceTimer = null;
      let pendingAnnouncement = '';
      const announceReading = (text) => {
        pendingAnnouncement = text;
        if (announceTimer) return;
        const wait = Math.max(0, announcedAt + SENSOR_ANNOUNCE_INTERVAL_MS - Date.now());
        announceTimer = setTimeout(() => {
          announceTimer = null;
          announcedAt = Date.now();
          announcer.textContent = pendingAnnouncement;
        }, wait);
      };
      const refreshSummary = () => {
        const current = removed
          ? { ...entity, state: 'unavailable' }
          : state.STATES?.[entity.entity_id] || entity;
        const parts = isEntityAvailable(current) ? getQuickAccessSensorDisplayParts(current) : null;
        const text = parts?.text || utils.getEntityDisplayState(current);
        announceReading(text);
        value.textContent = parts?.value ?? text;
        let unit = readout.querySelector('.sensor-detail-unit');
        if (parts?.unit) {
          if (!unit) {
            unit = document.createElement('span');
            unit.className = 'sensor-detail-unit';
            readout.appendChild(unit);
          }
          unit.textContent = parts.unit;
        } else unit?.remove();
        renderEntityIcon(icon, current);
        modal.querySelector('h2').textContent = utils.getEntityDisplayName(current);
        showUnavailableDialogState(modal, current);
      };
      announceTimerToClear = () => clearTimeout(announceTimer);
      unsubscribe = followDeviceDialog(modal, entity, (next) => {
        removed = !next;
        refreshSummary();
      });
      refreshSummary();

      mountSensorHistoryDetail({
        body,
        modal,
        entity,
        websocket,
        normalize: normalizeSensorHistoryResponse,
        render: renderSensorDetailSparkline,
      });
      return;
    }

    dialogs.showToast(
      t('{{name}}: {{state}}', {
        name: utils.getEntityDisplayName(entity),
        state: utils.getEntityDisplayState(entity),
      }),
      'info',
      3000
    );
  } catch (error) {
    console.error('Error showing sensor details:', error);
  }
}

export { showSensorDetails };
