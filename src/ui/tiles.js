/** Construct dashboard tiles and patch existing controls as their state changes. */
import state from '../state.js';
import { bindQuickAdjust, syncQuickAdjust } from '../quick-adjust.js';
import * as utils from '../utils.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { createLineIcon, lineIconMarkup, renderEntityIcon } from '../entity-icons.js';
import { classifyRightNowEntity } from '../right-now.js';
import { getRendererHost } from '@hadw/renderer/host.js';
import { editState } from './edit-state.js';
import {
  describeEntity,
  getEntityDomain,
  sensorHistoryCache,
  emitUiDebug,
  entityActions,
  runEntityAction,
  getEntityForDisplay,
  shouldBlockInteraction,
  escapeHtmlAttribute,
  getDeviceTileStateText,
} from './entities.js';
import { isRightNowPageShowing, getTileMovePages } from './right-now.js';
import { getActiveQuickAccessEntityIds } from './pages.js';
import {
  getQuickAccessTileStateText,
  isQuickAccessTileReadOnly,
  getAlarmPanelHint,
  setQuickAccessTileStateLine,
  applyQuickAccessTileActiveState,
  linkTileStateReadout,
  getTileSpan,
} from './tile-status.js';
import {
  isTimerLikeSensorEntity,
  isQuickAccessTileValueSizeApplicable,
  getQuickAccessSensorDisplayParts,
  appendLiveSensorHistoryValue,
  renderSensorTileChart,
  fitSensorTileValue,
  observeSensorTileValueFit,
  mountSensorTileChart,
} from './sensors.js';
import {
  getQuickAccessTileValueSize,
  getQuickAccessCameraPreviewRefresh,
  applyQuickAccessTileColor,
  getDesktopPinSupportInfo,
} from './tile-options.js';
import { camera } from './camera-playback.js';
import {
  getTodoTileCountLabel,
  fetchTodoItems,
  renderTodoTileStateMarkup,
  getCalendarNextEventMarkup,
  renderCalendarTileStateMarkup,
} from './tasks.js';
import {
  canRepairUnavailableEntities,
  applyUnavailableRepairAffordance,
  openEntityRepairModal,
} from './repairs.js';
import { showSensorDetails } from './sensor-details.js';
import {
  setupLightControls,
  setupClimateControls,
  setupFanControls,
  setupCoverControls,
  setupMediaPlayerControls,
} from './gestures.js';
import { executeEntityPrimaryAction, openEntityControls } from './actions.js';
import { TIMELINE_CLICK_DOMAINS, openEntityActivityTimeline } from './timeline.js';

function updateExistingMediaPlayerControl(item, entity) {
  if (!item || !entity || !entity.entity_id || !entity.entity_id.startsWith('media_player.'))
    return false;
  if (item.dataset.desktopPin === 'true') return false;
  if (!item.classList.contains('media-player-entity')) return false;
  if (!item.querySelector('.control-icon') || !item.querySelector('.control-info')) return false;

  item.dataset.entityId = entity.entity_id;
  applyQuickAccessTileActiveState(item, entity);
  item.title = t('Click to play/pause, hold for controls');
  setupMediaPlayerControls(item, entity);
  syncQuickAdjust(item);
  return true;
}

