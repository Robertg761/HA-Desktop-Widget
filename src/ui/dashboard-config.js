/** Persist Quick Access edits and reconcile the active page with the saved layout. */
import state from '../state.js';
import configStore from '../config-store.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import pageNameRules from '../page-names.cjs';
import { normalizeQuickAccessConfig } from '../quick-access-tabs.js';
import { getRendererHost } from '@hadw/renderer/host.js';
import { rightNowState } from './right-now-state.js';
import { renderQuickControls, populateQuickControlsList } from './callbacks.js';

function cloneConfigSnapshot(config = state.CONFIG) {
  return JSON.parse(JSON.stringify(config || {}));
}

// `restorePoint` says how the layout this replaces is kept for Restore dashboard (see
// rememberDashboard); an ordinary edit leaves it out.
function persistAuthoritativeConfig(nextConfig, restorePoint) {
  return configStore.update(nextConfig, { history: restorePoint || true });
}

async function persistAuthoritativeEntityIdReplacement(oldEntityId, newEntityId) {
  const host = getRendererHost();
  if (!host.canPersistConfig || typeof host.replaceConfigEntityId !== 'function') {
    throw new Error(t('Configuration updates are unavailable on this build.'));
  }
  try {
    const result = await host.replaceConfigEntityId(oldEntityId, newEntityId);
    const config = configStore.adopt(result?.config);
    return { changed: result?.changed === true, config };
  } catch (error) {
    const recoveredConfig = error?.result?.config;
    if (recoveredConfig?.homeAssistant) configStore.adopt(recoveredConfig);
    throw error;
  }
}

function showConfigPersistenceError(error) {
  const message = t('Error: {{error}}', {
    error: error?.message || t('Unknown error'),
  });
  dialogs.showToast(message, 'error', 4000);
}

function isQuickAccessManageModalOpen() {
  const modal = document.getElementById('quick-controls-modal');
  return !!modal && !modal.classList.contains('hidden') && modal.style.display !== 'none';
}

function renderQuickAccessConfigState() {
  renderQuickControls();
  // The manage list holds a row for every entity in the install, so rebuilding it on each page
  // switch is the most expensive part of the render. It is rebuilt again when the dialog opens.
  if (isQuickAccessManageModalOpen()) populateQuickControlsList({ resetSearch: false });
}

function buildQuickAccessConfigPatch(config) {
  return {
    ...(Array.isArray(config?.pageRules)
      ? { pageRules: cloneConfigSnapshot(config.pageRules) }
      : {}),
    customTabs: cloneConfigSnapshot(config?.customTabs || []),
    // Null, not left out, so moving Right now back to the end reaches main too.
    rightNowPageAfter:
      typeof config?.rightNowPageAfter === 'string' ? config.rightNowPageAfter : null,
    activeTabId: config?.activeTabId,
    favoriteEntities: [...(config?.favoriteEntities || [])],
    comparisonGraphs: cloneConfigSnapshot(config?.comparisonGraphs || []),
  };
}

// The layout as the host stores it, for telling whether a save changed it. A page nobody named is
// drawn with its name in the language and a marker, and comes back from the host unnamed: the same
// layout, not one to draw again.
function getStoredQuickAccessLayout(config) {
  const patch = buildQuickAccessConfigPatch(config);
  return JSON.stringify({ ...patch, customTabs: pageNameRules.toStoredPages(patch.customTabs) });
}

// Quick Access saves waiting for main. Duplicate page and Undo/Restore dashboard wait for these,
// which they would build on, but not for other config writes (a collapsed section, a colour).
let pendingQuickAccessWrites = 0;

// Holds a Quick Access layout at once and saves it. Main is sent only the Quick Access keys, so an
// older snapshot of the rest of the config cannot undo a change made elsewhere meanwhile.
function persistQuickAccessConfig(nextConfig, { rollbackOnFailure = true } = {}) {
  const pending = configStore.update(buildQuickAccessConfigPatch(nextConfig), {
    optimistic: true,
    rollbackOnFailure,
    history: true,
  });
  pendingQuickAccessWrites += 1;
  const settled = () => {
    pendingQuickAccessWrites -= 1;
  };
  pending.then(settled, settled);
  const rendered = getStoredQuickAccessLayout(state.CONFIG);
  return pending.then(
    (config) => {
      const isCurrent = config === state.CONFIG;
      // The optimistic render already drew this layout; only redraw when the host changed it.
      if (isCurrent && getStoredQuickAccessLayout(config) !== rendered) {
        renderQuickAccessConfigState();
      }
      return { success: true, config, isCurrent };
    },
    (error) => {
      console.error('Failed to persist Quick Access configuration:', error);
      const isCurrent = error?.superseded !== true;
      if (isCurrent) {
        if (rollbackOnFailure) renderQuickAccessConfigState();
        showConfigPersistenceError(error);
      }
      return { success: false, error, isCurrent };
    }
  );
}

function ensureQuickAccessConfig() {
  const normalized = normalizeQuickAccessConfig(state.CONFIG || {}, { withChanged: true });
  if (!state.CONFIG || normalized.changed) {
    void persistQuickAccessConfig(normalized.config, {
      // Keep the valid in-memory normalization if an automatic migration cannot
      // be written; the app can retry it later without restoring malformed state.
      rollbackOnFailure: false,
    });
  }
  return normalized.config;
}

function setQuickAccessConfig(nextConfig, options = {}) {
  const normalized = normalizeQuickAccessConfig(nextConfig || {});
  // A change that picks another page (adding one, deleting the one chosen) shows that page.
  if (normalized.activeTabId !== state.CONFIG?.activeTabId) rightNowState.rightNowSelected = false;
  const persistence = persistQuickAccessConfig(normalized);
  if (options.render !== false) {
    renderQuickAccessConfigState();
  }
  return persistence;
}

export {
  cloneConfigSnapshot,
  persistAuthoritativeConfig,
  persistAuthoritativeEntityIdReplacement,
  showConfigPersistenceError,
  renderQuickAccessConfigState,
  pendingQuickAccessWrites,
  ensureQuickAccessConfig,
  setQuickAccessConfig,
};
