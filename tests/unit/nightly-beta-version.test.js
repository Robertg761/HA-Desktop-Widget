const {
  hasMeaningfulChanges,
  isReleaseVersionSyncCommit,
  parseCoreVersion,
  resolveNightlyBeta,
} = require('../../scripts/resolve-nightly-beta.cjs');

describe('nightly beta version resolution', () => {
  test('uses the configured minor target while it is newer than the next patch', () => {
    expect(
      resolveNightlyBeta({
        configuredTarget: '3.7.0',
        latestStableTag: 'v3.6.0',
        tags: ['v3.7.0-beta.1', 'v3.7.0-beta.3', 'v3.6.1-beta.8'],
      })
    ).toEqual({
      latestStableTag: 'v3.6.0',
      stableTagExists: false,
      targetVersion: '3.7.0',
      nextBetaNumber: 4,
      nextTag: 'v3.7.0-beta.4',
    });
  });

  test('says when the stable tag of the target exists before its release is published', () => {
    const tags = ['v4.2.1', 'v4.2.2-beta.8', 'v4.2.2-beta.9', 'v4.2.2'];
    expect(
      resolveNightlyBeta({ configuredTarget: '4.2.0', latestStableTag: 'v4.2.1', tags })
    ).toMatchObject({ targetVersion: '4.2.2', stableTagExists: true });
    // Once that release is published, the target moves on and nothing is in the way.
    expect(
      resolveNightlyBeta({ configuredTarget: '4.2.0', latestStableTag: 'v4.2.2', tags })
    ).toMatchObject({ targetVersion: '4.2.3', stableTagExists: false, nextTag: 'v4.2.3-beta.1' });
    // A stable tag that never got a release is left behind by raising the target.
    expect(
      resolveNightlyBeta({ configuredTarget: '4.2.3', latestStableTag: 'v4.2.1', tags })
    ).toMatchObject({ targetVersion: '4.2.3', stableTagExists: false, nextTag: 'v4.2.3-beta.1' });
  });

  test('automatically advances to the next patch after the target becomes stable', () => {
    expect(
      resolveNightlyBeta({
        configuredTarget: '3.7.0',
        latestStableTag: 'v3.7.0',
        tags: [],
      })
    ).toMatchObject({
      targetVersion: '3.7.1',
      nextBetaNumber: 1,
      nextTag: 'v3.7.1-beta.1',
    });
  });

  test('switches to a manually selected future minor series', () => {
    expect(
      resolveNightlyBeta({
        configuredTarget: '3.8.0',
        latestStableTag: 'v3.7.0',
        tags: ['v3.7.1-beta.7'],
      })
    ).toMatchObject({
      targetVersion: '3.8.0',
      nextBetaNumber: 1,
      nextTag: 'v3.8.0-beta.1',
    });
  });

  test('rejects prerelease values in the configured target', () => {
    expect(() => parseCoreVersion('3.8.0-beta.1', 'Configured beta target')).toThrow(
      'Configured beta target must use X.Y.Z format'
    );
  });
});

