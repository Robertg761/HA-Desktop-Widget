#!/bin/zsh
# Double-click in Finder to run the disconnected 3D Home demo from a macOS
# checkout. Use the project's own Electron runtime when Node is off PATH.
set -eu
cd "$(dirname "$0")/../.."
electron="$PWD/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
vite="$PWD/node_modules/vite/bin/vite.js"
if [[ ! -x "$electron" || ! -f "$vite" ]]; then
  echo "Install the project dependencies first with npm ci. See docs/3d-home.md."
  exit 1
fi
unset ELECTRON_RUN_AS_NODE
ELECTRON_RUN_AS_NODE=1 "$electron" "$vite" build --config vite.preload.config.js
ELECTRON_RUN_AS_NODE=1 "$electron" "$vite" build --mode development
exec "$electron" . --dev --demo-climate --home-scan "$@"
