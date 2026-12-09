/** @jest-environment node */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  LINK_KINDS,
  fetchLatestRelease,
  filesForLinks,
  main,
  writeDownloadLinks,
  writtenDownloadLinks,
} = require('../../scripts/write-download-links.cjs');
const { expectedReleaseFiles } = require('../../scripts/check-release-files.cjs');

const root = path.resolve(__dirname, '../..');
const page = fs.readFileSync(path.join(root, 'website/download.html'), 'utf8');
const REPO = 'Robertg761/HA-Desktop-Widget';
const MB = 1048576;

const url = (tag, name) => `https://github.com/${REPO}/releases/download/${tag}/${name}`;
/** A release as fetchLatestRelease gives one, with the given files. */
const releaseOf = (version, names, size = 110 * MB) => ({
  tag: `v${version}`,
  assets: names.map((name) => ({ name, size, url: url(`v${version}`, name) })),
});
/** Every file the release workflow publishes for a version. */
const fullRelease = (version, size) =>
  releaseOf(version, [...expectedReleaseFiles(version), 'SHA256SUMS', 'SHA256SUMS.sig'], size);
/** The files of 4.2.1: no .rpm, nothing for ARM. */
const olderRelease = (version = '4.2.1') =>
  releaseOf(version, [
    `HA-Desktop-Widget-${version}-win-x64-Setup.exe`,
    `HA-Desktop-Widget-${version}-win-x64-Setup.exe.blockmap`,
    `HA-Desktop-Widget-${version}-win-x64-Portable.exe`,
    `HA-Desktop-Widget-${version}-universal.dmg`,
    `HA-Desktop-Widget-${version}-universal-mac.zip`,
    `HA-Desktop-Widget-${version}-linux-amd64.deb`,
    `HA-Desktop-Widget-${version}-linux-x86_64.AppImage`,
    'latest.yml',
  ]);

/** Each download link of a page: [its name, whether it is out of sight, its address, its size]. */
const links = (html) =>
  [
    ...html.matchAll(
      /<a data-asset="([^"]+)"([^>]*)>[^<]*<span class="dl-size" data-size( hidden)?>([^<]*)</g
    ),
  ].map(([, key, attributes, sizeHidden, size]) => [
    key,
    / hidden/.test(attributes),
    attributes.match(/href="([^"]*)"/)[1],
    sizeHidden ? null : size,
  ]);
const armRow = (html) => html.match(/<li data-os="linux-arm"[^>]*>/)[0];
const LATEST = `https://github.com/${REPO}/releases/latest`;

