/** Refresh visible dates, countdowns and live timer readings. */
import state from '../state.js';
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { getEntityDomain } from './entities.js';
import { hasVisibleTimerEntities } from './primary-cards.js';
import { updateEntityInUI } from './dashboard.js';

// Relative date labels depend on the local calendar day even when the HA state is unchanged.
// Visit mounted controls, including primary cards and desktop pins, instead of fetching states
// or rebuilding the dashboard. The existing update paths preserve focus and control identity.
function updateDateDisplays() {
  const entityIds = new Set(
    Array.from(
      document.querySelectorAll('.control-item[data-entity-id]'),
      (tile) => tile.dataset.entityId
    )
  );
  for (const entityId of entityIds) {
    const entity = state.STATES?.[entityId];
    const domain = getEntityDomain(entityId);
    if (!['sensor', 'date', 'datetime', 'input_datetime'].includes(domain)) continue;
    if (!/^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(entity?.state || '')) continue;
    if (utils.isTimerLikeSensor(entity)) continue;
    updateEntityInUI(entity);
  }
}

function updateTimerDisplays() {
  try {
    if (!hasVisibleTimerEntities) return;

    // Find all timer entities AND sensor entities with timer attributes in Quick Access
    const timerElements = document.querySelectorAll('.control-item.timer-entity');

    timerElements.forEach((timerEl) => {
      const entityId = timerEl.dataset.entityId;
      const entity = state.STATES[entityId];

      if (!entity) return;

      // Handle timer.* entities
      if (entityId.startsWith('timer.')) {
        if (entity.state !== 'active') return;

        // Calculate remaining time
        const finishesAt = entity.attributes?.finishes_at;
        if (!finishesAt) return;

        const endTime = new Date(finishesAt).getTime();
        const now = Date.now();
        const remaining = Math.max(0, Math.floor((endTime - now) / 1000));

        // Format as mm:ss or hh:mm:ss
        const hours = Math.floor(remaining / 3600);
        const minutes = Math.floor((remaining % 3600) / 60);
        const seconds = remaining % 60;

        let display;
        if (hours > 0) {
          display = `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        } else {
          display = `${minutes}:${String(seconds).padStart(2, '0')}`;
        }

        // Update the countdown display
        const countdownEl = timerEl.querySelector('.timer-countdown');
        if (countdownEl && countdownEl.textContent !== display) {
          countdownEl.textContent = display;
        }
      }
      // Handle sensor.* entities that are timers (like Google Kitchen Timer)
      else if (entityId.startsWith('sensor.')) {
        // Check for various timer end time attributes
        let finishesAt =
          entity.attributes?.finishes_at ||
          entity.attributes?.end_time ||
          entity.attributes?.finish_time;

        // If no attribute, check if state is a timestamp (Google Kitchen Timer uses state as timestamp)
        if (
          !finishesAt &&
          entity.state &&
          entity.state !== 'unavailable' &&
          entity.state !== 'unknown'
        ) {
          // Only treat as timestamp if it looks like a full ISO 8601 date-time string with time component
          // Require time component (YYYY-MM-DDTHH:mm or YYYY-MM-DD HH:mm) to avoid matching date-only sensors
          // This prevents matching calendar/date sensors showing "2025-12-25" and other date-only values
          const iso8601Pattern = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/;
          const looksLikeTimestamp = iso8601Pattern.test(entity.state);
          if (looksLikeTimestamp) {
            const stateTime = new Date(entity.state).getTime();
            if (!isNaN(stateTime)) {
              finishesAt = entity.state;
            }
          }
        }

        if (!finishesAt) return;

        // Check if timer is active (finishes_at is in the future)
        const endTime = new Date(finishesAt).getTime();
        const now = Date.now();

        if (endTime <= now) {
          // Timer finished
          const countdownEl = timerEl.querySelector('.timer-countdown');
          if (countdownEl) {
            countdownEl.textContent = t('Finished');
          }
          return;
        }

        const remaining = Math.max(0, Math.floor((endTime - now) / 1000));

        // Format as mm:ss or hh:mm:ss
        const hours = Math.floor(remaining / 3600);
        const minutes = Math.floor((remaining % 3600) / 60);
        const seconds = remaining % 60;

        let display;
        if (hours > 0) {
          display = `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        } else {
          display = `${minutes}:${String(seconds).padStart(2, '0')}`;
        }

        // Update the countdown display
        const countdownEl = timerEl.querySelector('.timer-countdown');
        if (countdownEl && countdownEl.textContent !== display) {
          countdownEl.textContent = display;
        }
      }
    });
  } catch {
    // Silent fail - timers will just show static state from entity updates
  }
}

export { updateDateDisplays, updateTimerDisplays };
