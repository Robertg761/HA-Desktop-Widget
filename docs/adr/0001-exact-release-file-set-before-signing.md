# The release file set is an exact list, checked before signing

A release is signed and published only when its files are exactly the **release file set** in
`scripts/check-release-files.cjs`, and every **update manifest** (`latest.yml`, `latest-mac.yml`,
`latest-linux.yml` and, since the Linux files for 64-bit ARM, `latest-linux-arm64.yml`) and the
Arch `PKGBUILD` name files in the release with matching hashes and sizes. Before this, the publish job signed whatever the build jobs uploaded, so a release missing
`latest.yml`, or with a manifest naming a file by the name it had before the publish job renamed
it, would have shipped and stopped every installed copy from updating, with nothing to undo it
once people had downloaded it.

## Considered options

- **The exact list plus the manifests** (chosen, Robert, 2026-12-02): the only one that proves
  auto-update works. A new kind of download, or a renamed one, fails the release until it is added
  to the set; that is the point, not a nuisance to work around.
- **The list of names only**: catches a missing file but not a manifest that points at the wrong
  name or a rebuilt file.
- **At least one installer and manifest per platform**: misses a missing portable build, blockmap
  or Arch file.

## Consequences

- The check runs twice: in the job that gathers the files, which a rehearsal also runs, and again
  in the job that holds `UPDATE_SIGNING_KEY`, just before signing. Neither job runs `npm ci`, so
  the script reads the manifests with its own small reader for the shape electron-builder writes.
  The reader refuses any line it does not understand: an electron-builder upgrade that changes the
  shape fails the release loudly instead of being half read.
