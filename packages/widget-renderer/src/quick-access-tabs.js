import { t } from './i18n.js';
import pageNames from '../../../src/page-names.cjs';

const { defaultPageName, toStoredPages } = pageNames;

const DEFAULT_QUICK_ACCESS_TAB_ID = 'default';
const VALID_PAGE_SOURCE_KINDS = new Set(['area', 'floor', 'label']);

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizePageSource(source) {
  if (!isObject(source)) return null;
  const kind = typeof source.kind === 'string' ? source.kind.trim() : '';
  const id = typeof source.id === 'string' ? source.id.trim() : '';
  if (!VALID_PAGE_SOURCE_KINDS.has(kind) || !id) return null;
  return { kind, id };
}

function normalizeEntityIds(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.reduce((acc, entityId) => {
    if (typeof entityId !== 'string') return acc;
    const trimmed = entityId.trim();
    if (!trimmed || seen.has(trimmed)) return acc;
    seen.add(trimmed);
    acc.push(trimmed);
    return acc;
  }, []);
}

function getFavoriteEntityUnion(tabs) {
  const seen = new Set();
  return tabs.reduce((acc, tab) => {
    normalizeEntityIds(tab?.entityIds).forEach((entityId) => {
      if (seen.has(entityId)) return;
      seen.add(entityId);
      acc.push(entityId);
    });
    return acc;
  }, []);
}

// Fallback names are only used for pages that have none, so they follow the active language.
function normalizeTabName(name, fallback = defaultPageName(0, t)) {
  if (typeof name !== 'string') return fallback;
  const trimmed = name.trim();
  return trimmed || fallback;
}

function normalizeTabId(id, index) {
  if (typeof id !== 'string') return `${DEFAULT_QUICK_ACCESS_TAB_ID}-${index + 1}`;
  const trimmed = id.trim();
  return trimmed || `${DEFAULT_QUICK_ACCESS_TAB_ID}-${index + 1}`;
}

// Where each id's numbering got to in a set of used ids, so many pages sharing one id are
// numbered in a single pass instead of each counting up from 2 past all the earlier ones.
// Ids are only ever added to a set, so everything below the remembered number stays taken.
const nextSuffixes = new WeakMap();

function makeUniqueTabId(baseId, usedIds) {
  if (!nextSuffixes.has(usedIds)) nextSuffixes.set(usedIds, new Map());
  const suffixes = nextSuffixes.get(usedIds);
  let candidate = baseId;
  if (usedIds.has(candidate)) {
    let suffix = suffixes.get(baseId) || 2;
    candidate = `${baseId}-${suffix}`;
    while (usedIds.has(candidate)) {
      suffix += 1;
      candidate = `${baseId}-${suffix}`;
    }
    suffixes.set(baseId, suffix + 1);
  }
  usedIds.add(candidate);
  return candidate;
}

function normalizeExistingTabs(customTabs) {
  if (!Array.isArray(customTabs)) return [];
  const usedIds = new Set();
  return customTabs.reduce((acc, rawTab, index) => {
    if (!isObject(rawTab)) return acc;
    const baseId = normalizeTabId(rawTab.id, index);
    const id = makeUniqueTabId(baseId, usedIds);
    // A page without a name (or marked as showing the default one) is named for the language now
    // active. It is marked, so that it is stored unnamed and not in the language of the day.
    const isDefaultName = rawTab.nameIsDefault === true || !normalizeTabName(rawTab.name, '');
    const name = isDefaultName ? defaultPageName(index, t) : normalizeTabName(rawTab.name, '');
    const entityIds = normalizeEntityIds(
      Array.isArray(rawTab.entityIds) ? rawTab.entityIds : rawTab.entities
    );
    const source = normalizePageSource(rawTab.source);
    acc.push({
      id,
      name,
      entityIds,
      ...(isDefaultName ? { nameIsDefault: true } : {}),
      ...(source ? { source } : {}),
    });
    return acc;
  }, []);
}

