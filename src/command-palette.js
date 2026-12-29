import state from './state.js';
import { getScriptFields } from './script-fields.js';
import * as utils from './utils.js';
import {
  openEntityDetailModal,
  switchQuickAccessPage,
  isRightNowPageShowing,
  requestAlarmCode,
  runEntityAction,
  describeServiceErrorMessage,
  isConnectionServiceError,
} from './ui.js';
import websocket from './websocket.js';
import entityActions from './entity-actions.cjs';
import { RIGHT_NOW_PAGE_ID, isRightNowPageEnabled } from './right-now.js';
import { closeDialog, openDialog, showToast } from './dialogs.js';
import { formatNumber, t } from './i18n.js';
import { compareNames, getCloseMatchScore, normalizeSearchText } from './format.js';
import { renderEntityIcon, setLineIconContent } from './entity-icons.js';
import { applyCloseButtonIcons } from './icons.js';
import { getActiveQuickAccessTab } from './quick-access-tabs.js';
import { getActiveHomeAssistantBaseUrl, openEntityInHomeAssistant } from './ha-open-link.js';
import haDeepLinks from './ha-deep-links.cjs';

const { buildHomeAssistantEntityUrl, supportsHomeAssistantEditUrl } = haDeepLinks;

const MAX_RESULTS = 20;
const MAX_RECENT_COMMANDS = 10;

let initialized = false;
let recentCommands = [];
let recentServer = null;
let executing = false;
let overlay = null;
let input = null;
let list = null;
let emptyState = null;
let footer = null;
let statusRegion = null;
let unsubscribeStates = null;
let results = [];
let highlightedIndex = -1;
let paletteCommands = null;
let appCommandsProvider = null;
let hint = null;
// Where the pointer last moved, so a row that renders under a still pointer does not take the
// highlight (and with it Enter) from the first result.
let lastPointerPosition = null;

// Commands that open something up are never offered from recents with an empty query: after
// "Lock" the list would lead with "Unlock", one Enter away. Typing a matching query finds them.
const QUERY_ONLY_SERVICES = new Set(['unlock', 'alarm_disarm']);
// Devices whose result row has no safe default action; Enter looks for their explicit command.
const COMMAND_ONLY_DOMAINS = new Set(['lock', 'alarm_control_panel']);
const { describeEntity, getEntityDomain } = entityActions;

// The same text rules as every other search, keeping dots so an entity id still reads as one.
function normalizeSearchValue(value) {
  return normalizeSearchText(value, { keepDots: true });
}

// With `fuzzy` off only an exact, prefix, substring or all-the-words match counts; entity ids are
// matched that way, since an id is not a word to abbreviate.
function scoreCommandPaletteMatch(text, query, { fuzzy = true } = {}) {
  const normalizedText = normalizeSearchValue(text);
  const normalizedQuery = normalizeSearchValue(query);

  if (!normalizedQuery) return String(query ?? '').trim() ? 0 : 1;
  if (!normalizedText) return 0;
  if (normalizedText === normalizedQuery) return 1000;
  if (normalizedText.startsWith(normalizedQuery)) {
    return Math.max(700, 850 - (normalizedText.length - normalizedQuery.length));
  }

  const substringIndex = normalizedText.indexOf(normalizedQuery);
  if (substringIndex !== -1) {
    return Math.max(500, 650 - substringIndex);
  }

  // Every word of the query somewhere in the text, in any order: "lamp desk" finds "Desk lamp".
  const words = normalizedQuery.split(' ');
  if (words.length > 1 && words.every((word) => normalizedText.includes(word))) {
    return Math.max(300, 450 - normalizedText.indexOf(words[0]));
  }

  return fuzzy ? getCloseMatchScore(normalizedText, normalizedQuery) : 0;
}

// The object id on its own ("kitchen" of light.kitchen), unless the query carries a dot, which is
// part of a full id. Matching the whole id made every domain a prefix: "a" put every
// alarm_control_panel.* ahead of the entities actually named for it.
function scoreEntityIdMatch(entityId, query) {
  const target = String(query ?? '').includes('.')
    ? entityId
    : entityId.slice(entityId.indexOf('.') + 1);
  return scoreCommandPaletteMatch(target, query, { fuzzy: false });
}

