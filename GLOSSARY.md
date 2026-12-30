# Glossary

The words this codebase uses for its own concepts. Use them in code, comments, tests and docs so a
name means one thing everywhere. Architecture words (module, interface, seam, adapter, depth) follow
the deep-module vocabulary: a **deep** module hides a lot of behaviour behind a small interface.

## The widget

- **Page**: one dashboard tab of tiles. Stored as a `customTabs` entry; older code also says "tab"
  or "view". Say "page" in new code and in anything a user reads.
- **Page strip**: the row of page tabs above the tiles, in the person's order, with the **Right
  now page** at its own place among them.
- **Right now page**: a page nobody builds, showing what is on, open or needs attention. It sits on
  the page strip like a page but is not one of the person's pages: it cannot be renamed,
  duplicated or deleted, and holds no tiles of its own. _Avoid_: Right now tab (for the page).
- **Reorganize mode**: the state in which tiles and pages are arranged (dragged, moved with Alt and
  the arrow keys), renamed, duplicated and deleted. Pages are added in it and outside it (Add
  page, beside the page tabs). _Avoid_: edit mode.
- **Move** (a tile to another page): the tile leaves the page it was on and joins the end of the
  other page; the same entity on any third page stays. Unlike **duplicate page**, it never copies.
- **Tile**: an entity shown on a page (a Quick Access tile). Its size is its **tile span**; its
  per-tile settings are **tile options**.
- **Primary card**: the weather, time or media card above the pages.
- **Starter**: the dialog that makes a home's first page, opened by the wizard straight after
  sign-in, in the browser or with a token saved in Settings (`firstRun: true`, which adds a line of
  welcome and Skip for now), offered on an
  empty dashboard, and by Add page while the home's one page is still empty and Home
  Assistant is connected (the Add page dialog as `showAddPageModal({ starter: true })`; its choices are
  in `src/room-dashboard.js`). What it opens on follows the home: a **small home** (12 controls or
  fewer) gets every control on one page; a bigger home with at least half of its controls in rooms
  gets its rooms to tick, a page for each; any other bigger home gets the Starter's own choice of
  eight. Filling an empty page beside pages that already exist, it starts from one room like Add
  page. **Quick picks**, in it and in Add page, are rooms of the home (the six with the most
  controls); beside the rooms to tick the Starter has none, and Add page offers likely names
  until the rooms have loaded and in a home with no rooms.
- **Control** (Starter): an entity a page can start with: a light, switch, climate, fan, cover or
  media player, then a vacuum, humidifier or water heater, that is available and is not a device's
  own setting. Sensors, buttons, locks, scenes and scripts are listed but never ticked for the
  person.
- **Desktop pin**: one entity in its own small window on the desktop.
- **Right now page**: the page that builds itself from the live states, after the person's own
  pages (`src/right-now.js`, setting `ui.rightNowPage`). It is not stored, and is made of **Right
  now groups**, each with a chip above the tiles.
- **Alarm** (Right now): a smoke, carbon monoxide, gas, heat, leak or safety binary sensor that is
  on, or a triggered alarm panel. First on the Right now page, and counted by the red **alarm
  dot** on its tab from any page. Not an alert: an alert comes from an alert rule the person set
  up. See `docs/adr/0003-right-now-alarms-and-problems.md`.
- **Problem** (Right now): a `problem` or `tamper` binary sensor that is on. It needs a look, like
  a low battery, and does not light the alarm dot.
- **Pinned strip**: two to eight compact entity tiles in one horizontal or vertical desktop pin window. Its membership, order, orientation and position stay on this computer.
- **Hidden pins**: desktop pins put out of sight from the tray (Hide Desktop Pins) until shown
  again or the widget restarts; they keep their place. Not the same as unpinning.
- **Paused hotkeys**: every global key the widget grabs, entity hotkeys and the show-widget
  hotkey, let go from the tray (Pause Hotkeys) until resumed or the widget restarts. Not the same
  as turning hotkeys off in Settings, which is saved.
