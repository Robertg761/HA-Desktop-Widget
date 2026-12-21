/* global URL */

'use strict';

/**
 * Pure, dependency-free Home Assistant deep-link builder and menu helpers.
 *
 * Shared between the Electron main process (native context menus, desktop pins) and the Vite-built
 * renderer (entity detail dialogs, Command Search). Validates every base URL strictly against
 * http:/https:, strips any embedded credentials/query/hash, and never includes auth tokens.
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const DOMAIN_PATTERN = /^[a-z0-9_]+$/i;
const SCHEME_PREFIX_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function hasControlChars(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates and normalizes a Home Assistant base URL into `<origin><basePath>` without a trailing
 * slash, stripping any username, password, query string, or fragment.
 *
 * Returns `null` for non-http(s) protocols, malformed URLs, or missing hosts.
 *
 * @param {string | null | undefined} baseUrl
 * @returns {string | null}
 */
function normalizeHomeAssistantBaseUrl(baseUrl) {
  if (typeof baseUrl !== 'string') return null;
  const trimmed = baseUrl.trim();
  if (!trimmed || hasControlChars(trimmed)) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
  if (!parsed.hostname) return null;

  const normalizedPath = (parsed.pathname || '').replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Builds a validated Home Assistant dashboard/frontend URL from a base URL and relative route path.
 *
 * Rejects protocol-relative or cross-origin paths so callers can never redirect outside the
 * configured Home Assistant server.
 *
 * @param {string | null | undefined} baseUrl
 * @param {string} [routePath='/']
 * @returns {string | null}
 */
function buildHomeAssistantDashboardUrl(baseUrl, routePath = '/') {
  const normalizedBase = normalizeHomeAssistantBaseUrl(baseUrl);
  if (!normalizedBase) return null;

  const baseParsed = new URL(normalizedBase);
  const rawPath = routePath == null || routePath === '' ? '/' : routePath;
  if (typeof rawPath !== 'string') return null;

  const trimmedPath = rawPath.trim();
  if (!trimmedPath) return `${normalizedBase}/`;
  if (
    hasControlChars(trimmedPath) ||
    trimmedPath.includes('\\') ||
    trimmedPath.startsWith('//') ||
    SCHEME_PREFIX_PATTERN.test(trimmedPath)
  ) {
    return null;
  }

  const relativePath = trimmedPath.startsWith('/') ? trimmedPath : `/${trimmedPath}`;
  let target;
  try {
    target = new URL(`${normalizedBase}${relativePath}`);
  } catch {
    return null;
  }

  if (
    !ALLOWED_PROTOCOLS.has(target.protocol) ||
    target.origin !== baseParsed.origin ||
    target.username ||
    target.password
  ) {
    return null;
  }

  return target.toString();
}

/**
 * Extracts normalized entity identity and optional editor ID (`attributes.id`) from an entity
 * state object or entity ID string.
 *
 * @param {string | { entity_id?: string, entityId?: string, attributes?: { id?: string | number }, haEditId?: string | number } | null | undefined} entityOrId
 * @returns {{ entityId: string, domain: string, objectId: string, editId: string } | null}
 */
function extractEntityDescriptor(entityOrId) {
  if (!entityOrId) return null;

  let rawEntityId = '';
  let rawEditId = '';

  if (typeof entityOrId === 'string') {
    rawEntityId = entityOrId.trim();
  } else if (typeof entityOrId === 'object') {
    const candidateId =
      typeof entityOrId.entity_id === 'string'
        ? entityOrId.entity_id
        : typeof entityOrId.entityId === 'string'
          ? entityOrId.entityId
          : '';
    rawEntityId = candidateId.trim();

    const attrId = entityOrId.attributes?.id ?? entityOrId.haEditId;
    if (typeof attrId === 'string') {
      rawEditId = attrId.trim();
    } else if (typeof attrId === 'number' && Number.isFinite(attrId)) {
      rawEditId = String(attrId);
    }
  }

  if (!rawEntityId || hasControlChars(rawEntityId) || /\s/.test(rawEntityId)) {
    return null;
  }

  const dotIndex = rawEntityId.indexOf('.');
  if (dotIndex <= 0 || dotIndex === rawEntityId.length - 1) return null;

  const domain = rawEntityId.slice(0, dotIndex).toLowerCase();
  const objectId = rawEntityId.slice(dotIndex + 1);
  if (!DOMAIN_PATTERN.test(domain) || !objectId) return null;

  return {
    entityId: rawEntityId,
    domain,
    objectId,
    editId: hasControlChars(rawEditId) ? '' : rawEditId,
  };
}

/**
 * Whether Home Assistant has a direct editor route for this entity (automations and scenes with an
 * `attributes.id`, or scripts).
 *
 * @param {string | object | null | undefined} entityOrId
 * @returns {boolean}
 */
function supportsHomeAssistantEditUrl(entityOrId) {
  const descriptor = extractEntityDescriptor(entityOrId);
  if (!descriptor) return false;
  if (descriptor.domain === 'script') return true;
  if (descriptor.domain === 'automation' || descriptor.domain === 'scene') {
    return descriptor.editId.length > 0;
  }
  return false;
}

/**
 * Builds a Home Assistant deep link for an entity.
 *
 * - Default (`mode: 'view'`): `<base>/?more-info-entity-id=<encoded entity_id>`, which opens the entity's
 *   More Info dialog on any Home Assistant instance.
 * - `mode: 'edit'`:
 *   - `automation.*` (when `attributes.id` is present): `<base>/config/automation/edit/<encoded id>`
 *   - `script.*`: `<base>/config/script/edit/<encoded objectId>`
 *   - `scene.*` (when `attributes.id` is present): `<base>/config/scene/edit/<encoded id>`
 *   - Falls back to `<base>/?more-info-entity-id=<encoded entity_id>` otherwise.
 *
 * @param {string | null | undefined} baseUrl
 * @param {string | object | null | undefined} entityOrId
 * @param {{ mode?: 'view' | 'edit' }} [options]
 * @returns {string | null}
 */
function buildHomeAssistantEntityUrl(baseUrl, entityOrId, { mode = 'view' } = {}) {
  const normalizedBase = normalizeHomeAssistantBaseUrl(baseUrl);
  if (!normalizedBase) return null;

  const descriptor = extractEntityDescriptor(entityOrId);
  if (!descriptor) return null;

  if (mode === 'edit') {
    if (descriptor.domain === 'automation' && descriptor.editId) {
      return buildHomeAssistantDashboardUrl(
        normalizedBase,
        `/config/automation/edit/${encodeURIComponent(descriptor.editId)}`
      );
    }
    if (descriptor.domain === 'script') {
      return buildHomeAssistantDashboardUrl(
        normalizedBase,
        `/config/script/edit/${encodeURIComponent(descriptor.objectId)}`
      );
    }
    if (descriptor.domain === 'scene' && descriptor.editId) {
      return buildHomeAssistantDashboardUrl(
        normalizedBase,
        `/config/scene/edit/${encodeURIComponent(descriptor.editId)}`
      );
    }
  }

  return buildHomeAssistantDashboardUrl(
    normalizedBase,
    `/?more-info-entity-id=${encodeURIComponent(descriptor.entityId)}`
  );
}

/**
 * Builds native Electron context menu items for jumping to an entity in Home Assistant.
 *
 * @param {object} options
 * @param {string | null | undefined} options.baseUrl
 * @param {string | object | null | undefined} options.entity
 * @param {(key: string) => string} [options.t]
 * @param {(url: string) => void} options.openUrl
 * @returns {Array<{ label: string, click: () => void }>}
 */
function buildEntityHomeAssistantMenuItems({ baseUrl, entity, t = (key) => key, openUrl }) {
  if (typeof openUrl !== 'function') return [];
  const viewUrl = buildHomeAssistantEntityUrl(baseUrl, entity, { mode: 'view' });
  if (!viewUrl) return [];

  const items = [
    {
      label: t('Open in Home Assistant'),
      click: () => openUrl(viewUrl),
    },
  ];

  if (supportsHomeAssistantEditUrl(entity)) {
    const editUrl = buildHomeAssistantEntityUrl(baseUrl, entity, { mode: 'edit' });
    if (editUrl && editUrl !== viewUrl) {
      items.push({
        label: t('Edit in Home Assistant'),
        click: () => openUrl(editUrl),
      });
    }
  }

  return items;
}

/**
 * Builds the native Electron context menu template for a desktop pin window.
 *
 * @param {object} options
 * @param {string | null | undefined} options.baseUrl
 * @param {string | object | null | undefined} options.entity
 * @param {(key: string) => string} [options.t]
 * @param {(url: string) => void} options.openUrl
 * @param {() => void} [options.onFocusMain]
 * @param {() => void} [options.onUnpin]
 * @returns {Array<object>}
 */
function buildDesktopPinContextMenuTemplate({
  baseUrl,
  entity,
  t = (key) => key,
  openUrl,
  onFocusMain,
  onUnpin,
}) {
  const haItems = buildEntityHomeAssistantMenuItems({ baseUrl, entity, t, openUrl });
  const pinItems = [];
  if (typeof onFocusMain === 'function') {
    pinItems.push({
      label: t('Open widget'),
      click: () => onFocusMain(),
    });
  }
  if (typeof onUnpin === 'function') {
    pinItems.push({
      label: t('Unpin from Desktop'),
      click: () => onUnpin(),
    });
  }

  if (haItems.length && pinItems.length) {
    return [...haItems, { type: 'separator' }, ...pinItems];
  }
  return [...haItems, ...pinItems];
}

module.exports = {
  buildDesktopPinContextMenuTemplate,
  buildEntityHomeAssistantMenuItems,
  buildHomeAssistantDashboardUrl,
  buildHomeAssistantEntityUrl,
  extractEntityDescriptor,
  normalizeHomeAssistantBaseUrl,
  supportsHomeAssistantEditUrl,
};