function rankCommandPaletteEntities(entities, query, options = {}) {
  const getDisplayName = options.getDisplayName || utils.getEntityDisplayName;
  return Array.from(entities || [])
    .filter((entity) => entity?.entity_id)
    .map((entity) => {
      const displayName = getDisplayName(entity);
      const nameScore = scoreCommandPaletteMatch(displayName, query);
      const idScore = scoreEntityIdMatch(entity.entity_id, query);
      return {
        entity,
        displayName,
        score: Math.max(nameScore, idScore),
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return compareNames(a.displayName, b.displayName);
    });
}

// Recent commands are entity ids and page ids only, stored per server so they survive a restart.
function recentCommandsKey(config) {
  try {
    const url = new URL(config?.homeAssistant?.url);
    return `command-palette-recent:${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return 'command-palette-recent:local';
  }
}

function readRecentCommands(config) {
  try {
    const stored = JSON.parse(localStorage.getItem(recentCommandsKey(config)) || '[]');
    return Array.isArray(stored)
      ? stored.filter((key) => typeof key === 'string').slice(0, MAX_RECENT_COMMANDS)
      : [];
  } catch {
    return [];
  }
}

function rememberRecentCommand(key, config = state.CONFIG) {
  recentCommands = [key, ...recentCommands.filter((recent) => recent !== key)].slice(
    0,
    MAX_RECENT_COMMANDS
  );
  try {
    localStorage.setItem(recentCommandsKey(config), JSON.stringify(recentCommands));
  } catch {
    /* Recents are a convenience; running the command already succeeded. */
  }
}

function isPaletteOpen() {
  return !!overlay && !overlay.classList.contains('hidden');
}

// Input types that take typed text. A checkbox, a slider or a button has no use for Ctrl+K, so the
// palette opens from them as it does from the page.
const TEXT_INPUT_TYPES = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
]);

function isTextEntryTarget(target) {
  if (!target || target === document.body) return false;
  const tagName = target.tagName?.toLowerCase();
  if (tagName === 'input') return TEXT_INPUT_TYPES.has((target.type || 'text').toLowerCase());
  return tagName === 'textarea' || target.isContentEditable === true;
}

function createElement(tagName, className, text = '') {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function createPaletteShell() {
  overlay = createElement('div', 'command-palette-overlay hidden');
  overlay.setAttribute('aria-hidden', 'true');

  const palettePanel = createElement('div', 'command-palette-panel');

  const searchWrap = createElement('div', 'command-palette-search');

  input = createElement('input', 'command-palette-input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', 'command-palette-results');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');

  const closeButton = createElement('button', 'close-btn command-palette-close', '×');
  closeButton.type = 'button';
  closeButton.addEventListener('click', closeCommandPalette);

  searchWrap.append(input, closeButton);
  applyCloseButtonIcons(searchWrap);

  list = createElement('div', 'command-palette-results');
  list.id = 'command-palette-results';
  list.setAttribute('role', 'listbox');

  emptyState = createElement('div', 'command-palette-empty');
  emptyState.hidden = true;

  hint = createElement('div', 'command-palette-empty command-palette-hint');
  // Spoken through the status region below. A live region that starts hidden and changes its text
  // and its visibility in one go is not announced, so the visible hint stays out of the way.
  hint.setAttribute('aria-hidden', 'true');
  hint.hidden = true;

  footer = createElement('div', 'command-palette-footer');
  footer.hidden = true;

  // Always present, so screen readers have a region to watch when its text changes: the number of
  // results, that nothing matched, or the hint.
  statusRegion = createElement('div', 'sr-only');
  statusRegion.setAttribute('role', 'status');
  statusRegion.setAttribute('aria-live', 'polite');
  statusRegion.setAttribute('aria-atomic', 'true');

  palettePanel.append(searchWrap, list, emptyState, hint, footer, statusRegion);
  overlay.appendChild(palettePanel);
  document.body.appendChild(overlay);
  applyPaletteLabels();

  overlay.addEventListener('keydown', handlePaletteKeydown);
  input.addEventListener('input', renderResults);
}

// The shell outlives a language change, so its labels are applied again on every open.
function applyPaletteLabels() {
  if (!overlay) return;
  if (input) {
    input.placeholder = t('Search entities, commands, and pages');
    input.setAttribute('aria-label', t('Search entities, commands, and pages'));
  }
  const closeButton = overlay.querySelector('.command-palette-close');
  if (closeButton) {
    closeButton.title = t('Close');
    closeButton.setAttribute('aria-label', t('Close command palette'));
  }
  if (list) list.setAttribute('aria-label', t('Search results'));
}

function ensurePaletteShell() {
  if (!overlay || !input || !list || !emptyState || !hint || !footer || !statusRegion) {
    createPaletteShell();
  }
}

function announce(text) {
  if (statusRegion) statusRegion.textContent = text;
}

function showHint(text) {
  hint.textContent = text;
  hint.hidden = false;
  announce(text);
}

function updateHighlightedResult(nextIndex) {
  if (!results.length) {
    highlightedIndex = -1;
    input?.removeAttribute('aria-activedescendant');
    return;
  }

  highlightedIndex = ((nextIndex % results.length) + results.length) % results.length;
  const rows = list.querySelectorAll('.command-palette-result');
  rows.forEach((row, index) => {
    const isHighlighted = index === highlightedIndex;
    row.classList.toggle('highlighted', isHighlighted);
    row.setAttribute('aria-selected', isHighlighted ? 'true' : 'false');
    if (isHighlighted) {
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    }
  });
}

// The words for each named command Entity Actions offers (describeEntity's commands).
function getCommandLabel(description, service, name) {
  switch (service) {
    case 'turn_on':
      // A scene or script is run, not turned on.
      return description.click === 'activate'
        ? t('Run {{name}}', { name })
        : t('Turn on {{name}}', { name });
    case 'turn_off':
      return t('Turn off {{name}}', { name });
    case 'lock':
      return t('Lock {{name}}', { name });
    case 'unlock':
      return t('Unlock {{name}}', { name });
    case 'alarm_arm_home':
      return t('Arm {{name}} at home', { name });
    case 'alarm_arm_away':
      return t('Arm {{name}} away', { name });
    case 'alarm_arm_night':
      return t('Arm {{name}} at night', { name });
    case 'alarm_arm_custom_bypass':
      return t('Arm {{name}} with bypass', { name });
    case 'alarm_arm_vacation':
      return t('Arm {{name}} for vacation', { name });
    case 'alarm_disarm':
      return t('Disarm {{name}}', { name });
    default:
      return '';
  }
}

function buildPaletteCommands(entities, config = state.CONFIG, services = state.SERVICES) {
  const commands = entities.flatMap((entity) => {
    // Only the commands that change something: a device that is on gets "Turn off".
    const description = describeEntity(entity, { services: services || {} });
    const name = utils.getEntityDisplayName(entity);
    return description.commands
      .map((service) => [service, getCommandLabel(description, service, name)])
      .filter(([, displayName]) => displayName)
      .map(([service, displayName]) => ({
        entity,
        displayName,
        domain: description.domain,
        service,
        // Recency belongs to the device, not the action: after "Turn on" the palette offers
        // "Turn off", and that is the command the user most likely wants next.
        key: entity.entity_id,
      }));
  });
  const customTabs = config?.customTabs || [];
  // On the Right now page, every page of the person's own is somewhere else to go.
  const rightNowShowing = isRightNowPageShowing(config);
  const activeTabId =
    customTabs.length && !rightNowShowing ? getActiveQuickAccessTab(config)?.id : null;
  customTabs
    .filter((tab) => tab.id !== activeTabId)
    .forEach((tab) =>
      commands.push({
        tabId: tab.id,
        displayName: t('Switch to {{name}}', { name: tab.name }),
        key: `page:${tab.id}`,
      })
    );
  // With nothing from Home Assistant yet there is nothing for the page to show.
  if (isRightNowPageEnabled(config) && !rightNowShowing && entities.length > 0) {
    commands.push({
      tabId: RIGHT_NOW_PAGE_ID,
      displayName: t('Switch to {{name}}', { name: t('Right now') }),
      key: `page:${RIGHT_NOW_PAGE_ID}`,
    });
  }
  if (typeof appCommandsProvider === 'function') {
    const appCommands = appCommandsProvider(config) || [];
    appCommands.forEach((cmd) => {
      if (!cmd?.id || !cmd?.label || typeof cmd.run !== 'function') return;
      commands.push({
        appCommandId: cmd.id,
        displayName: cmd.label,
        keywords: typeof cmd.keywords === 'string' ? cmd.keywords : '',
        icon: typeof cmd.icon === 'string' ? cmd.icon : 'play',
        keepOpen: cmd.keepOpen === true,
        run: cmd.run,
        key: `app:${cmd.id}`,
      });
    });
  }
  return commands;
}

// Whether the palette lists a command (turn on, run, lock) for the entity right now.
function hasCommandFor(entityId) {
  return (paletteCommands || []).some((item) => item.entity?.entity_id === entityId);
}

// Whether the palette has commands for this kind of device, whether or not it lists one right now.
// A switch whose state is unknown has no Turn on or Turn off, and none are listed before Home
// Assistant has answered get_services, yet Enter on its result must still only say what it is: the
// command that acts is the row beside it, when there is one. The list cannot decide this.
function hasCommandDomain(entityId) {
  return describeEntity(entityId).commands.length > 0;
}

/**
 * Whether Enter has anything to do for this entity: its controls open, or its primary action runs.
 * Sun, a person, weather, a device tracker, an update, a zone or a binary sensor have neither, and
 * locks and alarm panels are never run from a plain row (the palette offers named commands for
 * them). The same answer as a Quick Access tile's click.
 * @param {Object} entity - Home Assistant entity state object.
 * @returns {boolean}
 */
function hasEntityAction(entity) {
  const liveEntity = state.STATES?.[entity?.entity_id] || entity;
  if (!liveEntity?.entity_id) return false;
  const description = describeEntity(liveEntity);
  if (COMMAND_ONLY_DOMAINS.has(description.domain)) return false;
  // A dialog opens whatever the state; a toggle, a scene or a button does nothing while unavailable.
  if (description.click === 'dialog' || description.controls) return true;
  return (
    (description.click === 'toggle' || description.click === 'activate') && description.available
  );
}

function redirectToExplicitCommand(selected) {
  const entityId = selected.entity.entity_id;
  const commandIndex = results.findIndex(
    (item) => item.service && item.entity?.entity_id === entityId
  );
  if (commandIndex >= 0) {
    hint.hidden = true;
    updateHighlightedResult(commandIndex);
    return;
  }
  const name = utils.getEntityDisplayName(selected.entity);
  showHint(
    hasCommandFor(entityId)
      ? getEntityDomain(entityId) === 'alarm_control_panel'
        ? t('To control {{name}}, type “arm” or “disarm”.', { name })
        : t('To control {{name}}, type “lock” or “unlock”.', { name })
      : t('No command is available for {{name}}.', { name })
  );
}

async function executeHighlightedResult() {
  const selected = results[highlightedIndex];
  if (!selected || executing) return;
  if (!selected.service && !selected.tabId && !selected.appCommandId && !selected.assistQuery) {
    if (COMMAND_ONLY_DOMAINS.has(getEntityDomain(selected.entity.entity_id))) {
      redirectToExplicitCommand(selected);
      return;
    }
    // Sun, a person, an update or a binary sensor have no controls and nothing to run. Closing on
    // them looked like a click that failed, so the palette stays and says so.
    if (!hasEntityAction(selected.entity)) {
      showHint(
        t('No command is available for {{name}}.', {
          name: utils.getEntityDisplayName(selected.entity),
        })
      );
      return;
    }
  }
  if (selected.appCommandId && selected.keepOpen) {
    try {
      await selected.run({
        setQuery: (nextQuery) => {
          if (!input) return;
          input.value = String(nextQuery ?? '');
          renderResults();
          input.focus();
        },
      });
    } catch (error) {
      showToast(
        t('Could not run command: {{errorMessage}}', {
          errorMessage: describeServiceErrorMessage(error),
        }),
        'error'
      );
    }
    return;
  }
  const hasCommand = hasCommandDomain(selected.entity?.entity_id);
  closeCommandPalette();
  if (!selected.service && !selected.tabId && !selected.appCommandId && !selected.assistQuery) {
    // Opened entities are remembered too, so what is looked up often is where an empty search starts.
    rememberRecentCommand(selected.key);
    openEntityDetailModal(selected.entity, { source: 'command-palette', hasCommand });
    return;
  }
  executing = true;
  try {
    if (selected.assistQuery) {
      if (!websocket.isConnected()) throw new Error('WebSocket not connected');
      if (typeof websocket.runAssistCommand !== 'function') {
        const unavailable = new Error('Assist unavailable');
        unavailable.code = 'unknown_command';
        throw unavailable;
      }
      const response = await websocket.runAssistCommand(selected.assistQuery);
      const speech = response?.speech;
      showToast(
        speech || t('Command sent'),
        response?.responseType === 'error' ? 'warning' : 'success',
        4500
      );
      return;
    }
    if (selected.appCommandId) {
      await selected.run();
      rememberRecentCommand(selected.key);
      return;
    }
    if (selected.tabId) {
      const result = await switchQuickAccessPage(selected.tabId);
      if (result?.success === false) return;
    } else {
      let current = state.STATES[selected.entity.entity_id];
      const ensureConnected = () => {
        // A connection error, so the toast says to check the connection and not that the entity
        // is unavailable.
        if (!websocket.isConnected()) throw new Error('WebSocket not connected');
      };
      const allowed = () =>
        current &&
        buildPaletteCommands([current], state.CONFIG, state.SERVICES).some(
          (item) => item.service === selected.service && item.domain === selected.domain
        );
      ensureConnected();
      if (!allowed()) throw new Error(t('Entity is unavailable'));
      if (selected.domain === 'script' && getScriptFields(state.SERVICES, current.entity_id)) {
        // The tile's form validates and submits the named script service.
        openEntityDetailModal(current);
        return;
      }
      let code = null;
      if (
        selected.domain === 'alarm_control_panel' &&
        current.attributes?.code_format &&
        (selected.service === 'alarm_disarm' || current.attributes?.code_arm_required !== false)
      ) {
        const connection = JSON.stringify(state.CONFIG.homeAssistant);
        // The dialog repeats which command it is for ("Disarm Home alarm") on a button that says it.
        code = await requestAlarmCode(current, {
          title: selected.displayName,
          submitLabel: selected.service === 'alarm_disarm' ? t('Disarm') : t('Arm'),
        });
        if (code === null) return;
        current = state.STATES[selected.entity.entity_id];
        ensureConnected();
        if (connection !== JSON.stringify(state.CONFIG.homeAssistant) || !allowed())
          throw new Error(t('Entity is unavailable'));
      }
      // The palette says how it went itself, in its own words.
      const outcome = await runEntityAction(current, selected.service, code ?? undefined, {
        silent: true,
      });
      if (!outcome.sent) throw new Error(t('Entity is unavailable'));
      if (!outcome.ok) throw outcome.error;
      showToast(t('Command sent'), 'success', 1600);
    }
    rememberRecentCommand(selected.key);
  } catch (error) {
    // Home Assistant's own reason (a wrong alarm code, a refused service) is what helps the user;
    // only a lost connection gets the generic advice.
    if (selected.assistQuery && error?.code === 'unknown_command') {
      showToast(t('Home Assistant Assist is not available on this server.'), 'warning', 4000);
    } else {
      showToast(
        isConnectionServiceError(error)
          ? t('Could not run command. Check your connection and retry.')
          : t('Could not run command: {{errorMessage}}', {
              errorMessage: describeServiceErrorMessage(error),
            }),
        'error'
      );
    }
  } finally {
    executing = false;
  }
}

async function openHighlightedEntityInHomeAssistant(selected, { edit = false } = {}) {
  if (!selected?.entity || executing) return false;
  const liveEntity = state.STATES?.[selected.entity.entity_id] || selected.entity;
  const mode = edit && supportsHomeAssistantEditUrl(liveEntity) ? 'edit' : 'view';
  closeCommandPalette();
  rememberRecentCommand(selected.key);
  await openEntityInHomeAssistant(liveEntity, { mode });
  return true;
}

function createResultRow(item, index) {
  const { entity, displayName } = item;
  const row = createElement('button', 'command-palette-result');
  row.type = 'button';
  // The input keeps focus and the arrows move the highlight (aria-activedescendant), so the rows
  // are not Tab stops: Tab would walk up to twenty of them, and Enter would run the highlighted
  // row rather than the one under the focus ring.
  row.tabIndex = -1;
  row.id = `command-palette-result-${index}`;
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', 'false');
  // A dead entity is dimmed as its tile is, so it does not look as ready as a working one.
  if (entity?.state === 'unavailable') row.classList.add('is-unavailable');

  const icon = createElement('span', 'command-palette-result-icon');
  if (entity) renderEntityIcon(icon, entity);
  else if (item.assistQuery) setLineIconContent(icon, 'sparkles');
  else if (item.appCommandId) setLineIconContent(icon, item.icon || 'play');
  else setLineIconContent(icon, 'list');
  icon.setAttribute('aria-hidden', 'true');

  const main = createElement('span', 'command-palette-result-main');
  const name = createElement('span', 'command-palette-result-name', displayName);
  main.append(name);

  const meta = createElement('span', 'command-palette-result-meta');
  // A command row says what kind of row it is, not the entity's state before the command runs (a
  // "Turn on" row showing "Off" read as if it were the result).
  const domain = createElement('span', 'command-palette-result-domain');
  const kind = item.assistQuery
    ? t('Assist')
    : item.tabId
      ? t('Page')
      : item.service || item.appCommandId
        ? t('Command')
        : '';
  if (kind) {
    // "Command" and "Page" say what the row does. A narrow window shrinks the pill to its glyph,
    // and the word stays for screen readers and the tooltip (see styles.css).
    domain.classList.add('is-row-kind');
    const glyph = createElement('span', 'command-palette-result-kind-icon');
    setLineIconContent(glyph, item.assistQuery ? 'sparkles' : item.tabId ? 'app-window' : 'play');
    domain.append(glyph, createElement('span', 'command-palette-result-kind-label', kind));
  } else {
    domain.textContent = utils.getEntityTypeDescription(entity);
  }
  const value = createElement(
    'span',
    'command-palette-result-state',
    entity && !item.service ? utils.getEntityDisplayState(entity) : ''
  );
  // Long type names ("Panel de control de alarma") end in an ellipsis; the title keeps them whole.
  domain.title = domain.textContent;
  meta.append(domain, value);

  if (
    entity &&
    !item.service &&
    buildHomeAssistantEntityUrl(getActiveHomeAssistantBaseUrl(), entity)
  ) {
    const haAction = createElement('span', 'command-palette-result-ha-link');
    haAction.dataset.openInHa = entity.entity_id;
    const label = t('Open {{name}} in Home Assistant', { name: displayName });
    haAction.title = label;
    haAction.setAttribute('aria-label', label);
    setLineIconContent(haAction, 'external-link');
    haAction.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openHighlightedEntityInHomeAssistant(item, { edit: event.shiftKey });
    });
    meta.append(haAction);
    row.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
  }

  row.append(icon, main, meta);
  row.addEventListener('mousemove', (event) => {
    const position = `${event.screenX},${event.screenY}`;
    const moved = lastPointerPosition !== null && position !== lastPointerPosition;
    lastPointerPosition = position;
    if (moved && highlightedIndex !== index) updateHighlightedResult(index);
  });
  // Anything that focuses a row (a click, a screen reader) moves the highlight with it, so Enter
  // always runs the row that is selected.
  row.addEventListener('focus', () => {
    if (highlightedIndex !== index) updateHighlightedResult(index);
  });
  row.addEventListener('click', () => {
    highlightedIndex = index;
    executeHighlightedResult();
  });
  return row;
}

// What an empty search lists: what was used last, then the pages to switch to, then the entities of
// the page on screen, then the rest by name, then the device commands. Sorting all of them by score
// (every score being 1) kept only the first twenty entities alphabetically, and no command or page
// ever showed in a home of any size.
function orderForEmptyQuery(entityRows, commands) {
  const ordered = [];
  const taken = new Set();
  const add = (item) => {
    if (!item || taken.has(item)) return;
    taken.add(item);
    ordered.push(item);
  };
  const byKey = new Map();
  [...entityRows, ...commands].forEach((item) => {
    if (!item.key) return;
    byKey.set(item.key, [...(byKey.get(item.key) || []), item]);
  });
  recentCommands.forEach((key) => {
    (byKey.get(key) || []).filter((item) => !QUERY_ONLY_SERVICES.has(item.service)).forEach(add);
  });
  commands.filter((item) => item.tabId).forEach(add);
  const rowById = new Map(entityRows.map((item) => [item.entity.entity_id, item]));
  const activeTab = getActiveQuickAccessTab(state.CONFIG);
  (activeTab?.entityIds || []).forEach((entityId) => add(rowById.get(entityId)));
  entityRows.forEach(add);
  // A small home has room for its commands too, by name; in a large one they fall past the cut and
  // are found by searching.
  commands
    .filter((item) => !item.tabId && !QUERY_ONLY_SERVICES.has(item.service))
    .sort((a, b) => compareNames(a.displayName, b.displayName))
    .forEach(add);
  return ordered;
}

// Says why the list is empty. An empty search with no entities is not "no match": nothing has
// loaded, or the connection is down.
function renderEmptyState(query, hasEntities, { assistMode = false } = {}) {
  const title = createElement('div', 'command-palette-empty-title');
  const detail = createElement('div', 'command-palette-empty-hint');
  if (assistMode) {
    title.textContent = t('Ask Home Assistant Assist');
    detail.textContent = t('Type a sentence like “turn off kitchen lights” and press Enter');
    emptyState.replaceChildren(title, detail);
    return title.textContent;
  }
  if (!query.trim() && !hasEntities) {
    title.textContent = websocket.isConnected()
      ? t('Waiting for live Home Assistant data...')
      : t('Not connected to Home Assistant');
    emptyState.replaceChildren(title);
    return title.textContent;
  }
  title.textContent = t('No matching results');
  detail.textContent = t('Try a device name, a command like “turn on”, or a page name');
  emptyState.replaceChildren(title, detail);
  return title.textContent;
}

// Whether two rows stand for the same thing: one entity, one command on it, one page.
function isSameResult(a, b) {
  return a.key === b.key && a.service === b.service && a.assistQuery === b.assistQuery;
}

function renderResults({ keepHighlight = false } = {}) {
  const query = input?.value || '';
  const trimmedStart = query.trimStart();
  const isAssistMode = trimmedStart.startsWith('>');
  const highlighted = keepHighlight ? results[highlightedIndex] : null;
  const server = state.CONFIG?.homeAssistant?.url || '';
  if (recentServer !== server) {
    recentCommands = readRecentCommands(state.CONFIG);
    recentServer = server;
  }
  const entities = Object.values(state.STATES || {});
  let ranked;
  if (isAssistMode) {
    const assistPrompt = trimmedStart.slice(1).trim();
    ranked = assistPrompt
      ? [
          {
            assistQuery: assistPrompt,
            displayName: t('Ask Assist: {{query}}', { query: assistPrompt }),
            key: 'assist',
            score: 1000,
          },
        ]
      : [];
  } else {
    // Building commands interpolates a label per entity action, so do it once per open rather than
    // on every keystroke. Execution re-reads the live entity state before sending anything.
    paletteCommands ??= buildPaletteCommands(entities);
    const entityRows = rankCommandPaletteEntities(entities, query).map((item) => ({
      ...item,
      key: `entity:${item.entity.entity_id}`,
    }));
    if (query.trim()) {
      const commands = paletteCommands
        .map((item) => {
          const labelScore = scoreCommandPaletteMatch(item.displayName, query);
          const keywordScore = item.keywords
            ? scoreCommandPaletteMatch(item.keywords, query, { fuzzy: false })
            : 0;
          return { ...item, score: Math.max(labelScore, keywordScore) };
        })
        .filter((item) => item.score > 0);
      ranked = [...entityRows, ...commands].sort((a, b) => b.score - a.score);
    } else {
      ranked = orderForEmptyQuery(entityRows, paletteCommands);
    }
  }
  results = ranked.slice(0, MAX_RESULTS);
  const kept = highlighted ? results.findIndex((item) => isSameResult(item, highlighted)) : -1;
  highlightedIndex = kept >= 0 ? kept : results.length ? 0 : -1;
  list.replaceChildren();

  results.forEach((item, index) => {
    list.appendChild(createResultRow(item, index));
  });

  const truncated = ranked.length > results.length;
  footer.hidden = !truncated;
  footer.textContent = truncated
    ? t('Showing {{shown}} of {{total}} results', {
        shown: formatNumber(results.length),
        total: formatNumber(ranked.length),
      })
    : '';
  emptyState.hidden = results.length > 0;
  let spoken;
  if (results.length) {
    emptyState.replaceChildren();
    spoken = truncated
      ? footer.textContent
      : t('Results: {{count}}', { count: formatNumber(results.length) });
  } else {
    spoken = renderEmptyState(query, entities.length > 0, { assistMode: isAssistMode });
  }
  hint.hidden = true;
  input.setAttribute('aria-expanded', String(results.length > 0));
  announce(spoken);
  updateHighlightedResult(highlightedIndex);
}

function openCommandPalette() {
  ensurePaletteShell();
  applyPaletteLabels();
  // The overlay is the dialog: it names itself, traps focus and answers Escape and a click on
  // the backdrop as the top layer, so Escape pressed with focus on <body> closes the palette and
  // not a dialog open underneath it. Focus goes back to whatever opened it, found again if that
  // was a tile rebuilt while the palette was up. The search field takes focus below.
  openDialog(overlay, {
    display: null,
    label: t('Command palette'),
    initialFocus: false,
    dismiss: () => closeCommandPalette(),
  });
  overlay.setAttribute('aria-hidden', 'false');
  input.value = '';
  paletteCommands = null;
  lastPointerPosition = null;
  renderResults();
  // A full snapshot (the first one after launch, or one after a reconnect) replaces every entity
  // under an open palette. Page commands and last session's entities can already fill the list
  // before it arrives, so it is redrawn whether or not the list was empty, with the row the
  // keyboard is on kept.
  unsubscribeStates?.();
  unsubscribeStates =
    state.subscribeStates?.(() => {
      if (!isPaletteOpen()) return;
      paletteCommands = null;
      renderResults({ keepHighlight: true });
    }) || null;
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}

function closeCommandPalette({ restoreFocus = true } = {}) {
  if (!overlay) return;
  void closeDialog(overlay, { animate: false, restoreFocus });
  overlay.setAttribute('aria-hidden', 'true');
  paletteCommands = null;
  unsubscribeStates?.();
  unsubscribeStates = null;
  input?.setAttribute('aria-expanded', 'false');
  input?.removeAttribute('aria-activedescendant');
  announce('');
}

// A key that types a letter of a script other than Latin: "л", "ن", "κ", or the vowel sign a
// Burmese keyboard has there, which is a mark. Punctuation, a digit, a dead key ("Dead"), an
// accented Latin letter or a bare combining accent is not one.
function isNonLatinLetter(key) {
  return (
    /^[\p{L}\p{M}]+$/u.test(key) &&
    !/\p{Script=Latin}/u.test(key) &&
    /[^\p{Script=Common}\p{Script=Inherited}]/u.test(key)
  );
}

// The letter K, as printed on the key. A layout that moves K (Dvorak) matches by the letter it
// types; one without Latin letters (Cyrillic, Arabic, Greek, Hebrew) reports its own letter for
// Ctrl+K ("л", "ن"), so there the physical key, where K sits on a US keyboard, is the K. A Latin
// layout whose US K key types something else has its K elsewhere, and that key is the one.
function isLetterK(event) {
  const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  if (key === 'k') return true;
  return event.code === 'KeyK' && isNonLatinLetter(key);
}

function handleGlobalKeydown(event) {
  const isCommandPaletteShortcut =
    isLetterK(event) && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  if (!isCommandPaletteShortcut) return;
  // Ctrl+K has no meaning in a text field, apart from a Mac's "delete to the end of the line"; the
  // palette opens from there too, and from checkboxes and sliders, which is where the Quick
  // Access search that advertises the shortcut sits.
  if (
    !isPaletteOpen() &&
    isTextEntryTarget(event.target) &&
    window.electronAPI?.platform === 'darwin' &&
    !event.metaKey
  ) {
    return;
  }
  if (isPaletteOutOfSight()) return;

  event.preventDefault();
  event.stopPropagation();
  openCommandPalette();
}

// Behind the first-run wizard or the connecting screen the palette would open out of sight and
// take the keyboard from the controls that are showing.
function isPaletteOutOfSight() {
  return (
    document.body.classList.contains('first-run-active') ||
    !!document.querySelector('#loading-overlay:not(.hidden)')
  );
}

// The header's search button: the same palette as the shortcut it names, under the same rule.
function openCommandPaletteFromButton() {
  if (isPaletteOutOfSight()) return;
  openCommandPalette();
}

function handlePaletteKeydown(event) {
  if (!isPaletteOpen()) return;

  if (event.key === 'Tab') {
    const focusable = Array.from(
      overlay.querySelectorAll(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((element) => element.getAttribute('aria-hidden') !== 'true' && element.tabIndex >= 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }

    if (
      event.shiftKey &&
      (document.activeElement === first || !overlay.contains(document.activeElement))
    ) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }

  // While an input method is composing, Enter commits the candidate, the arrows pick one and
  // Escape cancels the composition: none of them is the palette's. (Some engines report the key
  // after the composition ends with keyCode 229 and isComposing false.)
  if (event.isComposing || event.keyCode === 229) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    event.stopPropagation();
    updateHighlightedResult(highlightedIndex + 1);
    return;
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault();
    event.stopPropagation();
    updateHighlightedResult(highlightedIndex - 1);
    return;
  }

  if (event.key === 'Enter') {
    // On the Close button Enter is that button's own click, not a command.
    if (event.target?.closest?.('.command-palette-close')) return;
    event.preventDefault();
    event.stopPropagation();
    // Enter on a lock can move the highlight to Unlock. Running it takes a fresh press.
    if (event.repeat) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const selected = results[highlightedIndex];
      if (selected?.entity) {
        void openHighlightedEntityInHomeAssistant(selected, { edit: event.shiftKey });
        return;
      }
    }
    executeHighlightedResult();
  }
}

function setAppCommandsProvider(provider) {
  appCommandsProvider = typeof provider === 'function' ? provider : null;
  paletteCommands = null;
}

function initializeCommandPalette({ getAppCommands } = {}) {
  if (typeof getAppCommands === 'function') setAppCommandsProvider(getAppCommands);
  if (initialized) return;
  initialized = true;
  document.addEventListener('keydown', handleGlobalKeydown);
}

export {
  buildPaletteCommands,
  setAppCommandsProvider,
  initializeCommandPalette,
  openCommandPalette,
  openCommandPaletteFromButton,
  closeCommandPalette,
  rankCommandPaletteEntities,
  scoreCommandPaletteMatch,
};