function createControlElement(entity, options = {}) {
  try {
    const renderContext = options.context || 'default';
    const isQuickAccessContext = renderContext === 'quick-access';

    entity = getEntityForDisplay(entity);
    if (!entity) {
      return document.createElement('div');
    }

    const div = document.createElement('div');
    div.className = 'control-item';
    div.dataset.entityId = entity.entity_id;
    applyQuickAccessTileActiveState(div, entity);
    applyQuickAccessTileAccessibility(div, entity);
    if (!isQuickAccessContext) {
      div.tabIndex = 0;
      div.addEventListener('keydown', (event) => {
        if (
          (event.target !== div && !event.target.classList.contains('tile-primary-button')) ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey
        )
          return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        // One press, one action, however long the key is held.
        if (event.repeat || shouldBlockInteraction(div)) return;
        const liveEntity = state.STATES?.[entity.entity_id] || entity;
        if (event.shiftKey) openEntityControls(liveEntity);
        else executeEntityPrimaryAction(liveEntity, { source: 'primary-card-keyboard' });
      });
    }
    if (isQuickAccessContext && isQuickAccessTileValueSizeApplicable(entity)) {
      div.dataset.valueSize = getQuickAccessTileValueSize(entity.entity_id);
    }
    if (isQuickAccessContext) applyQuickAccessTileColor(div, entity.entity_id);
    div.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (div.dataset.desktopPin === 'true') {
        Promise.resolve(
          window?.electronAPI?.requestDesktopPinAction?.(entity.entity_id, 'show-context-menu')
        ).catch((error) => {
          console.error('Error opening desktop pin menu:', error);
        });
        return;
      }
      const supportInfo = getDesktopPinSupportInfo(entity);
      const rightNowContext = isRightNowPageShowing()
        ? { onRightNowPage: true, isAlarm: classifyRightNowEntity(entity) === 'alarms' }
        : {};
      const liveEntity = state.STATES?.[entity.entity_id] || entity;
      const rawEditId = liveEntity?.attributes?.id;
      const haEditId =
        typeof rawEditId === 'string'
          ? rawEditId.trim()
          : typeof rawEditId === 'number' && Number.isFinite(rawEditId)
            ? String(rawEditId)
            : '';
      const deepLinkContext = haEditId ? { haEditId } : {};
      Promise.resolve(
        getRendererHost().showEntityContextMenu?.(
          entity.entity_id,
          {
            ...supportInfo,
            ...rightNowContext,
            ...deepLinkContext,
            ...(isQuickAccessContext ? { stripCandidates: getActiveQuickAccessEntityIds() } : {}),
          },
          getTileMovePages(div)
        )
      ).catch((error) => {
        console.error('Error opening entity tile menu:', error);
      });
    });
    emitUiDebug('quick_access.create_control', {
      entityId: entity.entity_id,
      state: entity.state,
      domain: entity.entity_id.split('.')[0],
      attributes: {
        brightness: entity?.attributes?.brightness ?? null,
        percentage: entity?.attributes?.percentage ?? null,
      },
    });

    // Per-entity column span (default 2 for media, 1 otherwise)
    const span = getTileSpan(entity);
    div.dataset.span = String(span);
    try {
      div.style.gridColumn = `span ${span}`;
    } catch {
      /* no-op */
    }

    // Check if sensor is a timer (has finishes_at, end_time, finish_time, or duration attribute)
    // Google Kitchen Timer and other timer sensors might use different attribute names or have timestamp as state
    const isTimerSensor = isTimerLikeSensorEntity(entity);
    const isTimer = entity.entity_id.startsWith('timer.') || isTimerSensor;
    const domain = getEntityDomain(entity.entity_id);
    const { click } = describeEntity(entity);
    const cameraPreviewRefresh =
      isQuickAccessContext && domain === 'camera'
        ? getQuickAccessCameraPreviewRefresh(entity.entity_id)
        : 'off';
    const hasCameraPreview = cameraPreviewRefresh !== 'off';
    const hasLiveCameraPreview = cameraPreviewRefresh === 'live';

    // Handle different entity types (matching main branch)
    if (domain === 'camera') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, {
            source: 'quick-access-click',
            sourceElement: div,
          });
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (domain === 'sensor' && !isTimerSensor) {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('{{name}}: {{state}}', {
        name: utils.getEntityDisplayName(entity),
        state: utils.getEntityDisplayState(entity),
      });
    } else if (isTimer) {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (entity.entity_id.startsWith('light.')) {
      setupLightControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for brightness control'));
    } else if (entity.entity_id.startsWith('climate.')) {
      setupClimateControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for temperature control'));
    } else if (entity.entity_id.startsWith('fan.')) {
      setupFanControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for speed control'));
    } else if (entity.entity_id.startsWith('cover.')) {
      setupCoverControls(div, entity);
      div.title = getControlTileTitle(entity, t('Click to toggle, hold for position control'));
    } else if (entity.entity_id.startsWith('media_player.')) {
      div.title = t('Click to play/pause, hold for controls');
    } else if (domain === 'todo') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(state.STATES?.[entity.entity_id] || entity, {
            source: 'quick-access-click',
          });
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
      void fetchTodoItems(entity.entity_id).catch(() => {});
    } else if (domain === 'calendar') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(state.STATES?.[entity.entity_id] || entity, {
            source: 'quick-access-click',
          });
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (
      entity.entity_id.startsWith('button.') ||
      entity.entity_id.startsWith('input_button.')
    ) {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('Click to press {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (click === 'dialog') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div)) openEntityControls(entity);
      };
      div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (click === 'hint') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          dialogs.showToast(
            getAlarmPanelHint(state.STATES?.[entity.entity_id] || entity),
            'info',
            4000
          );
      };
      div.title = getAlarmPanelHint(entity);
    } else if (click === 'toggle' || click === 'activate') {
      div.onclick = () => {
        if (!shouldBlockInteraction(div))
          executeEntityPrimaryAction(entity, { source: 'quick-access-click' });
      };
      div.title = t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(entity) });
    } else if (TIMELINE_CLICK_DOMAINS.has(domain)) {
      div.dataset.timelineClickable = 'true';
      div.onclick = () => {
        if (!shouldBlockInteraction(div)) {
          openEntityActivityTimeline(state.STATES?.[entity.entity_id] || entity);
        }
      };
      div.title = t('Click to view activity for {{name}}', {
        name: utils.getEntityDisplayName(entity),
      });
    } else {
      div.title = t('{{name}}: {{state}}', {
        name: utils.getEntityDisplayName(entity),
        state: utils.getEntityDisplayState(entity),
      });
    }

    const name = utils.escapeHtml(utils.getEntityDisplayName(entity));
    // Not `state`: that is the shared state module, which the click handlers above read.
    const stateLabel = utils.escapeHtml(utils.getEntityDisplayState(entity));

    let stateDisplay = '';
    if (domain === 'sensor' && !isTimerSensor) {
      const sensorDisplay = isQuickAccessContext ? getQuickAccessSensorDisplayParts(entity) : null;

      if (sensorDisplay) {
        div.classList.add('sensor-entity', 'sensor-numeric-entity');
        div.title = t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(entity),
          state: sensorDisplay.text,
        });
        const sensorLabel = escapeHtmlAttribute(sensorDisplay.text);
        stateDisplay = `
        <div class="control-state control-sensor-readout" aria-label="${sensorLabel}">
          <span class="control-sensor-value" dir="auto">${utils.escapeHtml(sensorDisplay.value)}</span>
          ${sensorDisplay.unit ? `<span class="control-sensor-unit">${utils.escapeHtml(sensorDisplay.unit)}</span>` : ''}
        </div>
      `;
      } else {
        div.classList.add('sensor-entity');
        stateDisplay = `<div class="control-state">${stateLabel}</div>`;
      }
    } else if (isTimer) {
      const timerDisplay = utils.escapeHtml(
        utils.getTimerDisplay ? utils.getTimerDisplay(entity) : stateLabel
      );
      stateDisplay = `<div class="control-state timer-countdown">${timerDisplay}</div>`;
    } else if (['light', 'cover', 'fan', 'lock'].includes(domain)) {
      stateDisplay = `<div class="control-state">${utils.escapeHtml(getDeviceTileStateText(entity))}</div>`;
    } else if (entity.entity_id.startsWith('climate.')) {
      stateDisplay = `<div class="control-state">${utils.escapeHtml(utils.getEntityDisplayState(entity))}</div>`;
    } else if (entity.entity_id.startsWith('media_player.')) {
      // Media player state will be handled in setupMediaPlayerControls
      stateDisplay = '';
    } else if (domain === 'todo') {
      div.classList.add('todo-entity');
      stateDisplay = renderTodoTileStateMarkup(entity);
    } else if (domain === 'calendar') {
      div.classList.add('calendar-entity');
      stateDisplay = renderCalendarTileStateMarkup(entity);
    } else if (!hasCameraPreview) {
      const stateText = getQuickAccessTileStateText(entity);
      if (stateText) {
        stateDisplay = `<div class="control-state">${utils.escapeHtml(stateText)}</div>`;
      }
    }

    // Special layout for timer entities
    if (isTimer) {
      div.innerHTML = `
        <div class="control-icon timer-icon"></div>
        <div class="control-info timer-layout">
          <div class="control-name">${name}</div>
          ${stateDisplay}
        </div>
      `;
      div.classList.add('timer-entity');
      div.setAttribute('data-state', entity.state);
    } else if (entity.entity_id.startsWith('media_player.')) {
      // Media player layout will be handled in setupMediaPlayerControls
      div.innerHTML = `
        <div class="control-icon"></div>
        <div class="control-info">
          <div class="control-name">${name}</div>
          ${stateDisplay}
        </div>
      `;
      div.classList.add('media-player-entity');
    } else if (hasCameraPreview) {
      div.innerHTML = `
        <div class="camera-tile-visual" aria-hidden="true">
          <video class="camera-tile-preview-video" muted autoplay playsinline></video>
          <img class="camera-tile-preview-image" data-camera-buffer-active="true" data-camera-buffer-loaded="false" alt="" decoding="async">
          <img class="camera-tile-preview-image" data-camera-buffer-active="false" data-camera-buffer-loaded="false" alt="" decoding="async">
          <div class="camera-tile-fallback">
            <div class="control-icon"></div>
          </div>
          <div class="camera-tile-scrim"></div>
        </div>
        <div class="camera-tile-preview-badge" aria-hidden="true">
          <span class="camera-tile-preview-dot"></span>
          <span class="camera-tile-preview-badge-label">${utils.escapeHtml(hasLiveCameraPreview ? t('Live') : t('Snapshot'))}</span>
        </div>
        <div class="camera-tile-copy">
          <div class="control-name">${name}</div>
          <div class="control-state camera-tile-preview-status">${utils.escapeHtml(t(hasLiveCameraPreview ? 'Starting live stream...' : 'Loading snapshot...'))}</div>
        </div>
      `;
      div.classList.add('camera-entity', 'camera-preview-tile');
      div.dataset.cameraPreviewRefresh = cameraPreviewRefresh;
    } else {
      div.innerHTML = `
        <div class="control-icon"></div>
        <div class="control-info">
          <div class="control-name">${name}</div>
          ${stateDisplay}
        </div>
      `;
    }

    div.querySelectorAll('.control-icon').forEach((iconEl) => renderEntityIcon(iconEl, entity));

    if (['light', 'climate', 'fan', 'cover', 'media_player'].includes(domain)) {
      // Sibling native buttons expose both actions without nesting a button inside role=button.
      const primary = document.createElement('button');
      primary.type = 'button';
      primary.className = 'tile-primary-button';
      primary.tabIndex = isQuickAccessContext ? -1 : 0;
      div.appendChild(primary);
      const details = document.createElement('button');
      details.type = 'button';
      details.className = 'tile-details-button';
      details.title = t('Controls');
      details.appendChild(createLineIcon('sliders-horizontal'));
      details.setAttribute(
        'aria-label',
        t('Controls for {{name}}', { name: utils.getEntityDisplayName(entity) })
      );
      // A details click must never start the tile's hold timer or primary action.
      [
        'pointerdown',
        'pointerup',
        'mousedown',
        'mouseup',
        'touchstart',
        'touchend',
        'keydown',
        'keyup',
      ].forEach((type) => {
        details.addEventListener(type, (event) => event.stopPropagation());
      });
      details.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!shouldBlockInteraction(div)) openEntityControls(entity);
      });
      div.appendChild(details);
      if (isQuickAccessContext) {
        bindQuickAdjust(div, {
          blocked: () => editState.isReorganizeMode,
          run: runEntityAction,
          flush: entityActions.flush,
          view: getEntityForDisplay,
        });
      }
      applyQuickAccessTileAccessibility(div, entity);
    }

    // Setup special controls after HTML is set
    if (entity.entity_id.startsWith('media_player.')) {
      setupMediaPlayerControls(div, entity);
      // Auto-fit removed - long lines end in a CSS ellipsis and carry the full text as a tooltip
    }
    if (isQuickAccessContext && div.classList.contains('sensor-numeric-entity')) {
      mountSensorTileChart(div, entity);
      observeSensorTileValueFit(div);
    }
    if (hasCameraPreview) {
      camera.mountCameraPreview(div, entity.entity_id, cameraPreviewRefresh);
    }

    applyQuickAccessTileAccessibility(div, entity);

    if (!isQuickAccessContext && !div.querySelector('.tile-primary-button')) div.tabIndex = 0;

    return div;
  } catch (error) {
    console.error('Error creating control element:', error);
    return document.createElement('div');
  }
}

