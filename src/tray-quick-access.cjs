'use strict';

/**
 * System tray Quick Access submenu helpers shared by the renderer (which picks actionable favorite
 * entities from live Home Assistant states) and the main process (which validates them and builds
 * Electron tray menu items).
 *
 * Anything a slip of the mouse should not set off is left out: locks and alarm panels, covers and
 * valves (a garage door, a water main), and sirens. A tray menu has nowhere to ask first, so these
 * stay in the widget, where a click can be confirmed or seen.
 */

const { describeEntity, getEntityDomain } = require('./entity-actions.cjs');

const MAX_TRAY_QUICK_ACCESS_ITEMS = 15;
const MAX_LABEL_LENGTH = 80;
const ENTITY_ID_PATTERN = /^[a-z0-9_]+\.[a-z0-9_]+$/i;

const SAFE_TRAY_QUICK_ACCESS_DOMAINS = new Set([
  'light',
  'switch',
  'fan',
  'input_boolean',
  'humidifier',
  'scene',
  'script',
  'button',
  'input_button',
  'media_player',
]);

const CHECKBOX_DOMAINS = new Set(['light', 'switch', 'fan', 'input_boolean', 'humidifier']);

function collectOrderedFavoriteEntityIds(config) {
  const seen = new Set();
  const ordered = [];
  const add = (id) => {
    if (typeof id !== 'string') return;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed) || !ENTITY_ID_PATTERN.test(trimmed)) return;
    seen.add(trimmed);
    ordered.push(trimmed);
  };

  const tabs = Array.isArray(config?.customTabs) ? config.customTabs : [];
  const activeTab = tabs.find((tab) => tab?.id === config?.activeTabId);
  if (Array.isArray(activeTab?.entityIds)) {
    activeTab.entityIds.forEach(add);
  }
  tabs.forEach((tab) => {
    if (tab === activeTab || !Array.isArray(tab?.entityIds)) return;
    tab.entityIds.forEach(add);
  });
  if (Array.isArray(config?.favoriteEntities)) {
    config.favoriteEntities.forEach(add);
  }
  return ordered;
}

/**
 * Builds the list of actionable favorite entities for the system tray Quick Access submenu.
 *
 * @param {object} config
 * @param {Record<string, object>} states
 * @param {object} [options]
 * @returns {Array<{ entityId: string, label: string, isToggle: boolean, checked: boolean }>}
 */
function buildTrayQuickAccessItems(config, states, { getDisplayName, getDisplayState } = {}) {
  const orderedIds = collectOrderedFavoriteEntityIds(config);
  const items = [];
  for (const entityId of orderedIds) {
    if (items.length >= MAX_TRAY_QUICK_ACCESS_ITEMS) break;
    const domain = getEntityDomain(entityId);
    if (!SAFE_TRAY_QUICK_ACCESS_DOMAINS.has(domain)) continue;
    const entity = states?.[entityId];
    if (!entity || typeof entity !== 'object') continue;
    const description = describeEntity(entity);
    if (!description.available) continue;
    if (description.click !== 'toggle' && description.click !== 'activate') continue;

    const rawName =
      typeof getDisplayName === 'function'
        ? getDisplayName(entity)
        : config?.customEntityNames?.[entityId] || entity.attributes?.friendly_name || entityId;
    const name = String(rawName || entityId).trim();
    const isToggle = CHECKBOX_DOMAINS.has(domain);
    const checked = isToggle && entity.state === 'on';
    const stateLabel =
      !isToggle &&
      domain !== 'scene' &&
      domain !== 'script' &&
      domain !== 'button' &&
      domain !== 'input_button'
        ? typeof getDisplayState === 'function'
          ? String(getDisplayState(entity) || '').trim()
          : String(entity.state || '').trim()
        : '';
    const label = (stateLabel ? `${name} (${stateLabel})` : name).slice(0, MAX_LABEL_LENGTH);

    items.push({
      entityId,
      label,
      isToggle,
      checked,
    });
  }
  return items;
}

/**
 * Validates and bounds a tray Quick Access payload sent from the renderer to the main process.
 *
 * @param {unknown} rawItems
 * @returns {Array<{ entityId: string, label: string, isToggle: boolean, checked: boolean }>}
 */
function sanitizeTrayQuickAccessItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of rawItems) {
    if (result.length >= MAX_TRAY_QUICK_ACCESS_ITEMS) break;
    if (!raw || typeof raw !== 'object') continue;
    const entityId = typeof raw.entityId === 'string' ? raw.entityId.trim() : '';
    if (!entityId || seen.has(entityId) || !ENTITY_ID_PATTERN.test(entityId)) continue;
    if (!SAFE_TRAY_QUICK_ACCESS_DOMAINS.has(getEntityDomain(entityId))) continue;
    const label = String(raw.label || entityId)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_LABEL_LENGTH);
    if (!label) continue;
    seen.add(entityId);
    result.push({
      entityId,
      label,
      isToggle: raw.isToggle === true,
      checked: raw.isToggle === true && raw.checked === true,
    });
  }
  return result;
}

/**
 * Converts sanitized Quick Access items into Electron tray submenu template entries.
 *
 * @param {Array<{ entityId: string, label: string, isToggle: boolean, checked: boolean }>} items
 * @param {object} options
 * @param {(key: string) => string} options.t
 * @param {(entityId: string) => void} options.onTrigger
 * @returns {Array<object>}
 */
function buildTrayQuickAccessMenuItems(items, { t = (key) => key, onTrigger = () => {} } = {}) {
  const safeItems = sanitizeTrayQuickAccessItems(items);
  if (!safeItems.length) return [];
  return [
    {
      label: t('Quick Access'),
      submenu: safeItems.map((item) => ({
        label: item.label,
        ...(item.isToggle ? { type: 'checkbox', checked: item.checked } : {}),
        click: () => onTrigger(item.entityId),
      })),
    },
  ];
}

module.exports = {
  MAX_TRAY_QUICK_ACCESS_ITEMS,
  SAFE_TRAY_QUICK_ACCESS_DOMAINS,
  buildTrayQuickAccessItems,
  buildTrayQuickAccessMenuItems,
  sanitizeTrayQuickAccessItems,
};
