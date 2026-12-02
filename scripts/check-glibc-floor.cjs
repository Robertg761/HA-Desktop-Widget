#!/usr/bin/env node
// Fails when a Linux binary we ship needs a newer glibc than the oldest distro we support.
//
// The layer-shell helper (vendor/windowtolayer) is built as a static musl binary so it runs on
// any glibc, but a build on the wrong target would quietly need whatever glibc the build machine
// has (2.39 on ubuntu-latest), and the loader would refuse it on older distributions. The app only
// logs that and keeps a normal window, so nothing else would notice.
//
// Built for musl, the helper needs no glibc at all, so on today's build this check always passes.
// It is there for the build that changes: a target switched back to glibc, or a dependency that
// links a system library, fails here instead of shipping a helper older distributions refuse.
//
// Usage: node scripts/check-glibc-floor.cjs <binary>
// It reads the binary's version needs with `readelf` (binutils).
const { execFileSync } = require('node:child_process');

// The oldest glibc we support, and the distributions that have it. Change them together.
const GLIBC_FLOOR = '2.31';
const FLOOR_DISTRIBUTIONS = 'Ubuntu 20.04 and Debian 11';

/**
 * Compares two dotted version numbers part by part, as numbers ("2.9" is older than "2.31").
 * @param {string} a
 * @param {string} b
 * @returns {number} Below zero when `a` is older, zero when equal, above zero when newer.
 */
function compareVersions(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * The glibc versions a binary needs, from `readelf --wide --version-info` output. The loader
 * refuses a binary for any GLIBC_x.y it needs that is not flagged WEAK, so each need says whether
 * it is weak.
 * @param {string} readelfOutput
 * @returns {{version: string, weak: boolean}[]}
 */
function parseGlibcNeeds(readelfOutput) {
  const needs = [];
  for (const line of String(readelfOutput).split('\n')) {
    const match = line.match(/Name:\s*GLIBC_([0-9]+(?:\.[0-9]+)*)\s+Flags:\s*([^\s]+)/);
    if (match) needs.push({ version: match[1], weak: /WEAK/i.test(match[2]) });
  }
  return needs;
}

/**
 * Whether a binary starts on a system with glibc `floor`: true when no glibc version it needs
 * (weak ones aside) is newer.
 * @param {string} readelfOutput `readelf --wide --version-info` output for the binary.
 * @param {string} [floor] The oldest glibc it must start on; tests pass others.
 * @returns {{ok: boolean, newest: string|null, floor: string, usesGlibc: boolean}} `newest` is the
 *   newest version it needs, null for none; `usesGlibc` is false for a static binary.
 */
function checkGlibcFloor(readelfOutput, floor = GLIBC_FLOOR) {
  const needs = parseGlibcNeeds(readelfOutput);
  const required = needs.filter((need) => !need.weak).map((need) => need.version);
  const newest = required.sort(compareVersions).pop() || null;
  return {
    ok: newest === null || compareVersions(newest, floor) <= 0,
    newest,
    floor,
    usesGlibc: needs.length > 0,
  };
}

/**
 * Checks the binary named on the command line against the floor.
 * @param {string[]} argv process.argv
 * @returns {number} The exit code: 0 when it passes, 1 when it needs a newer glibc, 2 for usage.
 */
function main(argv) {
  const [binary] = argv.slice(2);
  if (!binary) {
    console.error('Usage: node scripts/check-glibc-floor.cjs <binary>');
    return 2;
  }
  const output = execFileSync('readelf', ['--wide', '--version-info', binary], {
    encoding: 'utf8',
  });
  const result = checkGlibcFloor(output);
  if (!result.ok) {
    console.error(
      `${binary} needs GLIBC_${result.newest}, newer than the supported floor of glibc ` +
        `${result.floor}. It would not start on ${FLOOR_DISTRIBUTIONS}.`
    );
    return 1;
  }
  console.log(
    result.usesGlibc
      ? `${binary} needs at most glibc ${result.newest} (floor ${result.floor}).`
      : `${binary} needs no glibc symbol versions (floor ${result.floor}).`
  );
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv);
}

module.exports = { checkGlibcFloor, parseGlibcNeeds, compareVersions, GLIBC_FLOOR };
