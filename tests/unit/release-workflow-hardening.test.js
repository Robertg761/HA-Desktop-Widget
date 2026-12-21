const fs = require('fs');
const path = require('path');

function readWorkflow(name) {
  return fs.readFileSync(path.resolve(__dirname, `../../.github/workflows/${name}`), 'utf8');
}

describe('release workflow hardening', () => {
  const ci = readWorkflow('ci.yml');
  const release = readWorkflow('release.yml');
  const build = readWorkflow('build-release.yml');
  const tagRelease = readWorkflow('tag-release.yml');
  const nightlyBeta = readWorkflow('nightly-beta.yml');

  test('keeps CI permissions minimal and packaged smoke launches bounded', () => {
    expect(ci).toMatch(/permissions:\s*\n\s+contents: read/);
    expect(ci.match(/timeout-minutes: 2/g)).toHaveLength(3);
    expect(ci).toContain('timeout --kill-after=5s 30s xvfb-run');
  });

  test('audits Electron even though the shipped runtime is a development dependency', () => {
    // Both go through scripts/check-audit.cjs, which runs the same audit and then
    // applies .github/audit-exceptions.json (see check-audit.test.js). A bare
    // `npm audit` in either would ignore the exceptions and block the other one.
    for (const workflow of [ci, release]) {
      expect(workflow).toContain('run: node scripts/check-audit.cjs');
      expect(workflow).not.toContain('npm audit --audit-level=high');
      expect(workflow).not.toContain('npm audit --omit=dev');
    }
  });

  test('pins validation and every release consumer to one tested tag commit', () => {
    expect(release).toContain(
      'ref: refs/tags/${{ github.event.inputs.release_tag || github.ref_name }}'
    );
    expect(release).toContain(
      'release_sha: ${{ steps.release_meta.outputs.release_sha || steps.rehearsal_meta.outputs.release_sha }}'
    );
    expect(release).toContain('$expectedWorkflowRef = "refs/tags/$releaseTag"');
    expect(release).toContain('$env:WORKFLOW_REF -ne $expectedWorkflowRef');
    expect(build.split('ref: ${{ inputs.release_sha }}')).toHaveLength(5);
    expect(release).toContain('release_sha: ${{ needs.validate.outputs.release_sha }}');
    expect(release).toContain('ref: ${{ needs.validate.outputs.release_sha }}');
    expect(release).toContain('git merge-base --is-ancestor "$tag_sha" "$main_head"');
    expect(release).toContain('"refs/tags/$RELEASE_TAG^{commit}"');
    expect(release).toContain('RELEASE_SHA: ${{ needs.validate.outputs.release_sha }}');
  });

  test('launches every downloadable file and checks the release file set before signing', () => {
    // scripts/smoke-launch-release.cjs in each build job, before its files are uploaded.
    for (const job of ['build', 'build-mac', 'build-linux']) {
      const body = build.split(`\n  ${job}:\n`)[1].split(/\n {2}[a-z-]+:\n/)[0];
      expect(body).toMatch(
        /node scripts\/smoke-launch-release\.cjs dist "\$(env:)?RELEASE_VERSION"/
      );
      expect(body.indexOf('smoke-launch-release')).toBeLessThan(body.indexOf('upload-artifact'));
    }
    expect(build).toContain('sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0');

    const check = 'node scripts/check-release-files.cjs release-files "$RELEASE_VERSION"';
    const assemble = build.split('\n  assemble-release:\n')[1].split('\n  publish-release:\n')[0];
    const publish = release.split('\n  publish-release:\n')[1].split('\n  sync-version:\n')[0];
    expect(assemble).toContain(check);
    expect(assemble).not.toContain('secrets.');
    expect(assemble).not.toContain('environment:');
    expect(publish.indexOf(check)).toBeGreaterThan(0);
    expect(publish.indexOf(check)).toBeLessThan(publish.indexOf('sign-release-checksums.cjs'));
  });

  test('rehearses a release on packaging pull requests without signing or publishing', () => {
    expect(release).toMatch(/\n {2}pull_request:\n {4}paths:\n/);
    for (const path of [
      '.github/workflows/release.yml',
      '.github/workflows/build-release.yml',
      'electron-builder.yml',
      'package.json',
      'scripts/smoke-launch-release.cjs',
      'scripts/check-release-files.cjs',
    ]) {
      expect(release).toContain(`      - ${path}\n`);
    }
    expect(release).toContain(
      "REHEARSAL: ${{ github.event_name == 'pull_request' || inputs.rehearsal == true }}"
    );
    // The jobs that sign, publish or push to main never run in a rehearsal.
    const publish = release.split('\n  publish-release:\n')[1];
    expect(publish).toContain('needs: [validate, build-files]');
    expect(publish).toContain("!cancelled() && needs.validate.result == 'success' &&");
    expect(publish).toContain("needs.validate.outputs.rehearsal == 'false' &&");
    const sync = release.split('\n  sync-version:\n')[1];
    expect(sync).toContain("needs.validate.outputs.rehearsal != 'true' &&");
    // A rehearsal never shares the publishing queue and refuses a release tag.
    expect(release).toContain("format('release-rehearsal-{0}', github.head_ref || github.ref)");
    expect(release).toContain('A rehearsal does not take a release tag');
    const validate = release.split('  validate:')[1].split('  build-files:')[0];
    expect(validate).toContain(
      "- name: Verify successful CI for release commit\n        if: env.REHEARSAL != 'true'"
    );
    for (const name of [
      'Align package versions to release tag',
      'Verify aligned package versions',
      'Audit dependency tree',
    ]) {
      const step = validate.split(`- name: ${name}\n`)[1].split('      - ')[0];
      expect(step).not.toContain('        if:');
    }
  });

  test('promotes a beta by rebuilding its own commit as a signed stable release', () => {
    const promote = readWorkflow('promote-beta.yml');
    expect(promote).toContain('--commit "$beta_sha"');
    expect(promote).toContain('--status success');
    expect(promote).toContain('git merge-base --is-ancestor "$beta_sha" origin/main');
    expect(promote).toContain('git tag -a "$STABLE_TAG" "$BETA_SHA"');
    expect(promote).toContain('--ref "$STABLE_TAG"');
    expect(promote).toContain('--raw-field "promoted_from=$BETA_TAG"');
    expect(promote).toContain("steps.mode.outputs.dry_run != 'true'");
    expect(promote).not.toContain('gh release edit');
    // Inputs reach the shell through the environment, never spliced into a script.
    for (const script of promote.split(/run: \|/).slice(1)) {
      expect(script.split(/\n\s{6}- /)[0]).not.toContain('${{');
    }

    // The release workflow builds and signs it like any other tag, after checking that the
    // promoted beta is the same commit.
    expect(release).toContain('beta_sha="$(git rev-parse "refs/tags/$PROMOTED_FROM^{commit}")"');
    expect(release).toContain('node scripts/extract-release-notes.cjs --unreleased');
    expect(release).toContain('node scripts/sign-release-checksums.cjs release-files');
    expect(release).toContain('node scripts/record-promoted-release.cjs record "$RELEASE_TAG"');
    expect(release.split('sync-version:')[1]).toContain('ref: main');
  });

  test('starts CI on the release commit that sync-version pushes to main', () => {
    // GITHUB_TOKEN pushes start no on-push workflow, and the nightly beta and Tag Release
    // both refuse a main HEAD without a green CI run, so the job dispatches CI itself.
    const syncVersion = release.split('sync-version:')[1];
    expect(syncVersion).toMatch(
      /permissions:\s*\n\s+contents: write\n(\s+#.*\n)*\s+actions: write/
    );
    expect(syncVersion).toContain('echo "pushed=true" >> "$GITHUB_OUTPUT"');
    expect(syncVersion).toContain("if: steps.record.outputs.pushed == 'true'");
    expect(syncVersion).toContain('gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref main');
    // The push has to come before the dispatch, or CI would check the commit before it.
    expect(syncVersion.indexOf('git push origin HEAD:main')).toBeLessThan(
      syncVersion.indexOf('gh workflow run ci.yml')
    );
    expect(ci).toMatch(/^on:\n(\s+.*\n)*?\s+workflow_dispatch:/m);
  });

  test('records the release by pull request when main refuses the direct push', () => {
    // main takes changes only through a pull request, and the workflow's token cannot bypass
    // that, so the record of a release must not depend on the direct push going through.
    const syncVersion = release.split('sync-version:')[1];
    expect(syncVersion).toMatch(/permissions:\s*\n(\s+.*\n)*?\s+pull-requests: write/);
    expect(syncVersion).toContain('record_branch="release-record/$RELEASE_VERSION"');
    expect(syncVersion).toContain('git push --force origin "HEAD:refs/heads/$record_branch"');
    expect(syncVersion).toContain('gh pr create --base main --head "$record_branch"');
    // The fallback comes after the direct push, and its branch gets a CI run of its own.
    expect(syncVersion.indexOf('git push origin HEAD:main')).toBeLessThan(
      syncVersion.indexOf('gh pr create')
    );
    expect(syncVersion).toContain(
      'gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref "$RECORD_BRANCH"'
    );
  });

  test('audits the beta commit before a promotion pushes the stable tag', () => {
    // The release workflow audits the tag's own tree, and a release tag cannot be moved or
    // deleted, so an audit that fails after the tag is pushed strands the version.
    const promote = readWorkflow('promote-beta.yml');
    const audit = promote.indexOf('node "$audit_tree/scripts/check-audit.cjs"');
    expect(audit).toBeGreaterThan(-1);
    expect(promote).toContain('git worktree add --detach "$audit_tree" "$beta_sha"');
    expect(audit).toBeLessThan(promote.indexOf('git push origin "refs/tags/$STABLE_TAG'));
  });

  test('makes no beta of a version whose stable tag is already pushed', () => {
    expect(nightlyBeta).toContain("steps.version.outputs.stable_tag_exists != 'true'");
  });

  test('requires exact-SHA CI before either manual or nightly tag creation', () => {
    for (const workflow of [tagRelease, nightlyBeta]) {
      expect(workflow).toContain('--workflow ci.yml');
      expect(workflow).toContain('--commit "$main_sha"');
      expect(workflow).toContain('--status success');
    }
  });

  test('dispatches publication from the created tag rather than mutable main', () => {
    expect(tagRelease).toContain('--ref "$release_tag"');
    expect(nightlyBeta).toContain('--ref "$RELEASE_TAG"');
    expect(tagRelease).not.toContain('--ref main');
    expect(nightlyBeta).not.toContain('--ref main');
  });

  test('publishes stable release notes from the matching changelog section', () => {
    expect(release).toContain(
      'node scripts/extract-release-notes.cjs "$RELEASE_VERSION" > "$release_notes_file"'
    );
    // Under the 'Which file?' table, which release-file-table.test.js covers.
    expect(release).toContain('notes_flags=(--notes-file "$release_body_file")');
    expect(release).toContain(
      'Stable releases require a non-empty CHANGELOG.md section for $RELEASE_VERSION.'
    );
    expect(release).toContain('notes_flags=(--generate-notes --notes-file "$file_table")');
    expect(release).toContain('Generating prerelease notes from $notes_start_tag to $RELEASE_TAG.');
  });

  test('runs every action at a fixed commit, on a Node release that still gets fixes', () => {
    // A tag or a branch can be moved to new code after review; a commit cannot. The release jobs
    // build what is published, so whatever an action's maintainer pushes must not reach them.
    const workflowDir = path.resolve(__dirname, '../../.github/workflows');
    const workflows = fs.readdirSync(workflowDir).filter((file) => file.endsWith('.yml'));
    workflows.push('../actions/restore-release/action.yml');
    for (const name of workflows) {
      const workflow = readWorkflow(name);
      for (const [, action] of workflow.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
        if (action === './.github/actions/restore-release') {
          expect(name).toBe('release.yml');
          continue;
        }
        // Local reusable workflows are pinned by GitHub to the caller's own commit.
        if (action === './.github/workflows/build-release.yml') {
          expect(['release.yml', 'nightly-beta.yml']).toContain(name);
          continue;
        }
        expect({ name, action }).toEqual({
          name,
          action: expect.stringMatching(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/),
        });
      }
      // Node 20 reached end of life in April 2026.
      expect({ name, node20: /node-version:\s*'?20/.test(workflow) }).toEqual({
        name,
        node20: false,
      });
    }
  });

  test("replaces published release notes only from a validated tag and main's changelog", () => {
    const notes = readWorkflow('release-notes.yml');
    // The tag reaches the shell through the environment, never spliced into the script.
    expect(notes).toContain('RELEASE_TAG: ${{ inputs.tag }}');
    expect(notes.split('run: |')[1]).not.toContain('${{');
    expect(notes).toContain(
      'if [[ ! "$RELEASE_TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?$ ]]; then'
    );
    expect(notes).toMatch(/ref: main/);
    expect(notes).toContain('node scripts/extract-release-notes.cjs "${RELEASE_TAG#v}"');
    expect(notes).toContain('gh release edit "$RELEASE_TAG" --notes-file "$release_body_file"');
    expect(notes).toMatch(/permissions:\s*\n\s+contents: write/);
  });
});
