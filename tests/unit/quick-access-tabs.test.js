const {
  addEntityToQuickAccessView,
  addQuickAccessView,
  deleteQuickAccessView,
  moveEntityToQuickAccessView,
  normalizePageSource,
  normalizeQuickAccessConfig,
  removeEntityFromQuickAccessView,
  removeEntityFromQuickAccessViews,
  renameQuickAccessView,
  reorderQuickAccessView,
  setQuickAccessViewSource,
  moveQuickAccessView,
  moveQuickAccessStripItem,
  getQuickAccessStripOrder,
  getRightNowPageIndex,
  deleteQuickAccessView: deletePage,
  addQuickAccessView: addPage,
  moveTileToQuickAccessView,
} = require('../../src/quick-access-tabs.js');

describe('quick-access-tabs helpers', () => {
  test('migrates favoriteEntities into a single default view', () => {
    const config = normalizeQuickAccessConfig({
      favoriteEntities: ['light.kitchen', '', 'switch.fan', 'light.kitchen'],
    });

    expect(config.customTabs).toEqual([
      {
        id: 'default',
        name: 'Home',
        nameIsDefault: true,
        entityIds: ['light.kitchen', 'switch.fan'],
      },
    ]);
    expect(config.activeTabId).toBe('default');
    expect(config.favoriteEntities).toEqual(['light.kitchen', 'switch.fan']);
  });

  test('normalizes legacy customTabs and keeps favoriteEntities as the union', () => {
    const config = normalizeQuickAccessConfig({
      activeTabId: 'bedroom',
      favoriteEntities: ['light.old'],
      customTabs: [
        { id: 'lights', name: 'Lights', entities: ['light.kitchen', 'light.kitchen'] },
        { id: 'bedroom', name: 'Bedroom', entityIds: ['switch.fan'] },
      ],
    });

    expect(config.customTabs).toEqual([
      { id: 'lights', name: 'Lights', entityIds: ['light.kitchen'] },
      { id: 'bedroom', name: 'Bedroom', entityIds: ['switch.fan'] },
    ]);
    expect(config.activeTabId).toBe('bedroom');
    expect(config.favoriteEntities).toEqual(['light.kitchen', 'switch.fan']);
  });

  test('adds, renames, and deletes views without deleting the last view', () => {
    const base = normalizeQuickAccessConfig({
      favoriteEntities: ['light.kitchen'],
    });
    const added = addQuickAccessView(base, 'Bedroom', { idFactory: () => 'bedroom' });

    expect(added.activeTabId).toBe('bedroom');
    expect(added.customTabs.map((tab) => tab.name)).toEqual(['Home', 'Bedroom']);

    const renamed = renameQuickAccessView(added, 'bedroom', 'Guest Room');
    expect(renamed.customTabs[1].name).toBe('Guest Room');

    const deleted = deleteQuickAccessView(renamed, 'bedroom');
    expect(deleted.customTabs).toEqual([
      { id: 'default', name: 'Home', nameIsDefault: true, entityIds: ['light.kitchen'] },
    ]);
    expect(deleted.activeTabId).toBe('default');

    const deleteLast = deleteQuickAccessView(deleted, 'default');
    expect(deleteLast.customTabs).toEqual(deleted.customTabs);
    expect(deleteLast.favoriteEntities).toEqual(['light.kitchen']);
  });

  test('moves to a neighbouring page when the page on screen is deleted', () => {
    const config = normalizeQuickAccessConfig({
      activeTabId: 'kitchen',
      customTabs: [
        { id: 'default', name: 'All', entityIds: [] },
        { id: 'kitchen', name: 'Kitchen', entityIds: [] },
        { id: 'bedroom', name: 'Bedroom', entityIds: [] },
      ],
    });
    expect(deleteQuickAccessView(config, 'kitchen').activeTabId).toBe('bedroom');
    const onLast = { ...config, activeTabId: 'bedroom' };
    expect(deleteQuickAccessView(onLast, 'bedroom').activeTabId).toBe('kitchen');
    expect(deleteQuickAccessView(onLast, 'kitchen').activeTabId).toBe('bedroom');
  });

  test('moves an entity between views and removes it from all views', () => {
    const config = normalizeQuickAccessConfig({
      activeTabId: 'all',
      customTabs: [
        { id: 'all', name: 'All', entityIds: ['light.kitchen', 'switch.fan'] },
        { id: 'office', name: 'Office', entityIds: ['sensor.temp'] },
      ],
    });

    const moved = moveEntityToQuickAccessView(config, 'switch.fan', 'office');
    expect(moved.customTabs[0].entityIds).toEqual(['light.kitchen']);
    expect(moved.customTabs[1].entityIds).toEqual(['sensor.temp', 'switch.fan']);
    expect(moved.favoriteEntities).toEqual(['light.kitchen', 'sensor.temp', 'switch.fan']);

    const removed = removeEntityFromQuickAccessViews(moved, 'switch.fan');
    expect(removed.customTabs[1].entityIds).toEqual(['sensor.temp']);
    expect(removed.favoriteEntities).toEqual(['light.kitchen', 'sensor.temp']);
  });

  test('adds and removes an entity on one page without touching a page that shares it', () => {
    const config = normalizeQuickAccessConfig({
      activeTabId: 'copy',
      customTabs: [
        { id: 'home', name: 'Home', entityIds: ['light.kitchen', 'switch.fan'] },
        { id: 'copy', name: 'Home copy', entityIds: ['light.kitchen', 'switch.fan'] },
      ],
    });

    const removed = removeEntityFromQuickAccessView(config, 'light.kitchen', 'copy');
    expect(removed.customTabs[0].entityIds).toEqual(['light.kitchen', 'switch.fan']);
    expect(removed.customTabs[1].entityIds).toEqual(['switch.fan']);
    // Still on the original page, so it stays in the favorites union.
    expect(removed.favoriteEntities).toEqual(['light.kitchen', 'switch.fan']);

    const readded = addEntityToQuickAccessView(removed, 'light.kitchen', 'copy');
    expect(readded.customTabs[0].entityIds).toEqual(['light.kitchen', 'switch.fan']);
    expect(readded.customTabs[1].entityIds).toEqual(['switch.fan', 'light.kitchen']);
    expect(
      addEntityToQuickAccessView(readded, 'light.kitchen', 'copy').customTabs[1].entityIds
    ).toEqual(['switch.fan', 'light.kitchen']);

    const gone = removeEntityFromQuickAccessView(removed, 'light.kitchen', 'home');
    expect(gone.favoriteEntities).toEqual(['switch.fan']);
  });

  test('page-scoped add and remove ignore unknown pages and blank entity ids', () => {
    const config = normalizeQuickAccessConfig({
      customTabs: [{ id: 'home', name: 'Home', entityIds: ['light.kitchen'] }],
    });
    expect(addEntityToQuickAccessView(config, 'light.a', 'missing')).toEqual(config);
    expect(removeEntityFromQuickAccessView(config, 'light.kitchen', 'missing')).toEqual(config);
    expect(addEntityToQuickAccessView(config, '  ', 'home')).toEqual(config);
    expect(removeEntityFromQuickAccessView(config, '', 'home')).toEqual(config);
  });

  test('reorders only the requested view and preserves missing current entities', () => {
    const config = normalizeQuickAccessConfig({
      activeTabId: 'downstairs',
      customTabs: [
        { id: 'downstairs', name: 'Downstairs', entityIds: ['light.a', 'light.b', 'light.c'] },
        { id: 'upstairs', name: 'Upstairs', entityIds: ['light.d'] },
      ],
    });

    const reordered = reorderQuickAccessView(config, 'downstairs', ['light.c', 'light.a']);
    expect(reordered.customTabs[0].entityIds).toEqual(['light.c', 'light.a', 'light.b']);
    expect(reordered.customTabs[1].entityIds).toEqual(['light.d']);
    expect(reordered.favoriteEntities).toEqual(['light.c', 'light.a', 'light.b', 'light.d']);
  });

  test('numbers pages that share an id one after another without clashing with later ids', () => {
    const config = normalizeQuickAccessConfig({
      customTabs: [
        { id: 'page', name: 'A', entityIds: [] },
        { id: 'page', name: 'B', entityIds: [] },
        { id: 'page-2', name: 'C', entityIds: [] },
        { id: 'page', name: 'D', entityIds: [] },
        { id: 'page', name: 'E', entityIds: [] },
      ],
    });

    expect(config.customTabs.map((tab) => tab.id)).toEqual([
      'page',
      'page-2',
      'page-2-2',
      'page-3',
      'page-4',
    ]);
  });

  test('normalizes tens of thousands of pages sharing one id in a moment', () => {
    // A settings file can name any number of pages, and each repeat used to count up past all
    // the earlier ones, so a file of a few hundred kilobytes froze the window for many seconds.
    const customTabs = Array.from({ length: 20000 }, () => ({
      id: 'page',
      name: 'Page',
      entityIds: [],
    }));

    const started = Date.now();
    const config = normalizeQuickAccessConfig({ customTabs });

    expect(Date.now() - started).toBeLessThan(2000);
    expect(new Set(config.customTabs.map((tab) => tab.id)).size).toBe(20000);
    expect(config.customTabs[19999].id).toBe('page-20000');
  });

  describe('moveQuickAccessView', () => {
    const pages = () =>
      normalizeQuickAccessConfig({
        activeTabId: 'b',
        customTabs: [
          { id: 'a', name: 'A', entityIds: ['light.a'] },
          { id: 'b', name: 'B', entityIds: ['light.b'] },
          { id: 'c', name: 'C', entityIds: ['light.c'] },
        ],
      });
    const order = (config) => config.customTabs.map((tab) => tab.id);

    test('moves a page later and earlier, keeping the page on screen', () => {
      expect(order(moveQuickAccessView(pages(), 'a', 2))).toEqual(['b', 'c', 'a']);
      const moved = moveQuickAccessView(pages(), 'c', 0);
      expect(order(moved)).toEqual(['c', 'a', 'b']);
      expect(moved.activeTabId).toBe('b');
    });

    test('a page nobody named keeps the name it was showing when pages move', () => {
      const unnamedFirst = () =>
        normalizeQuickAccessConfig({
          customTabs: [
            { id: 'default', name: '', entityIds: ['light.a'] },
            { id: 'bedroom', name: 'Bedroom', entityIds: ['light.b'] },
            { id: 'spare', name: '', entityIds: ['light.c'] },
          ],
        });
      const names = (config) => config.customTabs.map((tab) => `${tab.id}:${tab.name}`);
      expect(names(unnamedFirst())).toEqual(['default:Home', 'bedroom:Bedroom', 'spare:View 3']);

      // "Home" stays "Home" behind the page moved in front of it, and is now its own name.
      const moved = moveQuickAccessView(unnamedFirst(), 'bedroom', 0);
      expect(names(moved)).toEqual(['bedroom:Bedroom', 'default:Home', 'spare:View 3']);
      expect(moved.customTabs[1].nameIsDefault).toBeUndefined();
      // A page that stayed where it was is still unnamed, and still follows the language.
      expect(moved.customTabs[2].nameIsDefault).toBe(true);

      // Two unnamed pages take their names with them, on the strip with Right now too.
      const swapped = moveQuickAccessStripItem(unnamedFirst(), 'spare', 0);
      expect(names(swapped)).toEqual(['spare:View 3', 'default:Home', 'bedroom:Bedroom']);
      // Moving Right now past pages moves no page, so nothing is named.
      const rightNowFirst = moveQuickAccessStripItem(unnamedFirst(), 'right-now', 0);
      expect(rightNowFirst.customTabs[0].nameIsDefault).toBe(true);
      expect(names(rightNowFirst)).toEqual(names(unnamedFirst()));
    });

    test('keeps each page whole and the favourites in the new page order', () => {
      const moved = moveQuickAccessView(pages(), 'c', 0);
      expect(moved.customTabs[0]).toEqual({ id: 'c', name: 'C', entityIds: ['light.c'] });
      expect(moved.favoriteEntities).toEqual(['light.c', 'light.a', 'light.b']);
    });

    test('takes a place past either end as the end', () => {
      expect(order(moveQuickAccessView(pages(), 'b', 99))).toEqual(['a', 'c', 'b']);
      expect(order(moveQuickAccessView(pages(), 'b', -4))).toEqual(['b', 'a', 'c']);
    });

    test('changes nothing for an unknown page, the same place or no place', () => {
      expect(order(moveQuickAccessView(pages(), 'missing', 0))).toEqual(['a', 'b', 'c']);
      expect(order(moveQuickAccessView(pages(), 'b', 1))).toEqual(['a', 'b', 'c']);
      expect(order(moveQuickAccessView(pages(), 'b', Number.NaN))).toEqual(['a', 'b', 'c']);
    });
  });

  describe("Right now's place along the page strip", () => {
    const withPlace = (rightNowPageAfter) =>
      normalizeQuickAccessConfig({
        activeTabId: 'b',
        ...(rightNowPageAfter === undefined ? {} : { rightNowPageAfter }),
        customTabs: [
          { id: 'a', name: 'A', entityIds: [] },
          { id: 'b', name: 'B', entityIds: [] },
          { id: 'c', name: 'C', entityIds: [] },
        ],
      });
    const strip = (config) => getQuickAccessStripOrder(config).join(' ');

    test('sits after every page unless placed, and after a page that is gone', () => {
      expect(strip(withPlace())).toBe('a b c right-now');
      expect(strip(withPlace(null))).toBe('a b c right-now');
      expect(strip(withPlace('missing'))).toBe('a b c right-now');
      expect(strip(withPlace(''))).toBe('right-now a b c');
      expect(strip(withPlace('a'))).toBe('a right-now b c');
      expect(getRightNowPageIndex(withPlace('b'))).toBe(2);
    });

    test('moves Right now to any place, first and last included', () => {
      const first = moveQuickAccessStripItem(withPlace(), 'right-now', 0);
      expect(strip(first)).toBe('right-now a b c');
      expect(first.rightNowPageAfter).toBe('');
      const middle = moveQuickAccessStripItem(first, 'right-now', 2);
      expect(strip(middle)).toBe('a b right-now c');
      expect(middle.rightNowPageAfter).toBe('b');
      const last = moveQuickAccessStripItem(middle, 'right-now', 3);
      expect(strip(last)).toBe('a b c right-now');
      expect(last.rightNowPageAfter).toBeNull();
      expect(last.customTabs.map((tab) => tab.id)).toEqual(['a', 'b', 'c']);
    });

    test('moving a page past Right now leaves Right now where it is on the strip', () => {
      const moved = moveQuickAccessStripItem(withPlace('a'), 'a', 2);
      expect(strip(moved)).toBe('right-now b a c');
      expect(moved.rightNowPageAfter).toBe('');
      expect(moved.activeTabId).toBe('b');
      const back = moveQuickAccessStripItem(withPlace('a'), 'c', 0);
      expect(strip(back)).toBe('c a right-now b');
    });

    test('changes nothing for an unknown item or the same place', () => {
      expect(strip(moveQuickAccessStripItem(withPlace('a'), 'nope', 0))).toBe('a right-now b c');
      expect(strip(moveQuickAccessStripItem(withPlace('a'), 'right-now', 1))).toBe(
        'a right-now b c'
      );
    });

    test('a page moved on its own takes Right now with it only when Right now follows it', () => {
      expect(strip(moveQuickAccessView(withPlace('c'), 'a', 2))).toBe('b c right-now a');
    });

    test('deleting the page Right now follows keeps Right now in its place', () => {
      expect(strip(deletePage(withPlace('b'), 'b'))).toBe('a right-now c');
      expect(strip(deletePage(withPlace('a'), 'a'))).toBe('right-now b c');
      expect(strip(deletePage(withPlace('c'), 'c'))).toBe('a b right-now');
      expect(strip(deletePage(withPlace(''), 'a'))).toBe('right-now b c');
    });

    test('a new page goes after the last page, before Right now at the end', () => {
      expect(strip(addPage(withPlace(), 'D', { idFactory: () => 'd' }))).toBe('a b c d right-now');
      expect(strip(addPage(withPlace('a'), 'D', { idFactory: () => 'd' }))).toBe(
        'a right-now b c d'
      );
    });
  });

  describe('moveTileToQuickAccessView', () => {
    const pages = () =>
      normalizeQuickAccessConfig({
        activeTabId: 'a',
        customTabs: [
          { id: 'a', name: 'A', entityIds: ['light.one', 'light.two'] },
          { id: 'b', name: 'B', entityIds: ['light.three'] },
          { id: 'c', name: 'C', entityIds: ['light.one'] },
        ],
      });
    const ids = (config) => config.customTabs.map((tab) => tab.entityIds.join(','));

    test('moves the tile to the end of the other page, leaving a third page alone', () => {
      const moved = moveTileToQuickAccessView(pages(), 'light.one', 'a', 'b');
      expect(ids(moved)).toEqual(['light.two', 'light.three,light.one', 'light.one']);
      expect(moved.activeTabId).toBe('a');
    });

    test('only takes the tile off its page when the other page already shows it', () => {
      expect(ids(moveTileToQuickAccessView(pages(), 'light.one', 'a', 'c'))).toEqual([
        'light.two',
        'light.three',
        'light.one',
      ]);
    });

    test('changes nothing for the same page, an unknown page or a tile not on the page', () => {
      const before = ids(pages());
      expect(ids(moveTileToQuickAccessView(pages(), 'light.one', 'a', 'a'))).toEqual(before);
      expect(ids(moveTileToQuickAccessView(pages(), 'light.one', 'a', 'zz'))).toEqual(before);
      expect(ids(moveTileToQuickAccessView(pages(), 'light.three', 'a', 'b'))).toEqual(before);
    });
  });

  describe('dynamic page sources', () => {
    test('preserves valid area, floor, and label sources and drops invalid ones', () => {
      const config = normalizeQuickAccessConfig({
        customTabs: [
          {
            id: 'a',
            name: 'Office',
            entityIds: ['light.a'],
            source: { kind: 'area', id: 'office' },
          },
          {
            id: 'f',
            name: 'Upstairs',
            entityIds: [],
            source: { kind: 'floor', id: 'upstairs' },
          },
          { id: 'l', name: 'Desktop', entityIds: [], source: { kind: 'label', id: 'desktop' } },
          { id: 'bad', name: 'Bad', entityIds: [], source: { kind: 'unknown', id: 'x' } },
          { id: 'empty', name: 'Empty', entityIds: [], source: { kind: 'area', id: '  ' } },
        ],
      });

      expect(config.customTabs[0].source).toEqual({ kind: 'area', id: 'office' });
      expect(config.customTabs[1].source).toEqual({ kind: 'floor', id: 'upstairs' });
      expect(config.customTabs[2].source).toEqual({ kind: 'label', id: 'desktop' });
      expect(config.customTabs[3]).not.toHaveProperty('source');
      expect(config.customTabs[4]).not.toHaveProperty('source');
      expect(normalizePageSource({ kind: 'label', id: ' desktop ' })).toEqual({
        kind: 'label',
        id: 'desktop',
      });
    });

    test('updates or clears a page source and keeps dynamically discovered tile order', () => {
      const base = normalizeQuickAccessConfig({
        customTabs: [{ id: 'home', name: 'Home', entityIds: ['light.a'] }],
      });
      const added = addQuickAccessView(base, 'Desktop', {
        idFactory: () => 'desktop',
        source: { kind: 'label', id: 'desktop' },
      });
      expect(added.customTabs[1].source).toEqual({ kind: 'label', id: 'desktop' });

      // Reordering a synced page saves newly discovered HA entity IDs into entityIds.
      const reordered = reorderQuickAccessView(added, 'desktop', ['light.new', 'light.a']);
      expect(reordered.customTabs[1].entityIds).toEqual(['light.new', 'light.a']);

      // Updating the source keeps the new source; clearing converts back to a manual static page.
      const retargeted = setQuickAccessViewSource(reordered, 'desktop', {
        kind: 'floor',
        id: 'ground',
      });
      expect(retargeted.customTabs[1].source).toEqual({ kind: 'floor', id: 'ground' });

      const manual = setQuickAccessViewSource(retargeted, 'desktop', null, {
        entityIds: ['light.new', 'light.a', 'switch.lamp'],
      });
      expect(manual.customTabs[1]).not.toHaveProperty('source');
      expect(manual.customTabs[1].entityIds).toEqual(['light.new', 'light.a', 'switch.lamp']);
    });
  });
});
