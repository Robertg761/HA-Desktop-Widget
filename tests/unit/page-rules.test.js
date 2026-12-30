const { nextPage, MANUAL_PAGE_GRACE_MS } = require('../../src/page-rules');
const { deleteQuickAccessView } = require('../../src/quick-access-tabs');
const { replaceConfigEntityIdReferences } = require('../../src/config-entity-references.cjs');
const { createPageRuleEditor } = require('../../src/page-rule-editor');

const schedule = {
  kind: 'schedule',
  enabled: true,
  start: '22:00',
  end: '06:00',
  days: [5],
  pageId: 'night',
};
const entity = {
  kind: 'entity',
  enabled: true,
  entityId: 'media_player.tv',
  state: 'playing',
  pageId: 'right-now',
};
const customTabs = [
  { id: 'home', name: 'Home' },
  { id: 'night', name: 'Night' },
];
const at = (day, hour, minute = 0) => new Date(2026, 0, day, hour, minute).getTime();
const playing = { 'media_player.tv': { entity_id: 'media_player.tv', state: 'playing' } };
const pick = (options = {}) =>
  nextPage({
    rules: [schedule],
    pageIds: ['home', 'night', 'right-now'],
    current: 'home',
    now: at(2, 22),
    ...options,
  });

test.each([
  [2, 5, 59, null],
  [2, 21, 59, null],
  [2, 22, 0, 'night'],
  [3, 0, 0, 'night'],
  [3, 5, 59, 'night'],
  [3, 6, 0, null],
  [3, 22, 0, null],
])('Friday overnight window on Jan %i at %i:%i', (day, hour, minute, expected) => {
  expect(pick({ now: at(day, hour, minute) })).toBe(expected);
});

test('weekday, weekend, daily and invalid schedules', () => {
  const morning = { ...schedule, start: '08:00', end: '10:00' };
  const saturday = (rule) => pick({ rules: [rule], now: at(3, 9) });
  expect(saturday({ ...morning, days: [1, 2, 3, 4, 5] })).toBeNull();
  expect(saturday({ ...morning, days: [0, 6] })).toBe('night');
  expect(saturday({ ...morning, days: undefined })).toBe('night');
  for (const change of [{ days: [] }, { enabled: false }, { start: '10:00' }, { end: '24:00' }]) {
    expect(saturday({ ...morning, days: [6], ...change })).toBeNull();
  }
});

test('entering and leaving a state reconciles the first available match without repeated switches', () => {
  const rules = [entity, schedule];
  expect(pick({ rules })).toBe('night');
  expect(pick({ rules, states: playing })).toBe('right-now');
  expect(pick({ rules, states: playing, current: 'right-now' })).toBeNull();
  expect(pick({ rules, states: playing, pageIds: ['night'] })).toBe('night');
  expect(pick({ rules: [schedule, entity], states: playing })).toBe('night');
  expect(
    pick({ rules, states: { 'media_player.tv': { state: 'idle' } }, current: 'right-now' })
  ).toBe('night');
  expect(pick({ rules: [{ ...entity, enabled: false }], states: playing })).toBeNull();
});

test('an interruption postpones switching until unblocked and the manual grace expires', () => {
  const pausedUntil = at(2, 22) + MANUAL_PAGE_GRACE_MS;
  expect(pick({ pausedUntil, now: pausedUntil - 1 })).toBeNull();
  expect(pick({ pausedUntil, now: pausedUntil, blocked: true })).toBeNull();
  expect(pick({ pausedUntil, now: pausedUntil })).toBe('night');
});

test('deleting a page drops only its rules, renaming an entity updates only its ID', () => {
  const original = { customTabs, pageRules: [schedule, entity] };
  const next = deleteQuickAccessView(original, 'night');
  expect(next.pageRules).toEqual([entity]);
  const renamed = replaceConfigEntityIdReferences(next, entity.entityId, 'media_player.den');
  expect(renamed.config.pageRules).toEqual([{ ...entity, entityId: 'media_player.den' }]);
  expect(original.pageRules).toEqual([schedule, entity]);
});

test('the editor validates drafts, reorders, disables and removes rules before saving', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const config = { customTabs, pageRules: [schedule] };
  const editor = createPageRuleEditor(root, config, playing);
  const click = (name) =>
    [...root.querySelectorAll('button')].find((b) => (b.title || b.textContent) === name).click();
  click('Add state rule');
  expect(editor.save(config)).toBe(false);
  const row = root.querySelectorAll('.page-rule')[1];
  const page = row.querySelector('select');
  page.value = 'right-now';
  page.dispatchEvent(new Event('change'));
  row.querySelectorAll('input[type=text]').forEach((node, i) => {
    node.value = [entity.entityId, entity.state][i];
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  row.querySelector('input[type=checkbox]').click();
  click('Move down');
  expect(config.pageRules).toEqual([schedule]);
  expect(editor.save(config)).toBe(true);
  expect(config.pageRules).toEqual([{ ...entity, enabled: false }, schedule]);
  click('Delete');
  expect(editor.save(config)).toBe(true);
  expect(config.pageRules).toEqual([schedule]);
  editor.dispose();
  root.remove();
});
