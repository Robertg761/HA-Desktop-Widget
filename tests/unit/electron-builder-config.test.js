/** @jest-environment node */
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const root = path.resolve(__dirname, '../..');
const config = yaml.load(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'));
const buildFile = (...parts) => path.join(root, 'build', ...parts);

/** Width and height from a PNG's header. */
function pngSize(file) {
  const header = fs.readFileSync(file).subarray(0, 24);
  expect(header.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

/** The size of every image in an .ico file, from its directory. */
function icoSizes(file) {
  const data = fs.readFileSync(file);
  const count = data.readUInt16LE(4);
  return Array.from({ length: count }, (_, index) => data[6 + index * 16] || 256);
}

/** An 8-bit RGBA PNG decoded far enough to read single pixels. */
function readPng(file) {
  const zlib = require('zlib');
  const data = fs.readFileSync(file);
  let offset = 8;
  const idat = [];
  let header = null;
  while (offset < data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.subarray(offset + 4, offset + 8).toString('ascii');
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') header = body;
    if (type === 'IDAT') idat.push(body);
    offset += 12 + length;
  }
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  expect(header[8]).toBe(8);
  expect(header[9]).toBe(6); // RGBA
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4 + 1;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * stride];
    const row = Buffer.from(raw.subarray(y * stride + 1, (y + 1) * stride));
    const previous = rows[y - 1] || Buffer.alloc(row.length);
    for (let x = 0; x < row.length; x += 1) {
      const a = x >= 4 ? row[x - 4] : 0;
      const b = previous[x];
      const c = x >= 4 ? previous[x - 4] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[x] = (row[x] + add) & 255;
    }
    rows.push(row);
  }
  return {
    width,
    height,
    alphaAt: (x, y) => rows[y][x * 4 + 3],
    rgbAt: (x, y) => [...rows[y].subarray(x * 4, x * 4 + 3)],
  };
}

const positives = (list) => list.filter((entry) => !entry.startsWith('!'));
const negatives = (list) => list.filter((entry) => entry.startsWith('!'));

/**
 * The configuration as electron-builder holds it once loaded. Its getConfig ends in doMergeConfigs,
 * which turns the top-level `files` into a file set of its own and leaves each platform's list as
 * written, and how the two combine follows from that. The YAML alone does not show it.
 */
function loadedConfig() {
  const { doMergeConfigs } = require('app-builder-lib/out/util/config/config');
  const text = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
  return doMergeConfigs([yaml.load(text)]);
}

/**
 * The matchers electron-builder packs the app's own files with on a platform, as its
 * getMainFileMatchers builds them from the loaded configuration. Each one is a file set, and the
 * app gets the files of all of them. The first also carries electron-builder's own exclusions.
 */
function mainFileMatchers(platform) {
  const { getMainFileMatchers } = require('app-builder-lib/out/fileMatcher');
  const loaded = loadedConfig();
  const packager = {
    info: {
      debugLogger: { isEnabled: false, add() {} },
      projectDir: root,
      buildResourcesDir: 'build',
      config: loaded,
      isPrepackedAppAsar: false,
    },
  };
  return getMainFileMatchers(
    root,
    path.join(root, 'dist', 'app'),
    (value) => value,
    loaded[platform],
    packager,
    path.join(root, 'dist'),
    false
  );
}

/** The patterns of the first matcher, which holds the platform's own list. */
const effectivePatterns = (platform) => mainFileMatchers(platform)[0].patterns;

/**
 * The app files electron-builder packs on a platform, relative to the repository: the folder walked
 * once per matcher by its own computeFileSets, which is what the asar is made from. node_modules
 * is collected separately (see packedFiles).
 */
async function packedAppFiles(platform) {
  const { computeFileSets } = require('app-builder-lib/out/util/appFileCopier');
  const platformPackager = { info: { areNodeModulesHandledExternally: false } };
  const fileSets = await computeFileSets(mainFileMatchers(platform), null, platformPackager, false);
  const files = fileSets.flatMap((set) => set.files.filter((file) => set.metadata.has(file)));
  return [...new Set(files.map((file) => path.relative(root, file).split(path.sep).join('/')))];
}

/**
 * The files of an installed package that electron-builder packs on a platform, relative to the
 * package: its folder walked the way app-builder-lib's NodeModuleCopyHelper walks it, through the
 * matcher getNodeModuleFileMatcher builds from the top-level and the platform `files`. A folder the
 * matcher refuses is not entered. electron-builder also leaves out a few names on its own
 * (binding.gyp, a README, test folders), which this does not repeat.
 */
function packedFiles(packageName, platform) {
  const { getNodeModuleFileMatcher } = require('app-builder-lib/out/fileMatcher');
  const loaded = loadedConfig();
  const filter = getNodeModuleFileMatcher(
    root,
    path.join(root, 'dist', 'app'),
    (value) => value,
    loaded[platform],
    { config: loaded, debugLogger: { isEnabled: false, add() {} } }
  ).createFilter();
  const packageDir = path.join(root, 'node_modules', ...packageName.split('/'));
  const packed = [];
  const walk = (relative) => {
    for (const name of fs.readdirSync(path.join(packageDir, relative)).sort()) {
      const entry = relative ? `${relative}/${name}` : name;
      const file = path.join(packageDir, ...entry.split('/'));
      const stat = fs.lstatSync(file);
      // The path the package has inside the app, which is what the patterns are written against.
      stat.moduleFullFilePath = `node_modules/${packageName}/${entry}`;
      if (!filter(file, stat)) continue;
      if (stat.isDirectory()) walk(entry);
      else packed.push(entry);
    }
  };
  walk('');
  return packed;
}

describe('what the packages contain', () => {
  // Once electron-builder has loaded the configuration, the top-level `files` is one file set and a
  // platform's list another, and the app is packed from both. A set that holds only exclusions
  // packs everything but them: the tests, internal docs, the website and the vendored sources. So
  // each platform list names package.json too, and the top-level allowlist bounds the rest.
  it.each(['linux', 'mac', 'win'])(
    'packs only the allowlisted app files on %s',
    async (platform) => {
      const { Minimatch } = require('minimatch');
      const allowlist = positives(config.files).map((entry) => new Minimatch(entry, { dot: true }));
      const packed = await packedAppFiles(platform);
      expect(packed).toEqual(
        expect.arrayContaining(['index.html', 'main.js', 'package.json', 'src/i18n-main.cjs'])
      );
      expect(packed.filter((file) => !allowlist.some((pattern) => pattern.match(file)))).toEqual(
        []
      );
      // No matcher is the "everything but" that a list of exclusions alone turns into.
      for (const matcher of mainFileMatchers(platform)) {
        expect(matcher.patterns).not.toContain('**/*');
        expect(positives(matcher.patterns).length).toBeGreaterThan(0);
      }
    },
    // The first walk also loads app-builder-lib, which takes seconds on a busy machine.
    30000
  );

  it('gives each platform list package.json and exclusions, so the allowlist bounds the rest', () => {
    expect(positives(config.files).length).toBeGreaterThan(0);
    for (const platform of ['linux', 'mac', 'win']) {
      expect(positives(config[platform].files)).toEqual(['package.json']);
    }
  });

  it('strips the same D-Bus packages from macOS and Windows, whose two lists differ only in uiohook', () => {
    // YAML cannot join two lists, so each platform holds its own copy of the dbus-next list.
    const dbusPart = (list) => list.filter((entry) => !entry.includes('/uiohook-napi/'));
    expect(dbusPart(config.mac.files).length).toBeGreaterThan(10);
    expect(dbusPart(config.win.files)).toEqual(dbusPart(config.mac.files));
    for (const platform of ['mac', 'win', 'linux']) {
      for (const entry of config[platform].files.filter((item) =>
        item.includes('/uiohook-napi/')
      )) {
        expect(entry).toMatch(
          /^!node_modules\/uiohook-napi\/prebuilds\/[a-z0-9]+-[a-z0-9*]+\/\*\*\/\*$/
        );
      }
    }
  });

  it('strips the Linux-only D-Bus library from both, and only from them', () => {
    for (const platform of ['mac', 'win']) {
      expect(negatives(config[platform].files)).toContain('!node_modules/dbus-next/**/*');
      expect(effectivePatterns(platform)).toContain('!node_modules/dbus-next/**/*');
    }
    expect(negatives(config.files).some((entry) => entry.includes('dbus-next'))).toBe(false);
    expect(effectivePatterns('linux')).not.toContain('!node_modules/dbus-next/**/*');
  });

  it('lists nothing from the repository that is not an app file', () => {
    const wanted = positives(config.files).map((entry) => entry.split('/')[0]);
    for (const folder of ['tests', 'docs', 'website', 'vendor', 'scripts', 'development']) {
      expect(wanted).not.toContain(folder);
    }
  });

  it('includes the icon the Linux window and launcher use at run time', () => {
    const { getAppIconPath } = require('../../src/platform.cjs');
    for (const platform of ['linux', 'win32', 'darwin']) {
      const relative = path
        .relative(root, getAppIconPath(root, platform))
        .split(path.sep)
        .join('/');
      expect(config.files).toContain(relative);
    }
  });

  it('only lists files and folders that exist', () => {
    // The two bundles are written by the vite builds, which CI runs after the tests, so they are
    // checked against the build configs instead of the disk.
    const buildOutputs = {
      'dist-renderer': 'vite.config.js',
      'dist-preload': 'vite.preload.config.js',
    };
    for (const entry of positives(config.files)) {
      const base = entry.replace(/\/\*\*\/\*$/, '');
      if (buildOutputs[base]) {
        const viteConfig = fs.readFileSync(path.join(root, buildOutputs[base]), 'utf8');
        expect(viteConfig).toContain(`outDir: '${base}'`);
        continue;
      }
      expect(fs.existsSync(path.join(root, base))).toBe(true);
    }
  });
});

describe('the icons that ship', () => {
  it('rounds the Linux icons, which sit beside other apps in an icon theme', () => {
    for (const file of fs.readdirSync(buildFile('icons'))) {
      const pixels = readPng(buildFile('icons', file));
      expect(pixels.alphaAt(0, 0)).toBeLessThan(16);
      expect(pixels.alphaAt(pixels.width - 1, pixels.height - 1)).toBeLessThan(16);
      expect(pixels.alphaAt(pixels.width >> 1, pixels.height >> 1)).toBe(255);
    }
  });

  it('gives Linux a standard hicolor size set, not one odd-sized file', () => {
    expect(config.linux.icon).toBe('build/icons');
    const files = fs.readdirSync(buildFile('icons')).sort();
    expect(files).toEqual(
      ['128x128', '16x16', '256x256', '32x32', '48x48', '512x512', '64x64']
        .map((s) => `${s}.png`)
        .sort()
    );
    for (const file of files) {
      const size = Number(file.split('x')[0]);
      expect(pngSize(buildFile('icons', file))).toEqual({ width: size, height: size });
    }
  });

  it('keeps the Windows icon frames it had and adds the ones 125% and 150% scaling ask for', () => {
    const sizes = icoSizes(buildFile('icon.ico')).sort((a, b) => a - b);
    expect(sizes).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256]);
  });

  it('gives macOS a large enough source for its icon set', () => {
    expect(config.mac.icon).toBe('build/icon-mac.png');
    const { width, height } = pngSize(buildFile('icon-mac.png'));
    expect(width).toBe(1024);
    expect(height).toBe(1024);
  });

  it("draws the macOS icon on Apple's grid, with clear corners and margin", () => {
    // The corner and the outer margin must be transparent, the middle opaque.
    const { alphaAt } = readPng(buildFile('icon-mac.png'));
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(1023, 1023)).toBe(0);
    expect(alphaAt(40, 512)).toBe(0); // inside the 100 px margin
    expect(alphaAt(512, 512)).toBe(255);
    expect(alphaAt(110, 110)).toBe(0); // the body's corner is rounded away
    expect(alphaAt(512, 110)).toBe(255); // the middle of its top edge is not
  });

  it('ships a monochrome template image for the macOS menu bar at both densities', () => {
    expect(pngSize(buildFile('trayTemplate.png'))).toEqual({ width: 22, height: 22 });
    expect(pngSize(buildFile('trayTemplate@2x.png'))).toEqual({ width: 44, height: 44 });
    // A template image is black with alpha: the menu bar supplies the colour.
    for (const file of ['trayTemplate.png', 'trayTemplate@2x.png']) {
      const pixels = readPng(buildFile(file));
      let drawn = 0;
      for (let y = 0; y < pixels.height; y += 1) {
        for (let x = 0; x < pixels.width; x += 1) {
          if (pixels.alphaAt(x, y) > 0) {
            drawn += 1;
            expect(pixels.rgbAt(x, y)).toEqual([0, 0, 0]);
          }
        }
      }
      expect(drawn).toBeGreaterThan(30);
    }
    for (const entry of ['build/trayTemplate.png', 'build/trayTemplate@2x.png']) {
      expect(config.files).toContain(entry);
    }
  });
});