/**
 * Create an unavailable entity element for favorited entities that no longer exist
 * @param {string} entityId - The entity ID that is unavailable
 * @returns {HTMLElement} - The unavailable entity element
 */
function createUnavailableElement(entityId) {
  try {
    const div = document.createElement('div');
    div.className = 'control-item unavailable-entity';
    div.dataset.entityId = entityId;
    div.dataset.span = '1';
    div.style.gridColumn = 'span 1';

    // Get custom name if available, otherwise use entity ID
    const customName = state.CONFIG.customEntityNames?.[entityId];
    const objectId = entityId.includes('.') ? entityId.split('.')[1] : entityId;
    const displayName = customName || objectId.replace(/_/g, ' ');
    applyQuickAccessTileAccessibility(div, {
      entity_id: entityId,
      attributes: { friendly_name: displayName },
    });

    div.innerHTML = `
      <div class="control-icon unavailable-icon" data-icon-kind="line">${lineIconMarkup('triangle-alert')}</div>
      <div class="control-info">
        <div class="control-name">${utils.escapeHtml(displayName)}</div>
        <div class="control-state unavailable-state"></div>
      </div>
    `;

    applyUnavailableRepairAffordance(div, entityId, displayName);
    div.addEventListener('click', () => {
      if (editState.isReorganizeMode || !canRepairUnavailableEntities()) return;
      openEntityRepairModal(entityId);
    });
    emitUiDebug('quick_access.create_unavailable', { entityId });

    return div;
  } catch (error) {
    console.error('Error creating unavailable element:', error);
    return document.createElement('div');
  }
}

