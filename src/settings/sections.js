/** Hydrate expandable personalization sections and preserve focus in rebuilt lists. */
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import { syncSlidingIndicator } from '../motion.js';
import { ensureCustomEntityIconChoicesLoaded } from './icon-search.js';
import { renderPrimaryCardsEntityList, renderCustomEntityIconsList } from './callbacks.js';

const PERSONALIZATION_SECTION_STATE_KEY = 'personalizationSectionsCollapsed';

const PERSONALIZATION_SECTION_PERSIST_DEBOUNCE_MS = 250;

const PERSONALIZATION_LAZY_SECTION_IDS = new Set([
  'primary-cards-section',
  'custom-entity-icons-section',
]);

const personalizationSectionPersistTimers = new Map();

const hydratedPersonalizationSections = new Set();

/**
 * Slide each segmented control's highlight under its selected option. Controls on a hidden page
 * have no layout yet and are placed when their page opens.
 * @param {ParentNode} [root=document] - Where to look for segmented controls.
 */
function syncSegmentedIndicators(root = document) {
  root?.querySelectorAll?.('.segmented-control').forEach((control) => {
    syncSlidingIndicator(
      control,
      control.querySelector('.segmented-option.active, .btn.btn-primary') || null
    );
  });
}

function getSavedPersonalizationSectionStates() {
  const savedStates = state.CONFIG?.ui?.[PERSONALIZATION_SECTION_STATE_KEY];
  if (!savedStates || typeof savedStates !== 'object') return {};
  return Object.entries(savedStates).reduce((acc, [sectionId, isCollapsed]) => {
    if (!sectionId || isCollapsed !== true) return acc;
    acc[sectionId] = true;
    return acc;
  }, {});
}

function hydratePersonalizationSectionIfNeeded(section) {
  if (!section || !section.id) return;
  if (!PERSONALIZATION_LAZY_SECTION_IDS.has(section.id)) return;
  if (hydratedPersonalizationSections.has(section.id)) return;

  if (section.id === 'primary-cards-section') {
    renderPrimaryCardsEntityList();
  } else if (section.id === 'custom-entity-icons-section') {
    // Prime the icon catalog the first time the section opens.
    void ensureCustomEntityIconChoicesLoaded().catch((error) => {
      log.error('Failed to warm custom icon catalog:', error);
    });
    renderCustomEntityIconsList();
  }

  hydratedPersonalizationSections.add(section.id);
}

function applyPersonalizationSectionState(section, toggle, isCollapsed, options = {}) {
  if (!section || !toggle) return;
  const body = section.querySelector('.section-body');
  const immediate = options.immediate === true;

  toggle.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
  if (!body) {
    section.classList.toggle('collapsed', isCollapsed);
    return;
  }

  body.hidden = false;
  // A collapsed body is only 0px high, which does not stop Tab entering it or a screen reader reading
  // it. Inert does, at once, in both directions.
  body.inert = isCollapsed;

  if (!isCollapsed) {
    hydratePersonalizationSectionIfNeeded(section);
  }

  syncPersonalizationSectionHeight(section);

  if (immediate) {
    const previousTransition = body.style.transition;
    body.style.transition = 'none';
    section.classList.toggle('collapsed', isCollapsed);
    syncPersonalizationSectionHeight(section);
    // Force layout so the no-transition state is applied before restoring transitions.
    void body.offsetHeight;
    body.style.transition = previousTransition;
    return;
  }

  section.classList.toggle('collapsed', isCollapsed);
  requestAnimationFrame(() => syncPersonalizationSectionHeight(section));
}

function persistPersonalizationSectionState(sectionId, isCollapsed) {
  if (!sectionId || !state.CONFIG) return;

  const currentStates = getSavedPersonalizationSectionStates();
  const currentlyCollapsed = currentStates[sectionId] === true;
  if (currentlyCollapsed === isCollapsed) return;

  const nextStates = { ...currentStates };
  if (isCollapsed) {
    nextStates[sectionId] = true;
  } else {
    delete nextStates[sectionId];
  }

  // Held at once, and saved once the clicks settle.
  void configStore.update(
    (config) => {
      config.ui = { ...config.ui, [PERSONALIZATION_SECTION_STATE_KEY]: nextStates };
    },
    { persist: false }
  );

  if (personalizationSectionPersistTimers.has(sectionId)) {
    clearTimeout(personalizationSectionPersistTimers.get(sectionId));
  }

  const persistTimer = setTimeout(() => {
    personalizationSectionPersistTimers.delete(sectionId);
    const latestStates = getSavedPersonalizationSectionStates();
    configStore
      .update(
        { ui: { ...state.CONFIG.ui, [PERSONALIZATION_SECTION_STATE_KEY]: latestStates } },
        { optimistic: true, rollbackOnFailure: false }
      )
      .catch((error) => {
        log.error('Failed to persist personalization section state:', error);
      });
  }, PERSONALIZATION_SECTION_PERSIST_DEBOUNCE_MS);
  personalizationSectionPersistTimers.set(sectionId, persistTimer);
}