describe('package metadata', () => {
  it('gives the .deb a summary and a maintainer with an address', () => {
    expect(config.linux.synopsis).toMatch(/\S/);
    expect(config.linux.maintainer).toMatch(/^[^<>]+ <[^<>@\s]+@[^<>@\s]+>$/);
  });

  // The older AppImage runtime needs libfuse2, which Ubuntu stopped installing with 22.04 and
  // renamed in 24.04: a double-clicked AppImage did nothing there. The static runtime carries its
  // own FUSE code.
  it('builds the AppImage on the static runtime, which starts without libfuse2', () => {
    expect(config.toolsets).toEqual({ appimage: '1.0.3' });
    // The installed electron-builder has to know that toolset, or it falls back or fails.
    const known = fs.readFileSync(
      path.join(root, 'node_modules/app-builder-lib/out/configuration.d.ts'),
      'utf8'
    );
    expect(known).toMatch(/readonly appimage\?: [^;]*"1\.0\.3"/);
  });

  it('builds an AppImage, a .deb and an .rpm for 64-bit Intel and AMD and for 64-bit ARM', () => {
    expect(config.linux.target).toEqual([
      { target: 'AppImage', arch: ['x64', 'arm64'] },
      { target: 'deb', arch: ['x64', 'arm64'] },
      { target: 'rpm', arch: ['x64', 'arm64'] },
    ]);
  });

  // electron-builder puts each format's own name for the processor where the file name says
  // ${arch}; the release file set and the smoke launches look for the files under those names.
  it('names each Linux file after its processor, as the release file set expects', () => {
    expect(config.linux.artifactName).toBe('${productName}-${version}-linux-${arch}.${ext}');
    const { expectedReleaseFiles } = require('../../scripts/check-release-files.cjs');
    const { Arch, getArtifactArchName } = require('builder-util');
    const names = expectedReleaseFiles('4.3.0');
    for (const arch of [Arch.x64, Arch.arm64]) {
      for (const [ext, format] of [
        ['AppImage', 'AppImage'],
        ['deb', 'deb'],
        ['rpm', 'rpm'],
      ]) {
        expect(names).toContain(
          `HA-Desktop-Widget-4.3.0-linux-${getArtifactArchName(arch, format)}.${ext}`
        );
      }
    }
  });

  // The release workflow builds with this script, which names its targets itself. It names no
  // processor, so the files are for the computer it runs on; the workflow runs it once on a runner
  // of each kind.
  it('builds every one of them with npm run dist:linux', () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(scripts['dist:linux']).toMatch(/electron-builder --linux AppImage deb rpm$/);
    const release = fs.readFileSync(path.join(root, '.github/workflows/build-release.yml'), 'utf8');
    const job = release.split('\n  build-linux:\n')[1].split('\n  assemble-release:\n')[0];
    // Each runner builds the layer-shell helper for its own processor.
    expect(job).toMatch(
      /- arch: x64\n {12}runner: ubuntu-latest\n {12}rust_target: x86_64-unknown-linux-musl\n/
    );
    expect(job).toMatch(
      /- arch: arm64\n {12}runner: ubuntu-24\.04-arm\n {12}rust_target: aarch64-unknown-linux-musl\n/
    );
    expect(job).toContain('targets: ${{ matrix.rust_target }}');
    expect(job).toContain('runs-on: ${{ matrix.runner }}');
    // One job's failure does not hide what the other would have shown.
    expect(job).toContain('fail-fast: false');
    // The build step is told the processor it names: without it the flag would be a bare "--".
    const build = job.slice(job.indexOf('- name: Build Linux artifacts'));
    expect(build.slice(0, build.indexOf('\n\n'))).toBe(
      [
        '- name: Build Linux artifacts (AppImage, deb and rpm)',
        '        env:',
        '          BUILD_ARCH: ${{ matrix.arch }}',
        '        run: |',
        '          XZ_DEFAULTS=-T0 npm run dist:linux -- "--$BUILD_ARCH" --publish never',
      ].join('\n')
    );
    // The release takes the files of every build job.
    expect(release).toMatch(/pattern: platform-\*\n/);
    // Each set of files is uploaded under its own name, and the Arch bundle is built once.
    expect(job).toContain('name: platform-linux-${{ matrix.arch }}');
    expect(job).toContain("if: matrix.arch == 'x64' && inputs.release_prerelease != 'true'");
  });

  it('builds the Windows installer for x64 and for Windows on Arm, the portable build for x64', () => {
    expect(config.win.target).toEqual([
      { target: 'nsis', arch: ['x64', 'arm64'] },
      { target: 'portable', arch: ['x64'] },
    ]);
  });

  it('names each Windows file after its processor, as the release file set expects', () => {
    expect(config.nsis.artifactName).toBe('${productName}-${version}-win-${arch}-Setup.${ext}');
    expect(config.portable.artifactName).toBe(
      '${productName}-${version}-win-${arch}-Portable.${ext}'
    );
    const { expectedReleaseFiles } = require('../../scripts/check-release-files.cjs');
    const { Arch, getArtifactArchName } = require('builder-util');
    const names = expectedReleaseFiles('4.3.0');
    for (const { target, arch: archs } of config.win.target) {
      const kind = target === 'nsis' ? 'Setup' : 'Portable';
      for (const arch of archs) {
        expect(names).toContain(
          `HA-Desktop-Widget-4.3.0-win-${getArtifactArchName(Arch[arch], 'exe')}-${kind}.exe`
        );
      }
    }
    // And the release names no Windows program the configuration does not build.
    expect(names.filter((name) => name.endsWith('.exe'))).toHaveLength(3);
  });

  it('never puts both processors in one installer', () => {
    // With the two built in one run, electron-builder would otherwise add a third installer
    // that holds both, under one of the two names.
    expect(config.nsis.buildUniversalInstaller).toBe(false);
  });

  it('registers hadw and only removes its own quoted Windows handler', () => {
    expect(config.protocols).toContainEqual({ name: config.productName, schemes: ['hadw'] });
    const script = fs.readFileSync(path.join(root, config.nsis.include), 'utf8');
    const command = '"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" -- "%1"';
    const key = 'HKCU "Software\\Classes\\hadw\\shell\\open\\command"';
    expect(script).toContain(`WriteRegStr ${key} "" '${command}'`);
    expect(script).toContain(`ReadRegStr $0 ${key} ""`);
    expect(script).toContain(
      `\${If} $0 == '${command}'\n    DeleteRegKey HKCU "Software\\Classes\\hadw"`
    );
  });

  // The installer for Windows on Arm holds no x64 build. On an Intel or AMD PC electron-builder's
  // own script would remove the installed copy and then find nothing to install.
  it('stops the installer for Windows on Arm on a PC with another processor', () => {
    expect(config.nsis.include).toBe('build/installer.nsh');
    const script = fs.readFileSync(path.join(root, config.nsis.include), 'utf8');
    const code = script
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith(';'));
    // electron-builder runs `preInit` first thing when the installer starts, before the old
    // version is looked for. Only the arm64-only installer has the check, and not the pass
    // that makes the uninstaller, which runs on the build machine whatever its processor.
    expect(code.slice(0, code.indexOf('!macroend') + 1)).toEqual([
      '!macro preInit',
      '!ifndef BUILD_UNINSTALLER',
      '!ifdef APP_ARM64',
      '!ifndef APP_64',
      '${IfNot} ${IsNativeARM64}',
      'MessageBox MB_OK|MB_ICONSTOP "This installer is for Windows on Arm, and this PC has an Intel or AMD processor. Nothing was changed. Download the x64 installer instead." /SD IDOK',
      'SetErrorLevel 2',
      'Quit',
      '${EndIf}',
      '!endif',
      '!endif',
      '!endif',
      '!macroend',
    ]);
    // The names it relies on are electron-builder's own.
    const templates = path.join(root, 'node_modules/app-builder-lib/templates/nsis');
    const installer = fs.readFileSync(path.join(templates, 'installer.nsi'), 'utf8');
    expect(installer).toMatch(
      /Function \.onInit[\s\S]*?!ifmacrodef preInit\s+!insertmacro preInit/
    );
    const extract = fs.readFileSync(path.join(templates, 'include/extractAppPackage.nsh'), 'utf8');
    expect(extract).toContain('!ifdef APP_ARM64\n    ${if} ${IsNativeARM64}');
    expect(extract).toContain('!ifdef APP_64');
    // A pull request that changes it rehearses a release, which builds both installers with it.
    const release = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    expect(release).toContain('      - build/**\n');
  });

  // The release workflow builds with these scripts, which name their targets themselves, and adds
  // the processor: each installer is built, checked and started on a runner that has it.
  it('builds each Windows installer on a runner with its processor', () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(scripts.dist).toMatch(/electron-builder --win nsis portable$/);
    expect(scripts['dist:win']).toMatch(/electron-builder --win nsis$/);
    const release = fs.readFileSync(path.join(root, '.github/workflows/build-release.yml'), 'utf8');
    const job = release.split('\n  build:\n')[1].split('\n  build-mac:\n')[0];
    expect(job).toMatch(
      /- arch: x64\n {12}runner: windows-latest\n {12}script: dist:win\n {12}kind: nsis-setup\n/
    );
    expect(job).toMatch(
      /- arch: x64\n {12}runner: windows-latest\n {12}script: dist:portable\n {12}kind: portable\n/
    );
    expect(scripts['dist:portable']).toMatch(/electron-builder --win portable$/);
    expect(job).toMatch(/- arch: arm64\n {12}runner: windows-11-arm\n {12}script: dist:win\n/);
    expect(job).toContain('runs-on: ${{ matrix.runner }}');
    expect(job).toContain('BUILD_SCRIPT: ${{ matrix.script }}');
    expect(job).toContain('BUILD_ARCH: ${{ matrix.arch }}');
    expect(job).toContain('npm run $env:BUILD_SCRIPT -- "--$env:BUILD_ARCH" --publish never');
    // One job's failure does not hide what the other would have shown.
    expect(job).toContain('fail-fast: false');
    // Each set of files is uploaded under its own name, and the release waits for both.
    expect(job).toContain('name: platform-windows-${{ matrix.arch }}-${{ matrix.kind }}');
    expect(release).toContain('needs: [build, build-mac, build-linux]');
    expect(release).toMatch(/pattern: platform-\*\n/);
  });

  describe('the .rpm', () => {
    const afterRemove = () => fs.readFileSync(path.join(root, config.rpm.afterRemove), 'utf8');

    /**
     * Runs the after-remove script as rpm would, with stand-ins for the commands it calls.
     * @param {string} argument - How many versions stay installed: '0' on removal, '1' on upgrade.
     * @param {object} [options]
     * @param {boolean} [options.withAlternatives] - Whether update-alternatives is installed. The
     *   stand-in records its call and removes nothing, like the real one asked about a link it
     *   has no record of.
     * @param {boolean} [options.appRemoved] - Whether rpm has removed the app the command links to.
     */
    function runAfterRemove(
      argument,
      { withAlternatives = true, appRemoved = argument === '0' } = {}
    ) {
      const { spawnSync } = require('child_process');
      const os = require('os');
      const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'rpm-after-remove-'));
      try {
        const opt = path.join(sandbox, 'opt', 'HA Desktop Widget');
        fs.mkdirSync(path.join(opt, 'resources', 'helpers'), { recursive: true });
        if (!appRemoved) fs.writeFileSync(path.join(opt, 'home-assistant-widget'), '');
        const command = path.join(sandbox, 'usr', 'bin', 'home-assistant-widget');
        fs.mkdirSync(path.dirname(command), { recursive: true });
        fs.symlinkSync(path.join(opt, 'home-assistant-widget'), command);
        const calls = path.join(sandbox, 'calls.txt');
        const bin = path.join(sandbox, 'bin');
        fs.mkdirSync(bin);
        if (withAlternatives) {
          fs.writeFileSync(
            path.join(bin, 'update-alternatives'),
            `#!/bin/sh\necho "update-alternatives $*" >> '${calls}'\n`,
            { mode: 0o755 }
          );
        }
        // electron-builder fills in the two names; the paths are moved under the sandbox.
        const script = afterRemove()
          .replaceAll('${executable}', 'home-assistant-widget')
          .replaceAll('${sanitizedProductName}', 'HA Desktop Widget')
          .replaceAll("'/opt/", `'${sandbox}/opt/`)
          .replaceAll("'/usr/bin/", `'${sandbox}/usr/bin/`)
          .replaceAll("'/etc/apparmor.d/", `'${sandbox}/etc/apparmor.d/`);
        const file = path.join(sandbox, 'after-remove.sh');
        fs.writeFileSync(file, script, { mode: 0o755 });
        // Only the commands the script may use, so the system's own update-alternatives is never
        // the one that runs.
        for (const tool of ['rm', 'find']) {
          const real = ['/usr/bin', '/bin']
            .map((folder) => path.join(folder, tool))
            .find((candidate) => fs.existsSync(candidate));
          fs.symlinkSync(real, path.join(bin, tool));
        }
        const result = spawnSync('/bin/bash', [file, argument], {
          encoding: 'utf8',
          env: { PATH: bin },
        });
        return {
          status: result.status,
          calls: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim() : '',
          folderLeft: fs.existsSync(opt),
          commandLeft: fs.lstatSync(command, { throwIfNoEntry: false }) !== undefined,
        };
      } finally {
        fs.rmSync(sandbox, { recursive: true, force: true });
      }
    }

    // The script is a shell script for Linux, run here with bash and the system's rm and find.
    // Jest also runs on Windows, in CI and before every release, where there is neither.
    const itOnLinux = process.platform === 'linux' ? it : it.skip;

    // rpm runs the old version's after-remove script at the end of an upgrade, with 1.
    itOnLinux('keeps the home-assistant-widget command through an upgrade', () => {
      expect(runAfterRemove('1')).toEqual({
        status: 0,
        calls: '',
        folderLeft: true,
        commandLeft: true,
      });
      expect(runAfterRemove('2').calls).toBe('');
    });

    itOnLinux('removes the command and the emptied folders when the package is removed', () => {
      const result = runAfterRemove('0');
      expect(result.status).toBe(0);
      expect(result.calls).toMatch(
        /^update-alternatives --remove home-assistant-widget \S+\/opt\/HA Desktop Widget\/home-assistant-widget$/
      );
      expect(result.folderLeft).toBe(false);
    });

    itOnLinux('removes the command itself where there is no update-alternatives', () => {
      const result = runAfterRemove('0', { withAlternatives: false });
      expect(result.commandLeft).toBe(false);
      expect(result.folderLeft).toBe(false);
    });

    // openSUSE Tumbleweed: no update-alternatives at install time, so the command was a plain
    // link, and update-alternatives, installed later, knows nothing of it.
    itOnLinux(
      'removes a command update-alternatives has no record of, once it points at nothing',
      () => {
        expect(runAfterRemove('0').commandLeft).toBe(false);
      }
    );

    itOnLinux('leaves a command that still leads somewhere', () => {
      const result = runAfterRemove('0', { appRemoved: false });
      expect(result.commandLeft).toBe(true);
      // The folder still holds a file, so it stays too.
      expect(result.folderLeft).toBe(true);
    });

    it('leaves a folder that still holds a file someone put there', () => {
      const script = afterRemove();
      // Only empty folders go: no rm -r of the install folder.
      expect(script).toMatch(
        /find '\/opt\/\$\{sanitizedProductName\}' -depth -type d -empty -delete/
      );
      expect(script).not.toMatch(/rm -r/);
    });

    it('still removes the AppArmor profile electron-builder installs, as its own script does', () => {
      const stock = fs.readFileSync(
        path.join(root, 'node_modules/app-builder-lib/templates/linux/after-remove.tpl'),
        'utf8'
      );
      // Everything from the stock script is still in ours, so an electron-builder update that
      // changes its script shows up here.
      const body = stock.slice(stock.indexOf('# Delete the link to the binary')).trim();
      expect(afterRemove()).toContain(body);
    });

    it('names every package it needs, the keyring, sound and graphics libraries among them', () => {
      // electron-builder's own list for rpm, which setting depends replaces.
      const { default: FpmTarget } = require('app-builder-lib/out/targets/FpmTarget');
      const stock = FpmTarget.prototype.getDefaultDepends.call({}, 'rpm');
      expect(config.rpm.depends).toEqual([
        ...stock,
        // Fedora's name or openSUSE's.
        '(libsecret or libsecret-1-0)',
        // libasound.so.2 and libgbm.so.1, without which the app does not start.
        '(alsa-lib or libasound2)',
        '(mesa-libgbm or libgbm1)',
        // What the after-remove script clears the emptied folders with.
        'findutils',
      ]);
    });

    it('requires a package for every command its after-remove script may not find', () => {
      // rm comes with coreutils, which rpm itself needs; find does not.
      expect(afterRemove()).toMatch(/^\s*find /m);
      expect(config.rpm.depends).toContain('findutils');
    });

    it('ships no build-id links, which two Electron apps cannot both own', () => {
      const at = config.rpm.fpm.indexOf('--rpm-rpmbuild-define');
      expect(config.rpm.fpm[at + 1]).toBe('_build_id_links none');
    });

    // dnf and zypper install what a package recommends, which on KDE Plasma would add GNOME
    // Keyring beside KWallet. A suggestion installs nothing.
    it('suggests a keyring without having it installed', () => {
      const at = config.rpm.fpm.indexOf('--rpm-tag');
      expect(config.rpm.fpm[at + 1]).toBe('Suggests: gnome-keyring');
      expect(config.rpm.fpm.join(' ')).not.toMatch(/Recommends/);
    });
  });

  // Debian and Ubuntu ship the Ayatana library; the old name is only a virtual package there.
  it('lets the .deb take the indicator library under either name, and still asks for a keyring', () => {
    expect(config.deb.recommends).toEqual([
      'libayatana-appindicator3-1 | libappindicator3-1',
      'gnome-keyring',
    ]);
  });

  it('files the macOS app as a utility that lives in the menu bar', () => {
    expect(config.mac.category).toBe('public.app-category.utilities');
    expect(config.mac.extendInfo.LSUIElement).toBe(true);
  });

  it("drops the camera, microphone and Bluetooth usage strings from Electron's Info.plist", () => {
    // The keys Electron 43's own Info.plist carries, with its placeholder text.
    const electronPlist = {
      CFBundleName: 'Electron',
      NSAudioCaptureUsageDescription: 'This app needs access to audio capture',
      NSBluetoothAlwaysUsageDescription: 'This app needs access to Bluetooth',
      NSBluetoothPeripheralUsageDescription: 'This app needs access to Bluetooth',
      NSCameraUsageDescription: 'This app needs access to the camera',
      NSMicrophoneUsageDescription: 'This app needs access to the microphone',
    };
    // What electron-builder's macPackager does with extendInfo: merge it, then delete null keys.
    const { deepAssign } = require('builder-util-runtime');
    const plist = deepAssign({ ...electronPlist }, config.mac.extendInfo);
    for (const [key, value] of Object.entries(plist)) {
      if (value === null || value === undefined) delete plist[key];
    }

    expect(Object.keys(plist).filter((key) => key.endsWith('UsageDescription'))).toEqual([
      'NSLocalNetworkUsageDescription',
    ]);
    expect(plist.NSLocalNetworkUsageDescription).toContain('Home Assistant');
    expect(plist.NSBonjourServices).toEqual(['_home-assistant._tcp']);
    expect(plist).toMatchObject({ CFBundleName: 'Electron', LSUIElement: true });
  });
});

