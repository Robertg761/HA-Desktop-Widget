#!/usr/bin/env bash
set -euo pipefail

debug_artifact="$(find release-artifacts -type f -name 'builder-debug.yml' -print -quit)"
if [[ -n "$debug_artifact" ]]; then
  echo "Internal electron-builder metadata must not be published: $debug_artifact" >&2
  exit 1
fi

mkdir release-files
count=0
while IFS= read -r -d '' artifact; do
  base="$(basename "$artifact")"
  normalized="${base/#HA Desktop Widget-/HA-Desktop-Widget-}"
  normalized="${normalized/#HA.Desktop.Widget-/HA-Desktop-Widget-}"
  if [[ -e "release-files/$normalized" ]]; then
    echo "Two release artifacts are both named $normalized." >&2
    exit 1
  fi
  mv "$artifact" "release-files/$normalized"
  count=$((count + 1))
done < <(find release-artifacts -type f -print0)

if [[ "$count" -eq 0 ]]; then
  echo "No release artifacts were downloaded." >&2
  exit 1
fi
