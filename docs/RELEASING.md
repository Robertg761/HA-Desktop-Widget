# Releasing

How stable releases, betas, release notes and the website are published. The README's
[System Integration](../README.md#system-integration) section tells users which builds update
themselves.

## Release channels

- **Stable releases**: Land the version bump (`package.json`, `package-lock.json`) and a `CHANGELOG.md` section for the version on `main`, wait for CI to pass there, then run the **Tag Release** workflow from the Actions tab with the version. It tags `main` and starts the release workflow, which publishes a normal release. Windows installer and Linux AppImage users can receive it through the in-app updater; portable, macOS, Linux deb, and Arch package users download it from GitHub Releases.
- **Tester prereleases**: Push a SemVer prerelease tag like `v4.1.0-beta.1`. GitHub Actions marks it as a prerelease. Only users who enable **Receive beta updates** in Settings → Advanced are offered these builds.
- **Nightly betas**: At 07:17 UTC, GitHub Actions checks `main` against the last successfully published beta in the active series. When unreleased changes exist, it creates the next `vX.Y.Z-beta.N` tag and runs the normal release workflow. The job can also be started manually from the Actions tab.
- **Beta promotion**: Every day at 14:37 UTC the **Promote Beta** workflow looks at the newest published beta. Once it has been out 72 hours with no newer beta, it tags that beta's commit `vX.Y.Z` and runs the release workflow with `promoted_from` set, so the stable release is a fresh build of exactly what testers ran, with its own signed `SHA256SUMS`. Its notes are the beta commit's `[Unreleased]` changelog section (or a `[X.Y.Z]` section, if the commit has one). After publishing, the release workflow records the release on `main` as `chore: release X.Y.Z`: the version bump, those entries moved under a dated `## [X.Y.Z]` heading, and the release's keys in `tests/fixtures/locale-pack-released-keys.json`. `main` only takes changes through a pull request, so the workflow's direct push is refused and it opens a pull request from the branch `release-record/X.Y.Z` instead, and starts `ci.yml` on that branch (a pull request the workflow opens starts no checks of its own). Merge that pull request once its checks pass, keeping the commit title, so the nightly beta does not count it as a change. If the workflow is not allowed to open pull requests (**Settings > Actions > General > Allow GitHub Actions to create and approve pull requests**), the job fails with a link that opens the pull request by hand; the branch is already pushed. Before tagging, the promotion runs the dependency audit on the beta commit, because the release workflow runs it again on the tag and a release tag can never be moved: a beta that an advisory published since would stop is not promoted, and the next beta, with the advisory fixed or excused, is. A manual run is a dry run unless **Dry run** is unticked, and **min_age_hours** can promote sooner. To pause scheduled promotion, set the repository variable `BETA_AUTO_PROMOTE` to `false`; scheduled runs then only report what they would do. Releasing the version by hand with **Tag Release** first also stops it.
- **Manual-update builds**: Portable, macOS, Linux deb, and Arch package users update from GitHub Releases. The update checker shows the appropriate stable or prerelease download when beta updates are enabled.

The minimum planned beta version is stored in `.github/beta-target`. The nightly job starts the
active series at that version (for example `v4.0.0-beta.1`). Once that version is stable, it
automatically moves to the next patch (`v4.0.1-beta.N`); increasing the file starts a future minor
series instead.

Release builds align their package version from the tag. Manually prepared betas commit matching
prerelease metadata before tagging; automated nightly betas align it only inside the build.
If a stable tag's version is not yet in `package.json` and `package-lock.json` on `main`, the
release workflow commits it there after publishing and starts CI on that commit, which a push from
the workflow would not start on its own. With the bump landed first, as above, it has nothing of
the version to commit, and commits only the website's two files for the release (see
[Publishing the website](#publishing-the-website)).

## Timing releases

Start **Nightly Beta** on `main` as soon as the push lands. The unsigned builds can run while CI
tests that commit. For a benchmark on a branch, dispatch **CI** and **Nightly Beta** together on
the same commit, selecting **rehearsal** for Nightly Beta. The latter stops after inspecting the
assembled files. Only a non-rehearsal run on `main` can tag a beta.

The read-only build workflow runs the Windows installers and portable executable on separate
runners. Both channels use level 5 compression for the portable executable and macOS ZIP,
and multithreaded XZ at level 2 for Debian and RPM packages. The Arch tarball uses parallel gzip.
CI keeps the six platform artifacts for seven days without recompressing them. Assembly records
a SHA-256 inventory of every checked file instead of uploading the packages a second time.
Before signing, Release restores those platform artifacts from the same run, verifies their
digests, repeats filename normalization and the Windows manifest merge, then requires an exact
inventory match and repeats the release file checks. The signing job creates its own signed checksums.

To time a stable build, run **Release** with **rehearsal** selected and the tag left empty.
This includes the Arch package and its launch, both audits, version checks and file assembly.
Tag checks, signing, publication and recording the release require a real release. Time a promotion
from its start after the beta waiting period. The promoted commit must already have passed CI.

After assembly, Nightly Beta waits for successful CI, checks the current main commit and version
again, then tags it and starts Release on the tag. Release accepts the original files only from
a successful Nightly Beta run in this repository for the tagged commit. It checks the run attempt,
assembly, Windows install and audit, tagging job and versioned inventory. The protected signing job
downloads that inventory by ID with digest verification, checks the tag and file set again, then
signs, attests and publishes. If the artifact expires, dispatch Release on the existing tag with
`candidate_run` empty to rebuild. Manual stable releases also rebuild from the tag.

At 14:07 UTC, **Prepare stable release** looks for a beta at least 71 hours old when automatic
promotion is enabled. It dispatches a read-only Release rehearsal on that beta tag. This builds
the stable version from source, including Arch, and runs the same audits and launch checks.
The 14:37 UTC promotion still independently requires 72 hours by default. It checks the tags,
main ancestry, CI and current dependency advisories again. Release looks for the matching
successful preparation on the exact beta tag and commit, checks the jobs and steps from that
attempt, then downloads the stable inventory by ID with digest verification. A missing, incomplete
or expired preparation triggers a full build. A digest or file check failure blocks signing.
To force a fresh build, run Release on the stable tag without a candidate or promotion input
(ensure the version has its own changelog section first).

To measure only the handoff, dispatch **Release** with **rehearsal** selected and set
`candidate_run` to a successful full rehearsal run ID on the same ref and commit. This verifies
the source, downloads and checks the files without signing, tagging or publishing. Branch
rehearsals cannot supply a real promotion. Report build time and handoff time separately.

## Release safety net

Before publishing a tag, Release checks the successful CI run for that commit on `main` (push or
manual dispatch). Windows and Linux both run the full Jest suite with coverage. Release verifies
that the required jobs and steps passed, including lint, formatting and repository hygiene.
If a run is missing, run CI on `main` while it still points to the release commit. A pull request
run can test a different merge commit and cannot be used here.

Release checks that version alignment changes only the three package version fields and runs
the audit again because new advisories can appear after CI. Both channels audit after installation
on the Windows x64 installer runner and check the lockfile independently in the tag workflow.

A release publishes nothing until every file people download has been started and the files have
been checked as a set (see `docs/adr/0001-exact-release-file-set-before-signing.md`).

- **Smoke launches**: each build job runs `scripts/smoke-launch-release.cjs` before uploading its
  files. Windows installs the `Setup.exe` silently and launches the installed app. A parallel job
  launches the portable `.exe`. The installer for Windows on Arm is built, installed and launched by a
  third job on a `windows-11-arm` runner, which also reads the installed program to see that it
  is the arm64 build, since Windows on Arm would start an x64 one too. macOS launches the app from the mounted `.dmg` and from the update `.zip`.
  Linux launches the AppImage, installs and launches the `.deb`, installs the `.rpm` with `dnf` on
  the current Fedora in a container and launches it there, and on a stable release unpacks and
  launches the Arch tarball. Fedora downloads dependencies during packaging and runs in parallel
  with the host launches. Only the download cache is shared with the fresh test container. Both
  groups must pass before upload. The Linux files are built and launched twice, for 64-bit Intel and
  AMD on an x64 runner and for 64-bit ARM on an arm64 one (`ubuntu-24.04-arm`), since a file only
  starts on its own kind of processor; the Arch tarball is x64 only. Before the launches,
  `scripts/check-packaged-arch.cjs` checks that every program in the packed app is built for that
  processor, that the layer-shell helper is in it and starts, and that its keyboard hook loads: the hook
  that comes ready-made for arm64 is in fact an x86-64 build, so the arm64 package needs the one
  compiled on its runner. The two Windows jobs run the same check on their packed app: there the
  ready-made hooks are what they say, and what it catches is a hook compiled for another
  processor, which the app would take first. The AppImage is refused before it is launched if its runtime
  loads `libfuse.so.2`, the library current Ubuntu does not install, or any other library from the
  system (see [docs/linux-appimage.md](linux-appimage.md#what-the-appimage-needs-to-start)). Each
  launch is the app's `--smoke-test`, which must exit 0 and write `HA_WIDGET_SMOKE_TEST_OK` to the
  file named in `HA_WIDGET_SMOKE_TEST_RESULT`.
- **The release file set**: `scripts/check-release-files.cjs` holds the exact list of files a
  stable release and a beta carry. Before signing, the files must be exactly that list, and
  `latest.yml`, `latest-mac.yml`, `latest-linux.yml`, `latest-linux-arm64.yml` and the Arch
  `PKGBUILD` must name files in the release with matching hashes and sizes. An installed AppImage
  asks for the manifest of its own processor (`latest-linux-arm64.yml` on 64-bit ARM), so each
  Linux manifest must offer its own three files and none of the other's. Windows has one
  manifest for both processors: an installed copy reads `latest.yml` whatever its processor and
  takes the installer with that processor in its name. Each Windows installer job writes a `latest.yml`
  for its own installer, so `scripts/merge-windows-update-manifests.cjs` adds the arm64 job's
  entry to the x64 job's file before the check, which then wants both installers in it, the x64
  one first. A new kind of download, or a renamed one, is added to the list in the same pull
  request, or the release fails.
- **Rehearsals**: a pull request that changes the release workflow, `electron-builder.yml`,
  `package.json`, `build/`, `packaging/`, the layer-shell helper or the release scripts runs the
  release workflow as a rehearsal: it builds the `package.json` version, launches every file and
  checks the set, but signs and publishes nothing and never writes to `main`. To rehearse any
  branch by hand, run the **Release** workflow on it with **rehearsal** ticked and no tag.

## Package manager handoff

After signing a stable release, the publish job verifies the signature and generates Homebrew,
Scoop, Flatpak and Nix recipes in a separate Actions artifact named
`package-manifests-vX.Y.Z-N`, where N is the run attempt. These recipes reference signed assets
and stay outside the exact release file set. Betas and rehearsals skip this step. Wait for
successful publication before using the [installation and publishing guide](package-managers.md).

## Signed checksums

Every release carries `SHA256SUMS`, the SHA-256 of each file in it, and `SHA256SUMS.sig`, an Ed25519 signature of that list. The installers are not code-signed, so this is what tells the app that an update came from this project: it installs a download only when its hash is in a list signed with a key in `UPDATE_PUBLIC_KEYS` (`src/update-signature.cjs`). A release without the two files cannot be installed by the updater. The release also gets a GitHub build provenance attestation, which anyone can check with `gh attestation verify <file> --repo Robertg761/HA-Desktop-Widget`.

- **The key**: the private key is the `UPDATE_SIGNING_KEY` secret of the `release` environment, which only runs for `v*` tags. Keep a copy somewhere safe outside GitHub. If it is lost, no installed copy can be updated in place again; people would have to download the next release by hand.
- **Changing the key**: add the new public key to `UPDATE_PUBLIC_KEYS` and release while the old key still signs. Switch the secret once that release has reached people, and remove the old public key a release later.
- **A stable tag without a release**: if the release workflow fails for a `vX.Y.Z` tag before it publishes, run its failed jobs again. If it can never pass (the tagged commit itself is at fault), the tag stays: release tags cannot be deleted or moved. Promote Beta then stops each day with "has a tag but no published release", and the nightly beta makes no more betas of that version. Skip the version: set `.github/beta-target` to the next patch (`X.Y.Z+1`) on `main`. The next nightly beta is `vX.Y.Z+1-beta.1`, and it is promoted in the usual way.
- **A failed publish**: published files are never replaced. If the publish job fails after the release exists with files, delete the release by hand and run the workflow again.
- **What it does not cover**: someone who controls the GitHub account can run the release workflow and get a valid signature. The signature stops a release's files from being swapped afterwards; it is not a substitute for a signing key held off GitHub.

## Release notes

The notes of a stable release are its `CHANGELOG.md` section, followed by a link to the full
changelog, and the release fails without a non-empty section. A beta uses its own section when the
changelog has one; otherwise GitHub generates its notes from merged pull requests, comparing against
the previous published prerelease in the same version series (or the latest stable release for the
first beta). Notes are written once, when the release is created; to replace a published release's
notes, add or correct its `CHANGELOG.md` section on `main` and run the **Update Release Notes**
workflow with the release's tag.

Every release's notes start with a **Which file?** table: one row for each file a person
downloads, saying which computer it is for, then a line on what the other files (`.blockmap`,
`latest*.yml`, `SHA256SUMS`, the Arch bundle) are for. `scripts/release-file-table.cjs` makes it
from the files of the release itself, so it never offers a file the release does not have, and the
notes follow under a **What's new** heading. The release workflow puts it there whichever way the
notes are written, including on a release made by hand before the run, and **Update Release Notes**
makes it again from the files the published release has. A new kind of release file needs a row
(or a place among the other files) in that script: its test fails while a file in
`scripts/check-release-files.cjs` has none. A release rehearsal shows the table on the summary page
of its run. The table ends with a line the release page does not show,
`<!-- end of Which file? -->`: what follows that line is the release's own notes, and is kept when
the table is made again. A release published before the table existed gets one the next time
**Update Release Notes** is run for its tag.

## Publishing the website

The website in `website/` is not deployed by GitHub: a change merged to `main` goes live only when
someone publishes it with the Vercel CLI, usually before a release is tagged, so every line on it
has to read correctly on both sides of the release. Publish exactly what `main` holds, not a local
folder that may be stale or have uncommitted edits:

```bash
(
  set -euo pipefail # any failed step, a fetch included, stops before the deploy
  git fetch origin
  rm -rf /tmp/ha-site # one command a line: set -e ignores a failure on the left of &&
  mkdir -p /tmp/ha-site
  git archive origin/main website | tar -x -C /tmp/ha-site # exactly what main holds
  cp -r website/.vercel /tmp/ha-site/website/              # the link `vercel link` made
  cd /tmp/ha-site/website
  vercel deploy --prod
)
```

The download count on the home page comes from `website/downloads.json`, which the release workflow
refreshes (with `scripts/count-downloads.cjs`) in the commit that records each stable release on
`main`; deploy after a stable release to put the new count live.

The same commit writes the release's files into the download page
(`scripts/write-download-links.cjs`): each link under **All downloads** in `website/download.html`
gets the address and size of its file. A link for a kind of file the release does not have leads to
GitHub's page of the latest release, and the links and rows that wait for a release to have their
files (the .rpm, Linux on ARM, the Windows installer for Arm) stay hidden until one does. When
`main` already has the version, which is the case after **Tag Release**, the commit holds these two
files alone and is named `chore: website files for X.Y.Z`; the nightly beta passes over it as it
does the version bump.

The page asks GitHub for the latest release as before, but only to refresh those links, so a
visitor GitHub will not answer (it allows an address 60 requests an hour) is still led straight to
a file. The price is that the page is one release behind from the day a stable release is published
until the site is next deployed: in that time such a visitor is given the installers of the release
before, where the page used to send them to GitHub's page of the latest. So deploy soon after a
stable release. If the workflow could not write the links (it warns, and still records the
release), run the `sync-version` job again (it updates the same pull request), or run `node scripts/write-download-links.cjs`, merge
the change and deploy.

The Website deploy check workflow checks out `main` and compares every live page, asset and
response header with it, and the download page's links with the latest stable release. It runs by
itself after a push to `main` that changes `website/` (waiting up to 30 minutes for the deploy) and
once a day, so a deploy that was forgotten shows up as a failed run; run it by hand after a deploy
to confirm it at once. Links that are behind the latest release fail the run at once, under a
heading of their own: no deploy fixes them. The commit the release workflow pushes starts no run
(a push made by a workflow starts none), so after a stable release it is the daily run, or one
started by hand, that reports the site as behind. (`node scripts/check-website-deploy.cjs` does the
same against your own checkout, so it only proves anything on a clean, up-to-date `main`.)