/**
 * Initialize the color themes section toggle: ensure the section is expanded and wire the toggle button to collapse/expand it.
 *
 * If the section or toggle elements are not present in the DOM, the function no-ops.
 */
function initColorThemeSectionToggle() {
  const sections = document.querySelectorAll('.personalization-section');
  if (!sections.length) return;
  const savedSectionStates = getSavedPersonalizationSectionStates();

  sections.forEach((section) => {
    const toggle = section.querySelector('.section-toggle');
    if (!toggle) return;
    const body = section.querySelector('.section-body');
    if (body) personalizationSectionObserver?.observe(body);

    const isCollapsed =
      savedSectionStates[section.id] === true ? true : section.classList.contains('collapsed');
    applyPersonalizationSectionState(section, toggle, isCollapsed, { immediate: true });

    toggle.onclick = () => {
      const nextCollapsed = !section.classList.contains('collapsed');
      applyPersonalizationSectionState(section, toggle, nextCollapsed, { immediate: false });
      persistPersonalizationSectionState(section.id, nextCollapsed);
    };
  });
}

// A section's open height is measured when it opens and whenever its list is drawn, so a window
// made narrower (or a tiling manager resizing it) while one is open reflowed the text inside it and
// cut off its last rows. Watching the body re-measures it when its width changes.
const personalizationSectionObserver =
  typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        // Measuring changes layout, which an observer must not do while it is being delivered.
        requestAnimationFrame(() => {
          for (const { target } of entries) {
            // A hidden Settings dialog measures as zero, which would collapse the section.
            if (!target.getClientRects().length) continue;
            syncPersonalizationSectionHeight(target.closest('.personalization-section'));
          }
        });
      })
    : null;

function syncPersonalizationSectionHeight(section) {
  if (!section) return;
  const body = section.querySelector('.section-body');
  if (!body) return;

  // Measure natural content height even when section is collapsed.
  const previousInlineMaxHeight = body.style.maxHeight;
  body.style.maxHeight = 'none';
  const height = Math.max(0, body.scrollHeight);
  body.style.maxHeight = previousInlineMaxHeight;

  const nextValue = `${height}px`;
  if (section.style.getPropertyValue('--section-body-height') !== nextValue) {
    section.style.setProperty('--section-body-height', nextValue);
  }
}

function refreshPersonalizationSectionHeights() {
  const sections = document.querySelectorAll('.personalization-section');
  if (!sections.length) return;
  sections.forEach((section) => {
    syncPersonalizationSectionHeight(section);
  });
}

// Applied and Reset badges can push a control outside the list. Move only as far as necessary.
function focusListControl(control) {
  if (!control || control.disabled) return;
  control.focus({ preventScroll: true });
  control.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

// Rebuilds a paged list the keyboard is working in. The pager buttons and the row controls are
// replaced by the render, which would send focus to <body>; the control with the same data-*
// attributes takes it back, and the list keeps its scroll position.
function preserveListFocus(list, render) {
  const focused = list.contains(document.activeElement) ? document.activeElement : null;
  const attributes = focused
    ? Array.from(focused.attributes).filter(({ name }) => name.startsWith('data-'))
    : [];
  const scrollTop = list.scrollTop;
  render();
  list.scrollTop = scrollTop;
  if (attributes.length) {
    const replacement = Array.from(list.querySelectorAll('button, input')).find((control) =>
      attributes.every(({ name, value }) => control.getAttribute(name) === value)
    );
    focusListControl(replacement);
  }
}

export {
  hydratedPersonalizationSections,
  syncSegmentedIndicators,
  initColorThemeSectionToggle,
  syncPersonalizationSectionHeight,
  refreshPersonalizationSectionHeights,
  focusListControl,
  preserveListFocus,
};
