/** @jest-environment node */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  appImageRuntimeLength,
  assertAppImageNeedsNoLibfuse2,
  planLaunches,
  removeRetainedWindowsProfiles,
  smokeLaunchRelease,
} = require('../../scripts/smoke-launch-release.cjs');

// What electron-builder leaves in dist/ before the publish job renames "HA Desktop Widget-".
const WINDOWS = [
  'HA Desktop Widget-4.3.0-win-x64-Setup.exe',
  'HA Desktop Widget-4.3.0-win-x64-Setup.exe.blockmap',
  'HA Desktop Widget-4.3.0-win-x64-Portable.exe',
  'latest.yml',
  'builder-debug.yml',
];
const MAC = [
  'HA Desktop Widget-4.3.0-universal.dmg',
  'HA Desktop Widget-4.3.0-universal.dmg.blockmap',
  'HA Desktop Widget-4.3.0-universal-mac.zip',
  'HA Desktop Widget-4.3.0-universal-mac.zip.blockmap',
  'latest-mac.yml',
];
const LINUX = [
  'HA Desktop Widget-4.3.0-linux-x86_64.AppImage',
  'HA Desktop Widget-4.3.0-linux-amd64.deb',
  'ha-desktop-widget-4.3.0-linux-x64.tar.gz',
  'PKGBUILD',
  'latest-linux.yml',
];

describe('release smoke launches', () => {
  test('launches the installer and the portable build on Windows', () => {
    expect(planLaunches('win32', WINDOWS, '4.3.0')).toEqual([
      expect.objectContaining({ kind: 'nsis-setup', file: WINDOWS[0] }),
      expect.objectContaining({ kind: 'portable', file: WINDOWS[2] }),
    ]);
  });

  test('launches the app from the disk image and from the update zip on macOS', () => {
    expect(planLaunches('darwin', MAC, '4.3.0')).toEqual([
      expect.objectContaining({ kind: 'dmg', file: MAC[0] }),
      expect.objectContaining({ kind: 'mac-zip', file: MAC[2] }),
    ]);
  });

  test('launches the AppImage, the .deb and, for a stable release, the Arch tarball on Linux', () => {
    expect(planLaunches('linux', LINUX, '4.3.0').map((launch) => launch.kind)).toEqual([
      'appimage',
      'deb',
      'arch-tarball',
    ]);
    const beta = LINUX.slice(0, 2).map((name) => name.replace('4.3.0', '4.3.0-beta.1'));
    expect(planLaunches('linux', beta, '4.3.0-beta.1').map((launch) => launch.kind)).toEqual([
      'appimage',
      'deb',
    ]);
  });

  test('fails when a format is missing, doubled or for another version', () => {
    expect(() => planLaunches('win32', WINDOWS.slice(1), '4.3.0')).toThrow(
      'Expected one Windows installer for 4.3.0, found 0: none'
    );
    expect(() =>
      planLaunches('darwin', [...MAC, 'HA Desktop Widget-4.3.0-arm64-universal.dmg'], '4.3.0')
    ).toThrow('found 2');
    expect(() => planLaunches('linux', LINUX.slice(0, 2), '4.3.0')).toThrow(
      'Expected one Arch tarball for 4.3.0'
    );
    expect(() => planLaunches('win32', WINDOWS, '4.3.1')).toThrow('found 0');
    expect(() => planLaunches('freebsd', [], '4.3.0')).toThrow('No release formats');
  });

  test('leaves a still-locked Windows profile behind instead of failing the launch', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const fsModule = {
      readdirSync: () => ['ha-desktop-widget-smoke-a1', 'ha-desktop-widget-smoke-b2', 'other'],
      rmSync: jest.fn((target) => {
        if (target.endsWith('a1')) {
          throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
        }
      }),
    };
    try {
      expect(removeRetainedWindowsProfiles('/tmp', fsModule)).toEqual([
        'ha-desktop-widget-smoke-a1',
      ]);
      expect(fsModule.rmSync).toHaveBeenCalledTimes(2);
      expect(fsModule.rmSync).not.toHaveBeenCalledWith(
        expect.stringContaining('other'),
        expect.anything()
      );
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('EBUSY'));
    } finally {
      warn.mockRestore();
    }
  });
});