describe('nightly beta change detection', () => {
  test('recognizes the release workflow package-only version sync', () => {
    expect(
      isReleaseVersionSyncCommit('chore: bump version to 3.7.0', [
        'package-lock.json',
        'package.json',
      ])
    ).toBe(true);
    expect(
      isReleaseVersionSyncCommit('chore: bump version to 3.7.0', ['package.json', 'src/ui.js'])
    ).toBe(false);
  });

  test("recognizes the release workflow's record of a promoted beta", () => {
    const files = [
      'CHANGELOG.md',
      'package-lock.json',
      'package.json',
      'tests/fixtures/locale-pack-released-keys.json',
    ];
    expect(isReleaseVersionSyncCommit('chore: release 4.2.1', files)).toBe(true);
    expect(isReleaseVersionSyncCommit('chore: release 4.2.1', [...files, 'src/ui.js'])).toBe(false);
    expect(isReleaseVersionSyncCommit('chore: bump version to 4.2.1', files)).toBe(false);
  });

  // The same commit refreshes what the website shows of the release. A nightly beta cut for that
  // alone would carry nothing new.
  test('recognizes a release record that also refreshed the website', () => {
    const website = ['website/download.html', 'website/downloads.json'];
    expect(
      isReleaseVersionSyncCommit('chore: bump version to 4.3.0', [
        'package-lock.json',
        'package.json',
        ...website,
      ])
    ).toBe(true);
    expect(
      isReleaseVersionSyncCommit('chore: release 4.3.0', [
        'CHANGELOG.md',
        'package.json',
        ...website,
      ])
    ).toBe(true);
    // Tag Release has the version on main already, which leaves only the website's files.
    expect(isReleaseVersionSyncCommit('chore: website files for 4.3.0', website)).toBe(true);
    expect(
      isReleaseVersionSyncCommit('chore: website files for 4.3.0', ['website/downloads.json'])
    ).toBe(true);
    expect(
      isReleaseVersionSyncCommit('chore: website files for 4.3.0', [...website, 'package.json'])
    ).toBe(false);
    expect(
      isReleaseVersionSyncCommit('chore: website files for 4.3.0', [...website, 'website/site.js'])
    ).toBe(false);
    expect(isReleaseVersionSyncCommit('docs: tidy the download page', website)).toBe(false);
  });

  test('ignores only package-only release sync commits since the baseline', () => {
    const calls = new Map([
      ['rev-list --reverse v3.7.0..HEAD', 'sync-sha\n'],
      ['show -s --format=%s sync-sha', 'chore: bump version to 3.7.0\n'],
      ['diff-tree --no-commit-id --name-only -r sync-sha', 'package.json\npackage-lock.json\n'],
    ]);
    const git = (_command, args) => calls.get(args.join(' '));

    expect(hasMeaningfulChanges('v3.7.0', 'HEAD', git)).toBe(false);
  });

  test('ignores the release record when it arrives as a pull request', () => {
    const promoted = [
      'package.json',
      'package-lock.json',
      'CHANGELOG.md',
      'tests/fixtures/locale-pack-released-keys.json',
      'website/download.html',
    ];
    // Squashed: GitHub adds the pull request's number to the subject.
    expect(isReleaseVersionSyncCommit('chore: release 4.2.2 (#375)', promoted)).toBe(true);
    expect(
      isReleaseVersionSyncCommit('chore: website files for 4.2.2 (#375)', ['website/download.html'])
    ).toBe(true);
    expect(isReleaseVersionSyncCommit('chore: release 4.2.2 (#375)', ['src/ui.js'])).toBe(false);

    // Merged with a merge commit: the commit it brings in is the record, and the merge itself
    // changes nothing.
    const calls = new Map([
      ['rev-list --reverse v4.2.2..HEAD', 'record-sha\nmerge-sha\n'],
      ['show -s --format=%s record-sha', 'chore: release 4.2.2\n'],
      ['diff-tree --no-commit-id --name-only -r record-sha', `${promoted.join('\n')}\n`],
      ['show -s --format=%s merge-sha', 'Merge pull request #375 from release-record/4.2.2\n'],
      ['diff-tree --no-commit-id --name-only -r merge-sha', ''],
      ['show -s --format=%P merge-sha', 'parent-one parent-two\n'],
    ]);
    const git = (_command, args) => calls.get(args.join(' '));
    expect(hasMeaningfulChanges('v4.2.2', 'HEAD', git)).toBe(false);
  });

  test('detects any normal commit after the baseline', () => {
    const calls = new Map([
      ['rev-list --reverse v3.7.0..HEAD', 'feature-sha\n'],
      ['show -s --format=%s feature-sha', 'Fix: improve widget refresh\n'],
      ['diff-tree --no-commit-id --name-only -r feature-sha', 'src/ui.js\n'],
    ]);
    const git = (_command, args) => calls.get(args.join(' '));

    expect(hasMeaningfulChanges('v3.7.0', 'HEAD', git)).toBe(true);
  });
});
