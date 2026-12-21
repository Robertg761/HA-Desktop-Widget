/** @jest-environment node */
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  DOWNLOAD_PAGE,
  NOTES_HEADING,
  TABLE_END,
  TABLE_HEADING,
  describeReleaseFile,
  releaseFilesIn,
  releaseFilesOf,
  whichFileTable,
  withWhichFileTable,
} = require('../../scripts/release-file-table.cjs');
const { expectedReleaseFiles } = require('../../scripts/check-release-files.cjs');
const { supportsAutoUpdater } = require('../../src/platform.cjs');

const root = path.resolve(__dirname, '../..');
const script = path.join(root, 'scripts/release-file-table.cjs');
const MB = 1048576;

/** The files of a published release: what the build jobs made, plus the signed checksum list. */
const releaseFiles = (version) =>
  [...expectedReleaseFiles(version), 'SHA256SUMS', 'SHA256SUMS.sig'].map((name) => ({
    name,
    size: /\.(exe|dmg|zip|AppImage|deb|rpm|tar\.gz)$/.test(name) ? 112 * MB : 900,
  }));

const where = { repository: 'Robertg761/HA-Desktop-Widget', tag: 'v4.3.0' };
const link = (name) =>
  `[${name}](https://github.com/Robertg761/HA-Desktop-Widget/releases/download/v4.3.0/${name})`;

/** The rows of the table as [your computer, file] pairs. */
const rows = (table) =>
  table
    .split('\n')
    .filter((line) => line.startsWith('| '))
    .slice(2)
    .map((line) =>
      line
        .slice(2, -2)
        .split(' | ')
        .map((cell) => cell.trim())
    );

