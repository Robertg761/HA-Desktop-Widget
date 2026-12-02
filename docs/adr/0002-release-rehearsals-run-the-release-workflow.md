# Release rehearsals run the release workflow itself

A pull request that changes how releases are built, or anyone by hand on any branch, runs
`.github/workflows/release.yml` as a **rehearsal**: every file is built, smoke-launched (each
installer, portable build, disk image, update zip, AppImage, `.deb` and Arch tarball) and checked as
the release file set, and then the run stops. Robert chose this on 2026-12-02 so that an Electron or
electron-builder upgrade that breaks a download fails its pull request, not a nightly beta or a
stable release.

## Considered options

- **A separate rehearsal workflow** calling the release jobs: it would drift from the real release,
  and a reusable workflow cannot be called with less than the `contents: write` the publish job asks
  for. Running the real file means a rehearsal proves the exact steps a release will take.
- **Rehearsing by hand only**, or **no rehearsal** (the next nightly beta is the first test): both
  leave the breakage to be found at release time.

## Consequences

- The release workflow now runs on pull requests, so what keeps it from publishing is explicit:
  a rehearsal skips the tag, CI and test checks (CI covers them), never reaches the job that holds
  `UPDATE_SIGNING_KEY` or the one that writes to `main`, and has its own concurrency group, so it
  never queues behind or ahead of a real release. The `release` environment only accepts `v*` tags
  as a second lock. `tests/unit/release-workflow-hardening.test.js` checks these guards.
- A rehearsal builds the version in `package.json`, a stable version, so the Arch files are built
  and launched too. A beta's file set differs only by leaving them out.
- A rehearsal takes about 20 minutes of Windows, macOS and Linux runners, which a public repository
  does not pay for.
