/** @jest-environment node */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  checkPackagedArch,
  elfMachine,
  peMachine,
  resolveNativeBuild,
} = require('../../scripts/check-packaged-arch.cjs');

const X86_64 = 62;
const ARM64 = 183;

/** The start of an ELF file built for `machine`. */
function elf(machine) {
  const head = Buffer.alloc(64);
  head.write('\x7fELF', 0, 'latin1');
  head[4] = 2; // 64-bit
  head[5] = 1; // little-endian
  head.writeUInt16LE(machine, 18);
  return head;
}

const UIOHOOK = 'resources/app.asar.unpacked/node_modules/uiohook-napi';

/** A packaged app for `machine`, as electron-builder leaves it unpacked. */
function writeApp(folder, machine, { compiledHook = machine } = {}) {
  const files = {
    'home-assistant-widget': elf(machine),
    'chrome-sandbox': elf(machine),
    'libffmpeg.so': elf(machine),
    'resources/app.asar': Buffer.from('not a program'),
    'resources/helpers/windowtolayer': elf(machine),
    'resources/helpers/windowtolayer-COPYING': Buffer.from('GPL'),
    [`${UIOHOOK}/package.json`]: Buffer.from('{"name":"uiohook-napi"}'),
    // uiohook-napi's ready-made builds: the one labelled arm64 is an x86-64 build.
    [`${UIOHOOK}/prebuilds/linux-x64/uiohook-napi.node`]: elf(X86_64),
    [`${UIOHOOK}/prebuilds/linux-arm64/uiohook-napi.node`]: elf(X86_64),
  };
  if (compiledHook) files[`${UIOHOOK}/build/Release/uiohook_napi.node`] = elf(compiledHook);
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), content);
  }
}

