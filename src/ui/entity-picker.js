/** Populate the Quick Access picker and add or remove selected entities. */
import state from '../state.js';
import * as utils from '../utils.js';
import { formatNumber, t } from '../i18n.js';
import { compareNames } from '../format.js';
import { renderEntityIcon } from '../entity-icons.js';
import {
  addEntityToQuickAccessView,
  getActiveQuickAccessTab,
  removeEntityFromQuickAccessView,
} from '../quick-access-tabs.js';
import { ensureQuickAccessConfig, setQuickAccessConfig } from './dashboard-config.js';
import { isDevelopmentClimateOverlayEntity, setEntityListEmpty } from './navigation.js';

// Opening the dialog starts a fresh search; a rebuild after Add or Remove keeps the search, and
// focus on the same row's button.
function populateQuickControlsList({ resetSearch = true } = {}) {
  try {
    const list = document.getElementById('quick-controls-list');
    const searchInput = document.getElementById('quick-controls-search');
    const targetHint = document.getElementById('quick-controls-target-hint');
    if (!list) return;
    const pageSize = 50;
    if (resetSearch) list.dataset.page = '0';
    let page = Number(list.dataset.page) || 0;
    let searchTimer = null;
    let pager = document.getElementById('quick-controls-pagination');
    if (!pager) {
      pager = document.createElement('div');
      pager.id = 'quick-controls-pagination';
      pager.className = 'entity-selector-pagination';
      list.after(pager);
    }
    const previous = document.createElement('button');
    previous.type = 'button';
    previous.className = 'btn btn-secondary btn-sm';
    previous.textContent = t('Previous');
    const count = document.createElement('span');
    count.className = 'entity-selector-pagination-status';
    count.setAttribute('role', 'status');
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'btn btn-secondary btn-sm';
    next.textContent = t('Next');
    pager.replaceChildren(previous, count, next);

    const renderList = () => {
      const filter = searchInput ? searchInput.value.toLowerCase() : '';
      const config = ensureQuickAccessConfig();
      const activeTab = getActiveQuickAccessTab(config);

      if (targetHint) {
        targetHint.textContent = t('Adding to: {{name}}', { name: activeTab?.name || '' });
      }

      // Score and filter entities
      const scored = Object.values(state.STATES)
        .filter((e) => !e.entity_id.startsWith('sun.') && !e.entity_id.startsWith('zone.'))
        .map((entity) => {
          if (!filter) {
            return { entity, score: 1 };
          }
          // Search both display name and entity ID
          const nameScore = utils.getSearchScore(utils.getEntityDisplayName(entity), filter);
          const idScore = utils.getSearchScore(entity.entity_id, filter, { fuzzy: false });
          return { entity, score: nameScore + idScore };
        });
      const scoredEntities = utils.filterSearchMatches(scored).sort((a, b) => {
        // Sort by score first, then alphabetically
        if (b.score !== a.score) {
          return b.score - a.score;
        }
        return compareNames(
          utils.getEntityDisplayName(a.entity),
          utils.getEntityDisplayName(b.entity)
        );
      });

      const pages = Math.max(1, Math.ceil(scoredEntities.length / pageSize));
      page = Math.min(page, pages - 1);
      list.dataset.page = String(page);
      const pageNumbers = { page: formatNumber(page + 1), pages: formatNumber(pages) };
      count.textContent =
        scoredEntities.length === 1
          ? t('Page {{page}} of {{pages}} · 1 entity', pageNumbers)
          : t('Page {{page}} of {{pages}} · {{count}} entities', {
              ...pageNumbers,
              count: formatNumber(scoredEntities.length),
            });
      previous.setAttribute('aria-disabled', String(page === 0));
      next.setAttribute('aria-disabled', String(page >= pages - 1));
      previous.onclick = () => {
        if (page > 0) {
          page -= 1;
          renderList();
        }
      };
      next.onclick = () => {
        if (page < pages - 1) {
          page += 1;
          renderList();
        }
      };
      pager.hidden = scoredEntities.length <= pageSize;
      list.innerHTML = '';
      setEntityListEmpty(list, scoredEntities.length ? '' : t('No matching entities'));
      if (!scoredEntities.length) return;

      scoredEntities.slice(page * pageSize, (page + 1) * pageSize).forEach(({ entity }) => {
        const item = document.createElement('div');
        item.className = 'entity-item';

        const isOverlayDemo = isDevelopmentClimateOverlayEntity(entity.entity_id);
        const isInActiveView = isOverlayDemo || activeTab?.entityIds.includes(entity.entity_id);

        const main = document.createElement('div');
        main.className = 'entity-item-main';

        const icon = document.createElement('span');
        icon.className = 'entity-icon';
        renderEntityIcon(icon, entity);

        const info = document.createElement('div');
        info.className = 'entity-item-info';

        const name = document.createElement('span');
        name.className = 'entity-name';
        name.textContent = utils.getEntityDisplayName(entity);

        const id = document.createElement('span');
        id.className = 'entity-id';
        id.title = entity.entity_id;
        id.textContent = entity.entity_id;

        info.appendChild(name);
        info.appendChild(id);
        main.appendChild(icon);
        main.appendChild(info);

        item.classList.toggle('is-added', !!isInActiveView && !isOverlayDemo);

        const actions = document.createElement('div');
        actions.className = 'entity-item-actions quick-access-entity-actions';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = `entity-selector-btn ${isInActiveView ? 'remove' : 'add'}`;
        button.dataset.entityId = entity.entity_id;
        button.textContent = isOverlayDemo
          ? t('Development demo')
          : isInActiveView
            ? t('Remove')
            : t('Add');
        // Fifty rows of "Add" and "Remove" tell a screen reader nothing without the entity's name.
        const rowName = utils.getEntityDisplayName(entity);
        if (!isOverlayDemo) {
          button.setAttribute(
            'aria-label',
            isInActiveView
              ? t('Remove {{name}}', { name: rowName })
              : t('Add {{name}}', { name: rowName })
          );
        }
        button.disabled = isOverlayDemo;
        button.onclick = isOverlayDemo ? null : () => toggleQuickAccess(entity.entity_id);

        actions.appendChild(button);

        item.appendChild(main);
        item.appendChild(actions);

        list.appendChild(item);
      });
    };

    if (searchInput && resetSearch) searchInput.value = '';
    const focusedEntityId = list.contains(document.activeElement)
      ? document.activeElement.dataset.entityId
      : null;
    renderList();
    if (focusedEntityId) {
      const button = [...list.querySelectorAll('.entity-selector-btn')].find(
        (candidate) => candidate.dataset.entityId === focusedEntityId
      );
      (button || searchInput)?.focus();
    }

    // Set up search with proper scoring
    if (searchInput) {
      searchInput.oninput = () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          page = 0;
          renderList();
        }, 150);
      };
      // Note: Focus is managed by trapFocus() in renderer.js when modal opens
    }
  } catch (error) {
    console.error('Error populating quick controls list:', error);
  }
}

function toggleQuickAccess(entityId) {
  try {
    if (isDevelopmentClimateOverlayEntity(entityId)) return;
    const config = ensureQuickAccessConfig();
    const activeTab = getActiveQuickAccessTab(config);
    // Page-scoped: a duplicated page shares entities with its original, so ticking or unticking
    // here must not touch any other page.
    const nextConfig = activeTab?.entityIds.includes(entityId)
      ? removeEntityFromQuickAccessView(config, entityId, activeTab.id)
      : addEntityToQuickAccessView(config, entityId, activeTab?.id);
    setQuickAccessConfig(nextConfig);
  } catch (error) {
    console.error('Error toggling quick access:', error);
  }
}

export { populateQuickControlsList };