- **Tray quick actions**: Hide Desktop Pins, Pause Hotkeys and Restart Widget in the tray menu.
- **Alert rule**: a condition on an entity that raises an alert (`entityAlerts.alerts[id]`).
- **Pop-up card** (pop-up alert card): a small window an alert rule can open instead of a system
  notification, with a camera and up to two buttons (`popup` on the rule; `src/alert-popup*.cjs`,
  `src/alert-popup-view.js`). Its buttons are run by Entity Actions in the app window.
- **Recent alerts**: the alerts this computer's alert rules raised in the last week (the newest
  50), listed in the bell's **Alerts** tab so one that went off while nobody was looking can still
  be read. Kept on this computer only, never synced. Not the same as Home Assistant's
  **notifications**, which Home Assistant keeps until someone dismisses them and which have the
  bell's other tab.
- **Held alert**: an alert that went off during its rule's quiet hours. It is not shown (no toast,
  system notification or pop-up card) but is listed in recent alerts, marked as held.
- **Quiet hours summary**: the one notification shown when a rule's quiet hours end, counting the
  alerts they held and naming those still true; it opens recent alerts at the held ones. A widget
  that was not running then shows it when it next runs, until that rule's quiet hours start again.
- **Still true**: a held alert whose entity is still in the condition it was held for: the state a
  State Change rule saw it change to, or still meeting a Specific State or threshold rule.
- **Unseen alerts**: recent alerts that arrived after the Alerts tab was last opened. The bell
  counts them with Home Assistant's notifications.
- **Profile** has three meanings; name which one:
  - **synced profile**: the document profile sync reads and writes, made of **sync sections**;
  - **HA profile**: the part of the config Home Assistant can push with `apply_profile`;
  - **profile folder**: the app's own data folder (`IS_ISOLATED_PROFILE`).

## Cloud Sync

- **Cloud Sync account**: a person's account on the hosted sync service, reached by signing in
  with Google or GitHub. One account per verified email address.
- **Signed-in device**: one sign-in to a **Cloud Sync account** on one computer. Signing in again
  on the same computer makes a new one; it ends when signed out, when the account is deleted, or
  after long disuse. The service calls it a session.
  _Avoid_: session (in anything a user reads), login, computer
- **Sign out a device**: end one **signed-in device** from any other, so that computer can no
  longer read or write the synced profile. What it already downloaded stays on it.
  _Avoid_: revoke, remove device, log out

## Home Assistant companion

- **Companion integration**: the optional Home Assistant custom integration (HA Desktop Widget
  Companion) that lists the computers running the app and can show, hide, switch the page of, or
  send an **HA profile** to each.
- **Desktop ID**: the random ID that names one installation of the app to the companion
  integration. Not shared by profile sync.
- **Companion session**: one computer's live link with the companion integration over one
  connection, from its registration and command subscription until either side ends it. Home
  Assistant can end it without saying so; the app then registers again. _Avoid_: command link,
  companion connection.

## Modules

- **Entity Actions** (`src/entity-actions.cjs`): what an entity can do and doing it.
  `describeEntity` says which actions an entity offers and what a click does; the runner made by
  `createEntityActions` sends the service call with optimistic state and debounce. Tiles, pins, the
  command palette, hotkeys and the Omarchy bar all ask it.
- **Settings field registry** (`packages/widget-renderer/src/settings-fields.cjs`): every setting
  declared once (shape, default, sync section, local-only, whether it holds entity ids). Settings
  files, profile sync, the HA profile, entity renames and defaults are views of it. A new setting
  is one entry here.
- **HA session** (`src/ha-session.js`): the Home Assistant connection protocol in the app window
  (login, bootstrap, snapshot, kept favourites) and its one batched **change feed**.
  `src/websocket.js` is its transport.
- **Config store**: owns config changes, one per process.
  - **Main config store** (`src/main-config-store.cjs`): serialized, durable, revision-stamped
    writes with rollback; effects subscribe once, keyed by the change's **origin**.
  - **Renderer config store** (`src/config-store.js`): sends a change to main through the
    renderer host, validates and adopts the answer, and rolls back on failure.
