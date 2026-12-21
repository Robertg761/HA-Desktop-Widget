/** @jest-environment node */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  LAUNCHERS,
  assertWindowsProgramIsFor,
  appImageRuntimeLength,
  assertAppImageNeedsNoLibfuse2,
  planLaunches,
  removeRetainedWindowsProfiles,
  rpmSmokeCommand,
  smokeLaunchRelease,
  smokeLaunchRpm,
} = require('../../scripts/smoke-launch-release.cjs');

// What electron-builder leaves in dist/ before the publish job renames "HA Desktop Widget-".
const WINDOWS = [
  'HA Desktop Widget-4.3.0-win-x64-Setup.exe',
  'HA Desktop Widget-4.3.0-win-x64-Setup.exe.blockmap',
  'HA Desktop Widget-4.3.0-win-x64-Portable.exe',
  'latest.yml',
  'builder-debug.yml',
];
// What the build for Windows on Arm leaves there: the installer alone, with no portable build.
const WINDOWS_ARM64 = [
  'HA Desktop Widget-4.3.0-win-arm64-Setup.exe',
  'HA Desktop Widget-4.3.0-win-arm64-Setup.exe.blockmap',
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
  'HA Desktop Widget-4.3.0-linux-x86_64.rpm',
  'ha-desktop-widget-4.3.0-linux-x64.tar.gz',
  'PKGBUILD',
  'latest-linux.yml',
];
// What the build for 64-bit ARM leaves there. No Arch files: the Arch recipe is for x86_64.
const LINUX_ARM64 = [
  'HA Desktop Widget-4.3.0-linux-arm64.AppImage',
  'HA Desktop Widget-4.3.0-linux-arm64.deb',
  'HA Desktop Widget-4.3.0-linux-aarch64.rpm',
  'latest-linux-arm64.yml',
];

