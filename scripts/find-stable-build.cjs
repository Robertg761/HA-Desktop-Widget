// Select only a complete stable build from the exact commit being promoted.
// A branch rehearsal can time the handoff, but can never supply a promotion.
const { completePlatforms } = require('./release-inventory.cjs');
const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');

const checks = {
  validate: [
    'Resolve rehearsal version',
    'Verify aligned package versions',
    'Audit dependency tree',
  ],
  'build-mac': [
    'Verify macOS ad-hoc bundle integrity and architecture',
    'Smoke launch macOS release files',
  ],
  'assemble-release': [
    'Merge the Windows update manifests',
    'Check release file set',
    'Upload release inventory',
  ],
};
for (const target of ['x64, portable', 'x64, nsis-setup', 'arm64, nsis-setup']) {
  checks[`build (${target})`] = [
    'Install dependencies',
    'Check the packaged app is built for its processor throughout',
    'Smoke launch Windows release files',
  ];
}
checks['build (x64, nsis-setup)'].push('Audit installed release dependencies');
for (const target of [
  'x64, ubuntu-latest, x86_64-unknown-linux-musl, linux-unpacked',
  'arm64, ubuntu-24.04-arm, aarch64-unknown-linux-musl, linux-arm64-unpacked',
]) {
  checks[`build-linux (${target})`] = ['Smoke launch Linux release files'];
  if (target.startsWith('x64'))
    checks[`build-linux (${target})`].push('Build checksum-pinned Arch release bundle');
}

function findStableBuild({ repo, sha, tag, beta, rehearsalRun, branch }, api) {
  if (!repo || !/^[a-f0-9]{40}$/.test(sha) || !/^v\d+\.\d+\.\d+$/.test(tag))
    throw new Error('Invalid stable build request');
  if (
    rehearsalRun
      ? !/^[1-9]\d*$/.test(rehearsalRun) || !branch || beta
      : !/^v\d+\.\d+\.\d+-beta\.\d+$/.test(beta) || beta.split('-')[0] !== tag
  )
    throw new Error('Invalid source for stable build');
  const base = `repos/${repo}/actions`;
  const runs = rehearsalRun
    ? [api(`${base}/runs/${rehearsalRun}`)]
    : api(
        `${base}/workflows/release.yml/runs?event=workflow_dispatch&head_sha=${sha}&status=success`
      ).workflow_runs;
  for (const run of runs) {
    if (
      run.path !== '.github/workflows/release.yml' ||
      run.event !== 'workflow_dispatch' ||
      run.head_repository?.full_name !== repo ||
      run.head_sha !== sha ||
      run.head_branch !== (beta || branch) ||
      run.conclusion !== 'success' ||
      !Number.isSafeInteger(run.id) ||
      !Number.isSafeInteger(run.run_attempt) ||
      (rehearsalRun && String(run.id) !== rehearsalRun)
    )
      continue;
    const source = `${base}/runs/${run.id}`;
    const { jobs } = api(`${source}/attempts/${run.run_attempt}/jobs?per_page=100`);
    const complete = Object.entries(checks).every(([name, steps]) => {
      const job = jobs.find(
        (j) => j.name === (name === 'validate' ? name : 'build-files / ' + name)
      );
      const passed = (step) => job.steps.some((s) => s.name === step && s.conclusion === 'success');
      return (
        job?.conclusion === 'success' &&
        steps.every(passed) &&
        (name !== 'validate' || rehearsalRun || passed('Verify stable preparation tag'))
      );
    });
    if (!complete) continue;
    const { artifacts } = api(`${source}/artifacts?per_page=100`);
    const matches = artifacts.filter(
      (a) => a.name === `release-inventory-${tag}-${run.run_attempt}`
    );
    const [file] = matches;
    if (
      completePlatforms(artifacts) &&
      matches.length === 1 &&
      file.expired === false &&
      Number.isSafeInteger(file.id) &&
      /^sha256:[a-f0-9]{64}$/.test(file.digest)
    )
      return { run: run.id, id: file.id };
  }
  return null;
}

if (require.main === module) {
  const e = process.env;
  const rehearsalRun = e.REHEARSAL === 'true' ? e.CANDIDATE_RUN : '';
  const result = findStableBuild(
    {
      repo: e.GITHUB_REPOSITORY,
      sha: e.RELEASE_SHA,
      tag: e.RELEASE_TAG,
      beta: e.PROMOTED_FROM,
      rehearsalRun,
      branch: e.GITHUB_REF_NAME,
    },
    (endpoint) => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' }))
  );
  if (result) appendFileSync(e.GITHUB_OUTPUT, `artifact_id=${result.id}\nrun_id=${result.run}\n`);
  else if (rehearsalRun) throw new Error('No matching complete rehearsal');
  else console.log('No complete stable preparation found. Building from the tag.');
}
module.exports = { findStableBuild };
