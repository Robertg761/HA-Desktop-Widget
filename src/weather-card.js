/**
 * What opens from the weather card: a click (or Enter/Space) opens the live weather forecast
 * dialog when provided, while a long press or context menu key (ContextMenu, Shift+F10) opens
 * the weather source picker directly.
 *
 * When `openForecast` is omitted, plain clicks and Enter/Space fall back to `openPicker` so
 * callers that only wire the picker keep working unchanged.
 */

const LONG_PRESS_MS = 500;

/**
 * Wires one status card. The time card shares this wiring and is left alone: `isWeatherCard` says
 * whether the card currently shows the weather.
 * @param {HTMLElement} card
 * @param {Object} options
 * @param {() => boolean} options.isWeatherCard
 * @param {() => void} [options.openForecast]
 * @param {() => void} [options.openPicker]
 */
function bindWeatherCardPicker(card, { isWeatherCard, openForecast, openPicker }) {
  const activatePrimary = typeof openForecast === 'function' ? openForecast : openPicker;
  const activatePicker = typeof openPicker === 'function' ? openPicker : activatePrimary;
  let pressTimer = null;
  // A press that already opened the picker must not open the forecast with its trailing click.
  let longPressOpened = false;
  const cancelPress = () => clearTimeout(pressTimer);

  card.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !isWeatherCard()) return;
    longPressOpened = false;
    pressTimer = setTimeout(() => {
      longPressOpened = true;
      activatePicker?.();
    }, LONG_PRESS_MS);
  });
  card.addEventListener('mouseup', cancelPress);
  card.addEventListener('mouseleave', cancelPress);
  // A right-click is the context menu's, not a press that is still going.
  card.addEventListener('contextmenu', cancelPress);
  card.addEventListener('click', (event) => {
    if (event.button !== 0 || !isWeatherCard()) return;
    if (longPressOpened) {
      longPressOpened = false;
      return;
    }
    activatePrimary?.();
  });
  card.addEventListener('keydown', (event) => {
    if (event.target !== card || !isWeatherCard()) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const opensPrimary = event.key === 'Enter' || event.key === ' ';
    const opensPicker = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
    if (!opensPrimary && !opensPicker) return;
    event.preventDefault();
    if (opensPicker) {
      activatePicker?.();
    } else {
      activatePrimary?.();
    }
  });
}

export { bindWeatherCardPicker, LONG_PRESS_MS };
