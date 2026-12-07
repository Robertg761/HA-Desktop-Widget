const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const {
  buildLayerShellHelper,
  helperBuildPlan,
  RUST_TARGETS,
} = require('../../scripts/build-layer-shell-helper.cjs');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

describe('the layer-shell helper build', () => {
  it('builds a static musl binary for the processor of the package', () => {
    const x64 = helperBuildPlan('x64', { hostArch: 'x64', env: {} });
    expect(x64.target).toBe('x86_64-unknown-linux-musl');
    expect(x64.cargoArgs).toEqual([
      'build',
      '--release',
      '--locked',
      '--target',
      'x86_64-unknown-linux-musl',
      '--manifest-path',
      'vendor/windowtolayer/Cargo.toml',
    ]);
    expect(x64.built).toBe(
      path.join('vendor/windowtolayer/target/x86_64-unknown-linux-musl/release/windowtolayer')
    );

    const arm64 = helperBuildPlan('arm64', { hostArch: 'arm64', env: {} });
    expect(arm64.target).toBe('aarch64-unknown-linux-musl');
    expect(arm64.cargoArgs).toContain('aarch64-unknown-linux-musl');
    expect(arm64.built).toBe(
      path.join('vendor/windowtolayer/target/aarch64-unknown-linux-musl/release/windowtolayer')
    );
  });

  it('leaves each one where the package for that processor takes it from', () => {
    expect(helperBuildPlan('x64').staged).toBe(
      path.join('vendor/windowtolayer/target/static/linux-x64/windowtolayer')
    );
    expect(helperBuildPlan('arm64').staged).toBe(
      path.join('vendor/windowtolayer/target/static/linux-arm64/windowtolayer')
    );
    // electron-builder fills in ${arch} with the same names, x64 and arm64.
    const config = yaml.load(read('electron-builder.yml'));
    expect(config.linux.extraResources[0]).toEqual({
      from: 'vendor/windowtolayer/target/static/linux-${arch}/windowtolayer',
      to: 'helpers/windowtolayer',
    });
  });

  it('links with the linker that comes with Rust when it builds for another processor', () => {
    const linker = 'CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER';
    expect(helperBuildPlan('arm64', { hostArch: 'x64', env: {} }).env[linker]).toBe('rust-lld');
    // A linker the builder chose stays.
    expect(
      helperBuildPlan('arm64', { hostArch: 'x64', env: { [linker]: 'aarch64-linux-musl-gcc' } })
        .env[linker]
    ).toBe('aarch64-linux-musl-gcc');
    // On the processor it builds for, the system's own linker does it.
    expect(helperBuildPlan('arm64', { hostArch: 'arm64', env: {} }).env).toEqual({});
    expect(helperBuildPlan('x64', { hostArch: 'x64', env: {} }).env).toEqual({});
  });

  it('refuses a processor no package is built for', () => {
    expect(() => helperBuildPlan('ia32')).toThrow(
      'No layer-shell helper is built for ia32: only x64 and arm64.'
    );
    expect(Object.keys(RUST_TARGETS)).toEqual(['x64', 'arm64']);
  });

  it('builds, checks the glibc floor, then stages a runnable copy', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-build-'));
    try {
      const plan = helperBuildPlan('arm64');
      const calls = [];
      const run = (command, args, options) => {
        calls.push([command, args]);
        expect(options.cwd).toBe(folder);
        if (command === 'cargo') {
          fs.mkdirSync(path.dirname(path.join(folder, plan.built)), { recursive: true });
          fs.writeFileSync(path.join(folder, plan.built), 'helper', { mode: 0o644 });
        }
      };
      expect(buildLayerShellHelper('arm64', { root: folder, run })).toBe(plan.staged);
      expect(calls).toEqual([
        ['cargo', plan.cargoArgs],
        [process.execPath, [path.join(root, 'scripts/check-glibc-floor.cjs'), plan.built]],
      ]);
      const staged = path.join(folder, plan.staged);
      expect(fs.readFileSync(staged, 'utf8')).toBe('helper');
      // Windows, where the tests run too, keeps no such permission.
      if (process.platform !== 'win32') expect(fs.statSync(staged).mode & 0o111).toBe(0o111);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('does not stage a helper that fails its check', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-build-'));
    try {
      const plan = helperBuildPlan('x64');
      const run = (command) => {
        if (command !== 'cargo') throw new Error('needs GLIBC_2.39');
        fs.mkdirSync(path.dirname(path.join(folder, plan.built)), { recursive: true });
        fs.writeFileSync(path.join(folder, plan.built), 'helper');
      };
      expect(() => buildLayerShellHelper('x64', { root: folder, run })).toThrow('needs GLIBC_2.39');
      expect(fs.existsSync(path.join(folder, plan.staged))).toBe(false);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('where the helper build is used', () => {
  const scripts = JSON.parse(read('package.json')).scripts;

  it('is what npm run build:windowtolayer:static runs, for this computer’s processor', () => {
    expect(scripts['build:windowtolayer:static']).toBe('node scripts/build-layer-shell-helper.cjs');
  });

  it('runs before every Linux package is made', () => {
    expect(scripts['dist:linux']).toContain('npm run build:windowtolayer:static && ');
    expect(scripts['dist:arch']).toContain('npm run build:windowtolayer:static && ');
    expect(read('.github/workflows/ci.yml')).toContain('npm run build:windowtolayer:static');
  });
});
