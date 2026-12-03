/** @jest-environment node */
const {
  planLaunches,
  removeRetainedWindowsProfiles,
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
