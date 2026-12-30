'use strict';

/**
 * Home Assistant endpoint selection: primary URL and optional fallback URL (e.g. a local LAN
 * address paired with a remote Nabu Casa or reverse-proxy URL for laptops).
 *
 * Dependency-free CommonJS so both the main process (ha:// protocol, OAuth token refresh) and the
 * Vite-built renderer (WebSocket, camera/notification URLs) use the exact same rules.
 */

const { normalizeAddress } = require('./address-check.cjs');

/**
 * Normalizes the optional fallback Home Assistant URL from a config object, returning '' when
 * absent, invalid, or identical to the primary URL.
 *
 * @param {import('../types/ha').WidgetConfig | null | undefined} config
 * @returns {string}
 */
function getFallbackHomeAssistantUrl(config) {
  const primary = normalizeAddress(config?.homeAssistant?.url) || '';
  const fallback = normalizeAddress(config?.homeAssistant?.fallbackUrl) || '';
  if (!fallback || fallback === primary) return '';
  return fallback;
}

/**
 * Returns the ordered, deduplicated list of configured Home Assistant URLs: primary first,
 * followed by the optional fallback URL if configured and distinct.
 *
 * @param {import('../types/ha').WidgetConfig | null | undefined} config
 * @returns {string[]}
 */
function getHomeAssistantUrls(config) {
  const primary = normalizeAddress(config?.homeAssistant?.url) || '';
  const fallback = getFallbackHomeAssistantUrl(config);
  const urls = [];
  if (primary) urls.push(primary);
  if (fallback && fallback !== primary) urls.push(fallback);
  return urls;
}

/**
 * Whether a distinct, valid fallback Home Assistant URL is configured alongside the primary URL.
 *
 * @param {import('../types/ha').WidgetConfig | null | undefined} config
 * @returns {boolean}
 */
function hasFallbackHomeAssistantUrl(config) {
  return getHomeAssistantUrls(config).length > 1;
}

/**
 * Resolves the active Home Assistant URL to use right now: `preferredUrl` when it matches one of
 * the currently configured endpoints, otherwise the primary URL (or '' when unconfigured).
 *
 * @param {import('../types/ha').WidgetConfig | null | undefined} config
 * @param {string} [preferredUrl]
 * @returns {string}
 */
function resolveActiveHomeAssistantUrl(config, preferredUrl = '') {
  const urls = getHomeAssistantUrls(config);
  if (!urls.length) return '';
  const normalizedPreferred = normalizeAddress(preferredUrl) || '';
  if (normalizedPreferred && urls.includes(normalizedPreferred)) {
    return normalizedPreferred;
  }
  return urls[0];
}

/**
 * Returns the alternate configured Home Assistant URL to try when `failedUrl` is unreachable,
 * or '' when no alternate endpoint is configured.
 *
 * @param {import('../types/ha').WidgetConfig | null | undefined} config
 * @param {string} failedUrl
 * @returns {string}
 */
function getAlternateHomeAssistantUrl(config, failedUrl) {
  const urls = getHomeAssistantUrls(config);
  if (urls.length < 2) return '';
  const normalizedFailed = normalizeAddress(failedUrl) || '';
  return urls.find((url) => url !== normalizedFailed) || '';
}

module.exports = {
  getAlternateHomeAssistantUrl,
  getFallbackHomeAssistantUrl,
  getHomeAssistantUrls,
  hasFallbackHomeAssistantUrl,
  resolveActiveHomeAssistantUrl,
};