describe('the Chromium locales that ship', () => {
  const { APP_LANGUAGES } = require('../../src/i18n-main.cjs');
  const electronLocales = path.join(
    path.dirname(require.resolve('electron/package.json')),
    'dist',
    'locales'
  );
  const hasElectronLocales = fs.existsSync(electronLocales);
  const itWithElectron = hasElectronLocales ? it : it.skip;

  /**
   * Which of a folder's locale files electron-builder keeps for a list of wanted languages, by the
   * rule in app-builder-lib's ElectronFramework.js: a file stays when its name is a wanted entry,
   * or the part of one before a dash or an underscore ("es" stays for "es-419").
   */
  function keptBy(wanted, names, extension = '.pak') {
    const wantedLower = wanted.map((entry) => entry.trim().toLowerCase());
    return names
      .filter((file) => path.extname(file) === extension)
      .filter((file) => {
        const language = path.basename(file, extension).toLowerCase();
        return wantedLower.some(
          (entry) =>
            entry === language ||
            entry.startsWith(`${language}-`) ||
            entry.startsWith(`${language}_`)
        );
      })
      .map((file) => path.basename(file, extension))
      .sort();
  }

  it('is a list, so Windows and Linux both use it, and macOS has a list of its own', () => {
    expect(Array.isArray(config.electronLanguages)).toBe(true);
    expect(config.win.electronLanguages).toBeUndefined();
    expect(config.linux.electronLanguages).toBeUndefined();
    expect(Array.isArray(config.mac.electronLanguages)).toBe(true);
  });

  it('keeps exactly the paks for the languages the app has, and the regional ones Chromium maps them to', () => {
    expect([...config.electronLanguages].sort()).toEqual(
      ['ar', 'de', 'en-GB', 'en-US', 'es', 'es-419', 'fr', 'hi', 'zh-CN', 'zh-TW'].sort()
    );
  });

  it('has a pak for every language the app has, and for no other', () => {
    const languages = config.electronLanguages.map((entry) => entry.split('-')[0]);
    for (const language of APP_LANGUAGES) expect(languages).toContain(language);
    for (const language of languages) expect(APP_LANGUAGES).toContain(language);
    // Chromium cannot start without its English pak, and falls back to it for any other language.
    expect(config.electronLanguages).toContain('en-US');
  });

  // The paks Chromium picks for a system language, as read from app.getLocale() under Electron 43
  // with LANG set to each (see the comment in electron-builder.yml).
  it.each([
    ['es-MX', 'es-419'],
    ['es-AR', 'es-419'],
    ['es-US', 'es-419'],
    ['es-ES', 'es'],
    ['zh-TW', 'zh-TW'],
    ['zh-HK', 'zh-TW'],
    ['zh-CN', 'zh-CN'],
    ['zh-SG', 'zh-CN'],
    ['en-GB', 'en-GB'],
    ['en-AU', 'en-GB'],
    ['en-CA', 'en-GB'],
    ['en-US', 'en-US'],
    ['de-AT', 'de'],
    ['fr-CA', 'fr'],
    ['ar-EG', 'ar'],
    ['hi-IN', 'hi'],
  ])('keeps the pak Chromium uses for %s (%s)', (_systemLocale, pak) => {
    expect(keptBy(config.electronLanguages, [`${pak}.pak`])).toEqual([pak]);
  });

  itWithElectron('removes every other locale from Electron, and keeps one pak for each', () => {
    const names = fs.readdirSync(electronLocales);
    expect(names.length).toBeGreaterThan(50);
    const kept = keptBy(config.electronLanguages, names);
    expect(kept).toEqual(
      ['ar', 'de', 'en-GB', 'en-US', 'es', 'es-419', 'fr', 'hi', 'zh-CN', 'zh-TW'].sort()
    );
    // Each name in the list is a file Electron has, so a typo cannot quietly keep nothing.
    for (const entry of config.electronLanguages) expect(names).toContain(`${entry}.pak`);
  });

  it('keeps the same languages on macOS, named for its folders, with their gender variants', () => {
    // macOS keeps a locale.pak in <language>.lproj; en-US is plain "en" there.
    const folder = (entry) => (entry === 'en-US' ? 'en' : entry.replace('-', '_'));
    const expected = config.electronLanguages.flatMap((entry) =>
      ['', '_FEMININE', '_MASCULINE', '_NEUTER'].map((variant) => `${folder(entry)}${variant}`)
    );
    expect([...config.mac.electronLanguages].sort()).toEqual(expected.sort());
    // The same rule keeps the folders and drops the rest.
    const folders = [
      'en.lproj',
      'en_GB.lproj',
      'es_419.lproj',
      'es_419_FEMININE.lproj',
      'zh_TW.lproj',
      'pt_BR.lproj',
      'ja.lproj',
      'ja_NEUTER.lproj',
    ];
    expect(keptBy(config.mac.electronLanguages, folders, '.lproj')).toEqual(
      ['en', 'en_GB', 'es_419', 'es_419_FEMININE', 'zh_TW'].sort()
    );
  });

  it('names the app languages in the comment that explains the choice', () => {
    const text = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
    const comment = text.slice(0, text.indexOf('\nelectronLanguages:'));
    for (const pak of ['es-419', 'zh-TW', 'en-GB', 'en-US']) expect(comment).toContain(pak);
    expect(comment).toContain('detectSystemLocale');
    // The spell checker is off, not set from the paks; the comment points to where.
    expect(comment).toContain('src/spell-checker.cjs');
  });
});

