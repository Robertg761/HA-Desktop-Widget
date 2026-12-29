import { getFormatLocale, t } from './i18n.js';
import { getAlertStateSuggestions } from './alert-rules.js';
import { renderKeepingFocus } from './dialogs.js';
import { RIGHT_NOW_PAGE_ID, isRightNowPageEnabled } from './right-now.js';
import { getEntityDisplayName } from './utils.js';
import { normalizeQuickAccessConfig } from './quick-access-tabs.js';

const DAYS = [1, 2, 3, 4, 5, 6, 0];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, action, symbol) {
  const node = element('button', 'btn btn-secondary btn-sm', symbol || label);
  node.type = 'button';
  node.onclick = action;
  if (symbol) {
    node.title = label;
    node.setAttribute('aria-label', label);
  }
  return node;
}

function field(parent, title, control) {
  const label = element('label', 'page-rule-field', title);
  label.append(control);
  parent.append(label);
  return control;
}

function input(type, value, update) {
  const node = element('input');
  node.type = type;
  if (type === 'checkbox') node.checked = value;
  else node.value = value ?? '';
  node.oninput = () => update(type === 'checkbox' ? node.checked : node.value);
  return node;
}

function scheduleFields(row, rule) {
  const times = element('div', 'page-rule-line');
  field(
    times,
    t('Start'),
    input('time', rule.start, (value) => (rule.start = value))
  );
  field(
    times,
    t('End'),
    input('time', rule.end, (value) => (rule.end = value))
  );
  const days = element('div', 'page-rule-line page-rule-days');
  const weekday = new Intl.DateTimeFormat(getFormatLocale(), { weekday: 'short' });
  for (const day of DAYS) {
    const name = weekday.format(new Date(2023, 0, 1 + day));
    const selected = Array.isArray(rule.days) ? rule.days : DAYS;
    field(
      days,
      name,
      input('checkbox', selected.includes(day), (checked) => {
        const current = Array.isArray(rule.days) ? rule.days : DAYS;
        rule.days = checked ? [...current, day] : current.filter((d) => d !== day);
      })
    );
  }
  row.append(times, days);
}

function entityFields(row, rule, states, id, loadEntities) {
  const suggestions = element('datalist');
  suggestions.id = 'page-rule-states-' + id;
  const refresh = () =>
    suggestions.replaceChildren(
      ...getAlertStateSuggestions(states[rule.entityId]).map((value) => new Option(value, value))
    );
  const entity = field(
    row,
    t('Entity ID'),
    input('text', rule.entityId, (value) => {
      rule.entityId = value.trim();
      refresh();
    })
  );
  entity.setAttribute('list', 'page-rule-entities');
  entity.onfocus = loadEntities;
  entity.dir = 'ltr';
  entity.spellcheck = false;
  entity.maxLength = 255;
  const state = field(
    row,
    t('State'),
    input('text', rule.state, (value) => (rule.state = value.trim()))
  );
  state.maxLength = 255;
  state.dir = 'auto';
  state.setAttribute('list', suggestions.id);
  row.append(suggestions);
  refresh();
}

// Work on a draft until Settings saves. Untouched rules come from the latest synced config.
export function createPageRuleEditor(root, config, states, onEdit) {
  if (!root) return null;
  const pages = normalizeQuickAccessConfig(config).customTabs;
  const rightNowToggle = document.getElementById('right-now-page');
  const rules = Array.isArray(config.pageRules)
    ? config.pageRules
        .filter((rule) => ['entity', 'schedule'].includes(rule?.kind))
        .map((rule) => ({ ...rule }))
    : [];
  const list = element('div');
  const actions = element('div', 'page-rule-line');
  const entities = element('datalist');
  entities.id = 'page-rule-entities';
  let dirty = false;
  function markDirty() {
    dirty = true;
    onEdit?.();
  }
  list.oninput = markDirty;
  const ids = new WeakMap();
  let serial = 0;

  // A large installation can have thousands of entities. Only build suggestions on demand.
  function loadEntities() {
    if (entities.children.length) return;
    for (const entity of Object.values(states)) {
      if (entity?.entity_id)
        entities.append(new Option(getEntityDisplayName(entity), entity.entity_id));
    }
  }

  function render() {
    renderKeepingFocus(
      list,
      () => {
        list.replaceChildren();
        rules.forEach((rule, index) => {
          if (!ids.has(rule)) ids.set(rule, ++serial);
          const id = ids.get(rule);
          const row = element('div', 'page-rule');
          const bar = element('div', 'page-rule-line');
          field(
            bar,
            t('Enable'),
            input('checkbox', rule.enabled, (value) => (rule.enabled = value))
          );
          function move(delta) {
            rules.splice(index, 1);
            if (delta) rules.splice(index + delta, 0, rule);
            markDirty();
            render();
          }
          const up = button(t('Move up'), () => move(-1), '↑');
          const down = button(t('Move down'), () => move(1), '↓');
          up.disabled = index === 0;
          down.disabled = index === rules.length - 1;
          bar.append(
            up,
            down,
            button(t('Delete'), () => move(0))
          );
          row.append(bar);
          const page = field(row, t('Page'), element('select'));
          for (const tab of pages) page.add(new Option(tab.name, tab.id));
          const rightNow = new Option(t('Right now'), RIGHT_NOW_PAGE_ID);
          rightNow.disabled = !(rightNowToggle?.checked ?? isRightNowPageEnabled(config));
          page.add(rightNow);
          page.value = rule.pageId;
          page.onchange = () => {
            rule.pageId = page.value;
            markDirty();
          };
          if (rule.kind === 'schedule') scheduleFields(row, rule);
          else entityFields(row, rule, states, id, loadEntities);
          row.querySelectorAll('button, input, select').forEach((control, position) => {
            control.dataset.focusKey = 'page-rule-' + id + '-' + position;
          });
          list.append(row);
        });
      },
      { fallback: () => actions.firstElementChild }
    );
  }

  function add(condition) {
    rules.push({ enabled: true, pageId: pages[0].id, ...condition });
    markDirty();
    render();
    list.lastElementChild.querySelector('select').focus();
  }
  actions.append(
    button(t('Add schedule'), () => add({ kind: 'schedule', start: '08:00', end: '18:00' })),
    button(t('Add state rule'), () => add({ kind: 'entity', entityId: '', state: '' }))
  );
  const controller = new AbortController();
  if (rightNowToggle) {
    rightNowToggle.addEventListener('change', render, { signal: controller.signal });
  }
  root.replaceChildren(list, actions, entities);
  render();
  return {
    dispose: () => controller.abort(),
    save(nextConfig) {
      if (!dirty) return true;
      const valid = rules.every(
        (rule) =>
          (rule.pageId === RIGHT_NOW_PAGE_ID ||
            nextConfig.customTabs?.some((page) => page.id === rule.pageId)) &&
          (rule.kind === 'entity'
            ? /^[a-z0-9_]+\.[a-z0-9_]+$/.test(rule.entityId) && rule.state
            : rule.start &&
              rule.end &&
              rule.start !== rule.end &&
              (rule.days == null || rule.days.length))
      );
      if (valid) nextConfig.pageRules = rules;
      return valid;
    },
  };
}
