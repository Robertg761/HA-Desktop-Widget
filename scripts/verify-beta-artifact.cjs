// Only a successful, non-rehearsal Nightly Beta run on the tagged commit may supply files.
// Resolve an immutable artifact ID in the read-only job, before entering the signing environment.
const { completePlatforms } = require('./release-inventory.cjs');
const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');

function verifyBetaArtifact({ repo, sha, tag, runId }, api) {
  if (
    !repo ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !/^v\d+\.\d+\.\d+-beta\.\d+$/.test(tag) ||
    !/^[1-9]\d*$/.test(runId)
  )
    throw new Error('Invalid beta source');
  const base = `repos/${repo}/actions/runs/${runId}`;
  const run = api(base);
  if (
    String(run.id) !== runId ||
    run.path !== '.github/workflows/nightly-beta.yml' ||
    !['workflow_dispatch', 'schedule'].includes(run.event) ||
    run.head_branch !== 'main' ||
    run.head_repository?.full_name !== repo ||
    run.head_sha !== sha ||
    run.conclusion !== 'success'
  ) {
    throw new Error('Expected successful Nightly Beta on the tagged main commit');
  }
  const { jobs } = api(`${base}/attempts/${run.run_attempt}/jobs?per_page=100`);
  for (const name of ['build-beta / assemble-release', 'tag-beta']) {
    const job = jobs.find((item) => item.name === name);
    if (job?.conclusion !== 'success') throw new Error(`Missing successful ${name}`);
  }
  const installer = jobs.find((job) => job.name === 'build-beta / build (x64, nsis-setup)');
  for (const step of ['Install dependencies', 'Audit installed release dependencies']) {
    if (
      installer?.conclusion !== 'success' ||
      !installer.steps.some((item) => item.name === step && item.conclusion === 'success')
    ) {
      throw new Error(`Missing Windows beta check: ${step}`);
    }
  }
  const name = `release-inventory-${tag}-${run.run_attempt}`;
  const { artifacts } = api(`${base}/artifacts?per_page=100`);
  const matching = artifacts.filter((item) => item.name === name);
  const [file] = matching;
  if (
    !completePlatforms(artifacts) ||
    matching.length !== 1 ||
    file.expired !== false ||
    !Number.isSafeInteger(file.id) ||
    !/^sha256:[0-9a-f]{64}$/.test(file.digest)
  )
    throw new Error('Missing or ambiguous beta artifact');
  return file.id;
}

if (require.main === module) {
  const env = process.env;
  const id = verifyBetaArtifact(
    {
      repo: env.GITHUB_REPOSITORY,
      sha: env.RELEASE_SHA,
      tag: env.RELEASE_TAG,
      runId: env.CANDIDATE_RUN,
    },
    (endpoint) => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' }))
  );
  appendFileSync(env.GITHUB_OUTPUT, `artifact_id=${id}\n`);
}

module.exports = { verifyBetaArtifact };
