# Linux Wayland window behavior

Measured on Fedora 44, KDE Plasma 6 Wayland, Electron as bundled by this repo, using a
frameless `skipTaskbar` window and full-screen screenshots to check where the window
really is rather than trusting `getBounds()`. Keep this file next to any future work on
popup show/hide, saved positions, or always-on-top.

## What a Wayland session does not allow

| API                                   | Result on KDE Wayland                                                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `new BrowserWindow({ x, y })`         | Ignored. KWin places the window itself (centered, with this user's placement policy).                                             |
| `setBounds({ x, y })` / `setPosition` | Size applies; the origin is silently dropped. `getBounds()` then reports the value that was _asked for_, not where the window is. |
| `hide()` then `show()`                | The surface is unmapped and re-mapped, so KWin re-runs placement and the window comes back centered.                              |
| `minimize()` then `restore()`         | The window never reappears. `xdg_toplevel` has `set_minimized` with no client-side counterpart.                                   |
| `setOpacity(value)`                   | No-op, so the widget's opacity setting does nothing in a Wayland session.                                                         |
| `setSize(width, height)`              | Works, and anchors the existing top-left corner. This is the only lever that keeps a window's position.                           |

`getBounds()` returning what was requested rather than the truth is the trap here: code
can look correct, log correct values, and still leave the window somewhere else. Verify
window position changes with a screenshot, not with `getBounds()`.

Two other measurements from the same session, for anyone tempted by the obvious
workarounds:

- Collapsing the window to 1x1 instead of unmapping it **does** keep the position (it comes
  back exactly where it was, and 1x1 renders no visible pixels), but the collapsed window
  keeps keyboard focus and neither `blur()` nor `setFocusable(false)` can give it up, so the
  user's next keypress goes into an invisible window. That is why this route was rejected.
- KWin re-places a window the user dragged, not just one it placed itself. Verified by
  moving the window with a KWin script and then hiding and showing it.

## What the app does about it

`shouldForceX11OzonePlatform()` appends `--ozone-platform=x11` on a Linux Wayland session, so
the widget runs through XWayland and the X11 semantics above apply again: the saved position
survives hide/show and app restarts, `setOpacity` works, and always-on-top is honored rather
than advisory. Opt out with `HA_WIDGET_LINUX_NATIVE_WAYLAND=1`, an explicit
`--ozone-platform` argument, or `ELECTRON_OZONE_PLATFORM_HINT=wayland`. The switch is also
skipped when `DISPLAY` is unset, because a session without XWayland has no X11 display to
fall back to and forcing one would stop the app from starting.

XWayland is not viable everywhere. On the machine these notes were written on (NVIDIA 595.80,
Plasma 6 Wayland), Chromium's GPU process segfaults on startup under `--ozone-platform=x11`
with `MESA-LOADER: failed to open dri: /usr/lib64/gbm/dri_gbm.so` and no window ever appears.
`--disable-features=Vulkan`, `--disable-gpu-sandbox`, and ANGLE/GL made no difference; only
`--disable-gpu` starts cleanly, which is too high a price to pay by default.

So the switch heals itself: two GPU-process crashes within 20s of startup while XWayland is
forced make the app relaunch itself with an explicit `--ozone-platform=wayland` (which is also
what stops the relaunch from looping) and write a `xwayland-unavailable` marker in the user data
directory, so later starts skip the attempt instead of paying ~4s for it every time. Delete that
file to try XWayland again, for instance after a driver update.

Global hotkeys are unaffected by that switch: `isWaylandSession()` reads the session
environment, not the rendering backend, so a Wayland session keeps using the XDG
GlobalShortcuts portal, which works regardless of how the app draws. One exception: a
portal bind the user once dismissed stays approved with no trigger and rebinding never
re-prompts, so when shortcuts were requested and the portal assigns no active trigger to
any of them — or the bind fails outright — a session running through XWayland falls back
to the partial X grabs instead of leaving every hotkey inert. The fallback is sticky for
the rest of the session (re-probing the portal on every hotkey change would tear the
working grabs down for the length of a bind round trip each time); assigning the
shortcuts in the desktop's shortcut settings and restarting the app adopts the portal
again. A session with no hotkeys configured stays on the portal, and native Wayland has
no X-grab fallback, so there the portal stays active either way. A single assigned
trigger also keeps the portal: it is demonstrably approved, and the remaining triggers
can be assigned in the desktop's shortcut settings.

## Raising the popup on native Wayland: KWin scripting

Bringing an already-mapped window to the front is the other thing a Wayland client cannot
do: `moveTop()` is X11-only, `setAlwaysOnTop()` is advisory, and `focus()` needs an
xdg-activation token the compositor only grants around real user input into this client —
the GlobalShortcuts portal's `Activated` signal carries no token, and Electron exposes no
way to spend one anyway. So on native Wayland the popup hotkey's raise branch used to be a
silent no-op whenever the widget was visible but occluded: the log said "window shown" and
nothing moved. (Hiding still worked, and showing from hidden worked because a fresh map is
placed on top, which made the hotkey feel half-broken rather than dead.)

`src/kwin-window-raise.cjs` closes the gap the same way kdotool does: it loads a one-shot
script through `org.kde.KWin /Scripting` that assigns `workspace.activeWindow` (Plasma 6;
`activeClient` on Plasma 5) for the window with the widget's exact title. KWin treats that
as a compositor-side activation — focus and raise, in place, no re-placement — so the
window never loses its position the way a hide/show remap would. Verified on the machine
above with the widget occluded and unfocused. The activation also hands the widget focus,
which is what lets the next hotkey press take the toggle's hide branch.

The presenter fires the request on show and again on each raise re-assert pass, wired only
when the compositor owns placement (`usesCompositorOwnedPlacement`). Mutter and wlroots
compositors have no equivalent interface (`org.kde.KWin` has no owner there, probed once
per session), so the request degrades to a no-op and those sessions keep the previous
behavior. A deliberately rejected alternative: unmapping and re-mapping the window would
raise it everywhere, but re-runs compositor placement and re-centers the widget for anyone
without the KWin rule below.

## Keeping the position on native Wayland: a KWin rule

A compositor that will not let the app place its window will still place it itself, and KWin can
be told to reuse the last position. This is the only way to keep the widget where the user put it
on a native Wayland session, and it was verified on the machine above: move the window, hide it,
show it, and it comes back where it was.

The main window sets a stable `title: 'HA Desktop Widget'` and blocks `page-title-updated`
precisely so a rule can match it. Desktop pins load the same `index.html` but each sets its own
stable `HA Pin: <entity id>` title and blocks the same event, so a rule for the widget does not
catch them and a second rule matching one pin's title can remember that pin's position
individually. The pin titles deliberately do not contain the main window's title, so even a
substring match on `HA Desktop Widget` skips every pin.

In System Settings, this is Window Management -> Window Rules -> Add New, then "Detect Window
Properties" on the widget, match on window title, and add Position -> Remember. The equivalent
entry in `~/.config/kwinrulesrc` is:

```ini
[General]
count=1
rules=ha-desktop-widget-position

[ha-desktop-widget-position]
Description=HA Desktop Widget — remember position
position=100,1080
positionrule=4
title=HA Desktop Widget
titlematch=1
types=1
wmclassmatch=0
```

`positionrule=4` is Remember; KWin overwrites `position` itself as the window moves. Apply it
without a logout with
`gdbus call --session --dest org.kde.KWin --object-path /KWin --method org.kde.KWin.reconfigure`.

Verified against a packaged build (`electron-builder --linux dir`), not just `npm start`: the new
modules ship inside `app.asar` (`src/**/*` covers them), the XWayland attempt and its relaunch
work from a packaged binary, the marker lands in the packaged user data directory and suppresses
later attempts, and a window mapped by the packaged app is placed by the rule above.

When the native Wayland backend is in use, either through the opt-out or a compositor where
XWayland is unavailable:

- The popup presenter skips its position restore (`supportsWindowPositioning: false`); no API
  could carry it out, and writing a compositor-invented origin back into
  `config.windowPosition` corrupts the position the user chose on other platforms.
- Anything that unmaps the main window (`hide()`, close-to-tray, the tray toggle) loses its
  position, and the widget's opacity setting does nothing.
- Desktop pin windows cannot place themselves either: drags are not persisted and saved pin
  positions are not applied, though size edits still work. Their edit mode says so in the tile
  itself: the hint reads "Resize only" rather than "Drag or resize", and a pin 240 px wide or
  more also says that the desktop decides where it sits. The per-pin titles above are what let a
  KWin rule remember each pin's position.
  A resize from a top or left handle therefore grows the tile from the origin the compositor
  keeps instead of holding the opposite edge still, and the saved x and y are left as they
  were. Layer-shell pins (below) do hold the opposite edge.
- Never call `minimize()` on the main window without a plan for bringing it back; the app
  cannot unminimize itself.

## Keeping the widget and its pins out of the task switcher

The main window and every pin ask to be skipped by the taskbar and Alt-Tab. On X11 and XWayland
the window manager only acts on that request for a window that is already mapped, so the widget
repeats it every time a window is shown (`keepOutOfTaskbarWhenShown`). Native Wayland has no such
request in xdg-shell, so KWin and Mutter list the windows regardless. On KDE a window rule fixes
that, the same way the position rule above does: match the title `HA Desktop Widget` (exact), and
a second rule on the title `HA Pin:` (substring) for the pins, and add "Skip taskbar", "Skip
switcher" and "Skip pager" -> Force -> Yes. Stock GNOME has no equivalent without an extension.

## Tiling compositors (Hyprland, Sway, niri): the layer-shell mode

Measured on Arch Linux, Hyprland 0.56.2, native Wayland backend (issue #79). Hyprland — like
tiling compositors generally — draws every floating toplevel above every tiled window,
unconditionally. A widget mapped as a floating toplevel therefore acts as a permanent
overlay: a tiled window on the same workspace can never be raised above it, not by
clicking, not by focusing, not by any raise the compositor offers, and independent of the
`alwaysOnTop` setting. There is no client-side fix inside xdg-shell: `setAlwaysOnTop(false)`
is advisory at best, and the protocol has no "lower this window" request at all. The only
correct shape for a desktop widget there is a wlr-layer-shell surface on the `bottom`
layer — which Electron cannot create.

So on these compositors the app does not run as an xdg-shell client at all. Before taking
the single-instance lock, a launch that detects a tiling wlr-layer-shell compositor
(`HYPRLAND_INSTANCE_SIGNATURE`, `SWAYSOCK`, or `NIRI_SOCKET` — each trusted only when
the socket it names actually exists, since `systemctl --user import-environment`
commonly leaks them into later sessions on other compositors — or any allowlisted
compositor, including river, in `XDG_CURRENT_DESKTOP`) spawns the bundled
`windowtolayer` helper around a copy of itself
and exits (`src/layer-shell.cjs`; helper source in `vendor/windowtolayer`, a patched
GPL-3.0 fork — see its PATCHES.md). The helper serves a private Wayland socket, relays
every connection to the real compositor, and rewrites xdg-shell toplevels into
wlr-layer-shell surfaces as they pass through. The relaunched app runs with an explicit
`--ozone-platform=wayland` (a layer surface only exists on the native backend, so this
outranks the XWayland forcing above) and gets a marker env var so it never hands off again.

Verified on the machine above: `hyprctl layers` shows the widget on "Layer level 1
(bottom)" with no toplevel client, tiled and floating windows render above it, it renders
and updates live, and it sits anchored bottom-right of the focused output with a 20px
margin. The surface tracks the window's real size because the helper translates
`xdg_surface.set_window_geometry` into `zwlr_layer_surface_v1.set_size`. Keyboard
interactivity is `on_demand`, so the widget only takes the keyboard when clicked.
Popups still work: the helper forwards `xdg_positioner`/`xdg_popup` to the real
compositor and links them to the layer surface with `zwlr_layer_surface_v1.get_popup`,
so context menus, `<select>` dropdowns, and tooltips open normally instead of killing
the Wayland connection.

Operational notes:

- `HA_WIDGET_LINUX_LAYER_SHELL=0` disables the mode (the widget becomes a floating
  toplevel again); `=1` forces it on a compositor the allowlist misses. KWin also
  implements wlr-layer-shell but is deliberately not auto-detected: on a stacking
  compositor the widget behaves like a normal window and should keep doing so.
- Placement defaults to `bottom,right` with a 20px margin on the compositor-chosen
  output. Override with `HA_WIDGET_LAYER_SHELL_ANCHOR` (comma-joined edges),
  `HA_WIDGET_LAYER_SHELL_MARGIN` (one value or `top,right,bottom,left`; negative
  values are allowed and bleed past the anchored edge),
  `HA_WIDGET_LAYER_SHELL_OUTPUT` (connector name, e.g. `DP-1`), and
  `HA_WIDGET_LAYER_SHELL_LAYER` (`bottom` or `background`). An invalid override is
  logged and replaced with the default. In layer mode the widget's own saved screen
  position is not applied — anchor plus margin decide where the surface sits. The
  saved `config.windowSize` seeds the surface size, held to a 320x360 minimum that does
  not grow with "Text and control size" (a normal window's minimum does), so a small
  surface at 150% text is narrower than the 320 CSS pixels the layout is designed for.
  `HA_WIDGET_WINDOWTOLAYER` points
  at an alternative helper binary; without it the app uses the packaged
  `resources/helpers/windowtolayer` or the in-repo cargo build.
- An in-app restart cannot use `app.relaunch()`: the clone would inherit the child
  marker and a `WAYLAND_DISPLAY` naming the dying helper's socket. The restart path
  spawns a fresh helper instead, reconnected through the preserved upstream display.
  The helper socket name carries the spawning pid so a dev run beside the installed
  widget — or a restart racing the old helper's cleanup — cannot unlink the other's
  socket, and the helper refuses to displace a socket unless a probe proves it
  stale. The restarting side keeps the single-instance lock until the fresh helper
  has spawned successfully and releases it only then, so the replacement cannot
  lose the lock race against its not-yet-exited predecessor while a failed spawn
  still falls back to `app.relaunch()` with the guarantee intact.
- The child's inherited environment (child marker + `WAYLAND_DISPLAY` naming the
  helper's private socket) is restored to the parent's
  (`restoreLayerShellParentEnv`) as the first act of `app.whenReady()`: only the
  browser process holds the Wayland connection and it is established by then, while
  any process spawned later — `app.relaunch()` after a GPU crash,
  `autoUpdater.quitAndInstall()`, a terminal opened from the widget — must see the
  real compositor socket, not one that dies with this process, and must redetect
  the compositor instead of skipping the handoff.
- From an AppImage, the helper relaunches `$APPIMAGE` rather than
  `process.execPath`: the latter lives in the runtime's FUSE mount, which vanishes
  when the handing-off process exits. The relaunched AppImage runtime stays alive
  for the app's lifetime, so the helper's child-exit detection is unaffected. The
  helper binary itself is copied out of the mount into `<userData>/helpers` before
  spawning (`materializeLayerShellHelper`) for the same reason: a demand-paged ELF
  whose backing mount disappeared dies with SIGBUS on its next cold page fault.
  The copy is skipped when the materialized helper already matches the bundled one
  by size (mtime is meaningless there — `copyFileSync` stamps the copy time).
- The handoff exits the parent only after the helper is demonstrably ready: the
  helper preflights the upstream display (connects and scans the registry for
  `zwlr_layer_shell_v1`) before binding its socket and exits nonzero otherwise;
  once bound, listening, and past spawning its child it writes a `<socket>.ready`
  marker containing its own pid. The app synchronously waits
  (`waitForLayerShellHelperReady`) for that marker to carry the pid of the helper
  it actually spawned — a stale socket or marker from a previous run therefore
  cannot fake readiness — and checks liveness via `/proc/<pid>/stat` rather than
  `kill(pid, 0)`, because during the synchronous wait an exited helper is an
  unreaped zombie and signal 0 still succeeds on zombies. A stale
  `WAYLAND_DISPLAY`, a compositor without wlr-layer-shell, or a helper binary that
  cannot execute all degrade to the normal floating window with a logged warning
  (`layer-shell-helper.log`, rotated at ~1 MB) instead of a silent no-show.
- Smoke tests (`--smoke-test`) never hand off: they must measure the process they
  launched, not a grandchild. Dev caveat: under `npm run dev`, the handoff makes the
  ELECTRON task exit immediately, which takes the renderer watcher down with it
  (`concurrently -k`); use `HA_WIDGET_LINUX_LAYER_SHELL=0 npm run dev` for watch-mode
  work on a tiling compositor, or `npm run dev:once`.
- The popup hotkey works in layer mode through the helper's control socket
  (`<socket>.ctl`, see PATCHES.md item 7): a bottom-layer surface ignores every
  window-level raise (`setAlwaysOnTop`, `moveTop`, KWin scripting), so the
  presenter instead sends `raise` — the helper hops the layer surfaces to the
  `overlay` layer via `zwlr_layer_surface_v1.set_layer` — and sends `restore`
  when the elevation ends (hide, blur in toggle mode). Wired only when running
  as a layer-shell child (`src/layer-shell.cjs` `createLayerShellRaiser`); all
  other platforms keep the existing raise paths. Requires layer-shell protocol
  version >= 2 (Hyprland advertises 5). Caveat: in unpackaged dev runs the
  GlobalShortcuts portal rejects the registration ("An app id is required"), so
  the hotkey itself only binds in packaged builds; the raise mechanism can be
  exercised directly with `raise`/`restore` lines to the control socket.
- Dragging the widget works in layer mode, but it is the helper doing the
  moving, not the compositor: a compositor drag bind (Hyprland's Super+drag)
  only targets toplevels and passes straight through a layer surface to the
  window behind it. Instead, dragging the widget's own drag regions
  (`-webkit-app-region: drag`) makes Chromium send `xdg_toplevel.move`, which
  the helper intercepts and implements by following the pointer with
  `set_margin` updates (PATCHES.md item 9). The final position persists in
  `<userData>/layer-shell-position` (passed as `--position-file`, skipped
  while `HA_WIDGET_LAYER_SHELL_MARGIN`/`..._ANCHOR` override placement), and
  the tray's "Reset Position" deletes that file and restarts, returning to
  the default corner. Dragging cannot cross outputs — a layer surface is
  bound to one `wl_output` — which is what the tray menu below is for.
  On Hyprland the helper follows the compositor's absolute cursor position
  (`hyprctl cursorpos`) rather than pointer coordinates relative to the
  surface, so Hyprland's layer animations can stay enabled while dragging.
  Earlier releases disabled the `layers`/`layersIn` animation nodes for the
  whole session to stop an animated surface from destabilizing the drag;
  that changed other applications' panels and launchers, and was removed.
  `disableHyprlandLayerMoveAnimation` remains only as a no-op, and a
  regression test forbids the old `hyprctl` animation commands.
- Moving the widget to another monitor happens through the tray menu, not by
  dragging (a layer surface cannot leave its output). The tray's "Move to
  Monitor" submenu asks the helper for the session's monitors (`outputs`
  control command, PATCHES.md item 8), saves the chosen `wl_output` name as
  `config.layerShellOutputName` ('' = compositor decides, the default), and
  restarts through a fresh helper spawned with `--output-name`. The submenu
  only appears when the helper answers the query — an old helper degrades to
  no menu item. A saved name whose monitor was unplugged or renamed is
  handled helper-side: it warns and falls back to the compositor's choice
  rather than killing the connection. `HA_WIDGET_LAYER_SHELL_OUTPUT` still
  outranks the saved choice as a debugging knob.
- Desktop pin windows pass through the same helper and become bottom-layer surfaces.
  The helper identifies each surface by its stable title, so every pin keeps its own
  position. On Hyprland the first pin opens beside the widget, and later ones in the first
  free spot from the top-right corner, clear of where the other pins are now, when there is
  room; a new pin does not go back to where a pin of the same entity was once dragged. On Hyprland the position is kept per output and a pin can be dragged in edit mode.
  On Sway, niri and river there is no cursor or monitor query to drag or track outputs with:
  pins are placed from the position they were pinned at, on the display Electron reports as
  primary, and resizing works but moving does not. Resizing from a top or left handle keeps
  the opposite edge where it is by moving the surface's position, which is saved with the
  size, as the position of that output. The surface is resized from where it is drawn, which
  after a drag is not the x and y the pin was saved with. Any resize saves that position, a
  bottom or right handle included: a pin the app placed itself, to clear its neighbours, has no
  saved position, and would otherwise be placed afresh (possibly elsewhere) as soon as its size
  changed. If the size cannot be saved the pin goes back to its saved size and, with no saved
  position, to where it was drawn. Popup elevation targets the main widget only.
- Windows are transparent whatever the opacity on native Wayland and as layer surfaces. An
  opaque window there is given a larger surface and no shape, which showed as a square plate
  behind each rounded pin and moved the widget about 16px right and 10px down at 100%. The
  opacity is still drawn, by CSS, so Settings no longer asks for a restart when it crosses
  100%.
- If the helper binary is missing, or `HA_WIDGET_LINUX_LAYER_SHELL=0` is set, the app
  logs a warning and continues as a normal toplevel. Hyprland then tiles the resizable
  main window, and Omarchy's default window opacity applies to it. Rules matching the
  app id `com.github.robertg761.hadesktopwidget` can float it instead. For Hyprland 0.56
  Lua configuration, such as Omarchy 4's `~/.config/hypr/hyprland.lua`:

  ```lua
  hl.window_rule({
    match = { class = "^com\\.github\\.robertg761\\.hadesktopwidget$" },
    float = true,
    no_initial_focus = true,
    opacity = "1 1",
  })
  ```

  For Hyprland 0.53 or later with hyprlang configuration, such as Omarchy 3's
  `~/.config/hypr/hyprland.conf`:

  ```
  windowrule = float on, match:class ^(com\\.github\\.robertg761\\.hadesktopwidget)$
  windowrule = no_initial_focus on, match:class ^(com\\.github\\.robertg761\\.hadesktopwidget)$
  ```

  Omit `opacity` to keep Omarchy's default window transparency.