describe('the processor a packaged Linux app is built for', () => {
  let folder;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-packaged-'));
  });
  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  // A build machine with another processor than the package's, so nothing is loaded.
  const elsewhere = (arch) => ({
    hostArch: arch === 'x64' ? 'arm64' : 'x64',
    hostPlatform: 'linux',
  });

  test('reads the processor from an ELF file, and tells other files apart', () => {
    writeApp(folder, ARM64);
    expect(elfMachine(path.join(folder, 'home-assistant-widget'))).toBe(ARM64);
    expect(elfMachine(path.join(folder, 'resources/app.asar'))).toBeNull();
    fs.writeFileSync(path.join(folder, 'empty'), '');
    expect(elfMachine(path.join(folder, 'empty'))).toBeNull();
  });

  test.each([
    ['x64', X86_64],
    ['arm64', ARM64],
  ])('accepts an app built for %s throughout', (arch, machine) => {
    writeApp(folder, machine);
    expect(checkPackagedArch(folder, arch, elsewhere(arch))).toEqual([]);
  });

  test('accepts an x64 app without a compiled hook: its ready-made build is a real x64 one', () => {
    writeApp(folder, X86_64, { compiledHook: null });
    expect(checkPackagedArch(folder, 'x64', elsewhere('x64'))).toEqual([]);
  });

  test('fails an arm64 app without a compiled hook, whose ready-made build is for x86-64', () => {
    writeApp(folder, ARM64, { compiledHook: null });
    expect(checkPackagedArch(folder, 'arm64', elsewhere('arm64'))).toEqual([
      `The uiohook-napi build the app loads on arm64, ${UIOHOOK}/prebuilds/linux-arm64/uiohook-napi.node, is built for x86-64. ` +
        'The package needs one compiled for it: build it on a computer with that processor, with the rebuild step on.',
    ]);
  });

  test('fails an arm64 app whose hook was compiled on an x64 machine', () => {
    writeApp(folder, ARM64, { compiledHook: X86_64 });
    expect(checkPackagedArch(folder, 'arm64', elsewhere('arm64'))).toEqual([
      `${UIOHOOK}/build/Release/uiohook_napi.node is built for x86-64, not arm64.`,
      expect.stringContaining(
        `on arm64, ${UIOHOOK}/build/Release/uiohook_napi.node, is built for x86-64.`
      ),
    ]);
  });

  test('fails a program or library built for another processor', () => {
    writeApp(folder, ARM64);
    fs.writeFileSync(path.join(folder, 'libffmpeg.so'), elf(X86_64));
    fs.writeFileSync(path.join(folder, 'resources/helpers/windowtolayer'), elf(X86_64));
    expect(checkPackagedArch(folder, 'arm64', elsewhere('arm64'))).toEqual([
      'libffmpeg.so is built for x86-64, not arm64.',
      'resources/helpers/windowtolayer is built for x86-64, not arm64.',
    ]);
  });

  test('fails an app packed without the layer-shell helper', () => {
    writeApp(folder, X86_64);
    fs.rmSync(path.join(folder, 'resources/helpers/windowtolayer'));
    expect(checkPackagedArch(folder, 'x64', elsewhere('x64'))).toEqual([
      'resources/helpers/windowtolayer is missing.',
    ]);
  });

  test('starts nothing on a computer with another processor', () => {
    writeApp(folder, ARM64);
    const loadBuild = jest.fn();
    const runHelper = jest.fn();
    expect(
      checkPackagedArch(folder, 'arm64', { ...elsewhere('arm64'), loadBuild, runHelper })
    ).toEqual([]);
    expect(loadBuild).not.toHaveBeenCalled();
    expect(runHelper).not.toHaveBeenCalled();
  });

  test('fails an app without its own program, or with something else under its name', () => {
    writeApp(folder, X86_64);
    fs.rmSync(path.join(folder, 'home-assistant-widget'));
    expect(checkPackagedArch(folder, 'x64', elsewhere('x64'))).toEqual([
      'home-assistant-widget is missing.',
    ]);
    fs.writeFileSync(path.join(folder, 'home-assistant-widget'), '#!/bin/sh\nexec electron "$@"\n');
    fs.writeFileSync(path.join(folder, 'resources/helpers/windowtolayer'), 'not built');
    expect(checkPackagedArch(folder, 'x64', elsewhere('x64'))).toEqual([
      'home-assistant-widget is not a program.',
      'resources/helpers/windowtolayer is not a program.',
    ]);
  });

  test('fails an app without uiohook-napi, or with no build of it to load', () => {
    writeApp(folder, X86_64, { compiledHook: null });
    fs.rmSync(path.join(folder, UIOHOOK, 'prebuilds/linux-x64'), { recursive: true });
    expect(checkPackagedArch(folder, 'x64', elsewhere('x64'))).toEqual([
      // The loader's error, not the line of its source that threw it.
      expect.stringMatching(
        /^uiohook-napi has no build to load on x64: Error: No native build was found for platform=linux arch=x64 /
      ),
    ]);
    fs.rmSync(path.join(folder, UIOHOOK), { recursive: true });
    expect(checkPackagedArch(folder, 'x64', elsewhere('x64'))).toEqual([`${UIOHOOK} is missing.`]);
  });

  test('takes the compiled hook before the ready-made one, as the app’s loader does', () => {
    writeApp(folder, ARM64);
    const hook = path.join(folder, UIOHOOK);
    expect(path.relative(hook, resolveNativeBuild(hook, 'arm64'))).toBe(
      path.join('build', 'Release', 'uiohook_napi.node')
    );
    fs.rmSync(path.join(hook, 'build'), { recursive: true });
    expect(path.relative(hook, resolveNativeBuild(hook, 'arm64'))).toBe(
      path.join('prebuilds', 'linux-arm64', 'uiohook-napi.node')
    );
    expect(path.relative(hook, resolveNativeBuild(hook, 'x64'))).toBe(
      path.join('prebuilds', 'linux-x64', 'uiohook-napi.node')
    );
  });

  describe('on a computer with the package’s own processor', () => {
    // The helper in these apps is only the start of a program, so it is not started for real.
    const here = { hostArch: 'arm64', hostPlatform: 'linux', display: ':99', runHelper: () => {} };

    test('loads the hook, and passes when it loads', () => {
      writeApp(folder, ARM64);
      const loadBuild = jest.fn();
      expect(checkPackagedArch(folder, 'arm64', { ...here, loadBuild })).toEqual([]);
      expect(loadBuild).toHaveBeenCalledWith(
        path.join(folder, UIOHOOK, 'build/Release/uiohook_napi.node')
      );
    });

    test('fails when it does not load, with the loader’s own words', () => {
      writeApp(folder, ARM64);
      const loadBuild = () => {
        throw Object.assign(new Error('Command failed'), {
          stderr:
            'node:internal/modules/cjs/loader:1920\n  return process.dlopen(module, path);\n' +
            'Error: libXtst.so.6: cannot open shared object file: No such file or directory\n    at Object..node\n',
        });
      };
      expect(checkPackagedArch(folder, 'arm64', { ...here, loadBuild })).toEqual([
        `${UIOHOOK}/build/Release/uiohook_napi.node does not load: Error: libXtst.so.6: cannot open shared object file: No such file or directory`,
      ]);
    });

    test('asks for a display rather than passing without loading it', () => {
      writeApp(folder, ARM64);
      const loadBuild = jest.fn();
      expect(
        checkPackagedArch(folder, 'arm64', { ...here, display: undefined, loadBuild })
      ).toEqual([expect.stringContaining('run this check under xvfb-run')]);
      expect(loadBuild).not.toHaveBeenCalled();
    });

    test('starts the layer-shell helper, and passes when it starts', () => {
      writeApp(folder, ARM64);
      const runHelper = jest.fn();
      expect(
        checkPackagedArch(folder, 'arm64', { ...here, loadBuild: () => {}, runHelper })
      ).toEqual([]);
      expect(runHelper).toHaveBeenCalledWith(path.join(folder, 'resources/helpers/windowtolayer'));
    });

    test('fails when the helper does not start, with what it said', () => {
      writeApp(folder, ARM64);
      const runHelper = () => {
        throw Object.assign(new Error('Command failed'), {
          stderr: 'Segmentation fault (core dumped)\n',
        });
      };
      expect(
        checkPackagedArch(folder, 'arm64', { ...here, loadBuild: () => {}, runHelper })
      ).toEqual([
        'resources/helpers/windowtolayer does not start: Segmentation fault (core dumped)',
      ]);
    });

    test('does not start a helper built for another processor, which is reported as that', () => {
      writeApp(folder, ARM64);
      fs.writeFileSync(path.join(folder, 'resources/helpers/windowtolayer'), elf(X86_64));
      const runHelper = jest.fn();
      expect(
        checkPackagedArch(folder, 'arm64', { ...here, loadBuild: () => {}, runHelper })
      ).toEqual(['resources/helpers/windowtolayer is built for x86-64, not arm64.']);
      expect(runHelper).not.toHaveBeenCalled();
    });

    test('does not load a hook built for another processor', () => {
      writeApp(folder, ARM64, { compiledHook: null });
      const loadBuild = jest.fn();
      expect(checkPackagedArch(folder, 'arm64', { ...here, loadBuild })).toHaveLength(1);
      expect(loadBuild).not.toHaveBeenCalled();
    });
  });

  test('refuses a processor no package is built for', () => {
    writeApp(folder, X86_64);
    expect(() => checkPackagedArch(folder, 'ia32', { platform: 'linux' })).toThrow(
      'No Linux package is built for ia32'
    );
  });
});

