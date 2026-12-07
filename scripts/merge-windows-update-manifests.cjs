#!/usr/bin/env node
'use strict';

/**
 * Makes the one Windows update manifest out of the two the Windows build jobs wrote.
 *
 *   node scripts/merge-windows-update-manifests.cjs <release files dir>
 *
 * An installed copy on Windows asks every release for latest.yml, whatever its processor, and takes
 * from its `files` list the installer with its own processor in the name (electron-updater's
 * findFile), or the first one when none has. The x64 and the arm64 installer are built by separate
 * jobs, each on a runner with that processor, and each job's electron-builder writes a latest.yml
 * that offers only its own installer. The arm64 job uploads its one as latest-win-arm64.yml. This
 * adds the arm64 installer's entry, exactly as electron-builder wrote it, to latest.yml after the
 * x64 one, and removes the part. Everything else in latest.yml stays as the x64 job wrote it:
 * `path` and the top-level `sha512`, which updaters older than the `files` list read, keep naming
 * the x64 installer.
 *
 * It runs in the job that assembles the release, which installs nothing, so it needs only Node and
 * the manifest reader of scripts/check-release-files.cjs. That check runs next and compares every
 * hash and size in the merged manifest with the files themselves.
 */

const fs = require('node:fs');
const path = require('node:path');
const { parseUpdateManifest } = require('./check-release-files.cjs');

const MANIFEST = 'latest.yml';
const ARM64_PART = 'latest-win-arm64.yml';
const INSTALLERS = { x64: /-win-x64-Setup\.exe$/, arm64: /-win-arm64-Setup\.exe$/ };

/** Reads `text` as the manifest of the one installer built for `arch`, or throws saying why not. */
function readOwnManifest(name, text, arch) {
  let manifest;
  try {
    manifest = parseUpdateManifest(text);
  } catch (error) {
    throw new Error(`${name}: ${error.message}`, { cause: error });
  }
  const urls = manifest.files.map((file) => file.url);
  if (urls.length !== 1 || !INSTALLERS[arch].test(urls[0] || '')) {
    throw new Error(
      `${name} should offer the ${arch} installer and nothing else, but offers ${urls.join(', ') || 'nothing'}.`
    );
  }
  if (manifest.path !== urls[0]) {
    throw new Error(`${name} updates to ${manifest.path || '(nothing)'}, not ${urls[0]}.`);
  }
  return manifest;
}

/** The lines of the `files:` list of a manifest, and where in its lines they are. */
function filesBlock(lines) {
  const start = lines.findIndex((line) => /^files:\s*$/.test(line)) + 1;
  let end = start;
  while (end < lines.length && /^(?: {2}| {4})\S/.test(lines[end])) end += 1;
  return { start, end };
}

/**
 * latest.yml for both processors.
 * @param {string} x64Text - latest.yml as the x64 build wrote it.
 * @param {string} arm64Text - latest.yml as the arm64 build wrote it.
 * @returns {string} The x64 manifest with the arm64 installer added to its `files` list.
 */
function mergeWindowsManifests(x64Text, arm64Text) {
  const x64 = readOwnManifest(MANIFEST, x64Text, 'x64');
  const arm64 = readOwnManifest(ARM64_PART, arm64Text, 'arm64');
  if (x64.version !== arm64.version) {
    throw new Error(
      `${MANIFEST} is for version ${x64.version} and ${ARM64_PART} for ${arm64.version}.`
    );
  }
  const eol = x64Text.includes('\r\n') ? '\r\n' : '\n';
  const lines = x64Text.split(/\r?\n/);
  const armLines = arm64Text.split(/\r?\n/);
  const armBlock = filesBlock(armLines);
  lines.splice(filesBlock(lines).end, 0, ...armLines.slice(armBlock.start, armBlock.end));
  const merged = lines.join(eol);

  // Read it back: the merge is only done when the result is the manifest it set out to write.
  const result = parseUpdateManifest(merged);
  const urls = result.files.map((file) => file.url);
  if (urls.length !== 2 || urls[0] !== x64.files[0].url || urls[1] !== arm64.files[0].url) {
    throw new Error(
      `The merged ${MANIFEST} offers ${urls.join(', ')}, which is not both installers.`
    );
  }
  return merged;
}

/** Merges <directory>/latest-win-arm64.yml into <directory>/latest.yml and removes the part. */
function mergeWindowsManifestFiles(directory) {
  const read = (name) => {
    const file = path.join(directory, name);
    if (!fs.existsSync(file)) {
      throw new Error(
        `${name} is missing: each Windows build job uploads the manifest of its installer.`
      );
    }
    return fs.readFileSync(file, 'utf8');
  };
  const merged = mergeWindowsManifests(read(MANIFEST), read(ARM64_PART));
  fs.writeFileSync(path.join(directory, MANIFEST), merged);
  fs.rmSync(path.join(directory, ARM64_PART));
  return merged;
}

if (require.main === module) {
  const [directory, ...rest] = process.argv.slice(2);
  if (!directory || rest.length > 0) {
    console.error('Usage: node scripts/merge-windows-update-manifests.cjs <release files dir>');
    process.exit(2);
  }
  try {
    const merged = mergeWindowsManifestFiles(directory);
    console.log(`${MANIFEST} now offers the installer for each processor:`);
    console.log(merged);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { ARM64_PART, mergeWindowsManifests, mergeWindowsManifestFiles };
