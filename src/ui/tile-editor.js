/** Edit tile names, appearance and device-specific display options. */
import state from '../state.js';
import * as utils from '../utils.js';
import * as uiUtils from '../ui-utils.js';
import * as dialogs from '../dialogs.js';
import { getTileColorStyle } from '../color-math.js';
import { t } from '../i18n.js';
import { applyCloseButtonIcons } from '../icons.js';
import {
  SENSOR_TILE_CHART_OPTIONS,
  normalizeGaugeBound,
  normalizeSensorTileChartType,
} from '../sensor-gauge.js';
import trayEntitySupport from '../tray-entities.cjs';
import { getRendererHost } from '@hadw/renderer/host.js';
import { isComparisonGraphId } from '../comparison-graphs.js';
import { editState } from './edit-state.js';
import {
  QUICK_ACCESS_TILE_VALUE_SIZE_LABELS,
  normalizeQuickAccessTileValueSize,
  getQuickAccessTileValueSize,
  getCameraPreviewPreference,
  setQuickAccessTileValueSize,
  setQuickAccessCameraPreviewRefresh,
  getQuickAccessTileColor,
  setQuickAccessTileColor,
  DESKTOP_PIN_TEXT_SIZES,
  DESKTOP_PIN_TEXT_SIZE_LABELS,
  getDesktopPinTextSizeOverride,
  getDesktopPinDefaultTextSize,
  getDesktopPinNameSizeOverride,
  getDesktopPinDefaultNameSize,
  getDesktopPinIconOverride,
  areDesktopPinIconsShownByDefault,
  setDesktopPinTextSizeOverride,
  setDesktopPinNameSizeOverride,
  setDesktopPinIconOverride,
  getQuickAccessTileChartType,
  getQuickAccessTileGaugeRange,
  setQuickAccessTileChartType,
  setQuickAccessTileGaugeRange,
  isEntityInTray,
  setTrayEntityEnabled,
  getDesktopPinSupportInfo,
} from './tile-options.js';
import { getEntityDomain, escapeHtmlAttribute, translateInContext } from './entities.js';
import {
  cloneConfigSnapshot,
  persistAuthoritativeConfig,
  showConfigPersistenceError,
} from './dashboard-config.js';
import { addRemoveButtons, renderActiveTab } from './callbacks.js';
import {
  isQuickAccessTileValueSizeApplicable,
  isQuickAccessSensorChartApplicable,
} from './sensors.js';
import { showComparisonGraphModal } from './graph-editor.js';
import { camera } from './camera-playback.js';

