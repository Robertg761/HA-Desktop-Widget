# HA Desktop Widget

A free, open-source Home Assistant desktop app and frosted-glass widget for Windows, macOS, and Linux. Control devices, view sensors, and pin entities to your desktop.

[![CI](https://github.com/Robertg761/HA-Desktop-Widget/actions/workflows/ci.yml/badge.svg)](https://github.com/Robertg761/HA-Desktop-Widget/actions/workflows/ci.yml)
[![Release](https://github.com/Robertg761/HA-Desktop-Widget/actions/workflows/release.yml/badge.svg)](https://github.com/Robertg761/HA-Desktop-Widget/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Downloads](https://img.shields.io/github/downloads/Robertg761/HA-Desktop-Widget/total?color=blue&label=downloads)](https://github.com/Robertg761/HA-Desktop-Widget/releases)
[![Commit Archive 2026](https://commitarchive.lol/badge/2026/Robertg761/HA-Desktop-Widget.svg)](https://commitarchive.lol/2026/Robertg761/HA-Desktop-Widget)

- Website: https://hadesktopwidget.com
- Download: https://hadesktopwidget.com/download
- Which Home Assistant desktop app? [Compare Windows, macOS and Linux apps](https://hadesktopwidget.com/home-assistant-desktop-apps), [tray apps](https://hadesktopwidget.com/home-assistant-tray-app), or [how to control Home Assistant from your computer](https://hadesktopwidget.com/guides/control-home-assistant-from-your-computer)
- By system: [Windows](https://hadesktopwidget.com/windows), [macOS](https://hadesktopwidget.com/mac), [Linux](https://hadesktopwidget.com/linux). Head to head: [HASS.Agent](https://hadesktopwidget.com/vs/hass-agent), [Prism Desktop](https://hadesktopwidget.com/vs/prism-desktop), [HA Desktop by RikoDEV](https://hadesktopwidget.com/vs/ha-desktop-rikodev), [Snapdash](https://hadesktopwidget.com/vs/snapdash)
- Guides and FAQ: [website guides](https://hadesktopwidget.com/guides) and [FAQ](https://hadesktopwidget.com/faq)

[![GitHub Sponsors](https://img.shields.io/badge/GitHub_Sponsors-Support_the_project-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/Robertg761)

<img src="images/Main_View.png?v=20261015" alt="Main view" width="280"> <img src="images/Edit_View.png?v=20261004" alt="Edit view" width="280"> <img src="images/Light_Adjust.png?v=20261015" alt="Light adjust" width="280">

## Quick Start

### Download & Install

The app runs on Windows 10 and 11 (x64 and, from version 4.2.2, Windows on Arm), macOS 13 Ventura or later (Intel and Apple Silicon), and Linux desktops on x64 or, from version 4.2.2, 64-bit ARM (arm64).

1. Go to the [download page](https://hadesktopwidget.com/download), which picks the build for your computer and lists every other one. Each file is also on the [Releases](https://github.com/Robertg761/HA-Desktop-Widget/releases) page, where, from version 4.2.2, a release's notes start with a table of which file is for which computer.
2. Windows: run the `.exe` installer or portable build. macOS: open the universal `.dmg` or `.zip` (older releases may be Apple Silicon-only). Linux: use the `.AppImage`, or install the `.deb` package (Debian, Ubuntu) or the `.rpm` package (Fedora, openSUSE; from version 4.2.2).
3. Open the app and follow its setup to connect Home Assistant (see [First-Time Setup](#first-time-setup)).

For Homebrew, Scoop, Flatpak or Nix, see [installing from a stable release](docs/package-managers.md). The guide covers local installation and how to generate recipes from signed checksums.

> **Windows blocks the download or the first run:** The app is not code-signed yet, so Windows is
> wary of it. In Edge, if a download is marked "isn't commonly downloaded", open the **…** (More
> actions) menu beside it and choose **Keep**, then **Show more** and **Keep anyway**. On the first
> run SmartScreen may say "Windows protected your PC": click **More info**, then **Run anyway**.
> Where **Smart App Control** is on (some Windows 11 PCs) there is no such button: it blocks an
> unsigned app it does not know, and the widget runs only once Smart App Control is turned off under
> **Windows Security > App & browser control**, which Windows may not let you turn back on without
> resetting the PC. Do any of this only for a copy from the download page or this project's GitHub
> Releases page.

> **macOS Gatekeeper notice:** Current macOS artifacts are universal, but they are temporarily not
> Apple Developer-ID signed or notarized, so macOS blocks the first launch. For a copy downloaded
> from the download page or this project's official GitHub Releases page: on **macOS 15 or later**
> the warning reads "Apple could not verify “HA Desktop Widget” is free of malware that may harm
> your Mac or compromise your privacy." Choose **Done**, then open **System Settings > Privacy &
> Security**, scroll down, choose **Open Anyway** and confirm with your password or Touch ID. On
> **macOS 13 or 14**, Control-click the app and choose **Open**. The package's ad-hoc integrity
> signature is not a substitute for Developer-ID signing. Do not bypass Gatekeeper for copies
> obtained elsewhere.

> **Check your download:** Each release from 4.2.1 on has a `SHA256SUMS` file, which lists the
> SHA-256 hash of every file in it. Work out the hash of the file you downloaded and compare it
> with its line there: `sha256sum <file>` on Linux, `shasum -a 256 <file>` on macOS, and
> `Get-FileHash <file>` in PowerShell on Windows. PowerShell prints capital letters where the list
> has small ones, which makes no difference.

On a Mac the app belongs in **Applications**. Opened from anywhere else (the disk image, Downloads, the Desktop), it offers to move itself there before it starts, and reopens from Applications when you agree. If Applications already has a copy, it asks before replacing it. Choose **Don't Move**, or cancel along the way, and it starts where it is and does not ask again; you can still drag it into Applications yourself. Left on the disk image, it is gone after a restart or once the image is ejected, and **Start at login** cannot find it.

> **Linux keyring:** The widget remembers your Home Assistant sign-in and sync passphrase in the
> system keyring (a Secret Service such as GNOME Keyring or KWallet). Minimal desktops (i3, Sway,
> XFCE) may not run one, and then nothing is remembered after you quit. Install and start
> `gnome-keyring`, or another Secret Service, and restart the widget. The `.deb` recommends
> `gnome-keyring`, and the `.rpm` and the Arch package name it without installing it. If you
> would rather not run one, first-run setup and **Settings → General** offer **Stay signed in
> without a keyring**. It is off until you accept its warning: the sign-in is then saved without
> encryption, in a file that only your user account can open but any program you run can read
> (see [SECURITY.md](SECURITY.md)).

> **AppImage on Ubuntu 23.10 and later:** These releases block the sandbox Chromium uses. The
> AppImage still opens, because its start script then adds `--no-sandbox`, but it runs with that
> protection off. Install the `.deb` to keep it on. See
> [Running the AppImage on systems that block the Chromium sandbox](docs/linux-appimage.md).

> **AppImage and FUSE:** The AppImage no longer needs `libfuse2`, which current Ubuntu does not
> install. Version 4.2.1 and earlier need it (`sudo apt install libfuse2t64` on Ubuntu 24.04). See
> [What the AppImage needs to start](docs/linux-appimage.md#what-the-appimage-needs-to-start).

> **Linux on ARM:** From version 4.2.2 each release has a second set of Linux files, for
> computers with a 64-bit ARM processor (`uname -m` prints `aarch64`): the AppImage and the `.deb`
> with `arm64` in their names, and the `.rpm` with `aarch64`. The files with `x86_64` or `amd64`
> are for Intel and AMD processors and do not start on ARM. Everything said here about a Linux
> file holds for its ARM twin, and the arm64 AppImage updates itself to the arm64 build of each
> new version.

> **Windows on Arm:** From version 4.2.2 each release has an installer for PCs with an ARM
> processor (Snapdragon and the like): the `Setup.exe` with `arm64` in its name. It installs a
> widget built for that processor, which updates itself to the arm64 build of each new version.
> On Windows 11 on Arm the `x64` installer and the portable build run too, through Windows'
> emulation, and an install made with the x64 installer keeps updating to x64 builds; run the
> arm64 installer over it to switch. The arm64 installer is for ARM PCs only and says so if it is
> run on an Intel or AMD one.

> **Linux packages:** Install the `.deb` with `sudo apt install ./<file>.deb`, and the `.rpm` with
> `sudo dnf install ./<file>.rpm` on Fedora or
> `sudo zypper install --allow-unsigned-rpm ./<file>.rpm` on openSUSE. The `.rpm` is not signed;
> each release's signed `SHA256SUMS` lists it. Both install a package named
> `home-assistant-widget` and a command of the same name. To remove it, run
> `sudo apt remove home-assistant-widget`, `sudo dnf remove home-assistant-widget` or
> `sudo zypper remove home-assistant-widget`. Your settings stay in
> `~/.config/home-assistant-widget`. A package does not update itself: the widget tells you when
> a new version is out, and you install the new file over the old one the same way.

### First-Time Setup

Setup searches the local network when you reach the address step. To search again any time,
open **Settings > General** and choose **Scan local network** beside **Home Assistant**. Pick a
result to fill the URL field, then choose **Connect with Home Assistant**. On macOS 15 or later,
if nothing appears, check that HA Desktop Widget has access under **System Settings > Privacy &
Security > Local Network** and choose **Scan again**.

1. **Get your Home Assistant URL**: Use the address you normally open in your browser, such as `http://homeassistant.local:8123`, `http://192.168.1.10:8123` or `https://your-ha-domain.com`. Home Assistant OS installed since 2026.8 answers without the `:8123`. If the port you type finds nothing, the app tries Home Assistant's other usual port (8123 or none) by itself, and a Nabu Casa address (`*.ui.nabu.casa`) gets `https://` when you leave the scheme out
2. **Connect the widget**: Enter that URL and click **Connect**. The app opens Home Assistant in
   your system browser so you can sign in and approve it; your Home Assistant password never enters
   the desktop app.
3. **Return to the widget**: Authorization finishes through a temporary loopback callback on this
   computer and live updates start automatically. If you change your mind, **Cancel** next to the
   connect button stops waiting and closes the loopback callback.
4. **Add your favorite entities to Quick Access** by choosing a room or selecting **Add devices** (the grid with a plus).

If the browser cannot be used, a long-lived access token works too: the authorize step of setup
links to the page of your Home Assistant where one is created (`/profile/security`), and it is
entered under **Settings > General > Access token**. Browser authorization is recommended where it
works.

### Switch between homes

In **Settings > General > Servers**, enter a new name and choose **Add server**. The widget
restarts into setup. Scan your network or enter the address, then sign in through your browser
or use an access token. Each server keeps its own sign-in, pages, alerts, pins and settings.
Use the fallback URL for another address of the same Home Assistant instance.

Switch from the header, the tray’s **Servers** menu, or Command Search (Ctrl+K or Cmd+K).
Switching restarts the widget, so save any open edits first. To rename or remove a server,
select it in **Settings > General > Servers**. Switch away from a server before removing it.
Removal deletes its local sign-in and configuration and leaves Home Assistant itself unchanged.

## Features

### Smart Home Control

- **Real-time Updates**: WebSocket connection for instant entity state changes
- **Quick Access Dashboard**: Customizable grid of your most-used entities
- **Duplicate Pages**: In reorganize mode, use Duplicate page beside the active page name. The copy opens beside the original with the same tile order and its own copies of comparison charts. Device names and tile preferences remain shared for the same Home Assistant entity.
- **Entity Management**: Add, remove, rename, and reorder entities with drag-and-drop
- **Pinned Strips** — Right-click a Quick Access tile, choose **Create desktop strip with**, then choose a second tile on that page. Use **Add to desktop strip** on other tiles to add up to eight in total. Right-click a strip tile to move it earlier or later, open controls, remove it, switch between horizontal and vertical, or unpin the strip. A strip needs at least two tiles. It stays on top where the desktop allows it. Drag it in Reorganize mode or hide it with **Hide Desktop Pins** in the tray. The layout stays on this computer.
- **Desktop Pins**: Pin selected Quick Access entities as movable, resizable desktop tiles. Your first pin opens beside the widget; later ones collect from the top-right corner of its screen, and each new pin is ringed for a few seconds so you can find it. Where the desktop places windows itself (GNOME and KDE on Wayland, and the desktop-layer widget on Sway, niri and river) the pin opens where the desktop puts it. In reorganize mode, a pin dropped within 12 px of another pin's edge snaps into line with it, and the arrow keys move a selected pin 1 px at a time (10 px with Shift) without snapping. **Settings → Appearance** has **Desktop pin names** (Left, Center, or Right) and **Snap desktop pins into line**
- **Camera pins** open live above other windows where the desktop allows it. Drag a corner to resize, or hover or focus the pin to reconnect, toggle available audio or expand into the widget’s camera viewer. Pins start muted and pause when hidden or minimized. A saved snapshot interval or explicit static icon choice in Tile settings overrides live playback. Resetting the tile restores the live pin default.
- **Custom Names & Icons**: Rename entities and override entity icons without changing Home Assistant
- **Tile Options**: Adjust selected Quick Access readout sizing for dense or prominent tiles
- **Interactive Controls**: Toggle lights, switches, scenes, and more with a single click

### Modern Interface

- **Frosted-glass Design**: One pane of frosted glass with clear, separate tiles; a solid panel where the system cannot blur
- **Responsive Layout**: Auto-sizing tiles that adapt to content
- **Themes**: Auto, Dark or Light (Auto follows the system)
- **Color Personalization**: Built-in and custom accent/background colors with live preview, and adjustable window opacity
- **Weather Effects**: Optional subtle rain, snow, clouds, sun, and storm animations when frosted glass is enabled
- **Seasonal Themes**: Halloween, Christmas, New Year, Lunar New Year, Valentine's Day, St. Patrick's Day, Easter, and Thanksgiving decorate the window and bring their own colors. **Settings → Appearance → Seasonal themes** switches each holiday on or off and can show any holiday now. They start off when the system asks for reduced motion or high contrast is on. A holiday waits while the setup screens are open and until a page has its first tile, so a new install looks the way the app normally does
- **Smooth Animations**: Fluid drag-and-drop and hover effects
- **Toast Notifications**: Real-time feedback for all actions

<img src="images/Rain_Effect.png?v=20261004" alt="Rain effect" width="280"> <img src="images/Snow_Effect.png?v=20261004" alt="Snow effect" width="280">

### Entity Support

- **Lights**: Toggle on/off, brightness control, and desktop-pin brightness presets
- **Switches, Fans & Input Booleans**: Simple on/off controls, with fan speed controls where available
- **Covers & Locks**: Open/close and lock/unlock controls. A tile click asks before it unlocks a lock
- **Valves, Humidifiers & Sirens**: Toggle from their tiles and hotkeys
- **Vacuums**: Controls limited to the actions each vacuum supports
- **Number & Select Helpers**: Dialogs with the helper's current bounds or options
- **Alarm Panels**: Arm and disarm from [command search](#command-search), with a code prompt when Home Assistant requires one
- **To-do Lists & Calendars**: Open a list's tasks or a calendar's events from the tile
- **Sensors & Binary Sensors**: Real-time value display with units and state-aware icons
- **Timers**: Live countdown displays for active timers
- **Cameras**: Optional live or snapshot previews on the tile, and a larger viewer with a live feed and snapshot fallback
- **Climate**: Temperature display and control
- **Media Players**: Play/pause, previous/next, artwork, seek bar, and 10-second rewind/fast-forward where supported
- **Scenes, Scripts & Buttons**: One-click scene activation, script running, and button/input-button pressing
- **Automations**: Trigger, toggle, enable, or disable from configured hotkeys

### Advanced Features

- **Updates**: In-app updates on the Windows installer and Linux AppImage, and a notice for each new version on the other builds (see [System Integration](#system-integration))
- **System Tray**: Hide to tray with quick access menu
- **Tray Entity Icons**: Show any entity's live value (battery %, temperature, ON/OFF, timer countdown, …) as its own icon in the system tray, CPU-Z style (see [Live tray values](#live-tray-values))
- **Tray Quick Access**: Switch favorite lights, switches and fans, run scenes and scripts, and play or pause players from a **Quick Access** submenu in the tray menu, without opening the widget. Locks, alarm panels, covers, valves and sirens are left out, as the menu cannot ask before acting
- **Start at Login**: Optional OS login startup control
- **Configuration**: Native Home Assistant browser authorization; a long-lived access token remains available where the browser cannot be used
- **Cross-Platform**: Windows on x64 and Arm, universal macOS (Intel and Apple Silicon), and Linux on x64 and 64-bit ARM, with transparency effects where available
- **Line icons**: Entities are drawn with crisp line icons that take the accent color when on; your own emoji and Home Assistant icons still win
- **Localization**: English, German, Spanish, French, Arabic, Hindi, and Chinese, with an Auto/system language mode and downloadable offline language packs
- **Hotkeys**: Global entity hotkeys and popup hotkey to bring the window to front
- **Alerts**: Desktop notifications for entity state changes, or a pop-up card with a live camera and buttons such as Unlock
- **Primary Cards**: Configure the top two cards (weather/time or any entity)
- **Comparison Graphs**: Plot several entities on one 24-hour chart to compare them at a glance (e.g. every room temperature against the outside temperature)
- **Per-Tile Charts**: Give each numeric sensor tile a line chart, a gauge with an automatic or custom range, or no chart at all
- **Media Tile**: Choose a primary media player or hide the tile
- **Profile Sync (Opt-in)**: Keep Quick Access, appearance, alerts, and weather and media choices the same on every computer through a folder you already sync (see [Profile sync](#profile-sync))

## How to Use

### Choosing a display

Drag the widget by its title bar. With Settings open, drag the bar beside the dotted grip at the
top. **Settings > General > Window & behavior > Always on top** takes effect as you switch it.
**Save and close** keeps the change even before you connect to Home Assistant. **Cancel** restores
the saved setting. On a Mac, turning it off keeps the widget on its own desktop when you switch
apps. The popup hotkey can still bring it over a full-screen app when you ask.

On Windows, macOS, and Linux X11, choose the widget's display in **Settings > General > Window & behavior > Display**, or use **Move to Monitor** in the tray menu. The choice stays on this computer. If the display disconnects, the widget moves to an available display and returns when the selected one reconnects. Dragging onto another connected display updates the selection. **Automatic** remembers the last window position without choosing a preferred display. Individual desktop pins keep their own positions. Linux desktop-layer mode continues to use its tray monitor menu.

**Dock to screen edge** in the same settings reserves the left or right edge for the widget on Windows and on Wayland desktops running the layer-shell helper. Maximized apps use the remaining space. Resize the floating widget first to choose its width. Choose **Off** to move or resize it again. Hiding to the tray releases the space. On Wayland, restart when prompted to apply the change. Docking stays on this computer.

### Quick Access Management

- **Start with a useful dashboard**: After browser authorization the page starter opens by itself: make your first page there, or choose **Skip for now**. It opens the same way when you sign in with an access token and close Settings. The same dialog opens from **Add page** on an empty Quick Access dashboard, whose one page is named **Home** until you name it. What it opens on follows your home. With about a dozen things to control or fewer, all of them are selected for one page. In a bigger home with at least half of it in rooms in Home Assistant, the rooms are listed with how much each has to control: select one to choose its entities, or several to get a page for each, named after its room. With no rooms, or only a few things in them, up to eight are selected for you: mostly lights and switches, what is on or was used lately first, spread through the home, with one media player at the end. Under each entity's name the list shows its room and what kind of entity it is, with its entity id in place of the kind when another entity has the same name; the search finds entities by room and kind as well as by name. Review the preview, search and adjust the entities, name the page, and choose **Add page**. **Quick picks** are the rooms of your home with the most to control: one click names the page after the room and lists that room's entities. Beside a list of rooms to select there are none, since every room is already there. Beside other pages, an empty page offers **Fill this page** instead and keeps its name. Either way, pages that already hold entities are never replaced. If room registry access is unavailable, choose directly from your entities; the list shows the first 100 matches, so type to narrow it. The picker waits for the connection to finish starting; use **Retry** if it cannot connect.
- **What to try next**: Under a new install's first page, a card names what else the widget does: right-click a tile to pin it to your desktop, press Ctrl+K (Cmd+K on a Mac) to search, the **Right now** page, and where the widget goes when you close its window. One click sets `Ctrl+Shift+Space` as the popup hotkey, which on Windows and macOS shows the widget for as long as you hold it; on a Mac that has not allowed it yet, the card says first that macOS will ask you to allow HA Desktop Widget under Accessibility. A hotkey you set in Settings instead is named on the card once Settings closes. **Start with my computer** and **Count this install (anonymous, once a day)** are both off until you turn them on. **Got it** puts the card away for good, on this computer.
- **Build a page from a room**: Choose **Add page** beside the page tabs (after the **Quick Access** heading while there is one page and no tabs), in or out of reorganize mode. While your one page is still empty it opens the starter above, which fills that page. Rooms load automatically when connected; use **Load rooms** or **Retry** if needed. Select a Home Assistant area or one of the **Quick picks**, choose its entities, review the preview, and save. Quick picks are your home's rooms once they have loaded; before that, and in a home with no rooms, they are likely names that only name the page. Entity area overrides take precedence over device areas; hidden and disabled registry entries are omitted. Registry access requires permission from Home Assistant.
- **Undo and restore**: The undo arrow reverses the latest dashboard edit, one edit at a time. **Settings > Advanced > Restore dashboard** lists up to 20 local restore points, retained across restarts and separated by Home Assistant server. Edits less than 30 seconds apart share one restore point, so a run of small changes does not push older layouts out of the list. The layout from before them is kept when the first edit is saved, and the layout they leave once the dashboard has been idle for 30 seconds or the app closes. The dialog leaves out a restore point that matches the layout already on screen, since restoring it would change nothing. Restoring a saved layout, an undo, or a profile applied from Home Assistant always keeps the layout it replaced as a restore point. These backups contain dashboard data, including names, icons, tile options, and comparison graphs, but exclude authorization, desktop pins, hotkeys, and connection settings. They depend on local browser storage being available.
- **Automatic page switching** in **Settings → Dashboard** lets you show a page on a local schedule or while an entity has a particular state. For example, put a rule for a TV that is `playing` above your evening schedule to show media controls during a movie. The first matching rule wins. If none match, the current page stays open. You can choose **Right now** when enabled. Overnight schedules follow the day they start, so Friday from 22:00 to 06:00 includes Saturday morning. Choosing a page pauses switching for five minutes. Switching also waits while you reorganize pages or have a dialog open.
- **Add devices** opens **Manage Quick Access**, where you can search for entities to add to the current page. In a narrow window, look for the grid with a plus. The page with a plus opens **Add page**.
- **Reorder** tiles with **Edit** (the pencil). Drag a tile or select it and then select its destination. With the keyboard, focus a tile's **Move** button and press Enter or Space to pick it up. Use the arrow keys to choose a position, then press Enter or Space to drop it or Escape to cancel. To move directly from any of the tile's buttons, hold Alt (Option on a Mac) and press an arrow key. Choose **Done** (the check mark) or press Escape with no tile selected to finish.
- **Rename**: In reorganize mode, click the edit icon to set custom display names, or right-click a tile and choose **Edit Tile Settings...**
- **Tile colors**: In a tile's settings, pick a **Tile color** from the accent presets, your own custom colors, or any color from the picker. The tile's icon, its controls and its glow when it is on take that color, with the same contrast the accent gets; **Accent** puts it back. High contrast keeps its own colors
- **Right-click a tile**: The menu opens its settings and Reorganize mode (or finishes it), as well as hotkeys, Pin to Desktop and Show in Tray
- **Camera Previews**: Edit a camera tile to choose an HLS live feed or a 30-second, 10-second, or 5-second snapshot cadence; previews pause while the app or tile is hidden, clicking expands the current feed without restarting it, and the expanded live view includes a Reconnect action for stale sessions
- **Remove**: In reorganize mode, click the remove button to remove entities
- **Pin to Desktop**: In reorganize mode or the tile context menu, pin supported Quick Access entities as standalone desktop tiles
- **Show in Tray**: From the tile context menu or the pencil settings, put an entity's value in the system tray as its own icon (Windows and Linux draw a compact value icon; macOS shows the value as menu-bar text)
- **Chart Type**: In a numeric sensor tile's pencil settings, pick a line chart, a gauge, or no chart. Gauge ranges come from the sensor's unit, `min`/`max` attributes, device class, or recent history, and can be overridden

### Comparison Graphs

- **Create** a graph by choosing **Add devices**, then **Add comparison graph**
- **Pick entities**: Add up to 7 numeric sensors. Weather and climate entities can be graphed too — a weather entity contributes the **outside temperature** (search "outside" to find it, even though it is usually named after the integration, e.g. "Forecast Home")
- **Read it**: Series share one time axis and one value scale, so the curves are directly comparable. Hover anywhere to get a crosshair and a readout of every series at that moment
- **Units**: Entities sharing a unit share a scale. Adding a different unit (e.g. humidity next to temperature) warns and scales it separately
- **Width**: Choose 2, 3 or 4 tiles wide in the graph's editor
- **Edit / remove**: In reorganize mode, click the edit icon on the graph tile (or the remove button)

### Command search

Press **Ctrl+K** or **Cmd+K**, or the search button in the header, to search entities and actions. Choose an explicit action to turn supported lights, switches, fans, or input booleans on or off, run a scene or script, or switch pages. An entity result opens its controls when it has any. A result with none, for an entity that has an action of its own in the list (a switch, an input boolean, a scene), only says what it is now and changes nothing, so a stray Enter never switches it; a button, an automation or a timer, which has no action there, still runs its own. Successful commands appear first when opening an empty search during the current session. Unavailable entities do not offer actions, and failed commands show an error.

### Alert conditions

In **Settings > Alerts**, configure a state change, exact state, or numeric threshold. Optional duration and cooldown fields use seconds. A duration requires the condition to remain true continuously while the app observes it; disconnecting cancels pending alerts, except the wait before an unavailable notification, which starts over when the app reconnects and the entity is still offline. Quiet hours use the computer's local time and can cross midnight. Matching updates do not repeat an alert until the condition clears and is reached again. An alert during its quiet hours is not shown but waits in the bell's **Alerts** tab, marked **During quiet hours**, and when quiet hours end one notification sums them up and says which are still true ("Garage door is still Open"); click it to see them. If the computer was asleep or the app closed then, the summary comes when the app next runs, until that alert's quiet hours start again. Pop-up cards are not opened for alerts held by quiet hours. Alerts held back by a cooldown are not delivered later. The app must be running and connected.

A state change alert also tells you when the entity goes unavailable or unknown, but only if it stays that way for 30 seconds, and at most once every 15 minutes per entity, so a flapping device does not flood you. An outage that begins inside those 15 minutes is not reported later, even if it lasts. Saving the rule starts a pending wait over, but does not reset the 15 minutes. The rule's own duration, cooldown and quiet hours apply as well. Coming back is not announced unless the entity returns as something other than it was before the outage. Turn off **Notify when unavailable or unknown** on the rule to skip these. To be told about every outage, use an exact-state alert for `unavailable` or `unknown`, which follows only its own duration and cooldown.

### Pop-up cards

Turn on **Show a pop-up card** on an alert to get a small card instead of a system notification. It works with every kind of alert (a state change, an exact state or a numeric threshold, with or without a duration) and every kind of entity, and follows quiet hours and cooldowns like a notification. The card names the entity and what happened, can show a camera live, and offers up to two buttons. On Hyprland, Sway, niri and River, where the widget runs as a layer-shell surface, a card cannot be raised above other windows, so the alert comes as a system notification instead.

The dialog suggests a start: a camera at the same place (`camera.front_door` for `binary_sensor.front_door_ding`), or the only camera in the home for a doorbell or motion sensor; the entity's own button; what is at the same place (the front door's lock for its doorbell, the garage light for the garage door); and the home's water valve for a leak sensor. Change any of them.

A button acts on its entity as it is when the card opens:

- Locks **Unlock** or **Lock**; alarm panels **Disarm** or **Arm** (away).
- Lights, switches, fans, sirens, humidifiers, remotes, automations, thermostats and water heaters **Turn on** or **Turn off**.
- Covers (garage doors, gates, blinds) and water valves **Open** or **Close**.
- Vacuums and lawn mowers **Start** or **Return**; timers **Start**, **Resume** or **Cancel**.
- Media players **Pause**, **Play** or **Turn off**; buttons, scenes and scripts **Press**, **Activate** or **Run**.

A lock or alarm panel that needs a code gets no button, and neither does an entity that is offline or says it cannot do that (a thermostat that cannot be turned off). A camera that is offline is left off the card. Cards appear above other windows in the bottom-right corner of the screen with the mouse pointer, at most three at a time (fewer on a short screen, where the oldest make room), and fade after 15 seconds to 2 minutes, or stay until closed. The same alert again updates its card rather than adding one. When a screen is unplugged or the taskbar moves, the cards move to the screen in use. Cards take the widget's look: its theme, accent and background colours, window opacity and frosted glass (drawn on Linux; on Windows and macOS a card is see-through as a desktop pin is), and an entity's tile colour, which the card's icon wears for the alerting entity and each button for its own. Pointing at a card holds it. Click the camera to open the full viewer, or the title to open the widget. On Wayland the desktop decides where a card goes.

### Sensor history

Click a numeric sensor tile to open its larger chart. Select **1 hour**, **6 hours**, **24 hours**, **7 days**, **30 days**, or **90 days** and use **Refresh** to fetch new readings. The history average weights each reading by the time it held and excludes periods marked unknown or unavailable. Long-term statistics use the average of the recorded period means. History availability depends on Home Assistant's recorder and retention settings; an empty period and a failed request have separate messages.

### Connection diagnostics

Open **Settings > General > Connection diagnostics** to inspect connection attempts, the last successful connection, the last received state update, and a generic issue code. **Copy report** copies an allowlisted report without server URLs, credentials, entity names, readings, or raw error messages. These counters cover the current app session.

### Entity Interactions

- **Lights**: Click to toggle, long-press for brightness slider
- **Fans**: Click to toggle, long-press for speed controls
- **Covers**: Click to open/close, long-press for open/stop/close controls
- **Climate**: Long-press for target temperature and mode controls
- **Media Players**: Use the media tile controls or long-press a media player for details and seek controls
- **Cameras**: Click to open the camera viewer (snapshot, with a Live button). A tile that already shows a preview grows that feed into the larger view instead
- **Sensors**: Display real-time values with automatic unit formatting
- **Timers**: Show live countdown when active
- **Scenes, Scripts & Buttons**: Click to activate, run, or press instantly

Light, climate, fan, cover, and media tiles include a **Controls** button (the sliders icon in the tile corner) to open their detailed controls.

On supported Quick Access tiles, hold Shift and scroll to adjust brightness, fan speed,
cover position, target temperature, or volume. Ordinary scrolling moves the dashboard.

Use Tab to focus a primary card or the Quick Access grid. Arrow keys move between Quick Access
tiles; Enter or Space activates the focused device. Shift+Enter opens its available detail controls.
With several pages, Tab reaches the page tabs once: Left and Right (or Home and End) move along them
and switch page. The tabs scroll to keep the active page in view, and the mouse wheel scrolls them.
Heat/cool thermostats provide separate heating and cooling targets, and on/off-only lights show
power controls without a brightness slider.

### Live tray values

Right-click a Quick Access tile and choose **Show in Tray**, or enable **Show in system tray**
under **Edit tile settings**. Each selected entity gets its own tray icon or macOS menu-bar value.
Hover for its name and full value; use its menu to show the widget or remove the icon.

Tile settings also provides an optional short name. On macOS it appears before the value in the
menu bar, with units and decimal precision retained. On Windows and Linux it appears in tooltips
and menus; an optional icon color helps distinguish multiple readings at a glance.

An offline connection displays `--` in bitmap trays or a translated **Offline** label on macOS.
Values return after a fresh Home Assistant snapshot. An unavailable entity uses `!`, and an
unknown state uses `?`, with the full explanation in the tooltip. Warning colors take precedence
over custom icon colors. A renderer failure or reload clears the last value to a placeholder.

Active timers refresh each second even when the widget is hidden. The dashboard retains its
normal background behavior, including pausing hidden camera previews. On Windows and Linux,
activating a tray value toggles the widget; on macOS, clicking opens its menu.

### System Integration

- **Hide to Tray**: The minimize button, the title-bar X, Ctrl+W (Cmd+W on macOS) and Alt+F4 all hide the widget to the system tray, and it keeps running. The first time, on Windows and macOS, a notification says so and where the icon is (the notification area, or the menu bar); opening the app again also brings the widget back. Choose **Quit** from the tray menu (or the app menu on macOS) to exit
- **Hide on Focus Loss**: Enable “Hide to tray when focus is lost” (“Hide to menu bar when focus is lost” on macOS) under General → Window & behavior to dismiss the widget when switching apps. This is off by default. Reopen it from the tray or with the popup hotkey. Desktop pins and Linux desktop-layer mode stay visible.
- **Updates**: Windows installer and Linux AppImage builds download and install updates themselves. Portable, macOS, Linux deb and rpm, and Arch package builds are told once per new version and open the GitHub Releases download. The app checks 30 seconds after it starts and then every six hours, and **What's new** under the update buttons opens the release notes of the running version. Turn on **Receive beta updates** under Settings → Advanced to be offered prerelease builds
- **Start at Login**: Enable or disable startup from Settings > General
- **[External automation](docs/external-automation.md)**: Open Command Search, switch pages or control devices with `hadw://` links and command-line flags.
- **Start Hidden**: Add `--hide` to the launch command to start with the widget hidden in the tray. The [Omarchy guide](docs/omarchy.md) lists the related `--toggle` and `--show` actions
- **Settings**: Access via the Settings button or right-click the tray icon

## Settings

<img src="images/Settings_Appearance.png?v=20261015" alt="Appearance settings" width="320">

Settings are organized into six pages on the left: **General** (Home Assistant connection, window behavior such as always on top and start at login, language packs), **Appearance** (light or dark theme, colors, window effects, readability), **Dashboard** (primary cards, date and time formats, weather source, media tile, custom entity icons), **Hotkeys**, **Alerts**, and **Advanced** (updates, [profile sync](#profile-sync), settings files, logs, diagnostics).

Use **Search settings** at the top of Settings to find an option by its name or help text. Choose a result to open its page and any collapsed section. Press Escape in the search field to clear the search.

In **Appearance → Colors → Palettes**, choose a swatch to preview a palette. **Copy theme code** shares the current mode, accent, background tint, opacity and frosted glass setting. To try someone else’s theme, copy their entire `hadw-theme:v1:` code and select **Paste theme code**. Save to keep the preview or cancel to restore your previous settings. High contrast keeps its own colors while enabled.

In **Appearance → Readability**, choose **Text and control size** (100%, 115%, 130%, or 150%) to enlarge the interface, dialogs, and desktop pins. Enable **High contrast with opaque panels** for a dark, solid background and brighter text and borders. These preferences save immediately. Desktop pins grow with it, so a pin keeps showing all of its controls.

### Settings Highlights

- **Window Effects**: Adjust opacity, toggle frosted glass, and enable subtle weather effects. On Windows, frosted glass needs Windows 11 version 22H2 or later; Windows 10 and older Windows 11 builds draw the solid panel instead
- **Custom Entity Icons**: Search or paste emoji/glyph overrides for entity icons
- **Hotkeys**: Configure global entity hotkeys, action-specific shortcuts, and a popup hotkey (hold/toggle on macOS and Windows; press/toggle on Linux)

  On macOS the popup hotkey needs **System Settings > Privacy & Security > Accessibility** access. The widget asks when you set the hotkey and says so if it is still missing. macOS may ask again after an update; if the popup hotkey stops working, switch the widget on in that list and set the hotkey once more.

- **Alerts**: Enable desktop notifications for entity state changes or target states, and choose whether Home Assistant's own notifications (new devices, repairs, updates) also reach the desktop; they always appear in the bell

### Export and import settings

Open **Settings → Advanced → Settings files** to export your saved pages, appearance, alerts, weather and media choices to a JSON file. Connection details and credentials, desktop pins, hotkeys, tray preferences, text size, Omarchy theme following, startup, updates, and profile sync settings stay on each computer.

Import shows the sections that will change, page names, and how many referenced devices are missing from the current Home Assistant connection. Confirming applies the file immediately and replaces unsaved Settings edits. Imported entity IDs still refer to the original Home Assistant devices; importing does not create devices or automations.

The widget saves a backup before applying an import. Restore it under **Advanced → Settings files → Backups**, even with profile sync disabled. Imports and restores follow your existing sync scope when sync is enabled. Settings files use a versioned format and have a 1 MB limit.

### Profile sync

Profile sync keeps your widget set up the same way on every computer. It writes one file,
`ha-widget-profile-sync.json`, into a folder that Dropbox, OneDrive, iCloud Drive, Google Drive,
Syncthing, or any similar app already keeps in sync. Folder sync needs no server and no account.

You can also choose **HA Desktop Widget Cloud** as the sync app, which is **Cloud Sync**: sign
in with Google or GitHub on each computer instead of choosing a folder. It is a paid service:
new accounts can save settings free for 14 days, and the subscription is USD 24 a year, billed
from the day you subscribe. Once the trial ends or a subscription lapses, changes from your
other computers still download, and this computer's changes wait until you subscribe. Everything
below about scope, merging, backups and encryption works the same way. With encryption on, the
service cannot read your synced settings. Running the service yourself is covered in
[docs/cloud-sync-setup.md](docs/cloud-sync-setup.md).

**Set up the first computer**

1. Open **Settings → Advanced → Profile syncing** and turn on **Profile sync**.
2. Pick your **Sync app**, then **Choose folder...** and select a folder inside it.
3. Optionally turn on **Encrypt synced profile with passphrase** and enter a passphrase of at
   least 8 characters.
4. Choose **Save and close**. The sync file is created.

**Add another computer**

Do the same with the same folder (and the same passphrase if you encrypt). If both computers
already have different settings, Settings lists which ones differ and asks which to keep:
**This computer (upload)** or **Sync file (download)**. The side you replace is backed up.

**What syncs**

Each computer chooses its own **Sync scope**. Changing it on one computer never changes another.

| Section                 | Contains                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Quick Access and layout | Favorites, pages, page rules, tile options, custom names and icons, primary cards, comparison graphs, tray values                   |
| Appearance              | Theme, colors, density, language, date and time formats, weather effects, opacity, frosted glass, always on top, hide on focus loss |
| Alerts                  | Entity alert notifications                                                                                                          |
| Weather and media       | Weather source and primary media player                                                                                             |

These always stay on each computer: the Home Assistant connection and credentials, desktop pins,
hotkeys and the popup hotkey, the open Quick Access page, text and control size, Omarchy theme
following, window position and size, startup, updates, and diagnostics settings.

**How changes are merged**

Sync runs shortly after you change a setting, on the interval you choose (1 minute to 1 hour),
when the widget regains focus, after the computer wakes, and when you choose **Sync now**.

Each section is compared with how it looked the last time this computer synced. A section that
changed on only one side is copied to the other side, whatever either computer's clock says, so
changes to different sections on two computers are both kept. Only when two computers changed
the same section does the newer change win. The other version is then backed up and Settings
says so.

**Sync up** replaces the file with this computer's settings, and **Sync down** replaces this
computer's settings with the file. Both ask first and back up what they replace.

**Backups**

Before sync replaces settings on this computer, or replaces another computer's settings in the
file, it saves a copy to `profile-sync-backups/` in the app data folder. The last five of each
kind are kept. Restore one from **Backups** in Settings: it is applied here and then syncs to
your other computers, and the settings it replaces are backed up in turn.

**Encryption**

With encryption on, the whole file is encrypted with AES-256-GCM, using a key derived from your
passphrase with scrypt. Every computer needs the same passphrase. **Remember passphrase on this
device** stores it encrypted with the operating system's credential protection; where that is
unavailable, it is kept only until the app closes. Turning encryption on or off, or
changing the passphrase, rewrites the file in a way that recovers from a crash partway through.
A computer whose settings do not match the file (encryption off, or an old passphrase) stops with
an explanation instead of writing to it.

**Troubleshooting**

- _Nothing reaches the other computer_: check that both use the same folder and that your sync
  app has finished copying. A folder inside the app's own data folder syncs with nothing, and
  Settings warns about it.
- _"Found conflict copy files"_: your sync app saw two computers save at the same moment and kept
  both, such as Syncthing `.sync-conflict-` or Dropbox "conflicted copy" files. Profile sync
  already merged the main file. Delete the copies you do not need.
- _Google Drive on Linux_: there is no official client. Use a third-party client such as Insync
  or rclone, or Syncthing.
- _"The sync file was written by a newer version"_: update this computer.

**Compatibility**

Version 4.0 writes version 3 of the sync file, which stores each section with its own timestamp.
It reads files from 3.x and upgrades them the first time it saves a change. Versions 3.x cannot
read the new file. They stop with an error rather than overwriting it, so update every computer
to 4.0.

See the [4.0 migration guide](docs/MIGRATION.md) for backups, credential recovery, and returning to 3.x.

### Configuration

- **Config Location**: Stored as `config.json` in Electron's userData directory.
  - **Windows**: `%APPDATA%\home-assistant-widget\config.json`
  - **macOS**: `~/Library/Application Support/home-assistant-widget/config.json`
  - **Linux**: `~/.config/home-assistant-widget/config.json` (or `$XDG_CONFIG_HOME/home-assistant-widget/config.json`)
  - **Development builds**: use the sibling `home-assistant-widget-dev` folder
- **Config Contents**: The Home Assistant URL and auth method under `homeAssistant` (encrypted token fields only for access-token authentication), a random installation ID under `desktopCompanion`, and everything you set up in the app: Quick Access pages, tiles, names, icons, and comparison graphs, desktop pins, tray values, hotkeys, alerts, the window's position, size, and display, appearance and language choices under `ui`, and the update and profile sync settings. The defaults are in `defaultConfig` in `main.js`.
- **Security**: OAuth refresh tokens are stored in a separate OS-encrypted credential file and
  short-lived access tokens remain in memory. OAuth pairing fails closed when secure storage is
  unavailable. Access tokens are encrypted at rest when supported by the OS and are never stored in
  plaintext as a fallback. The one exception is a choice you make yourself on Linux with no
  keyring, **Stay signed in without a keyring**, which keeps the sign-in unencrypted in
  `home-assistant-sign-in.unprotected.json` (readable only by your user account) until you turn it
  off or a keyring is found.

### Anonymous install count

Release download numbers count every update, so they can't say how many people use the app.
If you turn on **Settings → Advanced → Count this install** (it is off by default), packaged
builds send one request a day with a random install ID, the app version, and the OS family
(Windows, macOS, or Linux). Nothing about you, your Home Assistant, or your settings is sent, and
the counter does not store IP addresses. The ID lives in `usage-ping.json` next to `config.json`
and is never synced or exported. `DO_NOT_TRACK=1` stops the request even when the setting is on.
The counter service is in
[`services/usage-counter`](services/usage-counter/README.md).

## Built-in Home Assistant Mobile App

In **Settings → Advanced → Home Assistant mobile app (built-in)**, turn on **Register this
computer for notifications and sensors**. This uses your existing sign-in and requires Home
Assistant's Mobile App integration and secure storage on the computer. The switch is local and
off by default. The widget registers under the computer's hostname and stores the webhook
encrypted on this computer, separately for each Home Assistant server.

The widget shares activity, idle time, sleep state and available screen lock and battery readings.
**Share microphone and camera activity** adds in-use indicators where supported. Each integration
has its own switch for these indicators. If both integrations
are enabled, only Mobile App reports sensors. The custom Companion can still control the widget.

Choose the computer's `notify.mobile_app_…` action in Home Assistant. Plain messages use desktop
notifications. For a card, include a camera entity or up to two buttons as in this example.

```yaml
action: notify.mobile_app_office_pc
data:
  title: Front door
  message: Someone rang the bell
  data:
    camera: camera.front_door
    actions:
      - action: ANSWER_DOOR
        title: Answer
```

A button press fires `mobile_app_notification_action` with `action` and `device_id` in the event
data. Push works while the widget is connected. To remove the device, turn the switch off first,
then delete its Mobile App entry in Home Assistant. Leaving the switch on lets the widget register
again when Home Assistant reports that the webhook is gone.

## Home Assistant Companion Integration

The optional `HA Desktop Widget Companion` custom integration makes registered desktops visible as
native Home Assistant devices and supports `show`, `hide`, `toggle`, `switch_page`, and
`apply_profile` actions. The desktop uses the same authenticated Home Assistant WebSocket
connection for registration, state reporting, command delivery, and acknowledgements. It never
accepts arbitrary shell commands, JavaScript, file access, URLs, or generic Electron IPC from
Home Assistant.

Under **Settings → Advanced → Companion integration**, each permission starts off and stays
local to this computer. These features require matching support in the Companion integration.

- **System metrics** reports integer percentages for `cpu_usage`, `memory_usage` and
  `disk_usage`. CPU and memory update once a minute. CPU needs two samples. The app checks
  filesystem counters on the system volume every 15 minutes.
- **Active app** shares `active_app` once a minute, independently of metrics and presence.
  It sends the application name only. Linux needs X11 and `xprop`. Wayland sessions omit it.
- **Desktop commands** have separate permissions for `lock_screen`, `sleep_computer`,
  `media_play_pause` and `media_mute` (toggle system mute). Enable only actions you trust
  Home Assistant to trigger. Sleep can interrupt the connection before acknowledgement.
  Linux uses `loginctl`, `systemctl`, `playerctl` and `pactl`, respectively. macOS may require
  Accessibility or Automation access. The desktop logs command dispatches and refusals.

The integration lives in its own repository,
[HA-Desktop-Widget-Companion](https://github.com/Robertg761/HA-Desktop-Widget-Companion), and
installs through HACS as a custom repository. The
[companion page](https://hadesktopwidget.com/companion) has the steps and the Home Assistant
version it needs.

`apply_profile` applies a named profile authored in Home Assistant: a bounded configuration
document covering appearance (theme, accent, background, opacity, frosted glass), primary cards,
Quick Access pages and tiles, comparison graphs, custom icons, and tile options. Profiles never
carry credentials, hotkeys, window geometry, desktop pins, or file-sync settings; those stay
local to each machine. The desktop reports which profile revision it last applied so Home
Assistant can flag out-of-date desktops.

> [!NOTE]
> A Home Assistant profile overwrites the sections it contains. If [profile sync](#profile-sync) is
> also on for the same sections, the applied profile counts as a local change and syncs to your
> other computers — avoid managing the same settings with both at once.

## Linux desktops

The keyring and AppImage notes for a first install are under [Download & Install](#download--install), and fixes for common problems are under [Troubleshooting](#linux). GNOME and KDE on Wayland are covered in the [Linux Wayland notes](docs/linux-wayland-notes.md).

### Omarchy and Arch Linux

See the [Omarchy guide](docs/omarchy.md) for native desktop layers, independent desktop pins, the Omarchy 4 bar plugin, Hyprland shortcut setup, live theme following, and Arch packaging. Build a local pacman package with `npm run dist:arch` followed by `makepkg --nodeps` in `dist/arch`.

### Sway, niri and river

On Sway, niri and river the widget sits on the desktop under your windows, as it does on Hyprland. To bring it forward, bind a key to its `--toggle` command, which shows or hides it. **Settings → Hotkeys** shows the command for your installation: `ha-desktop-widget` for the Arch package, `home-assistant-widget` for the `.deb`, and `~/.local/bin/ha-desktop-widget` for the AppImage. With the `.deb`:

- Sway: `bindsym $mod+Shift+h exec home-assistant-widget --toggle`
- niri: `Mod+Shift+H { spawn "home-assistant-widget" "--toggle"; }`
- river: `riverctl map normal Super+Shift H spawn 'home-assistant-widget --toggle'`

The AppImage's file name includes its version. An update saves the new version under a new name and deletes the old file, so a key bound to the file itself stops working after the first update. Bind the link instead. Each time the AppImage starts, the widget points `~/.local/bin/ha-desktop-widget` at it. niri does not expand `~`, so give it the full path that Settings shows. The Copy button under it copies the command. With the AppImage:

- Sway: `bindsym $mod+Shift+h exec ~/.local/bin/ha-desktop-widget --toggle`
- niri: `Mod+Shift+H { spawn "/home/you/.local/bin/ha-desktop-widget" "--toggle"; }`
- river: `riverctl map normal Super+Shift H spawn '~/.local/bin/ha-desktop-widget --toggle'`

The widget only moves its own link: the one it made, or one that already led to the AppImage when the widget had no link of its own. It leaves that name alone if something else already has it, such as a file or a link of yours there (even one to another AppImage) or the Arch package's `ha-desktop-widget`. Settings then names the AppImage file itself. To keep that working across updates, rename the file to a name with no version number and no spaces, such as `~/Applications/ha-desktop-widget.AppImage`. Updates then replace it under the same name.

## Troubleshooting

### Connection Issues

- **Verify URL**: Ensure your Home Assistant URL is accessible from your computer
- **Reconnect authorization**: In Settings, click **Reconnect with Home Assistant** if authorization expired. If you connect with an access token, verify that token manually.
- **Firewall**: Ensure your OS firewall allows the app to connect to your network
- **Network**: Test connectivity by opening your HA URL in a web browser

### Linux

- **No tray icon on GNOME**: Stock GNOME shows no tray icons. Install an AppIndicator extension (such as "AppIndicator and KStatusNotifierItem Support") to get the widget's icon. Without one, Minimize leaves the widget in the dock and the window switcher, but the title-bar X, Ctrl+W and Alt+F4 hide it with no icon to bring it back. The first time, a notification says the widget is still running: open HA Desktop Widget from your app launcher again, which shows it.
- **Black window, or black corners round the pins, on X11**: See-through windows need a compositing manager. On a window manager without one (i3 or Openbox without picom, for example) the widget and its desktop pins are drawn against black. Run a compositor such as picom, or set **Settings → Appearance → Window opacity** to 100%, which makes the windows solid and gives the pins their rounded corners back.
- **The widget and its pins in the taskbar and Alt-Tab on Wayland**: GNOME and KDE on Wayland list every window, because Wayland has no way for an app to ask to be left out. On KDE a window rule hides them; see [Linux Wayland notes](docs/linux-wayland-notes.md#keeping-the-widget-and-its-pins-out-of-the-task-switcher).
- **The AppImage on Ubuntu 23.10 and later**: It opens, but runs without Chromium's sandbox, which these releases block for AppImages. Install the `.deb` to keep the sandbox on. See [Running the AppImage on systems that block the Chromium sandbox](docs/linux-appimage.md).
- **Hindi text shows as boxes**: Install a font with Devanagari, such as `fonts-noto-core` on Debian and Ubuntu or `noto-fonts` on Arch.

### Performance Issues

- **Reduce Entities**: Limit the number of entities in Quick Access
- **Visual Effects**: Under **Settings → Appearance → Window effects**, turn off **Frosted glass background** and weather effects, or set **Window opacity** to 100%

### Common Solutions

- **Restart**: Close and reopen the app if entities aren't updating
- **Reconnect**: Go to Settings and click **Reconnect with Home Assistant**
- **Check Logs**: Use **Settings > Advanced > Show log file** to show the log file in your file manager (its path is copied if no file manager opens)

## Roadmap

Planned for a future release:

- **HA Assist voice**: A microphone button wired to Home Assistant's Assist pipeline (speech-to-text → intent → text-to-speech) so you can talk to your smart home from the desktop. Deferred as a standalone update because it needs the full HA server-side audio pipeline and real device testing.

## Build from Source

Building needs Node.js 22.18 or later and npm.

```bash
git clone https://github.com/Robertg761/HA-Desktop-Widget.git
cd HA-Desktop-Widget
npm install
npm run dev   # Development mode (separate app and DevTools windows)
npm run dev:climate-demo # Isolated simulated Fahrenheit air-conditioner demo (no HA required)
npm start     # Regular run (builds the renderer, then starts Electron)
npm run lint  # Run ESLint
npm test      # Run Jest tests
npm run dist        # Build Windows NSIS and portable artifacts
npm run dist:win    # Build Windows NSIS installer artifacts
npm run dist:mac    # Build macOS distribution artifacts
npm run dist:linux  # Build Linux AppImage, deb and rpm artifacts (rpm needs rpmbuild)
```

Building the Linux artifacts additionally requires a Rust toolchain, 1.80 or newer
(`.mise.toml` pins 1.98.0) with the musl target for your processor
(`rustup target add x86_64-unknown-linux-musl`, or `aarch64-unknown-linux-musl` on a 64-bit ARM
computer), and `python3`: `npm run dist:linux` compiles the bundled `windowtolayer` layer-shell
helper from `vendor/windowtolayer` as a static binary before packaging
(`scripts/build-layer-shell-helper.cjs`), so it runs on older distributions too, and checks that
it needs no newer glibc than 2.31 (`scripts/check-glibc-floor.cjs`, which uses `readelf` from
binutils). The artifacts are for the processor of the computer that builds them; a release builds
the x64 and the arm64 set on a runner of each kind.

The Windows scripts build for the processor of the computer they run on as well. Add `-- --x64`
or `-- --arm64` to name one; a release builds the x64 installer and portable build on an x64
runner and the arm64 installer on a Windows on Arm runner.

[CONTRIBUTING.md](CONTRIBUTING.md#climate-ui-demo) describes `npm run dev:climate-demo` and its
`dev:climate-overlay` variant. [docs/RELEASING.md](docs/RELEASING.md) covers release channels,
release notes, and publishing the website.

## Contributing

We welcome contributions! Here's how you can help:

### Reporting Issues

- **Bug Reports**: Use the [Issues](https://github.com/Robertg761/HA-Desktop-Widget/issues) page
- **Feature Requests**: Submit enhancement ideas with detailed descriptions
- **Security Issues**: Report them privately, as [SECURITY.md](SECURITY.md) describes
- **Documentation**: Help improve this README or add usage examples

### Development

[CONTRIBUTING.md](CONTRIBUTING.md) has the full setup, coding standards, and testing notes.

- **Fork & Clone**: Fork the repository and clone your fork
- **Create Branch**: Make changes in a feature branch
- **Test**: Ensure your changes work and don't break existing functionality
- **Submit PR**: Create a pull request with a clear description of your changes

### Code Style

- **ESLint**: Follow the existing code style (run `npm run lint`)
- **Comments**: Add comments for complex logic
- **Testing**: Add tests for new features when possible

## Sponsors

HA Desktop Widget is independently developed and will remain free and open source. Sponsorship helps support ongoing development, maintenance, cross-platform testing, and other project expenses.

[Become a sponsor](https://github.com/sponsors/Robertg761) or see the [full sponsor list and recognition details](SPONSORS.md).

You can also give once by card, without a GitHub account. Open **Settings → Advanced → Support this project**, pick an amount, and choose **Donate by card**. The app opens a Stripe checkout in a window of its own. Monthly donations go through GitHub Sponsors.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

[![Greptile](https://img.shields.io/badge/Code_review-Greptile-36A269)](https://www.greptile.com/)

Thanks to [Greptile](https://www.greptile.com/) for supporting HA Desktop Widget with code review credits through its open-source program.

- Built with [Electron](https://electronjs.org/) for cross-platform desktop apps
- Uses [Home Assistant WebSocket API](https://developers.home-assistant.io/docs/api/websocket) for real-time updates
- Inspired by the clean aesthetic of [Rainmeter](https://www.rainmeter.net/) desktop widgets

---

**If you find this project useful, please give it a star on GitHub!**
