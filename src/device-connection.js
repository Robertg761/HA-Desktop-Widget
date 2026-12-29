import { t } from './i18n.js';
import { setLineIconContent } from './entity-icons.js';
import { markPastAttempts, showToast } from './dialogs.js';

// Only the app window owns an HA session. Pins take their connection and actions from main.
// The app starts offline and stays that way through login, until get_states has replaced the map.
let online = true;
let servicesReady = true;
let kept = new Set();
let session = 0;
let retry = null;
const listeners = new Set();
const CONNECTION_ERROR_SOURCE = 'device-connection';
let noticeId = 0;

export function hasLiveState(entityId) {
  return online && !kept.has(entityId);
}

export function hasLiveServices() {
  return online && servicesReady;
}

export function deviceSession() {
  return session;
}

export function subscribeDeviceConnection(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(change) {
  // A dialog can replace itself (and its subscription) while it is being notified.
  for (const listener of [...listeners]) {
    try {
      listener(change);
    } catch (error) {
      console.error('Error updating device controls:', error);
    }
  }
}

export function setDeviceConnection(connected, keptFavoriteIds = []) {
  if (!connected) servicesReady = false;
  if (online === connected && !kept.size && !keptFavoriteIds.length) return;
  const recovered = connected && !online;
  online = connected;
  kept = new Set(keptFavoriteIds);
  if (!online) session += 1;
  if (recovered) markPastAttempts?.(CONNECTION_ERROR_SOURCE);
  notify({ connection: true });
}

// A write can fail on either side of the new snapshot. Preserve its cause without implying
// that the new connection failed, and leave errors unrelated to the connection alone.
export function showDeviceConnectionError(message, started) {
  const past = online && started !== session;
  showToast(past ? t('Previous attempt · {{message}}', { message }) : message, 'error', 4000, {
    source: past ? '' : CONNECTION_ERROR_SOURCE,
  });
}

// A favorite carried over from the last connection can look perfectly healthy, but has not
// been reported on this one. Only the first real report needs a separate notification.
export function deviceReported(entityId) {
  if (kept.delete(entityId)) notify({ entityId });
}

// get_services can arrive on either side of get_states. Commands, scripts and helpers that use
// it must not take a service the previous connection advertised for one that still exists.
export function deviceServicesReceived() {
  servicesReady = true;
  if (online) notify({ services: true });
}

// Share the panel's actual Retry action (including OAuth restore and the short retry feedback).
// Keep the button in place for a keyboard user and leave it out when the panel has no retry.
export function setDeviceRetry(action) {
  retry = action;
  document.querySelectorAll('.device-offline-retry').forEach(updateRetry);
}

function updateRetry(button) {
  button.hidden = !retry || online;
  button.textContent = retry?.label || '';
  button.setAttribute('aria-disabled', String(!!retry?.disabled));
}

/** Keep the last-known notice above the scrollable contents of a dialog or the palette. */
export function showDeviceConnection(container, entityId, focusFallback, hasValue = true) {
  const existing = container.querySelector('.device-offline-note');
  // A retained favorite keeps its notice after login, but its Retry button still goes away.
  if (online && existing?.contains(document.activeElement))
    focusFallback()?.focus({ preventScroll: true });
  if (hasLiveState(entityId)) {
    if (!existing) return;
    if (existing.dataset.previousDescription)
      container.setAttribute('aria-describedby', existing.dataset.previousDescription);
    else container.removeAttribute('aria-describedby');
    existing.remove();
    return;
  }
  const label = hasValue ? t('Offline · last known value') : t('Offline');
  if (existing) {
    const text = existing.querySelector('[role="status"]');
    if (text.textContent !== label) text.textContent = label;
    updateRetry(existing.querySelector('button'));
    return;
  }
  const note = document.createElement('div');
  note.className = 'device-offline-note';
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  setLineIconContent(icon, 'wifi-off');
  const text = document.createElement('span');
  text.setAttribute('role', 'status');
  text.id = `device-offline-${++noticeId}`;
  text.textContent = label;
  const description = container.getAttribute('aria-describedby');
  if (description) note.dataset.previousDescription = description;
  container.setAttribute('aria-describedby', description ? `${description} ${text.id}` : text.id);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-secondary btn-sm device-offline-retry';
  button.onclick = () => {
    if (!online && !retry?.disabled) retry?.onClick();
  };
  updateRetry(button);
  note.append(icon, text, button);
  container.querySelector('.modal-header, .command-palette-search').after(note);
}
