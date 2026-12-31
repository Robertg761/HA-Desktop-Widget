/** @jest-environment node */
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const { minimatch } = require('minimatch');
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
  for (const name of ['windows-coverage', 'lint-and-test-linux']) {
    const { jobs, api } = fixture();
    jobs
      .find((job) => job.name === name)
      .steps.find((step) => step.name === 'Run tests with coverage').conclusion = 'skipped';
    expect(() => verifyReleaseCI(repo, sha, api)).toThrow('CI step did not pass');
  }
});

test('CI runs both coverage suites and release verifies them before the fresh audit', () => {
  for (const name of ['windows-coverage', 'lint-and-test-linux']) {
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

test('only PRs can skip platform jobs, with the audit, identity and documentation checks intact', () => {
  expect(ci.on.pull_request).toBeNull();
  expect(ci.jobs.audit.if).toBeUndefined();
  const { changes } = ci.jobs;
  expect(changes.if).toBeUndefined();
  expect(
    changes.steps.find((step) => step.name === 'Reject placeholder authors and committers').if
  ).toBeUndefined();
  expect(changes.steps.find((step) => step.id === 'diff').if).toBe(
    "github.event_name == 'pull_request'"
  );
  expect(changes.outputs.docs_only).toBe('${{ steps.diff.outputs.docs_only }}');
  const docs = changes.steps.find((step) => step.run?.includes('npm ci'));
  expect(docs.if).toBe("steps.diff.outputs.docs_only == 'true'");
  expect(docs.run).toContain('npm ci --ignore-scripts');
  expect(docs.run).toContain('npm run format:check');
  expect(docs.run).toContain('npm run repo:check');
  expect(docs.run).toContain('npm test');
  for (const name of [
    'windows-coverage',
    'windows-package',
    'lint-and-test-linux',
    'package-macos',
  ]) {
    expect(ci.jobs[name].needs).toBe('changes');
    expect(ci.jobs[name].if).toBe("needs.changes.outputs.docs_only != 'true'");
  }
});

test('release rehearsals still cover packaging code alongside documentation', () => {
  const paths = release.on.pull_request.paths;
  const triggers = (file) => {
    const last = paths.findLast((pattern) => minimatch(file, pattern.replace(/^!/, '')));
    return Boolean(last && !last.startsWith('!'));
  };
  expect(triggers('vendor/windowtolayer/README.md')).toBe(false);
  expect(triggers('vendor/windowtolayer/src/main.rs')).toBe(true);
  expect(triggers('packaging/flatpak/README.md')).toBe(false);
  expect(triggers('packaging/flatpak/manifest.yml')).toBe(true);
});

// Exercise the actual Linux workflow commands with Git trees, without making commits.
const testWithBash = process.platform === 'win32' ? test.skip : test;
testWithBash('only documentation can opt out, including both sides of a rename', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-docs-'));
  // A caller such as a Git hook may have an index of its own.
  const env = { PATH: process.env.PATH, HOME: cwd };
  const git = (...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', input: '' }).trim();
  try {
    git('init', '--quiet');
    const blob = git('hash-object', '-w', '--stdin');
    function tree(...files) {
      git('read-tree', '--empty');
      for (const file of files)
        git('update-index', '--add', '--cacheinfo', `100644,${blob},${file}`);
      return git('write-tree');
    }
    const output = path.join(cwd, '.git', 'output');
    const diff = ci.jobs.changes.steps.find((step) => step.id === 'diff');
    function docsOnly(base, merge) {
      fs.writeFileSync(output, '');
      execFileSync('bash', ['-eo', 'pipefail', '-c', diff.run], {
        cwd,
        env: { ...env, BASE: base, GITHUB_SHA: merge, GITHUB_OUTPUT: output },
        stdio: 'pipe',
      });
      return fs.readFileSync(output, 'utf8').trim() === 'docs_only=true';
    }
    const empty = tree();
    const docs = tree('README.md', 'docs/adr/a decision.md', 'images/Main_View.png');
    expect(docsOnly(empty, docs)).toBe(true);
    expect(docsOnly(docs, empty)).toBe(true);
    expect(docsOnly(empty, tree('README.md', 'main.js'))).toBe(false);
    expect(docsOnly(empty, tree('.github/workflows/ci.yml'))).toBe(false);
    expect(docsOnly(empty, tree('docs/example.js'))).toBe(false);
    expect(docsOnly(empty, tree('build/icon.png'))).toBe(false);
    expect(docsOnly(tree('main.js'), tree('README.md'))).toBe(false);
    expect(docsOnly('missing-base', docs)).toBe(false);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('the required check expects both Windows jobs to pass unless documentation was verified', () => {
  const gate = ci.jobs['lint-and-test'];
  expect(gate.needs).toEqual(['changes', 'windows-coverage', 'windows-package']);
  expect(gate.if).toBe('always()');
  expect(gate.steps[0].env).toEqual({
    CHANGES: '${{ needs.changes.result }}',
    EXPECTED: "${{ needs.changes.outputs.docs_only == 'true' && 'skipped' || 'success' }}",
    COVERAGE: '${{ needs.windows-coverage.result }}',
    PACKAGE: '${{ needs.windows-package.result }}',
  });
  for (const name of ['windows-coverage', 'windows-package']) {
    expect(ci.jobs[name]['runs-on']).toBe('windows-latest');
  }
});

testWithBash('the required check rejects failed checks and unexpected skips', () => {
  const { run } = ci.jobs['lint-and-test'].steps[0];
  function passes(expected, coverage, pkg, changes = 'success') {
    return (
      spawnSync('bash', ['-e', '-c', run], {
        env: {
          ...process.env,
          EXPECTED: expected,
          COVERAGE: coverage,
          PACKAGE: pkg,
          CHANGES: changes,
        },
      }).status === 0
    );
  }
  expect(passes('success', 'success', 'success')).toBe(true);
  expect(passes('skipped', 'skipped', 'skipped')).toBe(true);
  expect(passes('success', 'skipped', 'skipped')).toBe(false);
  for (const result of ['failure', 'cancelled', 'skipped']) {
    expect(passes('success', result, 'success')).toBe(false);
    expect(passes('success', 'success', result)).toBe(false);
    expect(passes('skipped', 'skipped', 'skipped', result)).toBe(false);
  }
});
