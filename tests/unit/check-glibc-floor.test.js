const fs = require('fs');
const path = require('path');
const {
  checkGlibcFloor,
  parseGlibcNeeds,
  compareVersions,
  DEFAULT_FLOOR,
} = require('../../scripts/check-glibc-floor.cjs');

// `readelf --wide --version-info` for windowtolayer built for x86_64-unknown-linux-gnu on
// ubuntu-latest (glibc 2.39). Rust std's pidfd_spawnp/pidfd_getpid imports pull in GLIBC_2.39
// without the WEAK flag, so glibc's loader refuses the binary on anything older.
const GNU_BUILD = `
Version symbols section '.gnu.version' contains 140 entries:
  000:   0 (*local*)       2 (GLIBC_2.34)    0 (*local*)       0 (*local*)
  014:   2 (GLIBC_2.34)    5 (GCC_3.0)       3 (GLIBC_2.2.5)   3 (GLIBC_2.2.5)

Version needs section '.gnu.version_r' contains 2 entries:
 Addr: 0x0000000000000f70  Offset: 0x00000f70  Link: 8 (.dynstr)
  000000: Version: 1  File: libgcc_s.so.1  Cnt: 3
  0x0020:   Name: GCC_3.0  Flags: none  Version: 5
  0x0010: Version: 1  File: libc.so.6  Cnt: 5
  0x0050:   Name: GLIBC_2.2.5  Flags: none  Version: 3
  0x0110:   Name: GLIBC_2.32  Flags: none  Version: 7
  0x0120:   Name: GLIBC_2.33  Flags: none  Version: 6
  0x0130:   Name: GLIBC_2.34  Flags: none  Version: 2
  0x0140:   Name: GLIBC_2.39  Flags: none  Version: 17
`;

// The static-pie musl build has no version sections at all.
const MUSL_BUILD = '\nNo version information found in this file.\n';

describe('glibc floor check for shipped Linux binaries', () => {
  test('rejects the glibc build the release used to ship', () => {
    expect(checkGlibcFloor(GNU_BUILD)).toEqual({
      ok: false,
      newest: '2.39',
      floor: '2.31',
      usesGlibc: true,
    });
  });

  test('accepts a static musl build, which needs no glibc', () => {
    expect(checkGlibcFloor(MUSL_BUILD)).toEqual({
      ok: true,
      newest: null,
      floor: DEFAULT_FLOOR,
      usesGlibc: false,
    });
  });

  test('accepts a glibc build at or below the floor', () => {
    const older = GNU_BUILD.replace(/^.*GLIBC_2\.(3[2-9]).*$/gm, '');
    expect(checkGlibcFloor(older)).toMatchObject({ ok: true, newest: '2.2.5' });
    expect(checkGlibcFloor(GNU_BUILD, '2.39')).toMatchObject({ ok: true, newest: '2.39' });
  });

  test('ignores WEAK needs, which the loader does not enforce', () => {
    const weak = GNU_BUILD.replace(
      /Name: GLIBC_2\.(3[2-9])\s+Flags: none/g,
      'Name: GLIBC_2.$1  Flags: WEAK'
    );
    expect(checkGlibcFloor(weak)).toMatchObject({ ok: true, newest: '2.2.5' });
  });

  test('reads only the version needs, not the per-symbol table, and skips GCC versions', () => {
    expect(parseGlibcNeeds(GNU_BUILD).map((need) => need.version)).toEqual([
      '2.2.5',
      '2.32',
      '2.33',
      '2.34',
      '2.39',
    ]);
  });

  test('compares versions numerically', () => {
    expect(compareVersions('2.9', '2.31')).toBeLessThan(0);
    expect(compareVersions('2.2.5', '2.2')).toBeGreaterThan(0);
    expect(compareVersions('2.31', '2.31')).toBe(0);
  });

  test('every Linux build ships the checked static helper', () => {
    const read = (file) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
    const pkg = JSON.parse(read('package.json'));
    const helper = 'vendor/windowtolayer/target/x86_64-unknown-linux-musl/release/windowtolayer';
    expect(pkg.scripts['build:windowtolayer:release']).toContain(
      '--target x86_64-unknown-linux-musl'
    );
    expect(pkg.scripts['build:windowtolayer:release']).toContain(
      `node scripts/check-glibc-floor.cjs ${helper}`
    );
    expect(pkg.scripts['dist:linux']).toContain('npm run build:windowtolayer:release');
    expect(pkg.scripts['dist:arch']).toContain('npm run build:windowtolayer:release');
    expect(read('electron-builder.yml')).toContain(`- from: ${helper}`);
    for (const workflow of ['ci.yml', 'release.yml']) {
      const text = read(`.github/workflows/${workflow}`);
      expect(text).toContain('targets: x86_64-unknown-linux-musl');
    }
    expect(read('.github/workflows/ci.yml')).toContain('npm run build:windowtolayer:release');
  });
});