function normalizeQuickAccessConfig(config, options = {}) {
  const source = isObject(config) ? config : {};
  let tabs = normalizeExistingTabs(source.customTabs);

  if (tabs.length === 0) {
    tabs = [
      {
        id: DEFAULT_QUICK_ACCESS_TAB_ID,
        name: defaultPageName(0, t),
        nameIsDefault: true,
        entityIds: normalizeEntityIds(source.favoriteEntities),
      },
    ];
  }

  const activeTabId = tabs.some((tab) => tab.id === source.activeTabId)
    ? source.activeTabId
    : tabs[0].id;

  const normalizedConfig = {
    ...source,
    customTabs: tabs,
    activeTabId,
    favoriteEntities: getFavoriteEntityUnion(tabs),
  };

  if (options.withChanged) {
    const changed =
      JSON.stringify({
        customTabs: toStoredPages(source.customTabs),
        activeTabId: source.activeTabId,
        favoriteEntities: source.favoriteEntities,
      }) !==
      JSON.stringify({
        // As stored: a name filled in for the language only is no change to what is saved.
        customTabs: toStoredPages(normalizedConfig.customTabs),
        activeTabId: normalizedConfig.activeTabId,
        favoriteEntities: normalizedConfig.favoriteEntities,
      });
    return { config: normalizedConfig, changed };
  }

  return normalizedConfig;
}

function getActiveQuickAccessTab(config) {
  const normalized = normalizeQuickAccessConfig(config);
  return (
    normalized.customTabs.find((tab) => tab.id === normalized.activeTabId) ||
    normalized.customTabs[0]
  );
}

function addQuickAccessView(config, name, options = {}) {
  const normalized = normalizeQuickAccessConfig(config);
  const idFactory =
    typeof options.idFactory === 'function'
      ? options.idFactory
      : () => `view-${Date.now().toString(36)}`;
  const usedIds = new Set(normalized.customTabs.map((tab) => tab.id));
  const rawId = makeUniqueTabId(normalizeTabId(idFactory(), normalized.customTabs.length), usedIds);
  const source = normalizePageSource(options.source);
  const nextTabs = [
    ...normalized.customTabs,
    {
      id: rawId,
      name: normalizeTabName(name, t('New view')),
      entityIds: [],
      ...(source ? { source } : {}),
    },
  ];
  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: nextTabs,
    activeTabId: rawId,
  });
}

function renameQuickAccessView(config, tabId, name) {
  const normalized = normalizeQuickAccessConfig(config);
  const nextName = normalizeTabName(name, '');
  if (!nextName) return normalized;
  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: normalized.customTabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      // The name shown for an unnamed page, typed back as it is, names nothing: the page stays
      // unnamed rather than keeping today's language for good.
      if (tab.nameIsDefault && tab.name === nextName) return tab;
      const { nameIsDefault: _unnamed, ...named } = tab;
      return { ...named, name: nextName };
    }),
  });
}

function deleteQuickAccessView(config, tabId) {
  const normalized = normalizeQuickAccessConfig(config);
  if (normalized.customTabs.length <= 1) return normalized;
  const nextTabs = normalized.customTabs.filter((tab) => tab.id !== tabId);
  if (nextTabs.length === normalized.customTabs.length) return normalized;
  // Deleting the page on screen moves to its neighbour (the next page, or the previous one when
  // it was last) instead of jumping back to the first page.
  const deletedIndex = normalized.customTabs.findIndex((tab) => tab.id === tabId);
  // Right now stays where it was along the strip: after the page before the deleted one.
  const rightNowIndex = getRightNowPageIndex(normalized);
  const rightNowPlace =
    normalized.rightNowPageAfter === tabId
      ? { rightNowPageAfter: rightNowPageAfterAt(nextTabs, rightNowIndex - 1) }
      : {};
  const activeTabId =
    normalized.activeTabId === tabId
      ? nextTabs[Math.min(deletedIndex, nextTabs.length - 1)].id
      : normalized.activeTabId;
  return normalizeQuickAccessConfig({
    ...normalized,
    ...(Array.isArray(normalized.pageRules)
      ? { pageRules: normalized.pageRules.filter((rule) => rule?.pageId !== tabId) }
      : {}),
    ...rightNowPlace,
    customTabs: nextTabs,
    activeTabId,
  });
}

// A page nobody named is shown with a name that comes from its place ("Home" first, "View 2"
// after), so moving it would rename it: "Home" would turn into "View 2" behind the page dragged in
// front of it, and two unnamed pages would swap contents under names that stay put. A page keeps
// the name it was showing instead: an unnamed page that ends up at another place gets that name
// as its own. `before` and `after` are normalized page lists.
function keepShownNamesOfMovedPages(before, after) {
  const placeBefore = new Map(before.map((tab, index) => [tab.id, index]));
  return after.map((tab, index) => {
    if (!tab.nameIsDefault || placeBefore.get(tab.id) === index) return tab;
    const { nameIsDefault: _unnamed, ...named } = tab;
    return named;
  });
}