describe('the ‘Which file?’ table of a release', () => {
  const table = whichFileTable(releaseFiles('4.3.0'), where);

  it('starts with its heading and a two-column table', () => {
    expect(table.split('\n').slice(0, 4)).toEqual([
      '## Which file?',
      '',
      '| Your computer | File |',
      '| --- | --- |',
    ]);
    expect(TABLE_HEADING).toBe('## Which file?');
  });

  it('has one row for every file a person downloads, the usual choice of each system first', () => {
    expect(rows(table)).toEqual([
      [
        'Windows 10 or 11',
        `${link('HA-Desktop-Widget-4.3.0-win-x64-Setup.exe')} (112 MB)<br>The installer. Updates itself.`,
      ],
      [
        'Windows 10 or 11, without installing',
        `${link('HA-Desktop-Widget-4.3.0-win-x64-Portable.exe')} (112 MB)<br>Portable: one file that runs where you put it.`,
      ],
      [
        'Windows on Arm (a Snapdragon PC, for one)',
        `${link('HA-Desktop-Widget-4.3.0-win-arm64-Setup.exe')} (112 MB)<br>The installer built for ARM processors. Updates itself.`,
      ],
      [
        'macOS 13 or later, Intel or Apple silicon',
        `${link('HA-Desktop-Widget-4.3.0-universal.dmg')} (112 MB)`,
      ],
      [
        'macOS 13 or later, as a zip',
        `${link('HA-Desktop-Widget-4.3.0-universal-mac.zip')} (112 MB)<br>The same app, zipped instead of in a disk image.`,
      ],
      [
        'Linux: Debian, Ubuntu, Mint',
        `${link('HA-Desktop-Widget-4.3.0-linux-amd64.deb')} (112 MB)`,
      ],
      ['Linux: Fedora, openSUSE', `${link('HA-Desktop-Widget-4.3.0-linux-x86_64.rpm')} (112 MB)`],
      [
        'Linux: any other, or without installing',
        `${link('HA-Desktop-Widget-4.3.0-linux-x86_64.AppImage')} (112 MB)<br>One file that runs on its own. Updates itself.`,
      ],
      [
        'Linux on ARM (arm64): Debian, Ubuntu',
        `${link('HA-Desktop-Widget-4.3.0-linux-arm64.deb')} (112 MB)`,
      ],
      [
        'Linux on ARM (arm64): Fedora, openSUSE',
        `${link('HA-Desktop-Widget-4.3.0-linux-aarch64.rpm')} (112 MB)`,
      ],
      [
        'Linux on ARM (arm64): any other',
        `${link('HA-Desktop-Widget-4.3.0-linux-arm64.AppImage')} (112 MB)<br>One file that runs on its own. Updates itself.`,
      ],
      [
        'Arch Linux, Omarchy (x86_64)',
        `${link('PKGBUILD')}<br>Save it in an empty folder and run \`makepkg -si\` there.`,
      ],
    ]);
  });

  it('says what the other files are for, and ends with a mark of where it ends', () => {
    const after = table.slice(table.lastIndexOf('|\n') + 2);
    expect(after).toBe(
      [
        '',
        'Not sure? The [download page](https://hadesktopwidget.com/download) picks the file of the latest stable release for your computer and shows how to install it.',
        '',
        'The other files:',
        '',
        '- `.blockmap` and `latest*.yml`: what the app’s updater reads.',
        '- `SHA256SUMS` and `SHA256SUMS.sig`: the SHA-256 hash of every file here, and the signature of that list. The app checks an update against them before it installs it. To check a download yourself, compare its SHA-256 hash with its line in `SHA256SUMS`.',
        '- `ha-desktop-widget-4.3.0-linux-x64.tar.gz`: what `PKGBUILD` builds the Arch package from.',
        '',
        '<!-- end of Which file? -->',
        '',
      ].join('\n')
    );
    expect(TABLE_END).toBe('<!-- end of Which file? -->');
    // The README sends people to that list to check what they downloaded.
    expect(fs.readFileSync(path.join(root, 'README.md'), 'utf8')).toMatch(/signed `SHA256SUMS`/);
  });

  it('says of each system what the app’s own settings say', () => {
    // The oldest macOS the app starts on.
    const builder = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
    expect(builder).toMatch(/^mac:\n(?: .*\n|\n)*? {2}minimumSystemVersion: '13\.0'\n/m);
    const computers = rows(table).map(([computer]) => computer);
    expect(computers.filter((computer) => computer.startsWith('macOS'))).toEqual([
      'macOS 13 or later, Intel or Apple silicon',
      'macOS 13 or later, as a zip',
    ]);

    // Which downloads update themselves: the Windows installers and the AppImage, and no other.
    expect(supportsAutoUpdater('win32', {})).toBe(true);
    expect(supportsAutoUpdater('darwin', {})).toBe(false);
    expect(supportsAutoUpdater('linux', {})).toBe(false);
    expect(supportsAutoUpdater('linux', { APPIMAGE: '/home/me/widget.AppImage' })).toBe(true);
    const updating = rows(table)
      .filter(([, file]) => file.includes('Updates itself.'))
      .map(([, file]) => file.match(/\[HA-Desktop-Widget-4\.3\.0-([^\]]+)\]/)[1]);
    expect(updating).toEqual([
      'win-x64-Setup.exe',
      'win-arm64-Setup.exe',
      'linux-x86_64.AppImage',
      'linux-arm64.AppImage',
    ]);
  });

  it('sends people to the page the website calls its download page', () => {
    const page = fs.readFileSync(path.join(root, 'website/download.html'), 'utf8');
    expect(page).toContain(`<link rel="canonical" href="${DOWNLOAD_PAGE}">`);
  });

  it('knows every file of a stable release and of a beta', () => {
    for (const version of ['4.3.0', '4.3.0-beta.2']) {
      for (const { name } of releaseFiles(version)) {
        expect([name, describeReleaseFile(name)?.kind]).toEqual([name, expect.any(String)]);
      }
      expect(whichFileTable(releaseFiles(version), { ...where, tag: `v${version}` })).not.toContain(
        'Also in this release'
      );
    }
  });

  it('leaves out what a release does not have', () => {
    // A beta has no Arch package.
    const beta = whichFileTable(releaseFiles('4.3.0-beta.2'), { ...where, tag: 'v4.3.0-beta.2' });
    expect(beta).not.toContain('PKGBUILD');
    expect(beta).not.toContain('Arch');
    expect(beta).not.toContain('tar.gz');
    expect(rows(beta)).toHaveLength(11);
    expect(beta).toContain(
      '(https://github.com/Robertg761/HA-Desktop-Widget/releases/download/v4.3.0-beta.2/HA-Desktop-Widget-4.3.0-beta.2-win-x64-Setup.exe)'
    );

    // The files of 4.2.1, from before the rpm, the ARM builds and the checks on the file set.
    const older = whichFileTable(
      [
        'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe',
        'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe.blockmap',
        'HA-Desktop-Widget-4.2.1-win-x64-Portable.exe',
        'latest.yml',
      ].map((name) => ({ name, size: 117789059 })),
      { ...where, tag: 'v4.2.1' }
    );
    expect(rows(older).map(([computer]) => computer)).toEqual([
      'Windows 10 or 11',
      'Windows 10 or 11, without installing',
    ]);
    expect(older).toContain('- `.blockmap` and `latest*.yml`: what the app’s updater reads.');
    expect(older).not.toContain('SHA256SUMS');
    expect(older).not.toContain('mac');
  });

  it('knows the files of the releases from before the universal macOS build', () => {
    const old = whichFileTable(
      [
        'HA-Desktop-Widget-3.6.0-arm64.dmg',
        'HA-Desktop-Widget-3.6.0-arm64-mac.zip',
        'HA-Desktop-Widget-3.6.0-win-x64-Setup.exe',
        'HA-Desktop-Widget-3.6.0-linux-x86_64.AppImage',
      ].map((name) => ({ name, size: 100 * MB })),
      { ...where, tag: 'v3.6.0' }
    );
    expect(rows(old).map(([computer]) => computer)).toEqual([
      'Windows 10 or 11',
      'macOS on Apple silicon (not Intel)',
      'macOS on Apple silicon (not Intel), as a zip',
      'Linux: any other, or without installing',
    ]);
    // Nothing else is in it, so there is no list of other files.
    expect(old).not.toContain('The other files');
    expect(old).not.toContain('Also in this release');
  });

  it('knows the second macOS build of release 4.1.0, for macOS 12', () => {
    const files = [
      'HA-Desktop-Widget-4.1.0-macos12-universal-mac.zip',
      'HA-Desktop-Widget-4.1.0-macos12-universal.dmg',
      'HA-Desktop-Widget-4.1.0-universal-mac.zip',
      'HA-Desktop-Widget-4.1.0-universal.dmg',
    ].map((name) => ({ name, size: 200 * MB }));
    const text = whichFileTable(files, { ...where, tag: 'v4.1.0' });
    expect(rows(text).map(([computer, file]) => [computer, file.match(/\[([^\]]+)\]/)[1]])).toEqual(
      [
        ['macOS 13 or later, Intel or Apple silicon', 'HA-Desktop-Widget-4.1.0-universal.dmg'],
        ['macOS 13 or later, as a zip', 'HA-Desktop-Widget-4.1.0-universal-mac.zip'],
        ['macOS 12, Intel or Apple silicon', 'HA-Desktop-Widget-4.1.0-macos12-universal.dmg'],
        ['macOS 12, as a zip', 'HA-Desktop-Widget-4.1.0-macos12-universal-mac.zip'],
      ]
    );
  });

  it('gives two files of one kind a row each, in name order', () => {
    const text = whichFileTable(
      [
        { name: 'HA-Desktop-Widget-4.3.1-win-x64-Setup.exe', size: MB },
        { name: 'HA-Desktop-Widget-4.3.0-win-x64-Setup.exe', size: MB },
      ],
      where
    );
    expect(rows(text).map(([computer, file]) => [computer, file.match(/\[([^\]]+)\]/)[1]])).toEqual(
      [
        ['Windows 10 or 11', 'HA-Desktop-Widget-4.3.0-win-x64-Setup.exe'],
        ['Windows 10 or 11', 'HA-Desktop-Widget-4.3.1-win-x64-Setup.exe'],
      ]
    );
  });

  it('names a file it does not know rather than hiding it', () => {
    const files = [...releaseFiles('4.3.0'), { name: 'something new.bin', size: 5 }];
    const text = whichFileTable(files, where);
    // The last thing in it, before the mark of its end.
    const last = (table) => table.trimEnd().split('\n').slice(-3);
    expect(last(text)).toEqual(['Also in this release: `something new.bin`.', '', TABLE_END]);
    expect(describeReleaseFile('something new.bin')).toBeNull();
    // In name order, whatever order the files are given in.
    const two = whichFileTable(
      [
        { name: 'zebra.bin', size: 5 },
        ...releaseFiles('4.3.0'),
        { name: 'builder-debug.yml', size: 5 },
      ],
      where
    );
    expect(last(two)[0]).toBe('Also in this release: `builder-debug.yml`, `zebra.bin`.');
  });

  it('links a file whose name has a space in it', () => {
    // No release file has one, but a link with a bare space in it would not be a link.
    const text = whichFileTable(
      [{ name: 'HA Desktop Widget-4.3.0-win-x64-Setup.exe', size: MB }],
      where
    );
    expect(text).toContain(
      '[HA Desktop Widget-4.3.0-win-x64-Setup.exe](https://github.com/Robertg761/HA-Desktop-Widget/releases/download/v4.3.0/HA%20Desktop%20Widget-4.3.0-win-x64-Setup.exe)'
    );
  });

  it('gives sizes the way the download page does', () => {
    const one = (size) =>
      whichFileTable([{ name: 'HA-Desktop-Widget-4.3.0-win-x64-Setup.exe', size }], where);
    expect(one(117789059)).toContain('(112 MB)');
    expect(one(1.4 * MB)).toContain('(1 MB)');
    // A stand-in with nothing in it says nothing about its size.
    expect(one(0)).toContain('Setup.exe)<br>The installer.');
  });

  it('refuses to describe a release that has no file to download', () => {
    expect(() => whichFileTable([{ name: 'latest.yml', size: 300 }], where)).toThrow(
      'None of the 1 file is one a person downloads: latest.yml'
    );
    expect(() => whichFileTable([], where)).toThrow('There are no release files.');
  });

  it('needs to be told the repository and the tag its links point at', () => {
    expect(() => whichFileTable(releaseFiles('4.3.0'), { repository: 'x', tag: 'v4.3.0' })).toThrow(
      'Not a repository: x'
    );
    expect(() =>
      whichFileTable(releaseFiles('4.3.0'), { repository: where.repository, tag: '4.3.0 ' })
    ).toThrow('Not a release tag: 4.3.0 ');
  });
});

