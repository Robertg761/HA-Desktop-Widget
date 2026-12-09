const fs = require('fs');
const { execFileSync } = require('child_process');

const CORE_VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;
const RELEASE_VERSION_SYNC_PATTERN =
  /^chore: bump version to \d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?(?: \(#\d+\))?$/;
// What the website shows of a release, refreshed by the same commit when GitHub can be read: the
// download count and the download page's links to the release's files.
const WEBSITE_RELEASE_FILES = ['website/downloads.json', 'website/download.html'];
const RELEASE_VERSION_FILES = new Set([
  'package.json',
  'package-lock.json',
  ...WEBSITE_RELEASE_FILES,
]);
// The release workflow's record of a promoted beta on main (scripts/record-promoted-release.cjs).
// When main refuses the workflow's push, the record arrives as a squashed pull request, and
// GitHub adds the pull request's number to the subject.
const PROMOTED_RELEASE_SYNC_PATTERN = /^chore: release \d+\.\d+\.\d+(?: \(#\d+\))?$/;
const PROMOTED_RELEASE_FILES = new Set([
  ...RELEASE_VERSION_FILES,
  'CHANGELOG.md',
  'tests/fixtures/locale-pack-released-keys.json',
]);
// A release whose version main already had (Tag Release requires it) leaves only those two.
const WEBSITE_SYNC_PATTERN = /^chore: website files for \d+\.\d+\.\d+(?: \(#\d+\))?$/;
const WEBSITE_SYNC_FILES = new Set(WEBSITE_RELEASE_FILES);

function parseCoreVersion(value, label = 'version') {
  const normalized = String(value || '')
    .trim()
    .replace(/^v/, '');
  const match = CORE_VERSION_PATTERN.exec(normalized);
  if (!match) {
    throw new Error(`${label} must use X.Y.Z format; received ${value || '<empty>'}.`);
  }

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    version: normalized,
  };
}

function compareCoreVersions(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) {
      return left[key] - right[key];
    }
  }
  return 0;
}

function incrementPatch(version) {
  return {
    major: version.major,
    minor: version.minor,
    patch: version.patch + 1,
    version: `${version.major}.${version.minor}.${version.patch + 1}`,
  };
}

function resolveNightlyBeta({ configuredTarget, latestStableTag, tags = [] }) {
  const configured = parseCoreVersion(configuredTarget, 'Configured beta target');
  const latestStable = parseCoreVersion(latestStableTag, 'Latest stable tag');
  const nextPatch = incrementPatch(latestStable);
  const target = compareCoreVersions(configured, nextPatch) > 0 ? configured : nextPatch;
  const escapedTarget = target.version.replace(/\./g, '\\.');
  const betaPattern = new RegExp(`^v${escapedTarget}-beta\\.(\\d+)$`);

  let highestBetaNumber = 0;
  for (const tag of tags) {
    const match = betaPattern.exec(tag);
    if (match) {
      highestBetaNumber = Math.max(highestBetaNumber, Number(match[1]));
    }
  }

  // The stable tag of the target is pushed before its release is published (a promotion, or
  // Tag Release). Until then the latest stable release is still the one before, and a beta cut
  // now would be a beta of a version that is already being released.
  const stableTagExists = tags.includes(`v${target.version}`);

  const nextBetaNumber = highestBetaNumber + 1;
  return {
    stableTagExists,
    latestStableTag: `v${latestStable.version}`,
    targetVersion: target.version,
    nextBetaNumber,
    nextTag: `v${target.version}-beta.${nextBetaNumber}`,
  };
}

function isReleaseVersionSyncCommit(subject, files) {
  if (files.length === 0) return false;
  if (RELEASE_VERSION_SYNC_PATTERN.test(subject)) {
    return files.every((file) => RELEASE_VERSION_FILES.has(file));
  }
  if (PROMOTED_RELEASE_SYNC_PATTERN.test(subject)) {
    return files.every((file) => PROMOTED_RELEASE_FILES.has(file));
  }
  if (WEBSITE_SYNC_PATTERN.test(subject)) {
    return files.every((file) => WEBSITE_SYNC_FILES.has(file));
  }
  return false;
}

function isMergeCommit(commit, git) {
  const parents = git('git', ['show', '-s', '--format=%P', commit], { encoding: 'utf8' })
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return parents.length > 1;
}

function hasMeaningfulChanges(baseline, head = 'HEAD', git = execFileSync) {
  const commits = git('git', ['rev-list', '--reverse', `${baseline}..${head}`], {
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .filter(Boolean);

  return commits.some((commit) => {
    const subject = git('git', ['show', '-s', '--format=%s', commit], {
      encoding: 'utf8',
    }).trim();
    const files = git('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', commit], {
      encoding: 'utf8',
    })
      .split(/\r?\n/)
      .filter(Boolean);

    // A merge commit that changes nothing itself: the commits it brings in are in the list.
    if (files.length === 0 && isMergeCommit(commit, git)) return false;
    return !isReleaseVersionSyncCommit(subject, files);
  });
}

function readArgument(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${name} requires a value.`);
  }
  return value;
}

function writeOutputs(values) {
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
  }
  console.log(lines.join('\n'));
}

function main() {
  const targetFile = process.env.BETA_TARGET_FILE || '.github/beta-target';
  const configuredTarget = fs.readFileSync(targetFile, 'utf8').trim();
  const latestStableTag = process.env.LATEST_STABLE_TAG;
  if (!latestStableTag) {
    throw new Error('LATEST_STABLE_TAG is required.');
  }

  const tags = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
  const resolved = resolveNightlyBeta({ configuredTarget, latestStableTag, tags });
  const baseline = readArgument('--baseline');

  const outputs = {
    latest_stable_tag: resolved.latestStableTag,
    target_version: resolved.targetVersion,
    next_beta_number: resolved.nextBetaNumber,
    next_tag: resolved.nextTag,
    stable_tag_exists: resolved.stableTagExists ? 'true' : 'false',
  };

  if (baseline) {
    outputs.has_changes = hasMeaningfulChanges(baseline) ? 'true' : 'false';
  }

  writeOutputs(outputs);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  compareCoreVersions,
  hasMeaningfulChanges,
  incrementPatch,
  isReleaseVersionSyncCommit,
  parseCoreVersion,
  resolveNightlyBeta,
};
