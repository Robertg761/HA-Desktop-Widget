/** @jest-environment node */
const nodeCrypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  checkReleaseFiles,
  expectedReleaseFiles,
  parseUpdateManifest,
} = require('../../scripts/check-release-files.cjs');

const sha512 = (content) => nodeCrypto.createHash('sha512').update(content).digest('base64');
const sha256 = (content) => nodeCrypto.createHash('sha256').update(content).digest('hex');

function manifest(version, pathName, files) {
  const lines = [`version: ${version}`, 'files:'];
  for (const [url, content] of files) {
    lines.push(`  - url: ${url}`, `    sha512: ${sha512(content)}`, `    size: ${content.length}`);
  }
  const top = files.find(([url]) => url === pathName);
  lines.push(`path: ${pathName}`, `sha512: ${sha512(top[1])}`);
  lines.push("releaseDate: '2026-12-02T20:00:00.000Z'", '');
  return lines.join('\n');
}

/** Writes a complete, consistent release of `version` and returns the contents it wrote. */
function writeRelease(directory, version) {
  const contents = {};
  for (const name of expectedReleaseFiles(version)) {
    contents[name] = Buffer.from(`contents of ${name}`);
  }
  const file = (suffix) => `HA-Desktop-Widget-${version}-${suffix}`;
  const pick = (...names) => names.map((name) => [name, contents[name]]);
  contents['latest.yml'] = Buffer.from(
    manifest(version, file('win-x64-Setup.exe'), pick(file('win-x64-Setup.exe')))
  );
  contents['latest-mac.yml'] = Buffer.from(
    manifest(
      version,
      file('universal-mac.zip'),
      pick(file('universal-mac.zip'), file('universal.dmg'))
    )
  );
  contents['latest-linux.yml'] = Buffer.from(
    manifest(
      version,
      file('linux-x86_64.AppImage'),
      pick(file('linux-x86_64.AppImage'), file('linux-amd64.deb'), file('linux-x86_64.rpm'))
    )
  );
  const archive = `ha-desktop-widget-${version}-linux-x64.tar.gz`;
  if (contents.PKGBUILD) {
    contents.PKGBUILD = Buffer.from(
      `pkgname=ha-desktop-widget-bin\npkgver=${version}\npkgrel=1\n` +
        `sha256sums=('${sha256(contents[archive])}')\n`
    );
  }
  for (const [name, content] of Object.entries(contents)) {
    fs.writeFileSync(path.join(directory, name), content);
  }
  return contents;
}

