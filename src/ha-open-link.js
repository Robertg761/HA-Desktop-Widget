import state from './state.js';
import websocket from './websocket.js';
import { showToast } from './dialogs.js';
import { t } from './i18n.js';
import { lineIconMarkup } from './entity-icons.js';
import { getRendererHost } from '@hadw/renderer/host.js';
import haDeepLinks from './ha-deep-links.cjs';

const { buildHomeAssistantDashboardUrl, buildHomeAssistantEntityUrl } = haDeepLinks;

/**
 * Returns the active Home Assistant base URL (using the active failover endpoint when connected,
 * falling back to the configured primary URL).
 *
 * @returns {string}
 */
function getActiveHomeAssistantBaseUrl() {
  const active = typeof websocket?.getActiveUrl === 'function' ? websocket.getActiveUrl() : '';
  return active || String(state.CONFIG?.homeAssistant?.url || '').trim();
}

/**
 * Opens a pre-validated http/https Home Assistant URL in the user's browser via the Electron host.
 *
 * @param {string | null} url
 * @returns {Promise<{ success: boolean, url?: string, error?: string }>}
 */
async function openHomeAssistantUrl(url) {
  if (!url) {
    showToast(t('Home Assistant URL is not configured.'), 'warning', 3000);
    return { success: false, error: 'Home Assistant URL is not configured' };
  }

  const host = getRendererHost();
  const opener =
    typeof host?.openExternal === 'function'
      ? (targetUrl) => host.openExternal(targetUrl)
      : typeof window !== 'undefined' && typeof window.electronAPI?.openExternal === 'function'
        ? (targetUrl) => window.electronAPI.openExternal(targetUrl)
        : null;

  if (!opener) {
    showToast(t('Could not open Home Assistant in your browser.'), 'error', 4000);
    return { success: false, error: 'External opener unavailable' };
  }

  try {
    const result = await opener(url);
    if (result && result.success === false) {
      showToast(t('Could not open Home Assistant in your browser.'), 'error', 4000);
      return { success: false, error: result.error || 'Could not open URL' };
    }
    return { success: true, url };
  } catch (error) {
    showToast(t('Could not open Home Assistant in your browser.'), 'error', 4000);
    return { success: false, error: error?.message || String(error) };
  }
}

/**
 * Opens the Home Assistant web UI dashboard (or a specific relative route) in the browser.
 *
 * @param {string} [routePath='/']
 * @returns {Promise<{ success: boolean, url?: string, error?: string }>}
 */
async function openHomeAssistantDashboard(routePath = '/') {
  const url = buildHomeAssistantDashboardUrl(getActiveHomeAssistantBaseUrl(), routePath);
  return openHomeAssistantUrl(url);
}

/**
 * Opens a specific Home Assistant entity (More Info dialog or editor) in the browser.
 *
 * @param {string | object} entityOrId
 * @param {{ mode?: 'view' | 'edit' }} [options]
 * @returns {Promise<{ success: boolean, url?: string, error?: string }>}
 */
async function openEntityInHomeAssistant(entityOrId, options = {}) {
  const entityId =
    typeof entityOrId === 'string'
      ? entityOrId.trim()
      : typeof entityOrId?.entity_id === 'string'
        ? entityOrId.entity_id.trim()
        : '';
  const liveEntity = (entityId && state.STATES?.[entityId]) || entityOrId;
  const url = buildHomeAssistantEntityUrl(getActiveHomeAssistantBaseUrl(), liveEntity, options);
  return openHomeAssistantUrl(url);
}

/**
 * Builds an accessible "Open in Home Assistant" icon link element for an entity, or returns `null`
 * when no valid Home Assistant base URL is configured.
 *
 * @param {string | object | null} entityOrId
 * @param {{ mode?: 'view' | 'edit' }} [options]
 * @returns {HTMLAnchorElement | null}
 */
function createOpenInHomeAssistantLink(entityOrId, options = {}) {
  if (!entityOrId) return null;

  const entityId =
    typeof entityOrId === 'string'
      ? entityOrId.trim()
      : typeof entityOrId?.entity_id === 'string'
        ? entityOrId.entity_id.trim()
        : '';
  const liveEntity = (entityId && state.STATES?.[entityId]) || entityOrId;
  const href = buildHomeAssistantEntityUrl(getActiveHomeAssistantBaseUrl(), liveEntity, options);
  if (!href) return null;

  const link = document.createElement('a');
  link.className = 'modal-ha-link';
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  if (entityId) link.dataset.openInHa = entityId;
  const label = t('Open in Home Assistant');
  link.title = label;
  link.setAttribute('aria-label', label);
  link.innerHTML = lineIconMarkup('external-link');
  link.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void openEntityInHomeAssistant(entityId || entityOrId, options);
  });
  return link;
}

/**
 * Attaches an accessible "Open in Home Assistant" icon link button to an entity detail modal's
 * header, grouped beside its Close button. No-ops when no valid Home Assistant URL is configured.
 *
 * @param {HTMLElement | null} modal
 * @param {string | object | null} entityOrId
 * @param {{ mode?: 'view' | 'edit' }} [options]
 * @returns {HTMLAnchorElement | null}
 */
function attachOpenInHomeAssistantHeaderButton(modal, entityOrId, options = {}) {
  if (!modal || !entityOrId) return null;
  const header = modal.querySelector('.modal-header');
  const closeBtn = header?.querySelector('.close-btn');
  if (!header || !closeBtn) return null;

  const link = createOpenInHomeAssistantLink(entityOrId, options);
  if (!link) return null;

  const existing = header.querySelector('.modal-ha-link');
  if (existing) existing.remove();

  let actions = header.querySelector('.modal-header-actions');
  if (!actions) {
    actions = document.createElement('div');
    actions.className = 'modal-header-actions';
    closeBtn.parentNode.insertBefore(actions, closeBtn);
    actions.appendChild(closeBtn);
  }
  actions.insertBefore(link, closeBtn);
  return link;
}

export {
  attachOpenInHomeAssistantHeaderButton,
  createOpenInHomeAssistantLink,
  getActiveHomeAssistantBaseUrl,
  openEntityInHomeAssistant,
  openHomeAssistantDashboard,
  openHomeAssistantUrl,
};