describe('the AppImage runtime a release ships', () => {
  let folder;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-runtime-'));
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  /**
   * An AppImage in outline: a 64-bit ELF runtime whose section headers end it, then the image.
   * @param {string} programText - What the runtime's code and strings hold.
   * @param {string} image - The squashfs that follows the runtime.
   */
  function appImage(programText, image = 'hsqs the app', { programHeaders = [1, 2] } = {}) {
    const sections = 3;
    const sectionSize = 64;
    const programHeaderSize = 56;
    // One entry per program header, holding only its type: 1 is code or data to load, 2 the
    // dynamic section a static-pie program has too, 3 the loader a dynamic program asks for.
    const headers = Buffer.alloc(programHeaders.length * programHeaderSize);
    programHeaders.forEach((type, index) => headers.writeUInt32LE(type, index * programHeaderSize));
    const program = Buffer.from(programText, 'latin1');
    const header = Buffer.alloc(64);
    header.write('\x7fELF', 0, 'latin1');
    header[4] = 2; // 64-bit
    header[5] = 1; // little-endian
    header.writeBigUInt64LE(64n, 0x20);
    header.writeUInt16LE(programHeaderSize, 0x36);
    header.writeUInt16LE(programHeaders.length, 0x38);
    const sectionsAt = 64 + headers.length + program.length;
    header.writeBigUInt64LE(BigInt(sectionsAt), 0x28);
    header.writeUInt16LE(sectionSize, 0x3a);
    header.writeUInt16LE(sections, 0x3c);
    const file = path.join(folder, 'HA Desktop Widget-4.3.0-linux-x86_64.AppImage');
    fs.writeFileSync(
      file,
      Buffer.concat([
        header,
        headers,
        program,
        Buffer.alloc(sections * sectionSize),
        Buffer.from(image),
      ])
    );
    return { file, runtimeLength: sectionsAt + sections * sectionSize };
  }

  test('measures the runtime by its section headers, as the runtime itself does', () => {
    const { file, runtimeLength } = appImage('mounts with fusermount3');
    expect(appImageRuntimeLength(fs.readFileSync(file))).toBe(runtimeLength);
  });

  test('passes an AppImage on the static runtime', () => {
    const { file } = appImage('No suitable fusermount binary found on the $PATH');
    expect(() => assertAppImageNeedsNoLibfuse2(file)).not.toThrow();
  });

  test('refuses an AppImage whose runtime loads libfuse2, and says which setting to keep', () => {
    const { file } = appImage('dlopen(): error loading libfuse.so.2');
    expect(() => assertAppImageNeedsNoLibfuse2(file)).toThrow(
      'HA Desktop Widget-4.3.0-linux-x86_64.AppImage is built on the AppImage runtime that needs libfuse2'
    );
    expect(() => assertAppImageNeedsNoLibfuse2(file)).toThrow('toolsets: appimage');
  });

  test('refuses a runtime that loads any shared library, such as a FUSE 3 one', () => {
    // Runners have libfuse3, so a launch there would pass while a system without it could not.
    const { file } = appImage('loads libfuse3.so.3', undefined, { programHeaders: [1, 3, 2] });
    expect(() => assertAppImageNeedsNoLibfuse2(file)).toThrow(
      'loads shared libraries from the system it starts on'
    );
    expect(() => assertAppImageNeedsNoLibfuse2(file)).toThrow('toolsets: appimage');
  });

  test('fails a runtime whose program headers run past its end', () => {
    const { file } = appImage('static runtime');
    const bytes = fs.readFileSync(file);
    bytes.writeUInt16LE(500, 0x38);
    fs.writeFileSync(file, bytes);
    expect(() => assertAppImageNeedsNoLibfuse2(file)).toThrow('cut off in its headers');
  });

  test('a release is refused before its AppImage is made runnable or started', () => {
    const { file } = appImage('dlopen(): error loading libfuse.so.2');
    fs.chmodSync(file, 0o644);
    // A beta has no Arch tarball, so the AppImage and the .deb are the whole release.
    const beta = file.replace('4.3.0', '4.3.0-beta.1');
    fs.renameSync(file, beta);
    fs.writeFileSync(path.join(folder, 'HA Desktop Widget-4.3.0-beta.1-linux-amd64.deb'), '');
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(() => smokeLaunchRelease(folder, '4.3.0-beta.1', 'linux')).toThrow('needs libfuse2');
    } finally {
      log.mockRestore();
    }
    // Launching it comes after making it executable, and neither happened.
    expect(fs.statSync(beta).mode & 0o111).toBe(0);
  });

  test('judges the runtime only: the app inside may name the library', () => {
    // The image holds the app's own files, which include documentation that mentions libfuse2.
    const { file } = appImage('static runtime', 'hsqs ... install libfuse.so.2 for older releases');
    expect(() => assertAppImageNeedsNoLibfuse2(file)).not.toThrow();
  });

  test.each([
    ['is not an ELF program', Buffer.from('#!/bin/sh\necho not an AppImage\n'.padEnd(80, ' '))],
    [
      'is a 32-bit program',
      Buffer.concat([Buffer.from('\x7fELF\x01\x01', 'latin1'), Buffer.alloc(80)]),
    ],
    [
      'has no section headers',
      Buffer.concat([Buffer.from('\x7fELF\x02\x01', 'latin1'), Buffer.alloc(80)]),
    ],
    ['is cut short', Buffer.from('\x7fELF', 'latin1')],
  ])('fails rather than passes a file that %s', (_name, content) => {
    const file = path.join(folder, 'broken.AppImage');
    fs.writeFileSync(file, content);
    expect(() => assertAppImageNeedsNoLibfuse2(file)).toThrow();
  });

  test('fails a file that ends inside its own runtime', () => {
    const { file, runtimeLength } = appImage('static runtime');
    fs.truncateSync(file, runtimeLength - 10);
    expect(() => assertAppImageNeedsNoLibfuse2(file)).toThrow('shorter than its own runtime');
  });

  test('the release workflow does not install libfuse2 for the launch, so the launch proves it too', () => {
    const release = fs.readFileSync(
      path.resolve(__dirname, '../../.github/workflows/release.yml'),
      'utf8'
    );
    expect(release).not.toMatch(/libfuse2/);
    // What the static runtime does need, and a desktop install has.
    expect(release).toMatch(/apt-get install -y fuse3 xvfb dbus/);
  });
});