describe('writing a release’s files into the download page', () => {
  it('gives every link the address and size of its file', () => {
    const release = fullRelease('4.3.0', 117789059);
    const written = writeDownloadLinks(page, release);
    const file = (suffix) => url('v4.3.0', `HA-Desktop-Widget-4.3.0-${suffix}`);
    expect(links(written)).toEqual([
      ['win-setup', false, file('win-x64-Setup.exe'), '112 MB'],
      ['win-portable', false, file('win-x64-Portable.exe'), '112 MB'],
      ['win-arm64-setup', false, file('win-arm64-Setup.exe'), '112 MB'],
      ['mac-dmg', false, file('universal.dmg'), '112 MB'],
      ['mac-zip', false, file('universal-mac.zip'), '112 MB'],
      ['linux-deb', false, file('linux-amd64.deb'), '112 MB'],
      ['linux-appimage', false, file('linux-x86_64.AppImage'), '112 MB'],
      ['linux-rpm', false, file('linux-x86_64.rpm'), '112 MB'],
      ['linux-arm64-deb', false, file('linux-arm64.deb'), '112 MB'],
      ['linux-arm64-appimage', false, file('linux-arm64.AppImage'), '112 MB'],
      ['linux-arm64-rpm', false, file('linux-aarch64.rpm'), '112 MB'],
    ]);
    expect(armRow(written)).toBe('<li data-os="linux-arm" data-asset-when-released>');
  });

  it('keeps what a release does not have out of sight, on GitHub’s page of the latest release', () => {
    const written = writeDownloadLinks(page, olderRelease());
    const byKey = Object.fromEntries(links(written).map(([key, ...rest]) => [key, rest]));
    expect(byKey['win-setup']).toEqual([
      false,
      url('v4.2.1', 'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe'),
      '110 MB',
    ]);
    // Links of their own that wait for a release to have their file.
    expect(byKey['win-arm64-setup']).toEqual([true, LATEST, null]);
    expect(byKey['linux-rpm']).toEqual([true, LATEST, null]);
    // The Linux on ARM row waits as a whole; its links are not hidden one by one.
    expect(armRow(written)).toBe('<li data-os="linux-arm" data-asset-when-released hidden>');
    for (const key of ['linux-arm64-deb', 'linux-arm64-appimage', 'linux-arm64-rpm']) {
      expect(byKey[key]).toEqual([false, LATEST, null]);
    }
  });

  it('shows the Linux on ARM row for a release that has any of its files', () => {
    const release = olderRelease('4.3.0');
    release.assets.push({
      name: 'HA-Desktop-Widget-4.3.0-linux-arm64.deb',
      size: 95 * MB,
      url: url('v4.3.0', 'HA-Desktop-Widget-4.3.0-linux-arm64.deb'),
    });
    const written = writeDownloadLinks(page, release);
    expect(armRow(written)).toBe('<li data-os="linux-arm" data-asset-when-released>');
    const byKey = Object.fromEntries(links(written).map(([key, ...rest]) => [key, rest]));
    expect(byKey['linux-arm64-deb'][2]).toBe('95 MB');
    expect(byKey['linux-arm64-rpm']).toEqual([false, LATEST, null]);
  });

  it('changes nothing but the links, and nothing at all the second time', () => {
    const written = writeDownloadLinks(page, fullRelease('4.3.0'));
    expect(writeDownloadLinks(written, fullRelease('4.3.0'))).toBe(written);
    const outside = (html) =>
      html
        .replace(/<a data-asset="[^>]*>[\s\S]*?<\/a>/g, '<a>')
        .replace(/<li data-os="linux-arm"[^>]*>/, '<li>');
    expect(outside(written)).toBe(outside(page));
  });

  it('goes back to an older release’s files as cleanly as forward to a newer one’s', () => {
    const newer = writeDownloadLinks(page, fullRelease('4.3.0'));
    const older = writeDownloadLinks(page, olderRelease());
    expect(writeDownloadLinks(newer, olderRelease())).toBe(older);
    expect(writeDownloadLinks(older, fullRelease('4.3.0'))).toBe(newer);
  });

  it('leaves out the size of a file GitHub gives none for', () => {
    const written = writeDownloadLinks(page, fullRelease('4.3.0', 0));
    expect(links(written).every(([, , href, size]) => href !== LATEST && size === null)).toBe(true);
  });

  it('has a link for every file a person downloads, and the page a link for each of those', () => {
    const { describeReleaseFile } = require('../../scripts/release-file-table.cjs');
    const downloads = expectedReleaseFiles('4.3.0')
      .map((name) => describeReleaseFile(name))
      .filter((kind) => kind.computer)
      .map((kind) => kind.kind);
    // The Arch package is built from PKGBUILD, which the page does not offer as a download.
    expect(Object.values(LINK_KINDS).sort()).toEqual(
      downloads.filter((kind) => kind !== 'arch-pkgbuild').sort()
    );
    expect(
      links(page)
        .map(([key]) => key)
        .sort()
    ).toEqual(Object.keys(LINK_KINDS).sort());
  });

  it.each([
    [
      'a beta',
      { ...fullRelease('4.3.0'), tag: 'v4.3.0-beta.2' },
      'Not the tag of a stable release',
    ],
    ['nothing', null, 'Not the tag of a stable release'],
    [
      'two installers',
      releaseOf('4.3.0', [
        'HA-Desktop-Widget-4.3.0-win-x64-Setup.exe',
        'HA-Desktop-Widget-4.3.1-win-x64-Setup.exe',
      ]),
      'v4.3.0 has 2 files for one link',
    ],
    [
      'a file of another repository',
      {
        tag: 'v4.3.0',
        assets: [
          {
            name: 'HA-Desktop-Widget-4.3.0-win-x64-Setup.exe',
            size: MB,
            url: 'https://github.com/someone/else/releases/download/v4.3.0/HA-Desktop-Widget-4.3.0-win-x64-Setup.exe',
          },
        ],
      },
      'Not the address of HA-Desktop-Widget-4.3.0-win-x64-Setup.exe in v4.3.0',
    ],
    // Published by hand before its files are uploaded: writing it would take every link away.
    ['a release with none of the page’s files', releaseOf('4.3.0', []), 'v4.3.0 has none of'],
    [
      'only files that are not for download',
      releaseOf('4.3.0', ['latest.yml', 'SHA256SUMS']),
      'v4.3.0 has none of the page',
    ],
  ])('refuses %s for a release', (_, release, reason) => {
    expect(() => writeDownloadLinks(page, release)).toThrow(reason);
    expect(() => filesForLinks(release)).toThrow(reason);
  });

  it.each([
    [
      'a link of a kind it does not know',
      (html) => html.replace('data-asset="mac-zip"', 'data-asset="mac-pkg"'),
      'a download link of a kind unknown here: mac-pkg',
    ],
    [
      'a link written another way',
      (html) =>
        html.replace('<a data-asset="mac-zip" href=', '<a data-asset="mac-zip" class="x" href='),
      'The mac-zip link is not written as expected',
    ],
    [
      'a link with no place for its size',
      (html) => html.replace(/(<a data-asset="mac-zip"[^>]*>\.zip)<span[^>]*>[^<]*<\/span>/, '$1'),
      'The mac-zip link has no place for its size',
    ],
    [
      'a missing link',
      (html) => html.replace(/<a data-asset="mac-zip"[\s\S]*?<\/a>/, ''),
      'The page has no link for: mac-zip',
    ],
    ['no links at all', () => '<main></main>', 'The page has no download links.'],
    // Written so that the link is not found at all: it would keep an earlier release's address,
    // which website/site.js reads all the same.
    [
      'a second link whose tag starts another way',
      (html) =>
        html.replace(
          '</ul>',
          `<a class="btn" data-asset="win-setup" href="${url('v4.2.1', 'old-Setup.exe')}">x</a></ul>`
        ),
      'The page has 12 download links and 3 marks of one that waits for a release; 11 and 3 are written the way this script reads them.',
    ],
    [
      'a link in single quotes',
      (html) => html.replace('</ul>', "<a data-asset='win-setup' href='#'>x</a></ul>"),
      'The page has 12 download links',
    ],
    [
      'a waiting row written another way',
      (html) =>
        html.replace(
          '<li data-os="linux-arm" data-asset-when-released',
          '<li data-asset-when-released data-os="linux-arm"'
        ),
      'The page has 11 download links and 3 marks of one that waits for a release; 11 and 2 are written',
    ],
  ])('refuses a page with %s', (_, change, reason) => {
    expect(() => writeDownloadLinks(change(page), fullRelease('4.3.0'))).toThrow(reason);
  });

  // The name goes into every link of the page.
  it.each(['a/b" onclick="x', 'no-slash', 'a/b/c', ''])(
    'refuses %j for the name of the repository',
    (repo) => {
      const reason = `Not the name of a repository: ${repo}`;
      expect(() => writeDownloadLinks(page, fullRelease('4.3.0'), repo)).toThrow(reason);
      expect(() => writtenDownloadLinks(page, repo)).toThrow(reason);
    }
  );
});

describe('reading the links a page has', () => {
  it('names the release and each file the links lead to', () => {
    const written = writeDownloadLinks(page, olderRelease());
    const read = writtenDownloadLinks(written);
    expect(read.tag).toBe('v4.2.1');
    expect(read.links.map((link) => [link.key, link.name])).toEqual([
      ['win-setup', 'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe'],
      ['win-portable', 'HA-Desktop-Widget-4.2.1-win-x64-Portable.exe'],
      ['mac-dmg', 'HA-Desktop-Widget-4.2.1-universal.dmg'],
      ['mac-zip', 'HA-Desktop-Widget-4.2.1-universal-mac.zip'],
      ['linux-deb', 'HA-Desktop-Widget-4.2.1-linux-amd64.deb'],
      ['linux-appimage', 'HA-Desktop-Widget-4.2.1-linux-x86_64.AppImage'],
    ]);
    expect(read.links[0].url).toBe(url('v4.2.1', 'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe'));
  });

  it('finds none in a page whose links all lead to the release page', () => {
    const bare = page.replace(
      /href="https:\/\/github\.com\/[^"]*\/releases\/download\/[^"]*"/g,
      `href="${LATEST}"`
    );
    expect(writtenDownloadLinks(bare)).toEqual({ tag: null, links: [] });
  });

  it('refuses links of two releases on one page', () => {
    const written = writeDownloadLinks(page, olderRelease());
    const mixed = written.replace(
      'download/v4.2.1/HA-Desktop-Widget-4.2.1-universal.dmg',
      'download/v4.2.0/HA-Desktop-Widget-4.2.0-universal.dmg'
    );
    expect(() => writtenDownloadLinks(mixed)).toThrow(
      'The page’s download links are of more than one release: v4.2.1, v4.2.0'.replace('’', "'")
    );
  });
});

describe('the download page as shipped', () => {
  const read = writtenDownloadLinks(page);

  it('carries the files of one stable release', () => {
    expect(read.tag).toMatch(/^v\d+\.\d+\.\d+$/);
    // The installer, the .dmg, the .deb and the AppImage at the least.
    expect(read.links.map((link) => link.key)).toEqual(
      expect.arrayContaining(['win-setup', 'mac-dmg', 'linux-deb', 'linux-appimage'])
    );
    for (const link of read.links) {
      expect(link.name).toContain(`-${read.tag.slice(1)}-`);
    }
  });

  it('is what this script makes of it: a release made of its own links changes nothing', () => {
    const sizes = Object.fromEntries(links(page).map(([key, , , size]) => [key, size]));
    const release = {
      tag: read.tag,
      assets: read.links.map((link) => ({
        name: link.name,
        url: link.url,
        size: sizes[link.key] ? Number(sizes[link.key].replace(' MB', '')) * MB : 0,
      })),
    };
    expect(writeDownloadLinks(page, release)).toBe(page);
  });
});

describe('the latest release from GitHub', () => {
  const answering = (status, body) => {
    const requests = [];
    const fetchImpl = async (address, options) => {
      requests.push({ address, options });
      return { ok: status === 200, status, json: async () => body };
    };
    return { fetchImpl, requests };
  };
  const github = (version, extra = {}) => ({
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    assets: olderRelease(version).assets.map(({ name, size, url: address }) => ({
      name,
      size,
      browser_download_url: address,
      download_count: 7,
    })),
    ...extra,
  });

  it('is asked for by name, with the token when there is one', async () => {
    const { fetchImpl, requests } = answering(200, github('4.2.1'));
    const release = await fetchLatestRelease({ fetchImpl, token: 'abc' });
    expect(release).toEqual(olderRelease('4.2.1'));
    expect(requests[0].address).toBe(`https://api.github.com/repos/${REPO}/releases/latest`);
    expect(requests[0].options.headers.Authorization).toBe('Bearer abc');
    const anonymous = answering(200, github('4.2.1'));
    await fetchLatestRelease({ fetchImpl: anonymous.fetchImpl });
    expect(anonymous.requests[0].options.headers.Authorization).toBeUndefined();
  });

  it.each([
    ['an error', 403, {}, 'GitHub answered 403'],
    ['a server error', 500, {}, /GitHub answered 500 for \S+$/],
    ['a beta', 200, github('4.3.0', { prerelease: true }), 'not a published stable release'],
    ['a draft', 200, github('4.3.0', { draft: true }), 'not a published stable release'],
    ['no list of files', 200, { tag_name: 'v4.3.0' }, 'not a published stable release'],
  ])('is not taken from %s', async (_, status, body, reason) => {
    await expect(
      fetchLatestRelease({ fetchImpl: answering(status, body).fetchImpl })
    ).rejects.toThrow(reason);
  });

  it('is given a time to answer in, and a refusal without a token says what lifts the limit', async () => {
    const { fetchImpl, requests } = answering(403, {});
    await expect(fetchLatestRelease({ fetchImpl })).rejects.toThrow(
      /GitHub answered 403 for \S+ \(set GH_TOKEN for a higher limit\)$/
    );
    expect(requests[0].options.signal).toBeInstanceOf(AbortSignal);
    await expect(fetchLatestRelease({ fetchImpl, token: 'abc' })).rejects.toThrow(
      /GitHub answered 403 for \S+$/
    );
    await expect(fetchLatestRelease({ fetchImpl, repo: 'a/b?x' })).rejects.toThrow(
      'Not the name of a repository'
    );
    expect(requests).toHaveLength(2);
  });

  // The release workflow names the release it has just published. GitHub's latest may be another:
  // a draft that was filled in is not published, and a new release takes a moment to be the latest.
  describe('when the caller names the release it means', () => {
    let dir;
    let target;
    let log;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-links-'));
      target = path.join(dir, 'download.html');
      fs.writeFileSync(target, page);
      log = jest.spyOn(console, 'log').mockImplementation(() => {});
    });
    afterEach(() => {
      log.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    /** Answers with each release in turn, the last one from then on. */
    const answeringInTurn = (...versions) => {
      let asked = 0;
      const fetchImpl = async () => {
        const version = versions[Math.min(asked, versions.length - 1)];
        asked += 1;
        return { ok: true, status: 200, json: async () => github(version) };
      };
      return { fetchImpl, asked: () => asked };
    };

    it('writes that release when it is the latest', async () => {
      const waits = [];
      const { fetchImpl, asked } = answeringInTurn('4.9.0');
      await main([target, 'v4.9.0'], {}, fetchImpl, async (ms) => waits.push(ms));
      expect(writtenDownloadLinks(fs.readFileSync(target, 'utf8')).tag).toBe('v4.9.0');
      expect([asked(), waits]).toEqual([1, []]);
    });

    it('asks again while GitHub still names the release before', async () => {
      const waits = [];
      const { fetchImpl, asked } = answeringInTurn('4.8.0', '4.8.0', '4.9.0');
      await main([target, 'v4.9.0'], {}, fetchImpl, async (ms) => waits.push(ms));
      expect(writtenDownloadLinks(fs.readFileSync(target, 'utf8')).tag).toBe('v4.9.0');
      expect([asked(), waits]).toEqual([3, [10000, 10000]]);
    });

    it('writes nothing, and fails, when the latest stays another release', async () => {
      const { fetchImpl, asked } = answeringInTurn('4.8.0');
      await expect(main([target, 'v4.9.0'], {}, fetchImpl, async () => {})).rejects.toThrow(
        "GitHub's latest release is v4.8.0, not v4.9.0."
      );
      expect(asked()).toBe(4);
      expect(fs.readFileSync(target, 'utf8')).toBe(page);
    });
  });

  it('is written into the page, which is left alone when GitHub cannot be read', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-links-'));
    const target = path.join(dir, 'download.html');
    fs.writeFileSync(target, page);
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await main([target], {}, answering(200, github('4.9.0')).fetchImpl);
      const written = fs.readFileSync(target, 'utf8');
      expect(writtenDownloadLinks(written).tag).toBe('v4.9.0');
      expect(log).toHaveBeenLastCalledWith(`6 download links of v4.9.0 written to ${target}`);

      // A second run has nothing to do, and says so.
      await main([target], {}, answering(200, github('4.9.0')).fetchImpl);
      expect(fs.readFileSync(target, 'utf8')).toBe(written);
      expect(log).toHaveBeenLastCalledWith(`${target} already has the 6 download links of v4.9.0.`);

      await expect(main([target], {}, answering(403, {}).fetchImpl)).rejects.toThrow(
        'GitHub answered 403'
      );
      await expect(
        main([target], {}, answering(200, github('5.0.0', { prerelease: true })).fetchImpl)
      ).rejects.toThrow('not a published stable release');
      expect(fs.readFileSync(target, 'utf8')).toBe(written);

      // In a fork, Actions names the fork, and the links lead to its own files.
      const fork = answering(200, {
        ...github('4.9.0'),
        assets: github('4.9.0').assets.map((asset) => ({
          ...asset,
          browser_download_url: asset.browser_download_url.replace(REPO, 'someone/fork'),
        })),
      });
      fs.writeFileSync(target, page.replaceAll(REPO, 'someone/fork'));
      await main([target], { GITHUB_REPOSITORY: 'someone/fork', GH_TOKEN: 't' }, fork.fetchImpl);
      expect(fork.requests[0].address).toBe(
        'https://api.github.com/repos/someone/fork/releases/latest'
      );
      expect(fork.requests[0].options.headers.Authorization).toBe('Bearer t');
      expect(writtenDownloadLinks(fs.readFileSync(target, 'utf8'), 'someone/fork').tag).toBe(
        'v4.9.0'
      );
    } finally {
      log.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('where the links get written', () => {
  const release = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  const syncVersion = release.split('\n  sync-version:')[1];

  it('the release workflow writes them in the commit that records a stable release', () => {
    const write = syncVersion.indexOf(
      'node scripts/write-download-links.cjs website/download.html "$RELEASE_TAG"'
    );
    const add = syncVersion.search(/git add [^\n]*\\\n[^\n]*\\\n\s+website\/download\.html\n/);
    expect(write).toBeGreaterThan(-1);
    expect(add).toBeGreaterThan(write);
    expect(syncVersion).toContain('GH_TOKEN: ${{ github.token }}');
    // A beta is not what the page offers, and a rehearsal publishes nothing.
    expect(syncVersion).toContain("needs.validate.outputs.release_prerelease != 'true'");
    expect(syncVersion).toContain("needs.validate.outputs.rehearsal != 'true'");
  });

  // Tag Release needs the version on main before it tags, so on that path the job finds nothing
  // of the version to record. It used to stop there, before the page was written.
  it('also for a release whose version main already has', () => {
    const write = syncVersion.indexOf('node scripts/write-download-links.cjs');
    const count = syncVersion.indexOf('node scripts/count-downloads.cjs');
    const stops = [...syncVersion.matchAll(/nothing to commit\."\n\s+exit 0\n/g)];
    expect(stops).toHaveLength(1);
    expect(count).toBeGreaterThan(-1);
    expect(stops[0].index).toBeGreaterThan(Math.max(write, count));
    // Before them, having nothing of the version to record only names the commit.
    expect(syncVersion).toMatch(
      /if git diff --quiet; then\n\s+subject="chore: website files for \$RELEASE_VERSION"\n\s+fi\n/
    );
    // The nightly beta passes over that commit, as it does the other two.
    const { isReleaseVersionSyncCommit } = require('../../scripts/resolve-nightly-beta.cjs');
    expect(
      isReleaseVersionSyncCommit('chore: website files for 4.3.0', [
        'website/download.html',
        'website/downloads.json',
      ])
    ).toBe(true);
  });

  it('a release still gets recorded when the links cannot be written, with the page as it was', () => {
    expect(syncVersion).toMatch(
      /if ! node scripts\/write-download-links\.cjs website\/download\.html "\$RELEASE_TAG"; then\n\s+echo "::warning::[^\n]+\n(\s+#[^\n]*\n)*\s+git checkout -- website\/download\.html\n\s+fi\n/
    );
  });
});