describe('release smoke launches', () => {
  test('launches the installer and the portable build on Windows', () => {
    expect(planLaunches('win32', WINDOWS, '4.3.0', 'x64')).toEqual([
      expect.objectContaining({ kind: 'nsis-setup', file: WINDOWS[0] }),
      expect.objectContaining({ kind: 'portable', file: WINDOWS[2] }),
    ]);
  });

  test('launches the arm64 installer, and nothing else, on a Windows on Arm runner', () => {
    expect(planLaunches('win32', WINDOWS_ARM64, '4.3.0', 'arm64')).toEqual([
      { kind: 'nsis-setup', label: 'Windows installer', file: WINDOWS_ARM64[0] },
    ]);
    // Windows on Arm would start the x64 files too, under emulation. They are another job's.
    const both = [...WINDOWS, ...WINDOWS_ARM64.slice(0, 2)];
    expect(planLaunches('win32', both, '4.3.0', 'arm64').map((launch) => launch.file)).toEqual([
      WINDOWS_ARM64[0],
    ]);
    expect(planLaunches('win32', both, '4.3.0', 'x64').map((launch) => launch.file)).toEqual([
      WINDOWS[0],
      WINDOWS[2],
    ]);
    // An x64 build does not pass as the arm64 one, or the other way round.
    expect(() => planLaunches('win32', WINDOWS, '4.3.0', 'arm64')).toThrow(
      'Expected one Windows installer for 4.3.0, found 0: none'
    );
    expect(() => planLaunches('win32', WINDOWS_ARM64, '4.3.0', 'x64')).toThrow(
      'Expected one Windows installer for 4.3.0, found 0: none'
    );
    expect(() => planLaunches('win32', both, '4.3.0', 'ia32')).toThrow(
      'No release files for win32 are built for ia32'
    );
  });

  test('launches the app from the disk image and from the update zip on macOS', () => {
    expect(planLaunches('darwin', MAC, '4.3.0')).toEqual([
      expect.objectContaining({ kind: 'dmg', file: MAC[0] }),
      expect.objectContaining({ kind: 'mac-zip', file: MAC[2] }),
    ]);
  });

  test('launches the AppImage, the .deb, the .rpm and, for a stable release, the Arch tarball on Linux', () => {
    expect(planLaunches('linux', LINUX, '4.3.0', 'x64').map((launch) => launch.kind)).toEqual([
      'appimage',
      'deb',
      'rpm',
      'arch-tarball',
    ]);
    const beta = LINUX.slice(0, 3).map((name) => name.replace('4.3.0', '4.3.0-beta.1'));
    expect(planLaunches('linux', beta, '4.3.0-beta.1', 'x64').map((launch) => launch.kind)).toEqual(
      ['appimage', 'deb', 'rpm']
    );
  });

  test.each([
    ['x64', LINUX],
    ['arm64', LINUX_ARM64],
  ])('parallel Linux launches cover every %s file exactly once', (arch, files) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-groups-'));
    const calls = [];
    const kinds = ['appimage', 'deb', 'rpm', 'arch-tarball'];
    const spies = kinds.map((kind) =>
      jest.spyOn(LAUNCHERS, kind).mockImplementation(() => calls.push(kind))
    );
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      for (const file of files) fs.writeFileSync(path.join(folder, file), '');
      const launch = (group) => smokeLaunchRelease(folder, '4.3.0', 'linux', arch, group);
      launch('fedora');
      expect(calls).toEqual(['rpm']);
      launch('host');
      expect(calls.sort()).toEqual(
        planLaunches('linux', files, '4.3.0', arch)
          .map((item) => item.kind)
          .sort()
      );
      expect(() => launch('unknown')).toThrow('Unknown Linux group');
      fs.unlinkSync(path.join(folder, files[0]));
      expect(() => launch('fedora')).toThrow('Expected one AppImage');
    } finally {
      for (const spy of spies) spy.mockRestore();
      log.mockRestore();
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  test('launches the arm64 AppImage, .deb and .rpm on a 64-bit ARM runner, stable or beta', () => {
    expect(planLaunches('linux', LINUX_ARM64, '4.3.0', 'arm64')).toEqual([
      { kind: 'appimage', label: 'AppImage', file: LINUX_ARM64[0] },
      { kind: 'deb', label: 'Debian package', file: LINUX_ARM64[1] },
      { kind: 'rpm', label: 'RPM package', file: LINUX_ARM64[2] },
    ]);
    const beta = LINUX_ARM64.map((name) => name.replace('4.3.0', '4.3.0-beta.1'));
    expect(
      planLaunches('linux', beta, '4.3.0-beta.1', 'arm64').map((launch) => launch.file)
    ).toEqual(beta.slice(0, 3));
  });

  test('launches only the files built for the processor it runs on', () => {
    const both = [...LINUX, ...LINUX_ARM64];
    expect(planLaunches('linux', both, '4.3.0', 'x64').map((launch) => launch.file)).toEqual(
      LINUX.slice(0, 4)
    );
    expect(planLaunches('linux', both, '4.3.0', 'arm64').map((launch) => launch.file)).toEqual(
      LINUX_ARM64.slice(0, 3)
    );
    // A build for one processor does not pass as the other's.
    expect(() => planLaunches('linux', LINUX, '4.3.0', 'arm64')).toThrow(
      'Expected one AppImage for 4.3.0, found 0: none'
    );
    expect(() => planLaunches('linux', LINUX_ARM64, '4.3.0', 'x64')).toThrow(
      'Expected one AppImage for 4.3.0, found 0: none'
    );
    expect(() => planLaunches('linux', both, '4.3.0', 'riscv64')).toThrow(
      'No release files for linux are built for riscv64'
    );
    // macOS has one set of files, launched whatever the runner's processor.
    expect(planLaunches('darwin', MAC, '4.3.0', 'arm64')).toHaveLength(2);
    expect(planLaunches('darwin', MAC, '4.3.0', 'x64')).toHaveLength(2);
  });

  test('fails when a format is missing, doubled or for another version', () => {
    expect(() => planLaunches('win32', WINDOWS.slice(1), '4.3.0', 'x64')).toThrow(
      'Expected one Windows installer for 4.3.0, found 0: none'
    );
    expect(() =>
      planLaunches('darwin', [...MAC, 'HA Desktop Widget-4.3.0-arm64-universal.dmg'], '4.3.0')
    ).toThrow('found 2');
    expect(() => planLaunches('linux', LINUX.slice(0, 3), '4.3.0', 'x64')).toThrow(
      'Expected one Arch tarball for 4.3.0'
    );
    expect(() => planLaunches('linux', LINUX.slice(0, 2), '4.3.0', 'x64')).toThrow(
      'Expected one RPM package for 4.3.0'
    );
    expect(() => planLaunches('win32', WINDOWS, '4.3.1', 'x64')).toThrow('found 0');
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

describe('the .rpm, which is installed and started on Fedora in a container', () => {
  const file = '/work/dist/HA Desktop Widget-4.3.0-linux-x86_64.rpm';
  const [command, args] = rpmSmokeCommand(file, '/tmp/result');
  const script = args.at(-1);

  test('runs the current Fedora, with the package and a folder for the result handed in', () => {
    expect(command).toBe('docker');
    expect(args.slice(0, 3)).toEqual(['run', '--rm', '--init']);
    expect(args).toContain('quay.io/fedora/fedora:latest');
    // The name has spaces, so the package is handed in under a plain one, read-only.
    expect(args).toContain(`${file}:/release/widget.rpm:ro`);
    expect(args).toContain('/tmp/result:/result');
    expect(args.slice(-3, -1)).toEqual(['bash', '-ec']);
  });

  test('lets Chromium build its sandbox from user namespaces, as on a real Fedora', () => {
    // Docker's default profiles refuse unshare(CLONE_NEWUSER) inside a container.
    expect(args.join(' ')).toContain('--security-opt seccomp=unconfined');
    expect(args.join(' ')).toContain('--security-opt apparmor=unconfined');
    expect(script).not.toContain('--no-sandbox');
  });

  test('installs with dnf, so a dependency Fedora cannot supply fails the release', () => {
    expect(script.split('\n')[0]).toBe('dnf install -y /release/widget.rpm');
  });

  // Xvfb brings Mesa and more, which would stand in for a library the package forgot to ask for.
  test('checks the app finds every library with the package alone, before anything else goes in', () => {
    const lines = script.split('\n');
    const check = lines.findIndex((line) => line.includes('ldd '));
    expect(lines[check]).toBe(
      `missing="$(ldd '/opt/HA Desktop Widget/home-assistant-widget' | grep 'not found' || true)"`
    );
    expect(lines.slice(check + 1, check + 6).join('\n')).toMatch(
      /^if \[ -n "\$missing" \]; then\n.*\n.*\n {2}exit 1\nfi$/
    );
    const tools = lines.findIndex((line) => line.includes('xorg-x11-server-Xvfb'));
    expect(check).toBeGreaterThan(0);
    expect(tools).toBeGreaterThan(check);
    // runuser is not in the base image.
    expect(lines[tools]).toBe('dnf install -y xorg-x11-server-Xvfb dbus-daemon util-linux');
  });

  test('starts the installed command as an ordinary user and takes its result', () => {
    expect(script).toContain('useradd --create-home smoke');
    expect(script).toContain(
      'runuser -u smoke -- env HA_WIDGET_SMOKE_TEST_RESULT=/result/result.txt xvfb-run -a dbus-run-session -- /usr/bin/home-assistant-widget --smoke-test'
    );
  });

  test('takes another image and more docker arguments, for a machine behind a proxy', () => {
    const [, custom] = rpmSmokeCommand(file, '/tmp/result', {
      image: 'local/fedora',
      dockerArgs: ['--network', 'host'],
    });
    expect(custom).toContain('local/fedora');
    expect(custom).not.toContain('quay.io/fedora/fedora:latest');
    expect(custom.indexOf('--network')).toBeLessThan(custom.indexOf('local/fedora'));
  });

  test('the release workflow gives the Linux launches time for the container', () => {
    const release = fs.readFileSync(
      path.resolve(__dirname, '../../.github/workflows/build-release.yml'),
      'utf8'
    );
    const step = release.slice(release.indexOf('- name: Smoke launch Linux release files'));
    expect(step).toContain('dist "$RELEASE_VERSION" host &');
    expect(step).toContain('dist "$RELEASE_VERSION" fedora\n          wait "$host"');
    expect(release).toContain('dnf install -y --downloadonly');
    expect(Number(/timeout-minutes: (\d+)/.exec(step)[1])).toBeGreaterThanOrEqual(15);
  });

  test('the release workflow installs rpmbuild and uploads the .rpm it builds', () => {
    const release = fs.readFileSync(
      path.resolve(__dirname, '../../.github/workflows/build-release.yml'),
      'utf8'
    );
    const job = release.split('\n  build-linux:\n')[1].split('\n  assemble-release:\n')[0];
    expect(job).toMatch(/sudo apt-get install -y [^\n]*\brpm\b/);
    expect(job.slice(job.indexOf('upload-artifact'))).toContain('dist/*.rpm\n');
  });
});

// The launch itself, with a stand-in for docker: a program that does what it is told through
// FAKE_DOCKER and records how it was called. It is a script with a #! line, so not on Windows.
(process.platform === 'win32' ? describe.skip : describe)('launching the .rpm', () => {
  let folder;
  let savedPath;
  const rpm = () => path.join(folder, 'HA Desktop Widget-4.3.0-linux-x86_64.rpm');
  const calls = () => JSON.parse(fs.readFileSync(path.join(folder, 'calls.json'), 'utf8'));

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rpm-launch-'));
    fs.writeFileSync(rpm(), 'rpm');
    const bin = path.join(folder, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'docker'),
      `#!${process.execPath}
const fs = require('fs');
const args = process.argv.slice(2);
const result = args[args.indexOf('--volume', args.indexOf('--volume') + 1) + 1].split(':')[0];
fs.writeFileSync(${JSON.stringify(path.join(folder, 'calls.json'))}, JSON.stringify({
  args,
  resultFolderMode: (fs.statSync(result).mode & 0o777).toString(8),
}));
const mode = process.env.FAKE_DOCKER;
if (mode === 'hang') setTimeout(() => {}, 20000);
else {
  if (mode !== 'no-result') fs.writeFileSync(result + '/result.txt', mode === 'bad-result' ? 'starting' : 'HA_WIDGET_SMOKE_TEST_OK\\n');
  process.exitCode = mode === 'exit-1' ? 1 : 0;
}
`,
      { mode: 0o755 }
    );
    savedPath = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
  });
  afterEach(() => {
    process.env.PATH = savedPath;
    delete process.env.FAKE_DOCKER;
    fs.rmSync(folder, { recursive: true, force: true });
  });

  test('passes when the container exits 0 and the app wrote its result', () => {
    expect(() => smokeLaunchRpm(rpm())).not.toThrow();
    const call = calls();
    expect(call.args).toContain(`${rpm()}:/release/widget.rpm:ro`);
    // The container's own user has to be able to write the result.
    expect(call.resultFolderMode).toBe('777');
    // The result folder is thrown away afterwards.
    const result = call.args[call.args.indexOf(`${rpm()}:/release/widget.rpm:ro`) + 2];
    expect(fs.existsSync(result.split(':')[0])).toBe(false);
  });

  test('is what the release launch does with an .rpm', () => {
    LAUNCHERS.rpm(rpm());
    expect(calls().args).toContain(`${rpm()}:/release/widget.rpm:ro`);
    process.env.FAKE_DOCKER = 'exit-1';
    expect(() => LAUNCHERS.rpm(rpm())).toThrow('on Fedora --smoke-test exited 1');
  });

  test('fails when the container fails, even with a result written', () => {
    process.env.FAKE_DOCKER = 'exit-1';
    expect(() => smokeLaunchRpm(rpm())).toThrow(
      'HA Desktop Widget-4.3.0-linux-x86_64.rpm on Fedora --smoke-test exited 1 with result "HA_WIDGET_SMOKE_TEST_OK"'
    );
  });

  test('fails when the app wrote no result, or not the one that says it started', () => {
    process.env.FAKE_DOCKER = 'no-result';
    expect(() => smokeLaunchRpm(rpm())).toThrow('exited 0 with result "(none)"');
    process.env.FAKE_DOCKER = 'bad-result';
    expect(() => smokeLaunchRpm(rpm())).toThrow('exited 0 with result "starting"');
  });

  test('stops a container that does not finish in time, and says so', () => {
    process.env.FAKE_DOCKER = 'hang';
    const started = Date.now();
    expect(() => smokeLaunchRpm(rpm(), { timeout: 1500 })).toThrow(
      'on Fedora did not finish within 2 seconds'
    );
    expect(Date.now() - started).toBeLessThan(15000);
    // The time limit is not a docker argument.
    expect(calls().args.join(' ')).not.toContain('timeout');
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
    // A beta has no Arch tarball, so the AppImage, the .deb and the .rpm are the whole release.
    const beta = file.replace('4.3.0', '4.3.0-beta.1');
    fs.renameSync(file, beta);
    fs.writeFileSync(path.join(folder, 'HA Desktop Widget-4.3.0-beta.1-linux-amd64.deb'), '');
    fs.writeFileSync(path.join(folder, 'HA Desktop Widget-4.3.0-beta.1-linux-x86_64.rpm'), '');
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(() => smokeLaunchRelease(folder, '4.3.0-beta.1', 'linux', 'x64')).toThrow(
        'needs libfuse2'
      );
    } finally {
      log.mockRestore();
    }
    // Launching it comes after making it executable, and neither happened.
    expect(fs.statSync(beta).mode & 0o111).toBe(0);
  });

  test('a release is looked through for the files of the processor it is told', () => {
    appImage('dlopen(): error loading libfuse.so.2');
    // Whatever processor the tests run on, these are x64 files and no others.
    expect(() => smokeLaunchRelease(folder, '4.3.0', 'linux', 'arm64')).toThrow(
      'Expected one AppImage for 4.3.0, found 0: none'
    );
    expect(() => smokeLaunchRelease(folder, '4.3.0', 'linux', 'riscv64')).toThrow(
      'No release files for linux are built for riscv64'
    );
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
      path.resolve(__dirname, '../../.github/workflows/build-release.yml'),
      'utf8'
    );
    expect(release).not.toMatch(/libfuse2/);
    // What the static runtime does need, and a desktop install has.
    expect(release).toMatch(/apt-get install -y fuse3 xvfb dbus/);
  });
});

