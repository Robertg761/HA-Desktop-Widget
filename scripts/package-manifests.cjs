'use strict';

// Runs in the signing job without npm dependencies. Keep the output outside release-files.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { appId, homepage } = require('../package.json');
const {
  CHECKSUMS_FILE_NAME,
  SIGNATURE_FILE_NAME,
  parseChecksums,
  verifyChecksumsSignature,
} = require('../src/update-signature.cjs');

const root = path.resolve(__dirname, '..');
const templates = [
  'homebrew/ha-desktop-widget.rb',
  'scoop/ha-desktop-widget.json',
  `flatpak/${appId}.yml`,
  `flatpak/${appId}.metainfo.xml`,
  'nix/default.nix',
];

function generateManifests({ version, date, directory, output, publicKeys }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable release version');
  const read = (name) => fs.readFileSync(path.join(directory, name), 'utf8');
  const checksums = read(CHECKSUMS_FILE_NAME);
  if (!verifyChecksumsSignature(checksums, read(SIGNATURE_FILE_NAME), publicKeys)) {
    throw new Error('Invalid release checksum signature');
  }

  const entries = parseChecksums(checksums);
  const values = { VERSION: version, DATE: date, APP_ID: appId };
  const assets = {
    DMG: 'universal.dmg',
    PORTABLE: 'win-x64-Portable.exe',
    X64_DEB: 'linux-amd64.deb',
    ARM_DEB: 'linux-arm64.deb',
    X64_IMAGE: 'linux-x86_64.AppImage',
    ARM_IMAGE: 'linux-arm64.AppImage',
  };
  for (const [key, suffix] of Object.entries(assets)) {
    const file = `HA-Desktop-Widget-${version}-${suffix}`;
    const matches = entries.filter(({ name }) => name === file);
    if (matches.length !== 1) throw new Error(`Expected one signed checksum for ${file}`);
    values[`${key}_URL`] = `${homepage}/releases/download/v${version}/${file}`;
    values[`${key}_SHA256`] = matches[0].hash;
  }

  for (const file of templates) {
    const template = fs.readFileSync(path.join(root, 'packaging', file + '.in'), 'utf8');
    const rendered = template.replace(/@([A-Z0-9_]+)@/g, (_, key) => {
      if (!Object.hasOwn(values, key)) throw new Error(`Unknown placeholder ${key} in ${file}`);
      return values[key];
    });
    const destination = path.join(output, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, rendered);
  }
  for (const format of ['flatpak', 'nix']) {
    const desktop = `${appId}.desktop`;
    fs.copyFileSync(path.join(root, 'packaging/arch', desktop), path.join(output, format, desktop));
    fs.copyFileSync(
      path.join(root, 'build/icons/512x512.png'),
      path.join(output, format, 'icon.png')
    );
  }
}

if (require.main === module) {
  const [version, directory, output] = process.argv.slice(2);
  if (!output)
    throw new Error('Usage: node scripts/package-manifests.cjs VERSION CHECKSUM_DIR OUTPUT');
  // Use the tagged commit date so rebuilding the definitions later gives the same metadata.
  const date = execFileSync('git', ['log', '-1', '--format=%cs', `refs/tags/v${version}`, '--'], {
    cwd: root,
    encoding: 'utf8',
  });
  generateManifests({ version, directory, output, date: date.trim() });
}

module.exports = { generateManifests };
