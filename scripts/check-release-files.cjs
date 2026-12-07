#!/usr/bin/env node
'use strict';

/**
 * Checks the release file set before it is signed.
 *
 *   node scripts/check-release-files.cjs <dir> <version>
 *
 * <dir> holds the release files under their published names, and nothing else. The check fails
 * when a file the release must carry is missing, when a file the set does not name is present, or
 * when an update manifest (latest.yml, latest-mac.yml, latest-linux.yml, latest-linux-arm64.yml) or
 * the Arch PKGBUILD does not describe the files beside it: a missing manifest, or one that names a
 * file the release does not have or gives a different hash or size, stops every installed copy
 * from updating, and one that offers a file built for another processor hands that file to an
 * update. latest.yml is the one manifest that offers two processors' files: Windows has a single
 * manifest, from which an installed copy takes the installer with its own processor in the name.
 *
 * It runs in the job that holds the signing key, before `npm ci` could run there, so it needs no
 * dependency: the manifests are read with a small reader for the shape electron-builder writes,
 * which refuses any line it does not understand rather than guessing.
 */

const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PRODUCT = 'HA-Desktop-Widget';

function isPrerelease(version) {
  return version.includes('-');
}

/**
 * The release file set: every file a release of `version` publishes, by the name it is published
 * under, except SHA256SUMS and SHA256SUMS.sig, which signing adds. Betas carry no Arch files, since
 * the Arch recipe only builds stable versions.
 */
