# Running the AppImage on systems that block the Chromium sandbox

Ubuntu 23.10 and later (and distributions that follow it) set
`kernel.apparmor_restrict_unprivileged_userns=1`, which stops an unprivileged process from creating
the user namespace Chromium's sandbox needs. The `.deb` is not affected: its `chrome-sandbox` helper
is installed setuid. An AppImage cannot be, so on such a system a double-clicked AppImage exits at
start with "No usable sandbox" and shows no window.

Any one of these gets it running:

- Install the `.deb` instead.
- Start the AppImage once from a terminal with `--no-sandbox`:
  `./HA-Desktop-Widget-<version>-linux-x86_64.AppImage --no-sandbox`. When it is started that way on
  a system with the restriction, the launcher the widget writes for itself
  (`~/.local/share/applications/com.github.robertg761.hadesktopwidget.desktop`) keeps the flag, so
  starting it from the application menu works afterwards. A launcher the widget wrote earlier,
  without the flag, gets it the same way the next time the AppImage is started with `--no-sandbox`.
  So does a menu launcher an integration tool such as AppImageLauncher made for an earlier version:
  when the widget repoints it from the deleted AppImage to this one, it adds the flag too.
- Let the AppImage create the namespace with an AppArmor profile, as Ubuntu does for Chromium and
  Electron packages it ships.

`--no-sandbox` turns off Chromium's renderer sandbox, which is why the widget never adds it on its
own.

The same restriction applies to the start-at-login entry of an AppImage. Turning that on writes a
launcher without the flag, so on an affected system either use the `.deb` or add `--no-sandbox` to
the `Exec=` line of `~/.config/autostart/com.github.robertg761.hadesktopwidget.desktop` yourself.

## The AppImage for 64-bit ARM

From version 4.2.2 each release has two AppImages: `…-linux-x86_64.AppImage` for Intel and AMD
processors and `…-linux-arm64.AppImage` for 64-bit ARM ones (`uname -m` prints `aarch64`). Each
is built for its own kind of processor. Started on the other kind, it says "Exec format error",
unless the system has an emulator set up for it (FEX on Fedora Asahi Remix, for one), which runs
it far more slowly. Everything on this page holds for both, with `arm64` in place of `x86_64` in the file names, and each updates
itself to the build for its own processor.

## What the AppImage needs to start

From version 4.2.2 the AppImage is built on the static AppImage runtime. It carries its own FUSE
code, so it no longer needs the `libfuse2` package (`libfuse2t64` on Ubuntu 24.04), which Ubuntu
stopped installing with 22.04. It still mounts itself, and for that it needs FUSE in the kernel
(`/dev/fuse`) and the `fusermount3` or `fusermount` program from the `fuse3` package (`fuse` on
older systems). Ubuntu and Debian desktops have both, because the desktop's own parts
(xdg-desktop-portal, GVfs) need them too.

Where it cannot mount, the AppImage says "Cannot mount AppImage, please check your FUSE setup."
If the `fusermount3` program is what is missing, install `fuse3`. Inside most containers that
changes nothing, because they have no `/dev/fuse`. There, let the AppImage unpack itself instead of
mounting:

```sh
APPIMAGE_EXTRACT_AND_RUN=1 ./HA-Desktop-Widget-<version>-linux-x86_64.AppImage
```

Use the variable rather than the `--appimage-extract-and-run` flag: the widget starts itself again
after an update and from **Restart now**, and it passes the variable on to that new start, which it
cannot do with the flag. The menu launcher and the start-at-login entry start the AppImage afresh,
so for those set the variable for your whole session, for example in a file in
`~/.config/environment.d/`.

Each version unpacks to its own `appimage_extracted_…` folder (about 285 MB) in `/tmp`, or in
`$TMPDIR`, and the runtime leaves it there when the widget quits. Delete the folder of a version
you no longer run.

AppImages of 4.2.1 and earlier, and the early 4.2.2 betas, need `libfuse2`. Without it a
double-click does nothing, and from a terminal they say "AppImages require FUSE to run". Install it
(`sudo apt install libfuse2t64` on Ubuntu 24.04, `sudo apt install libfuse2` on Ubuntu 22.04 and
Debian), or download a newer release. An older AppImage that is already running updates itself to
the new runtime like any other update.

The release workflow keeps this true: `scripts/smoke-launch-release.cjs` refuses an AppImage whose
runtime loads `libfuse.so.2` or any other library from the system, and launches it on a runner
without `libfuse2`.