// Moves a page to another place in the page order. The page on screen stays the same one; a place
// past either end is the end. Right now keeps its own place (see moveQuickAccessStripItem).
function moveQuickAccessView(config, tabId, toIndex) {
  const normalized = normalizeQuickAccessConfig(config);
  const fromIndex = normalized.customTabs.findIndex((tab) => tab.id === tabId);
  if (fromIndex < 0 || !Number.isFinite(toIndex)) return normalized;
  const targetIndex = Math.max(0, Math.min(Math.trunc(toIndex), normalized.customTabs.length - 1));
  if (targetIndex === fromIndex) return normalized;
  const nextTabs = [...normalized.customTabs];
  const [moved] = nextTabs.splice(fromIndex, 1);
  nextTabs.splice(targetIndex, 0, moved);
  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: keepShownNamesOfMovedPages(normalized.customTabs, nextTabs),
  });
}

// --- Right now's place among the pages ---
// Right now is not a stored page, so its place is kept beside the pages as the page it follows
// (`rightNowPageAfter`): '' puts it before every page, and none (or a page that is gone) after
// every page. See the ADR on Right now's place in docs/adr/.
const RIGHT_NOW_STRIP_ID = 'right-now';

// Where Right now sits among the pages: 0 before the first, customTabs.length after the last.
function getRightNowPageIndex(config) {
  const tabs = Array.isArray(config?.customTabs) ? config.customTabs : [];
  const after = config?.rightNowPageAfter;
  if (after === '') return 0;
  const index = typeof after === 'string' ? tabs.findIndex((tab) => tab?.id === after) : -1;
  return index < 0 ? tabs.length : index + 1;
}

// The ids along the page strip: the pages, with Right now at its place.
function getQuickAccessStripOrder(config) {
  const ids = (Array.isArray(config?.customTabs) ? config.customTabs : []).map((tab) => tab.id);
  ids.splice(getRightNowPageIndex(config), 0, RIGHT_NOW_STRIP_ID);
  return ids;
}

// The stored value for Right now at `index` among `tabs`; null (none) is after every page.
function rightNowPageAfterAt(tabs, index) {
  if (index >= tabs.length) return null;
  return index <= 0 ? '' : tabs[index - 1].id;
}

// Moves a page, or Right now (RIGHT_NOW_STRIP_ID), to another place along the strip of pages with
// Right now among them. Moving one past the other changes Right now's place, not a page's.
function moveQuickAccessStripItem(config, itemId, toIndex) {
  const normalized = normalizeQuickAccessConfig(config);
  const order = getQuickAccessStripOrder(normalized);
  const fromIndex = order.indexOf(itemId);
  if (fromIndex < 0 || !Number.isFinite(toIndex)) return normalized;
  const targetIndex = Math.max(0, Math.min(Math.trunc(toIndex), order.length - 1));
  if (targetIndex === fromIndex) return normalized;
  order.splice(fromIndex, 1);
  order.splice(targetIndex, 0, itemId);

  const tabsById = new Map(normalized.customTabs.map((tab) => [tab.id, tab]));
  const customTabs = keepShownNamesOfMovedPages(
    normalized.customTabs,
    order.filter((id) => id !== RIGHT_NOW_STRIP_ID).map((id) => tabsById.get(id))
  );
  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs,
    rightNowPageAfter: rightNowPageAfterAt(customTabs, order.indexOf(RIGHT_NOW_STRIP_ID)),
  });
}

function setActiveQuickAccessView(config, tabId) {
  const normalized = normalizeQuickAccessConfig(config);
  if (!normalized.customTabs.some((tab) => tab.id === tabId)) return normalized;
  return normalizeQuickAccessConfig({
    ...normalized,
    activeTabId: tabId,
  });
}

function moveEntityToQuickAccessView(config, entityId, tabId) {
  const normalized = normalizeQuickAccessConfig(config);
  if (typeof entityId !== 'string' || !entityId.trim()) return normalized;
  const trimmedEntityId = entityId.trim();
  const targetExists = normalized.customTabs.some((tab) => tab.id === tabId);
  const nextTabs = normalized.customTabs.map((tab) => {
    const withoutEntity = tab.entityIds.filter((id) => id !== trimmedEntityId);
    if (targetExists && tab.id === tabId) {
      return {
        ...tab,
        entityIds: withoutEntity.includes(trimmedEntityId)
          ? withoutEntity
          : [...withoutEntity, trimmedEntityId],
      };
    }
    return { ...tab, entityIds: withoutEntity };
  });

  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: nextTabs,
  });
}