// A tile that opens controls has an instruction for its tooltip. The name leads it, so a name the
// tile cuts short (it stops at two lines) can still be read in full. The instruction goes through
// the existing '{{name}}: {{state}}' string as its `state`, on purpose: it is already translated in
// every language pack, so a new string would leave each pack to catch up. Keep the placeholder
// names, which the packs spell out.
function getControlTileTitle(entity, hint) {
  return t('{{name}}: {{state}}', { name: utils.getEntityDisplayName(entity), state: hint });
}

function applyQuickAccessTileAccessibility(div, entity) {
  if (!div || !entity?.entity_id) return;
  const readOnly = isQuickAccessTileReadOnly(entity, div);
  // The stylesheet keeps a tile that does nothing from looking pressable (no pointer, no hover
  // lift, no press shrink).
  if (readOnly) div.dataset.readonly = 'true';
  else delete div.dataset.readonly;
  applyQuickAccessDeviceActions(div, utils.getEntityDisplayName(entity));
}

// The same actions on first draw and after Done, using the name and state on the tile now.
function applyQuickAccessDeviceActions(div, name) {
  const primary = div.querySelector('.tile-primary-button');
  const readOnly = div.dataset.readonly === 'true';
  div.setAttribute('role', primary || readOnly ? 'group' : 'button');
  div.setAttribute('aria-label', name);
  if (primary) {
    div.removeAttribute('tabindex');
    div.removeAttribute('aria-keyshortcuts');
    primary.setAttribute('aria-label', name);
    primary.setAttribute('aria-keyshortcuts', 'Enter Space Shift+Enter');
    div
      .querySelector('.tile-details-button')
      ?.setAttribute('aria-label', t('Controls for {{name}}', { name }));
  } else {
    div.setAttribute('tabindex', '-1');
    // Only tiles with a Controls button advertise Shift+Enter.
    if (readOnly) div.removeAttribute('aria-keyshortcuts');
    else div.setAttribute('aria-keyshortcuts', 'Enter Space');
  }
  linkTileStateReadout(div);
}

