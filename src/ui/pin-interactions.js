/** Track pin gestures and release optimistic previews when commands settle. */
import state from '../state.js';
import { t } from '../i18n.js';
import {
  desktopPinControlInteractionState,
  getEntityDomain,
  clearDesktopPinControlInteraction,
} from './entities.js';
import { getDesktopPinCoverValue, applyDesktopPinCoverVisualState } from './pin-cover-state.js';

function requestDesktopPinFocusMain(entityId) {
  if (!entityId || !window?.electronAPI?.requestDesktopPinAction) return;
  window.electronAPI.requestDesktopPinAction(entityId, 'focus-main').catch((error) => {
    console.error('Error focusing main widget from desktop pin:', error);
  });
}

// The viewer is a dialog far larger than a pin window, so the main window opens it.
function requestDesktopPinOpenDetails(entityId) {
  if (!entityId || !window?.electronAPI?.requestDesktopPinAction) return;
  window.electronAPI.requestDesktopPinAction(entityId, 'open-details').catch((error) => {
    console.error('Error opening details from desktop pin:', error);
  });
}

function setDesktopPinControlInteraction(entityId, nextState = {}) {
  if (!entityId) return null;
  const current = desktopPinControlInteractionState.get(entityId) || {};
  const merged = { ...current, ...nextState };
  if (nextState.active && current.releaseTimer) {
    clearTimeout(current.releaseTimer);
    merged.releaseTimer = null;
  }
  desktopPinControlInteractionState.set(entityId, merged);
  return merged;
}

function scheduleDesktopPinControlInteractionRelease(entityId, delayMs = 300) {
  if (!entityId) return;
  const current = desktopPinControlInteractionState.get(entityId);
  if (!current) return;
  if (current.releaseTimer) {
    clearTimeout(current.releaseTimer);
  }
  const releaseTimer = setTimeout(() => {
    clearDesktopPinControlInteraction(entityId);
    // The last position report may have arrived under the preview. A stopped
    // cover need not send another event after this timer expires.
    if (getEntityDomain(entityId) === 'cover') {
      const live = state.STATES?.[entityId];
      if (!live || live.state === 'unavailable') return;
      document.querySelectorAll('.desktop-pin-cover-control').forEach((root) => {
        if (root.dataset.entityId === entityId)
          applyDesktopPinCoverVisualState(root, getDesktopPinCoverValue(live));
      });
    }
  }, delayMs);
  desktopPinControlInteractionState.set(entityId, {
    ...current,
    active: false,
    releaseTimer,
  });
}

function stopDesktopPinEvent(event, preventDefault = true) {
  if (!event) return;
  if (preventDefault && typeof event.preventDefault === 'function') {
    event.preventDefault();
  }
  if (typeof event.stopPropagation === 'function') {
    event.stopPropagation();
  }
}

function bindDesktopPinButton(button, handler, options = {}) {
  if (!button || typeof handler !== 'function') return;
  const pointerEvents = options.pointerEvents || ['pointerdown', 'mousedown'];

  pointerEvents.forEach((eventName) => {
    button.addEventListener(
      eventName,
      (event) => {
        stopDesktopPinEvent(event, true);
      },
      true
    );
  });

  button.addEventListener(
    'click',
    (event) => {
      stopDesktopPinEvent(event, true);
      handler(event);
    },
    true
  );
}

function bindDesktopPinSlider(
  slider,
  { entityId, getImmediateValue, applyVisualValue, queueValue, releaseDelayMs = 320 }
) {
  if (
    !slider ||
    !entityId ||
    typeof getImmediateValue !== 'function' ||
    typeof queueValue !== 'function'
  ) {
    return;
  }

  slider.addEventListener(
    'pointerdown',
    (event) => {
      stopDesktopPinEvent(event, false);
      setDesktopPinControlInteraction(entityId, {
        active: true,
        value: getImmediateValue(slider),
      });
    },
    true
  );

  ['pointerdown', 'mousedown', 'click'].forEach((eventName) => {
    slider.addEventListener(
      eventName,
      (event) => {
        stopDesktopPinEvent(event, false);
      },
      true
    );
  });

  slider.addEventListener('input', (event) => {
    stopDesktopPinEvent(event, false);
    const nextValue = getImmediateValue(event.target);
    setDesktopPinControlInteraction(entityId, {
      active: true,
      value: nextValue,
    });
    if (typeof applyVisualValue === 'function') {
      applyVisualValue(nextValue);
    }
    queueValue(nextValue);
  });

  ['change', 'pointerup', 'pointercancel'].forEach((eventName) => {
    slider.addEventListener(
      eventName,
      () => {
        scheduleDesktopPinControlInteractionRelease(entityId, releaseDelayMs);
      },
      true
    );
  });
}

// The power button is an icon, so the state it shows is its label and tooltip. It names the state
// rather than the action, which keeps it out of aria-pressed (an "On" button that is pressed would
// be read twice).
function setDesktopPinPowerButtonState(button, isOn) {
  const label = isOn ? t('On') : t('Off');
  button.dataset.active = isOn ? 'true' : 'false';
  button.setAttribute('aria-label', label);
  button.title = label;
}

export {
  requestDesktopPinFocusMain,
  requestDesktopPinOpenDetails,
  setDesktopPinControlInteraction,
  scheduleDesktopPinControlInteractionRelease,
  stopDesktopPinEvent,
  bindDesktopPinButton,
  bindDesktopPinSlider,
  setDesktopPinPowerButtonState,
};