const AMD64 = 0x8664;
const WIN_ARM64 = 0xaa64;
const X86_32 = 0x14c;

/** The start of a Windows program or library (a PE file) built for `machine`. */
function pe(machine) {
  const file = Buffer.alloc(0x100);
  file.write('MZ', 0, 'latin1');
  file.writeUInt32LE(0x80, 0x3c);
  file.write('PE\0\0', 0x80, 'latin1');
  file.writeUInt16LE(machine, 0x84);
  return file;
}

/** A packaged Windows app for `machine`, as electron-builder leaves it unpacked. */
function writeWindowsApp(folder, machine, { compiledHook = machine } = {}) {
  const files = {
    'HA Desktop Widget.exe': pe(machine),
    'ffmpeg.dll': pe(machine),
    'resources/app.asar': Buffer.from('not a program'),
    // NSIS's helper for an update that needs administrator rights: electron-builder puts it in
    // every package it makes an installer from, and it is a 32-bit x86 program on every processor.
    'resources/elevate.exe': pe(X86_32),
    [`${UIOHOOK}/package.json`]: Buffer.from('{"name":"uiohook-napi"}'),
    // uiohook-napi's ready-made builds for Windows are what their names say.
    [`${UIOHOOK}/prebuilds/win32-x64/uiohook-napi.node`]: pe(AMD64),
    [`${UIOHOOK}/prebuilds/win32-arm64/uiohook-napi.node`]: pe(WIN_ARM64),
  };
  if (compiledHook) files[`${UIOHOOK}/build/Release/uiohook_napi.node`] = compiledHook;
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), Buffer.isBuffer(content) ? content : pe(content));
  }
}