describe('putting the table at the top of release notes', () => {
  const table = whichFileTable(releaseFiles('4.3.0'), where);

  it('goes before the notes, which get a heading so that their sections are not the table’s', () => {
    expect(NOTES_HEADING).toBe("## What's new");
    expect(withWhichFileTable('### Fixed\n\n- A fix.\n', table)).toBe(
      `${table}\n## What's new\n\n### Fixed\n\n- A fix.\n`
    );
    expect(withWhichFileTable('\n\nA sentence first.\n', table)).toBe(
      `${table}\n## What's new\n\nA sentence first.\n`
    );
  });

  it('leaves notes that open with a heading of their own as they are', () => {
    for (const notes of ["## What's Changed\n\n* A pull request\n", '# 4.3.0\n\nText.\n']) {
      expect(withWhichFileTable(notes, table)).toBe(`${table}\n${notes}`);
    }
  });

  it('is the whole body when there are no notes', () => {
    expect(withWhichFileTable('', table)).toBe(table);
    expect(withWhichFileTable('  \r\n', table)).toBe(table);
  });

  it('replaces the table of a body that has one already, and nothing else', () => {
    const before = withWhichFileTable('### Fixed\n\n- A fix.\n', table);
    const newer = whichFileTable(releaseFiles('4.3.0').slice(0, 12), where);
    expect(newer).not.toBe(table);
    expect(withWhichFileTable(before, newer)).toBe(
      `${newer}\n## What's new\n\n### Fixed\n\n- A fix.\n`
    );
    // The same table again changes nothing: filling a release in twice is safe.
    expect(withWhichFileTable(before, table)).toBe(before);
    // Windows line endings, as GitHub hands back a body edited on its website.
    expect(withWhichFileTable(before.replaceAll('\n', '\r\n'), newer)).toBe(
      `${newer}\n## What's new\r\n\r\n### Fixed\r\n\r\n- A fix.\r\n`
    );
    expect(withWhichFileTable(table, newer)).toBe(newer);
  });

  it('keeps notes that have no heading when it replaces the table above them', () => {
    // What GitHub writes for a release with no pull requests since the last, and what 17 of
    // the releases published so far have for notes: one line, no heading.
    const line =
      '**Full Changelog**: https://github.com/Robertg761/HA-Desktop-Widget/compare/v4.2.0...v4.2.1\n';
    // As `gh release create --generate-notes --notes-file <table>` leaves it: no heading added.
    const generated = `${table}\n${line}`;
    const newer = whichFileTable(releaseFiles('4.3.0').slice(0, 12), where);
    const refilled = withWhichFileTable(generated, newer);
    expect(refilled).toBe(`${newer}\n## What's new\n\n${line}`);
    expect(withWhichFileTable(refilled, newer)).toBe(refilled);
    // Text of the notes that mentions the mark is not a table to replace.
    const quoting = `Notes that quote ${TABLE_END} in passing.\n`;
    expect(withWhichFileTable(quoting, table)).toBe(`${table}\n## What's new\n\n${quoting}`);
  });

  it('keeps a heading of the notes that only looks like its own', () => {
    const notes = '## Which file? (old advice)\n\nText.\n';
    expect(withWhichFileTable(notes, table)).toBe(`${table}\n${notes}`);
    const later = 'Intro.\n\n## Which file?\n\nText.\n';
    expect(withWhichFileTable(later, table)).toBe(`${table}\n## What's new\n\n${later}`);
    // A section somebody wrote under the table's own heading, with no end mark, is theirs.
    const own = '## Which file?\n\nThe installer, unless you know better.\n';
    expect(withWhichFileTable(own, table)).toBe(`${table}\n${own}`);
  });
});