function showRenameModal(entityId) {
  try {
    // Graph tiles are not entities; their Edit button opens the graph editor instead.
    if (isComparisonGraphId(entityId)) {
      showComparisonGraphModal(entityId);
      return;
    }

    const entity = state.STATES[entityId];
    if (!entity) return;

    // The name the tile shows: its custom name, Home Assistant's, or the entity id in words. The
    // bare id ('switch.no_name') is never shown for a tile titled 'no name'.
    let currentName = utils.getEntityDisplayName(entity);
    const hasValueSizeControl = isQuickAccessTileValueSizeApplicable(entity);
    const hasCameraPreviewControl = getEntityDomain(entity.entity_id) === 'camera';
    const hasChartControl = isQuickAccessSensorChartApplicable(entity);
    const hasTrayControl = !!getRendererHost().capabilities?.supportsTray;
    const desktopPinSupport = getDesktopPinSupportInfo(entity);
    const desktopPinFamily = desktopPinSupport.supported ? desktopPinSupport.family : '';
    // A scene pin's name is all it shows, sized to fill the pin, and its icon is not hidden, so its
    // tile has no pin text, name or icon choice that would change anything.
    const hasDesktopPinControl = !!desktopPinFamily && desktopPinFamily !== 'scene';
    // Climate, media and timer pins draw no icon of their own, so they have none to hide.
    const hasDesktopPinIconControl =
      hasDesktopPinControl && !['climate', 'media', 'timer'].includes(desktopPinFamily);
    // The pin's own choices; '' follows Settings > Readability.
    let currentPinTextSize = getDesktopPinTextSizeOverride(entityId);
    let currentPinNameSize = getDesktopPinNameSizeOverride(entityId);
    let currentPinIcon = getDesktopPinIconOverride(entityId);
    let currentValueSize = getQuickAccessTileValueSize(entityId);
    let currentCameraPreviewRefresh = getCameraPreviewPreference(entityId);
    let currentChartType = getQuickAccessTileChartType(entityId);
    let currentGaugeRange = getQuickAccessTileGaugeRange(entityId);
    let currentTrayEnabled = isEntityInTray(entityId);
    let currentTileColor = getQuickAccessTileColor(entityId);
    let currentTrayOptions = trayEntitySupport.normalizeTrayEntityOptions(
      state.CONFIG.trayEntities?.[entityId]
    );
    const supportsTrayColor = window.electronAPI?.platform !== 'darwin';
    const valueSizeOptionsMarkup = QUICK_ACCESS_TILE_VALUE_SIZE_LABELS.map(
      (option) => `
                <option value="${escapeHtmlAttribute(option.value)}"${option.value === currentValueSize ? ' selected' : ''}>${utils.escapeHtml(t(option.label))}</option>`
    ).join('');
    const valueSizeControlMarkup = hasValueSizeControl
      ? `
          <div class="form-group">
            <label for="tile-value-size-select">${utils.escapeHtml(t('Value font size'))}</label>
            <select id="tile-value-size-select" class="form-control">
              ${valueSizeOptionsMarkup}
            </select>
            <div class="form-help">${utils.escapeHtml(t('Adjusts the state or readout text size for this Quick Access tile.'))}</div>
          </div>`
      : '';
    const chartOptionsMarkup = SENSOR_TILE_CHART_OPTIONS.map(
      (option) => `
                <option value="${escapeHtmlAttribute(option.value)}"${option.value === currentChartType ? ' selected' : ''}>${utils.escapeHtml(t(option.label))}</option>`
    ).join('');
    const formatGaugeBoundInput = (value) =>
      value === null ? '' : escapeHtmlAttribute(String(value));
    const chartControlMarkup = hasChartControl
      ? `
          <div class="form-group">
            <label for="tile-chart-type-select">${utils.escapeHtml(t('Chart'))}</label>
            <select id="tile-chart-type-select" class="form-control">
              ${chartOptionsMarkup}
            </select>
            <div class="form-help">${utils.escapeHtml(t('Choose how this sensor tile visualizes its value.'))}</div>
          </div>
          <div class="form-group tile-gauge-range-setting" id="tile-gauge-range-group"${currentChartType === 'gauge' ? '' : ' hidden'}>
            <label for="tile-gauge-min-input">${utils.escapeHtml(t('Gauge range'))}</label>
            <div class="tile-gauge-range-inputs">
              <input type="number" step="any" id="tile-gauge-min-input" class="form-control" value="${formatGaugeBoundInput(currentGaugeRange.min)}" placeholder="${escapeHtmlAttribute(t('Auto'))}" aria-label="${escapeHtmlAttribute(t('Min'))}">
              <span class="tile-gauge-range-separator" aria-hidden="true">–</span>
              <input type="number" step="any" id="tile-gauge-max-input" class="form-control" value="${formatGaugeBoundInput(currentGaugeRange.max)}" placeholder="${escapeHtmlAttribute(t('Auto'))}" aria-label="${escapeHtmlAttribute(t('Max'))}">
            </div>
            <div class="form-help">${utils.escapeHtml(t('Leave a field blank to size that side of the gauge automatically from the sensor unit, attributes, or recent history.'))}</div>
          </div>`
      : '';
    // The colours on offer are the accent presets and the user's own custom colours, each once.
    // The tile keeps the hex colour itself, so a custom colour deleted later stays on the tile.
    const tileColorChoices = [];
    (uiUtils.getAccentThemes?.() || []).forEach((theme) => {
      const color = getTileColorStyle(theme.color)?.color;
      if (color && !tileColorChoices.some((choice) => choice.color === color)) {
        tileColorChoices.push({ color, name: theme.name });
      }
    });
    const tileColorOptionMarkup = (color, name, { extraClass = '', visibleLabel = '' } = {}) => `
                <label class="tile-color-option${extraClass}" title="${escapeHtmlAttribute(name)}">
                  <input type="radio" name="tile-color" value="${escapeHtmlAttribute(color)}"${color === currentTileColor ? ' checked' : ''}${visibleLabel ? ` aria-label="${escapeHtmlAttribute(name)}"` : ''}>
                  <span class="tile-color-swatch" aria-hidden="true"${color ? ` style="--swatch: ${escapeHtmlAttribute(color)}"` : ''}></span>
                  ${visibleLabel ? `<span aria-hidden="true">${utils.escapeHtml(visibleLabel)}</span>` : `<span class="sr-only">${utils.escapeHtml(name)}</span>`}
                </label>`;
    const tileColorControlMarkup = `
          <fieldset class="form-group tile-color-setting">
            <legend class="form-label">${utils.escapeHtml(t('Tile color'))}</legend>
            <div class="tile-color-swatches">
              ${tileColorOptionMarkup('', t('Use the accent color'), { extraClass: ' tile-color-option-accent', visibleLabel: t('Accent') })}
              ${tileColorChoices.map((choice) => tileColorOptionMarkup(choice.color, choice.name)).join('')}
              <input type="color" id="tile-color-custom" class="tile-color-custom" value="${escapeHtmlAttribute((currentTileColor || tileColorChoices[0]?.color || '#64B5F6').toLowerCase())}" title="${escapeHtmlAttribute(t('Pick another color'))}" aria-label="${escapeHtmlAttribute(t('Pick another color'))}"${currentTileColor && !tileColorChoices.some((choice) => choice.color === currentTileColor) ? ' data-selected="true"' : ''}>
            </div>
            <div class="form-help">${utils.escapeHtml(t("Colors this tile's icon, its controls and its glow when it is on. High contrast keeps its own colors."))}</div>
          </fieldset>`;
    const trayControlMarkup = hasTrayControl
      ? `
          <div class="form-group tile-tray-setting">
            <label>
              <input type="checkbox" id="tile-tray-checkbox"${currentTrayEnabled ? ' checked' : ''} />
              <span>${utils.escapeHtml(t('Show in system tray'))} (${utils.escapeHtml(t('Beta'))})</span>
            </label>
            <div class="form-help">${utils.escapeHtml(t("Shows this entity's current value as its own icon in the system tray."))}</div>
          </div>
          <div id="tile-tray-options"${currentTrayEnabled ? '' : ' hidden'}>
            <div class="form-group">
              <label for="tile-tray-label">${utils.escapeHtml(t('Tray short name'))}</label>
              <input id="tile-tray-label" class="form-control" maxlength="12" value="${escapeHtmlAttribute(currentTrayOptions.label || '')}" placeholder="${escapeHtmlAttribute(t('Optional'))}">
              <div class="form-help">${utils.escapeHtml(t('Prefixes menu-bar values on macOS; identifies icons in tooltips and menus on Windows and Linux.'))}</div>
            </div>
            ${
              supportsTrayColor
                ? `<div class="form-group">
              <label for="tile-tray-color">${utils.escapeHtml(t('Tray icon color'))}</label>
              <select id="tile-tray-color" class="form-control">
                ${[
                  ['auto', 'Automatic'],
                  ['blue', 'Blue'],
                  ['cyan', 'Cyan'],
                  ['purple', 'Purple'],
                  ['pink', 'Pink'],
                  ['orange', 'Orange'],
                ]
                  .map(
                    ([value, label]) =>
                      `<option value="${value}"${value === (currentTrayOptions.color || 'auto') ? ' selected' : ''}>${utils.escapeHtml(t(label))}</option>`
                  )
                  .join('')}
              </select>
              <div class="form-help">${utils.escapeHtml(t('Choose a color to tell values apart. Offline and unavailable values always use the warning color.'))}</div>
            </div>`
                : ''
            }
          </div>`
      : '';
    const pinOptionMarkup = (value, label, current) => `
                <option value="${escapeHtmlAttribute(value)}"${value === current ? ' selected' : ''}>${utils.escapeHtml(label)}</option>`;
    const defaultPinTextSizeLabel =
      DESKTOP_PIN_TEXT_SIZE_LABELS.find((option) => option.value === getDesktopPinDefaultTextSize())
        ?.label || 'Normal';
    const pinTextSizeOptionsMarkup = [
      pinOptionMarkup(
        '',
        t('Same as all pins ({{setting}})', { setting: t(defaultPinTextSizeLabel) }),
        currentPinTextSize
      ),
      ...DESKTOP_PIN_TEXT_SIZE_LABELS.map((option) =>
        pinOptionMarkup(option.value, t(option.label), currentPinTextSize)
      ),
    ].join('');
    // Unset in Settings, a pin's name grows with its own text size, so "Same as all pins" would say
    // something it does not do.
    const defaultPinNameSize = getDesktopPinDefaultNameSize();
    const defaultPinNameSizeLabel = defaultPinNameSize
      ? t('Same as all pins ({{setting}})', {
          setting: t(
            DESKTOP_PIN_TEXT_SIZE_LABELS.find((option) => option.value === defaultPinNameSize).label
          ),
        })
      : t('Same as text size');
    const pinNameSizeOptionsMarkup = [
      pinOptionMarkup('', defaultPinNameSizeLabel, currentPinNameSize),
      ...DESKTOP_PIN_TEXT_SIZE_LABELS.map((option) =>
        pinOptionMarkup(option.value, t(option.label), currentPinNameSize)
      ),
    ].join('');
    const pinIconOptionsMarkup = [
      pinOptionMarkup(
        '',
        t('Same as all pins ({{setting}})', {
          setting: areDesktopPinIconsShownByDefault()
            ? translateInContext('Pin icon: Shown', 'Shown')
            : translateInContext('Pin icon: Hidden', 'Hidden'),
        }),
        currentPinIcon
      ),
      pinOptionMarkup('shown', translateInContext('Pin icon: Shown', 'Shown'), currentPinIcon),
      pinOptionMarkup('hidden', translateInContext('Pin icon: Hidden', 'Hidden'), currentPinIcon),
    ].join('');
    const desktopPinControlMarkup = hasDesktopPinControl
      ? `
          <div class="tile-pin-setting">
            <div class="form-group">
              <label for="tile-pin-text-size-select">${utils.escapeHtml(t('Pin text size'))}</label>
              <select id="tile-pin-text-size-select" class="form-control">
                ${pinTextSizeOptionsMarkup}
              </select>
              <div class="form-help">${utils.escapeHtml(t("Enlarges the reading on this tile's desktop pin, and the name unless it has a size of its own."))}</div>
            </div>
            <div class="form-group">
              <label for="tile-pin-name-size-select">${utils.escapeHtml(t('Pin name size'))}</label>
              <select id="tile-pin-name-size-select" class="form-control">
                ${pinNameSizeOptionsMarkup}
              </select>
              <div class="form-help">${utils.escapeHtml(t("The name at the top of this tile's desktop pin."))}</div>
            </div>
            ${
              hasDesktopPinIconControl
                ? `<div class="form-group">
              <label for="tile-pin-icon-select">${utils.escapeHtml(t('Pin icon'))}</label>
              <select id="tile-pin-icon-select" class="form-control">
                ${pinIconOptionsMarkup}
              </select>
              <div class="form-help">${utils.escapeHtml(t('Without the icon, the reading gets its space.'))}</div>
            </div>`
                : ''
            }
          </div>`
      : '';
    const cameraPreviewOptionsMarkup = camera.CAMERA_PREVIEW_REFRESH_OPTIONS.map(
      (option) => `
                <option value="${escapeHtmlAttribute(option.value)}"${option.value === currentCameraPreviewRefresh ? ' selected' : ''}>${utils.escapeHtml(t(option.label))}</option>`
    ).join('');
    const cameraPreviewControlMarkup = hasCameraPreviewControl
      ? `
          <div class="form-group camera-preview-setting">
            <label for="camera-preview-refresh-select">${utils.escapeHtml(t('Camera preview'))}</label>
            <select id="camera-preview-refresh-select" class="form-control">
              <option value="">${utils.escapeHtml(t('Automatic'))}</option>
              ${cameraPreviewOptionsMarkup}
            </select>
            <div class="form-help">${utils.escapeHtml(t("Live mode uses the authenticated camera stream only while the tile and app are visible. Snapshot modes show the camera integration's latest image, which may be cached."))}</div>
          </div>`
      : '';

    const modal = document.createElement('div');
    modal.className = 'modal rename-modal';
    modal.setAttribute('aria-labelledby', 'tile-settings-title');
    modal.innerHTML = `
      <div class="modal-content">
        <div class="modal-header">
          <h2 id="tile-settings-title">${utils.escapeHtml(t('Tile settings'))}</h2>
          <button class="close-btn" aria-label="${escapeHtmlAttribute(t('Close'))}">×</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label for="rename-input">${utils.escapeHtml(t('Display name'))}</label>
            <input type="text" id="rename-input" class="form-control" maxlength="64" value="${escapeHtmlAttribute(currentName)}" placeholder="${escapeHtmlAttribute(t('Enter custom name'))}">
          </div>
          ${tileColorControlMarkup}
          ${valueSizeControlMarkup}
          ${chartControlMarkup}
          ${cameraPreviewControlMarkup}
          ${desktopPinControlMarkup}
          ${trayControlMarkup}
        </div>
        <div class="modal-footer">
          <button id="reset-rename-btn" class="btn btn-secondary btn-neutral">${utils.escapeHtml(t('Reset to default'))}</button>
          <button id="cancel-rename-btn" class="btn btn-secondary btn-neutral">${utils.escapeHtml(t('Cancel'))}</button>
          <button id="save-rename-btn" class="btn btn-primary">${utils.escapeHtml(t('Save'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    applyCloseButtonIcons(modal);

    const input = modal.querySelector('#rename-input');
    const valueSizeSelect = modal.querySelector('#tile-value-size-select');
    const cameraPreviewRefreshSelect = modal.querySelector('#camera-preview-refresh-select');
    const chartTypeSelect = modal.querySelector('#tile-chart-type-select');
    const gaugeRangeGroup = modal.querySelector('#tile-gauge-range-group');
    const gaugeMinInput = modal.querySelector('#tile-gauge-min-input');
    const gaugeMaxInput = modal.querySelector('#tile-gauge-max-input');
    const pinTextSizeSelect = modal.querySelector('#tile-pin-text-size-select');
    const pinNameSizeSelect = modal.querySelector('#tile-pin-name-size-select');
    const pinIconSelect = modal.querySelector('#tile-pin-icon-select');
    const trayCheckbox = modal.querySelector('#tile-tray-checkbox');
    const trayOptionsGroup = modal.querySelector('#tile-tray-options');
    const trayLabelInput = modal.querySelector('#tile-tray-label');
    const trayColorSelect = modal.querySelector('#tile-tray-color');
    const tileColorRadios = [...modal.querySelectorAll('input[name="tile-color"]')];
    const tileColorCustomInput = modal.querySelector('#tile-color-custom');
    // The colour the form holds: a swatch's, or the picker's once a colour is picked there.
    let selectedTileColor = currentTileColor;
    const showSelectedTileColor = (color) => {
      selectedTileColor = color;
      let matched = false;
      tileColorRadios.forEach((radio) => {
        radio.checked = radio.value === color;
        if (radio.checked) matched = true;
      });
      if (!tileColorCustomInput) return;
      if (matched) delete tileColorCustomInput.dataset.selected;
      else {
        tileColorCustomInput.dataset.selected = 'true';
        tileColorCustomInput.value = color.toLowerCase();
      }
    };
    tileColorRadios.forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked) showSelectedTileColor(radio.value);
      });
    });
    tileColorCustomInput?.addEventListener('input', () => {
      const color = getTileColorStyle(tileColorCustomInput.value)?.color;
      if (color) showSelectedTileColor(color);
    });
    const syncTrayOptionsVisibility = () => {
      if (trayOptionsGroup) trayOptionsGroup.hidden = !trayCheckbox?.checked;
    };
    trayCheckbox?.addEventListener('change', syncTrayOptionsVisibility);
    const saveBtn = modal.querySelector('#save-rename-btn');
    const resetBtn = modal.querySelector('#reset-rename-btn');
    const cancelBtn = modal.querySelector('#cancel-rename-btn');
    const closeBtn = modal.querySelector('.close-btn');

    const syncGaugeRangeVisibility = () => {
      if (!gaugeRangeGroup) return;
      gaugeRangeGroup.hidden =
        normalizeSensorTileChartType(chartTypeSelect?.value || 'line') !== 'gauge';
    };
    if (chartTypeSelect) {
      chartTypeSelect.addEventListener('change', syncGaugeRangeVisibility);
    }

    const readGaugeRangeInputs = () => ({
      min: normalizeGaugeBound(gaugeMinInput?.value ?? ''),
      max: normalizeGaugeBound(gaugeMaxInput?.value ?? ''),
    });
    const gaugeRangesEqual = (a, b) => a.min === b.min && a.max === b.max;

    const refreshQuickAccessAfterTileSettingsChange = () => {
      renderActiveTab();
      if (editState.isReorganizeMode) {
        const container = document.getElementById('quick-controls');
        if (container) container.classList.add('reorganize-mode');
        addRemoveButtons();
      }
    };

    let tileSettingsMutationInFlight = false;
    let tileSettingsModalClosing = false;
    const closeTileSettingsModal = () => {
      if (tileSettingsModalClosing) return;
      tileSettingsModalClosing = true;
      void dialogs.closeDialog(modal, { remove: true });
    };
    let reenableTileSettings = null;
    const setTileSettingsMutationInFlight = (inFlight) => {
      tileSettingsMutationInFlight = inFlight;
      if (!inFlight) {
        reenableTileSettings?.();
        reenableTileSettings = null;
        return;
      }
      // A save that fails puts the form back for another try, with the keyboard where it was.
      reenableTileSettings = dialogs.disableControlsKeepingFocus([
        input,
        ...tileColorRadios,
        tileColorCustomInput,
        valueSizeSelect,
        cameraPreviewRefreshSelect,
        chartTypeSelect,
        gaugeMinInput,
        gaugeMaxInput,
        pinTextSizeSelect,
        pinNameSizeSelect,
        pinIconSelect,
        trayCheckbox,
        trayLabelInput,
        trayColorSelect,
        saveBtn,
        resetBtn,
        cancelBtn,
        closeBtn,
      ]);
    };
    const reconcileRecoveredTileSettings = (error) => {
      if (!error?.result?.config?.homeAssistant) return;

      refreshQuickAccessAfterTileSettingsChange();
      const authoritativeName = utils.getEntityDisplayName(state.STATES[entityId] || entity);
      const authoritativeValueSize = getQuickAccessTileValueSize(entityId);
      const authoritativeCameraRefresh = getCameraPreviewPreference(entityId);
      const authoritativeChartType = getQuickAccessTileChartType(entityId);
      const authoritativeGaugeRange = getQuickAccessTileGaugeRange(entityId);
      const authoritativeTrayEnabled = isEntityInTray(entityId);
      const authoritativeTileColor = getQuickAccessTileColor(entityId);
      const authoritativePinTextSize = getDesktopPinTextSizeOverride(entityId);
      const authoritativePinNameSize = getDesktopPinNameSizeOverride(entityId);
      const authoritativePinIcon = getDesktopPinIconOverride(entityId);
      const authoritativeTrayOptions = trayEntitySupport.normalizeTrayEntityOptions(
        state.CONFIG.trayEntities?.[entityId]
      );
      const relevantConfigChanged =
        authoritativeName !== currentName ||
        authoritativeValueSize !== currentValueSize ||
        authoritativeCameraRefresh !== currentCameraPreviewRefresh ||
        authoritativeChartType !== currentChartType ||
        !gaugeRangesEqual(authoritativeGaugeRange, currentGaugeRange) ||
        authoritativeTileColor !== currentTileColor ||
        authoritativePinTextSize !== currentPinTextSize ||
        authoritativePinNameSize !== currentPinNameSize ||
        authoritativePinIcon !== currentPinIcon ||
        authoritativeTrayEnabled !== currentTrayEnabled ||
        JSON.stringify(authoritativeTrayOptions) !== JSON.stringify(currentTrayOptions);

      // Preserve the user's retryable form values for an ordinary save failure. If
      // main reports that this tile changed concurrently, show that authoritative
      // state instead of leaving the editor detached from the rendered tile.
      if (relevantConfigChanged) {
        if (input) input.value = authoritativeName;
        if (valueSizeSelect) valueSizeSelect.value = authoritativeValueSize;
        if (cameraPreviewRefreshSelect) {
          cameraPreviewRefreshSelect.value = authoritativeCameraRefresh ?? '';
        }
        if (chartTypeSelect) chartTypeSelect.value = authoritativeChartType;
        if (gaugeMinInput) {
          gaugeMinInput.value =
            authoritativeGaugeRange.min === null ? '' : String(authoritativeGaugeRange.min);
        }
        if (gaugeMaxInput) {
          gaugeMaxInput.value =
            authoritativeGaugeRange.max === null ? '' : String(authoritativeGaugeRange.max);
        }
        showSelectedTileColor(authoritativeTileColor);
        if (pinTextSizeSelect) pinTextSizeSelect.value = authoritativePinTextSize;
        if (pinNameSizeSelect) pinNameSizeSelect.value = authoritativePinNameSize;
        if (pinIconSelect) pinIconSelect.value = authoritativePinIcon;
        if (trayCheckbox) trayCheckbox.checked = authoritativeTrayEnabled;
        if (trayLabelInput) trayLabelInput.value = authoritativeTrayOptions.label || '';
        if (trayColorSelect) trayColorSelect.value = authoritativeTrayOptions.color || 'auto';
        syncTrayOptionsVisibility();
        syncGaugeRangeVisibility();
        currentName = authoritativeName;
        currentValueSize = authoritativeValueSize;
        currentCameraPreviewRefresh = authoritativeCameraRefresh;
        currentChartType = authoritativeChartType;
        currentGaugeRange = authoritativeGaugeRange;
        currentTileColor = authoritativeTileColor;
        currentPinTextSize = authoritativePinTextSize;
        currentPinNameSize = authoritativePinNameSize;
        currentPinIcon = authoritativePinIcon;
        currentTrayEnabled = authoritativeTrayEnabled;
        currentTrayOptions = authoritativeTrayOptions;
      }
    };

    if (saveBtn) {
      saveBtn.onclick = async () => {
        if (tileSettingsMutationInFlight) return;
        const newName = input ? input.value.trim() : '';
        const nextConfig = cloneConfigSnapshot(state.CONFIG);
        let changed = false;
        let renamed = false;

        const friendlyName =
          state.STATES[entityId]?.attributes?.friendly_name || utils.humanizeEntityId(entityId);
        if (nextConfig.customEntityNames?.[entityId] && (!newName || newName === friendlyName)) {
          // Clearing the field, or typing the Home Assistant name back, hands the tile its own name
          // again instead of quietly keeping the custom one.
          delete nextConfig.customEntityNames[entityId];
          changed = true;
        } else if (newName && newName !== currentName) {
          if (!nextConfig.customEntityNames) {
            nextConfig.customEntityNames = {};
          }
          nextConfig.customEntityNames[entityId] = newName;
          changed = true;
          renamed = true;
        }

        if (selectedTileColor !== currentTileColor) {
          setQuickAccessTileColor(entityId, selectedTileColor, nextConfig);
          changed = true;
        }

        const nextPinTextSize = hasDesktopPinControl
          ? DESKTOP_PIN_TEXT_SIZES.find((size) => size === pinTextSizeSelect?.value) || ''
          : currentPinTextSize;
        if (nextPinTextSize !== currentPinTextSize) {
          setDesktopPinTextSizeOverride(entityId, nextPinTextSize, nextConfig);
          changed = true;
        }
        const nextPinNameSize = hasDesktopPinControl
          ? DESKTOP_PIN_TEXT_SIZES.find((size) => size === pinNameSizeSelect?.value) || ''
          : currentPinNameSize;
        if (nextPinNameSize !== currentPinNameSize) {
          setDesktopPinNameSizeOverride(entityId, nextPinNameSize, nextConfig);
          changed = true;
        }
        const nextPinIcon = hasDesktopPinIconControl
          ? ['shown', 'hidden'].find((value) => value === pinIconSelect?.value) || ''
          : currentPinIcon;
        if (nextPinIcon !== currentPinIcon) {
          setDesktopPinIconOverride(entityId, nextPinIcon, nextConfig);
          changed = true;
        }

        const nextValueSize = hasValueSizeControl
          ? normalizeQuickAccessTileValueSize(valueSizeSelect?.value || 'auto')
          : currentValueSize;
        if (hasValueSizeControl && nextValueSize !== currentValueSize) {
          setQuickAccessTileValueSize(entityId, nextValueSize, nextConfig);
          changed = true;
        }

        const nextCameraPreviewRefresh = cameraPreviewRefreshSelect?.value || undefined;
        if (hasCameraPreviewControl && nextCameraPreviewRefresh !== currentCameraPreviewRefresh) {
          setQuickAccessCameraPreviewRefresh(entityId, nextCameraPreviewRefresh, nextConfig);
          changed = true;
        }

        const nextChartType = hasChartControl
          ? normalizeSensorTileChartType(chartTypeSelect?.value || 'line')
          : currentChartType;
        if (hasChartControl && nextChartType !== currentChartType) {
          setQuickAccessTileChartType(entityId, nextChartType, nextConfig);
          changed = true;
        }

        const nextGaugeRange = hasChartControl ? readGaugeRangeInputs() : currentGaugeRange;
        if (
          hasChartControl &&
          nextGaugeRange.min !== null &&
          nextGaugeRange.max !== null &&
          nextGaugeRange.min >= nextGaugeRange.max
        ) {
          dialogs.showToast(t('Gauge minimum must be less than the maximum.'), 'error', 3000);
          return;
        }
        if (hasChartControl && !gaugeRangesEqual(nextGaugeRange, currentGaugeRange)) {
          setQuickAccessTileGaugeRange(entityId, nextGaugeRange, nextConfig);
          changed = true;
        }

        const nextTrayEnabled = hasTrayControl ? !!trayCheckbox?.checked : currentTrayEnabled;
        const nextTrayOptions = trayEntitySupport.normalizeTrayEntityOptions({
          label: trayLabelInput?.value,
          color: trayColorSelect?.value || currentTrayOptions.color,
        });
        const trayChanged =
          hasTrayControl &&
          (nextTrayEnabled !== currentTrayEnabled ||
            (nextTrayEnabled &&
              JSON.stringify(nextTrayOptions) !== JSON.stringify(currentTrayOptions)));
        if (trayChanged) {
          setTrayEntityEnabled(entityId, nextTrayEnabled, nextConfig);
          if (nextTrayEnabled) nextConfig.trayEntities[entityId] = nextTrayOptions;
          changed = true;
        }

        if (!changed) {
          closeTileSettingsModal();
          return;
        }

        setTileSettingsMutationInFlight(true);
        try {
          await persistAuthoritativeConfig({
            customEntityNames: nextConfig.customEntityNames || {},
            quickAccessTileOptions: nextConfig.quickAccessTileOptions || {},
            ...(trayChanged ? { trayEntities: nextConfig.trayEntities || {} } : {}),
          });
          refreshQuickAccessAfterTileSettingsChange();
          const toastMessage = renamed
            ? t('Renamed to “{{name}}”', { name: newName })
            : t('Tile settings saved');
          dialogs.showToast(toastMessage, 'success', 2000);
          closeTileSettingsModal();
        } catch (error) {
          console.error('Failed to save Quick Access tile settings:', error);
          reconcileRecoveredTileSettings(error);
          showConfigPersistenceError(error);
        } finally {
          if (!tileSettingsModalClosing && modal.isConnected) {
            setTileSettingsMutationInFlight(false);
          }
        }
      };
    }

    if (resetBtn) {
      // What a reset would clear, against the config as it is now.
      const buildTileSettingsReset = () => {
        const nextConfig = cloneConfigSnapshot(state.CONFIG);
        let changed = false;

        if (nextConfig.customEntityNames && nextConfig.customEntityNames[entityId]) {
          delete nextConfig.customEntityNames[entityId];
          changed = true;
        }

        const hadValueSizeOverride =
          nextConfig.quickAccessTileOptions?.[entityId]?.valueSize !== undefined;
        if (hadValueSizeOverride) {
          setQuickAccessTileValueSize(entityId, 'auto', nextConfig);
          changed = true;
        }

        const hadCameraPreviewOverride =
          nextConfig.quickAccessTileOptions?.[entityId]?.cameraPreviewRefresh !== undefined;
        if (hadCameraPreviewOverride) {
          setQuickAccessCameraPreviewRefresh(entityId, undefined, nextConfig);
          changed = true;
        }

        const tileOptionsForReset = nextConfig.quickAccessTileOptions?.[entityId];
        if (tileOptionsForReset?.color !== undefined) {
          setQuickAccessTileColor(entityId, '', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.chartType !== undefined) {
          setQuickAccessTileChartType(entityId, 'line', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.pinTextSize !== undefined) {
          setDesktopPinTextSizeOverride(entityId, '', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.pinNameSize !== undefined) {
          setDesktopPinNameSizeOverride(entityId, '', nextConfig);
          changed = true;
        }
        if (tileOptionsForReset?.pinShowIcon !== undefined) {
          setDesktopPinIconOverride(entityId, '', nextConfig);
          changed = true;
        }
        if (
          tileOptionsForReset?.gaugeMin !== undefined ||
          tileOptionsForReset?.gaugeMax !== undefined
        ) {
          setQuickAccessTileGaugeRange(entityId, { min: null, max: null }, nextConfig);
          changed = true;
        }

        const resetTrayOptions =
          hasTrayControl && currentTrayEnabled && Object.keys(currentTrayOptions).length > 0;
        if (resetTrayOptions) {
          nextConfig.trayEntities[entityId] = {};
          changed = true;
        }
        return { nextConfig, changed, resetTrayOptions };
      };

      resetBtn.onclick = async () => {
        if (tileSettingsMutationInFlight) return;
        if (!buildTileSettingsReset().changed) {
          closeTileSettingsModal();
          return;
        }

        // The reset drops every saved setting of the tile at once, and discards what was typed
        // here and not yet saved, so it asks first.
        const confirmed = await dialogs.showConfirm(
          t('Reset tile settings to defaults'),
          t('Are you sure?'),
          { confirmText: t('Reset'), confirmClass: 'btn-danger' }
        );
        if (confirmed !== true || !modal.isConnected || tileSettingsModalClosing) return;

        // The config may have moved while the question was open.
        const { nextConfig, changed, resetTrayOptions } = buildTileSettingsReset();
        if (!changed) {
          closeTileSettingsModal();
          return;
        }
        setTileSettingsMutationInFlight(true);
        try {
          await persistAuthoritativeConfig({
            customEntityNames: nextConfig.customEntityNames || {},
            quickAccessTileOptions: nextConfig.quickAccessTileOptions || {},
            ...(resetTrayOptions ? { trayEntities: nextConfig.trayEntities } : {}),
          });
          refreshQuickAccessAfterTileSettingsChange();
          dialogs.showToast(t('Reset tile settings to defaults'), 'info', 2000);
          closeTileSettingsModal();
        } catch (error) {
          console.error('Failed to reset Quick Access tile settings:', error);
          reconcileRecoveredTileSettings(error);
          showConfigPersistenceError(error);
        } finally {
          if (!tileSettingsModalClosing && modal.isConnected) {
            setTileSettingsMutationInFlight(false);
          }
        }
      };
    }

    if (cancelBtn) {
      cancelBtn.onclick = () => {
        if (!tileSettingsMutationInFlight) closeTileSettingsModal();
      };
    }

    if (closeBtn) {
      closeBtn.onclick = () => {
        if (!tileSettingsMutationInFlight) closeTileSettingsModal();
      };
    }

    // The name is what people come here to change, so typing starts there with it selected.
    dialogs.openDialog(modal, {
      display: null,
      initialFocus: input,
      dismiss: () => {
        if (!tileSettingsMutationInFlight) closeTileSettingsModal();
      },
      // Enter in a field saves, as Enter does in the other forms.
      onEnter: (event) => {
        if (event.target.matches?.('input')) saveBtn?.click();
      },
    });
  } catch (error) {
    console.error('Error showing rename modal:', error);
  }
}

export { showRenameModal };
