/** @jest-environment node */
const nodeCrypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  ARM64_PART,
  mergeWindowsManifests,
  mergeWindowsManifestFiles,
} = require('../../scripts/merge-windows-update-manifests.cjs');
const {
  checkReleaseFiles,
  expectedReleaseFiles,
  parseUpdateManifest,
} = require('../../scripts/check-release-files.cjs');

const root = path.resolve(__dirname, '../..');
const sha512 = (content) => nodeCrypto.createHash('sha512').update(content).digest('base64');

/** The manifest electron-builder writes for one Windows installer. */
function manifest(version, name, content, extra = []) {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${name}`,
    `    sha512: ${sha512(content)}`,
    `    size: ${content.length}`,
    ...extra,
    `path: ${name}`,
    `sha512: ${sha512(content)}`,
    "releaseDate: '2026-12-07T05:49:51.638Z'",
    '',
  ].join('\n');
}

const X64 = 'HA-Desktop-Widget-4.3.0-win-x64-Setup.exe';
const ARM64 = 'HA-Desktop-Widget-4.3.0-win-arm64-Setup.exe';
const x64Manifest = (version = '4.3.0') => manifest(version, X64, 'the x64 installer');
const arm64Manifest = (version = '4.3.0') => manifest(version, ARM64, 'the arm64 installer');

describe('the one Windows update manifest for both processors', () => {
  it('offers the arm64 installer after the x64 one and changes nothing else', () => {
    const merged = mergeWindowsManifests(x64Manifest(), arm64Manifest());
    expect(merged).toBe(
      [
        'version: 4.3.0',
        'files:',
        `  - url: ${X64}`,
        `    sha512: ${sha512('the x64 installer')}`,
        `    size: ${'the x64 installer'.length}`,
        `  - url: ${ARM64}`,
        `    sha512: ${sha512('the arm64 installer')}`,
        `    size: ${'the arm64 installer'.length}`,
        `path: ${X64}`,
        `sha512: ${sha512('the x64 installer')}`,
        "releaseDate: '2026-12-07T05:49:51.638Z'",
        '',
      ].join('\n')
    );
  });

  it('keeps every line electron-builder wrote for the arm64 installer', () => {
    const arm64 = manifest('4.3.0', ARM64, 'the arm64 installer', ['    blockMapSize: 123120']);
    const merged = parseUpdateManifest(mergeWindowsManifests(x64Manifest(), arm64));
    expect(merged.files).toEqual([
      {
        url: X64,
        sha512: sha512('the x64 installer'),
        size: String('the x64 installer'.length),
      },
      {
        url: ARM64,
        sha512: sha512('the arm64 installer'),
        size: String('the arm64 installer'.length),
        blockMapSize: '123120',
      },
    ]);
    // What an updater older than the `files` list reads still names the x64 installer.
    expect(merged.path).toBe(X64);
    expect(merged.sha512).toBe(sha512('the x64 installer'));
  });

  it('adds to the manifest of the real 4.2.1 release as it was published', () => {
    const published = [
      'version: 4.2.1',
      'files:',
      '  - url: HA-Desktop-Widget-4.2.1-win-x64-Setup.exe',
      '    sha512: 5kC3QMjem5BDS+pGvwgTLSe6Fydnhy63+1raTltgkhsY7M0jW2lweCpoe6PgKTko5p9mn5NvdQ3B+dVP51SXRA==',
      '    size: 117789059',
      'path: HA-Desktop-Widget-4.2.1-win-x64-Setup.exe',
      'sha512: 5kC3QMjem5BDS+pGvwgTLSe6Fydnhy63+1raTltgkhsY7M0jW2lweCpoe6PgKTko5p9mn5NvdQ3B+dVP51SXRA==',
      "releaseDate: '2026-11-21T05:49:51.638Z'",
      '',
    ].join('\n');
    const arm64 = manifest('4.2.1', 'HA-Desktop-Widget-4.2.1-win-arm64-Setup.exe', 'arm64');
    const merged = mergeWindowsManifests(published, arm64);
    const lines = merged.split('\n');
    expect(lines.slice(0, 5)).toEqual(published.split('\n').slice(0, 5));
    expect(lines.slice(8)).toEqual(published.split('\n').slice(5));
    expect(parseUpdateManifest(merged).files.map((file) => file.url)).toEqual([
      'HA-Desktop-Widget-4.2.1-win-x64-Setup.exe',
      'HA-Desktop-Widget-4.2.1-win-arm64-Setup.exe',
    ]);
  });

  it('keeps Windows line endings when the manifest has them', () => {
    const merged = mergeWindowsManifests(
      x64Manifest().replaceAll('\n', '\r\n'),
      arm64Manifest().replaceAll('\n', '\r\n')
    );
    expect(merged).toBe(
      mergeWindowsManifests(x64Manifest(), arm64Manifest()).replaceAll('\n', '\r\n')
    );
  });

  it('refuses two builds of different versions', () => {
    expect(() => mergeWindowsManifests(x64Manifest(), arm64Manifest('4.3.1'))).toThrow(
      'latest.yml is for version 4.3.0 and latest-win-arm64.yml for 4.3.1.'
    );
  });

  it('refuses a manifest that is not the x64 build’s own', () => {
    expect(() => mergeWindowsManifests(arm64Manifest(), arm64Manifest())).toThrow(
      `latest.yml should offer the x64 installer and nothing else, but offers ${ARM64}.`
    );
    // Merged already: a second arm64 entry would be offered twice.
    const merged = mergeWindowsManifests(x64Manifest(), arm64Manifest());
    expect(() => mergeWindowsManifests(merged, arm64Manifest())).toThrow(
      `latest.yml should offer the x64 installer and nothing else, but offers ${X64}, ${ARM64}.`
    );
    const elsewhere = x64Manifest().replace(`path: ${X64}`, 'path: something-else.exe');
    expect(() => mergeWindowsManifests(elsewhere, arm64Manifest())).toThrow(
      `latest.yml updates to something-else.exe, not ${X64}.`
    );
  });

  it('refuses a part that is not the arm64 build’s own', () => {
    expect(() => mergeWindowsManifests(x64Manifest(), x64Manifest())).toThrow(
      `latest-win-arm64.yml should offer the arm64 installer and nothing else, but offers ${X64}.`
    );
    const empty = ['version: 4.3.0', 'files:', `path: ${ARM64}`, ''].join('\n');
    expect(() => mergeWindowsManifests(x64Manifest(), empty)).toThrow(
      'latest-win-arm64.yml should offer the arm64 installer and nothing else, but offers nothing.'
    );
  });

  it('refuses a manifest it cannot read rather than guessing', () => {
    expect(() => mergeWindowsManifests(x64Manifest(), 'version: [4.3.0\n  what\n')).toThrow(
      /^latest-win-arm64\.yml: line 2 is not in the update manifest shape/
    );
  });
});

describe('merging the manifests of a release folder', () => {
  let directory;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-merge-manifests-'));
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('is named so that it cannot be taken for a manifest an installed copy asks for', () => {
    // electron-updater asks for latest.yml on Windows, on every processor.
    expect(ARM64_PART).toBe('latest-win-arm64.yml');
  });

  it('writes the merged latest.yml and removes the arm64 part', () => {
    fs.writeFileSync(path.join(directory, 'latest.yml'), x64Manifest());
    fs.writeFileSync(path.join(directory, ARM64_PART), arm64Manifest());
    mergeWindowsManifestFiles(directory);
    expect(fs.readdirSync(directory)).toEqual(['latest.yml']);
    expect(fs.readFileSync(path.join(directory, 'latest.yml'), 'utf8')).toBe(
      mergeWindowsManifests(x64Manifest(), arm64Manifest())
    );
  });

  it('turns what the two build jobs upload into the Windows files the release check accepts', () => {
    const version = '4.3.0';
    for (const name of expectedReleaseFiles(version)) {
      fs.writeFileSync(path.join(directory, name), `contents of ${name}`);
    }
    fs.writeFileSync(
      path.join(directory, 'latest.yml'),
      manifest(version, X64, `contents of ${X64}`)
    );
    fs.writeFileSync(
      path.join(directory, ARM64_PART),
      manifest(version, ARM64, `contents of ${ARM64}`)
    );
    // The other systems' manifests are stand-ins here; only what is said about Windows counts.
    const aboutWindows = () =>
      checkReleaseFiles(directory, version).filter((problem) =>
        /latest(-win-arm64)?\.yml/.test(problem)
      );
    expect(aboutWindows()).toEqual([
      'latest-win-arm64.yml is not in the release file set.',
      `latest.yml does not list ${ARM64}.`,
    ]);
    mergeWindowsManifestFiles(directory);
    expect(aboutWindows()).toEqual([]);
  });

  it.each(['latest.yml', 'latest-win-arm64.yml'])(
    'fails without %s and leaves the folder as it was',
    (name) => {
      fs.writeFileSync(path.join(directory, 'latest.yml'), x64Manifest());
      fs.writeFileSync(path.join(directory, ARM64_PART), arm64Manifest());
      fs.rmSync(path.join(directory, name));
      const before = fs.readdirSync(directory);
      expect(() => mergeWindowsManifestFiles(directory)).toThrow(
        `${name} is missing: each Windows build job uploads the manifest of its installer.`
      );
      expect(fs.readdirSync(directory)).toEqual(before);
    }
  );

  it('leaves both files alone when they do not belong together', () => {
    fs.writeFileSync(path.join(directory, 'latest.yml'), x64Manifest());
    fs.writeFileSync(path.join(directory, ARM64_PART), arm64Manifest('4.3.1'));
    expect(() => mergeWindowsManifestFiles(directory)).toThrow('for version 4.3.0');
    expect(fs.readFileSync(path.join(directory, 'latest.yml'), 'utf8')).toBe(x64Manifest());
    expect(fs.existsSync(path.join(directory, ARM64_PART))).toBe(true);
  });
});

describe('where the merge happens', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/build-release.yml'), 'utf8');

  const windowsJob = workflow.slice(
    workflow.indexOf('\n  build:\n'),
    workflow.indexOf('\n  build-mac:\n')
  );

  it('the arm64 build job sets its manifest aside under the part’s name', () => {
    // Both jobs write dist/latest.yml, and the release takes the files of every job into one
    // folder, where the second would silently replace the first.
    expect(workflow).toContain(`Rename-Item dist/latest.yml ${ARM64_PART}`);
    // That job and no other, after its installer was started and before its files are uploaded.
    const step = [
      '      - name: Set the arm64 update manifest aside for the merge',
      "        if: matrix.arch == 'arm64'",
      '        shell: pwsh',
      `        run: Rename-Item dist/latest.yml ${ARM64_PART}`,
      '',
      '      - name: Upload Windows artifacts',
    ].join('\n');
    expect(windowsJob).toContain(step);
    expect(windowsJob.indexOf('node scripts/smoke-launch-release.cjs')).toBeLessThan(
      windowsJob.indexOf(step)
    );
  });

  it('each Windows build job uploads its installer, its block map and its manifest', () => {
    const upload = windowsJob.slice(windowsJob.indexOf('      - name: Upload Windows artifacts'));
    expect(upload).toContain(
      [
        '          name: platform-windows-${{ matrix.arch }}-${{ matrix.kind }}',
        '          path: |',
        '            dist/*.exe',
        '            dist/*.blockmap',
        '            dist/*.yml',
        '            !dist/builder-debug.yml',
        '          if-no-files-found: error',
      ].join('\n')
    );
  });

  it('all Windows build jobs start what they built, and no step may fail quietly', () => {
    const smoke = windowsJob.slice(
      windowsJob.indexOf('      - name: Smoke launch Windows release files')
    );
    // No condition: the arm64 job installs and starts its installer on its own runner too.
    expect(smoke.slice(0, smoke.indexOf('\n\n'))).toBe(
      [
        '      - name: Smoke launch Windows release files',
        '        timeout-minutes: 10',
        '        env:',
        '          RELEASE_VERSION: ${{ inputs.release_version }}',
        '          WINDOWS_KIND: ${{ matrix.kind }}',
        '        run: node scripts/smoke-launch-release.cjs dist "$env:RELEASE_VERSION" "$env:WINDOWS_KIND"',
      ].join('\n')
    );
    expect(windowsJob).toContain('    name: build (${{ matrix.arch }}, ${{ matrix.kind }})\n');
    expect(workflow).not.toContain('continue-on-error');
  });

  it('the release merges before it checks the file set, in the job without dependencies', () => {
    const assemble = workflow.slice(workflow.indexOf('\n  assemble-release:'));
    const merge = assemble.indexOf('node scripts/merge-windows-update-manifests.cjs release-files');
    const check = assemble.indexOf('node scripts/check-release-files.cjs release-files');
    expect(merge).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(merge);
    // The job installs nothing, so the script may only need Node itself and its neighbours.
    expect(assemble.slice(0, assemble.indexOf('\n  publish-release:'))).not.toContain('npm ci');
    const script = fs.readFileSync(
      path.join(root, 'scripts/merge-windows-update-manifests.cjs'),
      'utf8'
    );
    const required = [...script.matchAll(/require\('([^']+)'\)/g)].map((match) => match[1]);
    expect(required.sort()).toEqual(['./check-release-files.cjs', 'node:fs', 'node:path']);
  });

  it('a pull request that changes the merge rehearses a release', () => {
    const trigger = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    expect(trigger).toContain('      - scripts/merge-windows-update-manifests.cjs\n');
  });
});