describe('the table from a folder of release files', () => {
  let directory;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-file-table-'));
    for (const { name, size } of releaseFiles('4.3.0')) {
      // Sized without being written out: a release is over a gigabyte of files.
      fs.writeFileSync(path.join(directory, name), '');
      fs.truncateSync(path.join(directory, name), size);
    }
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('reads names and sizes, in name order', () => {
    const files = releaseFilesIn(directory);
    expect(files.map((file) => file.name)).toEqual(
      releaseFiles('4.3.0')
        .map((file) => file.name)
        .sort()
    );
    expect(files.find((file) => file.name === 'PKGBUILD').size).toBe(900);
    expect(files.find((file) => file.name.endsWith('.dmg')).size).toBe(112 * MB);
  });

  it('prints the table for a tag', () => {
    const printed = execFileSync(process.execPath, [script, directory, 'v4.3.0'], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_REPOSITORY: 'Robertg761/HA-Desktop-Widget' },
    });
    expect(printed).toBe(whichFileTable(releaseFilesIn(directory), where));
    expect(printed).toContain(`${link('HA-Desktop-Widget-4.3.0-universal.dmg')} (112 MB)`);
  });

  it('prints notes with the table on top, given the notes file', () => {
    const notes = path.join(directory, '..', `${path.basename(directory)}-notes.md`);
    fs.writeFileSync(notes, '### Fixed\n\n- A fix.\n');
    try {
      const printed = execFileSync(process.execPath, [script, directory, 'v4.3.0', notes], {
        encoding: 'utf8',
        env: { ...process.env, GITHUB_REPOSITORY: 'Robertg761/HA-Desktop-Widget' },
      });
      expect(printed).toBe(
        `${whichFileTable(releaseFilesIn(directory), where)}\n## What's new\n\n### Fixed\n\n- A fix.\n`
      );
    } finally {
      fs.rmSync(notes, { force: true });
    }
  });

  it.each([
    [[], 2, 'Usage: node scripts/release-file-table.cjs <release files> <tag> [notes file]'],
    [['<dir>', 'v4.3.0', '<dir>/no-such-notes.md'], 1, 'no-such-notes.md'],
    [['<dir>/nowhere', 'v4.3.0'], 1, 'nowhere'],
    [['<dir>', '4.3.0'], 1, 'Not a release tag: 4.3.0'],
    // A file is read as the list GitHub gives of a published release's files.
    [['<dir>/PKGBUILD', 'v4.3.0'], 1, 'Not the JSON of a release'],
  ])('fails with a reason and prints no table for %j', (args, status, reason) => {
    const run = spawnSync(
      process.execPath,
      [script, ...args.map((arg) => arg.replace('<dir>', directory))],
      {
        encoding: 'utf8',
        env: { ...process.env, GITHUB_REPOSITORY: 'Robertg761/HA-Desktop-Widget' },
      }
    );
    expect(run.status).toBe(status);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(reason);
  });

  it('says with its exit status that a folder has nothing for a table', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-file-table-none-'));
    try {
      for (const name of ['latest.yml', 'SHA256SUMS', 'SHA256SUMS.sig']) {
        fs.writeFileSync(path.join(empty, name), 'x');
      }
      const run = spawnSync(process.execPath, [script, empty, 'v4.3.0'], {
        encoding: 'utf8',
        env: { ...process.env, GITHUB_REPOSITORY: 'Robertg761/HA-Desktop-Widget' },
      });
      expect(run.status).toBe(3);
      expect(run.stdout).toBe('');
      expect(run.stderr).toContain('None of the 3 files are one a person downloads');
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it('fails without the repository rather than linking nowhere', () => {
    const env = { ...process.env };
    delete env.GITHUB_REPOSITORY;
    const run = spawnSync(process.execPath, [script, directory, 'v4.3.0'], {
      encoding: 'utf8',
      env,
    });
    expect(run.status).not.toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('Not a repository');
  });
});