function updateExistingUnavailableControl(div, entityId) {
  if (!div || !div.classList.contains('unavailable-entity')) return false;
  const customName = state.CONFIG.customEntityNames?.[entityId];
  const objectId = entityId.includes('.') ? entityId.split('.')[1] : entityId;
  const displayName = customName || objectId.replace(/_/g, ' ');
  div.dataset.entityId = entityId;
  const name = div.querySelector('.control-name');
  if (name) name.textContent = displayName;
  applyUnavailableRepairAffordance(div, entityId, displayName);
  return true;
}

function updateExistingQuickAccessControl(div, entity, options = {}) {
  const renderContext = options.context || 'default';
  const isQuickAccessContext = renderContext === 'quick-access';
  const displayEntity = getEntityForDisplay(entity);
  if (!div || !displayEntity?.entity_id || div.dataset.desktopPin === 'true') return false;

  applyQuickAccessTileActiveState(div, displayEntity);
  applyQuickAccessTileColor(div, displayEntity.entity_id, isQuickAccessContext);

  if (displayEntity.entity_id.startsWith('media_player.')) {
    return updateExistingMediaPlayerControl(div, displayEntity);
  }

  const span = getTileSpan(displayEntity);
  div.dataset.entityId = displayEntity.entity_id;
  div.dataset.span = String(span);
  div.style.gridColumn = `span ${span}`;
  if (isQuickAccessContext && isQuickAccessTileValueSizeApplicable(displayEntity)) {
    div.dataset.valueSize = getQuickAccessTileValueSize(displayEntity.entity_id);
  } else {
    delete div.dataset.valueSize;
  }
  if (isQuickAccessContext) {
    applyQuickAccessTileAccessibility(div, displayEntity);
    syncQuickAdjust(div);
  }

  const isTimerSensor = isTimerLikeSensorEntity(displayEntity);
  const isTimer = displayEntity.entity_id.startsWith('timer.') || isTimerSensor;
  const domain = getEntityDomain(displayEntity.entity_id);
  const icon = div.querySelector('.control-icon');
  if (icon) renderEntityIcon(icon, displayEntity);

  const name = div.querySelector('.control-name');
  if (name) name.textContent = utils.getEntityDisplayName(displayEntity);

  const stateEl = div.querySelector('.control-state');
  if (domain === 'sensor' && !isTimerSensor) {
    const sensorDisplay = isQuickAccessContext
      ? getQuickAccessSensorDisplayParts(displayEntity)
      : null;
    div.classList.add('sensor-entity');
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        showSensorDetails(state.STATES?.[displayEntity.entity_id] || displayEntity);
    };
    div.title = sensorDisplay
      ? t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(displayEntity),
          state: sensorDisplay.text,
        })
      : t('{{name}}: {{state}}', {
          name: utils.getEntityDisplayName(displayEntity),
          state: utils.getEntityDisplayState(displayEntity),
        });
    if (sensorDisplay) {
      div.classList.add('sensor-numeric-entity');
      if (stateEl) stateEl.setAttribute('aria-label', sensorDisplay.text);
      const value = div.querySelector('.control-sensor-value');
      const unit = div.querySelector('.control-sensor-unit');
      const readout = div.querySelector('.control-sensor-readout');
      // A reading that did not change keeps its fit: measuring it again costs a layout.
      const needsFit =
        value?.textContent !== sensorDisplay.value ||
        (unit && unit.textContent !== sensorDisplay.unit) ||
        readout?.dataset.fitSize !== (div.dataset.valueSize || '');
      if (value) value.textContent = sensorDisplay.value;
      if (unit) unit.textContent = sensorDisplay.unit;
      if (needsFit) fitSensorTileValue(readout);
      appendLiveSensorHistoryValue(displayEntity);
      const cachedHistory = sensorHistoryCache.get(displayEntity.entity_id);
      renderSensorTileChart(div, displayEntity, cachedHistory?.series || []);
    } else if (stateEl) {
      div.classList.remove('sensor-numeric-entity');
      delete div.dataset.chartType;
      div.querySelector('.control-sensor-sparkline')?.remove();
      div.querySelector('.control-sensor-gauge')?.remove();
      stateEl.textContent = utils.getEntityDisplayState(displayEntity);
    }
    return true;
  }

  if (isTimer) {
    div.classList.add('timer-entity');
    div.dataset.state = displayEntity.state;
    div.title = t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (stateEl)
      stateEl.textContent = utils.getTimerDisplay
        ? utils.getTimerDisplay(displayEntity)
        : utils.getEntityDisplayState(displayEntity);
    return true;
  }

  if (['light', 'cover', 'fan', 'lock'].includes(domain)) {
    // A tile without a state line is redrawn with one.
    if (!stateEl) return false;
    stateEl.textContent = getDeviceTileStateText(displayEntity);
  }

  if (displayEntity.entity_id.startsWith('light.')) {
    div.title = getControlTileTitle(
      displayEntity,
      t('Click to toggle, hold for brightness control')
    );
    return true;
  }

  if (displayEntity.entity_id.startsWith('climate.')) {
    div.title = getControlTileTitle(
      displayEntity,
      t('Click to toggle, hold for temperature control')
    );
    if (stateEl) stateEl.textContent = utils.getEntityDisplayState(displayEntity);
    return true;
  }

  if (displayEntity.entity_id.startsWith('fan.')) {
    div.title = getControlTileTitle(displayEntity, t('Click to toggle, hold for speed control'));
    return true;
  }

  if (displayEntity.entity_id.startsWith('cover.')) {
    div.title = getControlTileTitle(displayEntity, t('Click to toggle, hold for position control'));
    return true;
  }

  if (displayEntity.entity_id.startsWith('camera.')) {
    const cameraPreviewRefresh = isQuickAccessContext
      ? getQuickAccessCameraPreviewRefresh(displayEntity.entity_id)
      : 'off';
    const expectsPreview = cameraPreviewRefresh !== 'off';
    if (expectsPreview !== div.classList.contains('camera-preview-tile')) return false;
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        executeEntityPrimaryAction(displayEntity, {
          source: 'quick-access-click',
          sourceElement: div,
        });
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (expectsPreview) {
      camera.mountCameraPreview(div, displayEntity.entity_id, cameraPreviewRefresh);
    } else {
      setQuickAccessTileStateLine(div, getQuickAccessTileStateText(displayEntity));
    }
    return true;
  }

  if (domain === 'todo') {
    div.classList.add('todo-entity');
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        executeEntityPrimaryAction(state.STATES?.[displayEntity.entity_id] || displayEntity, {
          source: 'quick-access-click',
        });
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (stateEl) stateEl.textContent = getTodoTileCountLabel(displayEntity);
    void fetchTodoItems(displayEntity.entity_id).catch(() => {});
    return true;
  }

  if (domain === 'calendar') {
    div.classList.add('calendar-entity');
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        executeEntityPrimaryAction(state.STATES?.[displayEntity.entity_id] || displayEntity, {
          source: 'quick-access-click',
        });
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    if (stateEl) stateEl.innerHTML = getCalendarNextEventMarkup(displayEntity);
    return true;
  }

  setQuickAccessTileStateLine(div, getQuickAccessTileStateText(displayEntity));
  const liveEntity = () => state.STATES?.[displayEntity.entity_id] || displayEntity;
  const { click } = describeEntity(displayEntity);
  if (click === 'dialog') {
    div.onclick = () => {
      if (!shouldBlockInteraction(div)) openEntityControls(liveEntity());
    };
    div.title = t('Click to view {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
    return true;
  }
  if (click === 'hint') {
    div.onclick = () => {
      if (!shouldBlockInteraction(div))
        dialogs.showToast(getAlarmPanelHint(liveEntity()), 'info', 4000);
    };
    div.title = getAlarmPanelHint(displayEntity);
    return true;
  }
  if (click !== 'toggle' && click !== 'activate') {
    if (TIMELINE_CLICK_DOMAINS.has(domain)) {
      div.dataset.timelineClickable = 'true';
      div.onclick = () => {
        if (!shouldBlockInteraction(div)) openEntityActivityTimeline(liveEntity());
      };
      div.title = t('Click to view activity for {{name}}', {
        name: utils.getEntityDisplayName(displayEntity),
      });
      return true;
    }
    delete div.dataset.timelineClickable;
    div.onclick = null;
    div.title = t('{{name}}: {{state}}', {
      name: utils.getEntityDisplayName(displayEntity),
      state: utils.getEntityDisplayState(displayEntity),
    });
    return true;
  }
  delete div.dataset.timelineClickable;
  div.onclick = () => {
    if (!shouldBlockInteraction(div))
      executeEntityPrimaryAction(liveEntity(), { source: 'quick-access-click' });
  };
  div.title =
    displayEntity.entity_id.startsWith('button.') ||
    displayEntity.entity_id.startsWith('input_button.')
      ? t('Click to press {{name}}', { name: utils.getEntityDisplayName(displayEntity) })
      : t('Click to toggle {{name}}', { name: utils.getEntityDisplayName(displayEntity) });
  return true;
}

export {
  updateExistingMediaPlayerControl,
  createControlElement,
  createUnavailableElement,
  applyQuickAccessDeviceActions,
  updateExistingUnavailableControl,
  updateExistingQuickAccessControl,
};