/** The start of a Windows program built for `machine`. */
function windowsProgram(machine) {
  const file = Buffer.alloc(0x100);
  file.write('MZ', 0, 'latin1');
  file.writeUInt32LE(0x80, 0x3c);
  file.write('PE\0\0', 0x80, 'latin1');
  file.writeUInt16LE(machine, 0x84);
  return file;
}

describe('the build a Windows installer puts in place', () => {
  let folder;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-installed-'));
  });
  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const program = (machine) => {
    const file = path.join(folder, 'HA Desktop Widget.exe');
    fs.writeFileSync(file, windowsProgram(machine));
    return file;
  };

  test('passes when it is the one for the runner’s processor', () => {
    expect(() => assertWindowsProgramIsFor(program(0xaa64), 'arm64')).not.toThrow();
    expect(() => assertWindowsProgramIsFor(program(0x8664), 'x64')).not.toThrow();
  });

  // Windows on Arm starts an x64 app under emulation, so the launch alone would pass.
  test('fails an x64 build installed on Windows on Arm, and the other way round', () => {
    const x64 = program(0x8664);
    expect(() => assertWindowsProgramIsFor(x64, 'arm64')).toThrow(
      `The installer put a build for x64 in place, not one for arm64: ${x64}`
    );
    const arm64 = program(0xaa64);
    expect(() => assertWindowsProgramIsFor(arm64, 'x64')).toThrow(
      `The installer put a build for arm64 in place, not one for x64: ${arm64}`
    );
    expect(() => assertWindowsProgramIsFor(program(0x14c), 'x64')).toThrow(
      'a build for processor type 0x14c in place, not one for x64'
    );
  });

  test('fails a file that is not a program at all', () => {
    const file = path.join(folder, 'HA Desktop Widget.exe');
    fs.writeFileSync(file, 'not a program');
    expect(() => assertWindowsProgramIsFor(file, 'x64')).toThrow(
      `${file} is not a Windows program.`
    );
  });

  // The installer here is a script, which only Linux and macOS start by its first line.
  (process.platform === 'win32' ? test.skip : test)(
    'is read after the install and before the app is started, on the release’s own run',
    () => {
      const dist = path.join(folder, 'dist');
      const programs = path.join(folder, 'Programs', 'HA Desktop Widget');
      fs.mkdirSync(dist);
      // An x64 build behind the arm64 installer's name.
      fs.writeFileSync(path.join(folder, 'built.exe'), windowsProgram(0x8664));
      fs.writeFileSync(
        path.join(dist, 'HA Desktop Widget-4.3.0-win-arm64-Setup.exe'),
        `#!/bin/sh\n[ "$1" = /S ] || exit 9\nmkdir -p '${programs}'\ncp '${folder}/built.exe' '${programs}/HA Desktop Widget.exe'\n`,
        { mode: 0o755 }
      );
      const saved = process.env.LOCALAPPDATA;
      process.env.LOCALAPPDATA = folder;
      const log = jest.spyOn(console, 'log').mockImplementation(() => {});
      try {
        // Told it runs on Windows on Arm, whatever processor the tests run on: the build is
        // refused, and never started.
        expect(() => smokeLaunchRelease(dist, '4.3.0', 'win32', 'arm64')).toThrow(
          'The installer put a build for x64 in place, not one for arm64'
        );
        expect(fs.existsSync(path.join(programs, 'HA Desktop Widget.exe'))).toBe(true);
      } finally {
        log.mockRestore();
        if (saved === undefined) delete process.env.LOCALAPPDATA;
        else process.env.LOCALAPPDATA = saved;
      }
    }
  );
});

test('the separate Windows jobs together launch exactly the original downloads', () => {
  const whole = planLaunches('win32', WINDOWS, '4.3.0', 'x64');
  const separate = ['nsis-setup', 'portable'].flatMap((kind) =>
    planLaunches('win32', WINDOWS, '4.3.0', 'x64', kind)
  );
  expect(separate).toEqual(whole);
  expect(() => planLaunches('win32', [], '4.3.0', 'x64', 'portable')).toThrow();
  expect(() => planLaunches('win32', WINDOWS_ARM64, '4.3.0', 'arm64', 'portable')).toThrow();
  expect(() => planLaunches('linux', LINUX, '4.3.0', 'x64', 'deb')).toThrow();
});