describe('the processor a packaged Windows app is built for', () => {
  let folder;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-packaged-win-'));
  });
  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  // A build machine that could not load the package's hook, so nothing is loaded.
  const elsewhere = { platform: 'win32', hostPlatform: 'linux', hostArch: 'x64' };

  test('reads the processor from a Windows program, and tells other files apart', () => {
    writeWindowsApp(folder, WIN_ARM64);
    expect(peMachine(path.join(folder, 'HA Desktop Widget.exe'))).toBe(WIN_ARM64);
    expect(peMachine(path.join(folder, 'resources/app.asar'))).toBeNull();
    // "MZ" alone does not make a program, and neither does a header that points past the end.
    fs.writeFileSync(path.join(folder, 'short'), 'MZ');
    expect(peMachine(path.join(folder, 'short'))).toBeNull();
    const astray = pe(AMD64);
    astray.writeUInt32LE(0x7fffffff, 0x3c);
    fs.writeFileSync(path.join(folder, 'astray'), astray);
    expect(peMachine(path.join(folder, 'astray'))).toBeNull();
    // Each reader only knows its own kind of file.
    expect(elfMachine(path.join(folder, 'HA Desktop Widget.exe'))).toBeNull();
  });

  test('takes a file for a Windows program only when every mark of one is there', () => {
    const write = (name, change) => {
      const file = pe(AMD64);
      const changed = change(file) || file;
      fs.writeFileSync(path.join(folder, name), changed);
      return peMachine(path.join(folder, name));
    };
    expect(write('whole', () => {})).toBe(AMD64);
    // An old DOS program starts "MZ" too, and its header points at something else.
    expect(write('dos', (file) => void file.write('NE\0\0', 0x80, 'latin1'))).toBeNull();
    // "PE\0\0" in the right place of a file that does not start as a program.
    expect(write('no-mz', (file) => void file.write('ZM', 0, 'latin1'))).toBeNull();
    // Cut off right after "PE\0\0": there is no processor to read, which is not processor 0.
    expect(write('cut', (file) => file.subarray(0, 0x84))).toBeNull();
  });

  test('knows the ready-made Windows builds uiohook-napi ships for what they are', () => {
    const prebuilds = path.resolve(__dirname, '../../node_modules/uiohook-napi/prebuilds');
    expect(peMachine(path.join(prebuilds, 'win32-x64/uiohook-napi.node'))).toBe(AMD64);
    // Unlike the one it labels linux-arm64, this one is built for ARM.
    expect(peMachine(path.join(prebuilds, 'win32-arm64/uiohook-napi.node'))).toBe(WIN_ARM64);
  });

  test.each([
    ['x64', AMD64],
    ['arm64', WIN_ARM64],
  ])('accepts an app built for %s throughout, with a compiled hook or without', (arch, machine) => {
    writeWindowsApp(folder, machine);
    expect(checkPackagedArch(folder, arch, elsewhere)).toEqual([]);
    fs.rmSync(path.join(folder, UIOHOOK, 'build'), { recursive: true });
    expect(checkPackagedArch(folder, arch, elsewhere)).toEqual([]);
  });

  test('fails an arm64 app that carries x64 programs', () => {
    writeWindowsApp(folder, WIN_ARM64);
    fs.writeFileSync(path.join(folder, 'HA Desktop Widget.exe'), pe(AMD64));
    fs.writeFileSync(path.join(folder, 'ffmpeg.dll'), pe(X86_32));
    expect(checkPackagedArch(folder, 'arm64', elsewhere)).toEqual([
      'HA Desktop Widget.exe is built for x64, not arm64.',
      'ffmpeg.dll is built for 32-bit x86, not arm64.',
    ]);
  });

  test.each([
    ['x64', AMD64, WIN_ARM64, 'arm64'],
    ['arm64', WIN_ARM64, AMD64, 'x64'],
  ])(
    'takes the 32-bit elevate helper of a real %s installer build, there and nowhere else',
    (arch, machine, other, otherName) => {
      writeWindowsApp(folder, machine);
      const elevate = path.join(folder, 'resources/elevate.exe');
      expect(peMachine(elevate)).toBe(X86_32);
      expect(checkPackagedArch(folder, arch, elsewhere)).toEqual([]);
      // One built for the package's own processor would do as well.
      fs.writeFileSync(elevate, pe(machine));
      expect(checkPackagedArch(folder, arch, elsewhere)).toEqual([]);
      // The other 64-bit processor's would not, and neither does a 32-bit program anywhere else.
      fs.writeFileSync(elevate, pe(other));
      fs.writeFileSync(path.join(folder, 'elevate.exe'), pe(X86_32));
      fs.mkdirSync(path.join(folder, 'resources/more'));
      fs.writeFileSync(path.join(folder, 'resources/more/elevate.exe'), pe(X86_32));
      expect(checkPackagedArch(folder, arch, elsewhere).sort()).toEqual([
        `elevate.exe is built for 32-bit x86, not ${arch}.`,
        `resources/elevate.exe is built for ${otherName}, not ${arch}.`,
        `resources/more/elevate.exe is built for 32-bit x86, not ${arch}.`,
      ]);
    }
  );

  test('has no such helper to excuse in a Linux package', () => {
    const linux = path.join(folder, 'linux');
    writeApp(linux, X86_64);
    fs.mkdirSync(path.join(linux, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(linux, 'resources/elevate.exe'), pe(X86_32));
    expect(checkPackagedArch(linux, 'x64', { platform: 'linux', hostPlatform: 'win32' })).toEqual([
      'resources/elevate.exe is built for Windows, not Linux.',
    ]);
  });

  test('fails an arm64 app whose hook was compiled for x64', () => {
    writeWindowsApp(folder, WIN_ARM64, { compiledHook: AMD64 });
    expect(checkPackagedArch(folder, 'arm64', elsewhere)).toEqual([
      `${UIOHOOK}/build/Release/uiohook_napi.node is built for x64, not arm64.`,
      expect.stringContaining(
        `on arm64, ${UIOHOOK}/build/Release/uiohook_napi.node, is built for x64.`
      ),
    ]);
  });

  test('fails an app that carries a hook compiled on Linux, which its loader takes first', () => {
    writeWindowsApp(folder, WIN_ARM64, { compiledHook: elf(ARM64) });
    expect(checkPackagedArch(folder, 'arm64', elsewhere)).toEqual([
      `${UIOHOOK}/build/Release/uiohook_napi.node is built for Linux, not Windows.`,
      expect.stringContaining(
        `on arm64, ${UIOHOOK}/build/Release/uiohook_napi.node, is not a Windows native module.`
      ),
    ]);
  });

  test('fails an app without its program, or without uiohook-napi', () => {
    writeWindowsApp(folder, AMD64);
    fs.rmSync(path.join(folder, 'HA Desktop Widget.exe'));
    fs.rmSync(path.join(folder, UIOHOOK), { recursive: true });
    expect(checkPackagedArch(folder, 'x64', elsewhere)).toEqual([
      'HA Desktop Widget.exe is missing.',
      `${UIOHOOK} is missing.`,
    ]);
  });

  test('asks its loader for the Windows build, on any build machine', () => {
    writeWindowsApp(folder, WIN_ARM64, { compiledHook: null });
    const hook = path.join(folder, UIOHOOK);
    expect(path.relative(hook, resolveNativeBuild(hook, 'arm64', 'win32'))).toBe(
      path.join('prebuilds', 'win32-arm64', 'uiohook-napi.node')
    );
    expect(path.relative(hook, resolveNativeBuild(hook, 'x64', 'win32'))).toBe(
      path.join('prebuilds', 'win32-x64', 'uiohook-napi.node')
    );
  });

  describe('on a Windows computer with the package’s own processor', () => {
    const here = { platform: 'win32', hostPlatform: 'win32', hostArch: 'arm64' };

    test('loads the hook, and needs no display for it', () => {
      writeWindowsApp(folder, WIN_ARM64);
      const loadBuild = jest.fn();
      expect(
        checkPackagedArch(folder, 'arm64', { ...here, display: undefined, loadBuild })
      ).toEqual([]);
      expect(loadBuild).toHaveBeenCalledWith(
        path.join(folder, UIOHOOK, 'build/Release/uiohook_napi.node')
      );
    });

    test('fails when the hook does not load', () => {
      writeWindowsApp(folder, WIN_ARM64);
      const loadBuild = () => {
        throw Object.assign(new Error('Command failed'), {
          stderr: 'Error: The specified module could not be found.\n    at Object..node\n',
        });
      };
      expect(checkPackagedArch(folder, 'arm64', { ...here, loadBuild })).toEqual([
        `${UIOHOOK}/build/Release/uiohook_napi.node does not load: Error: The specified module could not be found.`,
      ]);
    });

    test('does not load an x64 package’s hook on an ARM computer', () => {
      writeWindowsApp(folder, AMD64);
      const loadBuild = jest.fn();
      expect(checkPackagedArch(folder, 'x64', { ...here, loadBuild })).toEqual([]);
      expect(loadBuild).not.toHaveBeenCalled();
    });
  });

  test('does not load a Windows package’s hook on Linux, or a Linux one on Windows', () => {
    writeWindowsApp(folder, AMD64);
    const loadBuild = jest.fn();
    expect(
      checkPackagedArch(folder, 'x64', {
        platform: 'win32',
        hostPlatform: 'linux',
        hostArch: 'x64',
        display: ':99',
        loadBuild,
      })
    ).toEqual([]);
    expect(loadBuild).not.toHaveBeenCalled();
  });

  test('refuses a processor no installer is built for', () => {
    writeWindowsApp(folder, AMD64);
    expect(() => checkPackagedArch(folder, 'ia32', elsewhere)).toThrow(
      'No Windows package is built for ia32: only x64 and arm64.'
    );
    expect(() => checkPackagedArch(folder, 'x64', { platform: 'darwin' })).toThrow(
      'No check is known for darwin packages: only linux and win32.'
    );
  });
});