describe('the usocket dependency subtree that no longer ships', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const locked = lock.packages;
  const hasNodeModules = fs.existsSync(path.join(root, 'node_modules', 'electron-updater'));
  const itWithNodeModules = hasNodeModules ? it : it.skip;

  // The lock-file path of the package a `require(name)` from `from` finds, the way npm lays them
  // out: the nearest node_modules folder going up. null when nothing is installed under that name.
  function resolveDependency(from, name) {
    let base = from;
    for (;;) {
      const candidate = `${base ? `${base}/` : ''}node_modules/${name}`;
      if (locked[candidate]) return candidate;
      if (!base) return null;
      const cut = base.lastIndexOf('/node_modules/');
      base = cut === -1 ? '' : base.slice(0, cut);
    }
  }

  // What npm installs for a package: dependencies, optional ones, and peers that are not optional.
  function dependencyNames(entry) {
    return [
      ...Object.keys(entry.dependencies || {}),
      ...Object.keys(entry.optionalDependencies || {}),
      ...Object.keys(entry.peerDependencies || {}).filter(
        (name) => !entry.peerDependenciesMeta?.[name]?.optional
      ),
    ];
  }

  // Every package the app's own dependencies and optionalDependencies reach, without going through
  // the ones in `skipped`. That is what electron-builder packs, before the exclusions in `files`.
  function reachable(skipped = new Set()) {
    const seen = new Set();
    const queue = [''];
    while (queue.length) {
      const from = queue.pop();
      for (const name of dependencyNames(locked[from])) {
        const found = resolveDependency(from, name);
        if (found && !skipped.has(found) && !seen.has(found)) {
          seen.add(found);
          queue.push(found);
        }
      }
    }
    return seen;
  }

  const everything = reachable();
  const withoutUsocket = reachable(new Set(['node_modules/usocket']));
  // The folders usocket alone brings in, nested copies included.
  const orphaned = [...everything].filter((entry) => !withoutUsocket.has(entry)).sort();
  const packageName = (entry) => entry.replace(/^.*node_modules\//, '');
  const topLevel = (entry) => /^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(entry);
  const shippedNames = new Set([...withoutUsocket].map(packageName));
  const excludedFolders = negatives(config.files)
    .map((entry) => /^!node_modules\/((?:@[^/]+\/)?[^/]+)\/\*\*\/\*$/.exec(entry)?.[1])
    .filter(Boolean)
    .sort();

  // dbus-next's optional usocket is the packages/usocket-stub workspace (a link in the lock file),
  // which depends on nothing. The real usocket brought node-gyp, tar and their helpers into the
  // production tree, and electron-builder.yml then had to exclude each of them by name.
  it('excludes usocket, the only package that nothing else that ships needs, and it is the stand-in', () => {
    expect(orphaned).toEqual(['node_modules/usocket']);
    expect(locked['node_modules/usocket']).toEqual({
      resolved: 'packages/usocket-stub',
      link: true,
    });
    expect(locked['packages/usocket-stub'].dependencies).toBeUndefined();
    const orphanNames = [...new Set(orphaned.map(packageName))];
    expect(excludedFolders).toEqual(orphanNames.filter((name) => !shippedNames.has(name)).sort());
    expect(excludedFolders).toEqual(['usocket']);
    // A nested orphan sits under another orphan, so excluding that parent cannot reach into a
    // package that ships, and its own top-level name is the only place the pattern has to cover.
    for (const entry of orphaned.filter((candidate) => !topLevel(candidate))) {
      const parent = entry.slice(0, entry.lastIndexOf('/node_modules/'));
      expect(orphaned).toContain(parent);
    }
    // Every top-level negation of a whole package is one of these: the dbus-next ones live in the
    // platform lists. The others drop some files of a package that ships, and never all of it.
    const partial = negatives(config.files).filter(
      (entry) => !excludedFolders.some((name) => entry === `!node_modules/${name}/**/*`)
    );
    for (const entry of partial) {
      const name = /^!node_modules\/((?:@[^/]+\/)?[^/]+)\/[^*]/.exec(entry)?.[1];
      expect(shippedNames.has(name)).toBe(true);
    }
  });

  it('leaves nothing that ships depending on an excluded package', () => {
    const excluded = new Set(orphaned);
    // Once usocket is gone, none of what it pulled in is reachable from anything that remains.
    for (const entry of withoutUsocket) expect(excluded.has(entry)).toBe(false);
    // The runtime dependencies keep everything they declare.
    for (const runtime of ['electron-updater', 'electron-log', '@mdi/font', 'dbus-next']) {
      const reached = [`node_modules/${runtime}`];
      for (let index = 0; index < reached.length; index += 1) {
        for (const name of dependencyNames(locked[reached[index]])) {
          const found = resolveDependency(reached[index], name);
          if (name === 'usocket' || !found) continue;
          expect(excluded.has(found)).toBe(false);
          if (!reached.includes(found)) reached.push(found);
        }
      }
    }
  });

  it('is not required by the app itself', () => {
    const names = orphaned.map((entry) => entry.replace(/^.*node_modules\//, ''));
    const pattern = new RegExp(
      String.raw`(?:require\(\s*|from\s+|import\(\s*|import\s+)['"](?:${names
        .map((name) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
        .join('|')})(?:/[^'"]*)?['"]`
    );
    const files = [];
    const walkInto = (entry) => {
      const full = path.join(root, entry);
      if (!fs.existsSync(full)) return;
      if (fs.statSync(full).isDirectory()) {
        for (const child of fs.readdirSync(full)) {
          if (child !== 'node_modules') walkInto(path.join(entry, child));
        }
      } else if (/\.(?:c?js|mjs)$/.test(entry)) {
        files.push(entry);
      }
    };
    for (const entry of ['main.js', 'preload.js', 'renderer.js', 'profile-sync-core.js']) {
      walkInto(entry);
    }
    for (const entry of positives(config.files)) {
      const base = entry.replace(/\/\*\*\/\*$/, '');
      if (!/^(?:src|packages\/widget-renderer)$/.test(base)) continue;
      walkInto(base);
    }
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((file) =>
      pattern.test(fs.readFileSync(path.join(root, file), 'utf8'))
    );
    expect(offenders).toEqual([]);
  });

  itWithNodeModules('is not required by any dependency that ships', () => {
    const excluded = new Set(orphaned);
    const requirePattern = /(?:require\(\s*|from\s+|import\(\s*|import\s+)['"]([^'"]+)['"]/g;
    // The one known require of an excluded package, not run by the app: dbus-next loads usocket
    // for file descriptor passing, which the app turns off by connecting through a net socket.
    const allowed = new Set(['node_modules/dbus-next/lib/connection.js -> usocket']);
    const found = [];
    const walk = (folder, owner) => {
      for (const child of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
        const entry = `${folder}/${child.name}`;
        if (child.isDirectory()) {
          if (child.name !== 'node_modules') walk(entry, owner);
        } else if (/\.(?:c?js|mjs)$/.test(child.name)) {
          const source = fs.readFileSync(path.join(root, entry), 'utf8');
          for (const match of source.matchAll(requirePattern)) {
            if (match[1].startsWith('.') || match[1].startsWith('node:')) continue;
            const name = match[1].startsWith('@')
              ? match[1].split('/').slice(0, 2).join('/')
              : match[1].split('/')[0];
            const resolved = resolveDependency(owner, name);
            if (resolved && excluded.has(resolved) && !allowed.has(`${entry} -> ${name}`)) {
              found.push(`${entry} -> ${match[1]}`);
            }
          }
        }
      }
    };
    for (const owner of withoutUsocket) {
      if (fs.existsSync(path.join(root, owner))) walk(owner, owner);
    }
    expect(found).toEqual([]);
  });
});

describe('the icon font that ships', () => {
  const mdiRoot = path.join(root, 'node_modules', '@mdi', 'font');
  const fontFile = 'fonts/materialdesignicons-webfont.woff2';
  // Font formats Chromium can load. The .eot (embedded-opentype) is not one, so it is skipped.
  const chromiumFormats = new Set(['woff2', 'woff', 'truetype', 'opentype']);
  // Anything that names a file the top-level `files` drops from @mdi/font.
  const droppedReference =
    /materialdesignicons-webfont\.(?:eot|ttf|woff)(?![\w])|@mdi\/font\/scss|materialdesignicons(?:\.min)?\.css\.map/;

  /** The node_modules stylesheets index.html links, as paths inside @mdi/font. */
  function linkedStylesheets() {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    return [...html.matchAll(/<link\b[^>]*\bhref="node_modules\/@mdi\/font\/([^"]+)"/g)].map(
      (match) => match[1]
    );
  }

  /**
   * The sources of each @font-face in a stylesheet, as Chromium reads them: the last `src` of the
   * rule wins, and its entries are tried in order.
   */
  function fontFaceSources(css) {
    const postcss = require('postcss');
    const faces = [];
    postcss.parse(css).walkAtRules('font-face', (rule) => {
      const sources = [];
      rule.walkDecls('src', (declaration) => sources.push(declaration.value));
      const entries = [
        ...String(sources.at(-1)).matchAll(
          /url\(\s*(['"]?)([^'")]+)\1\s*\)(?:\s*format\(\s*(['"]?)([^'")]+)\3\s*\))?/g
        ),
      ].map((match) => ({ url: match[2], format: match[4] || '' }));
      faces.push(entries);
    });
    return faces;
  }

  it.each(['linux', 'mac', 'win'])(
    'keeps only the woff2, with no scss and no source maps, on %s',
    (platform) => {
      const packed = packedFiles('@mdi/font', platform);
      expect(packed.filter((file) => file.startsWith('fonts/'))).toEqual([fontFile]);
      expect(packed.filter((file) => file.startsWith('scss/'))).toEqual([]);
      expect(packed.filter((file) => file.endsWith('.map'))).toEqual([]);
      for (const stylesheet of linkedStylesheets()) expect(packed).toContain(stylesheet);
      // The formats dropped are installed, so the first check is not passing on a near-empty folder.
      const installed = fs.readdirSync(path.join(mdiRoot, 'fonts'));
      for (const extension of ['eot', 'ttf', 'woff', 'woff2']) {
        expect(installed).toContain(`materialdesignicons-webfont.${extension}`);
      }
    }
  );

  it('loads the woff2 first from the stylesheet index.html links', () => {
    const stylesheets = linkedStylesheets();
    expect(stylesheets).toEqual(['css/materialdesignicons.min.css']);
    const packed = new Set(packedFiles('@mdi/font', 'linux'));
    for (const stylesheet of stylesheets) {
      const faces = fontFaceSources(fs.readFileSync(path.join(mdiRoot, stylesheet), 'utf8'));
      expect(faces).toHaveLength(1);
      // Chromium skips the formats it cannot read and stops at the first it can, so nothing after
      // the woff2 is ever asked for, and nothing before it can be loaded.
      const loaded = faces[0].find((entry) => chromiumFormats.has(entry.format));
      expect(loaded.format).toBe('woff2');
      const target = path.posix
        .normalize(path.posix.join(path.posix.dirname(stylesheet), loaded.url))
        .replace(/[?#].*$/, '');
      expect(target).toBe(fontFile);
      expect(packed.has(target)).toBe(true);
    }
  });

  it('leaves nothing in the app pointing at a dropped file', () => {
    const files = [];
    const walkInto = (entry) => {
      const full = path.join(root, entry);
      if (!fs.existsSync(full)) return;
      if (fs.statSync(full).isDirectory()) {
        for (const child of fs.readdirSync(full)) {
          if (child !== 'node_modules') walkInto(path.join(entry, child));
        }
      } else if (/\.(?:c?js|mjs|html|css|json)$/.test(entry)) {
        files.push(entry);
      }
    };
    // The packed app files, and the sources the renderer and preload bundles are built from.
    for (const entry of positives(config.files)) walkInto(entry.replace(/\/\*\*\/\*$/, ''));
    for (const entry of ['renderer.js', 'preload.js']) walkInto(entry);
    expect(files).toEqual(expect.arrayContaining(['index.html', 'styles.css', 'main.js']));
    const offenders = files.filter((file) =>
      droppedReference.test(fs.readFileSync(path.join(root, file), 'utf8'))
    );
    expect(offenders).toEqual([]);
    // Inside @mdi/font, files name each other by relative path. The stylesheet still names the other
    // formats in its @font-face (read by the test above) and its source map in a comment only
    // DevTools follows, which a packaged build does not offer (src/application-menu.cjs).
    // scripts/verify.js is the package's own check before it is published, and reads the scss;
    // nothing runs it. No other packed file names a dropped one.
    const relativeReference =
      /materialdesignicons-webfont\.(?:eot|ttf|woff)(?![\w])|\bscss\/|\.css\.map\b/;
    const checked = [];
    for (const file of packedFiles('@mdi/font', 'linux')) {
      if (!/\.(?:css|js|json|html)$/.test(file) || file === 'scripts/verify.js') continue;
      let text = fs.readFileSync(path.join(mdiRoot, file), 'utf8');
      if (file.endsWith('.css')) {
        text = text
          .replace(/@font-face\s*\{[^}]*\}/g, '')
          .replace(/\/\*# sourceMappingURL=[^*]*\*\//g, '');
      }
      checked.push(file);
      expect([file, relativeReference.test(text)]).toEqual([file, false]);
    }
    expect(checked).toEqual(
      expect.arrayContaining(['css/materialdesignicons.min.css', 'preview.html'])
    );
    // verify.js is what @mdi/font runs before it publishes, not something a stylesheet loads.
    const mdiPackage = JSON.parse(fs.readFileSync(path.join(mdiRoot, 'package.json'), 'utf8'));
    expect(mdiPackage.scripts.prepublish).toBe('node scripts/verify.js');
  });
});

describe('the uiohook-napi files that ship', () => {
  const pkg = require('../../package.json');
  const uiohookRoot = path.join(root, 'node_modules', 'uiohook-napi');
  // An optional dependency, so an install can be without it.
  const hasUiohook = fs.existsSync(path.join(uiohookRoot, 'prebuilds'));
  const itWithUiohook = hasUiohook ? it : it.skip;
  // electron-builder's name for each system, and the one node-gyp-build gives its prebuilds.
  const systems = { linux: 'linux', mac: 'darwin', win: 'win32' };
  const prebuildsOf = (files) =>
    [
      ...new Set(
        files.filter((file) => file.startsWith('prebuilds/')).map((file) => file.split('/')[1])
      ),
    ].sort();

  /** The architectures a platform's release packages are built for. */
  function releasedArchitectures(platform) {
    if (platform === 'mac') {
      // npm run dist:mac builds one universal app, which holds the x64 and the arm64 app.
      return pkg.scripts['dist:mac'].includes('--universal') ? ['arm64', 'x64'] : [];
    }
    return [...new Set(config[platform].target.flatMap((target) => target.arch))].sort();
  }

  itWithUiohook.each(['linux', 'mac', 'win'])(
    "keeps the x64 and arm64 builds of the %s package's own system and no other",
    (platform) => {
      const kept = prebuildsOf(packedFiles('uiohook-napi', platform));
      expect(kept).toEqual([`${systems[platform]}-arm64`, `${systems[platform]}-x64`]);
      // Every architecture a release of the platform is built for has its build.
      const released = releasedArchitectures(platform);
      expect(released.length).toBeGreaterThan(0);
      for (const arch of released) expect(kept).toContain(`${systems[platform]}-${arch}`);
    }
  );

  itWithUiohook('drops on every platform only the prebuild that no package is built for', () => {
    const installed = fs.readdirSync(path.join(uiohookRoot, 'prebuilds')).sort();
    const kept = new Set(
      ['linux', 'mac', 'win'].flatMap((platform) =>
        prebuildsOf(packedFiles('uiohook-napi', platform))
      )
    );
    // A prebuild a later uiohook-napi adds turns up in the test above, on the platform it is for.
    expect(installed.filter((folder) => !kept.has(folder))).toEqual(['linux-loong64']);
  });

  itWithUiohook.each(['linux', 'mac', 'win'])(
    'packs no C sources on %s, and keeps what loads',
    (platform) => {
      // build/ is what electron-builder's rebuild step compiled on this machine, if it ran, and
      // what electron-builder's own filters leave of it (on Linux, the .node alone).
      const packed = packedFiles('uiohook-napi', platform).filter(
        (file) => !file.startsWith('build/')
      );
      expect(packed.filter((file) => /\.(?:c|h|cc|cpp|gyp)$/.test(file))).toEqual([]);
      expect(packed.filter((file) => /^(?:src|libuiohook)\//.test(file))).toEqual([]);
      expect(packed).toEqual(expect.arrayContaining(['package.json', 'dist/index.js']));
      // The sources are installed, so the checks above are not passing on an empty folder.
      expect(fs.existsSync(path.join(uiohookRoot, 'binding.gyp'))).toBe(true);
      expect(fs.readdirSync(path.join(uiohookRoot, 'libuiohook', 'src')).length).toBeGreaterThan(0);
      // The loader the package uses ships with it.
      expect(fs.readFileSync(path.join(uiohookRoot, 'dist', 'index.js'), 'utf8')).toMatch(
        /require\(['"]node-gyp-build['"]\)\(/
      );
      expect(packedFiles('node-gyp-build', platform)).toEqual(
        expect.arrayContaining(['index.js', 'node-gyp-build.js', 'package.json'])
      );
    }
  );

  // node-gyp-build reads the system and architecture when it is first required, from these two
  // variables if they are set. The package is laid out without build/Release, as one whose rebuild
  // step compiled nothing, so the prebuild is the only build there is to find.
  itWithUiohook.each([
    ['linux', 'x64'],
    ['linux', 'arm64'],
    ['mac', 'x64'],
    ['mac', 'arm64'],
    ['win', 'x64'],
    ['win', 'arm64'],
  ])('lets node-gyp-build find a build in the %s package on %s', (platform, arch) => {
    const os = require('os');
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'uiohook-packed-'));
    const saved = { platform: process.env.npm_config_platform, arch: process.env.npm_config_arch };
    try {
      for (const file of packedFiles('uiohook-napi', platform)) {
        if (file !== 'package.json' && !file.startsWith('prebuilds/')) continue;
        fs.mkdirSync(path.join(folder, path.dirname(file)), { recursive: true });
        fs.copyFileSync(path.join(uiohookRoot, file), path.join(folder, file));
      }
      process.env.npm_config_platform = systems[platform];
      process.env.npm_config_arch = arch;
      let found = null;
      jest.isolateModules(() => {
        found = require('node-gyp-build').resolve(folder);
      });
      expect(path.relative(folder, found).split(path.sep).join('/')).toBe(
        `prebuilds/${systems[platform]}-${arch}/uiohook-napi.node`
      );
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[`npm_config_${key}`];
        else process.env[`npm_config_${key}`] = value;
      }
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  itWithUiohook('has the macOS universal merge take both darwin builds as they are', () => {
    // @electron/universal matches x64ArchFiles against each Mach-O file's path in the app. Each
    // darwin build is the same file in the x64 and the arm64 app, which it can only take as is.
    const universal = path.dirname(require.resolve('@electron/universal'));
    const { minimatch } = require(require.resolve('minimatch', { paths: [universal] }));
    const darwin = packedFiles('uiohook-napi', 'mac').filter((file) =>
      file.startsWith('prebuilds/darwin-')
    );
    expect(darwin).toHaveLength(2);
    for (const file of darwin) {
      const inApp = `Contents/Resources/app.asar.unpacked/node_modules/uiohook-napi/${file}`;
      expect(minimatch(inApp, config.mac.x64ArchFiles, { matchBase: true })).toBe(true);
    }
  });
});
