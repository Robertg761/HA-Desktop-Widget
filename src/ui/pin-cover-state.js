/** Read and paint the current shade position, including an in-progress slider preview. */
import { formatPercent } from '../format.js';
import { getLocalizedEntityStateLabel, getDesktopPinControlInteraction } from './entities.js';

function getDesktopPinCoverValue(entity) {
  const interaction = getDesktopPinControlInteraction(entity?.entity_id);
  const interactionValue = Number(interaction?.value);
  const rawPosition = Number(entity?.attributes?.current_position);
  const position = Number.isFinite(interactionValue)
    ? Math.max(0, Math.min(100, Math.round(interactionValue)))
    : Number.isFinite(rawPosition)
      ? Math.max(0, Math.min(100, Math.round(rawPosition)))
      : entity?.state === 'open'
        ? 100
        : 0;
  return {
    position,
    state: interaction?.mode || entity?.state || (position > 0 ? 'open' : 'closed'),
  };
}

function applyDesktopPinCoverVisualState(root, coverValue) {
  if (!root || !coverValue) return;
  root.dataset.state = coverValue.state || 'closed';
  root.style.setProperty(
    '--desktop-pin-progress',
    String(Math.max(0, Math.min(1, coverValue.position / 100)))
  );

  const value = root.querySelector('.desktop-pin-cover-position');
  if (value) value.textContent = formatPercent(coverValue.position);

  const status = root.querySelector('.desktop-pin-panel-status');
  if (status) status.textContent = getDesktopPinCoverStatusText(coverValue);

  const slider = root.querySelector('.desktop-pin-cover-slider');
  if (slider && slider.value !== String(coverValue.position)) {
    slider.value = String(coverValue.position);
  }
  slider?.setAttribute('aria-valuetext', formatPercent(coverValue.position));

  const sheet = root.querySelector('.desktop-pin-cover-shade');
  if (sheet) {
    sheet.style.height = `${100 - coverValue.position}%`;
  }
}

// The state word. The position is the number in the header, so the status does not print it again.
function getDesktopPinCoverStatusText(coverValue) {
  return getLocalizedEntityStateLabel(coverValue.state || 'closed');
}

export { getDesktopPinCoverValue, applyDesktopPinCoverVisualState, getDesktopPinCoverStatusText };