describe('the table of a release that is published already', () => {
  let directory;
  const env = { ...process.env, GITHUB_REPOSITORY: 'Robertg761/HA-Desktop-Widget' };
  /** What `gh release view <tag> --json assets` prints: more about each file than is used. */
  const assetsJson = (files) =>
    JSON.stringify({
      assets: files.map(({ name, size }) => ({
        apiUrl: `https://api.github.com/repos/Robertg761/HA-Desktop-Widget/releases/assets/1`,
        contentType: 'application/octet-stream',
        downloadCount: 12,
        name,
        size,
        state: 'uploaded',
        url: `https://github.com/Robertg761/HA-Desktop-Widget/releases/download/v4.3.0/${name}`,
      })),
    });
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-file-table-'));
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('is the same table as the one made from the files themselves', () => {
    const files = releaseFiles('4.3.0');
    expect(releaseFilesOf(assetsJson([...files].reverse()))).toEqual(
      [...files].sort((a, b) => (a.name < b.name ? -1 : 1))
    );
    const list = path.join(directory, 'assets.json');
    fs.writeFileSync(list, assetsJson(files));
    const printed = execFileSync(process.execPath, [script, list, 'v4.3.0'], {
      encoding: 'utf8',
      env,
    });
    expect(printed).toBe(whichFileTable(files, where));
  });

  it.each([
    ['{"assets":"none"}', 'it has no list of named, sized assets'],
    ['{"assets":[{"name":"a.exe"}]}', 'it has no list of named, sized assets'],
    ['{}', 'it has no list of named, sized assets'],
    ['not json', "Not the JSON of a release's assets: "],
  ])('refuses %s', (json, reason) => {
    expect(() => releaseFilesOf(json)).toThrow(reason);
  });

  it.each([
    ['a release with no files', []],
    ['a release with nothing a person downloads', [{ name: 'latest.yml', size: 300 }]],
  ])('says with its exit status that %s has nothing for a table', (_, files) => {
    const list = path.join(directory, 'assets.json');
    fs.writeFileSync(list, assetsJson(files));
    const run = spawnSync(process.execPath, [script, list, 'v2.3.1'], { encoding: 'utf8', env });
    expect(run.status).toBe(3);
    expect(run.stdout).toBe('');
    expect(run.stderr).not.toBe('');
  });
});

