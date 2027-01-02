# Changelog

All notable changes to HA Desktop Widget will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [4.2.6] - 2027-01-02

### Added

- Watch cameras live in desktop pins. Camera pins now open above other windows where the desktop allows, stream live by default (starting muted and pausing when hidden or minimized), and let you drag a corner to resize outside reorganize mode. Hover or focus a camera pin to reconnect, toggle available audio, or expand into the full camera viewer. A saved snapshot interval or explicit static icon choice in Tile settings overrides live playback, and resetting the tile restores the live default ([#456](https://github.com/Robertg761/HA-Desktop-Widget/issues/456)).
- Combine up to eight Quick Access tiles into a pinned desktop strip. Right-click a tile and choose **Create desktop strip with**, then pick a second tile on that page, and use **Add to desktop strip** for more. Right-click a strip tile to reorder, open controls, remove it, switch between horizontal and vertical layouts, or unpin the strip. Strips stay on top where supported, move in Reorganize mode, and hide with **Hide Desktop Pins**.
- Switch between multiple Home Assistant servers or homes. Add, rename, or remove servers in **Settings > General > Servers**, and switch from the header, the tray's **Servers** menu, or Command Search (`Ctrl+K` or `Cmd+K`). Each server keeps its own sign-in, pages, alerts, pins, and settings.
- Switch Quick Access pages automatically by local schedule or entity state under **Settings > Dashboard**. Rules follow priority order (including **Right now** when enabled), support overnight schedules, and pause for five minutes after you pick a page by hand.
- Pick from curated color palettes and share themes in **Settings > Appearance > Colors > Palettes** with live preview, **Copy theme code**, and **Paste theme code** (`hadw-theme:v1:` codes).
- Open Command Search, switch pages, show or hide the widget, or run opt-in device actions from external tools using `hadw://` links and command-line flags (see `docs/external-automation.md`).
- Register this computer with Home Assistant's built-in **Mobile App** integration under **Settings > Advanced > Home Assistant mobile app (built-in)** to share computer sensors and receive `notify.mobile_app_…` push alerts as desktop notifications or pop-up cards with a camera and action buttons.
- Share optional computer metrics (`cpu_usage`, `memory_usage`, `disk_usage`), the active application name, and individually gated desktop commands (`lock_screen`, `sleep_computer`, `media_play_pause`, `media_mute`) through **Settings > Advanced > Companion integration**. Every permission starts off and stays on this computer.
- Adjust supported Quick Access tiles directly with **Shift+scroll** for brightness, fan speed, cover position, target temperature, or volume while ordinary scrolling moves the dashboard.
- Generate Homebrew, Scoop, Flatpak, and Nix package manager recipes from signed stable releases (see `docs/package-managers.md`).

### Changed

- Load Settings, seasonal scenes, and HLS camera playback on demand to reduce startup work and memory usage.
- Distinguish **Add page** from **Add devices** in Quick Access with separate icons and labels, pair Reorganize mode with a **Done** check mark, add a keyboard **Move** action to tiles alongside Alt+arrow movement, and tighten compact layouts so the first row of devices fits in short, narrow windows.
- Show **Settings** section names beside their icons when the window is wide enough, and keep the dashboard from showing through the Settings panel.
- Name and count the exact lights and fans the **Right now** page's bulk shutoff button will turn off, and show a header shortcut when an active alarm dot is scrolled out of view or hidden in Reorganize mode.
- Report **Start at login** as unsupported inside Flatpak.
- Updated Electron to 45.8.2 and refreshed dependencies.

### Fixed

- Keep device controls read-only until Home Assistant reports fresh state after a reconnect, discard stale queued updates when a fresh snapshot arrives, restore last-known tiles across disconnects, and report interrupted toggles clearly.
- Keep Command Search in sync with live device changes while open, and distinguish entities with the same name by room or entity ID.
- Require a fresh Enter press to confirm lock unlocks and alert card actions so a held key cannot confirm them by accident, and keep keyboard focus trapped inside the top dialog.
- Keep Settings controls clear of the **Save** and **Cancel** footer row, keep persistent error notices reachable inside Settings, anchor the custom icon picker without scrolling the entity list away, keep focus clear of wrapped Settings pagers, and keep rejected Home Assistant addresses in view during first-run setup.

## [4.2.5] - 2026-12-26

### Desktop pins

- Desktop pins now shrink readings that are a fraction of a pixel too wide, keeping the unit visible on values such as **14,016 W** ([#264](https://github.com/Robertg761/HA-Desktop-Widget/issues/264)).

## [4.2.4] - 2026-12-26

### Connection and window behavior

- Find Home Assistant again after setup. In **Settings > General**, choose **Scan local network**, pick an address, then select **Connect with Home Assistant**.
- Drag the widget by the dotted grip or title bar while Settings is open. **Always on top** takes effect immediately, and you can save it before entering a server address. On macOS, turning it off also lets other apps take over the screen when you switch to them.
- Quick Access and the weather card now fill in when Home Assistant first returns an empty list and sends the devices later.
- The widget reconnects if the subscription to live updates fails. Large setups get more time to send their initial state.

### Device controls

- A tap on a touchscreen toggles a Quick Access tile once (#410). Rapid power presses keep your last choice, including from the Omarchy bar.
- Closing a control just after releasing a slider now sends the final value. Switching a light or fan off cancels queued changes that could turn it back on.
- When you edit one end of a thermostat range, the other end stays in sync with Home Assistant. Delayed readings no longer undo your edits.
- A pinned fan stops spinning when switched off, even if it remembers its speed (#403). A pinned cover shows the reported position after you finish dragging.
- Command Search asks for a script's fields before running it, just like the script's tile.

### Alerts and history

- Changing settings while offline keeps alert timers paused. Removing a device cancels its pending alerts.
- **Dismiss all** leaves notifications that arrived while you were confirming the action.
- Sensor history averages now exclude periods when the sensor was unavailable.

## [4.2.3] - 2026-12-20

### Added

- Switch things from the tray without opening the widget. The tray menu has a **Quick Access** submenu with up to 15 of your favorites, the page you are on first: lights, switches, fans, helpers and humidifiers to switch, scenes, scripts and buttons to run, and players to play or pause. Locks, alarm panels, covers, valves and sirens are left out, because a menu cannot ask before it acts.
- Make the **Right now** page yours. Right-click a tile there and choose **Hide from Right now** to keep a device that is always on, or always open, off the page; **Settings > Dashboard** lists what you hid, with **Show again** for each. Smoke, gas, leak and other safety alarms are always shown. The same settings choose the level a battery counts as low at (10% to 50%) and whether switches that are on are listed. Thermostats that are heating, cooling or drying and vacuums that are cleaning now appear too. **Turn all off** still switches off lights and fans only.
- Let Home Assistant know whether you are at your computer, if you choose to. **Settings > Advanced > Companion integration** has **Share computer presence with Home Assistant**, which reports whether the computer is in use or idle, on battery, and going to sleep or waking, through the optional Companion integration. Windows and macOS also report a locked screen; Linux cannot. It is off until you turn it on, stays on this computer's settings only, and needs a version of the integration that knows these readings.
- Ask Home Assistant's Assist from Command Search. Type `>` and a sentence, such as `> turn off the kitchen lights`, and press Enter; Assist's answer shows in a toast. It needs Assist set up in Home Assistant.
- Run the widget's own commands from Command Search: open Settings or the recent alerts, reorganize Quick Access, turn always on top or entity hotkeys on or off, and sync your profile now.
- Try an alert before you save it. **Test alert** in an alert's settings shows the pop-up card or notification the rule would raise, with its camera and buttons, without adding it to the alerts list.
- Snooze an alert rule for an hour when it keeps going off. A pop-up card has a snooze button, and the bell's **Alerts** tab has **Snooze 1h** beside each alert. A snoozed rule shows **Unsnooze** there and in **Settings > Alerts**, and is not changed in any other way.
- Arm and disarm an alarm panel from its tile. A click opens a dialog with the ways your panel can be armed (home, away, night, vacation, bypass) and **Disarm**, and asks for the code when the panel needs one.
- Pick a light's effect in its dialog, when the light has effects.
- Choose a media player's source and turn shuffle and repeat on or off in its dialog, when the player supports them.
- Pin more kinds of entity to the desktop: valves, humidifiers, sirens, water heaters, to-do lists, calendars and alarm panels.
- Give the widget a second address for Home Assistant, for a laptop that leaves the house. **Settings > General** has **Fallback URL (optional)**: when the first address does not answer, the widget connects through the other one, and cameras, media and the sign-in follow it. It goes back to the first address when the network changes or you press **Retry**.
- Find Home Assistant on your network during first-run setup. The address step lists the servers it finds, each checked to be a Home Assistant, to pick with one click, with **Scan again** beside them.
- See pending updates on the **Right now** page. A click opens the update with its versions, release notes link and progress, and **Install** (asked first) or **Skip**. **Settings > Dashboard** can leave updates off the page.
- See Home Assistant's open Repairs behind the bell, in the **Home Assistant** tab, with **Open Repairs in Home Assistant**.
- Keep a page in step with Home Assistant. **Add page** can follow an area, a floor or a label with **Keep in sync with Home Assistant**: tiles appear and leave as entities are added, moved or labelled there. Your own tile order is kept, and a synced page can be turned back into a normal one while reorganizing.
- Watch cameras with less delay. Live previews and the camera viewer use Home Assistant's WebRTC stream when the camera has one, and go back to the stream they used before when it does not start or stalls. The enlarged preview has **Unmute** when the stream carries sound.
- See what an entity has been doing. Right-click a tile and choose **View activity history**, press **Activity** in a light, climate, fan, cover, media player or alarm dialog, or click a door, motion, person or tracker tile, for its changes over the last hour, 6 hours, 24 hours or 7 days.
- Jump to Home Assistant from the widget. **Open in Home Assistant** is in a tile's right-click menu, in the header of entity dialogs, on desktop pins (right-click) and in Command Search (Ctrl+Enter on a result), and opens that entity in your browser; automations, scripts and scenes also get **Edit in Home Assistant**. Command Search has **Open Home Assistant in browser** too.
- See the forecast from the weather card. A click, or Enter, opens **Weather forecast** with the current conditions and **Hourly** and **Daily** tabs from Home Assistant, updated while it is open. **Change weather source** in the dialog, a long press on the card, or the menu key opens the source picker as before.
- Share more about your computer with Home Assistant, if you share presence. Battery level and charging are reported with the rest, Linux reports a locked screen where the desktop announces it, and **Share microphone and camera activity** (off until you turn it on) adds whether either is in use. It needs a version of the Companion integration that knows these readings.
- Let a Home Assistant automation show a pop-up card on this computer through the Companion integration's `show_popup` command, with a title, a message, a camera and up to two buttons. Cards are not shown while the screen is locked, or for an entity that is snoozed or in its quiet hours.
- Do more from the entity dialogs: tilt for covers, swing and target humidity for thermostats, sound mode and speaker groups for media players, and each member of a light group with its own switch and brightness.
- Set text, date and time helpers from their tiles.
- Fill in a script's fields before it runs. A script that asks for fields opens a form on a click; one that asks for none still runs at once.
- Look further back in a sensor's history. The detail view has 30 and 90 days from Home Assistant's long-term statistics, its average now weighs each reading by how long it held, and energy sensors show a total.
- Choose a time range for each comparison graph: 6 hours, 24 hours, 7 days or 30 days.
- Show an **Energy** card in place of a primary card, with your solar, grid, battery and home sensors, chosen in **Settings > Dashboard**.

### Changed

- Live tray values are in every build, no longer only in betas. Right-click a tile and choose **Show in Tray** to give an entity its own tray icon or macOS menu-bar value.
- Desktop pin windows open with less to load: the weather and seasonal effects and Command Search are loaded only by the main window.

## [4.2.2] - 2026-12-12

### Added

- Put your pages in the order you want. In **Reorganize** mode, drag a page's tab along the row, or press Alt (Option on a Mac) with Left or Right on it. The **Right now** page moves the same way, so it can come first. Drag a tile onto another page's tab to move it there, or right-click a tile and choose **Move to Page**. You stay on the page you are sorting, and a short note says where the tile went. Undo puts a move back.
- Catch up on alerts you missed. The bell now has an **Alerts** tab beside Home Assistant's notifications, listing what your alert rules raised on this computer in the last 7 days (the newest 50), even after a restart. The bell counts alerts you have not looked at yet, and opens on them. Click an alert to open its entity, or **Clear alerts** to empty the list. The list stays on this computer and is not synced.
- Hear about the night when quiet hours end. An alert during its quiet hours used to be dropped, so a garage door left open at 23:30 was never mentioned in the morning. It now waits in the bell's **Alerts** tab, and when quiet hours end one notification sums up what happened and names what is still true, like "Garage door is still Open". Click it to see the alerts. A computer that was asleep at the end of quiet hours shows the summary when the widget next runs. Pop-up cards stay closed for alerts held by quiet hours.
- See what needs you at a glance on the new **Right now** page. It sits after your pages and fills itself with lights and fans that are on, players that are playing, running timers, open doors, windows and garage doors, unlocked locks, low batteries and offline devices. Smoke, carbon monoxide, gas, heat and leak alarms, and a triggered alarm panel, come first in red, and while one is going off the Right now tab shows a red dot with the count, whichever page you are on. Devices reporting a problem or a tamper show beside the low batteries. Click a tile to switch it off, or use **Turn all off** for every light and fan on the page. A tile you just switched off stays a few seconds before it leaves. Hidden entities and a device's own settings are left out, and an offline device shows once. Turn the page off in **Settings > Dashboard > Right now**.
- Make desktop pins easier to read from across the room. **Settings > Readability** sets a text size for every pin's reading, a separate size for its name, and whether pins show their icon, and a tile's **Edit Tile Settings** can choose differently for its own pin. A pin without its icon gives its reading the room. A reading too wide for its pin, like a solar sensor's "14,285.6 W" at a large size, now shrinks to fit instead of being cut off.
- Get the widget out of the way from the tray for a screen share or a game. **Hide Desktop Pins** puts every desktop pin out of sight, **Pause Hotkeys** lets go of every key the widget holds, including the show-widget hotkey, and **Restart Widget** starts the widget again when something looks stuck. Hidden pins and paused hotkeys come back when you untick them or the widget restarts. Pinning another entity or using **Reorganize** shows the pins again, and changing a hotkey in Settings ends the pause.
- See which computers are signed in to Cloud Sync, and sign out one you no longer use or have lost. **Settings > Advanced > Profile syncing** lists each signed-in computer by its system, with when it signed in and was last used, and marks the one you are on. **Sign out** ends one; **Sign out all other devices** ends every one but this. A signed-out computer stops syncing at once and keeps the settings it already has. Until now the only way to cut off a lost laptop was to delete the account.
- Let an alert open a pop-up card instead of a system notification. Turn on **Show a pop-up card** in an alert's settings, then pick a camera to show live and up to two buttons, such as **Unlock** for the front door or **Turn off** for a light. The card appears in the corner of the screen you are using, above other windows, and fades away after the time you choose, or stays until you close it. Pointing at it holds it on screen. Click the camera for the full viewer, or the title to open the widget. Buttons cover locks, alarm panels, lights and switches, covers and garage doors, water valves, thermostats, water heaters, vacuums, lawn mowers, timers, media players, buttons, scenes and scripts, and the dialog suggests a camera and buttons that fit the alert, such as the front door's lock for its doorbell or the water valve for a leak sensor. Because the card appears over whatever you are clicking, **Unlock**, **Disarm** and **Open** on a garage door, gate or valve ask for a second press first. On Hyprland, Sway, niri and River the alert comes as a system notification instead, because a card cannot be raised above other windows there.
- Install on more computers. Releases now carry an **.rpm** for Fedora and openSUSE, builds of the AppImage, .deb and .rpm for 64-bit ARM Linux computers, and a Windows installer built for Windows 11 on Arm. Each release's notes start with a **Which file?** table that says which download is for which computer.
- Stay signed in on a Linux computer with no keyring, if you choose to. First-run setup and **Settings > General** offer **Stay signed in without a keyring**, off by default and behind a warning: the sign-in is then kept in a file only your user can read, without encryption. When a keyring turns up later, the widget moves the sign-in into it.
- Connect with an access token when the browser sign-in is not an option. The sign-in step of first-run setup offers **Can't use the browser? Use an access token instead**, with a link to the page of your Home Assistant where one is made. **Legacy access token (advanced)** is now called **Access token**.
- Open the command palette from a search button in the header. Its tooltip names the keyboard shortcut.
- Move the app to your Applications folder with one click on a Mac. Opened from its disk image or the Downloads folder, the app offers to move itself, so it is still there after the image is ejected and **Start at login** keeps working.

### Changed

- Ask Home Assistant to send its messages in batches, as its own frontend does. A burst of state changes, such as a scene or a restart, now arrives in a few frames instead of hundreds.
- Turn humidifiers and sirens on and off from the command palette, as their tiles already could. Palette on/off commands now update the tile at once, like a tile click.
- Toggle automations from the Omarchy bar, as the widget already did.
- Show the website's download count from a small file counted at each stable release, instead of having every visitor's browser fetch every release from GitHub (about 3 MB) to add it up.
- Say what is wrong with a Home Assistant address instead of "could not connect". First-run setup and Settings now tell apart an address where something other than Home Assistant answers, a certificate the computer does not trust, http typed for an https address (and the reverse), a sign-in page or proxy in front of Home Assistant, and an address nothing answers on. A redirect is followed, and sign-in uses the address it ends at.
- Forgive more ways of typing the address. The widget tries Home Assistant's other usual port (8123, or none) once when the first finds nothing, repairs `http:/host` and `http//host`, takes a bare IPv6 address, and uses https for a Nabu Casa address typed without `http://` or `https://`.
- Finish the browser sign-in without loose ends. The browser page says "connected" only once the widget really is, and says so when sign-in failed. Approval now has 15 minutes instead of 5, and the widget says when it expired. If the browser did not open, first-run setup offers **Open again** and **Copy link**, and it no longer says it is waiting for approval before a browser was opened.
- Warn about a missing keyring on Linux before you sign in, not after: the address and sign-in steps say what to install (GNOME Keyring or KWallet) and offer **Restart widget**. The welcome step no longer opens a keyring unlock prompt over the first screen.
- Move hotkey setup on Hyprland to the end of first-run setup, once Home Assistant is connected. It suggests SUPER + SHIFT + H, and the hotkey check appears only once a popup hotkey is set.
- Open the first window as a new app, not a broken one. Before setup the header reads **HA Desktop Widget** beside a grey "Not set up yet" ring instead of a red one, the window opens in the middle of the screen, and it no longer stays on top of the browser page you are asked to approve. On a Mac, a launch from Finder or Spotlight brings the window to the front.
- Say once on Windows and macOS that the widget is still running the first time its window is hidden, and where its icon is (the notification area or the menu bar), as GNOME users were already told.
- Keep first-run setup calm. A holiday theme waits until your first page has a tile, so a December install opens in the normal colours; the offer to switch to your system's language is written in that language; and Escape puts the window away without closing setup.
- Make a first page that fits your home. With about a dozen controls or fewer, the first-run starter selects them all. In a bigger home with rooms it lists the rooms with how much each has to control, and makes a page for each room you tick. Without rooms it picks up to eight: mostly lights and switches, what is on or was used lately first.
- Tell entities with the same name apart when you pick them for a page: each row shows its room and what kind of entity it is, with its entity id in place of the kind when another has the same name, and the search finds entities by room and kind too. **Quick picks**, in the first-run starter and in Add page, are now the rooms of your own home, not a list of likely ones. **Add page** sits beside the page tabs in and out of reorganize mode, and setup and the empty dashboard call it **Add page** too. Your first page is announced as "Page added", and a first page nobody has named is shown as **Home** instead of **All**.
- Get to your first page with one click fewer, and learn what else the widget does once it is made. Setup is three steps, and after you approve in the browser, or save an access token, the page starter opens by itself; **Skip for now** leaves the dashboard empty. Under a new install's first page a **What to try next** card names desktop pins, the search, the **Right now** page and where the widget goes when its window is closed, sets a popup hotkey in one click (on a Mac that has not allowed it yet, it says first that macOS will ask for Accessibility access), and offers **Start with my computer** and **Count this install**, both off until you turn them on. **Got it** puts the card away for good. On Hyprland the popup hotkey help moved from setup's last step to this card.
- Open your first desktop pin beside the widget instead of in the far top-right corner of the screen, and ring every new pin for five seconds so you can find it. Where the desktop decides the place itself (GNOME and KDE on Wayland), the message says to look for the highlighted tile.
- Start the Linux AppImage without the `libfuse2` package, which current Ubuntu no longer installs. The .deb now recommends the indicator library under either of its names, so apt finds it on current Debian and Ubuntu.
- Make the website's download page work for every system. Linux gets two buttons, the .deb for Ubuntu, Debian, Mint and Pop!_OS and the AppImage for other distros; the Mac steps are split by macOS version, since macOS 15 no longer opens the app with Control-click; the Windows steps start with Edge's **Keep anyway**; and every list of steps says where the app lives once its window closes. The page now carries the latest release's files itself, so its buttons lead straight to a file even when GitHub will not answer your browser.
- Bring the README and the website's FAQ up to date with all of the above: the download link goes to the download page, and there are new answers for a download Windows or Edge blocks (Smart App Control included), for macOS's "Apple could not verify" warning, for installing and removing the Linux packages, and for checking a download against its release's `SHA256SUMS`.

### Fixed

- Keep the last volume change when the media dialog is closed right after moving the slider.
- Report a Start at login change on Linux that did not stick, as Windows already did, instead of showing it as saved.
- Keep tray entities when an entity id is repaired after Home Assistant loads.
- Stop one failing part of the widget from holding up the others when entity states change. An error while drawing tiles no longer stops alerts, the tray and desktop pins from updating.
- Stop the popup hotkey mode settings from replacing your settings with an error after a failed save.
- Show an error instead of a success message when clearing the weather override is not saved.
- Stop an entity rename from saying it updated references to an entity you never used.
- Keep Home Assistant's show, hide and apply profile actions working after the HA Desktop Widget Companion integration is reloaded. The computer stopped answering them until its connection dropped; it now registers again within about a minute. The same goes for a computer that Home Assistant refused to subscribe at startup.
- Ship the Linux layer-shell helper as a static binary, so tiling Wayland desktops on older distributions (Debian 12, Ubuntu 22.04, RHEL 9) get the desktop layer again instead of a normal tiled window.
- Check an HA profile (the settings Home Assistant pushes with `apply_profile`) before keeping it. A setting of the wrong type in it, such as text where a switch belongs, is now left out. Kept, it stopped profile sync on your other computers and made **Export** and **Import** fail with "Choose a valid HA Desktop Widget settings file". Settings this computer already holds in the wrong shape stay on this computer, and Settings says which ones were not synced. Export leaves them out instead of failing, and a settings file that is refused now names the setting it could not read.
- Stop the widget's memory from growing a little with every page switch. Sensor tiles a page switch removed were kept in memory, with their charts, for as long as the widget ran.
- Only switch a light, fan, cover or thermostat tile when the press started on it. Pressing elsewhere and releasing the mouse over such a tile switched it, so dragging off one tile to cancel could switch another.
- Run a tile once when Enter or Space is held on it. A held key repeated the tile's action about 30 times a second, so a script ran dozens of times and a cover flipped between open and stop.
- Let a large Home Assistant finish sending its states over a slow link. If the first download took more than about 45 seconds, the widget closed the connection, said Home Assistant did not answer, and started the download over, so such an instance never loaded.
- Stop Settings, opacity, pin moves and hotkeys from freezing for up to 15 seconds while the widget renews a Home Assistant sign-in that cannot reach the server, such as a laptop away from home. Quitting at such a moment no longer fails with "Could not save settings".
- Bring the widget back by itself when its window crashes, for example when the system runs out of memory during a long camera preview or the graphics driver resets. The widget restarts and reconnects, and a crashed desktop pin is made again, each a little later than the time before. A fourth crash within five minutes stops it trying and shows a notification you can click to try again.
- Restore your settings from the last backup when the config file is damaged, for example by a power cut, instead of opening the setup screen with everything gone. The notice names the backup it used. The config file is also now fully on disk before it replaces the old one, so a power cut is less likely to damage it in the first place.
- Alert about a door that opened, or a leak that started, while the computer slept, the network dropped or Home Assistant restarted. The alert now comes once the widget reconnects, after its wait if the rule has one.
- Show alerts and pop-up cards for a doorbell press or button that turns on and back off within a second while the widget is in the tray. Such a press was missed.
- Stop logging in again with a token Home Assistant turned down each time the computer wakes or the network comes back. Home Assistant counted each one as a failed login and could ban the computer's address. Retry and a new token still connect.
- Stop entity hotkeys from running their action while you record a new hotkey in Settings. Pressing a chord that is already in use now records it instead of switching your lights.
- Keep the Welcome screen from opening over Settings when you press **Disconnect** there. It now waits until Settings is closed.

## [4.2.1] - 2026-11-21

### Added

- See which version you were moved to after an update. On the first start of a new release, a small notice names the version and offers **What's new** and **Support**. It stays until you close it and does not come back until the next update.
- Open the Support dialog from the tray menu with **Support Development ♥**.

### Changed

- The Support dialog now starts on **Monthly**. Choose **One-time** to donate once, by card or on GitHub Sponsors.
- Card donations start at $3, and the Support dialog says so when the amount is lower.
- Built on Electron 45.3.2.

### Fixed

- Keep a downloaded update ready to install when you check for updates again. A second check could not reach GitHub to verify the same download again and then turned off **Install** and install-on-quit until a later check worked. The download already verified is now kept, as long as the file is unchanged.
- Stop a scheduled update check from showing "The update could not be verified" in Settings when the laptop lost its network right after the download. That check tries again later, like its other network errors.
- Accept updates whose version has a hyphen in its suffix, such as `4.3.0-rc-1`. The release workflow published such versions, but the app turned them down.

### Security

- Install an update only when the download's hash is in a checksum list that this project signed. The installers are not code-signed, and the updater only compared the download with a hash from the same GitHub release, so replacing both would have gone unnoticed. Each release now carries `SHA256SUMS` and its signature, and the "update ready" notice appears only once the check has passed.
- Keep the Home Assistant token out of config backups. Backups are written so only your account can read them, and backups left by older versions are cleaned the next time the app makes one.
- Turn away a sign-in callback that carries the wrong state without ending the sign-in in progress.
- Move the profile sync file only to a folder you picked in the folder dialog, the folder already in use, or the app's own data folder.
- Download language packs only over HTTPS from the manifest's own folder, always with a hash, and up to a size limit.
- Keep each debug log entry from the widget window to one line, so it cannot pass for another entry.
- Ask GitHub only for your email address when you sign in to Cloud Sync.

## [4.2.0] - 2026-11-16

### Added

- Give a Quick Access tile a color of its own with **Tile color** in its settings: one of the accent presets, a custom color you saved, or any color from the picker. The tile's icon, its controls and its glow when it is on take the color, solved for contrast in both themes as the accent is. High contrast keeps its own colors ([#245](https://github.com/Robertg761/HA-Desktop-Widget/discussions/245)).
- Open a tile's settings, or start and finish Reorganize mode, from the tile's right-click menu. The Reorganize and add buttons above Quick Access now have names screen readers announce ([#245](https://github.com/Robertg761/HA-Desktop-Widget/discussions/245)).

## [4.1.0] - 2026-11-02

### Added

- Find the emoji added in Unicode 18, such as the lighthouse, meteor, pickle and monarch butterfly, in the custom icon picker, named in every language the app speaks. They show where the system's emoji font can draw them. The emoji names and keywords now come from Unicode CLDR 49.
- Put desktop pin names on the left, in the middle or on the right with Settings → Appearance → Desktop pin names. A centred name is centred on the whole pin, also where a power button sits beside it ([#215](https://github.com/Robertg761/HA-Desktop-Widget/issues/215)).
- Line desktop pins up by dragging: a pin dropped in Reorganize mode within 12 px of another pin's edge snaps there, so columns and rows form straight lines. Lining up with a pin's edge wins over the screen edge and over another pin's middle. A pin dropped near another keeps the space it was dropped at, or takes the spacing already used in its column, so a column of small pins can be spread to match a column of big ones. A pin dropped a little over another moves up against it. Turn snapping off with Settings → Appearance → Snap desktop pins into line ([#215](https://github.com/Robertg761/HA-Desktop-Widget/issues/215)).
- Move a desktop pin a pixel at a time with the arrow keys in Reorganize mode, or 10 px with Shift. Click or drag the pin first. Arrow-key moves never snap ([#215](https://github.com/Robertg761/HA-Desktop-Widget/issues/215)).
- Show the HTML that older Home Assistant notifications use for formatting. `<b>`, `<strong>`, `<i>`, `<em>`, `<u>`, `<s>`, `<del>`, `<a href>` and `<br>` now draw as bold, italic, underlined, struck-through text, links and line breaks in the notifications panel instead of showing as raw tags, and character references like `&amp;` show as the character. Desktop notifications, which can only show plain text, leave the tags out (#214).

- Donate by card without a GitHub account. The Support dialog in Settings now opens a Stripe checkout in a window of the app's own for one-time donations; GitHub Sponsors stays the way to give monthly.

### Removed

- Support for macOS 12 Monterey. The app now runs on Electron 45, which needs macOS 13 Ventura or later. A Mac still on macOS 12 can keep using the version it has.

### Fixed

- Keep tiles current after a reconnect. The widget asked Home Assistant for every entity's state before it subscribed to changes, so a change made in between, often right after the computer woke from sleep, never reached it and the tile showed the old state until the next change.
- Stop the connection status tooltip from covering the dashboard every time the widget opens. Clicking the status dot left it focused, and reopening the widget gave it focus again, which opened the tooltip. It now opens on hover, a click, or keyboard focus, and closes when the widget is hidden (#214).

### Security

- Lock down the packaged app with Electron's fuses: it can no longer be started as a plain Node.js interpreter or with a debugger attached, and on Windows and macOS it checks its own app archive before loading it. On macOS this stops another program from using the app to read the Home Assistant sign-in it keeps in the Keychain.

## [4.0.2] - 2026-10-26

### Fixed

- Center the knob of the on/off switches in Settings, the alert dialog and Tile Settings. It sat 1px low and, when on, pressed against the end of the track instead of keeping the same gap it has when off.

## [4.0.1] - 2026-10-24

### Fixed

- Find entities in Manage Quick Access, the new-page room list, and the other entity pickers the way the command palette (Ctrl/Cmd+K) does. When no name contains the search as typed, they now list names with every word of it in any order, or with its letters in order and close together. A Chinese search like "客厅灯" now finds "客厅吸顶灯" instead of nothing (#205).
- Stop Home Assistant from reporting a failed login from this computer when it wakes from sleep. A browser-authorized connection's access token lasts about half an hour and expires while the computer sleeps; on waking, the widget logged in with the expired token before refreshing it, and Home Assistant raised a "Login attempt failed" notification with the computer's address (which also counts towards an IP ban when `login_attempts_threshold` is set). The widget now refreshes the authorization before it reconnects, and camera and artwork requests wait for the new token too (#211).

## [4.0.0] - 2026-10-19

### Added

- Add an opt-in anonymous install count so the project can see how many people use the app. It is off by default. Turn on Settings → Advanced → Count this install and the app sends a random install ID, its version, and the OS family once a day, and nothing else. `DO_NOT_TRACK=1` stops it even when the setting is on.
- Add numeric and select helper dialogs with current bounds/options, and vacuum controls limited to each device's supported actions.
- Complete supported alarm arming modes and disarm in the command palette, with a temporary code prompt when required. Disarm requires a typed query and codes are never saved with recents.
- Export and import portable settings files from Advanced, with a preview of changed sections and referenced devices, a backup before applying, and restore controls available without profile sync. Credentials and computer-specific settings stay on each computer.
- Duplicate a Quick Access page in reorganize mode, keeping its tile order and copying comparison charts so they can be edited independently.
- Search Settings by name or help text, then jump directly to a control, including controls inside collapsed sections. Results are ranked by where the words match, an English query works in a translated window, and a search with no match says so.
- Choose Auto, Dark, or Light theme in Settings → Appearance. It previews live and saves with Save and close; Auto still follows the system. High contrast always uses Dark, so the selector shows Dark while it is on and your choice returns when it is turned off.
- Draw entities with line icons that take the accent color and a soft glow when on. Custom emoji and icons set in Home Assistant still take priority. Dialogs, entity lists, the command palette, and the window controls use the same icon set.
- Show a status line on every Quick Access tile, such as Off, Closed, Locked, or Home, and keep it current as states change.
- Add subtle motion: a highlight slides between Quick Access pages and settings sections, tiles slide in from the side of the page you pick, a tile's icon swells briefly when it turns on, and settings pages and disclosures ease in. All of it is off when the system asks for reduced motion.
- Restore what profile sync replaced from Settings → Advanced → Backups. A restore applies on this computer and then syncs to the others, and the settings it replaces are backed up in turn.
- Add Sync now, which merges both sides, and 30-minute and hourly sync intervals.
- Add Home Assistant to the Omarchy 4 bar from the tray menu. Its panel shows your Quick Access tiles as the widget draws them, and clicking one does what clicking it in the widget does. Hold a light, fan, cover, thermostat, or player tile to adjust it right in the panel.
- Add seasonal themes. Halloween fills October with cobwebs, a dangling spider, jack-o'-lanterns in the tiles and along the bottom of the window, bats, drifting ghosts, fog, and a witch who flies across the moon. December brings snow-capped tiles, gifts, holly, lights under the header, a snowdrift, and Santa's sleigh led by a red-nosed reindeer. New Year, Lunar New Year, Valentine's Day, St. Patrick's Day, Easter, and Thanksgiving each get about a week of their own: fireworks and champagne, lanterns and firecrackers, heart balloons and love letters, a rainbow with a pot of gold, a hopping bunny and chicks, a strutting turkey. Every holiday puts a hat or an icon on the window title and a garland under the header. Tiles, cards, and the header frost the animated background behind them so they stay easy to read, and fliers like the witch and the sleigh pick a path between the tiles. Holiday colors stand in for the accent and background while a holiday lasts, including over a followed Omarchy palette. Settings → Appearance → Seasonal Themes switches each holiday on or off and can show any holiday now. Seasonal themes start off when the system asks for reduced motion or high contrast is on.
- Check for updates on a schedule: 30 seconds after the widget starts, every six hours, and on wake when a check is due. Builds that cannot update themselves (portable, macOS, .deb, Arch) show one notification for each new version instead of waiting for you to press Check, and a What's new link under the update buttons opens the release notes of the version you are running.
- Refresh installed language packs on their own after an upgrade, so new text appears in your language without finding the Update button. Nothing is requested while no pack is installed.
- Add a Home Assistant notifications switch under the alert list, which keeps Home Assistant's own notifications (new devices, repairs, updates) off the desktop while they still arrive in the bell, and Dismiss all in the notifications panel.
- Add a Show log file button that says what happened: it shows the path when it opened the file, and copies the path when no file manager could open it.
- Reorder Quick Access tiles without dragging: press Alt and an arrow key on a tile, or select a tile and then the tile whose place it should take. The move is announced to screen readers.
- Suggest the entity's real states while you type a Specific State alert, and accept them the way Home Assistant spells them ("Not home" becomes `not_home`). The alert dialog shows the current reading and explains what duration and cooldown do.
- Show a Mute button, muted by default, for live camera streams.
- Show alert notifications with the entity's icon, or the app icon when it cannot be drawn.
- Find a custom icon by its emoji name in your language. The icon picker searches the names and keywords Unicode CLDR gives every emoji in English, German, Spanish, French, Arabic, Hindi, and Chinese, so "Glühbirne" finds the light bulb and "germany" the German flag, and it reads each icon's name to screen readers.
- Add Cloud Sync, a paid alternative to folder sync: choose HA Desktop Widget Cloud as the sync app and sign in with Google or GitHub on each computer. It keeps the same merging, backups and optional encryption (with encryption on, the service cannot read your synced settings), and Settings shows the trial or subscription with Subscribe, Manage Subscription, Sign Out and Delete Account. New accounts can save settings free for 14 days, and the subscription is USD 24 a year, billed from the day you subscribe. Once the trial ends or a subscription lapses, changes from your other computers still download, and this computer's changes wait until you subscribe. The service itself is in `cloud-sync-service/`.

### Changed

- Give Restore dashboard a restore list of its own instead of the Undo history. Edits less than 30 seconds apart share one restore point, so a run of small changes no longer pushes older layouts out of the 20 it keeps. The layout they leave is kept once the dashboard has been idle for 30 seconds, so a profile sync or settings import that replaces it later cannot put it out of reach. Undo still steps back one edit at a time, and the restore points kept before the upgrade are still listed.
- Render 50 entities per page in Manage Quick Access and debounce searches across the full entity list.
- Redesign the main window after the project website: one pane of frosted glass in a cool slate, lighter tiles and cards with 14px corners, normal-case tile names, and Plus Jakarta Sans for the clock, temperature, and sensor values. The two primary cards share one pane and Quick Access pages are a segmented control.
- Draw tiles, the weather and clock cards, and the media card as clearly separate blocks in every window mode, over a slightly darker panel, so they no longer melt into a bright or busy wallpaper. Window opacity still makes the dashboard more see-through.
- Draw a solid panel on Windows 10 and Windows 11 builds before 22H2, which cannot blur the desktop behind the widget; before, they showed a thin tint over a sharp desktop. Windows 11 22H2 and later keep acrylic, macOS keeps vibrancy, and Linux keeps its tint. Settings says why Frosted glass is locked where it cannot work.
- Make the Settings panel nearly opaque on Linux, where the dashboard used to show through it.
- Rename the Settings Save button to Save and close, since saving has always closed Settings.
- Reorganize Settings into six pages on an icon rail (General, Appearance, Dashboard, Hotkeys, Alerts, Advanced) with grouped rows: labels and help on the left, controls on the right. Weather source moves to Dashboard, connection diagnostics to General, and updates to Advanced. Custom colors, language packs, the primary-card entity picker, and the icon editor sit behind disclosures.
- Restyle dialogs, control pop-ups, toasts, and the command palette to match, with slimmer sliders, chip-style presets, and quieter buttons. Buttons, fields, selects, sliders, and switches share one look everywhere, and the hotkey action and primary media player pickers are native selects.
- Show each tile's Controls action as a small sliders button in the tile corner. It stays visible and keyboard accessible.
- Rebuild the Quick Access page tabs: the pages scroll inside the bar without a scrollbar (also with the mouse wheel), the active page is always scrolled into view, and Add page stays in reach. In edit mode the rename, duplicate, and delete buttons are small glass circles that take their color on hover.
- Make text readable in both themes. Status messages, secondary text, and accent-colored text are solved separately for the light and the dark theme and reach 4.5:1 contrast on the surfaces they sit on, the light theme gets surface colors of its own, and the Background setting now tints the light window too. Indigo is slightly deeper so its white button text is readable.
- Show the connection dot as a hollow ring when disconnected and a solid dot when connected, and give text fields and off switches a visible edge.
- Match native context menus and macOS pop-up menus to the app's theme, and draw Windows and Linux dropdown lists and scrollbars in dark mode when the app is dark.
- Turn spell-check off. Text fields no longer underline words, the right-click menu no longer offers spelling suggestions or Add to dictionary, and on Windows and Linux the widget no longer downloads a spelling dictionary from Google. An earlier version left that dictionary in `session/Dictionaries` in the app data folder, and you can delete it.
- Hide the Follow Omarchy theme switch on desktops where it cannot turn on. While it is on, Settings shows the palette's mode, dims the Colors section with a note, and draws borders as soft hairlines.
- Translate everything the refresh adds, including the unavailable and empty states, the camera viewer, and pinned tile labels, and use sentence case for Settings labels. Wording is more consistent: English uses US spelling, German uses du throughout, and buttons and dialogs name what they act on ("Add Kitchen", "Disarm Home alarm"), which also gives screen readers distinct names.
- Give Manage Quick Access one scrolling list under the search box, quiet Remove buttons, a no-matches message, and the comparison graph action in the footer. The comparison graph editor gets a Done button.
- Show a proper empty state with an Open Settings button when Quick Access has no connection yet.
- Keep the camera viewer a fixed 16:9 frame, with a "Preview unavailable" message instead of a broken image, and a readable state and update time. Snapshot and Live are a pair, the picture stays while Live starts, a stream that shows no frame within 20 seconds falls back to the MJPEG stream, and the stream stops while the widget is hidden.
- Pick black or white text on accent-colored buttons per accent, so dark custom accents stay readable.
- Profile sync is no longer experimental. It merges section by section (Quick Access and layout, appearance, alerts, weather and media): a section changed on one computer reaches the others whatever their clocks say, and changes to different sections on two computers are both kept. When two computers change the same section, the newer change wins and the other is backed up.
- Each computer chooses its own sync scope. Pulling no longer switches this computer to another computer's scope, and pushing leaves the sections other computers sync untouched.
- Keep desktop pins, hotkeys, the open Quick Access page, text and control size, and Omarchy theme following on each computer instead of syncing them.
- Rebuild the Profile Syncing settings as rows like the rest of Settings, with a status line in plain sentences, the sections that differ named in the first-sync choice, and confirmations before Sync up and Sync down replace one side. The passphrase has a show/hide button and a confirmation field, backups say why they were taken, and conflict copies from OneDrive and iCloud Drive are recognized.
- Write version 3 of the sync file. 4.0 reads 3.x sync files and upgrades them on its first change; 3.x cannot read version 3 and stops rather than overwriting it, so update every computer.
- Hide the widget to the tray when you close it: the title-bar X, Ctrl+W (Cmd+W on macOS) and Alt+F4 all behave alike, and Quit is in the tray menu and the app menu. Packaged builds keep the Edit and Window menus and drop the invisible View shortcuts (Ctrl+R, F11, Ctrl+Shift+I, and Ctrl+0 and Ctrl+/-, which undid the text size setting).
- Name the product HA Desktop Widget everywhere: the window, the installer, the Windows Start menu and Desktop shortcuts (an install that used another name has them renamed on upgrade), notifications, and the tray tooltip.
- Add a new app icon, a rounded one with a margin that sits beside other apps in a Linux icon theme and on the macOS grid, a monochrome menu-bar icon for macOS, and a Windows tray icon that uses a frame of the right size for the display scale.
- Lay out every desktop pin family at its default 168x148 size so text and controls fit, in every language. The light and fan pins' On/Off switch is a power icon button, the sliders share one look, and a new pin opens in the first free spot instead of on top of the widget.
- Remove the media tile's hover marquee. Long titles end in an ellipsis and show the full text as a tooltip, and the media dialog wraps them.
- Format every value, date, and state through one locale-aware formatter. Numbers, units, percentages, times, and dates follow your language and the system's region, so a sensor reads the same on its tile, pin, palette, dialog, and alerts, binary sensors read by device class (Open/Closed, Low/OK), and the Time format default reads Automatic. Searches in Chinese, Arabic, and Hindi no longer match every entity.
- Match command palette searches on words and close matches instead of scattered letters, so "disarm" no longer lists pendant lights. An empty search lists recent commands, pages, and the page's own entities, a result with nothing to run says so instead of doing nothing, and a failed command shows Home Assistant's own reason.
- Use one hotkey model on every platform. Command, Super, Meta, and Win mean the same key, hotkeys show the keys as your keyboard prints them, Space, the arrows, and Shift+digit combos can be recorded, a conflict names the entity that already uses it, and macOS asks for Accessibility access only when you set a popup hotkey.
- Show a lock's own state with its own icon, ask before a tile click unlocks it, tint unlocked locks amber and a triggered alarm red, and let valves, humidifiers, and sirens toggle from their tiles and hotkeys.
- Show missing weather readings as `--` instead of `0°`, and open the weather picker with a plain click.
- Render Home Assistant's notifications with their Markdown, so bold text, lists, and links read as intended.
- Put the connection panel above Quick Access with the server's name, a waiting bar while connecting, and feedback when Retry did not help ("Still can't reach Home Assistant"). Stale values dim until the first state snapshot.
- Validate Settings forms in place: a bad Home Assistant address, folder, or passphrase gets a message under its field, and `homeassistant.local:8123/lovelace/0` is accepted as the server it points to. Connection failures say which kind they were, Disconnect asks first, and the restart prompts use the app's own dialogs.
- Open every dialog on one keyboard and focus layer: Escape closes only the top dialog, and focus starts on the first control and returns to where it came from. Toasts are limited to three, repeats fold into one, errors stay until dismissed, and they sit clear of buttons.
- Keep a minimum window size of 320x360 (scaled by the text size setting), and lay out dialogs, Settings rows, tiles, and toasts for narrow windows, enlarged text, and long German, French, Spanish, and Arabic labels.
- Show the window already themed: it appears once the saved settings are applied instead of flashing the default colors, and starting with `--hide` shows nothing at all.
- Keep the widget and its pins on a connected monitor: one left on an unplugged display moves to a connected one, and a pin returns to its saved place when the monitor does.
- Let the update line keep its result when Settings is closed and reopened, and open Settings on it from the tray's Check for Updates. The Check button now uses the Receive beta updates switch as shown.
- Make right-to-left and non-Latin text read right: switches, corner buttons, margins, arrows, and dividers mirror in Arabic, readings like "21.4 °C" stay in order, text from Home Assistant keeps its own direction, and Hindi, Arabic, and Chinese get letter-spacing and line heights that do not clip.
- Draw seasonal art clear of controls: corner art no longer sits behind a tile's Controls button, a dialog's close button, or the Settings rail, and the hats on the window title sit above the "H".
- Open the first-run starter on the room with the most controllable devices with sensible ones ticked, leave out Back on the first and last wizard steps, and offer Cancel while waiting for approval in the browser.
- Make weather effects crisp on high-density screens, and show a still scatter of rain and snow under reduced motion instead of an empty window.

### Fixed

- Refresh relative date labels at local midnight and after sleep, including date sensors pinned to the desktop, without waiting for Home Assistant state changes.
- Preserve saved Follow Omarchy theme choices when upgrading; enable the default only when no choice is stored.
- Keep a canceled Home Assistant sign-in from replacing the current connection while it waits for a settings save; a newer sign-in takes precedence.
- Restore the previous encrypted Home Assistant authorization and configuration if saving a replacement sign-in fails. A failed first sign-in leaves no new saved authorization.
- Recover settings saves and background profile sync after an update installer reports failure, including failures reported after the install request returns.
- Preserve zero and fractional temperature setpoints from desktop climate pins instead of substituting the previous target or rounding to one decimal place.
- Close unused artwork redirect responses promptly, so a stalled redirect body cannot leave its connection open or raise an unhandled stream error.

- Preserve existing pages and omitted settings when applying partial companion profiles. Include weather/media selection and tile spans in the profile round-trip, while keeping UI scale and Omarchy theme following local. A profile applied from Home Assistant can be undone from Undo and Restore dashboard.
- Serialize companion commands and share the result of duplicate in-flight deliveries. Stop obsolete session initialization and send an initial layout snapshot to each new session. Retry a companion session that failed to start, and accept commands from a computer whose clock runs a little ahead of Home Assistant.
- Guard unavailable and unsupported media, fan, to-do, and hotkey actions. Read-only to-do lists no longer expose writes; live task counts and sensor detail values stay current.
- Clear device caches and close detail dialogs when changing Home Assistant accounts/servers, and discard responses belonging to the old connection.
- Keep numeric/select/vacuum tiles actionable and unsupported domains explicitly read-only. Preserve a zero climate temperature.
- Follow visual arrow order in RTL, expose tile values to assistive technology, and allow Enter/Space to capture named hotkeys with cancellation/conflict focus recovery.
- Offer calendar retry/refresh and show its seven-day event window.
- Make automation hotkeys set to Toggle enable or disable the automation; they previously sent no command.
- Refresh alert state after reconnecting, so an ended threshold condition can alert again and state-change alerts use the current reading as their baseline. A "front door open for 10 minutes" alert no longer keeps counting while the connection is down.
- Let alerts report an entity that goes offline. An exact-state alert for `unavailable` or `unknown` never fired, and a state-change alert only spoke up when the entity came back. A state-change alert now tells you when the entity goes unavailable or unknown, once it has stayed that way for 30 seconds and at most once every 15 minutes per entity; coming back is announced only if the entity returns as something other than it was. A switch on the alert, Notify when unavailable or unknown, turns this off.
- Keep a specific-state or threshold alert from repeating when its entity drops out for a moment, after a Wi-Fi blip or while Home Assistant restarts, and comes back still in the alerted state. A condition that already holds when the widget starts, or when the alert is saved again, is not announced on the entity's next update either. It alerts once the condition has ended and returned.
- Offer Add Hotkey in a tile's menu only on entities a hotkey can control. On a sensor, camera, thermostat or media player it saved a shortcut that did nothing and never showed in Settings → Hotkeys. Such a shortcut no longer holds its keys. Settings → Hotkeys lists it with a Clear button, as it does a hotkey whose entity Home Assistant no longer has, and the tile menu has Remove Hotkey. Covers, valves, locks, humidifiers and sirens, whose hotkeys the tile menu could always set, now show in Settings → Hotkeys too. A lock's hotkey either locks or unlocks, with no toggle, and an Unlock hotkey brings the widget up and asks first, as a click on a locked tile does; a lock hotkey saved as a toggle before now locks. A cover's or valve's hotkey can toggle, or only open, or only close. A desktop that lists the widget's hotkeys in its own shortcut settings (KDE, GNOME) names each one for what it does, such as Unlock or Brighten; every hotkey but Turn on and Turn off was called Toggle there.
- Open the command palette with Ctrl+K (Cmd+K) on Cyrillic, Arabic, Greek, and Hebrew keyboard layouts.
- Show alerts whose entity is gone in Settings → Alerts, under the entity id with an Unavailable mark, so they can still be edited and removed.
- Frosted glass now actually blurs on Hyprland. The widget asks Hyprland to blur its own surface; before, it was only tinted, because an app cannot blur the desktop behind itself on Linux. Omarchy ships with Hyprland's blur off, so Settings → Appearance → Window Effects says so and offers a button that turns blur on for the widget alone. The button leaves every other window unblurred, and the same button turns it off again.
- Update the packaged Electron runtime within version 43 to include current security fixes, and refuse artwork addresses that reach private networks through IPv6 forms such as NAT64 and 6to4.
- Show calendar event descriptions as text in the calendar dialog. Descriptions that arrive as HTML, as Google Calendar's do, showed their tags.
- On Hyprland, a widget brought forward from the tray, the Omarchy bar, or the popup hotkey no longer drops behind your windows as the pointer crosses them on its way to it. It lowers once the pointer moves off to something else.
- Stop a settings change from overwriting another computer's newer sync change that had not arrived yet, and stop a computer whose clock runs ahead from undoing other computers' changes.
- Refuse to write the sync file unencrypted, or with an old passphrase, from a computer whose encryption settings no longer match it; say what to change instead.
- Fix turning on sync encryption for a profile that already syncs, which failed on Linux with a working keyring, and joining a file another computer encrypted. A damaged or wrong-sized sync file is reported and left alone, file-system errors get plain sentences, and a first sync no longer asks about a "changed folder".
- Keep background sync running after a failed first sync at login, such as when the sync folder is not mounted yet.
- Keep your synced edits when the sync folder hands back an older copy of the file, as after a restored version, a computer that was offline uploading its old file, or the losing side of a Dropbox, OneDrive, or Syncthing race. The older copy no longer replaces what you changed: this computer's version is written back, the old one is backed up, and Settings says the file held an older copy instead of reporting that both computers changed it.
- Stop instead of starting over when a sync file this computer has synced with goes missing, as it does when a drive is not mounted, the provider removed the local copy, or its sync app is stopped. Sync used to write a new file holding only this computer's settings, which then replaced the real one on your other computers. Sync up creates the file again when you mean to.
- Flush the sync file to disk before replacing it, so a crash or power cut cannot leave it empty or cut short, and give its temporary file a name that starts with a dot, which macOS and Linux file browsers hide. Temporary files an interrupted write left in the sync folder, including the visible ones earlier versions wrote, are deleted once they are an hour old.
- Keep backups of edits a sync threw away longer: the newest 20 and anything from the last 30 days, up to 100. A backup like that is taken when a conflict, an older copy of the file, Sync up, or Sync down replaces your changes. Routine backups still keep the last five, which an edit lost to a conflict used to fall out of after five ordinary syncs.
- Say an encrypted sync file is damaged, rather than that the passphrase is wrong, when the file was cut short.
- Read a sync file that looks damaged once more before offering to replace it when sync is turned on, so a file the provider is still downloading is not taken for a broken one.
- Stop a computer whose clock runs a few minutes behind from having its real edits pushed back as older copies, and stop one pull from a computer whose clock runs ahead from stamping every later edit here ahead too.
- Keep changes another computer made while Settings was open when you save, and refuse to write a sync file larger than every computer will read.
- Quit cleanly when Linux shuts down, restarts, or logs out, instead of holding up the session until the system kills the widget. The settings are saved first, and the widget never stops on a save-error dialog during shutdown.
- Show which Quick Access tile has keyboard focus. The focus outline was clipped by the tile and never visible.
- Show an unavailable camera preview tile as a dimmed tile instead of a black block with orange text, and keep the camera's live view visible after a failed snapshot.
- Say when an entity is unavailable in its pop-up and disable every control, including climate modes and presets, instead of showing "Off". A fan without speed control can now be turned on and off from its pop-up.
- Keep "on" tiles, selected tabs, switches, sliders, and swatches visible in Windows High Contrast mode and the Readable preset, and make the Readable preset's on and selected states stand out.
- Fix the custom color editor: the red, green, and blue boxes work, typing a hex code keeps what you typed, and an invalid code is flagged instead of saving the previous color.
- Stop Enter on a focused Cancel from confirming a destructive action, and show Delete graph's confirmation in front of the editor instead of behind it.
- Keep camera tiles working: each hidden or reconnected camera stream used to leave a connection open until the app exited, and about six of them stalled every other camera and artwork request. Cameras refresh promptly when Home Assistant comes back, instead of showing a stale frame for up to five minutes.
- Show entities that name an `mdi:` icon with that icon instead of a generic one.
- Fix the Check for updates button hanging when it found an update, and say so when quitting to install one fails.
- Fix "Restart now" inside a Linux AppImage, which quit the app and left no window.
- Make desktop pins send the current value: a select pin steps through its options, number pins send the right number, a rejected command puts the pin back to the real state, and a thermostat pin on a Fahrenheit install reads °F.
- Fix desktop pin resizing and placement: resizing keeps the opposite edge in place at any text size, the arrow keys resize a pin from its handles, and pins on Sway, niri, and river are placed instead of piling up in one corner.
- Follow artwork redirects, which failed with "Redirect was cancelled" and could raise a native error box.
- Keep the Linux keyring warning to once per session and say what is missing. Settings → General says so for as long as no keyring is unlocked: in a notice, or in the line above the token field while the token has to be entered again. Saving a token typed in again while there is still no keyring says that it was not saved either.
- Stop a favorite that Home Assistant no longer reports from showing a stale "On / 50%": after a minute it becomes unavailable on its tile, pin, and tray, without raising a false alert.
- Show waiting indicators that keep moving under reduced motion, so a waiting bar no longer looks finished, and keep error and warning toasts free of the inline error box styling.
- Keep sensor charts clear of the reading and draw them with a uniform line, and keep a sensor with a long history fast: tile charts draw at most 240 points and still show spikes.
- Keep the climate, media, light, fan, and cover pop-ups open and in place when their entity changes, without replaying the opening animation or moving focus: they follow the entity through deletion, and a slider shows the value the device settled on after a drag.
- Show the comparison graph's hover tooltip beside the pointer with the crosshair exactly under it, and show every graph's latest values when two report at once.
- Keep tile names, states, and readings readable: a tile always shows its whole name, wrapping it and growing to fit in every layout, including compact, a long reading shrinks before it is cut, and tiles in a row start at one height.
- Fix the Omarchy bar panel: a tile named like markup shows as typed, one changed reading updates one tile, a stopped widget shows as stopped within seconds instead of "Connected", and the panel scrolls to the highlighted tile and has keyboard controls. Its text is translated.
- Close open device dialogs when the interface language changes, and show the update button and status in the new language.

### Beta features

- Live tray values remain available only in numbered beta builds. They include per-entity short
  names and Windows/Linux icon colors, full macOS menu-bar values, localized state labels,
  one-second timer countdowns while hidden, and stale-reading protection after disconnects,
  sleep, and renderer failures. Stable builds keep these preferences without showing the feature.

## [4.0.0-beta.19] - 2026-10-11

This beta adds Cloud Sync and makes folder Profile Sync more reliable. It is a testing release;
4.0.0 stable has not been published.

### Added

- Cloud Sync keeps your settings in sync on every computer without a sync folder. In **Settings → Advanced → Profile Syncing**, choose **HA Desktop Widget Cloud** as the sync app and sign in with Google or GitHub on each computer.
- It has a 14-day free trial, then costs USD 24 per year through Stripe. Subscribe and Manage subscription open Stripe's own pages.
- It keeps the same merging, backups and optional encryption as folder sync. With encryption on, the service stores only data it cannot read.
- If the trial or subscription ends, changes from your other computers still download; your own changes wait until saving is possible again.
- Sign out, sign back in to carry on, or delete the account. Deleting cancels any subscription first and keeps the settings on your computer.
- Folder sync stays free and needs no account. See the [terms](https://hadesktopwidget.com/terms) and [privacy policy](https://hadesktopwidget.com/privacy).

### Fixed

- An older copy of the sync file (a restored version, an offline computer uploading its old file, or the losing side of a Dropbox, OneDrive or Syncthing conflict) no longer undoes edits that had already synced. The older copy is backed up instead.
- A computer whose clock is wrong no longer wins every conflict.
- Backups of edits a sync replaced are kept for 30 days instead of being pushed out after five routine syncs.
- A sync file that disappears (an unmounted drive, an evicted iCloud or OneDrive file) is no longer silently recreated with only one computer's settings. Sync up creates it again.
- The sync file is written to disk safely before it replaces the old one, and leftover temporary files are cleaned up.
- A damaged encrypted file is reported as damaged instead of "passphrase does not match".
- A file that is still downloading when sync is turned on is read again before you are offered to replace it.

### Testing focus

- Cloud Sync on two computers: sign in, change a setting on each, and confirm both arrive. Try it with encryption on.
- Subscribe from Settings, then return to the app and check it shows as subscribed. Open Manage subscription.
- Sign out and back in on one computer, and check it carries on syncing.
- Folder sync: two computers on Dropbox, OneDrive, iCloud or Syncthing, with edits on both while one is offline.

Please report problems on [GitHub Issues](https://github.com/Robertg761/HA-Desktop-Widget/issues).

## [4.0.0-beta.17] - 2026-10-09

This beta includes the five fixes merged after beta.16. It is a testing release;
4.0.0 stable has not been published.

### Fixed

- Keep a canceled Home Assistant sign-in from replacing the current connection while it waits for a settings save; a newer sign-in takes precedence.
- Restore the previous encrypted Home Assistant authorization and configuration if saving a replacement sign-in fails. A failed first sign-in leaves no new saved authorization.
- Recover settings saves and background profile sync after an update installer reports failure, including failures reported after the install request returns.
- Preserve zero and fractional temperature setpoints from desktop climate pins instead of substituting the previous target or rounding to one decimal place.
- Close unused artwork redirect responses promptly, so a stalled redirect body cannot leave its connection open or raise an unhandled stream error.

### Testing focus

- Reauthorize with Home Assistant, cancel and retry sign-in, and confirm the selected connection survives a restart.
- Change a desktop thermostat pin to zero or a fractional temperature supported by your device, and compare its target with Home Assistant.
- Exercise the Windows installer or Linux AppImage update path with a disposable profile. If installation fails, settings and profile sync must remain usable.
- Open media artwork that redirects and check that subsequent artwork continues loading.
- Test a backed-up 3.x profile upgrade, encrypted folder sync between two computers, sleep/reconnect, desktop pins, and the deployed companion/panel.

See the [beta verification record and reporting checklist](https://github.com/Robertg761/HA-Desktop-Widget/blob/v4.0.0-beta.17/docs/testing/RELEASE-4.0-BETA-17.md).
Live tray values remain beta-only; the stable release will use the regular tray.

## [3.11.0] - 2026-09-24

This release collects everything from the 3.11.0 betas, plus a round of fixes from pre-release
testing. If you are coming from 3.10.0, your pages, pins, hotkeys, alerts, theme, and Home
Assistant connection carry over unchanged.

### Added

- Guided setup after connecting. Pick a Home Assistant room or choose devices, and the widget
  builds your first page from them. You can skip it and do it later from the empty dashboard.
- Quick Access pages built from Home Assistant rooms, with device search and a preview. Controllable
  devices are pre-selected. Child devices from Home Assistant 2026.9 appear in their parent
  device's room.
- A command palette (Ctrl+K) that runs device actions, lock and unlock commands, scenes, scripts,
  and page switches. The devices you used last are listed first, also after a restart.
- Alert rules with numeric thresholds, conditions that must hold for a set time, notification
  cooldowns, and quiet hours. A rule notifies once per match instead of on every update.
- Undo for dashboard edits, and a restore list of the last 20 layouts in Advanced settings. A
  layout replaced by Undo stays in that list.
- Connection diagnostics with a report you can copy. It includes the app, OS, and Home Assistant
  versions and recent outages, and leaves out credentials, URLs, and entity data.
- 1-hour, 6-hour, 24-hour, and 7-day periods in the sensor detail chart, with minimum, maximum,
  and average values.
- A text and control size setting and a readable preset with high contrast and opaque panels.
- A visible Controls button on light, climate, fan, cover, and media tiles. Keyboard users can also
  press Shift+Enter on a tile.
- An optional "Hide to tray when focus is lost" setting under General. It is off by default and
  leaves desktop pins and Linux desktop-layer windows visible.
- Live connection status on desktop pins.
- On Linux, optional live Omarchy theme following, a Hyprland shortcuts panel with Lua and legacy
  Hyprlang bindings and activation status, a popup shortcut check during first-run setup, and an
  Arch Linux package with a stable launcher and `--show`, `--hide`, and `--toggle` commands.

### Changed

- Almost all of the interface can now be translated, including device dialogs, desktop pins,
  Settings, menus, and error messages. The German, Spanish, French, Hindi, Chinese, and Arabic
  language packs cover all of it. Numbers use the decimal separator of your language, and
  measurements of 1,000 or more get thousands separators, as in Home Assistant.
- Appearance settings in Settings preview live and are saved with Save. Cancel or Escape reverts
  them. Language, popup hotkey, and entity hotkey changes still apply immediately, and Settings
  now says so.
- The light, cover, fan, climate, and media dialogs follow changes made in Home Assistant while
  they are open. The media dialog's title and artist follow the current track, and its progress
  timer only runs while media plays and the window is visible.
- Entity states use the same names everywhere, for example "Away" instead of "Not_home" and
  "Heating" instead of "Heat". Unavailable sensors show "Unavailable" instead of
  "unavailable °C". Alert messages use these names too.
- Cover, lock, and fan tiles show their state. Calendar tiles show "All day" for all-day events
  and times without seconds.
- Heating and cooling sliders in heat/cool mode share one scale with its limits shown.
- Turning a light back on from its dialog restores its last brightness.
- Shift+Enter and the Controls button only open controls. They never toggle a device or unlock a
  lock. Locks and alarm panels in the command palette only act through their named commands.
- Connection problems show one notification per outage, in plain wording, instead of repeating
  every minute.
- The Primary Cards picker shows 50 entities per page and waits for a pause in typing before
  filtering.
- Desktop pins grow with the text and control size setting.
- In the command palette, unlock and disarm commands only appear when you type them, and choosing
  a lock or alarm panel itself highlights its command instead of acting on it.
- Primary buttons keep their accent color in the readable preset, so selected choices stand out.
- Light-theme keyboard focus rings are darker, so they stay visible on white.

### Fixed

- On Linux, moving or resizing the widget or a desktop pin is now saved. Before, only Hyprland's
  desktop-layer mode saved positions.
- Home Assistant authorization refreshes, about every 25 minutes, no longer cancel alerts that are
  waiting on a condition duration, reset alert cooldowns, or reconnect the widget.
- Expired or revoked Home Assistant authorization now shows a "Reconnect with Home Assistant"
  prompt. Before, the widget blamed a token the user never entered, showed "Setup Required", or
  reopened the welcome wizard. After sleep, the widget refreshes authorization before it
  reconnects.
- Starting the widget while Home Assistant is down shows the disconnected state and recovers on
  its own.
- Waking the computer or reconnecting to a network no longer tells Home Assistant authorization
  users to configure a token, and a saved authorization that can't be read asks you to reconnect
  instead of retrying forever.
- First-run setup checks the URL before it continues and before it opens the browser, so an
  unreachable address fails right away. Leaving setup for Settings cancels a waiting
  authorization, and pairing with a different URL starts over. Setup skips the room step when you
  already have pages.
- Keyboard focus rings are visible on tiles and primary cards. Focus stays inside dialogs after
  actions like Refresh or ticking a to-do item, Escape closes Settings, Manage Quick Access, and
  the weather picker, and the setup wizard keeps focus and accepts Enter.
- Copy report in connection diagnostics and Copy in the Hyprland shortcuts panel copy to the
  clipboard.
- Escape closes the command palette, hotkey capture, or camera preview on top instead of the dialog
  underneath, and notifications no longer cover a dialog's buttons.
- Heating and cooling sliders keep the value you are dragging while Home Assistant updates.
- Calendar tiles read event times in Home Assistant's time zone, and calendar and history times no
  longer show seconds.
- Right-to-left languages keep numbers, units, and media controls in reading order.
- The weather card opens its entity picker from the keyboard, and the picker shows weather icons.
- Device search in the room picker filters the list.
- The fan dialog keeps your latest speed when an earlier request fails.
- Seek buttons appear only for media players that support seeking.
- A sensor chart that fails to load no longer shows the previous period under the new label, and a
  single reading draws a line to now.
- Undo returns to the page you were on. Deleting the page you're viewing opens its neighbour
  instead of "All". Guided setup fills the empty first page instead of adding another one.
- Desktop pins are readable in the light theme, and their connection message fits small pins.
- The readable preset keeps the Settings title, sliders, and media controls readable at every size.
- The command palette no longer offers to switch to the page you are on.
- Removing the language pack you are using switches the interface back right away, and a failed
  language pack list shows its error once.
- Settings no longer reports a Start at login error when that option is unavailable. The Omarchy
  theme option is hidden on systems without Omarchy.
- Messages about the optional desktop companion integration are logged once per connection
  instead of on every page switch.
- Quick Access shows every entity in a page instead of stopping after twelve.
- Stop and power-off actions cancel queued cover and light slider commands, including on desktop
  pins, and a late failed request no longer undoes a newer action.
- Climate dialogs and pins support separate heating and cooling targets in heat/cool mode, and
  temperature labels use Home Assistant's unit when the entity has none.
- All-day calendar events keep their dates. Failed to-do loads show Retry, and retrying does not
  repeat an item you already added.
- On/off-only lights no longer show brightness controls.
- On Hyprland, the widget keeps your animation settings while dragging, keeps binds written for the
  old `ha_desktop_widget:` portal id working, and accepts portal targets that need a compositor
  binding. Shortcuts recover when the portal starts late or restarts.
- On Linux, AppImage updates repair app menu launchers and start-at-login entries that point at an
  old file, and a test or second installation no longer overwrites them. Desktop pins keep
  separate positions, and placement recovers after monitor changes.
- Switching Quick Access pages is faster. It no longer rebuilds hidden pickers, reapplies the theme,
  or loads chart history one tile at a time.

## [3.11.0-beta.3] - 2026-09-14

### Added

- Optional live Omarchy theme following, with custom colors preserved when disabled.
- A Hyprland shortcuts panel with selectable Lua and legacy Hyprlang bindings, a Copy button, and activation status.
- Optional Hide to tray when focus is lost. Desktop pins and Linux desktop-layer windows remain visible.
- Arch packaging support for future stable releases, including a stable launcher command. This beta ships the existing AppImage and Debian packages on Linux.

### Fixed

- Preserve Hyprland's global animation settings. The widget now uses compositor cursor coordinates for dragging in native Hyprland layer mode.
- Keep desktop pins at separate saved positions and raise only the main widget for popup shortcuts. Restore placement when moving between outputs and clamp it to the usable monitor area.
- Accept Hyprland portal targets that require a compositor binding and use the canonical application ID. Existing bindings using `ha_desktop_widget:` must switch to `com.github.robertg761.hadesktopwidget:`.
- Preserve working and custom Linux autostart entries when another installation or isolated test profile is launched.
- Report unsupported desktop-layer controls accurately, stop continuous idle indicator animation, and prevent inherited helper sockets from interfering with application restarts.
- Avoid an early profile-sync status error during renderer startup and preserve inline text colors when Omarchy theme following is inactive.

### Verification and limits

- Local verification passed 1,651 JavaScript tests and five Rust tests, packaged Hyprland checks, simulated connection recovery, and isolated encrypted credential persistence checks.
- Physical monitor hotplug, fractional scaling, dragging with stock animations, suspend/resume, and sustained camera workloads still need hardware validation. Native Sway, niri, and older-Hyprland behavior remains unverified.

## [3.11.0-beta.1] - 2026-09-10

### Fixed

- Stop and power-off actions cancel queued cover and light slider commands, including desktop pins. Older failed requests no longer undo feedback for newer actions.
- Quick Access displays every entity saved in a view instead of silently hiding tiles after the twelfth.
- Climate dialogs and desktop pins support separate heating and cooling targets in heat/cool mode, with bounds validation and rollback when a command fails.
- Climate temperature labels use Home Assistant's configured unit when the entity does not specify one.
- All-day calendar events retain their calendar dates and display the exclusive end date correctly.
- Failed to-do loads show an error and Retry button. Retrying a refresh does not repeat a successful add or completion.
- Primary device cards support keyboard focus and Enter/Space activation. Shift+Enter opens device controls from primary cards and Quick Access.
- On/off-only lights show power controls without unsupported brightness sliders or presets.
- Updated bundled and downloadable language catalogs for the new controls and error messages.

### Testing

- Added regression coverage for rapid control actions, late failures, thermostat ranges, keyboard access, larger views, calendar dates, and to-do retries.

## [3.10.0] - 2026-09-09

### Added

- Native desktop-layer placement on supported tiling Wayland desktops, including Hyprland, Sway,
  niri, and river. The widget can sit beneath tiled windows, move between monitors from the tray
  menu, remember its position, and temporarily rise above windows through the popup hotkey.
- Numeric sensor tiles can show a line chart, a gauge with automatic or custom limits, or no chart.
- Bundled German translations and a downloadable German language pack, with automatic selection
  on German systems and German date, time, and number formatting.
- A GitHub Sponsors dialog in Settings for one-time or monthly support, with preset and custom
  donation amounts.

### Changed

- Clearer update-check messages for connection failures, unavailable release information, and
  corrupted downloads.
- Tile Settings fits narrow windows and translated button labels without clipping, and exposes
  its dialog name to assistive technology.
- Updated downloadable language packs. Downloaded translations can override bundled translations,
  with bundled fallback after removal or corruption.
- Live entity values in the system tray are explicitly beta-only. The normal application tray
  and its window controls remain available in stable builds.

### Fixed

- Hyprland dragging no longer jumps or accelerates because of layer animations, including after
  theme or monitor configuration reloads.
- AppImage updates keep start-at-login entries pointing to the current executable and adopt
  entries left under an older filename. Development and test runs cannot overwrite installed
  startup entries.
- Linux desktops with a working Secret Service keyring can securely store Home Assistant
  credentials even when Chromium does not recognize the desktop environment.
- First-run authorization recovers after errors and cancels an in-progress connection when
  navigating back, preventing disabled controls and stuck setup attempts.
- Updated AppImages replace an older Wayland helper even when the replacement binary has the
  same file size.

## [3.10.0-beta.8] - 2026-09-04

### Added

- Tray entity icons: any Quick Access entity can be shown in the system tray as its own icon
  with its live value (battery percentage, temperature, ON/OFF, timer countdown, and more), via
  the tile context menu or the tile settings dialog. Windows and Linux render a compact value
  icon at every tray scale factor; macOS shows the value as menu-bar text. Requested in
  discussion #17.
- Per-tile chart type for numeric sensor tiles: keep the line chart, switch to a gauge, or hide
  the chart. Gauge ranges are derived from the sensor's unit, `min`/`max` attributes, device
  class, or recent history, and can be overridden with a custom minimum and maximum.

### Fixed

- Linux autostart repair now skips development, unpackaged, and smoke-test runs so they cannot
  overwrite the installed app's start-at-login entry.
- AppImage helper caching now compares file contents, ensuring an updated Wayland helper replaces
  an older binary even when both files have the same size.
- Timer tray icons now refresh promptly when a timer stops, pauses, or becomes unavailable,
  without waiting for the next countdown refresh.
- Layer-shell tests now respect the host's compositor environment, allowing the suite to run
  from a Hyprland session.
- Linux (Hyprland): the widget no longer flings around while being dragged. Hyprland animates a layer surface's position through the `layersIn` animation node, which distros like Omarchy configure explicitly, so disabling only the parent `layers` node left the animation on and turned every drag into a feedback loop. The app now disables `layersIn` as well and repeats the tweak after every Hyprland config reload (editing the config, nwg-displays rewriting `monitors.lua`, a theme change), which otherwise restored the animation.

## [3.10.0-beta.1] - 2026-08-27

This beta begins the 3.10.0 feature cycle with native desktop-widget behavior on tiling
Wayland compositors.

### Added

- Added automatic `wlr-layer-shell` support for Hyprland, Sway, niri, river, and other supported
  tiling compositors, allowing the widget to render below tiled windows on the desktop layer.
- Added a bundled, patched `windowtolayer` helper and the Linux build/release plumbing required to
  compile and package it with a pinned Rust toolchain.
- Added temporary popup elevation to the compositor overlay layer, including matching restore and
  toggle behavior for layer-shell surfaces.
- Added a tray menu for moving the widget between monitors, with saved output selection and
  graceful handling of disconnected monitors.
- Added pixel-exact layer-shell dragging, persistent positions, reset-position support, and
  Hyprland layer-animation handling.
- Added a standalone project website with feature information, setup guidance, downloads, app
  screenshots, and weather-effect previews.

### Changed

- Layer-shell startup now validates helper readiness, protects against stale sockets and process
  races, preserves the single-instance lock during restarts, and records helper diagnostics.
- Added environment overrides for layer-shell activation, anchor, margins, output, layer, helper
  path, and drag animation behavior.
- Reorganized development and documentation assets, including moving testing documentation under
  `docs/` and the weather gallery under `development/`.
- Improved release CI to cancel remaining jobs after failures and to build and verify the Linux
  helper before packaging.

## [3.9.1] - 2026-08-14

This stable release promotes the dashboard polish and light-state fixes validated in the 3.9.1
beta.

### Changed

- Refined the dashboard design system with consistent typography, spacing, radii, motion, stacking,
  and contrast across the main widget and dialogs.
- Added animated open and close transitions across Settings, Quick Access, notifications, camera,
  media, entity, brightness, climate, fan, cover, alert, confirmation, and hotkey dialogs, while
  respecting reduced-motion preferences.
- Improved toast notifications with status icons, click-to-dismiss behavior, accessible
  announcements, and reliable placement above loading overlays.
- Replaced text close glyphs with reusable SVG icons, improved empty states, and restored focus
  after dialogs close.
- Updated the Arabic, Spanish, French, Hindi, and Simplified Chinese locale packs for the new and
  revised interface text.
- Internal: stylesheet design-token linting now runs in Windows and Linux CI.
- Internal: stable releases now require and publish the matching `CHANGELOG.md` section, while
  undocumented nightly prereleases retain generated-note fallback behavior.

### Fixed

- Optimistic light state and brightness updates no longer flicker or revert when Home Assistant
  sends stale or out-of-order state changes during a toggle or brightness adjustment.
- Camera dialogs now report loading state consistently and close cleanly through the close button
  or Escape key.
- Linux launchers now use the app's stable desktop identity for their filename and
  `StartupWMClass`, allowing desktop environments to associate running windows with the installed
  application entry reliably.
- Refreshing an isolated development profile from production no longer allows a development
  disconnect to revoke the production Home Assistant session.

### Security

- Inter and Plus Jakarta Sans are bundled locally for both the desktop and Home Assistant panel
  builds. The renderer no longer contacts Google Fonts, and its Content Security Policy no longer
  permits remote font loading.
- Updated the locked development and build dependency tree to patched `brace-expansion`,
  `fast-uri`, `nanoid`, and `undici` releases.

## [3.9.0] - 2026-08-10

This is the stable 3.9.0 release, consolidating the 3.9.0 beta series.

### Added

- Home Assistant browser authorization can be cancelled: a **Cancel** button appears next to the
  connect button while the app waits for the browser, aborts the loopback callback listener in the
  main process, and returns Settings to its previous state instead of leaving the request pending
  until the five-minute timeout.

- The HA Desktop Widget Companion connection now advertises and executes the `apply_profile`
  command: Home Assistant can push a named, revision-controlled profile (appearance, primary
  cards, Quick Access pages and tiles, comparison graphs, custom icons, tile options, opacity,
  and frosted glass) that the desktop validates, normalizes, and persists through the normal
  config pipeline.
- `src/profile-schema.js` defines the canonical profile schema (version 1) shared with the
  companion integration, including the section allowlist and per-section normalization.
- The desktop records the applied profile identity in config (`haProfile`) and reports
  `active_profile_id` and `profile_revision` through companion state so Home Assistant can
  detect revision drift.

- `npm run build:panel` builds the Home Assistant panel preview: the real widget renderer
  (ui.js, the shared stylesheet, MDI icons) packaged as an iframe page whose widget skeleton is
  extracted from index.html at build time so the preview and the desktop cannot drift. The
  bundle ships inside the companion integration and runs read-only against live Home Assistant
  entities, with camera and artwork tiles resolved through Home Assistant's own image proxy.

### Changed

- Internal: unpackaged development runs (`npm run dev` and friends) use their own persistent
  profile, `<userData>-dev`, instead of the installed widget's. The single-instance lock lives
  in the profile, so a dev launch used to hand off to a running installed widget and exit
  immediately; now the two run side by side. The dev profile is seeded from the production
  `config.json` (and the `xwayland-unavailable` marker) on first use, and dev-run config
  changes no longer touch the real profile.
- Internal: the browser-safe renderer modules (Quick Access tabs, comparison graphs, primary
  cards, icons, utils, i18n, state, the profile schema, and friends) moved into a workspace
  package, `packages/widget-renderer` (`@hadw/renderer`), consumed by the app through
  re-export shims. Renderer access to Electron-only features (config persistence, debug
  logging, entity context menus) and all `ha://` media URL construction now route through an
  injectable `RendererHost`, so the same modules can later run inside the Home Assistant
  panel preview. No user-visible behavior change.

### Fixed

- The popup hotkey brings the widget to the front again on KDE Plasma running the native
  Wayland backend. Wayland gives the app no way to raise or focus a window that is already
  on screen (`moveTop`, `setAlwaysOnTop`, and `focus` all silently do nothing there), so the
  hotkey looked dead whenever the widget was visible but behind other windows. The popup
  presenter now also asks KWin over its D-Bus scripting interface to activate the window by
  its stable title, which raises and focuses it in place — the window keeps its position
  instead of being re-placed the way a hide/show cycle would. On compositors without that
  interface (GNOME, wlroots) the request is a harmless no-op and behavior is unchanged;
  X11/XWayland, Windows, and macOS keep their existing raise path.

### Security

- Profiles are configuration data only: unknown sections are dropped, machine-local settings
  (credentials, hotkeys, window geometry, desktop pins, profile sync, updates) can never be set
  by a profile, and unsupported profile schema versions are rejected with a failed
  acknowledgement.

## [3.9.0-beta.1] - 2026-08-02

This beta introduces native Home Assistant authorization and the first compatible client for the
HA Desktop Widget Companion integration.

### Added

- Browser-based Home Assistant authorization uses a temporary loopback callback so normal setup no
  longer requires users to create or paste a long-lived access token.
- The optional HA Desktop Widget Companion connection registers a stable random installation ID,
  reports online, visibility, and current-page state, and receives `show`, `hide`, `toggle`, and
  `switch_page` commands from Home Assistant.
- First-run setup and Settings now expose connection progress, reconnect, sign-out, and desktop-name
  controls for the native authorization flow.

### Changed

- Long-lived access-token entry remains available only as an advanced compatibility fallback.
- OAuth access tokens stay in memory. The refresh token is persisted separately through Electron's
  OS-protected encryption API and is refreshed before expiry.

### Security

- Native authorization validates a 256-bit, single-use state value, binds its callback server to
  `127.0.0.1`, validates the callback origin, applies a bounded timeout, and rejects oversized token
  responses.
- Companion commands use only the authenticated Home Assistant WebSocket connection and an explicit,
  bounded allowlist. Expiry checks, command deduplication, and acknowledgements prevent stale or
  repeated execution; there is no arbitrary process, filesystem, URL, JavaScript, or generic IPC
  command surface.

## [3.8.0] - 2026-07-31

This is the stable 3.8.0 release, consolidating the 3.8.0 beta series.

### Added

- Packaged smoke-test mode now uses an isolated temporary profile, opens the real
  window and tray, waits for a trusted renderer-ready handshake, and cleans up its
  profile. CI exercises the packaged Windows, macOS, and Linux applications with
  bounded timeouts.
- Electron sessions now use a default-deny permission policy. Only top-level
  notifications from the trusted local renderer are allowed; media capture, display
  capture, hardware devices, and chooser-based grants are rejected.
- Profile Sync key and encryption changes now use a recoverable, exact-envelope
  transaction with OS-encrypted old and new credentials, endpoint and remote-identity
  checks, identity-checked replacement, and restart recovery at every commit boundary.

### Changed

- Entity tiles now adopt explicit Material Design icons supplied by Home Assistant,
  while preserving user icon overrides and the existing domain icons as fallbacks.
- Release automation now requires a successful CI run for the exact release commit,
  validates tag ancestry and identity, checks out the validated SHA for every build and
  publish job, and revalidates the remote tag immediately before publication. Nightly
  and tag entry points dispatch the immutable tag rather than a mutable branch.
- In-app update installation is limited to the Windows installer and Linux AppImage.
  Portable, macOS, and Linux deb builds now use a truthful GitHub Releases download
  flow; macOS remains ad-hoc signed and is not notarized.
- Arabic, Chinese, French, Hindi, and Spanish packs are complete for the current
  English catalog, include command/control accessibility text, and can recover safely
  from missing, stale, or invalid downloaded packs.
- Packaged applications include the project MIT license and exclude development-only
  climate fixtures. Development dependency overrides were tightened so full and
  production audits can be evaluated separately.

### Fixed

- Configuration mutations are serialized and acknowledge the exact durable snapshot
  requested. Failed writes restore the authoritative config, post-save runtime failures
  are reported separately, corrupt config recovery is explicit, and shutdown captures
  pending window and desktop-pin bounds before the final synchronous flush.
- Profile Sync now keeps first-enable conflict gates durable across restarts and errors,
  rechecks remote identity before either conflict choice, rejects vanished provider
  mounts, preserves a pre-pull recovery copy, distinguishes unlock from rekey, and
  prevents timestamp, passphrase, endpoint, or shutdown races from overwriting unseen
  remote or local changes.
- Quick Access pages, order, tiles, comparison graphs, and weather selection now send
  narrow owned patches, consume the authoritative response, roll back failed optimistic
  changes, serialize editor mutations, and show success only after persistence.
- Native Wayland no longer rewrites compositor-owned positions, handles hide-to-tray
  semantics explicitly, and distinguishes native Wayland from user-selected X11.
  Portal shortcuts rebind transactionally, reconnect after portal loss, and reject stale
  activations after a shortcut is removed.
- Popup, entity, and portal hotkeys now require modifiers, unregister the intended
  target, release temporary elevation reliably, and report rollback failures instead of
  claiming a binding was restored.
- Renderer state now removes deleted entities, prevents stale first-run and config
  snapshots from overwriting newer state, disposes replaced connections and camera
  streams, and rejects stale to-do responses.
- Climate, media, timer, to-do, desktop-pin, command-palette, and modal controls now
  honor advertised capabilities, roll back failed actions, support keyboard operation,
  restore focus, and expose localized accessible names and state.

### Security

- External media artwork proxy requests now reject private, loopback, link-local,
  reserved, credential-bearing, and unsafe redirected targets, including DNS rebinding
  attempts.
- CI workflows declare least-privilege permissions, run the full dependency audit, and
  prevent release assets from being published from an unvalidated or moving source.

## [3.8.0-beta.1] - 2026-07-26

This is the first public beta of the 3.8.0 feature release.

### Fixed

- Weather conditions now use bundled, deterministic SVG icons instead of platform-native
  emoji. All Home Assistant weather states, including fog, clear night, mixed
  precipitation, hail, lightning and wind, have an explicit icon; the icons inherit the
  theme's primary text colour so they remain visible in dark, light and custom-colour
  themes. The humidity and wind indicators no longer depend on native emoji either.

- Quick Access camera previews: a snapshot that fails to load no longer wipes the picture
  the tile is already showing. Snapshots now decode into a spare buffer and only replace
  the visible frame once they succeed, so a camera that times out once keeps its last
  frame and says "Showing last frame" instead of dropping to a placeholder icon for
  thirty seconds.

- Quick Access camera previews: a tile that scrolls out of view and back, or a window
  that regains focus, no longer refetches immediately. Both now respect the refresh
  interval you chose, so "Snapshot every 30 seconds" means that even while scrolling.
  Several cameras resuming at once are also staggered rather than fired simultaneously.

- Quick Access camera previews: the badge no longer claims "LIVE" while a still image is
  on screen. It says "SNAPSHOT" whenever the tile has fallen back, and the status text is
  short enough to fit the tile instead of being cut off mid-sentence.

- Quick Access camera previews: cameras Home Assistant reports as unavailable are no
  longer polled. The tile says "Camera unavailable", keeps its last frame dimmed rather
  than blanking, and resumes on its own when the camera comes back.

- Quick Access camera previews: a camera whose live stream cannot start is retried on a
  widening schedule (30s, 1m, then every 5 minutes) instead of every 30 seconds forever,
  and gives up on a stream sooner once it has failed before. Snapshot failures back off
  the same way. The snapshot fallback keeps refreshing on its normal cadence throughout,
  so the picture stays as current as the camera allows.

- Quick Access camera previews: live tiles now show a still image while the stream is
  negotiating rather than a bare camera icon, and portrait camera feeds are cropped
  towards the top so faces are not cut off in a landscape tile.

- Camera viewer: the full-screen viewer now closes on Escape, moves focus to its close
  button and back to whatever opened it, and is exposed to screen readers as a dialog. A
  snapshot that fails to load reports the failure instead of leaving a broken image.

- Camera streams: an MJPEG stream that stops sending frames is now ended rather than left
  open, so a frozen first frame is no longer presented as a live picture. Home Assistant
  stream playlists that never arrive are also given a bounded retry instead of holding a
  connection open until the preview gives up on its own.

- Diagnostics: renderer warnings now reach the log file, protocol errors name the request
  that failed (with stream tokens redacted), and a camera that returns the same image over
  and over is called out once in the log — that pattern means the integration is serving a
  cached frame, which otherwise looks identical to a working camera.

- Desktop pins: pinned tiles that are drawn from the clock rather than from entity
  updates — timer countdowns and media progress — now tick locally instead of freezing
  between Home Assistant state changes.
- Desktop pins: a pinned timer no longer shows its raw timestamp state (e.g.
  `2026-07-24T19:51:57-02:30`) across the top of the tile. It now shows a short status
  badge (Running / Paused / Idle / Finished), and the entity name stays visible so
  several pinned timers can be told apart at a glance.

- Profile Sync: the first settings change after pulling a remote profile now auto-pushes
  again. Previously a stale internal flag swallowed that push until the next change or
  the 5-minute interval. The app now recognises the redundant post-pull update by its
  content rather than by how soon it arrives, so a genuine edit made immediately after a
  pull is pushed straight away.
- Profile Sync: a redundant post-pull update can no longer be mistaken for a newer local
  edit and pushed over the profile that was just pulled.
- Profile Sync: a settings update already in flight when a remote profile arrives no
  longer quietly reverts that profile on the receiving device.
- Profile Sync: choosing a sync folder no longer probes for the provider's default folder
  on the main thread, so the folder picker cannot stall the window.
- Profile Sync: the sync file is re-checked immediately before it is overwritten, so a
  change saved by another device in the meantime is no longer silently discarded.
- Profile Sync: the Google Drive folder suggestion now finds current installs on macOS
  (`~/Library/CloudStorage`) and Windows (`G:\My Drive`), instead of only the long
  retired `~/Google Drive` layout.

- Language packs: Arabic, Simplified Chinese, French, Hindi and Spanish were translated
  when the app had 172 strings and had not been updated since, leaving them at 46%
  coverage — everything added over the last few months, including onboarding, Quick
  Access pages, comparison graphs, tile settings and camera previews, fell back to
  English. All five packs are now complete at 343 strings and bumped to 1.1.0, so anyone
  with a pack installed will be offered an update.

- The popup hotkey now lands above full-screen windows instead of flashing and dropping
  behind them. Full-screen video players re-raise themselves for a frame or two after the
  widget appears, so the raise is held for the life of the popup and released when it
  hides, rather than being applied once and immediately reverted. Showing the widget from
  the tray icon, the tray menu, or Open Settings goes through the same path, and a
  temporary raise no longer overwrites your always-on-top preference.

- A saved window position that points at a monitor which is no longer connected, or at
  empty space between monitors, no longer opens the widget where nothing can see it. It is
  moved onto the nearest display instead.

- Linux Wayland: the widget now runs through XWayland by default, so it keeps the position
  you gave it across hide/show and restarts and the opacity setting works again — a
  Wayland compositor ignores both. If the GPU process cannot start under XWayland, the app
  relaunches itself on the native Wayland backend, records that so later starts skip the
  attempt, and says so in the log. Set `HA_WIDGET_LINUX_NATIVE_WAYLAND=1` to opt out. See
  `docs/linux-wayland-notes.md`, which also has the KWin rule that keeps the position on a
  native Wayland session.

- Launching the widget while it is already running now shows the existing window instead
  of starting a second tray icon and window. Two instances shared one configuration file
  and overwrote each other's settings depending on which saved last. This is also the way
  back to a window hidden to a tray that is missing or broken.

- The climate control dialog no longer offers controls the entity does not advertise. A
  climate entity with no target temperature, no HVAC modes, or no fan/preset modes gets
  those sections omitted rather than shown with invented defaults, and says so when it
  supports nothing the widget can change. The temperature slider also follows the step
  size the entity reports (`target_temp_step`) instead of always moving in half degrees,
  and mode names like `fan_only` are labelled "Fan Only".

### Added

- Settings > Personalization: separate **Time Format** (System default / 12-hour /
  24-hour) and **Date Format** (System default / Weekday, short date / Long date / Numeric
  date) settings, replacing the single "Use 24-hour clock" checkbox. A profile that had
  the 24-hour clock switched on keeps it; one that never changed it follows your language
  and region setting exactly as before.
- Settings > Home Assistant Connection: a **Weather source** list of the `weather.`
  entities Home Assistant is reporting, so the weather card's source no longer has to be
  found by long-pressing the card itself. A saved source that goes unavailable is kept and
  labelled rather than discarded, and the card falls back to the first available source
  until it returns.
- Quick Access: tiles whose entity is currently on now carry a subtle glow in your accent
  colour, so a switch, light, fan, player, cover, climate or vacuum that is running reads
  at a glance instead of only from its label. Read-only tiles (sensors, cameras,
  calendars, buttons) never glow. Toggle it under Personalization > Window Effects with
  "Glow tiles that are on"; it is on by default.
- Profile Sync: Dropbox and OneDrive are selectable providers, each suggesting the folder
  the installed client actually uses rather than assuming the default location.
- Profile Sync: warns when the chosen folder is this device's local app data folder, which
  syncs with nothing — previously that setup reported success while sharing no data.
- Profile Sync: warns when conflict copies from Syncthing, Dropbox, OneDrive or Drive
  appear next to the sync file, which means two devices saved at the same time.
- Profile Sync: warns that Google Drive has no official Linux client and points at
  Syncthing instead.
- Profile Sync: syncs when the widget regains focus and after the machine wakes from
  sleep, rather than only on the background interval, so changes from another device show
  up sooner. Rate limited to once a minute.
- Profile Sync: failed sync attempts no longer make the local profile look freshly
  edited. The app now tracks when profile content actually changed separately from when
  sync last ran, so a device that repeatedly failed to sync (for example, waiting for an
  encryption passphrase) can no longer silently overwrite newer changes from another
  device.
- Profile Sync: startup sync now compares content timestamps and keeps whichever side is
  newer, instead of always pulling and discarding edits made while offline.
- Profile Sync: interrupted sync-file writes now clean up their temporary file.

### Changed

- Production dependency security findings in the Linux D-Bus shortcut chain were
  remediated without removing Wayland portal support. The runtime-reachable XML parser is
  pinned to a patched release, the optional Unix-socket binding no longer brings the
  deprecated `request` stack into production installs, and its build-time archive tooling
  is updated past the audited vulnerable ranges.
- Desktop pins: the timer tile was rebuilt around the countdown. The icon, the duplicated
  "Timer" caption and the inner panel are gone; the remaining time now scales to fill the
  tile under the timer's name, with the finish time below it, a pulse dot while it runs,
  and a bar along the bottom edge showing how much is left when Home Assistant reports a
  total duration. Timers that are not running are labelled instead (Paused / Finished /
  Idle), and the tile warms to a warning tint for the last minute.
- Profile Sync: before a remote profile is applied, the previous local profile is backed
  up to `profile-sync-backups/` in the app data folder (last 5 kept).
- Profile Sync: encryption passphrases must now be at least 8 characters (previously 4).
- Profile Sync: encryption key derivation no longer blocks the main process, and sync
  runs skip the redundant encryption work they previously did up front.
- Profile Sync: new device IDs are fully random instead of derived from the computer
  name, so the shared sync file no longer hints at your hostname.
- Profile Sync: choosing the Google Drive, iCloud Drive, or Syncthing provider now
  suggests that provider's local folder when one exists.
- Profile Sync: sync-file copies are restricted to folders you selected, the configured
  sync folder, or the app data folder on both ends (previously only one end was checked).

### Known limitations

- macOS artifacts are universal builds but are temporarily **not** signed with an Apple
  Developer ID and are **not notarized**. The packaging step applies only an ad-hoc
  integrity signature; it does not establish the developer's identity or satisfy
  Gatekeeper. On first launch macOS may say it cannot verify the developer and block the
  app. If the app came from this project's official GitHub Releases page, Control-click
  the app and choose **Open**, or use **System Settings > Privacy & Security > Open
  Anyway**. Do not bypass Gatekeeper for copies obtained elsewhere.

## [3.7.4] - 2026-07-19

### Fixed

- Dialog windows (persistent notifications, quick controls, hotkeys, alerts, and other
  popups) are now readable on systems where the frosted-glass blur effect does not render,
  such as transparent windows on Linux and on Windows without acrylic. Previously the
  content behind a dialog could bleed through the panel and overlap its text. Dialogs now
  keep a subtle glass tint at roughly 75% opacity, and scale with the window opacity
  setting so a very translucent widget gets a proportionally lighter dialog, with a
  readability floor at the lowest opacities.

## [3.7.3] - 2026-07-19

### Fixed

- Global hotkeys (entity/scene shortcuts and the popup hotkey) now work on Linux Wayland
  sessions. They are registered through the desktop's XDG GlobalShortcuts portal (KDE
  Plasma, GNOME), which may ask for a one-time approval and lists the shortcuts in the
  system's shortcut settings where they can be rebound. X11 sessions are unchanged and
  keep using the previous registration method. Wayland compositors without a
  GlobalShortcuts portal are detected and left unchanged.
- Popup hotkeys using a number key (for example Ctrl+1) now register correctly on Windows
  and macOS; previously they were silently rejected.

### Added

- Added opt-in camera visuals on Quick Access tiles: a true authenticated live stream while visible,
  or lower-usage 30-second, 10-second, and 5-second snapshots. Network activity stops when the live
  tile or app is hidden, snapshot modes are clearly identified as potentially integration-cached,
  and clicking a preview grows that exact feed into a larger view without restarting its stream.

### Changed

- Linux popup hotkeys now use the desktop's global shortcut service. Linux supports press-to-front
  and press-to-toggle behavior; native hold/release behavior remains available on macOS and Windows.

### Fixed

- Fixed Linux crashes when selecting or capturing a popup hotkey by avoiding the unstable native
  input hook on Linux.
- Popup hotkey changes are now saved only after registration succeeds, and re-registering entity
  hotkeys no longer clears the popup shortcut.
- Camera previews no longer remain indefinitely on “Starting live stream…”: stalled requests fall
  back to the latest authenticated snapshot and retry the live feed after a short backoff.
- Live camera tiles now use Home Assistant's authenticated HLS stream. Expanded live previews add a
  Reconnect action that can clear stale Aarlo camera activity before retrying, while retaining the
  existing MJPEG compatibility path for other integrations that cannot provide HLS.
- Cloud-camera HLS startup now tolerates providers that only finish preparing the first playlist
  after its initial request times out, and Aarlo reconnects wait for the entity to return to idle.
- Expanded camera previews now remain open across Home Assistant camera-state updates instead of
  being mistaken for a disposed tile while their shared visual is temporarily outside the grid.

## [3.7.2] - 2026-07-18

### Added

- Added opt-in camera visuals on Quick Access tiles: authenticated live streams or lower-usage
  snapshots, with visibility-aware network cleanup and an expanded viewer.

### Changed

- Linux popup hotkeys moved to the desktop global-shortcut service, with press-to-front and
  press-to-toggle behavior.

### Fixed

- Avoided the unstable native input hook on Linux and made popup shortcut registration durable.
- Added authenticated HLS camera previews, bounded startup recovery, snapshot fallback, and Aarlo
  reconnect handling.
- Kept expanded camera previews alive across normal Home Assistant camera-state updates.

## [3.7.1] - 2026-07-16

### Fixed

- Restored Cmd+V token pasting on macOS and added native right-click edit actions for editable fields.
- Updated every downloadable language-pack integrity hash so current packs install successfully again.

## [3.7.0] - 2026-07-16

### Added

- Comparison graph tiles: plot up to 7 entities as overlaid series on a single 24-hour chart, with a legend and a crosshair tooltip that lists every series at the hovered time. Added from Manage Quick Access, and dragged, resized and removed like any other tile.
- Comparison graph series span the full window even though entities report at different times: the value before an entity's first reading, and after its last one, is drawn dashed. A Home Assistant state persists until it changes, so the value there is known — but nothing was recorded, and dashing keeps it from reading as measured data.
- Comparison graphs can be 2, 3 or 4 tiles wide, clamped to the columns the grid actually has.
- Series measured in different units are each scaled against their own unit, so a humidity sensor plotted beside temperatures stays readable instead of being flattened against a scale it does not share. Series within a unit still share one scale, so their real offset shows.
- Weather and climate entities can be graphed. Their value lives in an attribute (`temperature` / `current_temperature`) rather than the state, so the outside temperature is now plottable alongside room sensors. They are also findable by searching "outside" or "weather".

### Changed

- Nothing yet

### Fixed

- The app starts again. Preload scripts are sandboxed, and a sandboxed preload cannot `require` a file from disk, so `preload.js` requiring `./src/preload-api.cjs` failed with "module not found": the contextBridge never ran and the renderer had no `window.electronAPI` at all. The preload is now bundled into a single self-contained file, which keeps the sandbox on and keeps the API factory a separately unit-tested module.
- Sensor history no longer stays empty for the first five minutes after launch. Tiles render before the WebSocket connects, so the first history request was rejected — and a failed fetch was starting the 5-minute refresh throttle. The request is now skipped while disconnected, and only a successful fetch starts the throttle. This also affected the existing tile sparklines.
- Sensor history is requested with `significant_changes_only: false`. Home Assistant's default drops rows its per-domain rules consider uninteresting, so history came back sparser than the recorder actually holds. For a weather entity only a _condition_ change counts as significant, so temperature drift under an unchanged sky was never returned (4 points per 24h instead of one per hour).

## [3.6.0] - 2026-07-07

### Added

- Richer entity controls: light color and color-temperature pickers, media player volume and mute, and climate fan-mode/preset-mode (plus a read-only current-humidity readout), each gated on the entity's advertised capabilities.
- To-do list support (view items, check/uncheck, add) and calendar support (next event plus a 7-day list).
- Inline 24-hour history sparklines on numeric sensor tiles, throttled and cached.
- Command palette (Ctrl/Cmd+K) to fuzzy-search any entity and open its detail/control modal.
- Home Assistant persistent notifications: a websocket subscription with a header bell and panel, dismiss action, and desktop notifications.
- Multi-page ("rooms") Quick Access managed from reorganize mode — add a page from a themed dialog with preset room-name quick-picks or a custom name, rename inline by double-clicking a tab, and delete a page; the active page is marked with a subtle accent wash and clean switch tabs appear once more than one page exists.
- First-run onboarding wizard, a reusable Test Connection action, and empty/error states.
- Accessibility and layout polish: prefers-reduced-motion handling for weather effects, full keyboard navigation of the Quick Access grid (roving tabindex), and Comfortable/Compact density modes.

### Changed

- Manage Quick Access now adds entities to the page you're currently on (with an "Adding to: <page>" hint) instead of a per-entity view dropdown.
- Reduced idle CPU: removed the forced Electron `backgroundThrottling: false`, and replaced the always-on 1-second UI interval with an adaptive scheduler (1s only for active timers/media, next-minute cadence for a visible clock, low-frequency polling when idle).
- Weather ambient effects render at up to 60 FPS with frame-scaled motion for consistent speed across refresh rates.
- Deferred OS-keychain-backed secure config resolution until after the first window is created, so a stalling keychain no longer blocks startup.

### Fixed

- First-run setup now waits while saved encrypted credentials are unlocking, then starts the normal runtime once the resolved config arrives.

## [3.5.5-beta.1] - 2026-06-19

### Fixed

- Reapplied Windows acrylic after focus, blur, restore, and fullscreen transitions so frosted glass does not disappear after switching into games.

## [3.5.4] - 2026-06-16

### Added

- Added beta update opt-in support so testers can receive prerelease builds.

### Changed

- Configured the updater channel before update checks so prerelease selection is honored.
- Refreshed README feature coverage and screenshots for the current effects and UI states.

### Fixed

- Removed the Windows frosted-glass restart requirement by keeping the transparent window path enabled.
- Fixed native Windows frosted-glass rendering and restart logic.
- Fixed updater channel tests on Windows.
- Fixed Windows opacity behavior when frosted glass is disabled.
- Scoped Windows opacity handling so visual effects apply to the intended window state.

## [3.5.3] - 2026-06-01

### Added

- Added Quick Access tile settings for per-tile display options.

## [3.5.2] - 2026-05-23

### Changed

- Gated weather effects behind frosted glass to avoid unsupported visual combinations.
- Generated Linux AppImage blockmaps for release metadata.

### Fixed

- Hardened main-process logging so broken pipes do not crash or spam logs.

## [3.5.1] - 2026-05-22

### Added

- Added ambient weather background effects.
- Added widget build icons.
- Added a 24-hour clock option for primary cards.

### Changed

- Refreshed desktop UI typography, controls, and settings card organization.
- Improved Linux startup performance and opacity handling.
- Normalized release asset filenames and publish flow across platforms.

### Fixed

- Preserved config during update migrations.
- Loaded the Home Assistant token before renderer setup.
- Hardened desktop pin actions and media artwork proxying.

## [3.4.11] - 2026-05-15

### Fixed

- Kept UI ticks running while the window is unfocused.

## [3.4.10] - 2026-05-15

### Added

- Added native 10-second rewind and fast-forward controls to the media detail modal using Home Assistant `media_player.media_seek`.

### Changed

- Improved Linux glass performance and settings modal styling.

## [3.4.9] - 2026-05-11

### Changed

- Tightened window opacity scaling.
- Improved hotkey dropdown layout.

## [3.4.8] - 2026-05-11

### Added

- Added `input_button` support for Quick Access tiles, desktop pins, and global hotkeys.
- Added script entities to the global hotkey picker, using `script.turn_on` as the default action.
- Added hotkey actions to tile menus.

### Fixed

- Improved Linux opacity behavior and frosted-glass fallback handling.

## [3.4.7] - 2026-05-09

### Added

- Added Linux release build support.

## [3.4.6] - 2026-04-30

### Fixed

- Fixed Windows startup registration.

## [3.4.5] - 2026-04-28

### Fixed

- Localized settings color labels.

## [3.4.4] - 2026-04-28

### Added

- Added responsive breakpoints for the main widget.

### Changed

- Reworked the settings modal into a sidebar layout.
- Refined the personalization color target picker.

## [3.4.3] - 2026-04-26

### Added

- Added offline language pack localization.

## [3.4.2] - 2026-04-20

### Fixed

- Included `src` modules in packaged app builds.

## [3.4.1] - 2026-04-19

### Added

- Added desktop pin support, including pin creation, desktop tile windows, drag/resize controls, bounds handling, visibility toggles, and connection propagation.

### Changed

- Automated release version bumps from tags.
- Refined desktop pin styling, light controls, fallback states, and review documentation.

### Fixed

- Preserved token recovery state across config saves.
- Avoided release builds when the package version is unchanged.

## [3.4.0] - 2026-03-06

### Added

- Added opt-in cloud-folder profile sync across devices.
- Added Google Drive, iCloud Drive, and Syncthing profile sync provider presets.
- Added scoped sync controls, folder copying, defaults, and encrypted passphrase handling for profile sync.

### Changed

- Improved connection status details and tooltip UX.

### Fixed

- Fixed Windows startup login-item handling for portable builds.
- Improved offline network error handling.

## [3.3.0] - 2026-02-12

### Added

- Added custom entity icons, including picker UI, emoji search synonyms, and fuzzy matching.
- Added custom color editor and custom theme support.
- Added interaction debug logging and build profile improvements.

### Changed

- Enabled renderer code splitting and module entry loading.
- Improved media artwork fetching, personalization UI persistence, weather entity resolution, timers, and config-save reliability.

### Fixed

- Fixed personalization persistence and artwork retry behavior.
- Fixed config save races and shutdown-time config writes.

## [3.2.3] - 2026-02-07

### Changed

- Persisted personalization section collapse state.
- Added deeper Quick Access debug logging for Windows tile investigation.

### Fixed

- Fixed Windows entity tile interactions.
- Added tests for null and empty entity ID handling.

## [3.2.2] - 2026-02-05

### Added

- Portable update check now fetches the latest GitHub release and surfaces a direct Portable download link.

### Changed

- Portable builds no longer attempt in-app auto-updates and instead guide users to the Portable download.

### Fixed

- Prevented Portable installs from accidentally running the NSIS installer update path.

## [3.2.1] - 2026-02-05

### Changed

- Maintenance release metadata update; this tag points at the same commit as `3.2.0`.

## [3.2.0] - 2026-02-05

### Added

- Added macOS release builds.
- Added customizable primary status cards, including an interactive Primary Cards settings UI and a `None` option.
- Added customizable accent and background color themes.
- Added time ticker controls.
- Added Vite renderer bundling, Babel/Jest support for ESNext tests, and context isolation hardening.
- Added Start with Windows support in Settings.

### Changed

- Simplified frosted glass to a toggle.
- Refactored popup hotkey state, constants, JSDoc types, and event listener cleanup.
- Collapsed personalization sections and synchronized layout heights.
- Organized docs and images, removing obsolete upgrade-note files.

### Fixed

- Removed deprecated config keys and legacy camera features.
- Updated camera modal close behavior, layout sync, and related styles.

## [3.1.2] - 2025-12-16

### Added

- Added smart toggle behavior for the popup hotkey.

### Fixed

- Debounced popup hotkey handling to prevent immediate hide after showing.
- Prevented popup hotkey behavior from overriding the `alwaysOnTop` preference.

## [3.1.1] - 2025-12-16

### Added

- Added toggle mode for the popup hotkey.

## [3.1.0] - 2025-12-15

### Added

- Added a popup hotkey hide-on-release toggle.

### Changed

- Refactored window position and size saving.

### Fixed

- Fixed hotkey registration not saving.

## [3.0.0] - 2025-11-17

### 🎉 Major Release Highlights

Version 3.0.0 represents a massive overhaul of HA Desktop Widget with **over 15,000 lines of code changed**. This release focuses on critical bug fixes, security enhancements, new media player integration, and extensive UI/UX improvements.

### 🐛 Critical Bug Fixes

- **Camera Live Streaming**: Restored camera live streaming functionality for cloud cameras (Arlo, Ring, Nest, etc.)
  - Fixed HLS streaming path resolution
  - Improved error handling for camera feeds
  - Better fallback to snapshots when streaming unavailable
- **Token Data Loss & App Freeze**: Prevented token loss and app freeze during v2.3.9 to v3.0.0 upgrade
  - Added automatic token migration system
  - Implemented version detection and upgrade handling
  - Added MIGRATION.md with detailed upgrade instructions
- **Installer Issues**: Resolved critical installer and connection issues
  - Fixed desktop shortcut creation
  - Improved installer icon embedding
  - Added custom NSIS installer script for better upgrade experience
- **Desktop Icon**: Fixed application icon showing as default Electron icon
  - Properly embedded icon in executable
  - Removed problematic `signAndEditExecutable` flag that was corrupting icon data

### ✨ New Features

#### Media Player Integration

- **Primary Media Player Tile**: Dedicated tile in main area showing now playing information
- **Album Artwork Display**: Full album art with proxy support for Spotify, YouTube, and other services
- **Advanced Media Controls**:
  - Play/pause, previous/next track buttons
  - Live-updating seek bar with drag-to-seek functionality
  - Real-time playback progress (updates every second)
  - Hour-aware timestamp formatting (h:mm:ss for long tracks)
- **Enhanced Media Tiles**: Click to toggle play/pause, long-press for detailed controls modal
- **Media Detail Modal**: Full-screen media information with visual-only progress bar and large control buttons

#### Security Enhancements

- **Token Encryption**: Home Assistant tokens now encrypted at rest using Electron's `safeStorage` API
- **Automatic Migration**: Seamless upgrade from plaintext tokens to encrypted storage
- **Graceful Fallback**: Platform-aware encryption with appropriate warnings when unavailable
- **Secure IPC**: All renderer IPC calls whitelisted through explicit `window.electronAPI` interface

#### Global Hotkeys System

- **Hold-to-Popup Hotkey**: Optional feature using `uiohook-napi` for press/release detection
  - Hold configured key to bring window to front, release to hide
  - Platform-aware with graceful fallback when unavailable
  - Configurable in Settings → Hotkeys tab
- **Enhanced Entity Hotkeys**: Assign global keyboard shortcuts to control any entity
- **Hotkey Validation**: Prevents conflicts with system shortcuts

#### Entity Alert System

- **Redesigned UI**: Inline list with entity picker modal for better organization
- **Condition Types**: Equals, greater than, less than, between, contains
- **Desktop Notifications**: System notifications when alert conditions are met
- **Toggle Control**: Easily enable/disable alerts globally from settings

#### UI Customization

- **Weather Entity Selector**: Long-press weather card to choose preferred weather entity or use auto-detect
- **Unit System Support**: Respects Home Assistant's configured units (metric/imperial) for temperature, wind speed, etc.
- **Custom Glassmorphism Dropdowns**: Replaced native selects with styled dropdowns matching app aesthetic
- **Density Settings**: Choose between comfortable and compact display modes
- **High Contrast Mode**: Enhanced visibility for accessibility

#### Logging System

- **electron-log Integration**: Comprehensive logging for troubleshooting
- **Log Viewer**: Access logs directly from Settings → Advanced → "View Logs"
- **Structured Logging**: Timestamped logs with levels (info/warn/error/debug)
- **WebSocket Heartbeat**: Automatic ping/pong to keep connections alive

### 🎨 UI/UX Improvements

#### Drag-and-Drop System

- **Transform-Based Architecture**: Complete rewrite using GPU-accelerated CSS transforms for smooth 60fps movement
- **Eliminated Thrashing**: DOM stays stable during drag, only reorders on drop
- **iOS/Android-Style Movement**: Smooth, deliberate tile animations with improved easing
- **Distance-Based Detection**: Accurate target detection using actual tile positions
- **Visual Feedback**: Clear drag indicators and drop target highlighting

#### Entity Tiles

- **Hover Glow Effects**: Subtle glow on quick access entity tiles
- **Advanced Controls**:
  - Brightness sliders for lights
  - Color temperature controls
  - Fan speed controls
  - Thermostat temperature controls
  - Volume sliders for media players
- **Better Visual Feedback**: State-based coloring, smooth transitions, and improved iconography
- **Text Handling**: Proper overflow handling with ellipsis and marquee scrolling on hover

#### Window Management

- **Improved Icon**: Custom application icon properly embedded in executable and shown in taskbar/desktop
- **Opacity Range**: Enforced minimum 50% opacity (0.5-1.0 range) for better visibility
- **Window State Persistence**: Remembers position, size, and transparency settings

#### Settings Modal

- **Reorganized Tabs**:
  - General (connection, theme, updates)
  - Quick Access (favorites management)
  - Custom Tabs (entity organization)
  - Filters (entity visibility)
  - Hotkeys (global shortcuts)
  - Alerts (entity monitoring)
  - Advanced (opacity, logs, debug options)
- **Improved Layout**: Better spacing, clearer sections, consistent styling
- **Entity Picker**: Enhanced entity selection with search and filtering

### 🔧 Additional Bug Fixes

#### UI Fixes

- **Quick Access Remove Button**: Fixed regression from SortableJS refactor that broke entity removal
- **Reorganize Mode**: Resolved 5 critical bugs in drag-and-drop system
  - Fixed grid position calculation
  - Fixed animation restart issues
  - Fixed column calculation errors
  - Added bounds checking
- **Search Bar**: Fixed unresponsiveness after entity removal via custom confirmation modal
- **Quick Access Disappearing**: Fixed items disappearing during Home Assistant restart
  - Improved WebSocket reconnection handling
  - Better state persistence
- **Media Player Controls**: Fixed setup timing and button functionality
- **Weather Card**: Removed dead camera code and completed entity selector implementation

#### Connection & Performance

- **Unnecessary Reconnects**: Prevented WebSocket reconnections when connection parameters haven't changed
- **WebSocket Stability**: Improved reconnection logic with exponential backoff (1s → 30s max with jitter)
- **Timeout Handling**: Better WebSocket timeout handling to prevent log spam
- **Memory Leaks**: Added proper cleanup for modal intervals and event listeners

### 🔧 Code Quality & Maintenance

#### Refactoring

- **Dead Code Removal**: Removed unused dependencies, UI elements, and functions to reduce bundle size
- **Module Organization**: Better separation of concerns with new `src/icons.js` module
- **State Management**: Improved centralized state management with proper getter/setter functions
- **Error Handling**: Comprehensive error handling with structured logging throughout codebase

#### Documentation

- **CLAUDE.md**: Comprehensive project documentation (655 lines)
- **TESTING.md**: Complete testing documentation (140 lines)
- **MIGRATION.md**: Upgrade guide from v2.x to v3.0.0 (73 lines)
- **UPGRADE-FIX-SUMMARY.md**: Detailed summary of upgrade-related fixes (298 lines)
- **UPGRADE-TEST-PLAN.md**: Comprehensive test plan for upgrade scenarios (314 lines)

#### Dependencies

- **Updated**: axios (1.11.0), electron-log (5.4.3), electron-updater (6.6.2)
- **Added**: sortablejs (1.15.6), hls.js (1.4.12), uiohook-napi (1.5.4, optional)
- **Removed**: Cleaned up unused dependencies to reduce bundle size

#### Testing Infrastructure (Developer)

- **Comprehensive Test Suite**: 403 automated tests across 11 test suites (~5,500 lines of test code)
  - Unit tests for all core modules (state, utils, websocket, alerts, hotkeys, camera, ui-utils)
  - Integration tests for settings/config and websocket/state interactions
  - Mock utilities for Electron APIs and WebSocket connections
- **CI Integration**: Automated testing in GitHub Actions on every pull request
- **Coverage Reporting**: Overall coverage of 34.73% focused on business logic (77-100% on critical modules)

### 📊 Statistics

- **Code Changes**: 15,040+ insertions, 1,306 deletions across 43 files
- **Test Coverage**: 403 tests, 34.73% overall coverage (77-100% on critical modules)
- **Documentation**: 1,700+ lines of new documentation
- **Commits**: 57 commits across multiple feature branches

### 🙏 Acknowledgments

This release represents months of development focused on stability, testing, and user experience. Special thanks to the Home Assistant community for feedback and bug reports.

---

## [2.3.9] - 2025-10-26

### Added

- Added a polished light-brightness modal with presets and improved backdrop/close behavior.

### Fixed

- Escaped entity names in hotkey rows and made hotkey controls responsive in narrow windows.

## [2.3.8] - 2025-10-25

### Fixed

- Restored the saved window size when reopening from the tray and corrected content-area focus.
- Improved tile, clock, date, and entity-name overflow behavior in small windows.

## [2.3.7] - 2025-10-24

### Fixed

- Prevented long entity names from overflowing tiles and restored typing in the rename modal.
- Made opacity changes apply immediately and standardized the slider to a 1–100 scale.
- Corrected camera, timer, WebSocket, state-management, CSS, and lint failures.

## [2.3.6] - 2025-10-21

### Changed

- **Tray Icon Handling**: The app now uses the packaged executable icon (or bundled `build/icon.*`) for both the tray and desktop shortcuts, with automatic fallbacks for development builds.
- **Icon Assets**: Added `build/icon.png`/`icon.ico` so electron-builder packages the correct branding by default.

### Fixed

- **Setup Screen Controls**: Settings, minimize, and close buttons now work on first launch even when Home Assistant credentials are missing.
- **Minimize Behavior**: Minimizing the widget now consistently hides it to the system tray instead of leaving it in the taskbar.
- **Tray Visibility**: Tray icon toggles the window on click, ensuring easy restore after hiding.

## [2.3.5] - 2025-10-12

### Added

- **Advanced Hotkey Actions**: Entity-specific action options in hotkey configuration
  - Lights: Toggle, Turn On, Turn Off, Brightness Up, Brightness Down
  - Switches: Toggle, Turn On, Turn Off
  - Scenes: Activate
  - Automations: Trigger, Toggle, Enable, Disable
  - Fans: Toggle, Turn On, Turn Off, Increase Speed, Decrease Speed
  - Input Booleans: Toggle, Turn On, Turn Off
- **Action Dropdown UI**: New dropdown menu in hotkeys settings to select specific actions per entity

### Changed

- **Hotkey System Enhancements**:
  - Hotkeys now support action-specific commands beyond simple toggling
  - Brightness controls adjust lights by 20% increments
  - Fan speed controls adjust by 33% increments
  - Improved hotkey configuration UI with better styling and spacing

### Fixed

- **Hotkey Execution**: Fixed critical bug where hotkeys were not executing any actions
  - Added missing `executeHotkeyAction` export from `ui.js`
  - Fixed event listener setup timing to occur after hotkeys list is rendered
  - Added missing `save-config` IPC handler in main process
  - Added missing `register-hotkeys` IPC handler to re-register hotkeys after config changes
- **Action Persistence**: Fixed bug where selected actions were not being saved when changing dropdown
  - Event listeners now properly set up during hotkeys tab rendering
  - Config changes now properly saved and hotkeys re-registered
- **Clear Button**: Fixed hotkey clear button functionality to work with new dropdown layout
- **Repository Cleanup**: Removed unnecessary build artifacts and redundant release notes files
  - Deleted `builder-debug.yml`, `latest.yml`, and `win-unpacked/` directory
  - Removed duplicate release notes files (kept only CHANGELOG.md)
  - Updated `.gitignore` to prevent future build artifact commits

### Technical

- Implemented `getActionOptionsForDomain()` to dynamically generate appropriate actions per entity type
- Enhanced `executeHotkeyAction()` to handle all entity-specific actions
- Improved hotkey action dropdown styling with custom SVG arrow and theme-consistent colors
- Added event delegation for hotkey configuration changes
- Proper IPC communication between renderer and main process for config updates

## [2.3.4] - 2025-10-05

### Fixed

- **Reorganize Mode Button Persistence**: Fixed critical bug where pencil (✏️) and X (×) icons disappeared from entities that received state updates while in reorganize mode
  - Created targeted helper functions `addButtonsToElement()` and `addDragListenersToElement()` to restore edit functionality to updated elements
  - Ensures all entities maintain their edit buttons regardless of real-time state changes from Home Assistant
  - Prevents duplicate event listeners by only processing newly created elements
- **Numeric Sensor Display**: Fixed incorrect display of numeric sensor values (power, temperature, humidity, etc.)
  - Power sensors now correctly show "150 W" instead of weird timer-like values
  - Added regex validation `/[T\-:]/` to timestamp detection to prevent numeric values from being parsed as dates
  - Ensures tile display matches tooltip display for all numeric sensors
  - Timer sensors with actual ISO timestamps continue to work properly

## [2.3.3] - 2025-10-02

### Fixed

- **Edit Mode Pencil Icon**: Fixed critical bug where the pencil (✏️) icon in reorganize/edit mode was not clickable due to drag-and-drop interference
  - Clicking the pencil icon would trigger a drag operation instead of opening the rename modal
  - Implemented multi-layer fix with event handling, CSS, and drag prevention
  - Buttons now properly prevent drag events and respond to clicks
  - Added `addRemoveButtons()` calls after UI re-renders to ensure buttons remain functional

## [2.3.2] - 2025-10-02

### Fixed

- **Timer Sensors**: Fixed Google Kitchen Timer and other sensor-based timers to display live countdowns
  - Added support for timers that use state as timestamp instead of attributes
  - Added support for multiple timer attribute formats (finishes_at, end_time, finish_time)
  - Fixed timer detection logic to recognize sensors with timer-like timestamps
  - Timer sensors now show "Finished" when expired
- **Update Checker**: Fixed Settings → Updates tab to properly display current version and check for updates
  - Fixed "Check for Updates" button in packaged builds
  - Added clear messaging for development vs packaged modes
  - Fixed update status display and event handling
- **Quick Access Management**: Fixed "Manage Quick Access" modal to properly load and display entities
  - Fixed entity list population and rendering
  - Fixed Add/Remove buttons functionality
  - Fixed real-time updates when managing entities
- **Search Functionality**: Significantly improved search to be more forgiving and intelligent
  - Search now normalizes text to ignore apostrophes, underscores, and special characters
  - Example: "roberts" now matches "Robert's Room"
  - Smart relevance scoring prioritizes matches at the start of names
  - Searches both entity display names and entity IDs simultaneously

### Technical

- Enhanced `getSearchScore()` with text normalization for better search results
- Added `populateQuickControlsList()` and `toggleQuickAccess()` functions
- Improved timer detection across createControlElement, getEntityDisplayState, and getTimerDisplay
- Updated `initUpdateUI()` to properly handle version display and update checking

## [2.3.1] - 2025-10-01

### Added

- **Global Hotkeys**: OS-level keyboard shortcuts for controlling entities
  - Assign custom hotkey combinations (Ctrl, Alt, Shift + key) to any light, switch, scene, or automation
  - Visual hotkey capture modal for easy configuration
  - Support for all standard keys, function keys, and numpad
  - Enable/disable global hotkeys from settings
  - Search and filter entities when assigning hotkeys
- **Entity Alerts**: Desktop notifications for entity state changes
  - Configure alerts for any entity
  - Alert on any state change or specific target state
  - Desktop notification support with permission management
  - Full CRUD operations (create, edit, delete alerts)
  - Search and filter entities in alerts modal
- **Camera Live Streaming**: Real-time camera video feeds
  - HLS streaming support (primary method)
  - MJPEG fallback streaming for compatibility
  - Snapshot mode for static images
  - Live/Stop toggle for stream control
  - Custom `ha://` protocol for secure camera proxy
  - Loading indicators and error handling
- **Enhanced UI Features**:
  - Drag-and-drop tile reordering in Quick Access
  - Wiggle animation in reorganize mode
  - Entity-specific icons (lights, sensors, timers, scenes, etc.)
  - Dynamic weather icon based on current conditions
  - Live timer countdowns with visual feedback
  - Light brightness display and slider control
  - Custom entity renaming functionality

### Changed

- **Modular Architecture**: Refactored codebase into organized `src/` directory
  - Separated concerns: state management, WebSocket handling, UI rendering, utilities
  - Improved code maintainability and readability
  - Better error handling throughout the application
- **Settings Interface**: Redesigned with tabbed layout
  - General, Hotkeys, Alerts, and Updates tabs
  - Improved organization and usability
  - Real-time preview of changes
- **Entity Display Logic**: Enhanced state formatting
  - Sensors show values with units (temperature, battery, power, etc.)
  - Lights show brightness percentage or "Off"
  - Timers show live countdown or status (Idle/Paused)
  - Climate entities show temperature settings
- **Camera Handling**: Complete rewrite for better performance
  - Attempts HLS first, falls back to MJPEG automatically
  - Proper resource cleanup on modal close
  - Improved loading states and error messages
- **WebSocket Management**: Improved connection handling
  - Better error recovery and reconnection logic
  - Proper message ID tracking for request/response pairs
  - Cleaner event handling with EventEmitter pattern

### Fixed

- **Critical Module Scoping Bug**: Fixed `require()` statements being inside try-catch block, which made modules undefined
- **WebSocket ID Mismatch**: Fixed request ID tracking for proper message handling
- **Loading Spinner Stuck**: Fixed initialization flow to show UI immediately instead of waiting for WebSocket connection
- **Generic States Display**: Implemented entity-specific state formatting instead of showing raw state values
- **No Tiles in Quick Access**: Fixed entity filtering and rendering logic to properly display favorite entities
- **Duplicate Connection Indicator**: Removed extra green dot near status indicator
- **Drag-and-Drop Not Working**: Implemented proper event handlers with capture phase
- **Wiggle Animation Desync**: Fixed animation restart after dropping tiles using `requestAnimationFrame`
- **Camera Entities Not Draggable**: Fixed JavaScript error that prevented camera tiles from being draggable
- **Incorrect Icons**: Fixed icons for all entity types (lights always show bulb, scenes show sparkles, etc.)
- **Static Weather Icon**: Made weather icon dynamic based on current conditions
- **Alerts Section Incomplete**: Fully implemented alerts CRUD UI with entity selector
- **Camera Live View**: Fixed stream initialization and browser compatibility
- **UI Rendering**: Fixed Quick Access not rendering when WebSocket hasn't connected yet
- **Timer Updates**: Added live countdown updates every second
- **Memory Leaks**: Proper cleanup of intervals, event listeners, and HLS instances

### Technical Improvements

- Zero linter errors across all files
- Consistent error handling with try-catch blocks
- Proper resource management (intervals, event listeners, HLS instances)
- Removed debug console.log statements for production
- Improved code documentation and comments
- Better TypeScript-compatible JSDoc comments

## [2.2.1] - 2024-12-19

### Changed

- **Settings Window**: Improved settings window sizing and layout
- **Project Cleanup**: Removed unnecessary release notes files (RELEASE_NOTES_v2.1.0.md, RELEASE_NOTES_v2.2.0.md)
- **File Organization**: Streamlined project structure by removing redundant documentation files

### Fixed

- **Opacity Settings**: Fixed opacity slider and window transparency controls
- **Weather Icon**: Fixed current weather icon display and rendering
- **Settings UI**: Improved settings window responsiveness and usability
- **Project Maintenance**: Cleaned up project directory to remove unused files

## [2.2.0] - 2024-09-15

### Added

- **Entity Rename Functionality**: Click the pencil icon (✏️) in reorganize mode to rename any entity
- **Custom Display Names**: Set custom names that persist across app restarts
- **Reset to Default**: Option to restore original entity names
- **Clean Modal Interface**: Modern rename dialog with keyboard shortcuts (Enter to save, Escape to cancel)

### Changed

- **Consistent Tile Sizing**: All Quick Access tiles now have uniform dimensions
- **Auto-sizing Layout**: Tiles automatically adjust to fit content without clipping
- **Improved Icon Display**: Icons now fit properly within tiles with better spacing
- **Enhanced Reorganize Mode**: Red X buttons persist after removing items (no need to re-enter mode)

### Fixed

- **Timer Updates**: Timer entities now reliably update countdowns after app restart
- **WebSocket Reconnection**: Timer updates properly restart when connection is restored
- **Reorganize Mode**: Fixed buttons disappearing after entity removal
- **Tile Heights**: Fixed inconsistent tile heights in Quick Access grid
- **Icon Clipping**: Fixed icon clipping issues in entity tiles
- **Drag & Drop**: Improved drag and drop stability and visual feedback

## [2.1.0] - 2024-09-15

### Added

- **Drag & Drop Reorganize**: Click the reorganize button (⋮⋮) to enter reorganize mode
- **Wiggle Animation**: Entities shake gently when in reorganize mode, similar to mobile apps
- **Drag & Drop**: Drag entities to reorder them in Quick Access
- **Remove Buttons**: Red X buttons appear in reorganize mode to remove entities
- **Visual Feedback**: Smooth animations for drag operations and hover effects

### Changed

- **Button Layout**: Reorganize and add buttons are now properly aligned in the header
- **Animation Timing**: Improved wiggle animation to be more noticeable but not distracting
- **Drag Experience**: Enhanced drag and drop with better visual feedback

### Fixed

- **Button Alignment**: Fixed vertical alignment issues with header buttons
- **Animation Performance**: Optimized animations for better performance
- **Drag State**: Improved drag state management and cleanup

## [2.0.0] - 2024-09-15

### Added

- **Complete GUI Overhaul**: Modern, clean Rainmeter-style desktop widget design
- **Quick Access Section**: Main focus area for frequently used entities
- **Entity Search**: Robust search functionality for finding and adding entities
- **Interactive Elements**: Full interactivity for lights, cameras, sensors, scenes, etc.
- **Real-time Updates**: WebSocket connection for instant entity state changes
- **Auto-updater**: Automatic updates from GitHub releases
- **System Tray**: Minimize to tray with quick access menu
- **Weather Integration**: Configurable weather display with real-time data
- **Timer Support**: Real-time countdown displays for timer entities

### Changed

- **UI Design**: Complete redesign with modern, minimalist aesthetic
- **Layout**: Single-view design focusing on Quick Access
- **Performance**: Optimized rendering and memory management
- **User Experience**: Streamlined interface with intuitive controls

### Fixed

- **Connection Issues**: Improved Home Assistant connection reliability
- **Entity Display**: Better handling of various entity types
- **Camera Feeds**: Improved camera streaming and fallback handling
- **Light Controls**: Fixed brightness slider and toggle functionality

## [1.4.1] - 2024-09-14

### Fixed

- **Security**: Updated axios dependency to fix security vulnerability
- **Dependencies**: Updated all dependencies to latest versions
- **Linting**: Fixed ESLint errors and warnings

## [1.4.0] - 2024-09-14

### Added

- **Auto-updater**: Automatic updates from GitHub releases
- **Update Notifications**: Toast notifications for available updates
- **Background Downloads**: Updates download in the background
- **Install on Quit**: Updates install when the app is closed

### Changed

- **Update Process**: Streamlined update experience
- **User Feedback**: Better notifications for update status

## [1.3.0] - 2024-09-14

### Added

- **Design System**: Consistent design tokens and layout rhythm
- **Responsive Grid**: Auto-fill dashboard grid with minimum card width
- **Enhanced Toolbar**: Consistent header structure with essential controls
- **State Badges**: Visual indicators for entity states
- **Theming**: Auto/Light/Dark theme support with OS preference detection

### Changed

- **Visual Design**: Improved spacing, radius, shadows, and surface colors
- **Layout**: Better responsive behavior and grid system
- **Performance**: Optimized rendering and update cycles

## [1.2.0] - 2024-09-13

### Added

- **Camera Feeds**: Live camera streaming with refresh handling
- **Toast Notifications**: Real-time feedback for user actions
- **Error Handling**: Improved error handling and user feedback
- **Performance**: Various performance improvements

### Fixed

- **Memory Leaks**: Fixed camera feed memory leaks
- **Connection Issues**: Improved WebSocket connection handling
- **UI Responsiveness**: Better UI responsiveness during updates

## [1.1.0] - 2024-09-13

### Added

- **Quick Controls**: Enhanced quick controls for lights, switches, media players
- **Filter System**: Filter by domain and area with hide functionality
- **Favorites**: Favorites section on default dashboard
- **Entity Management**: Better entity organization and management

### Changed

- **Dashboard**: Improved dashboard layout and organization
- **Controls**: Enhanced control interfaces for different entity types

## [1.0.0] - 2024-09-12

### Added

- **Initial Release**: First public release of HA Desktop Widget
- **Basic Functionality**: Core Home Assistant integration
- **Entity Display**: Basic entity display and control
- **WebSocket Connection**: Real-time updates from Home Assistant
- **Windows Support**: Full Windows 10/11 support with transparency

---

## Version Numbering

This project uses [Semantic Versioning](https://semver.org/):

- **MAJOR** version for incompatible API changes
- **MINOR** version for functionality added in a backwards compatible manner
- **PATCH** version for backwards compatible bug fixes

## Release Notes

Detailed release notes for each version are available on the [GitHub Releases page](https://github.com/Robertg761/HA-Desktop-Widget/releases).
