/**
 * RendererHost implementation backed by the Electron preload API.
 *
 * Media URLs resolve to the ha:// custom protocol served by the main
 * process, which owns Home Assistant authentication for camera and artwork
 * requests. Browser hosts resolve the same specs to Home Assistant's own
 * authenticated endpoints instead.
 */

import { base64Encode } from './utils.js';
import releaseFeatures from './release-features.cjs';

function mediaQuery({ preview, cacheKey }) {
  const params = [];
  if (preview !== undefined) params.push(`preview=${encodeURIComponent(preview)}`);
  if (cacheKey !== undefined) params.push(`t=${encodeURIComponent(cacheKey)}`);
  return params.length ? `?${params.join('&')}` : '';
}

function createElectronHost(
  electronAPI,
  appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''
) {
  return {
    capabilities: Object.freeze({
      isElectron: true,
      isPreview: false,
      supportsPins: true,
      supportsTray: releaseFeatures.supportsLiveTrayValues(appVersion),
      supportsFrostedGlass: true,
      supportsDrag: true,
    }),
    canPersistConfig: typeof electronAPI.updateConfig === 'function',
    getConfig: () => electronAPI.getConfig(),
    updateConfig: (patch) => electronAPI.updateConfig(patch),
    // The revision of the newest config this window has seen, for a write to name later.
    getConfigRevision: () => electronAPI.getConfigRevision?.() ?? null,
    replaceConfigEntityId:
      typeof electronAPI.replaceConfigEntityId === 'function'
        ? (oldEntityId, newEntityId) => electronAPI.replaceConfigEntityId(oldEntityId, newEntityId)
        : null,
    onConfigUpdated: (callback) => electronAPI.onConfigUpdated(callback),
    debugLog: (...args) => electronAPI.debugLog?.(...args),
    openExternal:
      typeof electronAPI.openExternal === 'function'
        ? (url) => electronAPI.openExternal(url)
        : null,
    showEntityContextMenu: (entityId, supportInfo, movePages) =>
      electronAPI.showEntityTileMenu(entityId, supportInfo, movePages),
    resolveMediaUrl(spec) {
      switch (spec?.kind) {
        case 'camera_snapshot':
          return `ha://camera/${encodeURIComponent(spec.entityId)}${mediaQuery(spec)}`;
        case 'camera_stream':
          return `ha://camera_stream/${encodeURIComponent(spec.entityId)}${mediaQuery(spec)}`;
        case 'camera_hls':
          return `ha://hls${spec.path}${spec.search || ''}`;
        case 'media_artwork':
          return `ha://media_artwork/${base64Encode(spec.url)}${mediaQuery(spec)}`;
        default:
          return '';
      }
    },
  };
}

export { createElectronHost };
