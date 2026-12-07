#!/usr/bin/env node
'use strict';

/**
 * Builds the layer-shell helper (vendor/windowtolayer) that every Linux package ships.
 *
 *   node scripts/build-layer-shell-helper.cjs [x64|arm64]
 *
 * The helper is built as a static musl binary, so it starts on any glibc, for the processor named
 * or else the one this runs on. It is then checked against the glibc floor
 * (scripts/check-glibc-floor.cjs) and copied to vendor/windowtolayer/target/static/linux-<arch>/,
 * where electron-builder.yml picks up the one for the package it is building: cargo names its
 * output folder after the Rust target (x86_64-unknown-linux-musl), which electron-builder cannot
 * spell from the architecture of a package.
 *
 * It needs cargo with the Rust target installed (`rustup target add <target>`), and `readelf`.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HELPER = 'windowtolayer';
const CRATE = path.join('vendor', HELPER);

// electron-builder's name for a processor, and the Rust target that builds for it.
const RUST_TARGETS = {
  x64: 'x86_64-unknown-linux-musl',
  arm64: 'aarch64-unknown-linux-musl',
};

/**
 * How to build the helper for one processor.
 * @param {string} arch - 'x64' or 'arm64', as electron-builder names them.
 * @param {object} [options]
 * @param {string} [options.hostArch] - The processor the build runs on.
 * @param {object} [options.env] - The environment the build starts from.
 * @returns {{target: string, cargoArgs: string[], env: object, built: string, staged: string}}
 *   `built` is where cargo leaves the helper and `staged` where the packages take it from, both
 *   relative to the repository.
 */
function helperBuildPlan(arch, { hostArch = process.arch, env = process.env } = {}) {
  const target = RUST_TARGETS[arch];
  if (!target) {
    throw new Error(
      `No layer-shell helper is built for ${arch}: only ${Object.keys(RUST_TARGETS).join(' and ')}.`
    );
  }
  const buildEnv = { ...env };
  // Built for another processor, the helper has to be linked by a linker that knows that
  // processor. The one that comes with Rust does, and a static musl binary needs nothing else.
  const linker = `CARGO_TARGET_${target.toUpperCase().replaceAll('-', '_')}_LINKER`;
  if (arch !== hostArch && !buildEnv[linker]) buildEnv[linker] = 'rust-lld';
  return {
    target,
    cargoArgs: [
      'build',
      '--release',
      '--locked',
      '--target',
      target,
      '--manifest-path',
      path.posix.join('vendor', HELPER, 'Cargo.toml'),
    ],
    env: buildEnv,
    built: path.join(CRATE, 'target', target, 'release', HELPER),
    staged: path.join(CRATE, 'target', 'static', `linux-${arch}`, HELPER),
  };
}

/** Builds, checks and stages the helper for `arch`. Returns where it was staged. */
function buildLayerShellHelper(arch = process.arch, { root = ROOT, run = execFileSync } = {}) {
  const plan = helperBuildPlan(arch);
  run('cargo', plan.cargoArgs, { cwd: root, env: plan.env, stdio: 'inherit' });
  run(process.execPath, [path.join(__dirname, 'check-glibc-floor.cjs'), plan.built], {
    cwd: root,
    stdio: 'inherit',
  });
  const staged = path.join(root, plan.staged);
  fs.mkdirSync(path.dirname(staged), { recursive: true });
  fs.copyFileSync(path.join(root, plan.built), staged);
  fs.chmodSync(staged, 0o755);
  return plan.staged;
}

if (require.main === module) {
  const [arch = process.arch, ...rest] = process.argv.slice(2);
  if (rest.length > 0) {
    console.error('Usage: node scripts/build-layer-shell-helper.cjs [x64|arm64]');
    process.exit(2);
  }
  try {
    console.log(`Layer-shell helper for ${arch} is at ${buildLayerShellHelper(arch)}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { buildLayerShellHelper, helperBuildPlan, RUST_TARGETS };
