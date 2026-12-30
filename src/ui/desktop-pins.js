/** Choose a pin control, patch live readings and forward commands to the main window. */
import state from '../state.js';
import alertSnooze from '../alert-snooze.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import { hasLiveState } from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { getLocaleState, t } from '../i18n.js';
import { renderEntityIcon } from '../entity-icons.js';
import desktopPinSupport from '../desktop-pin-support.cjs';
import {
  describeEntity,
  getEntityDomain,
  runEntityAction,
  getEntityForDisplay,
  handleServiceError,
  serializeDesktopPinActionError,
  normalizeDesktopPinActionResult,
  respondToDesktopPinActionRequest,
} from './entities.js';
import { camera } from './camera-playback.js';
import {
  getDesktopPinTextSize,
  getDesktopPinNameSize,
  isDesktopPinIconShown,
  applyDesktopPinAppearanceOptions,
  getDesktopPinSupportProfile,
} from './tile-options.js';
import {
  updateExistingDesktopPinLightControl,
  createDesktopPinLightControlElement,
} from './pin-light.js';
import { syncDesktopPinPanelName, syncDesktopPinPanelRootState } from './pin-layout.js';
import {
  createDesktopPinClimateControlElement,
  updateExistingDesktopPinClimateControl,
} from './pin-climate.js';
import { fitDesktopPinRows } from './pin-fit.js';
import {
  createDesktopPinFanControlElement,
  updateExistingDesktopPinFanControl,
} from './pin-fan.js';
import {
  createDesktopPinCoverControlElement,
  updateExistingDesktopPinCoverControl,
} from './pin-cover.js';
import {
  getDesktopPinMediaValue,
  applyDesktopPinMediaVisualState,
  createDesktopPinMediaControlElement,
  updateExistingDesktopPinMediaControl,
} from './pin-media.js';
import {
  createDesktopPinSceneControlElement,
  updateExistingDesktopPinSceneControl,
} from './pin-scenes.js';
import {
  createDesktopPinToggleEntityControlElement,
  updateExistingDesktopPinToggleEntityControl,
  createDesktopPinCameraControlElement,
  mountDesktopPinCamera,
  updateExistingDesktopPinCameraControl,
  createDesktopPinSensorControlElement,
  updateExistingDesktopPinSensorControl,
  getDesktopPinTimerDisplay,
  createDesktopPinTimerControlElement,
  updateExistingDesktopPinTimerControl,
  createDesktopPinActionControlElement,
  updateExistingDesktopPinActionControl,
  createDesktopPinNumericControlElement,
  updateExistingDesktopPinNumericControl,
  queueDesktopPinEnumSelection,
  createDesktopPinEnumControlElement,
  updateExistingDesktopPinEnumControl,
  createDesktopPinPresenceControlElement,
  updateExistingDesktopPinPresenceControl,
  createDesktopPinWeatherControlElement,
  updateExistingDesktopPinWeatherControl,
  getDesktopPinVacuumActionConfig,
  runDesktopPinVacuumAction,
  createDesktopPinVacuumControlElement,
  updateExistingDesktopPinVacuumControl,
} from './pin-entities.js';
import { showSensorDetails } from './sensor-details.js';
import { showMediaDetail } from './media-details.js';
import { toggleEntity } from './commands.js';
import { executeEntityPrimaryAction, openEntityControls } from './actions.js';
import { openEntityActivityTimeline } from './timeline.js';
import { showBrightnessSlider } from './light.js';
import { showClimateControls } from './climate.js';
import { showFanControls } from './fan.js';
import { showCoverControls } from './cover.js';

function updateExistingDesktopPinFallbackControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-fallback-control') || !entity?.entity_id) {
    return false;
  }

  syncDesktopPinPanelRootState(root, entity, {
    domain: getEntityDomain(entity.entity_id),
  });

  const displayState = utils.getEntityDisplayState(entity);

  syncDesktopPinPanelName(root, entity);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = utils.getEntityTypeDescription(entity);

  const kpi = root.querySelector('.desktop-pin-panel-kpi');
  if (kpi) kpi.textContent = displayState;

  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);

  const value = root.querySelector('.desktop-pin-panel-value');
  if (value) value.textContent = displayState;

  return true;
}

function updateExistingDesktopPinPanelControl(root, entity) {
  if (!root || !entity?.entity_id) return false;
  if (root.classList.contains('desktop-pin-light-control'))
    return updateExistingDesktopPinLightControl(root, entity);
  if (root.classList.contains('desktop-pin-climate-control'))
    return updateExistingDesktopPinClimateControl(root, entity);
  if (root.classList.contains('desktop-pin-fan-control'))
    return updateExistingDesktopPinFanControl(root, entity);
  if (root.classList.contains('desktop-pin-cover-control'))
    return updateExistingDesktopPinCoverControl(root, entity);
  if (root.classList.contains('desktop-pin-media-control'))
    return updateExistingDesktopPinMediaControl(root, entity);
  if (root.classList.contains('desktop-pin-scene-control'))
    return updateExistingDesktopPinSceneControl(root, entity);
  if (root.classList.contains('desktop-pin-toggle-control'))
    return updateExistingDesktopPinToggleEntityControl(root, entity);
  if (root.classList.contains('desktop-pin-action-control'))
    return updateExistingDesktopPinActionControl(root, entity);
  if (root.classList.contains('desktop-pin-numeric-control'))
    return updateExistingDesktopPinNumericControl(root, entity);
  if (root.classList.contains('desktop-pin-enum-control'))
    return updateExistingDesktopPinEnumControl(root, entity);
  if (root.classList.contains('desktop-pin-presence-control'))
    return updateExistingDesktopPinPresenceControl(root, entity);
  if (root.classList.contains('desktop-pin-weather-control'))
    return updateExistingDesktopPinWeatherControl(root, entity);
  if (root.classList.contains('desktop-pin-vacuum-control'))
    return updateExistingDesktopPinVacuumControl(root, entity);
  if (root.classList.contains('desktop-pin-camera-control'))
    return updateExistingDesktopPinCameraControl(root, entity);
  if (root.classList.contains('desktop-pin-sensor-control'))
    return updateExistingDesktopPinSensorControl(root, entity);
  if (root.classList.contains('desktop-pin-timer-control'))
    return updateExistingDesktopPinTimerControl(root, entity);
  if (root.classList.contains('desktop-pin-fallback-control'))
    return updateExistingDesktopPinFallbackControl(root, entity);
  return false;
}

// The support module's reasons are English sentences built around the domain name, so the
// message is phrased here where it can be translated.
function getDesktopPinUnsupportedMessage(entityId) {
  const domain = getEntityDomain(entityId);
  return domain
    ? t('The “{{domain}}” domain does not have a desktop-pin profile yet.', { domain })
    : t('Desktop pin not supported yet');
}