describe('where a release gets its table', () => {
  const job = (name) => {
    const file = name === 'assemble-release' ? 'build-release.yml' : 'release.yml';
    const workflow = fs.readFileSync(path.join(root, '.github/workflows', file), 'utf8');
    const from = workflow.indexOf(`\n  ${name}:\n`);
    const next = workflow.slice(from + 1).search(/\n {2}[a-z-]+:\n/);
    return workflow.slice(from, next === -1 ? undefined : from + 1 + next);
  };
  const publish = job('publish-release');

  it('every way of writing the notes puts the table first', () => {
    // The table is made once, from the folder that is uploaded, after it is signed.
    expect(publish).toContain(
      'node scripts/release-file-table.cjs release-files "$RELEASE_TAG" > "$file_table"'
    );
    expect(publish.indexOf('node scripts/sign-release-checksums.cjs release-files')).toBeLessThan(
      publish.indexOf('node scripts/release-file-table.cjs')
    );
    // The two that take their notes from CHANGELOG.md.
    expect(
      publish.match(
        /node scripts\/release-file-table\.cjs release-files "\$RELEASE_TAG" "\$release_notes_file" \\\n +> "\$release_body_file"\n +notes_flags=\(--notes-file "\$release_body_file"\)/g
      )
    ).toHaveLength(2);
    expect(publish).not.toContain('notes_flags=(--notes-file "$release_notes_file")');
    // A beta without a CHANGELOG.md section: GitHub writes the notes and puts ours before them.
    expect(publish).toContain('notes_flags=(--generate-notes --notes-file "$file_table")');
    expect(publish.match(/notes_flags=\(/g)).toHaveLength(3);
  });

  it('a release made by hand before the run gets the table on top of what was written', () => {
    const filled = publish.slice(
      publish.indexOf('existing_assets="$('),
      publish.indexOf('          else\n            release_flags=(--latest)')
    );
    // Its body is put together before the upload, so that a failure there uploads nothing, and
    // goes on in the same call that says what kind of release it is.
    const order = [
      'gh release view "$RELEASE_TAG" --json body --jq .body > "$release_notes_file"',
      'node scripts/release-file-table.cjs release-files "$RELEASE_TAG" "$release_notes_file" \\\n' +
        '              > "$release_body_file"',
      'gh release upload "$RELEASE_TAG" "${artifacts[@]}"',
      'gh release edit "$RELEASE_TAG" --notes-file "$release_body_file" "${release_flags[@]}"',
    ].map((text) => filled.indexOf(text));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(filled.match(/gh release edit/g)).toHaveLength(1);
    expect(filled).toContain('release_flags=(--prerelease)');
  });

  it('replacing the notes of a published release puts its table back on top', () => {
    const notes = fs.readFileSync(path.join(root, '.github/workflows/release-notes.yml'), 'utf8');
    const run = notes.split('run: |')[1];
    const order = [
      'node scripts/extract-release-notes.cjs "${RELEASE_TAG#v}" > "$release_notes_file"',
      'gh release view "$RELEASE_TAG" --json assets > "$assets_file"',
      'node scripts/release-file-table.cjs "$assets_file" "$RELEASE_TAG" "$release_notes_file" \\\n' +
        '            > "$release_body_file" || table_status=$?',
      // A release with no file for a table still gets its notes; any other failure stops the run.
      'if [[ "$table_status" -eq 3 ]]; then\n            cp "$release_notes_file" "$release_body_file"',
      'elif [[ "$table_status" -ne 0 ]]; then\n            exit "$table_status"',
      'gh release edit "$RELEASE_TAG" --notes-file "$release_body_file"',
    ].map((text) => run.indexOf(text));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('takes the tags that workflow takes', () => {
    const table = whichFileTable(releaseFiles('4.3.0'), { ...where, tag: 'v4.3.0+build.2' });
    expect(table).toContain('/releases/download/v4.3.0%2Bbuild.2/HA-Desktop-Widget-4.3.0-');
  });

  it('a rehearsal shows the table its files would get', () => {
    const assemble = job('assemble-release');
    const check = assemble.indexOf('node scripts/check-release-files.cjs release-files');
    const table = assemble.indexOf(
      'node scripts/release-file-table.cjs release-files "$RELEASE_TAG" >> "$GITHUB_STEP_SUMMARY"'
    );
    expect(check).toBeGreaterThan(-1);
    expect(table).toBeGreaterThan(check);
  });

  it('runs where nothing is installed, and a pull request that changes it rehearses a release', () => {
    expect(publish).not.toContain('npm ci');
    const source = fs.readFileSync(script, 'utf8');
    const required = [...source.matchAll(/require\('([^']+)'\)/g)].map((match) => match[1]);
    expect(required.sort()).toEqual(['node:fs', 'node:path']);
    const trigger = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    expect(trigger).toContain('      - scripts/release-file-table.cjs\n');
  });
});