describe('release file set check', () => {
  let directory;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-release-files-'));
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('names every file a stable release publishes', () => {
    // The files of the v4.2.1 release on GitHub, less SHA256SUMS(.sig), which signing adds, plus
    // the .rpm, which releases carry from 4.2.2.
    expect(expectedReleaseFiles('4.2.1')).toEqual(
      [
        'HA-Desktop-Widget-4.2.1-linux-amd64.deb',
        'ha-desktop-widget-4.2.1-linux-x64.tar.gz',
        'HA-Desktop-Widget-4.2.1-linux-x86_64.AppImage',
        'HA-Desktop-Widget-4.2.1-linux-x86_64.rpm',
        'HA-Desktop-Widget-4.2.1-universal-mac.zip',
        'HA-Desktop-Widget-4.2.1-universal-mac.zip.blockmap',
        'HA-Desktop-Widget-4.2.1-universal.dmg',
        'HA-Desktop-Widget-4.2.1-universal.dmg.blockmap',
        'HA-Desktop-Widget-4.2.1-win-x64-Portable.exe',
        'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe',
        'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe.blockmap',
        'latest-linux.yml',
        'latest-mac.yml',
        'latest.yml',
        'PKGBUILD',
      ].sort()
    );
  });

  test('leaves the Arch files out of a beta', () => {
    const beta = expectedReleaseFiles('4.2.2-beta.5');
    expect(beta).toHaveLength(13);
    expect(beta).toContain('HA-Desktop-Widget-4.2.2-beta.5-linux-x86_64.rpm');
    expect(beta).not.toContain('PKGBUILD');
    expect(beta.some((name) => name.endsWith('.tar.gz'))).toBe(false);
    expect(beta).toContain('latest.yml');
  });

  test('refuses a version that is not a release version', () => {
    expect(() => expectedReleaseFiles('v4.2.1')).toThrow('Not a release version');
    expect(() => expectedReleaseFiles('4.2')).toThrow('Not a release version');
  });

  test('accepts a complete, consistent stable release and beta', () => {
    writeRelease(directory, '4.3.0');
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([]);

    const betaDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-release-beta-'));
    try {
      writeRelease(betaDirectory, '4.3.0-beta.2');
      expect(checkReleaseFiles(betaDirectory, '4.3.0-beta.2')).toEqual([]);
    } finally {
      fs.rmSync(betaDirectory, { recursive: true, force: true });
    }
  });

  test.each(['latest.yml', 'latest-mac.yml', 'latest-linux.yml'])(
    'fails a release without %s',
    (name) => {
      writeRelease(directory, '4.3.0');
      fs.rmSync(path.join(directory, name));
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([`Missing ${name}.`]);
    }
  );

  test('fails a release without its .rpm, or whose Linux manifest leaves it out', () => {
    const contents = writeRelease(directory, '4.3.0');
    const rpm = 'HA-Desktop-Widget-4.3.0-linux-x86_64.rpm';
    fs.rmSync(path.join(directory, rpm));
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
      `Missing ${rpm}.`,
      `latest-linux.yml names ${rpm}, which is not in the release.`,
    ]);

    fs.writeFileSync(path.join(directory, rpm), contents[rpm]);
    const appImage = 'HA-Desktop-Widget-4.3.0-linux-x86_64.AppImage';
    const deb = 'HA-Desktop-Widget-4.3.0-linux-amd64.deb';
    fs.writeFileSync(
      path.join(directory, 'latest-linux.yml'),
      manifest('4.3.0', appImage, [
        [appImage, contents[appImage]],
        [deb, contents[deb]],
      ])
    );
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
      `latest-linux.yml does not list ${rpm}.`,
    ]);
  });

  test('fails a release with a file the set does not name', () => {
    writeRelease(directory, '4.3.0');
    fs.writeFileSync(path.join(directory, 'builder-debug.yml'), 'x');
    fs.writeFileSync(path.join(directory, 'HA Desktop Widget-4.3.0-win-x64-Setup.exe'), 'x');
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
      'HA Desktop Widget-4.3.0-win-x64-Setup.exe is not in the release file set.',
      'builder-debug.yml is not in the release file set.',
    ]);
  });

  test('fails a stable release without its Arch files and a beta with them', () => {
    writeRelease(directory, '4.3.0');
    fs.rmSync(path.join(directory, 'PKGBUILD'));
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual(['Missing PKGBUILD.']);

    fs.rmSync(directory, { recursive: true, force: true });
    fs.mkdirSync(directory);
    writeRelease(directory, '4.3.0-beta.1');
    fs.writeFileSync(path.join(directory, 'PKGBUILD'), 'pkgver=4.3.0-beta.1\n');
    expect(checkReleaseFiles(directory, '4.3.0-beta.1')).toEqual([
      'PKGBUILD is not in the release file set.',
    ]);
  });

  test('fails a manifest that names a file the release does not have', () => {
    writeRelease(directory, '4.3.0');
    const file = path.join(directory, 'latest.yml');
    // What a manifest written before the publish job renamed "HA Desktop Widget-" would say.
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replaceAll('HA-Desktop-Widget-4.3.0', 'HA Desktop Widget-4.3.0')
    );
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
      'latest.yml updates to HA Desktop Widget-4.3.0-win-x64-Setup.exe, not HA-Desktop-Widget-4.3.0-win-x64-Setup.exe.',
      'latest.yml does not list HA-Desktop-Widget-4.3.0-win-x64-Setup.exe.',
      'latest.yml names HA Desktop Widget-4.3.0-win-x64-Setup.exe, which is not in the release.',
    ]);
  });

  test('fails a manifest whose hash or size does not match its file', () => {
    writeRelease(directory, '4.3.0');
    const appImage = path.join(directory, 'HA-Desktop-Widget-4.3.0-linux-x86_64.AppImage');
    fs.appendFileSync(appImage, ' rebuilt');
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
      'latest-linux.yml gives HA-Desktop-Widget-4.3.0-linux-x86_64.AppImage a sha512 that does not match the file.',
      `latest-linux.yml gives HA-Desktop-Widget-4.3.0-linux-x86_64.AppImage size ${
        fs.statSync(appImage).size - ' rebuilt'.length
      }, but the file is ${fs.statSync(appImage).size} bytes.`,
      'latest-linux.yml gives HA-Desktop-Widget-4.3.0-linux-x86_64.AppImage a top-level sha512 that does not match.',
    ]);
  });

  test('fails a manifest for another version or without the macOS update zip', () => {
    writeRelease(directory, '4.3.0');
    fs.writeFileSync(
      path.join(directory, 'latest-mac.yml'),
      'version: 4.2.9\nfiles:\npath: HA-Desktop-Widget-4.3.0-universal-mac.zip\n'
    );
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
      'latest-mac.yml is for version 4.2.9, not 4.3.0.',
      'latest-mac.yml does not list HA-Desktop-Widget-4.3.0-universal-mac.zip.',
      'latest-mac.yml does not list HA-Desktop-Widget-4.3.0-universal.dmg.',
    ]);
  });

  test('fails a PKGBUILD that pins another archive or version', () => {
    writeRelease(directory, '4.3.0');
    fs.writeFileSync(
      path.join(directory, 'PKGBUILD'),
      `pkgver=4.2.9\nsha256sums=('${'0'.repeat(64)}')\n`
    );
    expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
      'PKGBUILD is for version 4.2.9, not 4.3.0.',
      "PKGBUILD's sha256sums does not match ha-desktop-widget-4.3.0-linux-x64.tar.gz.",
    ]);
  });

  test('reads the update manifests electron-builder wrote for 4.2.1', () => {
    const parsed = parseUpdateManifest(
      [
        'version: 4.2.1',
        'files:',
        '  - url: HA-Desktop-Widget-4.2.1-linux-x86_64.AppImage',
        '    sha512: o/JLdvGqQefgfHrkmoAZirUdgNzh6zPVSY2T3RRxHYjpkSvNr23he5pH4sT63HEGdw6vqFid74YVLtVXzrrzng==',
        '    size: 129148019',
        '    blockMapSize: 136327',
        '  - url: HA-Desktop-Widget-4.2.1-linux-amd64.deb',
        '    sha512: 7ABMmIS0HljnpRDPs2fZ2Yr2uE2TB2DVCme2YgBGDCj+OnF+EenR5fBUUAq+q6INCF2wd5YiTxhUe8eudtVwYg==',
        '    size: 104641576',
        'path: HA-Desktop-Widget-4.2.1-linux-x86_64.AppImage',
        'sha512: o/JLdvGqQefgfHrkmoAZirUdgNzh6zPVSY2T3RRxHYjpkSvNr23he5pH4sT63HEGdw6vqFid74YVLtVXzrrzng==',
        "releaseDate: '2026-11-21T05:46:21.821Z'",
        '',
      ].join('\n')
    );
    expect(parsed.version).toBe('4.2.1');
    expect(parsed.path).toBe('HA-Desktop-Widget-4.2.1-linux-x86_64.AppImage');
    expect(parsed.releaseDate).toBe('2026-11-21T05:46:21.821Z');
    expect(parsed.files).toEqual([
      expect.objectContaining({
        url: 'HA-Desktop-Widget-4.2.1-linux-x86_64.AppImage',
        size: '129148019',
      }),
      expect.objectContaining({
        url: 'HA-Desktop-Widget-4.2.1-linux-amd64.deb',
        size: '104641576',
      }),
    ]);
  });

  test('refuses a manifest line it does not understand instead of guessing', () => {
    expect(() => parseUpdateManifest('version: 4.3.0\nfiles: []\n')).toThrow('files is not a list');
    expect(() => parseUpdateManifest('version: 4.3.0\n  stray: line\n')).toThrow('line 2');
    expect(() => parseUpdateManifest('version: 4.3.0\nversion: 4.3.1\n')).toThrow('appears twice');
  });
});
