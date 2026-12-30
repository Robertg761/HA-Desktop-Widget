const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const nodeCrypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');
const { appId } = require('../../package.json');
const { expectedReleaseFiles } = require('../../scripts/check-release-files.cjs');
const { generateManifests } = require('../../scripts/package-manifests.cjs');

const version = '9.8.7';
const date = '2026-09-12';
const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('ed25519');
const publicKeys = [publicKey.export({ type: 'spki', format: 'der' }).toString('base64')];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-manifests-'));
const output = path.join(directory, 'output');
const options = { version, directory, output, date, publicKeys };
const hashes = Object.fromEntries(
  expectedReleaseFiles(version).map((name) => [
    name,
    nodeCrypto.createHash('sha256').update(name).digest('hex'),
  ])
);
const lines = Object.entries(hashes).map(([name, hash]) => `${hash}  ${name}\n`);
const read = (file) => fs.readFileSync(path.join(output, file), 'utf8');

function sign(entries) {
  const text = entries.join('');
  fs.writeFileSync(path.join(directory, 'SHA256SUMS'), text);
  const signature = nodeCrypto.sign(null, Buffer.from(text), privateKey);
  fs.writeFileSync(path.join(directory, 'SHA256SUMS.sig'), signature.toString('base64'));
}

function asset(suffix) {
  const name = `HA-Desktop-Widget-${version}-${suffix}`;
  const url = `https://github.com/Robertg761/HA-Desktop-Widget/releases/download/v${version}/${name}`;
  return { url, sha256: hashes[name] };
}

beforeAll(() => {
  sign(lines);
  generateManifests(options);
});
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

test('Homebrew installs the universal app', () => {
  const cask = read('homebrew/ha-desktop-widget.rb');
  const { url, sha256 } = asset('universal.dmg');
  expect(cask).toContain(`version "${version}"`);
  expect(cask).toContain(`url "${url}"`);
  expect(cask).toContain(`sha256 "${sha256}"`);
  expect(cask).toContain('app "HA Desktop Widget.app"');
  const ruby = spawnSync('ruby', ['-c'], { input: cask });
  if (ruby.error?.code !== 'ENOENT') expect(ruby.status).toBe(0);
});

test('Scoop renames the x64 portable executable to the shortcut target', () => {
  const manifest = JSON.parse(read('scoop/ha-desktop-widget.json'));
  const { url, sha256 } = asset('win-x64-Portable.exe');
  expect(manifest.version).toBe(version);
  expect(manifest.architecture).toEqual({
    '64bit': { url: url + '#/' + manifest.bin, hash: sha256 },
  });
  expect(manifest.shortcuts[0][0]).toBe(manifest.bin);
});

test('Flatpak selects the matching deb and ships the desktop and AppStream files', () => {
  const manifest = yaml.load(read(`flatpak/${appId}.yml`));
  expect(manifest['app-id']).toBe(appId);
  expect(manifest['finish-args']).toEqual(
    expect.arrayContaining([
      '--socket=wayland',
      '--socket=fallback-x11',
      '--share=network',
      '--talk-name=org.kde.StatusNotifierWatcher',
      '--talk-name=org.freedesktop.secrets',
    ])
  );
  const sources = manifest.modules[0].sources;
  for (const [arch, deb] of [
    ['x86_64', 'amd64'],
    ['aarch64', 'arm64'],
  ]) {
    expect(sources.find((source) => source['only-arches']?.includes(arch))).toMatchObject(
      asset(`linux-${deb}.deb`)
    );
  }
  for (const source of sources.filter((entry) => entry.path)) {
    expect(fs.existsSync(path.join(output, 'flatpak', source.path))).toBe(true);
  }
  const xml = read(`flatpak/${appId}.metainfo.xml`);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  expect(doc.querySelector('component > id').textContent).toBe(appId);
  expect(doc.querySelector('launchable').textContent).toBe(appId + '.desktop');
  expect(doc.querySelector('release').getAttribute('version')).toBe(version);
  expect(doc.querySelector('release').getAttribute('date')).toBe(date);
});

test('Nix pins each system to its AppImage', () => {
  const nix = read('nix/default.nix');
  expect(nix).toContain(`version = "${version}";`);
  for (const [system, arch] of [
    ['x86_64', 'x86_64'],
    ['aarch64', 'arm64'],
  ]) {
    const { url, sha256 } = asset(`linux-${arch}.AppImage`);
    const source = nix.split(`${system}-linux = {`)[1].split('};')[0];
    expect(source).toContain(`url = "${url}";`);
    expect(source).toContain(`sha256 = "${sha256}";`);
  }
  expect(read(`nix/${appId}.desktop`)).toContain('Exec=ha-desktop-widget --show');
});

test('rejects tampering, version mismatches and ambiguous or missing hashes', () => {
  sign(lines);
  fs.appendFileSync(path.join(directory, 'SHA256SUMS'), '\n');
  expect(() => generateManifests(options)).toThrow(/signature/);
  sign(lines);
  expect(() => generateManifests({ ...options, version: '9.8.8' })).toThrow(/checksum/);
  expect(() => generateManifests({ ...options, version: '9.8.7-beta.1' })).toThrow(/stable/);
  const dmg = lines.find((line) => line.endsWith('.dmg\n'));
  sign([...lines, dmg]);
  expect(() => generateManifests(options)).toThrow(/universal.dmg/);
  sign(lines.filter((line) => line !== dmg));
  expect(() => generateManifests(options)).toThrow(/universal.dmg/);
});

test('only stable publication exports recipes, separately from the signed files', () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, '../../.github/workflows/release.yml'),
    'utf8'
  );
  const steps = yaml.load(workflow).jobs['publish-release'].steps;
  const signIndex = steps.findIndex((step) => step.run?.includes('sign-release-checksums.cjs'));
  const generateIndex = steps.findIndex((step) => step.run?.includes('package-manifests.cjs'));
  const uploadIndex = steps.findIndex((step) => step.with?.path === 'package-manifests/');
  expect(signIndex).toBeGreaterThanOrEqual(0);
  expect(generateIndex).toBeGreaterThan(signIndex);
  expect(uploadIndex).toBeGreaterThan(generateIndex);
  expect(steps[generateIndex].run).toContain('"$RELEASE_VERSION" release-files package-manifests');
  for (const index of [generateIndex, uploadIndex]) {
    expect(steps[index].if).toBe("needs.validate.outputs.release_prerelease == 'false'");
  }
});
