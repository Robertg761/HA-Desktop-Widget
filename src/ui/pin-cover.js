/** Bind shade controls to position previews and Home Assistant commands. */
import state from '../state.js';
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { entityIconMarkup, renderEntityIcon } from '../entity-icons.js';
import {
  runEntityAction,
  getEntityCapabilities,
  escapeHtmlAttribute,
  translateInContext,
} from './entities.js';
import { getDesktopPinCapabilitySignature } from './tile-options.js';
import {
  getDesktopPinCoverRenderProfile,
  createDesktopPinPanelRoot,
  syncDesktopPinPanelName,
  getDesktopPinPanelHeaderMarkup,
  desktopPinButtonLabelMarkup,
} from './pin-layout.js';
import {
  setDesktopPinControlInteraction,
  scheduleDesktopPinControlInteractionRelease,
  bindDesktopPinButton,
  bindDesktopPinSlider,
} from './pin-interactions.js';

import {
  getDesktopPinCoverValue,
  applyDesktopPinCoverVisualState,
  getDesktopPinCoverStatusText,
} from './pin-cover-state.js';

function createDesktopPinCoverControlElement(entity) {
  const coverValue = getDesktopPinCoverValue(entity);
  const capabilities = getEntityCapabilities(entity);
  const availableActions = [
    capabilities.canClose ? { action: 'close_cover', label: t('Close') } : null,
    capabilities.canStop ? { action: 'stop_cover', label: t('Stop') } : null,
    capabilities.canOpen
      ? { action: 'open_cover', label: translateInContext('Action: Open', 'Open') }
      : null,
  ].filter(Boolean);
  const renderProfile = getDesktopPinCoverRenderProfile();
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-cover-control'], {
    domain: 'cover',
    state: coverValue.state,
  });
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  root.dataset.canSetPosition = capabilities.canSetPosition ? 'true' : 'false';
  root.dataset.capabilitySignature = getDesktopPinCapabilitySignature(entity);

  root.innerHTML = `
    <div class="desktop-pin-panel-shell">
      ${getDesktopPinPanelHeaderMarkup(entity, {
        statusText: getDesktopPinCoverStatusText(coverValue),
        // Without a settable position the status already says all there is to say.
        asideMarkup:
          capabilities.canSetPosition && !renderProfile.showMeter
            ? `<div class="desktop-pin-panel-kpi desktop-pin-cover-position">${formatPercent(coverValue.position)}</div>`
            : '',
      })}
      <div class="desktop-pin-panel-body">
        ${
          renderProfile.showMeter && capabilities.canSetPosition
            ? `
          <div class="desktop-pin-panel-meter">
            <div class="desktop-pin-panel-glyph">${entityIconMarkup(entity)}</div>
            <div class="desktop-pin-panel-kpi desktop-pin-cover-position">${formatPercent(coverValue.position)}</div>
          </div>
        `
            : ''
        }
        ${
          renderProfile.showVisual && capabilities.canSetPosition
            ? `
          <div class="desktop-pin-cover-visual">
            <div class="desktop-pin-cover-frame">
              <div class="desktop-pin-cover-shade" style="height: ${100 - coverValue.position}%"></div>
            </div>
          </div>
        `
            : ''
        }
        ${
          capabilities.canSetPosition
            ? `<div class="desktop-pin-panel-slider-row ${renderProfile.showSliderLabels ? '' : 'desktop-pin-panel-slider-row-solo'}">
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Closed'))}</span>` : ''}
          <input class="desktop-pin-panel-slider desktop-pin-cover-slider" type="range" min="0" max="100" step="1" value="${coverValue.position}" aria-label="${escapeHtmlAttribute(t('Cover position'))}" />
          ${renderProfile.showSliderLabels ? `<span class="desktop-pin-panel-slider-label">${utils.escapeHtml(t('Open'))}</span>` : ''}
        </div>`
            : ''
        }
        ${
          availableActions.length
            ? `<div class="desktop-pin-panel-actions">
          ${availableActions
            .map(
              ({ action, label }) =>
                `<button class="desktop-pin-panel-button desktop-pin-panel-chip desktop-pin-cover-action" type="button" data-action="${action}" title="${escapeHtmlAttribute(label)}" aria-label="${escapeHtmlAttribute(t('{{label}} {{name}}', { label, name: utils.getEntityDisplayName(entity) }))}">${desktopPinButtonLabelMarkup(label)}</button>`
            )
            .join('')}
        </div>`
            : `<div class="desktop-pin-panel-caption">${utils.escapeHtml(t("This cover can't be moved from here."))}</div>`
        }
      </div>
    </div>
  `;

  applyDesktopPinCoverVisualState(root, coverValue);

  bindDesktopPinSlider(root.querySelector('.desktop-pin-cover-slider'), {
    entityId: entity.entity_id,
    getImmediateValue: (input) => Math.max(0, Math.min(100, Math.round(Number(input?.value) || 0))),
    applyVisualValue: (nextValue) => {
      applyDesktopPinCoverVisualState(root, {
        position: nextValue,
        state: nextValue > 0 ? 'open' : 'closed',
      });
    },
    queueValue: (nextValue) => {
      runEntityAction(entity, 'position', nextValue);
    },
  });

  root.querySelectorAll('.desktop-pin-cover-action').forEach((button) => {
    bindDesktopPinButton(button, () => {
      const action = button.dataset.action;
      const optimisticPosition =
        action === 'open_cover'
          ? 100
          : action === 'close_cover'
            ? 0
            : getDesktopPinCoverValue(state.STATES?.[entity.entity_id] || entity).position;
      setDesktopPinControlInteraction(entity.entity_id, {
        value: optimisticPosition,
        mode: action === 'stop_cover' ? 'stopped' : optimisticPosition > 0 ? 'open' : 'closed',
        active: false,
      });
      applyDesktopPinCoverVisualState(root, {
        position: optimisticPosition,
        state: action === 'stop_cover' ? 'stopped' : optimisticPosition > 0 ? 'open' : 'closed',
      });
      scheduleDesktopPinControlInteractionRelease(entity.entity_id, 700);
      // The buttons carry Home Assistant's names (open_cover); the runner's are open, close, stop.
      runEntityAction(entity, action.replace(/_cover$/, ''));
    });
  });

  return root;
}

function updateExistingDesktopPinCoverControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-cover-control') || !entity?.entity_id) {
    return false;
  }
  const renderProfile = getDesktopPinCoverRenderProfile();
  if (
    (root.dataset.denseVariant || 'standard') !== renderProfile.denseVariant ||
    root.dataset.capabilitySignature !== getDesktopPinCapabilitySignature(entity)
  ) {
    root.replaceWith(createDesktopPinCoverControlElement(entity));
    return true;
  }
  root.dataset.layout = renderProfile.layout;
  root.dataset.denseVariant = renderProfile.denseVariant;
  syncDesktopPinPanelName(root, entity);
  const glyph = root.querySelector('.desktop-pin-panel-glyph');
  if (glyph) renderEntityIcon(glyph, entity);
  applyDesktopPinCoverVisualState(root, getDesktopPinCoverValue(entity));
  return true;
}

export { createDesktopPinCoverControlElement, updateExistingDesktopPinCoverControl };
