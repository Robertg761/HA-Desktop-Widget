/** @jest-environment node */
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { verifyReleaseCI } = require('../../scripts/verify-release-ci.cjs');

const repo = 'owner/widget';
const sha = 'a'.repeat(40);
const workflow = (name) =>
  yaml.load(fs.readFileSync(path.join(__dirname, '../../.github/workflows', name), 'utf8'));
const ci = workflow('ci.yml');
const release = workflow('release.yml');

function fixture() {
  const run = {
    id: 42,
    head_sha: sha,
    head_branch: 'main',
    head_repository: { full_name: repo },
    event: 'push',
    conclusion: 'success',
    html_url: 'https://github.com/owner/widget/actions/runs/42',
  };
  const jobs = Object.entries(ci.jobs).map(([name, job]) => ({
    name,
    conclusion: 'success',
    steps: job.steps.map(({ name }) => ({ name, conclusion: 'success' })),
  }));
  const api = jest
    .fn()
    .mockReturnValueOnce({ workflow_runs: [run] })
    .mockReturnValueOnce({ jobs });
  return { run, jobs, api };
}

test.each(['push', 'workflow_dispatch'])('accepts completed main CI from %s', (event) => {
  const { run, api } = fixture();
  run.event = event;
  expect(verifyReleaseCI(repo, sha, api)).toBe(run.html_url);
  expect(api.mock.calls[0][0]).toContain(
    `/workflows/ci.yml/runs?branch=main&head_sha=${sha}&status=success`
  );
  expect(api.mock.calls[1][0]).toContain('/runs/42/jobs?filter=latest');
});

test.each([
  { head_sha: 'b'.repeat(40) },
  { head_branch: 'feature' },
  { event: 'pull_request' },
  { head_repository: { full_name: 'fork/widget' } },
  { conclusion: 'failure' },
])('rejects a mismatched CI result %p', (changes) => {
  const { run, api } = fixture();
  Object.assign(run, changes);
  expect(() => verifyReleaseCI(repo, sha, api)).toThrow('No successful main CI');
});

test('rejects skipped jobs and skipped coverage even in green runs', () => {
  for (const { name } of fixture().jobs) {
    const { jobs, api } = fixture();
    jobs.find((job) => job.name === name).conclusion = 'skipped';
    expect(() => verifyReleaseCI(repo, sha, api)).toThrow('CI job did not pass');
  }
  for (const name of ['lint-and-test', 'lint-and-test-linux']) {
    const { jobs, api } = fixture();
    jobs
      .find((job) => job.name === name)
      .steps.find((step) => step.name === 'Run tests with coverage').conclusion = 'skipped';
    expect(() => verifyReleaseCI(repo, sha, api)).toThrow('CI step did not pass');
  }
});

test('CI runs both coverage suites and release verifies them before the fresh audit', () => {
  for (const name of ['lint-and-test', 'lint-and-test-linux']) {
    const step = ci.jobs[name].steps.find((step) => step.name === 'Run tests with coverage');
    expect(step.run).toBe('npm run test:coverage -- --maxWorkers=3');
  }
  const steps = release.jobs.validate.steps;
  const gate = steps.find((step) => step.run === 'node scripts/verify-release-ci.cjs');
  expect(gate.env.RELEASE_SHA).toBe('${{ steps.release_meta.outputs.release_sha }}');
  expect(steps.indexOf(gate)).toBeLessThan(
    steps.findIndex((step) => step.name === 'Audit dependency tree')
  );
  for (const { run } of steps)
    expect(run || '').not.toMatch(/npm (?:test|run (?:test|lint|repo:check|format:check))/);
});
