# Testing Guide

This guide explains when and how to run tests for the HA Desktop Widget project.

## When to Run Tests

### Always Run Tests:

1. **Before committing code** - Ensure your changes don't break existing functionality
2. **After making changes to any `.js` file in `src/`** - Verify your changes work correctly
3. **Before creating a pull request** - Required for PR approval
4. **After pulling updates from main** - Confirm everything still works on your machine

### Optional But Recommended:

- **During development** - Use watch mode to get instant feedback as you code
- **After updating dependencies** - Make sure new packages don't break anything
- **When fixing bugs** - Verify the fix works and doesn't introduce new issues

## How to Run Tests

### Quick Start (Most Common)

```bash
# Run all tests (runtime varies by machine)
npm test
```

**What you'll see:**

```
PASS tests/unit/state.test.js
PASS tests/unit/utils.test.js
PASS tests/unit/websocket.test.js
...
Test Suites: ... passed, ... total
Tests:       ... passed, ... total
```

✅ **All tests passing?** You're good to commit!
❌ **Tests failing?** See "What to Do When Tests Fail" below.

### Run Tests with Coverage

```bash
# See which parts of your code are tested
npm test -- --coverage
```

This generates a coverage report showing which lines of code are tested. After running, open `coverage/lcov-report/index.html` in your browser to see detailed results.

**When to use:** When you want to see if your new code is adequately tested.

### Run Specific Test File

```bash
# Test only one module
npm test -- tests/unit/state.test.js

# Test integration tests
npm test -- tests/integration/websocket-state.test.js
```

**When to use:** When working on a specific module and you want faster feedback.

### Run Tests in Watch Mode

```bash
# Auto-rerun tests when files change
npm test -- --watch
```

**When to use:** During active development. Tests automatically rerun when you save changes.
**How to exit:** Press `q` to quit watch mode.

## What to Do When Tests Fail

### Step 1: Read the Error Message

Jest provides clear error messages showing:

- Which test failed
- What was expected vs. what actually happened
- The file and line number

Example:

```
FAIL tests/unit/state.test.js
  ● State Management › setConfig › should update CONFIG state

    expect(received).toEqual(expected)

    Expected: {"theme": "dark"}
    Received: {"theme": "light"}

      at Object.<anonymous> (tests/unit/state.test.js:45:23)
```

### Step 2: Fix the Issue

Common causes:

- **Your code has a bug** - Fix the logic in your source file
- **The test is outdated** - Update the test to match new behavior
- **You changed function signatures** - Update tests that call the changed function

### Step 3: Rerun Tests

After fixing, run `npm test` again to verify the fix.

### Step 4: Ask for Help (If Needed)

If you're stuck:

1. Look at similar tests in the same test file for patterns
2. Check neighboring tests under `tests/unit/` or `tests/integration/` for shared setup patterns
3. Ask a maintainer or create a GitHub issue

## Quick Reference

| Command                                | Use Case                                           |
| -------------------------------------- | -------------------------------------------------- |
| `npm test`                             | Run all tests (do this before commits)             |
| `npm test -- --coverage`               | See test coverage report                           |
| `npm test -- --watch`                  | Auto-rerun tests during development                |
| `npm test -- tests/unit/state.test.js` | Run single test file                               |
| `npm run lint`                         | Check code style (also recommended before commits) |

## Test Statistics

- **Current suite list**: Run `npm test -- --listTests` to see the test files in this checkout.
- **All tests should pass** before committing.
- **Run time**: Varies by machine and by whether you run the full suite or targeted files.
- **Coverage**: Run `npm test -- --coverage` when you need current coverage numbers.

## Additional Resources

- **Existing patterns:** Start with nearby tests in `tests/unit/` and `tests/integration/`
- **Test setup:** Shared mocks and fixtures live under `tests/mocks/` and `tests/fixtures/`
- **CI/CD:** Tests run automatically on every pull request

---

**Remember:** Tests are here to help you catch bugs early. Running them regularly saves time in the long run!

