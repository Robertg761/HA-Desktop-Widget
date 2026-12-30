/** Open entity history and add activity shortcuts to device dialogs. */
import state from '../state.js';
import { openEntityTimelineModal } from '../entity-timeline.js';
import websocket from '../websocket.js';
import { t } from '../i18n.js';
import { setLineIconContent } from '../entity-icons.js';
import {
  entityDetailClosers,
  entityDetailModalClosers,
  ensureEntityCacheScope,
} from './entities.js';
import { followDeviceDialog } from './dialogs.js';

const TIMELINE_CLICK_DOMAINS = new Set(['binary_sensor', 'person', 'device_tracker', 'sun']);

function findOpenEntityTimelineDialog(entityId) {
  return [...document.querySelectorAll('.modal[data-timeline-entity-id]')].find(
    (modal) =>
      modal.dataset.timelineEntityId === entityId &&
      modal.isConnected &&
      !modal.classList.contains('modal-closing')
  );
}

function attachEntityTimelineHeaderButton(modal, entity) {
  const header = modal?.querySelector?.('.modal-header');
  const closeBtn = header?.querySelector?.('.close-btn');
  if (!header || !closeBtn || !entity?.entity_id) return;
  if (header.querySelector('.modal-header-activity-btn')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'modal-header-activity-btn';
  btn.title = t('View activity history');
  const icon = document.createElement('span');
  icon.className = 'modal-header-activity-icon';
  icon.setAttribute('aria-hidden', 'true');
  setLineIconContent(icon, 'activity');
  const label = document.createElement('span');
  label.className = 'modal-header-activity-label';
  label.textContent = t('Activity');
  btn.append(icon, label);
  btn.addEventListener('click', () => {
    openEntityActivityTimeline(state.STATES?.[entity.entity_id] || entity);
  });
  // The close button may sit in a wrapper inside the header, so insert beside it, wherever it is.
  closeBtn.parentNode.insertBefore(btn, closeBtn);
}

function openEntityActivityTimeline(entityOrId) {
  try {
    const entityId =
      typeof entityOrId === 'string'
        ? entityOrId
        : entityOrId && typeof entityOrId === 'object'
          ? entityOrId.entity_id
          : '';
    if (!entityId) return false;
    const liveEntity =
      state.STATES?.[entityId] ||
      (typeof entityOrId === 'object' && entityOrId
        ? entityOrId
        : { entity_id: entityId, state: 'unavailable', attributes: {} });

    const alreadyOpen = findOpenEntityTimelineDialog(entityId);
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

    ensureEntityCacheScope();
    let closeTimeline = () => {};
    let unsubscribe;
    const { modal, close } = openEntityTimelineModal({
      entity: liveEntity,
      websocket,
      subscribeEntity: state.subscribeEntity,
      getEntity: (id) => state.STATES?.[id],
      onClose: () => {
        unsubscribe?.();
        entityDetailClosers.delete(closeTimeline);
      },
    });
    closeTimeline = close;
    unsubscribe = followDeviceDialog(modal, liveEntity);
    entityDetailClosers.add(closeTimeline);
    entityDetailModalClosers.set(modal, closeTimeline);
    return true;
  } catch (error) {
    console.error('Error opening entity activity timeline:', error);
    return false;
  }
}

export { TIMELINE_CLICK_DOMAINS, attachEntityTimelineHeaderButton, openEntityActivityTimeline };
