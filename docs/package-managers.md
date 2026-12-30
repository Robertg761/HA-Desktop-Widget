# Install from a stable release

These recipes use the same downloads as [GitHub Releases](https://github.com/Robertg761/HA-Desktop-Widget/releases).
They work locally. Availability in a public tap, bucket, Flathub or nixpkgs depends on separate submissions.
The [first-launch notes](../README.md#download--install) still apply.

## Get the recipes

Download the `package-manifests-vX.Y.Z-N` artifact from a successful stable **Release** run
and extract it into `dist/manifests`. Check that the tag and run attempt match the release.
Each subdirectory is self-contained. Only use recipes from a trusted checkout or workflow.

Alternatively, from the repository root with Node.js 22.18+ and GitHub CLI, use a checkout
that contains the generator and fetch the desired stable tag. Replace the example version as needed. The script needs no npm dependencies.

```sh
version=4.2.5
git fetch origin tag "v$version"
gh release download "v$version" --pattern 'SHA256SUMS*' --dir dist/checksums
node scripts/package-manifests.cjs "$version" dist/checksums dist/manifests
```

The generator verifies the Ed25519 signature with the app's public keys and pins each download
by exact filename and SHA-256. AppStream uses the tagged commit date. Review it before submitting.

## Install one package

Run these commands from the directory containing `dist`.

### Homebrew on macOS

Create a local tap once, then copy the universal cask into it. Both Intel and Apple Silicon use the same DMG.

```sh
brew tap-new local/widget
mkdir -p "$(brew --repository local/widget)/Casks"
cp dist/manifests/homebrew/ha-desktop-widget.rb "$(brew --repository local/widget)/Casks/"
brew install --cask local/widget/ha-desktop-widget
```

### Scoop on Windows

In PowerShell, install the x64 portable build. The Windows on Arm installer remains available on GitHub.

```powershell
scoop install .\dist\manifests\scoop\ha-desktop-widget.json
```

### Flatpak on Linux

Install Flatpak and flatpak-builder and configure the Flathub user remote for the SDK,
runtime and Electron BaseApp. On x86_64 or aarch64 run

```sh
id=com.github.robertg761.hadesktopwidget
flatpak-builder --user --install --install-deps-from=flathub dist/flatpak-build "dist/manifests/flatpak/$id.yml"
flatpak run "$id"
```

The [Electron wrapper](https://docs.flatpak.org/en/latest/electron.html) runs the unpacked Debian
build with Zypak. Network access includes local and remote Home Assistant servers. Wayland,
fallback X11, shared IPC and graphics access support the widget. The tray uses StatusNotifierWatcher.
Secret Service access lets Electron use the desktop keyring. Keep a keyring running and unlocked.
Desktop portals use the default Flatpak bus policy. The app gets no blanket home directory access.
**Start at login** is disabled in Flatpak. To launch the widget at login, add
`flatpak run com.github.robertg761.hadesktopwidget` to your desktop’s startup applications.

For a compositor shortcut use `flatpak run com.github.robertg761.hadesktopwidget --toggle`.

### Nix on Linux

Use a configured nixpkgs with `appimageTools.wrapType2` on x86_64 or aarch64.

```sh
nix-build -E 'with import <nixpkgs> {}; callPackage ./dist/manifests/nix {}'
./result/bin/ha-desktop-widget --show
```

For a system configuration, copy the entire generated `nix` directory next to your configuration
as `widget` and add `(pkgs.callPackage ./widget {})` to `environment.systemPackages`.
Refresh the recipes and rebuild to update the store copy.

## Publish an update

After the tag is public, compare the generated URLs and hashes with the release, review the diff,
and test installation and launch on each target. Check setup, tray actions and keyring persistence.
The workflow leaves downstream publication to maintainers.

- **Homebrew** — Copy the Ruby file into the tap's `Casks/` directory. Run
  `brew audit --cask local/widget/ha-desktop-widget` in the test tap and submit the tested change.
- **Scoop** — Copy the JSON into the bucket's `bucket/` directory. Test installation and removal
  in a clean profile before submitting the bucket change.
- **Flatpak** — Keep all generated Flatpak files together. Review release dates, retain previous
  AppStream releases, and check the runtime branch. Run `appstreamcli validate` on the metadata
  and `flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest FILE.yml` on the
  manifest. Resolve review findings and follow the [Flathub submission process](https://docs.flathub.org/docs/for-app-authors/submission).
- **Nix** — Copy the entire package directory into the target package collection, build it with
  that collection's nixpkgs revision on both architectures and submit the updated derivation and assets.