- **Profile sync engine** (`src/profile-sync-engine.cjs`): pulls, pushes, backups and key changes
  for profile sync. Its **sync target** is the seam with two adapters: a **folder** file and
  **Cloud Sync**.
- **IPC route table** (`src/ipc-routes.cjs`): every IPC channel declared once with the **sender
  roles** allowed to call it (`main`, `desktop-pin`, `alert-popup`). A new kind of window is a new
  role.
- **Login item** (`src/login-item.cjs`): start at login, with one adapter per platform.
- **First-run wizard** (`src/first-run-wizard.js`): the steps a new install walks through before
  it has a connection (welcome, Home Assistant address, browser authorization); it then opens the
  Starter. The renderer calls `sync()` whenever the config may have changed, with its own reasons
  to stay hidden; the wizard decides whether to show and on which step.
- **Next card** (`src/next-steps-card.js`): the dismissible "What to try next" card under a new
  install's first page: pins, a one-click popup hotkey, the search, the Right now page, where the
  app goes when closed, and two switches that are off until ticked (Login item, usage ping). The
  wizard **offers** it when it shows for an install with no pages; that it was offered, seen
  (the page goes to it once) and dismissed is kept in this computer's localStorage, not in the
  config. It asks main again for what it is drawn from when Settings closes and when the window
  comes back to the front. On Hyprland's desktop layer it carries the popup hotkey help and shows
  before any page is made.
- **Address check** (`src/address-check.cjs`, run by `src/ha-oauth.cjs`): what the app learns about a
  Home Assistant address before the browser opens to sign in. It asks `/auth/providers`, which
  Home Assistant answers with JSON, follows redirects to the address sign-in will use, and tells
  apart unreachable, not Home Assistant, a gateway in front of it (an access proxy's sign-in page),
  an untrusted certificate, and http/https typed the wrong way round. When the port typed (8123 or
  none) finds nothing that is Home Assistant it tries the other once. Its `normalizeAddress` is
  the one reading of a typed address, in the renderer and main alike. The First-run wizard and
  Settings word each outcome the same way.
- **Unprotected sign-in** (`src/unprotected-sign-in.cjs`): where a Linux setup with no keyring
  keeps its Home Assistant sign-in once its user chose **Stay signed in without a keyring**
  (`homeAssistant.keepSignInWithoutKeyring`): one owner-only, unencrypted file holding either the
  browser authorization or the access token. Off by default and only turned on through its
  warning; turning it off deletes the file, and a keyring found at a later start takes the sign-in
  over and withdraws the choice.
- **Home Assistant port**: 8123, which Home Assistant has always used and still uses in a
  container and on installs set up before 2026.8. Home Assistant OS installed since then answers
  on the scheme's own port (no `:8123`). Neither is "legacy".
- **Dialogs** (`src/dialogs.js`): opening and closing dialogs, focus trapping and toasts.
- **Colour maths** (`src/color-math.js`): pure colour and contrast helpers; never mocked in tests.

## Releases

- **Release**: one published version on GitHub Releases, stable (`vX.Y.Z`) or **beta**
  (`vX.Y.Z-beta.N`, a prerelease).
- **Release file set**: the exact files a release must carry, by platform and by stable or beta. A
  release with a file missing or a file the set does not name is not published.
- **Update manifest**: a `latest.yml`, `latest-mac.yml`, `latest-linux.yml` or
  `latest-linux-arm64.yml` in a release. It names the file an installed copy downloads to update,
  with that file's hash and size. Linux has one per processor; `latest.yml`, the Windows one, is
  read on every processor and names the installer for each.
- **Signed checksum list**: `SHA256SUMS`, the hash of every file in the release, and
  `SHA256SUMS.sig`, its signature. The app installs an update only when the file is in this list.
- **Smoke launch**: starting a build with `--smoke-test`, which opens the app on a throwaway profile,
  waits for the window and tray, and quits with success or failure.