## Ratchet guards

Some rules are not yet met everywhere, so their tests compare today's problems with a checked-in baseline instead of demanding zero. The baseline only shrinks:

- A problem that is not in the baseline fails the test. Fix it; never add it to the baseline.
- A baseline entry whose problem is gone also fails the test, and the message lists the lines to delete. Delete them in the same change that fixes the problem.
- A contrast failure must not get worse than the ratio recorded in its baseline entry.
- An undefined-property entry records how many times its file reads that name. Another read fails the test, and so does a fix that removes only some of them: lower the count, and delete the line when it reaches zero.

| Rule                                                                                                                                  | Test                               | Baseline in `tests/fixtures/`                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------- |
| No `var(--x)` without a fallback reads a custom property that nothing defines (CSS, `index.html`, renderer JavaScript)                | `css-undefined-properties.test.js` | `css-undefined-properties-baseline.json`                                            |
| Every custom property a stylesheet defines or the renderer writes is read by some `var()`                                             | `css-unread-properties.test.js`    | none: the `SCALE_STEPS` and `KNOWN_UNREAD` lists in the test itself                 |
| Text tokens meet WCAG contrast on the window, panel, tile and dialog surfaces, and every accent does in both themes and high contrast | `theme-contrast.test.js`           | `theme-contrast-baseline.json`                                                      |
| No language pack value is still the English text                                                                                      | `locale-pack-manifest.test.js`     | `locale-pack-untranslated-baseline.json`, `locale-pack-untranslated-allowlist.json` |

The contrast test loads the real stylesheets into jsdom, runs the real theme functions from `src/ui-utils.js` and the accent maths from `src/color-math.js`, and resolves the tokens through `tests/helpers/css-cascade.js`, so a change to a token or to the accent maths moves the numbers. It measures each token on the window, the main view's veiled panel, a Quick Access tile, a main view tile over the panel, a dialog, an accent tint and a lit tile, for the ten presets and for the holiday accents and some extreme custom colours. A status colour is measured through its `--<name>-text` variant (`--success-text`, `--warning-text`, `--error-text`), which is the token every rule that draws status colour as text reads. `css-text-contrast.test.js` checks the rules themselves: the colour a text rule resolves to on the surface the markup puts it on. The allowlist holds words a language really writes the English way (brand names, cognates, tray abbreviations), and it also fails when an entry turns out to be translated.

If two branches both delete lines from the same baseline, Git reports a conflict on neighbouring lines. Keep both deletions. If both lower the same read count, apply both reductions; the test names the number it expects.

`css-dead-selectors.test.js` is a guard without a baseline: it fails when a selector in `styles.css` or `dashboard-workflows.css` needs a class or id that no markup or script names (a name built at run time from a `prefix-${...}` template counts as produced). Delete the rule; if a library or a change that is not in the tree yet produces the name, list it in the test with the reason.

## Visual snapshots

`npm run snapshots` builds the renderer, starts a mock Home Assistant and drives the real app over the Chrome DevTools Protocol, saving `<os>-<scene>-page.png` (web contents) and `<os>-<scene>-screen.png` (the screen around the window) for every scene in `scripts/visual-snapshots/scenes.cjs`. The Visual snapshots workflow runs on manual dispatch or on pull requests labeled `visual-snapshots` (so everyday PRs do not starve required macOS CI runners), capturing Windows, Windows 11 ARM, macOS and Linux and uploading the images for side-by-side comparison. Nothing is compared automatically.

