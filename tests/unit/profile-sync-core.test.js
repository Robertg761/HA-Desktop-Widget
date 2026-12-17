/**
 * @jest-environment node
 */

const {
  SYNC_SCHEMA_VERSION,
  SYNC_SCOPE_SECTION_FIELDS,
  projectSyncProfile,
  mergeSyncedProfileIntoConfig,
  buildLocalSections,
  mergeSectionsIntoConfig,
  computeProfileHash,
  computeSectionHash,
  compareIsoTimestamps,
  getDefaultSyncScope,
  normalizeSyncScope,
  getScopeSectionKeys,
  planSectionSync,
  buildPushedSectionEntry,
  buildSyncEnvelope,
  parseSyncEnvelope,
  serializeSyncEnvelope,
  decodeEnvelopeSections,
  isEnvelopeEncrypted,
  isSyncFileDamagedError,
  hasValidSectionFields,
} = require('../../profile-sync-core.js');

const LAYOUT_ONLY = {
  preset: 'custom',
  sections: {
    quickAccessLayout: true,
    visualPersonalization: false,
    automationAlerts: false,
    connectionMediaPreferences: false,
  },
};

function hashesFor(sections) {
  return Object.fromEntries(
    Object.entries(sections).map(([key, data]) => [key, computeSectionHash(key, data)])
  );
}