function expectedReleaseFiles(version) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Not a release version: ${version}`);
  }
  const files = [
    // Windows
    `${PRODUCT}-${version}-win-x64-Setup.exe`,
    `${PRODUCT}-${version}-win-x64-Setup.exe.blockmap`,
    `${PRODUCT}-${version}-win-x64-Portable.exe`,
    // Windows on Arm: an installer of its own. The portable build is x64 only.
    `${PRODUCT}-${version}-win-arm64-Setup.exe`,
    `${PRODUCT}-${version}-win-arm64-Setup.exe.blockmap`,
    'latest.yml',
    // macOS
    `${PRODUCT}-${version}-universal.dmg`,
    `${PRODUCT}-${version}-universal.dmg.blockmap`,
    `${PRODUCT}-${version}-universal-mac.zip`,
    `${PRODUCT}-${version}-universal-mac.zip.blockmap`,
    'latest-mac.yml',
    // Linux on 64-bit Intel and AMD
    `${PRODUCT}-${version}-linux-x86_64.AppImage`,
    `${PRODUCT}-${version}-linux-amd64.deb`,
    `${PRODUCT}-${version}-linux-x86_64.rpm`,
    'latest-linux.yml',
    // Linux on 64-bit ARM. Each package format has its own name for the processor.
    `${PRODUCT}-${version}-linux-arm64.AppImage`,
    `${PRODUCT}-${version}-linux-arm64.deb`,
    `${PRODUCT}-${version}-linux-aarch64.rpm`,
    'latest-linux-arm64.yml',
  ];
  if (!isPrerelease(version)) {
    files.push(`ha-desktop-widget-${version}-linux-x64.tar.gz`, 'PKGBUILD');
  }
  return files.sort();
}

/**
 * What each update manifest must offer: `path` is the file an installed copy downloads to update,
 * and `files` the files its `files` list must name, those and no other. An installed copy on Linux
 * reads the manifest for its own processor: latest-linux.yml on 64-bit Intel and AMD, and
 * latest-linux-arm64.yml on 64-bit ARM (electron-updater adds the processor to the name for every
 * one but x64). On Windows it reads latest.yml on every processor and takes from `files` the
 * installer with its own processor in the name, or the first one when it finds none (electron-
 * updater's findFile). So latest.yml offers both installers, and `first` says which must lead: the
 * x64 one, which is also what `path` names for updaters older than the `files` list.
 */
function expectedManifests(version) {
  return {
    'latest.yml': {
      path: `${PRODUCT}-${version}-win-x64-Setup.exe`,
      files: [
        `${PRODUCT}-${version}-win-x64-Setup.exe`,
        `${PRODUCT}-${version}-win-arm64-Setup.exe`,
      ],
      first: `${PRODUCT}-${version}-win-x64-Setup.exe`,
    },
    'latest-mac.yml': {
      path: `${PRODUCT}-${version}-universal-mac.zip`,
      files: [`${PRODUCT}-${version}-universal-mac.zip`, `${PRODUCT}-${version}-universal.dmg`],
    },
    'latest-linux.yml': {
      path: `${PRODUCT}-${version}-linux-x86_64.AppImage`,
      files: [
        `${PRODUCT}-${version}-linux-x86_64.AppImage`,
        `${PRODUCT}-${version}-linux-amd64.deb`,
        `${PRODUCT}-${version}-linux-x86_64.rpm`,
      ],
    },
    'latest-linux-arm64.yml': {
      path: `${PRODUCT}-${version}-linux-arm64.AppImage`,
      files: [
        `${PRODUCT}-${version}-linux-arm64.AppImage`,
        `${PRODUCT}-${version}-linux-arm64.deb`,
        `${PRODUCT}-${version}-linux-aarch64.rpm`,
      ],
    },
  };
}

function unquote(value) {
  const text = value.trim();
  if (text.length >= 2 && text[0] === "'" && text.at(-1) === "'") {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.length >= 2 && text[0] === '"' && text.at(-1) === '"') {
    return JSON.parse(text);
  }
  return text;
}

/**
 * Reads an update manifest as electron-builder writes it: top-level `key: value` lines and one
 * `files:` list of `- url: ...` entries with indented `key: value` lines.
 */
function parseUpdateManifest(text) {
  const manifest = { files: [] };
  let inFiles = false;
  let entry = null;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const where = `line ${index + 1}`;
    const top = /^([A-Za-z][\w]*):(?: (.*))?$/.exec(line);
    if (top) {
      inFiles = top[1] === 'files';
      entry = null;
      if (inFiles) {
        if (top[2] !== undefined && top[2].trim()) throw new Error(`${where}: files is not a list`);
        return;
      }
      if (top[1] in manifest) throw new Error(`${where}: ${top[1]} appears twice`);
      manifest[top[1]] = unquote(top[2] ?? '');
      return;
    }
    const item = /^ {2}- ([A-Za-z][\w]*): (.*)$/.exec(line);
    if (item && inFiles) {
      entry = { [item[1]]: unquote(item[2]) };
      manifest.files.push(entry);
      return;
    }
    const field = /^ {4}([A-Za-z][\w]*): (.*)$/.exec(line);
    if (field && entry) {
      if (field[1] in entry) throw new Error(`${where}: ${field[1]} appears twice`);
      entry[field[1]] = unquote(field[2]);
      return;
    }
    throw new Error(`${where} is not in the update manifest shape: ${JSON.stringify(line)}`);
  });
  return manifest;
}

function sha512Base64(file) {
  return nodeCrypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
}

function sha256Hex(file) {
  return nodeCrypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function checkManifest(directory, name, expected, version, present, problems) {
  let manifest;
  try {
    manifest = parseUpdateManifest(fs.readFileSync(path.join(directory, name), 'utf8'));
  } catch (error) {
    problems.push(`${name}: ${error.message}`);
    return;
  }
  if (manifest.version !== version) {
    problems.push(`${name} is for version ${manifest.version || '(none)'}, not ${version}.`);
  }
  if (manifest.path !== expected.path) {
    problems.push(`${name} updates to ${manifest.path || '(nothing)'}, not ${expected.path}.`);
  }
  const urls = manifest.files.map((file) => file.url);
  for (const wanted of expected.files) {
    if (!urls.includes(wanted)) problems.push(`${name} does not list ${wanted}.`);
  }
  if (expected.first && urls.includes(expected.first) && urls[0] !== expected.first) {
    problems.push(`${name} lists ${urls[0]} first, not ${expected.first}.`);
  }
  for (const url of new Set(urls)) {
    if (url && urls.indexOf(url) !== urls.lastIndexOf(url)) {
      problems.push(`${name} lists ${url} more than once.`);
    }
  }
  const hashes = new Map();
  const hashOf = (file) => {
    if (!hashes.has(file)) hashes.set(file, sha512Base64(path.join(directory, file)));
    return hashes.get(file);
  };
  for (const file of manifest.files) {
    if (!file.url || !present.has(file.url)) {
      problems.push(`${name} names ${file.url || '(no url)'}, which is not in the release.`);
      continue;
    }
    if (!expected.files.includes(file.url)) {
      problems.push(`${name} offers ${file.url}, which is not one of its files.`);
    }
    if (file.sha512 !== hashOf(file.url)) {
      problems.push(`${name} gives ${file.url} a sha512 that does not match the file.`);
    }
    const size = fs.statSync(path.join(directory, file.url)).size;
    if (String(file.size) !== String(size)) {
      problems.push(`${name} gives ${file.url} size ${file.size}, but the file is ${size} bytes.`);
    }
  }
  // Older electron-updater versions read the top-level sha512 of `path`.
  if (manifest.sha512 !== undefined && present.has(manifest.path)) {
    if (manifest.sha512 !== hashOf(manifest.path)) {
      problems.push(`${name} gives ${manifest.path} a top-level sha512 that does not match.`);
    }
  }
}

function checkPkgbuild(directory, version, problems) {
  const text = fs.readFileSync(path.join(directory, 'PKGBUILD'), 'utf8');
  const archive = `ha-desktop-widget-${version}-linux-x64.tar.gz`;
  const pkgver = /^pkgver=(\S+)$/m.exec(text)?.[1];
  if (pkgver !== version) {
    problems.push(`PKGBUILD is for version ${pkgver || '(none)'}, not ${version}.`);
  }
  const sums = /^sha256sums=\('([0-9a-f]{64})'\)$/m.exec(text)?.[1];
  if (sums !== sha256Hex(path.join(directory, archive))) {
    problems.push(`PKGBUILD's sha256sums does not match ${archive}.`);
  }
}