function createDesktopPinControlElement(entity) {
  try {
    const resolvedEntity = getEntityForDisplay(entity);
    if (!resolvedEntity?.entity_id) {
      return document.createElement('div');
    }
    const supportProfile = getDesktopPinSupportProfile(resolvedEntity);

    switch (supportProfile.family) {
      case 'light':
        return createDesktopPinLightControlElement(resolvedEntity);
      case 'climate':
        return createDesktopPinClimateControlElement(resolvedEntity);
      case 'fan':
        return createDesktopPinFanControlElement(resolvedEntity);
      case 'cover':
        return createDesktopPinCoverControlElement(resolvedEntity);
      case 'media':
        return createDesktopPinMediaControlElement(resolvedEntity);
      case 'camera':
        return createDesktopPinCameraControlElement(resolvedEntity);
      case 'timer':
        return createDesktopPinTimerControlElement(resolvedEntity);
      case 'sensor':
        return createDesktopPinSensorControlElement(resolvedEntity);
      case 'scene':
        return createDesktopPinSceneControlElement(resolvedEntity);
      case 'toggle':
        return createDesktopPinToggleEntityControlElement(resolvedEntity);
      case 'action':
        return createDesktopPinActionControlElement(resolvedEntity);
      case 'numeric':
        return createDesktopPinNumericControlElement(resolvedEntity);
      case 'enum':
        return createDesktopPinEnumControlElement(resolvedEntity);
      case 'presence':
        return createDesktopPinPresenceControlElement(resolvedEntity);
      case 'weather':
        return createDesktopPinWeatherControlElement(resolvedEntity);
      case 'vacuum':
        return createDesktopPinVacuumControlElement(resolvedEntity);
      default:
        return document.createElement('div');
    }
  } catch (error) {
    console.error('Error creating desktop pin control element:', error);
    return document.createElement('div');
  }
}

function isDesktopPinUnavailableState(entity) {
  const normalizedState =
    typeof entity?.state === 'string' ? entity.state.trim().toLowerCase() : '';
  if (normalizedState === 'unavailable') {
    return true;
  }

  if (normalizedState !== 'unknown') {
    return false;
  }

  const domain = getEntityDomain(entity?.entity_id);
  const supportProfile = getDesktopPinSupportProfile(entity || '');
  return (
    domain !== 'scene' &&
    domain !== 'script' &&
    supportProfile.family !== 'action' &&
    supportProfile.family !== 'presence'
  );
}