describe('where the check runs', () => {
  const read = (file) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');

  test('on each Linux build of a release, for the processor that build is for', () => {
    const release = read('.github/workflows/build-release.yml');
    const job = release.split('\n  build-linux:\n')[1].split('\n  assemble-release:\n')[0];
    // The whole line: nothing after it that would let a failed check pass.
    expect(job).toMatch(
      /\n {10}xvfb-run -a node scripts\/check-packaged-arch\.cjs "dist\/\$UNPACKED" "\$BUILD_ARCH"\n/
    );
    // In the step that is given the processor and the folder of this job.
    const step = job.slice(job.indexOf('- name: Smoke launch Linux release files'));
    const untilRun = step.slice(0, step.indexOf('run: |'));
    expect(untilRun).toContain('BUILD_ARCH: ${{ matrix.arch }}');
    expect(untilRun).toContain('UNPACKED: ${{ matrix.unpacked }}');
    expect(job).toMatch(/- arch: x64\n(?: {12}.*\n)*? {12}unpacked: linux-unpacked\n/);
    expect(job).toMatch(/- arch: arm64\n(?: {12}.*\n)*? {12}unpacked: linux-arm64-unpacked\n/);
    // Before the files are launched and uploaded, and a pull request that changes it rehearses it.
    expect(job.indexOf('check-packaged-arch.cjs "dist')).toBeLessThan(
      job.indexOf('node scripts/smoke-launch-release.cjs')
    );
    expect(job.indexOf('check-packaged-arch.cjs "dist')).toBeLessThan(
      job.indexOf('upload-artifact')
    );
    expect(read('.github/workflows/release.yml')).toContain(
      '      - scripts/check-packaged-arch.cjs\n'
    );
    expect(read('.github/workflows/release.yml')).toContain(
      '      - scripts/build-layer-shell-helper.cjs\n'
    );
  });

  test('on each Windows build of a release, for the processor that build is for', () => {
    const release = read('.github/workflows/build-release.yml');
    const job = release.split('\n  build:\n')[1].split('\n  build-mac:\n')[0];
    // The whole line: nothing after it that would let a failed check pass.
    const step = job.slice(
      job.indexOf('- name: Check the packaged app is built for its processor')
    );
    expect(step.slice(0, step.indexOf('\n\n'))).toBe(
      [
        '- name: Check the packaged app is built for its processor throughout',
        '        env:',
        '          BUILD_ARCH: ${{ matrix.arch }}',
        '          UNPACKED: ${{ matrix.unpacked }}',
        '        run: node scripts/check-packaged-arch.cjs "dist/$env:UNPACKED" "$env:BUILD_ARCH"',
      ].join('\n')
    );
    expect(job).toMatch(/- arch: x64\n(?: {12}.*\n)*? {12}unpacked: win-unpacked\n/);
    expect(job).toMatch(/- arch: arm64\n(?: {12}.*\n)*? {12}unpacked: win-arm64-unpacked\n/);
    expect(job.indexOf('check-packaged-arch.cjs "dist')).toBeLessThan(
      job.indexOf('node scripts/smoke-launch-release.cjs')
    );
    expect(job.indexOf('check-packaged-arch.cjs "dist')).toBeLessThan(
      job.indexOf('upload-artifact')
    );
  });

  test('on the Linux app that CI packages, before it is launched', () => {
    const ci = read('.github/workflows/ci.yml');
    const line =
      '\n        run: xvfb-run -a node scripts/check-packaged-arch.cjs dist/linux-unpacked x64\n';
    expect(ci).toContain(line);
    expect(ci.indexOf(line)).toBeGreaterThan(ci.indexOf('- name: Package Linux app'));
    expect(ci.indexOf(line)).toBeLessThan(ci.indexOf('- name: Smoke launch packaged Linux app'));
  });

  // The one place the check meets real Windows programs before a release is built.
  test('on the Windows app that CI packages, before it is launched', () => {
    const ci = read('.github/workflows/ci.yml');
    const line = '\n        run: node scripts/check-packaged-arch.cjs dist/win-unpacked x64\n';
    expect(ci).toContain(line);
    expect(ci.indexOf(line)).toBeGreaterThan(ci.indexOf('- name: Package Windows app'));
    expect(ci.indexOf(line)).toBeLessThan(ci.indexOf('- name: Smoke launch packaged Windows app'));
  });
});

