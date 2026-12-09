/** @jest-environment node */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  checkPackagedArch,
  elfMachine,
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
    expect(() => checkPackagedArch(folder, 'ia32')).toThrow('No Linux package is built for ia32');
  });
});

describe('where the check runs', () => {
  const read = (file) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');

  test('on each Linux build of a release, for the processor that build is for', () => {
    const release = read('.github/workflows/release.yml');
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
    expect(release).toContain('      - scripts/check-packaged-arch.cjs\n');
    expect(release).toContain('      - scripts/build-layer-shell-helper.cjs\n');
  });

  test('on the Linux app that CI packages, before it is launched', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toMatch(
      /\n {8}run: xvfb-run -a node scripts\/check-packaged-arch\.cjs dist\/linux-unpacked x64\n/
    );
    expect(ci.indexOf('check-packaged-arch.cjs')).toBeGreaterThan(
      ci.indexOf('- name: Package Linux app')
    );
    expect(ci.indexOf('check-packaged-arch.cjs')).toBeLessThan(
      ci.indexOf('- name: Smoke launch packaged Linux app')
    );
  });
});