function getDesktopPinFallbackDescriptor(
  entityId,
  entity,
  {
    hasSnapshot = false,
    waitingMessage = t('Waiting for live Home Assistant data...'),
    connectionIssue = '',
  } = {}
) {
  const customName = entityId ? state.CONFIG?.customEntityNames?.[entityId] : '';
  const fallbackName =
    customName ||
    (entityId && entityId.includes('.') ? entityId.split('.')[1].replace(/_/g, ' ') : '') ||
    t('Pinned tile');
  const label = entity ? utils.getEntityDisplayName(entity) : fallbackName;
  const normalizedConnectionIssue =
    typeof connectionIssue === 'string' ? connectionIssue.trim() : '';
  const supportProfile = getDesktopPinSupportProfile(entity || entityId);

  if (!entityId) {
    return {
      state: 'no-entity',
      label: t('Pinned tile'),
      kicker: t('Pin setup'),
      title: t('No entity selected'),
      detail: t('Choose an entity in the main widget and pin it again.'),
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (normalizedConnectionIssue) {
    return {
      state: 'disconnected',
      label,
      kicker: t('Connection issue'),
      title: t('Home Assistant unavailable'),
      detail: normalizedConnectionIssue,
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (!supportProfile.supported) {
    return {
      state: 'unsupported',
      label,
      kicker: t('Unsupported'),
      title: t('Desktop pin not supported yet'),
      // The shared support profile's reason is English-only; with an entity ID the only one it
      // gives is the missing domain profile, so the fallback words that one itself.
      detail: t('The “{{domain}}” domain does not have a desktop-pin profile yet.', {
        domain: supportProfile.domain || 'unknown',
      }),
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (!entity) {
    if (hasSnapshot) {
      return {
        state: 'missing',
        label,
        kicker: t('Missing entity'),
        title: t('Pinned entity not found'),
        detail: t(
          'This tile could not find its entity in the latest Home Assistant data. It may have been renamed, removed, or is no longer exposed.'
        ),
        showFocusMain: true,
        canOpen: false,
      };
    }

    return {
      state: 'waiting',
      label,
      kicker: t('Connecting'),
      title: t('Waiting for first live update'),
      detail: waitingMessage,
      showFocusMain: true,
      canOpen: false,
    };
  }

  if (isDesktopPinUnavailableState(entity)) {
    return {
      state: 'unavailable',
      label,
      kicker: t('Unavailable'),
      // The kicker already says "Unavailable"; the name and one plain sentence fit a small pin.
      title: label,
      detail: t("Home Assistant can't reach it right now."),
      showFocusMain: true,
      canOpen: false,
    };
  }

  return null;
}

function syncDesktopPinFallbackActions({ showFocusMain = false } = {}) {
  const focusBtn = document.getElementById('desktop-pin-focus-btn');
  if (focusBtn) {
    focusBtn.disabled = !showFocusMain;
    focusBtn.setAttribute('aria-disabled', showFocusMain ? 'false' : 'true');
  }

  const focusActions = document.getElementById('desktop-pin-empty-actions');
  if (focusActions) {
    focusActions.classList.toggle('hidden', !showFocusMain);
  }
}

function renderDesktopPinFallbackSurface(emptyState, fallback) {
  if (!emptyState || !fallback) return;
  emptyState.dataset.state = fallback.state;

  const kicker = emptyState.querySelector('#desktop-pin-empty-kicker');
  const title = emptyState.querySelector('#desktop-pin-empty-title');
  const copy = emptyState.querySelector('#desktop-pin-empty-copy');

  if (kicker) kicker.textContent = fallback.kicker;
  if (title) title.textContent = fallback.title;
  if (copy) {
    copy.textContent = fallback.detail;
    // Small pins clamp the detail to a few lines; hovering still shows all of it.
    copy.title = fallback.detail;
  }

  emptyState.classList.remove('hidden');
}

function renderDesktopPinTileInto({
  containerId,
  emptyStateId,
  labelId,
  entityId,
  entity,
  interactive = true,
  emptyMessage = t('Waiting for live Home Assistant data...'),
  hasSnapshot = false,
  connectionIssue = '',
}) {
  const container = document.getElementById(containerId);
  const emptyState = document.getElementById(emptyStateId);
  const label = labelId ? document.getElementById(labelId) : null;
  if (!container || !emptyState) return;

  const setContentVisibility = (isHidden) => {
    container.classList.toggle('hidden', isHidden);
    if (isHidden) {
      container.setAttribute('aria-hidden', 'true');
      return;
    }
    container.removeAttribute('aria-hidden');
  };

  const fallback = getDesktopPinFallbackDescriptor(entityId, entity, {
    hasSnapshot,
    waitingMessage: emptyMessage,
    connectionIssue,
  });

  const existingControl = entity?.entity_id
    ? container.querySelector(`.control-item[data-entity-id="${entity.entity_id}"]`)
    : null;

  if (label) {
    if (fallback?.label) {
      label.textContent = fallback.label;
    } else {
      const liveEntity = entity || state.STATES?.[entityId];
      label.textContent = liveEntity
        ? utils.getEntityDisplayName(liveEntity)
        : entityId || t('Pinned tile');
    }
  }

  const previousCamera = container.querySelector('.desktop-pin-camera-control');
  if (fallback) {
    if (previousCamera) camera.disposeCameraPreview?.(previousCamera);
    container.innerHTML = '';
    setContentVisibility(true);
    renderDesktopPinFallbackSurface(emptyState, fallback);
    syncDesktopPinFallbackActions({
      showFocusMain: fallback.showFocusMain && interactive,
    });
    return;
  }

  setContentVisibility(false);
  emptyState.classList.add('hidden');
  delete emptyState.dataset.state;
  syncDesktopPinFallbackActions({
    showFocusMain: false,
  });
  const localeKey = getDesktopPinLocaleKey();
  if (
    existingControl &&
    existingControl.dataset.localeKey === localeKey &&
    updateExistingDesktopPinPanelControl(existingControl, entity)
  ) {
    fitDesktopPinRows(container);
    return;
  }
  if (previousCamera) camera.disposeCameraPreview?.(previousCamera);
  container.innerHTML = '';
  const control = createDesktopPinControlElement(entity);
  control.dataset.localeKey = localeKey;
  if (interactive) {
    control.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      Promise.resolve(
        window?.electronAPI?.requestDesktopPinAction?.(entity.entity_id, 'show-context-menu')
      ).catch((error) => {
        console.error('Error opening desktop pin menu:', error);
      });
    });
  } else {
    control.style.pointerEvents = 'none';
  }
  container.appendChild(control);
  if (interactive && control.classList.contains('desktop-pin-camera-control')) {
    mountDesktopPinCamera(control, entity);
  }
  fitDesktopPinRows(container);
}

let desktopPinLocaleMessages = null;

let desktopPinLocaleKey = '';

// Pins update in place, which keeps static labels; a different catalog must rebuild the tile.
function getDesktopPinLocaleKey() {
  const { activeLocale, messages } = getLocaleState();
  if (messages !== desktopPinLocaleMessages) {
    desktopPinLocaleMessages = messages;
    desktopPinLocaleKey = `${activeLocale}|${Object.keys(messages || {}).length}`;
  }
  return desktopPinLocaleKey;
}

function renderDesktopStrip(strip, options) {
  const container = document.getElementById('desktop-pin-content');
  if (!container) return;
  document.getElementById('desktop-pin-empty')?.classList.add('hidden');
  container.classList.remove('hidden');
  container.removeAttribute('aria-hidden');
  container.dataset.strip = strip.orientation;
  // Keep buttons in place across live readings so a press or keyboard focus survives a refresh.
  dialogs.renderKeepingFocus(container, () => {
    const buttons = new Map(
      Array.from(container.children, (child) => [child.dataset.entityId, child])
    );
    strip.entityIds.forEach((id, index) => {
      let button = buttons.get(id);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'strip-tile';
        button.dataset.entityId = id;
        button.dataset.focusKey = id;
        button.innerHTML =
          '<span class="strip-icon" aria-hidden="true"></span><span class="strip-name"></span><strong></strong>';
        button.addEventListener('click', () => {
          if (button.getAttribute('aria-disabled') === 'true' || container.hasAttribute('inert'))
            return;
          window.electronAPI
            .requestDesktopPinAction(id, 'strip-primary')
            .catch((error) => console.error('Desktop strip action failed', error));
        });
      }
      buttons.delete(id);
      if (container.children[index] !== button)
        container.insertBefore(button, container.children[index] || null);
      const entity = state.STATES?.[id];
      const fallback = getDesktopPinFallbackDescriptor(id, entity, options);
      const name = fallback?.label || utils.getEntityDisplayName(entity);
      const timer = !fallback && desktopPinSupport.isTimerLikeEntity(entity);
      button.toggleAttribute('data-strip-timer', timer);
      const reading = fallback
        ? fallback.kicker
        : timer
          ? getDesktopPinTimerDisplay(entity)
          : utils.getEntityDisplayState(entity);
      button.dataset.pinTextSize = getDesktopPinTextSize(id);
      button.dataset.pinNameSize = getDesktopPinNameSize(id);
      button.dataset.status = fallback?.state || entity.state;
      button.setAttribute('aria-disabled', String(!!fallback));
      button.title = [name, reading, fallback?.detail].filter(Boolean).join(' — ');
      button.querySelector('.strip-name').textContent = name;
      button.querySelector('strong').textContent = reading;
      const icon = button.querySelector('.strip-icon');
      icon.hidden = !entity || !isDesktopPinIconShown(id);
      if (!icon.hidden) renderEntityIcon(icon, entity);
    });
    buttons.forEach((button) => button.remove());
  });
}

function renderDesktopPinnedTile(entityId, entity = null, options = {}) {
  applyDesktopPinAppearanceOptions(entityId);
  renderDesktopPinTileInto({
    containerId: 'desktop-pin-content',
    emptyStateId: 'desktop-pin-empty',
    labelId: null,
    entityId,
    entity,
    interactive: true,
    hasSnapshot: !!options?.hasSnapshot,
    connectionIssue: options?.connectionIssue || '',
  });
}

function getRenderedDesktopPinTile() {
  const container = document.getElementById('desktop-pin-content');
  if (!container || container.classList.contains('hidden')) return null;
  return container.querySelector('.control-item[data-entity-id]');
}

/**
 * Tick cadence for a desktop pin window. Timers and playing media are drawn from the
 * clock rather than from entity updates, so they need a local tick to stay live.
 */
function getDesktopPinTickTargets(entityId = '') {
  const tile = getRenderedDesktopPinTile();
  const resolvedEntityId = tile?.dataset?.entityId || entityId;
  const entity = resolvedEntityId ? state.STATES?.[resolvedEntityId] : null;

  const hasTimer =
    (!!entity && !!tile?.classList.contains('desktop-pin-timer-control')) ||
    !!document.querySelector('[data-strip-timer]');
  const mediaEntity =
    entity && tile?.classList.contains('desktop-pin-media-control') && entity.state === 'playing'
      ? entity
      : null;

  return {
    timeVisible: false,
    hasVisibleTimers: hasTimer,
    mediaEntity,
    hasLiveDisplays: hasTimer || !!mediaEntity,
  };
}

/**
 * Repaints the clock-derived parts of a pinned tile without rebuilding it, so
 * countdowns and media progress keep moving between entity updates.
 */
function updateDesktopPinLiveDisplays() {
  try {
    document.querySelectorAll('[data-strip-timer]').forEach((button) => {
      const timer = state.STATES?.[button.dataset.entityId];
      if (timer) button.querySelector('strong').textContent = getDesktopPinTimerDisplay(timer);
    });
    const tile = getRenderedDesktopPinTile();
    if (!tile) return;

    const entity = state.STATES?.[tile.dataset.entityId];
    if (!entity) return;

    if (tile.classList.contains('desktop-pin-timer-control')) {
      updateExistingDesktopPinTimerControl(tile, entity);
      return;
    }

    if (tile.classList.contains('desktop-pin-media-control')) {
      applyDesktopPinMediaVisualState(tile, getDesktopPinMediaValue(entity));
    }
  } catch (error) {
    console.error('Error updating desktop pin live displays:', error);
  }
}

function handleDesktopPinActionRequest({ entityId, action, payload = {}, requestId = null } = {}) {
  const sendResponse = (response) => respondToDesktopPinActionRequest(requestId, response);

  try {
    const resolvedEntityId = utils.resolveEntityId(entityId, state.STATES) || entityId;
    if (action === 'snooze-alert') {
      if (!resolvedEntityId) {
        sendResponse({ success: false, error: { message: t('Entity is not available') } });
        return;
      }
      alertSnooze.snooze(resolvedEntityId, payload?.durationMs);
      const targetEntity = state.STATES?.[resolvedEntityId];
      const name = targetEntity ? utils.getEntityDisplayName(targetEntity) : resolvedEntityId;
      dialogs.showToast(t('Snoozed alerts for {{name}} for 1 hour', { name }), 'info', 3000);
      sendResponse({ success: true });
      return;
    }
    const entity = state.STATES?.[resolvedEntityId];
    if (!entity) {
      sendResponse({
        success: false,
        error: { message: t('Entity is not available') },
      });
      return;
    }
    const supportProfile = getDesktopPinSupportProfile(entity);

    switch (action) {
      case 'strip-primary':
        if (!hasLiveState(resolvedEntityId) || !describeEntity(entity).available) break;
        if (describeEntity(entity).click === 'none') openEntityActivityTimeline(entity);
        else executeEntityPrimaryAction(entity, { source: 'desktop-strip' });
        break;
      case 'strip-controls':
        if (!openEntityControls(entity)) openEntityActivityTimeline(entity);
        break;
      case 'service-call': {
        const domain =
          typeof payload?.domain === 'string' && payload.domain.trim()
            ? payload.domain.trim()
            : getEntityDomain(entity.entity_id);
        const serviceName = typeof payload?.service === 'string' ? payload.service.trim() : '';
        const serviceData =
          payload?.serviceData && typeof payload.serviceData === 'object'
            ? payload.serviceData
            : {};

        if (!domain || !serviceName) {
          sendResponse({
            success: false,
            error: { message: t('Invalid service call request') },
          });
          return;
        }

        websocket
          .callService(domain, serviceName, {
            ...serviceData,
            entity_id: resolvedEntityId,
          })
          .then((result) => {
            sendResponse(normalizeDesktopPinActionResult(result));
          })
          .catch((error) => {
            handleServiceError(error, utils.getEntityDisplayName(entity));
            sendResponse({
              success: false,
              error: serializeDesktopPinActionError(error, `${domain}.${serviceName} failed`),
            });
          });
        return;
      }
      case 'entity-action': {
        // A pop-up alert card's button (src/alert-popup-windows.cjs). Only the main process asks
        // this, with an action the card was given when it opened; a pin's own requests cannot.
        const entityAction = typeof payload?.action === 'string' ? payload.action : '';
        runEntityAction(entity, entityAction).then((outcome) => {
          if (outcome.ok) {
            sendResponse({ success: true });
            return;
          }
          sendResponse({
            success: false,
            error: outcome.sent
              ? serializeDesktopPinActionError(outcome.error, `${entityAction} failed`)
              : { message: t('Entity is not available') },
          });
        });
        return;
      }
      case 'toggle':
        toggleEntity(entity);
        break;
      case 'trigger':
        if (supportProfile.family === 'action') runEntityAction(entity, 'trigger');
        break;
      case 'set-value':
        if (supportProfile.family === 'numeric') {
          runEntityAction(entity, 'set_value', Number(payload?.value));
        }
        break;
      case 'previous-option':
        if (supportProfile.family === 'enum') {
          queueDesktopPinEnumSelection(entity, 'previous');
        }
        break;
      case 'next-option':
        if (supportProfile.family === 'enum') {
          queueDesktopPinEnumSelection(entity, 'next');
        }
        break;
      case 'vacuum-primary':
        if (supportProfile.family === 'vacuum') {
          runDesktopPinVacuumAction(entity, getDesktopPinVacuumActionConfig(entity).primary);
        }
        break;
      case 'vacuum-secondary':
        if (supportProfile.family === 'vacuum') {
          runDesktopPinVacuumAction(entity, getDesktopPinVacuumActionConfig(entity).secondary);
        }
        break;
      case 'open-details':
        if (supportProfile.family === 'camera') {
          camera.openCamera(resolvedEntityId);
        } else if (supportProfile.family === 'sensor') {
          showSensorDetails(entity);
        } else if (supportProfile.family === 'light') {
          showBrightnessSlider(entity);
        } else if (supportProfile.family === 'climate') {
          showClimateControls(entity);
        } else if (supportProfile.family === 'fan') {
          showFanControls(entity);
        } else if (supportProfile.family === 'cover') {
          showCoverControls(entity);
        } else if (supportProfile.family === 'media') {
          showMediaDetail(entity);
        }
        break;
      case 'focus-main':
        // Focusing is handled by the main process before this event reaches the renderer.
        break;
      default:
        break;
    }
    sendResponse({ success: true });
  } catch (error) {
    console.error('Error handling desktop pin action request:', error);
    sendResponse({
      success: false,
      error: serializeDesktopPinActionError(error),
    });
  }
}

export {
  updateExistingDesktopPinPanelControl,
  getDesktopPinUnsupportedMessage,
  createDesktopPinControlElement,
  renderDesktopStrip,
  renderDesktopPinnedTile,
  getDesktopPinTickTargets,
  updateDesktopPinLiveDisplays,
  handleDesktopPinActionRequest,
};
