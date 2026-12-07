/** @jest-environment node */
const nodeCrypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  checkReleaseFiles,
  expectedManifests,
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
    manifest(
      version,
      file('win-x64-Setup.exe'),
      pick(file('win-x64-Setup.exe'), file('win-arm64-Setup.exe'))
    )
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
  contents['latest-linux-arm64.yml'] = Buffer.from(
    manifest(
      version,
      file('linux-arm64.AppImage'),
      pick(file('linux-arm64.AppImage'), file('linux-arm64.deb'), file('linux-aarch64.rpm'))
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
    // the .rpm, the Linux files for 64-bit ARM and the Windows on Arm installer, which releases
    // carry from 4.2.2.
    expect(expectedReleaseFiles('4.2.1')).toEqual(
      [
        'HA-Desktop-Widget-4.2.1-linux-aarch64.rpm',
        'HA-Desktop-Widget-4.2.1-linux-amd64.deb',
        'HA-Desktop-Widget-4.2.1-linux-arm64.AppImage',
        'HA-Desktop-Widget-4.2.1-linux-arm64.deb',
        'ha-desktop-widget-4.2.1-linux-x64.tar.gz',
        'HA-Desktop-Widget-4.2.1-linux-x86_64.AppImage',
        'HA-Desktop-Widget-4.2.1-linux-x86_64.rpm',
        'HA-Desktop-Widget-4.2.1-universal-mac.zip',
        'HA-Desktop-Widget-4.2.1-universal-mac.zip.blockmap',
        'HA-Desktop-Widget-4.2.1-universal.dmg',
        'HA-Desktop-Widget-4.2.1-universal.dmg.blockmap',
        'HA-Desktop-Widget-4.2.1-win-arm64-Setup.exe',
        'HA-Desktop-Widget-4.2.1-win-arm64-Setup.exe.blockmap',
        'HA-Desktop-Widget-4.2.1-win-x64-Portable.exe',
        'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe',
        'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe.blockmap',
        'latest-linux-arm64.yml',
        'latest-linux.yml',
        'latest-mac.yml',
        'latest.yml',
        'PKGBUILD',
      ].sort()
    );
  });

  test('leaves the Arch files out of a beta', () => {
    const beta = expectedReleaseFiles('4.2.2-beta.5');
    expect(beta).toHaveLength(19);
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

  test.each(['latest.yml', 'latest-mac.yml', 'latest-linux.yml', 'latest-linux-arm64.yml'])(
    'fails a release without %s',
    (name) => {
      writeRelease(directory, '4.3.0');
      fs.rmSync(path.join(directory, name));
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([`Missing ${name}.`]);
    }
  );

  describe('Linux on 64-bit ARM', () => {
    const arm = (suffix) => `HA-Desktop-Widget-4.3.0-linux-${suffix}`;

    test.each([arm('arm64.AppImage'), arm('arm64.deb'), arm('aarch64.rpm')])(
      'fails a release without %s',
      (name) => {
        writeRelease(directory, '4.3.0');
        fs.rmSync(path.join(directory, name));
        expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
          `Missing ${name}.`,
          `latest-linux-arm64.yml names ${name}, which is not in the release.`,
        ]);
      }
    );

    test('has its own update manifest, which updates to the arm64 AppImage', () => {
      const contents = writeRelease(directory, '4.3.0');
      const parsed = parseUpdateManifest(contents['latest-linux-arm64.yml'].toString());
      expect(parsed.path).toBe(arm('arm64.AppImage'));
      expect(parsed.files.map((file) => file.url)).toEqual([
        arm('arm64.AppImage'),
        arm('arm64.deb'),
        arm('aarch64.rpm'),
      ]);
    });

    // The app's updater, electron-updater, names the manifest it asks for after the processor it
    // runs on. A version of it that named them another way would leave every installed copy on
    // that processor asking for a file no release has.
    test.each([
      ['x64', 'latest-linux.yml'],
      ['arm64', 'latest-linux-arm64.yml'],
    ])('is the manifest an installed copy on %s asks for', (arch, name) => {
      const { Provider } = require('electron-updater/out/providers/Provider');
      const { getChannelFilename } = require('electron-updater/out/util');
      const saved = process.env.TEST_UPDATER_ARCH;
      process.env.TEST_UPDATER_ARCH = arch;
      try {
        const provider = new Provider({ platform: 'linux', executor: null });
        expect(getChannelFilename(provider.getDefaultChannelName())).toBe(name);
        // With betas allowed it asks for beta-linux*.yml first, which no release carries, and
        // then for this name.
        expect(Object.keys(expectedManifests('4.3.0'))).toContain(name);
      } finally {
        if (saved === undefined) delete process.env.TEST_UPDATER_ARCH;
        else process.env.TEST_UPDATER_ARCH = saved;
      }
    });

    test('fails a manifest that would update an ARM computer to the Intel and AMD build', () => {
      const contents = writeRelease(directory, '4.3.0');
      // The x64 manifest under the ARM manifest's name: every hash and size in it is right.
      fs.writeFileSync(
        path.join(directory, 'latest-linux-arm64.yml'),
        contents['latest-linux.yml']
      );
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `latest-linux-arm64.yml updates to ${arm('x86_64.AppImage')}, not ${arm('arm64.AppImage')}.`,
        `latest-linux-arm64.yml does not list ${arm('arm64.AppImage')}.`,
        `latest-linux-arm64.yml does not list ${arm('arm64.deb')}.`,
        `latest-linux-arm64.yml does not list ${arm('aarch64.rpm')}.`,
        `latest-linux-arm64.yml offers ${arm('x86_64.AppImage')}, which is not one of its files.`,
        `latest-linux-arm64.yml offers ${arm('amd64.deb')}, which is not one of its files.`,
        `latest-linux-arm64.yml offers ${arm('x86_64.rpm')}, which is not one of its files.`,
      ]);
    });

    test('fails an Intel and AMD manifest that also offers an ARM file', () => {
      const contents = writeRelease(directory, '4.3.0');
      const x64 = ['x86_64.AppImage', 'amd64.deb', 'x86_64.rpm', 'arm64.AppImage'].map(arm);
      fs.writeFileSync(
        path.join(directory, 'latest-linux.yml'),
        manifest(
          '4.3.0',
          x64[0],
          x64.map((name) => [name, contents[name]])
        )
      );
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `latest-linux.yml offers ${arm('arm64.AppImage')}, which is not one of its files.`,
      ]);
    });

    test('accepts the manifest electron-builder writes for an arm64 build', () => {
      // dist/latest-linux-arm64.yml of `electron-builder --linux AppImage deb rpm --arm64`.
      const parsed = parseUpdateManifest(
        [
          'version: 4.2.1',
          'files:',
          '  - url: HA-Desktop-Widget-4.2.1-linux-arm64.AppImage',
          '    sha512: cYu4O+/+WoBTkljaPGCByWhTKHLn8eCS0yQKbsl+k3XA9Yocb30t/ugsOXom915oT3P7lKs+Gvkcx1ymD/Txaw==',
          '    size: 121381749',
          '    blockMapSize: 129385',
          '  - url: HA-Desktop-Widget-4.2.1-linux-arm64.deb',
          '    sha512: Z9m2dg3wqo6ymrUbzRz/37ATx7SFMPaLX7XnmaEhuRsUTnZetRSdfi7hEWQsBhzS9I2Q3YKa6dU/uQkuVp4OUw==',
          '    size: 99165996',
          '  - url: HA-Desktop-Widget-4.2.1-linux-aarch64.rpm',
          '    sha512: 4Qzlv3onEPb3gcuu13Kb+tbnZOAmb+rragtdsR30zmmqQTqfMT8+u9ERo+FDOSmk1v/j68H3QzIsoW+u8Qajag==',
          '    size: 88162965',
          'path: HA-Desktop-Widget-4.2.1-linux-arm64.AppImage',
          'sha512: cYu4O+/+WoBTkljaPGCByWhTKHLn8eCS0yQKbsl+k3XA9Yocb30t/ugsOXom915oT3P7lKs+Gvkcx1ymD/Txaw==',
          "releaseDate: '2026-12-07T00:16:18.843Z'",
          '',
        ].join('\n')
      );
      expect(parsed.path).toBe(expectedManifests('4.2.1')['latest-linux-arm64.yml'].path);
      expect(parsed.files.map((file) => file.url)).toEqual(
        expectedManifests('4.2.1')['latest-linux-arm64.yml'].files
      );
    });
  });

  describe('Windows on Arm', () => {
    const win = (suffix) => `HA-Desktop-Widget-4.3.0-win-${suffix}`;
    const writeWindowsManifest = (contents, names, pathName = names[0]) =>
      fs.writeFileSync(
        path.join(directory, 'latest.yml'),
        manifest(
          '4.3.0',
          pathName,
          names.map((name) => [name, contents[name]])
        )
      );

    test('fails a release without the arm64 installer or its blockmap', () => {
      writeRelease(directory, '4.3.0');
      fs.rmSync(path.join(directory, win('arm64-Setup.exe')));
      fs.rmSync(path.join(directory, win('arm64-Setup.exe.blockmap')));
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `Missing ${win('arm64-Setup.exe')}.`,
        `Missing ${win('arm64-Setup.exe.blockmap')}.`,
        `latest.yml names ${win('arm64-Setup.exe')}, which is not in the release.`,
      ]);
    });

    test('has no portable build: one for arm64 is not in the release file set', () => {
      writeRelease(directory, '4.3.0');
      fs.writeFileSync(path.join(directory, win('arm64-Portable.exe')), 'x');
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `${win('arm64-Portable.exe')} is not in the release file set.`,
      ]);
    });

    test('fails the manifest of the x64 build alone, which would leave arm64 on x64', () => {
      const contents = writeRelease(directory, '4.3.0');
      // What the x64 job writes: the merge with the arm64 job's manifest never happened.
      writeWindowsManifest(contents, [win('x64-Setup.exe')]);
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `latest.yml does not list ${win('arm64-Setup.exe')}.`,
      ]);
    });

    test('fails the part the arm64 build job sets aside, should it reach the release', () => {
      writeRelease(directory, '4.3.0');
      fs.writeFileSync(path.join(directory, 'latest-win-arm64.yml'), 'version: 4.3.0\n');
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        'latest-win-arm64.yml is not in the release file set.',
      ]);
    });

    test('fails a manifest that leads with the arm64 installer', () => {
      const contents = writeRelease(directory, '4.3.0');
      // Every hash and size is right, and `path` still names the x64 installer.
      writeWindowsManifest(
        contents,
        [win('arm64-Setup.exe'), win('x64-Setup.exe')],
        win('x64-Setup.exe')
      );
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `latest.yml lists ${win('arm64-Setup.exe')} first, not ${win('x64-Setup.exe')}.`,
      ]);
    });

    test('fails a manifest that would update every x64 install to the arm64 installer', () => {
      const contents = writeRelease(directory, '4.3.0');
      writeWindowsManifest(contents, [win('arm64-Setup.exe'), win('x64-Setup.exe')]);
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `latest.yml updates to ${win('arm64-Setup.exe')}, not ${win('x64-Setup.exe')}.`,
        `latest.yml lists ${win('arm64-Setup.exe')} first, not ${win('x64-Setup.exe')}.`,
      ]);
    });

    test('fails a manifest that offers an installer twice or the portable build', () => {
      const contents = writeRelease(directory, '4.3.0');
      writeWindowsManifest(contents, [
        win('x64-Setup.exe'),
        win('arm64-Setup.exe'),
        win('arm64-Setup.exe'),
        win('x64-Portable.exe'),
      ]);
      expect(checkReleaseFiles(directory, '4.3.0')).toEqual([
        `latest.yml lists ${win('arm64-Setup.exe')} more than once.`,
        `latest.yml offers ${win('x64-Portable.exe')}, which is not one of its files.`,
      ]);
    });

    // The app's updater, electron-updater, reads latest.yml on Windows on every processor and
    // picks the installer from its `files` list. A version of it that asked for another manifest
    // or picked another way would hand an installed copy the other processor's installer.
    describe('what an installed copy takes from the manifest', () => {
      const { Provider, findFile } = require('electron-updater/out/providers/Provider');
      const { getChannelFilename } = require('electron-updater/out/util');
      const arch = Object.getOwnPropertyDescriptor(process, 'arch');
      afterEach(() => Object.defineProperty(process, 'arch', arch));

      const offered = () => {
        const contents = writeRelease(directory, '4.3.0');
        const parsed = parseUpdateManifest(contents['latest.yml'].toString());
        return parsed.files.map((info) => ({
          url: new URL(`https://github.com/o/r/releases/download/v4.3.0/${info.url}`),
          info,
        }));
      };

      test.each([
        ['x64', win('x64-Setup.exe')],
        ['arm64', win('arm64-Setup.exe')],
        // No installer names it, so it gets the first one: the x64 installer.
        ['ia32', win('x64-Setup.exe')],
      ])('on %s, the installer for it', (processor, name) => {
        Object.defineProperty(process, 'arch', { ...arch, value: processor });
        const provider = new Provider({ platform: 'win32', executor: null });
        expect(getChannelFilename(provider.getDefaultChannelName())).toBe('latest.yml');
        expect(findFile(offered(), 'exe').info.url).toBe(name);
      });
    });
  });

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
      'latest.yml does not list HA-Desktop-Widget-4.3.0-win-arm64-Setup.exe.',
      'latest.yml names HA Desktop Widget-4.3.0-win-x64-Setup.exe, which is not in the release.',
      'latest.yml names HA Desktop Widget-4.3.0-win-arm64-Setup.exe, which is not in the release.',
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
