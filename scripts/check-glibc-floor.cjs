#!/usr/bin/env node
// Fails when a Linux binary we ship needs a newer glibc than the oldest distro we support.
//
// The layer-shell helper (vendor/windowtolayer) is built as a static musl binary so it runs on
// any glibc, but a build on the wrong target would quietly need whatever glibc the build machine
// has (2.39 on ubuntu-latest), and the loader would refuse it on Debian 12 or Ubuntu 22.04. The
// app only logs that and keeps a normal window, so nothing else would notice.
//
// Usage: node scripts/check-glibc-floor.cjs <binary> [--floor 2.31]
// It reads the binary's version needs with `readelf` (binutils).
const { execFileSync } = require('node:child_process');

const DEFAULT_FLOOR = '2.31';

function compareVersions(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// Reads `readelf --wide --version-info` output. The loader refuses a binary for any GLIBC_x.y
// it needs that is not flagged WEAK, so weak entries do not count against the floor.
function parseGlibcNeeds(readelfOutput) {
  const needs = [];
  for (const line of String(readelfOutput).split('\n')) {
    const match = line.match(/Name:\s*GLIBC_([0-9]+(?:\.[0-9]+)*)\s+Flags:\s*([^\s]+)/);
    if (match) needs.push({ version: match[1], weak: /WEAK/i.test(match[2]) });
  }
  return needs;
}

function checkGlibcFloor(readelfOutput, floor = DEFAULT_FLOOR) {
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

function main(argv) {
  const args = argv.slice(2);
  const floorIndex = args.indexOf('--floor');
  const floor = floorIndex >= 0 ? args.splice(floorIndex, 2)[1] : DEFAULT_FLOOR;
  const [binary] = args;
  if (!binary || !/^[0-9]+(\.[0-9]+)*$/.test(floor || '')) {
    console.error('Usage: node scripts/check-glibc-floor.cjs <binary> [--floor 2.31]');
    return 2;
  }
  const output = execFileSync('readelf', ['--wide', '--version-info', binary], {
    encoding: 'utf8',
  });
  const result = checkGlibcFloor(output, floor);
  if (!result.ok) {
    console.error(
      `${binary} needs GLIBC_${result.newest}, newer than the supported floor of glibc ${floor}. ` +
        'It would not start on older distributions (Debian 12, Ubuntu 22.04, RHEL 9).'
    );
    return 1;
  }
  console.log(
    result.usesGlibc
      ? `${binary} needs at most glibc ${result.newest} (floor ${floor}).`
      : `${binary} needs no glibc symbol versions (floor ${floor}).`
  );
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv);
}

module.exports = { checkGlibcFloor, parseGlibcNeeds, compareVersions, DEFAULT_FLOOR };
