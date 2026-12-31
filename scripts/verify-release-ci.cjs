// Verify the checks we reuse before a release. A green PR can describe a synthetic
// merge commit, and a skipped job or step can belong to a successful workflow.
const { execFileSync } = require('node:child_process');

const required = {
  audit: ['Audit dependency tree'],
  changes: ['Reject placeholder authors and committers'],
  'lint-and-test': ['Require both Windows jobs'],
  'windows-coverage': ['Run tests with coverage'],
  'windows-package': [
    'Run linter',
    'Lint stylesheets',
    'Check formatting',
    'Check repository hygiene',
    'Build renderer',
    'Build panel preview',
    'Package Windows app',
    'Check the packaged app is built for x64 throughout',
    'Smoke launch packaged Windows app',
  ],
  'lint-and-test-linux': ['Run linter', 'Lint stylesheets', 'Run tests with coverage'],
  'package-macos': ['Verify universal macOS app'],
};

function verifyReleaseCI(repo, sha, api) {
  if (!repo || !/^[a-f0-9]{40}$/.test(sha))
    throw new Error('Missing repository or invalid release SHA');
  const base = `repos/${repo}/actions`;
  const { workflow_runs: runs } = api(
    `${base}/workflows/ci.yml/runs?branch=main&head_sha=${sha}&status=success`
  );
  const run = runs.find(
    (item) =>
      item.head_sha === sha &&
      item.head_branch === 'main' &&
      item.head_repository?.full_name === repo &&
      ['push', 'workflow_dispatch'].includes(item.event) &&
      item.conclusion === 'success'
  );
  if (!run)
    throw new Error(`No successful main CI run for ${sha}. Run CI on main before publishing.`);
  const { jobs } = api(`${base}/runs/${run.id}/jobs?filter=latest&per_page=100`);
  for (const [name, steps] of Object.entries(required)) {
    const job = jobs.find((item) => item.name === name);
    if (job?.conclusion !== 'success') throw new Error(`CI job did not pass: ${name}`);
    for (const step of steps) {
      if (!job.steps.some((item) => item.name === step && item.conclusion === 'success')) {
        throw new Error(`CI step did not pass: ${name} / ${step}`);
      }
    }
  }
  return run.html_url;
}

if (require.main === module) {
  const url = verifyReleaseCI(process.env.GH_REPO, process.env.RELEASE_SHA, (endpoint) =>
    JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' }))
  );
  console.log(`Verified CI for the release commit: ${url}`);
}

module.exports = { verifyReleaseCI };
