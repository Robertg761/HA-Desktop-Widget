/** @jest-environment node */
const { findStableBuild } = require('../../scripts/find-stable-build.cjs');
const input = { repo: 'owner/app', sha: 'a'.repeat(40), beta: 'v1.2.3-beta.4', tag: 'v1.2.3' };
const { platforms } = require('../../scripts/release-inventory.cjs');
function fixture() {
  const run = {
    head_repository: { full_name: input.repo },
    head_sha: input.sha,
    head_branch: input.beta,
    conclusion: 'success',
    event: 'workflow_dispatch',
    path: '.github/workflows/release.yml',
    id: 42,
    run_attempt: 2,
  };
  const artifacts = [
    {
      id: 123,
      name: 'release-inventory-v1.2.3-2',
      expired: false,
      digest: 'sha256:' + '1'.repeat(64),
    },
  ];
  const jobs = [];
  function add(name, ...steps) {
    jobs.push({
      name: name === 'validate' ? name : 'build-files / ' + name,
      conclusion: 'success',
      steps: steps.map((step) => ({ name: step, conclusion: 'success' })),
    });
  }
  add(
    'validate',
    'Verify stable preparation tag',
    'Resolve rehearsal version',
    'Verify aligned package versions',
    'Audit dependency tree'
  );
  add(
    'assemble-release',
    'Merge the Windows update manifests',
    'Check release file set',
    'Upload release inventory'
  );
  add(
    'build-mac',
    'Verify macOS ad-hoc bundle integrity and architecture',
    'Smoke launch macOS release files'
  );
  add(
    'build-linux (x64, ubuntu-latest, x86_64-unknown-linux-musl, linux-unpacked)',
    'Smoke launch Linux release files',
    'Build checksum-pinned Arch release bundle'
  );
  add(
    'build-linux (arm64, ubuntu-24.04-arm, aarch64-unknown-linux-musl, linux-arm64-unpacked)',
    'Smoke launch Linux release files'
  );
  for (const target of ['x64, portable', 'x64, nsis-setup', 'arm64, nsis-setup']) {
    add(
      `build (${target})`,
      'Install dependencies',
      'Check the packaged app is built for its processor throughout',
      'Smoke launch Windows release files',
      ...(target === 'x64, nsis-setup' ? ['Audit installed release dependencies'] : [])
    );
  }
  artifacts.push(...platforms.map((name, i) => ({ ...artifacts[0], name, id: 200 + i })));
  const api = (endpoint) => {
    if (endpoint.includes('workflows/release.yml/runs?')) return { workflow_runs: [run] };
    if (endpoint.endsWith('/runs/42')) return run;
    if (endpoint.endsWith('/runs/42/attempts/2/jobs?per_page=100')) return { jobs };
    if (endpoint.endsWith('/runs/42/artifacts?per_page=100')) return { artifacts };
    throw new Error(endpoint);
  };
  return { run, artifacts, jobs, api };
}
test('selects one immutable stable build with every check passing on the same attempt', () => {
  const { api, jobs } = fixture();
  expect(findStableBuild(input, api)).toEqual({ run: 42, id: 123 });
  for (const job of jobs) {
    for (const item of [job, ...job.steps]) {
      item.conclusion = 'skipped';
      expect(findStableBuild(input, api)).toBeNull();
      item.conclusion = 'success';
    }
  }
});
test.each([
  { head_sha: 'b'.repeat(40) },
  { head_branch: 'main' },
  { head_repository: { full_name: 'fork/app' } },
  { conclusion: 'failure' },
  { event: 'pull_request' },
  { path: 'other.yml' },
])('refuses unrelated runs %p', (changes) => {
  const { api, run } = fixture();
  Object.assign(run, changes);
  expect(findStableBuild(input, api)).toBeNull();
});
test.each([
  { expired: true },
  { digest: null },
  { id: '123' },
  { name: 'release-inventory-v1.2.3-1' },
  { name: 'release-inventory-v1.2.3-beta.4-2' },
])('rebuilds for unusable files %p', (changes) => {
  const { api, artifacts } = fixture();
  Object.assign(artifacts[0], changes);
  expect(findStableBuild(input, api)).toBeNull();
});
test('branch timing cannot supply a promotion, even with the same ref name', () => {
  const { api, jobs, artifacts } = fixture();
  jobs[0].steps.shift();
  const rehearsal = { ...input, beta: '', branch: input.beta, rehearsalRun: '42' };
  expect(findStableBuild(rehearsal, api)).toEqual({ run: 42, id: 123 });
  expect(findStableBuild(input, api)).toBeNull();
  expect(() => findStableBuild({ ...input, rehearsalRun: '42' }, api)).toThrow();
  expect(() => findStableBuild({ ...input, tag: 'v1.2.4' }, api)).toThrow();
  artifacts.push({ ...artifacts[0], id: 124 });
  expect(findStableBuild(rehearsal, api)).toBeNull();
});