describe('profile-sync-core', () => {
  describe('projection', () => {
    test('keeps credentials and machine-local settings out of every section', () => {
      const projected = projectSyncProfile({
        homeAssistant: { url: 'http://ha.local:8123', token: 'secret' },
        windowPosition: { x: 10, y: 12 },
        windowSize: { width: 300, height: 400 },
        alwaysOnTop: true,
        favoriteEntities: ['light.kitchen'],
        customTabs: [{ id: 'kitchen', name: 'Kitchen', entityIds: ['light.kitchen'] }],
        activeTabId: 'kitchen',
        desktopPins: { 'light.kitchen': { x: 10, y: 20, width: 176, height: 176 } },
        globalHotkeys: { enabled: true, hotkeys: { 'light.kitchen': 'Ctrl+K' } },
        popupHotkey: 'Ctrl+Space',
        popupHotkeyToggleMode: true,
        entityAlerts: { enabled: true, alerts: {} },
        quickAccessTileOptions: { 'sensor.office_temperature': { valueSize: 'extra-large' } },
        primaryMediaPlayer: 'media_player.office',
        profileSync: { enabled: true, syncScope: { preset: 'custom' } },
      });

      expect(projected.homeAssistant).toBeUndefined();
      expect(projected.windowPosition).toBeUndefined();
      expect(projected.windowSize).toBeUndefined();
      expect(projected.profileSync).toBeUndefined();
      expect(projected.activeTabId).toBeUndefined();
      expect(projected.desktopPins).toBeUndefined();
      expect(projected.globalHotkeys).toBeUndefined();
      expect(projected.popupHotkey).toBeUndefined();
      expect(projected.popupHotkeyToggleMode).toBeUndefined();
      expect(projected.favoriteEntities).toEqual(['light.kitchen']);
      expect(projected.entityAlerts).toEqual({ enabled: true, alerts: {} });
      expect(projected.quickAccessTileOptions).toEqual({
        'sensor.office_temperature': { valueSize: 'extra-large' },
      });
      expect(projected.primaryMediaPlayer).toBe('media_player.office');
    });

    test('syncs the shared look but not this machine’s ui preferences', () => {
      const projected = projectSyncProfile({
        ui: {
          theme: 'dark',
          accent: 'teal',
          scale: 1.3,
          followOmarchy: true,
          enableInteractionDebugLogs: true,
          personalizationSectionsCollapsed: { colors: true },
        },
      });
      expect(projected.ui).toEqual({ theme: 'dark', accent: 'teal' });
    });

    test('respects the device scope', () => {
      const projected = projectSyncProfile(
        { favoriteEntities: ['light.a'], ui: { theme: 'dark' }, hideOnBlur: true },
        LAYOUT_ONLY
      );
      expect(projected).toEqual({ favoriteEntities: ['light.a'] });
      expect(getScopeSectionKeys(LAYOUT_ONLY)).toEqual(['quickAccessLayout']);
    });

    test('handles missing configs', () => {
      expect(projectSyncProfile(null)).toEqual({});
      // Sections list every field, with unset ones as null.
      expect(buildLocalSections(undefined)).toEqual({
        quickAccessLayout: Object.fromEntries(
          SYNC_SCOPE_SECTION_FIELDS.quickAccessLayout.map((field) => [field, null])
        ),
        visualPersonalization: Object.fromEntries(
          SYNC_SCOPE_SECTION_FIELDS.visualPersonalization.map((field) => [field, null])
        ),
        automationAlerts: { entityAlerts: null },
        connectionMediaPreferences: { selectedWeatherEntity: null, primaryMediaPlayer: null },
      });
    });

    test('a null field clears the setting; an absent one leaves it alone', () => {
      const merged = mergeSectionsIntoConfig(
        { selectedWeatherEntity: 'weather.home', primaryMediaPlayer: 'media_player.tv', ui: {} },
        {
          connectionMediaPreferences: { selectedWeatherEntity: null },
          visualPersonalization: { ui: null },
        }
      );
      expect(merged).toEqual({ primaryMediaPlayer: 'media_player.tv', ui: {} });
    });
  });

  describe('merging into config', () => {
    test('a null ui key survives a normal merge and is cleared only when opted in', () => {
      const local = { ui: { theme: 'dark', futureKey: null, otherKey: null } };
      const incoming = { visualPersonalization: { ui: { theme: 'light', otherKey: null } } };
      expect(mergeSectionsIntoConfig(local, incoming).ui).toEqual({
        theme: 'light',
        futureKey: null,
        otherKey: null,
      });
      expect(
        mergeSyncedProfileIntoConfig(local, incoming.visualPersonalization).ui.futureKey
      ).toBeNull();
      // Only the keys the incoming ui names are cleared, not every null key already here.
      expect(mergeSectionsIntoConfig(local, incoming, { clearNullUiKeys: true }).ui).toEqual({
        theme: 'light',
        futureKey: null,
      });
    });

    test('keeps local-only fields, out-of-scope sections and this machine’s ui keys', () => {
      const merged = mergeSyncedProfileIntoConfig(
        {
          homeAssistant: { url: 'http://old', token: 'keep-me' },
          alwaysOnTop: true,
          activeTabId: 'local',
          desktopPins: { 'light.local': { x: 3, y: 4, width: 176, height: 176 } },
          ui: { theme: 'dark', scale: 1.5 },
          favoriteEntities: ['light.local'],
        },
        {
          alwaysOnTop: false,
          activeTabId: 'remote',
          desktopPins: { 'light.remote': { x: 30, y: 40, width: 352, height: 176 } },
          ui: { theme: 'light' },
          favoriteEntities: ['light.remote'],
        },
        LAYOUT_ONLY
      );

      expect(merged.homeAssistant).toEqual({ url: 'http://old', token: 'keep-me' });
      expect(merged.alwaysOnTop).toBe(true);
      expect(merged.activeTabId).toBe('local');
      expect(merged.desktopPins).toEqual({
        'light.local': { x: 3, y: 4, width: 176, height: 176 },
      });
      expect(merged.ui).toEqual({ theme: 'dark', scale: 1.5 });
      expect(merged.favoriteEntities).toEqual(['light.remote']);
    });

    test('a pulled ui never overwrites local-only keys or drops keys the other side lacks', () => {
      const merged = mergeSectionsIntoConfig(
        { ui: { theme: 'dark', scale: 1.3, highContrast: true, followOmarchy: true } },
        { visualPersonalization: { ui: { theme: 'light', scale: 1, followOmarchy: false } } }
      );
      expect(merged.ui).toEqual({
        theme: 'light',
        scale: 1.3,
        highContrast: true,
        followOmarchy: true,
      });
    });

    test('applies only fields this version knows', () => {
      const merged = mergeSectionsIntoConfig(
        { favoriteEntities: [] },
        {
          quickAccessLayout: { favoriteEntities: ['light.a'], futureField: 1, homeAssistant: {} },
          unknownSection: { anything: true },
        }
      );
      expect(merged).toEqual({ favoriteEntities: ['light.a'] });
    });

    test('syncs hide-on-blur with window preferences and keeps it when absent remotely', () => {
      expect(mergeSyncedProfileIntoConfig({ hideOnBlur: true }, {}).hideOnBlur).toBe(true);
      expect(
        mergeSyncedProfileIntoConfig({ hideOnBlur: true }, { hideOnBlur: false }).hideOnBlur
      ).toBe(false);
    });
  });

  describe('hashing', () => {
    test('is stable for semantically identical objects', () => {
      expect(computeProfileHash({ a: 1, b: { c: 2, d: 3 } })).toBe(
        computeProfileHash({ b: { d: 3, c: 2 }, a: 1 })
      );
    });

    test("hashes a section without Right now's place as 4.2.1 did", () => {
      // 4.2.1 had no rightNowPageAfter. The baseline it stored must still match after the
      // update, or the first sync reads untouched pages as edited on both sides.
      const layout = {
        favoriteEntities: ['light.a'],
        customTabs: [{ id: 'default', name: '', entityIds: ['light.a'] }],
      };
      const hashIn421 = '896a38bf64dbe87aaf955b57abc19571e9d192c654e4635033bdcd06eb1bc31d';
      expect(computeSectionHash('quickAccessLayout', layout)).toBe(hashIn421);
      expect(computeSectionHash('quickAccessLayout', { ...layout, rightNowPageAfter: null })).toBe(
        hashIn421
      );
      // A place that is set is a change, the first place ('') included.
      expect(
        computeSectionHash('quickAccessLayout', { ...layout, rightNowPageAfter: '' })
      ).not.toBe(hashIn421);
    });

    test('hashes an empty hidden Right now list as no list', () => {
      // The first Settings save after updating from 4.2.2 used to write []: the baseline that
      // version stored must still match, or untouched pages sync as a local edit.
      const layout = {
        favoriteEntities: ['light.a'],
        customTabs: [{ id: 'default', name: '', entityIds: ['light.a'] }],
      };
      const hashIn421 = '896a38bf64dbe87aaf955b57abc19571e9d192c654e4635033bdcd06eb1bc31d';
      expect(
        computeSectionHash('quickAccessLayout', { ...layout, rightNowHiddenEntities: [] })
      ).toBe(hashIn421);
      expect(
        computeSectionHash('quickAccessLayout', { ...layout, rightNowHiddenEntities: ['light.b'] })
      ).not.toBe(hashIn421);
    });

    test('hashes an Energy card with no sensor chosen as no Energy card', () => {
      const layout = {
        favoriteEntities: ['light.a'],
        customTabs: [{ id: 'default', name: '', entityIds: ['light.a'] }],
      };
      const hashIn421 = '896a38bf64dbe87aaf955b57abc19571e9d192c654e4635033bdcd06eb1bc31d';
      expect(computeSectionHash('quickAccessLayout', { ...layout, energyCard: {} })).toBe(
        hashIn421
      );
      expect(
        computeSectionHash('quickAccessLayout', {
          ...layout,
          energyCard: { solarEntity: null, gridEntity: null },
        })
      ).toBe(hashIn421);
      expect(
        computeSectionHash('quickAccessLayout', {
          ...layout,
          energyCard: { solarEntity: 'sensor.solar' },
        })
      ).not.toBe(hashIn421);
    });

    test('treats undefined values as absent, as they are once written', () => {
      const cleared = { selectedWeatherEntity: undefined, primaryMediaPlayer: 'media_player.tv' };
      const roundTripped = JSON.parse(JSON.stringify(cleared));
      expect(computeSectionHash('connectionMediaPreferences', cleared)).toBe(
        computeSectionHash('connectionMediaPreferences', roundTripped)
      );
      expect(computeProfileHash({ list: [1, undefined] })).toBe(
        computeProfileHash({ list: [1, null] })
      );
    });

    test('a change only to a newer version’s ui setting is not an edit of the section', () => {
      const base = { opacity: 0.9, ui: { theme: 'dark', futureSetting: 'A' } };
      const plan = planSectionSync({
        sectionKeys: ['visualPersonalization'],
        // This device changed opacity; a newer writer changed only futureSetting.
        localSections: { visualPersonalization: { ...base, opacity: 0.5 } },
        remoteSections: {
          visualPersonalization: {
            updatedAt: '2030-01-01T00:00:00.000Z',
            data: { ...base, ui: { theme: 'dark', futureSetting: 'B' } },
          },
        },
        baseline: { visualPersonalization: computeSectionHash('visualPersonalization', base) },
        localUpdatedAt: { visualPersonalization: '2026-01-01T00:00:00.000Z' },
      });
      expect(plan.push).toEqual(['visualPersonalization']);
      expect(plan.discardsLocal).toEqual([]);
    });

    test('ignores fields a newer version added to a section', () => {
      expect(computeSectionHash('quickAccessLayout', { favoriteEntities: ['a'] })).toBe(
        computeSectionHash('quickAccessLayout', { favoriteEntities: ['a'], futureField: 2 })
      );
    });
  });

  describe('planSectionSync', () => {
    const keys = ['quickAccessLayout', 'visualPersonalization'];
    const base = {
      quickAccessLayout: { favoriteEntities: ['light.a'] },
      visualPersonalization: { opacity: 0.9 },
    };
    const remoteOf = (sections, updatedAt = '2026-01-01T00:00:00.000Z') =>
      Object.fromEntries(Object.entries(sections).map(([key, data]) => [key, { updatedAt, data }]));

    test('keeps edits made to different sections on two devices', () => {
      // This device changed opacity; the other device added a favorite.
      const plan = planSectionSync({
        sectionKeys: keys,
        localSections: { ...base, visualPersonalization: { opacity: 0.7 } },
        remoteSections: remoteOf({
          ...base,
          quickAccessLayout: { favoriteEntities: ['light.a', 'light.b'] },
        }),
        baseline: hashesFor(base),
      });
      expect(plan.push).toEqual(['visualPersonalization']);
      expect(plan.pull).toEqual(['quickAccessLayout']);
      expect(plan.discardsLocal).toEqual([]);
      expect(plan.discardsRemote).toEqual([]);
    });

    test('holds back a section this device keeps in a shape other devices cannot read', () => {
      const plan = planSectionSync({
        sectionKeys: keys,
        localSections: { ...base, visualPersonalization: { opacity: 'faded' } },
        remoteSections: remoteOf(base),
        baseline: hashesFor(base),
      });
      expect(plan.push).toEqual([]);
      expect(plan.heldBack).toEqual(['visualPersonalization']);
      expect(plan.unchanged).toEqual(expect.arrayContaining(['visualPersonalization']));
      expect(plan.discardsRemote).toEqual([]);
    });

    test('holds back a damaged section the file has no copy of yet', () => {
      const plan = planSectionSync({
        sectionKeys: keys,
        localSections: { ...base, quickAccessLayout: { favoriteEntities: 'light.a' } },
        remoteSections: remoteOf({ visualPersonalization: base.visualPersonalization }),
        baseline: {},
      });
      expect(plan.heldBack).toEqual(['quickAccessLayout']);
      expect(plan.push).not.toContain('quickAccessLayout');
    });

    test('ignores clocks when only one side changed', () => {
      // This device's clock runs ahead, but it has not edited anything.
      const plan = planSectionSync({
        sectionKeys: keys,
        localSections: base,
        remoteSections: remoteOf(
          { ...base, visualPersonalization: { opacity: 0.6 } },
          '2020-01-01T00:00:00.000Z'
        ),
        baseline: hashesFor(base),
        localUpdatedAt: { visualPersonalization: '2030-01-01T00:00:00.000Z' },
      });
      expect(plan.pull).toEqual(['visualPersonalization']);
      expect(plan.push).toEqual([]);
    });

    test('keeps this device’s section when the file holds a copy older than the agreed version', () => {
      const agreed = {
        visualPersonalization: {
          hash: hashesFor(base).visualPersonalization,
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
      };
      const stale = remoteOf(
        { ...base, visualPersonalization: { opacity: 0.6 } },
        '2026-02-01T00:00:00.000Z'
      );
      const plan = planSectionSync({
        sectionKeys: keys,
        localSections: base,
        remoteSections: stale,
        baseline: hashesFor(base),
        agreedUpdatedAt: agreed,
      });
      expect(plan.push).toEqual(['visualPersonalization']);
      expect(plan.staleRemote).toEqual(['visualPersonalization']);
      expect(plan.discardsRemote).toEqual(['visualPersonalization']);
      expect(plan.pull).toEqual([]);

      // A newer file version is an edit, and an agreed time for another hash says nothing.
      const newer = planSectionSync({
        sectionKeys: keys,
        localSections: base,
        remoteSections: remoteOf(
          { ...base, visualPersonalization: { opacity: 0.6 } },
          '2026-04-01T00:00:00.000Z'
        ),
        baseline: hashesFor(base),
        agreedUpdatedAt: agreed,
      });
      expect(newer.pull).toEqual(['visualPersonalization']);
      expect(newer.staleRemote).toEqual([]);
      const otherHash = planSectionSync({
        sectionKeys: keys,
        localSections: base,
        remoteSections: stale,
        baseline: hashesFor(base),
        agreedUpdatedAt: {
          visualPersonalization: { ...agreed.visualPersonalization, hash: 'other' },
        },
      });
      expect(otherHash.pull).toEqual(['visualPersonalization']);
    });

    describe('telling a stale copy of the file from an edit', () => {
      const now = Date.parse('2026-06-01T12:00:00.000Z');
      const MINUTE = 60 * 1000;
      const plan = (agreedAt, remoteAt) =>
        planSectionSync({
          sectionKeys: keys,
          localSections: base,
          remoteSections: remoteOf(
            { ...base, visualPersonalization: { opacity: 0.6 } },
            new Date(remoteAt).toISOString()
          ),
          baseline: hashesFor(base),
          agreedUpdatedAt: {
            visualPersonalization: {
              hash: hashesFor(base).visualPersonalization,
              updatedAt: new Date(agreedAt).toISOString(),
            },
          },
          now,
        });

      test('takes a file section a few minutes behind the agreed version as an edit', () => {
        // An edit from a computer whose clock runs a little behind reads as earlier than the
        // version it replaced.
        const slow = plan(now - 10 * MINUTE, now - 10 * MINUTE - 4 * MINUTE);
        expect(slow.pull).toEqual(['visualPersonalization']);
        expect(slow.staleRemote).toEqual([]);

        const stale = plan(now - 10 * MINUTE, now - 10 * MINUTE - 6 * MINUTE);
        expect(stale.push).toEqual(['visualPersonalization']);
        expect(stale.staleRemote).toEqual(['visualPersonalization']);
      });

      test('does not call anything stale against an agreed time far in this device’s future', () => {
        // The agreed version came from a clock a day ahead. An edit made an hour ago on a
        // correct clock reads as a day earlier, and clamping the agreed time to five minutes
        // ahead would still make it look an hour behind.
        const agreedAt = now + 24 * 60 * MINUTE;
        const edit = plan(agreedAt, now - 60 * MINUTE);
        expect(edit.pull).toEqual(['visualPersonalization']);
        expect(edit.staleRemote).toEqual([]);
        expect(plan(agreedAt, now - 24 * 60 * MINUTE).staleRemote).toEqual([]);
      });

      test('still detects a stale copy against an agreed time inside the clock tolerance', () => {
        const stale = plan(now + 2 * MINUTE, now - 10 * MINUTE);
        expect(stale.staleRemote).toEqual(['visualPersonalization']);
      });

      test('pulls a file section stamped in this device’s future', () => {
        const ahead = plan(now - 10 * MINUTE, now + 24 * 60 * MINUTE);
        expect(ahead.pull).toEqual(['visualPersonalization']);
        expect(ahead.staleRemote).toEqual([]);
      });
    });

    test('counts a file edit time far in this device’s future as five minutes ahead', () => {
      const now = Date.parse('2026-01-01T12:00:00.000Z');
      const plan = planSectionSync({
        sectionKeys: ['visualPersonalization'],
        localSections: { visualPersonalization: { opacity: 0.7 } },
        remoteSections: remoteOf(
          { visualPersonalization: { opacity: 0.6 } },
          '2026-01-01T18:00:00.000Z'
        ),
        baseline: {},
        localUpdatedAt: { visualPersonalization: '2026-01-01T12:06:00.000Z' },
        now,
      });
      expect(plan.push).toEqual(['visualPersonalization']);
    });

    test('lets the newer edit win when both sides changed the same section', () => {
      const localSections = { ...base, visualPersonalization: { opacity: 0.7 } };
      const remoteSections = remoteOf(
        { ...base, visualPersonalization: { opacity: 0.6 } },
        '2026-02-01T00:00:00.000Z'
      );
      const olderLocal = planSectionSync({
        sectionKeys: keys,
        localSections,
        remoteSections,
        baseline: hashesFor(base),
        localUpdatedAt: { visualPersonalization: '2026-01-15T00:00:00.000Z' },
      });
      expect(olderLocal.pull).toEqual(['visualPersonalization']);
      expect(olderLocal.discardsLocal).toEqual(['visualPersonalization']);

      const newerLocal = planSectionSync({
        sectionKeys: keys,
        localSections,
        remoteSections,
        baseline: hashesFor(base),
        localUpdatedAt: { visualPersonalization: '2026-03-01T00:00:00.000Z' },
      });
      expect(newerLocal.push).toEqual(['visualPersonalization']);
      expect(newerLocal.discardsRemote).toEqual(['visualPersonalization']);
    });

    test('treats a missing baseline as a conflict decided by time, remote winning ties', () => {
      const plan = planSectionSync({
        sectionKeys: ['visualPersonalization'],
        localSections: { visualPersonalization: { opacity: 0.7 } },
        remoteSections: remoteOf({ visualPersonalization: { opacity: 0.6 } }),
      });
      expect(plan.pull).toEqual(['visualPersonalization']);
      expect(plan.discardsLocal).toEqual(['visualPersonalization']);
    });

    test('pushes sections missing from the file and records matching ones as unchanged', () => {
      const plan = planSectionSync({
        sectionKeys: keys,
        localSections: base,
        remoteSections: remoteOf({ quickAccessLayout: base.quickAccessLayout }),
      });
      expect(plan.unchanged).toEqual(['quickAccessLayout']);
      expect(plan.push).toEqual(['visualPersonalization']);
    });

    test('forced directions override the merge and report what they discard', () => {
      const remoteSections = remoteOf({ ...base, visualPersonalization: { opacity: 0.6 } });
      const localSections = { ...base, visualPersonalization: { opacity: 0.7 } };
      const pushed = planSectionSync({
        sectionKeys: keys,
        localSections,
        remoteSections,
        baseline: hashesFor(base),
        direction: 'push',
      });
      expect(pushed.push).toEqual(['visualPersonalization']);
      expect(pushed.discardsRemote).toEqual(['visualPersonalization']);

      const pulled = planSectionSync({
        sectionKeys: keys,
        localSections,
        remoteSections: remoteOf({ visualPersonalization: { opacity: 0.6 } }),
        baseline: hashesFor(base),
        direction: 'pull',
      });
      expect(pulled.pull).toEqual(['visualPersonalization']);
      expect(pulled.unchanged).toEqual(['quickAccessLayout']);
      expect(pulled.discardsLocal).toEqual(['visualPersonalization']);
    });
  });

  test('a forced direction can be limited to some sections', () => {
    const base = { visualPersonalization: { opacity: 0.9 } };
    const plan = planSectionSync({
      sectionKeys: ['quickAccessLayout', 'visualPersonalization'],
      localSections: {
        quickAccessLayout: { favoriteEntities: ['light.local'] },
        visualPersonalization: { opacity: 0.5 },
      },
      remoteSections: {
        quickAccessLayout: {
          updatedAt: '2026-01-01T00:00:00.000Z',
          data: { favoriteEntities: ['light.remote'] },
        },
        visualPersonalization: { updatedAt: '2026-01-01T00:00:00.000Z', data: { opacity: 0.9 } },
      },
      baseline: hashesFor(base),
      direction: 'pull',
      forceSections: ['quickAccessLayout'],
    });
    // Only the named section is forced; the other still merges and keeps the local edit.
    expect(plan.pull).toEqual(['quickAccessLayout']);
    expect(plan.push).toEqual(['visualPersonalization']);

    const nothingForced = planSectionSync({
      sectionKeys: ['visualPersonalization'],
      localSections: { visualPersonalization: { opacity: 0.5 } },
      remoteSections: {
        visualPersonalization: { updatedAt: '2026-01-01T00:00:00.000Z', data: { opacity: 0.9 } },
      },
      baseline: hashesFor(base),
      direction: 'pull',
      forceSections: [],
    });
    expect(nothingForced.push).toEqual(['visualPersonalization']);
    expect(nothingForced.pull).toEqual([]);
  });

  test('pushed ui keeps settings only a newer version knows, but other maps stay as sent', () => {
    const entry = buildPushedSectionEntry(
      'visualPersonalization',
      { opacity: 0.5, ui: { theme: 'dark' } },
      {
        data: {
          opacity: 0.9,
          ui: { theme: 'light', futureSetting: true, scale: 2 },
        },
      },
      { updatedAt: '2026-01-01T00:00:00.000Z', deviceId: 'device-a' }
    );
    expect(entry.data.ui).toEqual({ theme: 'dark', futureSetting: true });

    // A newer key this device pulled earlier still follows the file.
    const again = buildPushedSectionEntry(
      'visualPersonalization',
      { ui: { theme: 'dark', futureSetting: 'old' } },
      { data: { ui: { theme: 'light', futureSetting: 'new' } } },
      { updatedAt: '2026-01-01T00:00:00.000Z', deviceId: 'device-a' }
    );
    expect(again.data.ui).toEqual({ theme: 'dark', futureSetting: 'new' });

    const layout = buildPushedSectionEntry(
      'quickAccessLayout',
      { customEntityNames: { 'light.a': 'A' } },
      { data: { customEntityNames: { 'light.a': 'A', 'light.deleted': 'Gone' } } },
      { updatedAt: '2026-01-01T00:00:00.000Z', deviceId: 'device-a' }
    );
    expect(layout.data.customEntityNames).toEqual({ 'light.a': 'A' });
  });

  test('pushed sections keep fields a newer version wrote', () => {
    const entry = buildPushedSectionEntry(
      'quickAccessLayout',
      { favoriteEntities: ['light.local'] },
      {
        updatedAt: '2025-01-01T00:00:00.000Z',
        updatedByDeviceId: 'device-b',
        futureEntryField: 'kept',
        data: { favoriteEntities: ['light.remote'], futureField: { a: 1 } },
      },
      { updatedAt: '2026-01-01T00:00:00.000Z', deviceId: 'device-a' }
    );
    expect(entry).toEqual({
      futureEntryField: 'kept',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedByDeviceId: 'device-a',
      data: { favoriteEntities: ['light.local'], futureField: { a: 1 } },
    });
  });

  describe('envelopes', () => {
    const sections = {
      quickAccessLayout: {
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-a',
        data: { favoriteEntities: ['light.office'] },
      },
      futureSection: {
        updatedAt: '2026-02-24T08:00:00.000Z',
        updatedByDeviceId: 'device-b',
        data: { something: true },
      },
    };

    test('round-trips plain sections, keeping unknown ones, and has no shared scope', async () => {
      const envelope = await buildSyncEnvelope({ sections, updatedByDeviceId: 'device-a' });
      expect(envelope.schemaVersion).toBe(SYNC_SCHEMA_VERSION);
      expect(envelope.minReaderVersion).toBe(3);
      expect(envelope.syncScope).toBeUndefined();
      expect(envelope.updatedAt).toBe('2026-02-24T08:00:00.000Z');

      const parsed = parseSyncEnvelope(serializeSyncEnvelope(envelope));
      const decoded = await decodeEnvelopeSections(parsed);
      expect(decoded.legacy).toBe(false);
      expect(decoded.sections).toEqual(sections);
    });

    test('round-trips encrypted sections and explains passphrase problems', async () => {
      const envelope = await buildSyncEnvelope({
        sections,
        updatedByDeviceId: 'device-a',
        encrypt: true,
        passphrase: 'strong-passphrase',
      });
      expect(isEnvelopeEncrypted(envelope)).toBe(true);
      expect(JSON.stringify(envelope)).not.toContain('light.office');

      const decoded = await decodeEnvelopeSections(envelope, 'strong-passphrase');
      expect(decoded.sections).toEqual(sections);

      await expect(decodeEnvelopeSections(envelope, 'wrong-passphrase')).rejects.toThrow(
        'The sync passphrase does not match the one used to encrypt the sync file.'
      );
      await expect(decodeEnvelopeSections(envelope, '')).rejects.toThrow(
        'The sync file is encrypted. Turn on encryption and enter the passphrase your other devices use.'
      );

      // No ciphertext at all cannot come from a wrong passphrase.
      const tampered = JSON.parse(JSON.stringify(envelope));
      tampered.payload.ciphertext = '';
      const error = await decodeEnvelopeSections(tampered, 'strong-passphrase').catch((e) => e);
      expect(isSyncFileDamagedError(error)).toBe(true);
    });

    test('reads files from newer versions that still allow this reader', async () => {
      const newer = {
        schemaVersion: SYNC_SCHEMA_VERSION + 1,
        minReaderVersion: SYNC_SCHEMA_VERSION,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-b',
        payload: { sections, extra: true },
      };
      const decoded = await decodeEnvelopeSections(parseSyncEnvelope(JSON.stringify(newer)));
      expect(decoded.sections.quickAccessLayout.data).toEqual({
        favoriteEntities: ['light.office'],
      });
    });

    test('writes back what a newer version added, inside the encryption too', async () => {
      const newer = await buildSyncEnvelope({
        sections,
        updatedByDeviceId: 'device-b',
        encrypt: true,
        passphrase: 'strong-passphrase',
        extensions: {
          schemaVersion: SYNC_SCHEMA_VERSION + 1,
          minReaderVersion: SYNC_SCHEMA_VERSION,
          envelopeFields: { hint: 'plain' },
          payloadFields: { secretExtra: 'kept' },
        },
      });
      const decoded = await decodeEnvelopeSections(newer, 'strong-passphrase');
      expect(decoded.extensions).toEqual({
        schemaVersion: SYNC_SCHEMA_VERSION + 1,
        minReaderVersion: SYNC_SCHEMA_VERSION,
        envelopeFields: { hint: 'plain' },
        payloadFields: { secretExtra: 'kept' },
      });

      const rewritten = await buildSyncEnvelope({
        sections: decoded.sections,
        updatedByDeviceId: 'device-a',
        encrypt: true,
        passphrase: 'strong-passphrase',
        extensions: decoded.extensions,
      });
      expect(rewritten.schemaVersion).toBe(SYNC_SCHEMA_VERSION + 1);
      expect(rewritten.minReaderVersion).toBe(SYNC_SCHEMA_VERSION);
      expect(rewritten.hint).toBe('plain');
      expect(JSON.stringify(rewritten)).not.toContain('secretExtra');
      const again = await decodeEnvelopeSections(rewritten, 'strong-passphrase');
      expect(again.extensions.payloadFields).toEqual({ secretExtra: 'kept' });
    });

    test('reports damaged known sections and keeps unknown ones as they are', async () => {
      const decoded = await decodeEnvelopeSections({
        schemaVersion: 3,
        minReaderVersion: 3,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-a',
        payload: {
          sections: {
            visualPersonalization: { updatedAt: '2026-02-23T08:00:00.000Z', data: 'garbage' },
            futureSection: 'opaque',
            // Its metadata follows a schema this version does not know, so no
            // timestamp or writer is filled in.
            futureObjectSection: { updatedAt: null, data: { novel: true } },
          },
        },
      });
      expect(decoded.malformed).toEqual({
        visualPersonalization: { updatedAt: '2026-02-23T08:00:00.000Z', data: 'garbage' },
      });
      expect(decoded.sections).toStrictEqual({
        futureSection: 'opaque',
        futureObjectSection: { updatedAt: null, data: { novel: true } },
      });
    });

    test('reports known sections whose fields have the wrong types as damaged', async () => {
      const entry = (data) => ({ updatedAt: '2026-02-23T08:00:00.000Z', data });
      const decoded = await decodeEnvelopeSections({
        schemaVersion: 3,
        minReaderVersion: 3,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-a',
        payload: {
          sections: {
            quickAccessLayout: entry({ favoriteEntities: {} }),
            visualPersonalization: entry({ opacity: '0.5', ui: { theme: 'dark' } }),
            automationAlerts: entry({ entityAlerts: [] }),
            // Cleared fields and fields left out are both fine.
            connectionMediaPreferences: entry({ selectedWeatherEntity: null }),
          },
        },
      });
      expect(Object.keys(decoded.malformed).sort()).toEqual([
        'automationAlerts',
        'quickAccessLayout',
        'visualPersonalization',
      ]);
      // Kept exactly as found, so it can be backed up or written back unchanged.
      expect(decoded.malformed.quickAccessLayout).toEqual(entry({ favoriteEntities: {} }));
      // Appearance is never cleared as a whole, so a null ui cannot be applied.
      const nullUi = await decodeEnvelopeSections({
        schemaVersion: 3,
        minReaderVersion: 3,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-a',
        payload: { sections: { visualPersonalization: entry({ ui: null, opacity: 0.8 }) } },
      });
      expect(Object.keys(nullUi.malformed)).toEqual(['visualPersonalization']);
      expect(Object.keys(decoded.sections)).toEqual(['connectionMediaPreferences']);

      const legacy = await decodeEnvelopeSections({
        schemaVersion: 1,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-a',
        payload: { favoriteEntities: 'light.kitchen', opacity: 0.8 },
      });
      expect(Object.keys(legacy.malformed)).toEqual(['quickAccessLayout']);
      expect(legacy.sections.visualPersonalization.data).toEqual({ opacity: 0.8 });
    });

    test('reports a known section without a valid edit time as damaged', async () => {
      const decoded = await decodeEnvelopeSections({
        schemaVersion: 3,
        minReaderVersion: 3,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-a',
        payload: {
          sections: {
            quickAccessLayout: { data: { favoriteEntities: [] } },
            visualPersonalization: { updatedAt: 'yesterday', data: { opacity: 0.8 } },
            // The writer is only informational, so the file's stands in for it.
            automationAlerts: { updatedAt: '2026-02-23T07:00:00.000Z', data: {} },
          },
        },
      });
      expect(Object.keys(decoded.malformed).sort()).toEqual([
        'quickAccessLayout',
        'visualPersonalization',
      ]);
      expect(decoded.sections.automationAlerts).toEqual({
        updatedAt: '2026-02-23T07:00:00.000Z',
        updatedByDeviceId: 'device-a',
        data: {},
      });
    });

    test('checks the alert fields the app reads directly', async () => {
      const decodeAlerts = (entityAlerts) =>
        decodeEnvelopeSections({
          schemaVersion: 3,
          minReaderVersion: 3,
          updatedAt: '2026-02-23T08:00:00.000Z',
          updatedByDeviceId: 'device-a',
          payload: {
            sections: {
              automationAlerts: { updatedAt: '2026-02-23T08:00:00.000Z', data: { entityAlerts } },
            },
          },
        });
      expect(Object.keys((await decodeAlerts({ enabled: true, alerts: [] })).malformed)).toEqual([
        'automationAlerts',
      ]);
      expect(Object.keys((await decodeAlerts({ enabled: 'yes' })).malformed)).toEqual([
        'automationAlerts',
      ]);
      expect(
        Object.keys(
          (await decodeAlerts({ enabled: true, alerts: { 'sensor.temp': null } })).malformed
        )
      ).toEqual(['automationAlerts']);
      // Left out is fine: the receiving device fills in its default.
      expect((await decodeAlerts({ enabled: true })).malformed).toEqual({});
      expect(
        (await decodeAlerts({ enabled: true, alerts: { 'sensor.temp': { onStateChange: true } } }))
          .malformed
      ).toEqual({});
    });

    test('checks the items of lists and maps the app reads directly', async () => {
      const decodeLayout = (data) =>
        decodeEnvelopeSections({
          schemaVersion: 3,
          minReaderVersion: 3,
          updatedAt: '2026-02-23T08:00:00.000Z',
          updatedByDeviceId: 'device-a',
          payload: {
            sections: {
              quickAccessLayout: { updatedAt: '2026-02-23T08:00:00.000Z', data },
            },
          },
        });
      const damaged = async (data) =>
        Object.keys((await decodeLayout(data)).malformed).includes('quickAccessLayout');
      expect(await damaged({ favoriteEntities: ['light.kitchen', 7] })).toBe(true);
      expect(await damaged({ customTabs: [null] })).toBe(true);
      expect(await damaged({ customEntityNames: { 'light.kitchen': { name: 'x' } } })).toBe(true);
      expect(await damaged({ quickAccessTileOptions: { 'light.kitchen': 'wide' } })).toBe(true);
      expect(
        await damaged({
          favoriteEntities: ['light.kitchen'],
          customTabs: [{ id: 'home', entities: [] }],
          customEntityNames: { 'light.kitchen': 'Kitchen' },
          quickAccessTileOptions: { 'light.kitchen': { size: 'wide' } },
          tileSpans: { 'light.kitchen': 2 },
        })
      ).toBe(false);
    });

    test('never writes a tile span the other side would call damage', () => {
      const sections = buildLocalSections(
        {
          tileSpans: { 'light.a': 2, 'light.b': 99, 'light.c': 0, 'light.d': 1.5, 'light.e': '3' },
        },
        { preset: 'custom', sections: { quickAccessLayout: true } }
      );

      expect(sections.quickAccessLayout.tileSpans).toEqual({ 'light.a': 2 });
      expect(hasValidSectionFields('quickAccessLayout', sections.quickAccessLayout)).toBe(true);
    });

    test('checks what is inside pages, graphs, tile spans and ui', () => {
      const layout = (data) => hasValidSectionFields('quickAccessLayout', data);
      const look = (ui) => hasValidSectionFields('visualPersonalization', { ui });

      // A page or graph with a name or id that is not text, or entities that are not a list of ids.
      expect(layout({ customTabs: [{ id: 7, name: 'Home', entityIds: [] }] })).toBe(false);
      expect(layout({ customTabs: [{ id: 'home', name: ['Home'], entityIds: [] }] })).toBe(false);
      expect(layout({ customTabs: [{ id: 'home', name: 'Home', entityIds: 'light.desk' }] })).toBe(
        false
      );
      expect(layout({ customTabs: [{ id: 'home', name: 'Home', entityIds: [1, 2] }] })).toBe(false);
      expect(layout({ comparisonGraphs: [{ id: 'g', entityIds: [], span: '2' }] })).toBe(false);
      expect(layout({ tileSpans: { 'light.desk': 99 } })).toBe(false);
      expect(layout({ tileSpans: { 'light.desk': '2' } })).toBe(false);
      expect(layout({ tileSpans: { 'light.desk': 0 } })).toBe(false);

      // Known ui keys of the wrong type.
      expect(look({ theme: 5 })).toBe(false);
      expect(look({ highContrast: 'yes' })).toBe(false);
      expect(look({ customColors: 'red' })).toBe(false);
      expect(look({ seasonal: [] })).toBe(false);

      // Everything the app writes, and what a later version may add, is still fine.
      expect(
        layout({
          customTabs: [{ id: 'home', name: 'Home', entityIds: ['light.desk'], icon: 'mdi:home' }],
          comparisonGraphs: [{ id: 'g', name: 'Temps', entityIds: ['sensor.t'], span: 2 }],
          tileSpans: { 'light.desk': 4, 'sensor.t': 1 },
        })
      ).toBe(true);
      expect(layout({ customTabs: [{ id: 'home' }, {}], tileSpans: {} })).toBe(true);
      expect(
        look({
          theme: 'a-theme-from-a-later-version',
          density: 'spacious',
          highContrast: false,
          customColors: [],
          seasonal: { enabled: null },
          aKeyFromALaterVersion: { anything: true },
        })
      ).toBe(true);
      expect(look({ theme: null })).toBe(true);
    });

    test('refuses a file that requires a newer reader whatever schema it claims', () => {
      const file = JSON.stringify({
        schemaVersion: SYNC_SCHEMA_VERSION,
        minReaderVersion: SYNC_SCHEMA_VERSION + 1,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-b',
        payload: { sections: {} },
      });
      expect(() => parseSyncEnvelope(file)).toThrow(
        'The sync file was written by a newer version of HA Desktop Widget.'
      );
    });

    test('refuses files that require a newer reader', () => {
      const tooNew = JSON.stringify({
        schemaVersion: SYNC_SCHEMA_VERSION + 1,
        minReaderVersion: SYNC_SCHEMA_VERSION + 1,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-b',
        payload: {},
      });
      expect(() => parseSyncEnvelope(tooNew)).toThrow(
        'The sync file was written by a newer version of HA Desktop Widget.'
      );
    });

    test('rejects malformed files', async () => {
      expect(() => parseSyncEnvelope('{not-json')).toThrow('Sync file is not valid JSON');
      expect(() =>
        parseSyncEnvelope(JSON.stringify({ schemaVersion: 1, updatedByDeviceId: 'x', payload: {} }))
      ).toThrow('Sync envelope has invalid updatedAt');
      expect(() =>
        parseSyncEnvelope(
          JSON.stringify({ schemaVersion: 1, updatedAt: '2026-02-23T08:00:00.000Z', payload: {} })
        )
      ).toThrow('Sync envelope has invalid updatedByDeviceId');

      const noSections = {
        schemaVersion: 3,
        minReaderVersion: 3,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-a',
        payload: {},
      };
      await expect(decodeEnvelopeSections(noSections)).rejects.toThrow(
        'Sync payload is missing sections'
      );
      await expect(decodeEnvelopeSections({ ...noSections, payload: '' })).rejects.toThrow(
        'Sync payload must be an object'
      );
    });

    test('marks files whose content is unusable as damaged, and a newer writer’s file as not', async () => {
      const damaged = [
        () => parseSyncEnvelope(''),
        () => parseSyncEnvelope('{"schemaVersion": 3, "upd'),
        () => parseSyncEnvelope('{"hello": "world"}'),
      ];
      damaged.forEach((parse) => {
        expect(() => parse()).toThrow();
        try {
          parse();
        } catch (error) {
          expect(isSyncFileDamagedError(error)).toBe(true);
        }
      });
      const tooNew = JSON.stringify({
        schemaVersion: SYNC_SCHEMA_VERSION + 1,
        minReaderVersion: SYNC_SCHEMA_VERSION + 1,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'device-b',
        payload: {},
      });
      try {
        parseSyncEnvelope(tooNew);
      } catch (error) {
        expect(isSyncFileDamagedError(error)).toBe(false);
      }
    });

    test('reports a payload whose parts are the wrong size as damaged, not as a wrong passphrase', async () => {
      const envelope = await buildSyncEnvelope({
        sections,
        updatedByDeviceId: 'device-a',
        encrypt: true,
        passphrase: 'strong-passphrase',
      });
      for (const field of ['salt', 'iv', 'authTag']) {
        const tampered = JSON.parse(JSON.stringify(envelope));
        tampered.payload[field] = 'AAAA';
        const error = await decodeEnvelopeSections(tampered, 'strong-passphrase').catch((e) => e);
        expect(isSyncFileDamagedError(error)).toBe(true);
      }
      const wrong = await decodeEnvelopeSections(envelope, 'another passphrase').catch((e) => e);
      expect(isSyncFileDamagedError(wrong)).toBe(false);
    });

    test('reports cut-off ciphertext as damaged, even when every part still has a valid size', async () => {
      const envelope = await buildSyncEnvelope({
        sections,
        updatedByDeviceId: 'device-a',
        encrypt: true,
        passphrase: 'strong-passphrase',
      });
      const ciphertext = Buffer.from(envelope.payload.ciphertext, 'base64');
      const cut = (payload) => {
        const tampered = JSON.parse(JSON.stringify(envelope));
        Object.assign(tampered.payload, payload);
        return tampered;
      };
      const tamperedFiles = [
        // Whole bytes missing from the end, written back as valid base64.
        cut({ ciphertext: ciphertext.subarray(0, ciphertext.length - 7).toString('base64') }),
        // Cut off in the middle of a base64 character group.
        cut({ ciphertext: envelope.payload.ciphertext.slice(0, -3) }),
        // Too short to hold any payload.
        cut({ ciphertext: ciphertext.subarray(0, 8).toString('base64') }),
      ];
      for (const tampered of tamperedFiles) {
        const error = await decodeEnvelopeSections(tampered, 'strong-passphrase').catch((e) => e);
        expect(isSyncFileDamagedError(error)).toBe(true);
      }
      // The same cut file with the wrong passphrase still says so.
      const wrong = await decodeEnvelopeSections(tamperedFiles[0], 'another passphrase').catch(
        (e) => e
      );
      expect(isSyncFileDamagedError(wrong)).toBe(false);
      expect(wrong.message).toContain('passphrase does not match');
    });

    test('derives the key with the scrypt cost a file names, within bounds', async () => {
      const envelope = await buildSyncEnvelope({
        sections,
        updatedByDeviceId: 'device-a',
        encrypt: true,
        passphrase: 'strong-passphrase',
      });
      // Today's files name no cost and are read with the defaults, named or not.
      expect(envelope.payload.kdfParams).toBeUndefined();
      const named = JSON.parse(JSON.stringify(envelope));
      named.payload.kdfParams = { N: 16384, r: 8, p: 1 };
      expect((await decodeEnvelopeSections(named, 'strong-passphrase')).sections).toEqual(sections);

      // A file a later version encrypted at a higher cost.
      const crypto = require('crypto');
      const salt = crypto.randomBytes(16);
      const iv = crypto.randomBytes(12);
      const key = crypto.scryptSync('strong-passphrase', salt, 32, {
        N: 32768,
        r: 8,
        p: 1,
        maxmem: 64 * 1024 * 1024,
      });
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([
        cipher.update(JSON.stringify({ sections }), 'utf8'),
        cipher.final(),
      ]);
      const costlier = JSON.parse(JSON.stringify(envelope));
      Object.assign(costlier.payload, {
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        authTag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        kdfParams: { N: 32768, r: 8, p: 1 },
      });
      expect((await decodeEnvelopeSections(costlier, 'strong-passphrase')).sections).toEqual(
        sections
      );

      // A cost this device should not spend, or that is not a cost at all, is refused unread.
      for (const kdfParams of [
        { N: 2 ** 21, r: 8, p: 1 },
        { N: 20000, r: 8, p: 1 },
        { N: 2 ** 20, r: 16, p: 1 },
        { N: 16384, r: 8, p: 64 },
        'fast',
      ]) {
        const unsafe = JSON.parse(JSON.stringify(envelope));
        unsafe.payload.kdfParams = kdfParams;
        const error = await decodeEnvelopeSections(unsafe, 'strong-passphrase').catch((e) => e);
        expect(error.message).toBe('Unsupported encrypted payload format');
        expect(isSyncFileDamagedError(error)).toBe(false);
      }
    });

    test('converts version 2 files to sections in their scope, dropping machine-local fields', async () => {
      const legacy = {
        schemaVersion: 2,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'legacy-device',
        syncScope: LAYOUT_ONLY,
        payload: {
          favoriteEntities: ['light.a'],
          activeTabId: 'tab',
          desktopPins: { 'light.a': { x: 1, y: 2 } },
          ui: { theme: 'dark' },
        },
      };
      const decoded = await decodeEnvelopeSections(parseSyncEnvelope(JSON.stringify(legacy)));
      expect(decoded.legacy).toBe(true);
      expect(decoded.sections).toEqual({
        quickAccessLayout: {
          updatedAt: '2026-02-23T08:00:00.000Z',
          updatedByDeviceId: 'legacy-device',
          data: { favoriteEntities: ['light.a'] },
        },
      });
    });

    test('converts version 1 files using every section', async () => {
      const decoded = await decodeEnvelopeSections({
        schemaVersion: 1,
        updatedAt: '2026-02-23T08:00:00.000Z',
        updatedByDeviceId: 'legacy-device',
        payload: { alwaysOnTop: true, ui: { theme: 'dark', scale: 2 } },
      });
      expect(Object.keys(decoded.sections)).toEqual(['visualPersonalization']);
      expect(decoded.sections.visualPersonalization.data).toEqual({
        alwaysOnTop: true,
        ui: { theme: 'dark' },
      });
    });
  });

  test('normalizes scope defaults', () => {
    expect(normalizeSyncScope(undefined)).toEqual(getDefaultSyncScope());
    expect(normalizeSyncScope({ preset: 'custom' })).toEqual({
      preset: 'custom',
      sections: {
        quickAccessLayout: false,
        visualPersonalization: false,
        automationAlerts: false,
        connectionMediaPreferences: false,
      },
    });
  });

  test('compares timestamps, treating invalid ones as oldest', () => {
    expect(compareIsoTimestamps('2026-02-23T10:00:00.000Z', '2026-02-23T09:00:00.000Z')).toBe(1);
    expect(compareIsoTimestamps('2026-02-23T09:00:00.000Z', '2026-02-23T10:00:00.000Z')).toBe(-1);
    expect(compareIsoTimestamps(null, '')).toBe(0);
    expect(compareIsoTimestamps('invalid', '2026-02-23T10:00:00.000Z')).toBe(-1);
  });
});