function removeEntityFromQuickAccessViews(config, entityId) {
  return moveEntityToQuickAccessView(config, entityId, null);
}

// Page-scoped add/remove. A duplicated page holds the same entities as its original, so adding or
// removing a tile on one page must leave every other page alone (unlike move, which is exclusive).
function addEntityToQuickAccessView(config, entityId, tabId) {
  const normalized = normalizeQuickAccessConfig(config);
  if (typeof entityId !== 'string' || !entityId.trim()) return normalized;
  const trimmedEntityId = entityId.trim();
  if (!normalized.customTabs.some((tab) => tab.id === tabId)) return normalized;
  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: normalized.customTabs.map((tab) =>
      tab.id === tabId && !tab.entityIds.includes(trimmedEntityId)
        ? { ...tab, entityIds: [...tab.entityIds, trimmedEntityId] }
        : tab
    ),
  });
}

function removeEntityFromQuickAccessView(config, entityId, tabId) {
  const normalized = normalizeQuickAccessConfig(config);
  if (typeof entityId !== 'string' || !entityId.trim()) return normalized;
  const trimmedEntityId = entityId.trim();
  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: normalized.customTabs.map((tab) =>
      tab.id === tabId
        ? { ...tab, entityIds: tab.entityIds.filter((id) => id !== trimmedEntityId) }
        : tab
    ),
  });
}

// Moves a tile from one page to the end of another. The same entity on any third page stays, and
// a page that already shows it keeps its one tile: the moved tile just leaves where it was.
function moveTileToQuickAccessView(config, entityId, fromTabId, toTabId) {
  const normalized = normalizeQuickAccessConfig(config);
  const from = normalized.customTabs.find((tab) => tab.id === fromTabId);
  const to = normalized.customTabs.find((tab) => tab.id === toTabId);
  if (!from || !to || from === to || !from.entityIds.includes(entityId)) return normalized;
  return addEntityToQuickAccessView(
    removeEntityFromQuickAccessView(normalized, entityId, fromTabId),
    entityId,
    toTabId
  );
}

function setQuickAccessViewSource(config, tabId, source, options = {}) {
  const normalized = normalizeQuickAccessConfig(config);
  if (!normalized.customTabs.some((tab) => tab.id === tabId)) return normalized;
  const nextSource = normalizePageSource(source);
  const hasEntityIds = Array.isArray(options.entityIds);
  const nextEntityIds = hasEntityIds ? normalizeEntityIds(options.entityIds) : null;
  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: normalized.customTabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      const { source: _previousSource, ...rest } = tab;
      return {
        ...rest,
        ...(hasEntityIds ? { entityIds: nextEntityIds } : {}),
        ...(nextSource ? { source: nextSource } : {}),
      };
    }),
  });
}

function reorderQuickAccessView(config, tabId, entityIds) {
  const normalized = normalizeQuickAccessConfig(config);
  const targetTab = normalized.customTabs.find((tab) => tab.id === tabId);
  if (!targetTab) return normalized;

  const currentIds = new Set(targetTab.entityIds);
  const normalizedOrder = normalizeEntityIds(entityIds);
  const ordered = targetTab.source
    ? normalizedOrder
    : normalizedOrder.filter((entityId) => currentIds.has(entityId));
  const orderedSet = new Set(ordered);
  const remaining = targetTab.entityIds.filter((entityId) => !orderedSet.has(entityId));

  return normalizeQuickAccessConfig({
    ...normalized,
    customTabs: normalized.customTabs.map((tab) =>
      tab.id === tabId ? { ...tab, entityIds: [...ordered, ...remaining] } : tab
    ),
  });
}

export {
  RIGHT_NOW_STRIP_ID,
  DEFAULT_QUICK_ACCESS_TAB_ID,
  addEntityToQuickAccessView,
  addQuickAccessView,
  deleteQuickAccessView,
  getActiveQuickAccessTab,
  getFavoriteEntityUnion,
  getQuickAccessStripOrder,
  getRightNowPageIndex,
  moveEntityToQuickAccessView,
  moveQuickAccessStripItem,
  moveQuickAccessView,
  moveTileToQuickAccessView,
  normalizePageSource,
  normalizeQuickAccessConfig,
  removeEntityFromQuickAccessView,
  removeEntityFromQuickAccessViews,
  renameQuickAccessView,
  reorderQuickAccessView,
  setActiveQuickAccessView,
  setQuickAccessViewSource,
};
