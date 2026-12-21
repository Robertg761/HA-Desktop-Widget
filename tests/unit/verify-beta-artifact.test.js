/** @jest-environment node */
const { verifyBetaArtifact } = require('../../scripts/verify-beta-artifact.cjs');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const input = { repo: 'owner/widget', sha: 'a'.repeat(40), tag: 'v4.2.4-beta.2', runId: '42' };
const { platforms } = require('../../scripts/release-inventory.cjs');
function fixture() {
  const run = {
    id: 42,
    path: '.github/workflows/nightly-beta.yml',
    head_repository: { full_name: input.repo },
    head_sha: input.sha,
    head_branch: 'main',
    event: 'workflow_dispatch',
    conclusion: 'success',
    run_attempt: 1,
  };
  const jobs = ['build-beta / assemble-release', 'tag-beta'].map((name) => ({
    name,
    conclusion: 'success',
  }));
  jobs.push({
    name: 'build-beta / build (x64, nsis-setup)',
    conclusion: 'success',
    steps: ['Install dependencies', 'Audit installed release dependencies'].map((name) => ({
      name,
      conclusion: 'success',
    })),
  });
  const artifacts = [
    {
      id: 7,
      name: 'release-inventory-' + input.tag + '-1',
      expired: false,
      digest: 'sha256:' + 'a'.repeat(64),
    },
  ];
  artifacts.push(...platforms.map((name, i) => ({ ...artifacts[0], name, id: 200 + i })));
  const api = jest
    .fn()
    .mockReturnValueOnce(run)
    .mockReturnValueOnce({ jobs })
    .mockReturnValueOnce({ artifacts });
  return { run, jobs, artifacts, api };
}

test.each(['workflow_dispatch', 'schedule'])(
  'selects the nightly artifact by ID for %s',
  (event) => {
    const { api, run } = fixture();
    run.event = event;
    expect(verifyBetaArtifact(input, api)).toBe(7);
    expect(api.mock.calls[0][0]).toBe('repos/owner/widget/actions/runs/42');
    expect(api.mock.calls[1][0]).toContain('/attempts/1/jobs');
    expect(api.mock.calls[2][0]).toContain('/runs/42/artifacts');
  }
);

test.each([{ tag: 'v4.2.4' }, { runId: '../42' }, { sha: 'abc' }])(
  'rejects an invalid beta request %p',
  (changes) => {
    const { api } = fixture();
    expect(() => verifyBetaArtifact({ ...input, ...changes }, api)).toThrow('Invalid beta');
    expect(api).not.toHaveBeenCalled();
  }
);

test.each([
  { id: 43 },
  { head_sha: 'b'.repeat(40) },
  { head_branch: 'feature' },
  { path: '.github/workflows/ci.yml' },
  { event: 'pull_request' },
  { head_repository: { full_name: 'fork/widget' } },
  { conclusion: 'failure' },
  { conclusion: null },
])('rejects another source %p', (changes) => {
  const { api, run } = fixture();
  Object.assign(run, changes);
  expect(() => verifyBetaArtifact(input, api)).toThrow('Expected successful');
});

test.each([0, 1])('rejects a skipped build or rehearsal without tagging (%i)', (i) => {
  const { api, jobs } = fixture();
  jobs[i].conclusion = 'skipped';
  expect(() => verifyBetaArtifact(input, api)).toThrow('Missing successful');
});

test.each([
  { expired: true },
  { digest: null },
  { name: 'release-inventory-v4.2.4-beta.1-1' },
  { name: 'release-inventory-v4.2.4-beta.2-2' },
])('rejects an invalid artifact %p', (changes) => {
  const { api, artifacts } = fixture();
  Object.assign(artifacts[0], changes);
  expect(() => verifyBetaArtifact(input, api)).toThrow('beta artifact');
});

test('only the main tagging job can dispatch publication after the unsigned build', () => {
  const workflow = (name) =>
    yaml.load(
      fs.readFileSync(path.resolve(__dirname, '../../.github/workflows', name + '.yml'), 'utf8')
    );
  const nightly = workflow('nightly-beta');
  const release = workflow('release');
  const build = workflow('build-release');
  expect(build.permissions).toEqual({ actions: 'read', contents: 'read' });
  expect(nightly.jobs['build-beta'].uses).toBe(release.jobs['build-files'].uses);
  expect(nightly.jobs['build-beta'].with.release_sha).toBe('${{ github.sha }}');
  expect(nightly.jobs['tag-beta'].needs).toEqual(['prepare-beta', 'build-beta']);
  expect(nightly.jobs['tag-beta'].if).toBe(
    "github.ref == 'refs/heads/main' && inputs.rehearsal != true"
  );
  const publish = release.jobs['publish-release'];
  expect(publish.environment).toBe('release');
  expect(publish.if).toContain(
    "needs.build-files.result == 'skipped' && needs.validate.outputs.candidate_id != ''"
  );
  const download = publish.steps.find((step) => step.with?.['artifact-ids']);
  expect(download.with['artifact-ids']).toBe('${{ needs.validate.outputs.candidate_id }}');
  expect(download.with['digest-mismatch']).toBe('error');
  expect(release.jobs.validate.steps.find((step) => step.id === 'candidate').run).toBe(
    'node scripts/verify-beta-artifact.cjs'
  );
});

test.each([0, 1])('requires the successful beta install and audit (%i)', (i) => {
  const { api, jobs } = fixture();
  jobs[2].steps[i].conclusion = 'skipped';
  expect(() => verifyBetaArtifact(input, api)).toThrow('Missing Windows beta check');
});