describe('the check from the command line', () => {
  const script = path.resolve(__dirname, '../../scripts/check-packaged-arch.cjs');
  let folder;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-packaged-cli-'));
  });
  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  // A processor this computer is not, so that nothing in the stand-in package is started.
  const arch = process.arch === 'arm64' ? 'x64' : 'arm64';

  test('takes a package for the system it is told', () => {
    writeWindowsApp(folder, arch === 'arm64' ? WIN_ARM64 : AMD64);
    const checked = run(folder, arch, 'win32');
    expect(checked.stderr).toBe('');
    expect(checked.stdout).toContain(`is built for ${arch} throughout`);
    expect(checked.status).toBe(0);
    const asLinux = run(folder, arch, 'linux');
    expect(asLinux.status).toBe(1);
    expect(asLinux.stderr).toContain('HA Desktop Widget.exe is built for Windows, not Linux.');
  });

  test('takes it for a package of this computer’s system when it is told none', () => {
    const ownSystem = { linux: writeApp, win32: writeWindowsApp }[process.platform];
    if (!ownSystem) {
      // macOS packages have a check of their own (the universal build's, in the release workflow).
      expect(run(folder, arch).stderr).toContain(
        `No check is known for ${process.platform} packages`
      );
      return;
    }
    const machines = {
      linux: { x64: X86_64, arm64: ARM64 },
      win32: { x64: AMD64, arm64: WIN_ARM64 },
    };
    ownSystem(folder, machines[process.platform][arch]);
    const checked = run(folder, arch);
    expect(checked.stderr).toBe('');
    expect(checked.status).toBe(0);
  });

  test('says how it is used when it is given too little or too much', () => {
    for (const args of [[], [folder], [folder, 'x64', 'win32', 'more']]) {
      const refused = run(...args);
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain(
        'Usage: node scripts/check-packaged-arch.cjs <unpacked app folder> <x64|arm64> [linux|win32]'
      );
    }
  });
});