The scenes cover the main view, popups and dialogs (the helper, vacuum, to-do, calendar and repair dialogs have a page of their own in the fixture), every Settings page (with the search showing results and nothing found, an inline error under the Home Assistant URL, the icon picker open, the alert picker narrowed to a few rows and to none, the Hotkeys list on its second page, the Updates row as an error, a download, an update ready and a package that updates by hand, and Settings over a holiday; the update scenes name the event they stand for, and a test checks them against `src/update-status.js`), the camera viewer (with its sound toggle showing, at the default and a narrow width and in German), the first-run wizard, the light theme (with the holiday art that was drawn for dark tiles), the main view, Appearance settings, a popup and the first-run wizard in both themes with four accents (`contrast-*`, with connection result and sync error lines), German, Arabic (the main view, popups with their mirrored sliders, the palette, notifications, diagnostics, Settings and edit mode), Hindi and Chinese (for their scripts' typography), a 340px window, a touch screen (`coarse-pointer-*`, with the stylesheet's coarse-pointer block switched on where it stands, as media emulation cannot set the pointer), forced colours (a dark and a light contrast theme, and two pins), the Readable preset (the main view, Settings, popups, edit mode, a focused running timer and pins), the page tab strip with 1 to 12 pages (normal and edit mode, light, right to left, keyboard focus), edit mode in compact density and with graph and camera tiles, the `layout-*` scenes (the default 500x600 window, a window as narrow as 150% text makes it, the smallest window, 130% and 150% text, a wide 900x700 window, an edge-case page of long names and readings (and again with the sensors' values at the largest size), a media tile whose title is far too long (with an artist and without, at 340px, light, and right to left), a lost connection with a full page of tiles, and German, French, Spanish and Arabic; some of them fail the scene when a box leaves its parent, when the names in a row do not start at the same height, or when a sensor's line runs through its text), the dashboard's data (`tiles-security` and its light twin: locks and alarm panels in every state, a window, a low battery and a person, `tiles-glow-off`, `graph-hover-left` and `-right` over a comparison graph with a day of history, `notifications-markdown`, and the dialogs that follow their device: `popup-media-long-title`, `popup-cover-no-position`, `popup-light-rgb`, `popup-climate-unavailable`), media tiles and desktop pins (a `pin-*` scene for every pin family at the default 168x148 size, and for the strained cases in German, French, Spanish and Arabic, at 150% interface size and in the light theme), the `format-*` scenes (a page of readings, timestamps, a duration, a paused timer and device class words in English, German and Arabic, and the command palette in French). The mock Home Assistant answers history requests only for the few sensors the fixture gives rows (`buildHistories`), so other tiles' charts stay as they were, and a scene that calls `ctx.showNotifications()` (`notifications-markdown`) sends the persistent notifications `buildSubscriptionEvents` lists to the app's open subscription (`pushEvents` in the mock), so no other scene has a bell in its header; the runner takes them away again after the scene. Four scenes show text that is easy to get wrong in a language or a size: the light pop-up with a brightness and a colour that match two of its presets (so the chips show which is selected), the Restore dashboard list (restore points that differ by what they hold, one with a page nobody named), the language pack rows, and the profile sync buttons. A scene lists only what it changes from the fixture (`scripts/visual-snapshots/fixture.cjs`), so scenes are independent. The runner puts back only the settings it lists (`frostedGlass`, the pages, `entityAlerts`, `primaryCards`, comparison graphs and tile options), so a scene that changes anything else, like the first-run scenes that empty the server address, has to come last. It also closes every dialog and puts Settings back on its General page at the top (Settings reopens on the page it was left on), so a scene that opens Settings and does not choose a page sees the first one. The Hotkeys search box keeps its text across scenes and the entity list is drawn from it, so every scene that opens that page sets the box itself (`openHotkeysPage` in `scenes.cjs`) and waits for the rows. The list is shown only while the Entity hotkeys switch is on, so a scene that photographs it turns the switch on, with `hotkeysOn` or with hotkeys of its own in `globalHotkeys`. The clock, the date, the running timer and the media progress follow the wall clock, and the seasonal scenes use random backgrounds; everything else is fixed, and toasts are cleared before each capture.

To run it by hand on Linux, use a private display, session bus and home directory so the app cannot reach your real desktop or keyring:

```bash
npm run build:renderer
HOME="$(mktemp -d)" SNAPSHOT_DEBUG_PORT=9362 SNAPSHOT_SCENES='popup|pin' \
  xvfb-run -a -s "-screen 0 1280x900x24" dbus-run-session -- \
  node scripts/visual-snapshots/run.cjs /tmp/snapshots
```

On a desktop with D-Bus service files for a keyring, a portal or a file manager, the private session bus starts them, and the app can wait about 25 seconds for each before its first window loads (the run then times out waiting for the tiles); start the bus with a configuration that has no service directories (`dbus-run-session --config-file=<a copy of /usr/share/dbus-1/session.conf without its <standard_session_servicedirs/> line> -- node ...`). `SNAPSHOT_DEBUG_PORT` (default 9333) lets several runs share a machine, and `SNAPSHOT_SCENES` is a regular expression over scene names. A scene that fails is skipped, a `<scene>-failed-page.png` shows where it stopped, and the run exits non-zero at the end. The first run after a quiet period can time out waiting for the Quick Access tiles (the log shows "Network service crashed" first); run it again. To add a scene, add an entry to `scenes.cjs` and, if it needs an entity the fixture lacks, add that to `fixture.cjs`. An entity only that scene should see (the Hotkeys list is paged only in a home with more than 50 lights, which would fill every other list that names entities) goes in the scene's `extraStates` instead: a function the runner calls for the entities to send to the app as `state_changed` events before the scene, and to remove again after it. The fixture window is 500x660 at (100, 20) so it fits the 1024x768 Windows runners above their taskbar. A window cannot be bigger than its screen: the macOS runner's display holds a 900x700 window only to 900x674 high, so a scene that asks for more goes on at the size it gets and the log says so ("the screen holds a 900x674 window"), and only a window that never settles is reported as a timeout. The Windows and macOS runners also run with reduced motion on, which the stylesheet turns into 0.01ms transitions on everything that has no `transition: none`: a layout check that reads a box in the same frame as the script that moved it sees the old place, so anything a script positions (the comparison graph's tooltip) opts out of transitions. To see a scene as those runners do, set `SNAPSHOT_REDUCED_MOTION=1`.

The workflow runs each OS's scenes in two jobs, with `SNAPSHOT_SHARD=1/2` and `SNAPSHOT_SHARD=2/2`. With every scene in one job, a slow windows-latest runner ran past the job's 45-minute limit. A shard is a contiguous run of the scene list, never every second scene, because the first-run scenes have to come after every scene that needs the app connected, and they all land in the last shard (with the start-up scenes after them, which start an app of their own). `SNAPSHOT_SCENES` applies first, the scenes this OS cannot stage (a scene's `platforms`) drop out next, and the shard is cut from the scenes left, so `SNAPSHOT_SCENES=popup SNAPSHOT_SHARD=2/2` runs the second half of the popup scenes and each OS halves the scenes it runs. The halves hold equal numbers of scenes, and the first takes one more when the count is odd. Nothing is weighted: in CI a scene takes 2.5 to 3 seconds on average and about 6 at most, and the two halves of the list took within 8% of each other on every OS. Each job uploads `visual-snapshots-<OS>-shard-<k>`, and a merge job then joins an OS's two halves into one artifact. Download that one: `visual-snapshots-Windows` (windows-latest, Windows Server 2025 at the time of writing; a job's "Set up job" log names the system and image a run used, under Operating System and Runner Image), `visual-snapshots-Windows-11-arm`, `visual-snapshots-macOS` or `visual-snapshots-Linux`. The shard artifacts expire after a day. Until then, re-running only a failed shard merges its new half with the other half from the first attempt; after that, re-run all jobs.

## Interactive Electron tests

With Node 22.18+ and dependencies installed, run `npm run build:renderer` (also builds the preload), then `npm run test:e2e` from a desktop session or `xvfb-run -a npm run test:e2e` on headless Linux. Rebuild after app changes. The first launch may download Electron. Linux CI prepares the Chromium sandbox helper before running the suite.

Each launch uses a temporary profile and lets Electron choose its own debugging port. The connected tests share the visual snapshot fixture and a loopback Home Assistant server. They check Quick Access, Command Search, desktop pin updates and Settings persistence. A second launch starts with an empty profile and stops before authorizing the server.

Add flows in `tests/e2e/run.cjs`. Use the driver’s `wait` for renderer conditions and `waitFor` for external effects such as a window closing. For device commands, check the mock’s `serviceCall` event before sending the new state with `server.changeStates`. Keep independent startup cases in separate tests so each gets its own cleanup.

## Manual testing on real machines

Automated tests and the Linux screenshots cannot show real window managers, other operating systems, mixed-scale monitors, contrast themes and screen readers, input methods, camera streams, or a machine left running for a day. The [4.0 cross-platform test plan](testing/PLATFORM-TEST-PLAN-4.0.md) lists those checks, one section per environment, for volunteers with Windows, macOS or other Linux desktops.

## Native Hyprland verification

The Xvfb smoke test exercises X11. Linux CI also runs the Rust protocol tests, which check independent surface placement, popup elevation, backpressure, and output loss. Before a release intended for Omarchy, run the packaged compositor test below on Hyprland. It requires Node 22 or newer and must use a disposable profile.

Build with `npm run dist:arch`. In a terminal on the Hyprland desktop, start a private D-Bus session so the test does not use your running widget's portal registrations:

```sh
export HA_WIDGET_TEST_ROOT="$(mktemp -d -t ha-widget-wayland-XXXXXX)"
export HA_WIDGET_TEST_BINARY="$PWD/dist/linux-unpacked/home-assistant-widget"
export HA_WIDGET_TEST_REPO="$PWD"
dbus-run-session -- bash
```

Inside that shell:

```sh
export XDG_CONFIG_HOME="$HA_WIDGET_TEST_ROOT/config"
export XDG_DATA_HOME="$HA_WIDGET_TEST_ROOT/data"
export XDG_STATE_HOME="$HA_WIDGET_TEST_ROOT/state"
# Supply the same desktop identity that a package installer supplies.
node -e 'require("./src/linux-desktop-entry.cjs").ensureAppImageDesktopEntry({env:{...process.env,APPIMAGE:process.env.HA_WIDGET_TEST_BINARY},iconPath:"build/icon.png"})'
/usr/lib/xdg-desktop-portal-hyprland > "$HA_WIDGET_TEST_ROOT/hyprland-portal.log" 2>&1 &
HA_WIDGET_TEST_PORTAL_BACKEND=$!
/usr/lib/xdg-desktop-portal > "$HA_WIDGET_TEST_ROOT/portal.log" 2>&1 &
HA_WIDGET_TEST_PORTAL=$!
"$HA_WIDGET_TEST_BINARY" --user-data-dir="$HA_WIDGET_TEST_ROOT/profile" --remote-debugging-port=19348
node scripts/verify-wayland.cjs \
  --binary "$HA_WIDGET_TEST_BINARY" \
  --profile "$HA_WIDGET_TEST_ROOT/profile" \
  --state-home "$XDG_STATE_HOME" --portal
```

The test checks native layer placement for the main widget and two pins, capability reporting, isolated startup settings, launcher commands, live palette replacement, real portal activation, popup elevation, and unchanged compositor animations. It saves a JSON report and screenshot in the disposable profile. It dispatches the registered portal target; it does not assign a key in your Hyprland configuration. Check the proposed key combination for conflicts and press it yourself when testing actual key assignment.

After inspecting the test widget, quit it from its tray menu. Stop the two test portals with `kill "$HA_WIDGET_TEST_PORTAL" "$HA_WIDGET_TEST_PORTAL_BACKEND"` and exit the private shell. Keep the JSON report and screenshot as release evidence; delete the disposable directory when finished.

Also exercise physical dragging, monitor removal/reconnection, fractional scaling, suspend/resume, and a connected Home Assistant dashboard on the hardware you intend to support. The protocol and geometry tests simulate output loss and scaling, but cannot establish driver-specific behavior. A nested compositor whose virtual output reports zero dimensions is not a valid visual test display.