/** Every problem with the files in `directory` as a release of `version`; empty when it is sound. */
function checkReleaseFiles(directory, version) {
  const expected = expectedReleaseFiles(version);
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const problems = [];
  for (const entry of entries) {
    if (!entry.isFile()) problems.push(`${entry.name} is not a plain file.`);
  }
  const present = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
  for (const name of expected) {
    if (!present.has(name)) problems.push(`Missing ${name}.`);
  }
  for (const name of [...present].sort()) {
    if (!expected.includes(name)) problems.push(`${name} is not in the release file set.`);
  }
  for (const [name, manifest] of Object.entries(expectedManifests(version))) {
    if (present.has(name)) checkManifest(directory, name, manifest, version, present, problems);
  }
  const archive = `ha-desktop-widget-${version}-linux-x64.tar.gz`;
  if (present.has('PKGBUILD') && present.has(archive)) checkPkgbuild(directory, version, problems);
  return problems;
}

if (require.main === module) {
  const [directory, version] = process.argv.slice(2);
  if (!directory || !version) {
    console.error('Usage: node scripts/check-release-files.cjs <directory> <version>');
    process.exit(2);
  }
  try {
    const problems = checkReleaseFiles(directory, version);
    if (problems.length > 0) {
      console.error(`The files for ${version} are not a complete, consistent release:`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    console.log(`Release file set for ${version} is complete and its manifests match:`);
    for (const name of expectedReleaseFiles(version)) console.log(`  ${name}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  checkReleaseFiles,
  expectedManifests,
  expectedReleaseFiles,
  parseUpdateManifest,
};
