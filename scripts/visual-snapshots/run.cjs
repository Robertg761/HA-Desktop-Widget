#!/usr/bin/env node
/**
 * Visual snapshots of the real app on the current OS.
 *
 * Starts a mock Home Assistant, launches the unpacked app (`electron .`) against a throwaway
 * profile, drives it over the Chrome DevTools Protocol, and saves two PNGs per scene:
 *   <scene>-page.png    the web contents;
 *   <scene>-screen.png  that area of the real screen, including what the OS draws behind and
 *                       around the window (Windows acrylic, macOS vibrancy, shadows, fonts).
 * The screen capture is best effort: if the OS refuses (permissions, no display), the page
 * capture still lands and the run continues. The scenes live in scenes.cjs; a scene that fails
 * is reported and skipped, and the run exits non-zero once the others are done.
 *
 * Most scenes share one running app. A scene with a `startup` is about how the app starts (a first
 * install, a saved token this computer cannot read), which no change to a running app can show, so
 * it gets an app of its own on a profile written for it, once the shared scenes are done. A scene
 * with `platforms` runs only on those (process.platform values).
 *
 * Usage: npm run build:renderer && node scripts/visual-snapshots/run.cjs [outDir]
 * Needs Node 22+ (global WebSocket). On Linux run it under xvfb-run.
 *
 * Environment:
 *   SNAPSHOT_DEBUG_PORT   the app's remote debugging port (default 9333); give parallel runs on
 *                         one machine different ports
 *   SNAPSHOT_SCENES       only run scenes whose name matches this regular expression
 *   SNAPSHOT_SHARD        k/n: of the scenes left, only run the k-th of n contiguous parts, so CI
 *                         can split the suite across jobs (see shard.cjs)
 *   SNAPSHOT_REDUCED_MOTION  set to 1 to run with the OS's reduced-motion setting on, as the
 *                         Windows and macOS runners do
 *   SNAPSHOT_CLEAR_DESKTOP  set to 1 on a Windows runner to clear the screen around the app before
 *                         each screen capture (desktop-keeper.cjs); it ends wsl.exe and minimizes
 *                         every other window, so leave it unset on your own computer
 */

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startMockHomeAssistant } = require('./mock-home-assistant.cjs');
const {
  DROP_FOCUS,
  FAILING_ENTITIES,
  RESET_SETTINGS_VIEW,
  RESETTABLE_SETTINGS,
  TOKEN,
  WINDOW_POSITION,
  WINDOW_SIZE,
  buildCameraPictures,
  buildConfig,
  buildHistories,
  buildServiceResponses,
  buildServices,
  buildStates,
  buildSubscriptionEvents,
} = require('./fixture.cjs');
const { scenes } = require('./scenes.cjs');
const { parseShard, selectScenes } = require('./shard.cjs');
const { leftWindowOnScreen, startDesktopKeeper } = require('./desktop-keeper.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT_DIR = path.resolve(process.argv[2] || path.join(ROOT, 'visual-snapshots'));
const DEBUG_PORT = Number(process.env.SNAPSHOT_DEBUG_PORT) || 9333;
const SCENE_FILTER = process.env.SNAPSHOT_SCENES ? new RegExp(process.env.SNAPSHOT_SCENES) : null;
const SCREEN_MARGIN = 32;
// CDP's modifier bit for Ctrl in Input.dispatchKeyEvent.
const CTRL = 2;
// Language packs are not bundled (except German); scenes in these languages need the repo's pack
// installed in the profile, which is also the version a PR is changing.
const INSTALLED_PACKS = ['ar', 'es', 'fr', 'hi', 'zh'];

// A light, warm Omarchy palette (colors.toml): nothing like the dark default, so a scene can tell
// the palette's mode, colours and borders from the app's own.
const OMARCHY_PALETTE = [
  'background = "#f4efe4"',
  'foreground = "#2b2418"',
  'accent = "#c2410c"',
  'selection_background = "#e3d2ad"',
  'light_foreground = "#2b2418"',
  '',
].join('\n');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The Windows runner's desktop is cleared again before each screen capture (desktop-keeper.cjs),
// around the app that is running now. The captures taken with a window still over it are named at
// the end of the run.
let desktopKeeper = null;
let runningAppPid = 0;
const desktopClearedBefore = [];
const desktopCoveredIn = [];

async function waitFor(check, { timeoutMs = 30000, intervalMs = 250, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

/** Minimal CDP client over Node's global WebSocket. */
async function connectCdp(webSocketUrl) {
  const socket = new WebSocket(webSocketUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  };
  return { send, evaluate, close: () => socket.close() };
}

/** Grab a rectangle of the real screen with the platform's own tool. */
function captureScreen(file, { left, top, width, height }) {
  const x = Math.max(0, Math.round(left - SCREEN_MARGIN));
  const y = Math.max(0, Math.round(top - SCREEN_MARGIN));
  const w = Math.round(width + SCREEN_MARGIN * 2);
  const h = Math.round(height + SCREEN_MARGIN * 2);
  try {
    if (process.platform === 'darwin') {
      execFileSync('screencapture', ['-x', '-R', `${x},${y},${w},${h}`, file]);
    } else if (process.platform === 'win32') {
      const script = [
        'Add-Type -AssemblyName System.Drawing',
        `$bmp = New-Object System.Drawing.Bitmap ${w}, ${h}`,
        '$g = [System.Drawing.Graphics]::FromImage($bmp)',
        `$g.CopyFromScreen(${x}, ${y}, 0, 0, $bmp.Size)`,
        `$bmp.Save('${file.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
      ].join('; ');
      execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]);
    } else {
      execFileSync('import', ['-window', 'root', '-crop', `${w}x${h}+${x}+${y}`, file]);
    }
    return true;
  } catch (error) {
    console.warn(`Screen capture failed (${path.basename(file)}): ${error.message}`);
    return false;
  }
}

// Toasts last up to 20 s, and Linux runners without a keyring raise two at start-up, so one
// would otherwise sit in every scene that follows the action that raised it.
const REMOVE_TOASTS = `document.querySelectorAll('#toast-container .toast').forEach((toast) => toast.remove())`;

const OPEN_DIALOGS = `[...document.querySelectorAll('.modal, .command-palette-overlay')].filter((element) =>
  !element.classList.contains('hidden') &&
  !element.classList.contains('modal-closing') &&
  element.getClientRects().length > 0
).length`;

const CLICK_DIALOG_CLOSE = `(() => {
  const dialogs = [...document.querySelectorAll('.modal, .command-palette-overlay')].filter((element) =>
    !element.classList.contains('hidden') &&
    !element.classList.contains('modal-closing') &&
    element.getClientRects().length > 0
  );
  const top = dialogs[dialogs.length - 1];
  if (!top) return false;
  const button = top.querySelector('.close-btn, [id^="close-"], [id$="-cancel"], .btn-secondary');
  if (button) button.click();
  else top.remove();
  return true;
})()`;

function installLocalePacks(profileDir) {
  const installed = path.join(profileDir, 'locales');
  fs.mkdirSync(installed, { recursive: true });
  for (const locale of INSTALLED_PACKS) {
    fs.copyFileSync(
      path.join(ROOT, 'locale-packs', `${locale}.json`),
      path.join(installed, `${locale}.json`)
    );
  }
}

async function listTargets() {
  const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  return response.json();
}

const PLATFORM_TAG = { darwin: 'macos', win32: 'windows' }[process.platform] || 'linux';

/**
 * Start the app on a profile and connect to its main window. On Linux the app reads the active
 * Omarchy theme from its state directory, so that moves into the profile instead of reaching for
 * the real home (see prepare for the scenes that stage a palette there).
 */
async function launchApp(profileDir, extraEnv = {}) {
  const electron = require('electron');
  const env = { ...process.env, ...extraEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  env.XDG_STATE_HOME = path.join(profileDir, 'state');
  const app = spawn(
    electron,
    [
      '.',
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${DEBUG_PORT}`,
      ...(process.env.SNAPSHOT_REDUCED_MOTION === '1' ? ['--force-prefers-reduced-motion'] : []),
    ],
    { cwd: ROOT, env, stdio: 'inherit' }
  );
  runningAppPid = app.pid;
  try {
    const target = await waitFor(
      async () =>
        (await listTargets()).find(
          (entry) => entry.type === 'page' && /index\.html(?!.*mode=desktop-pin)/.test(entry.url)
        ),
      { label: 'the main window' }
    );
    const cdp = await connectCdp(target.webSocketDebuggerUrl);
    // Without a window manager nothing is focused; popups and the palette act on focus.
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    return { app, cdp };
  } catch (error) {
    await stopApp(app);
    throw error;
  }
}

async function stopApp(app) {
  // The app hides to the tray instead of quitting on SIGTERM (macOS especially), and its open
  // socket to the mock server would keep this process alive, so escalate to SIGKILL. The next
  // app needs the debugging port this one holds, so wait until it has gone.
  app.kill();
  await sleep(1500);
  if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL');
  await waitFor(() => app.exitCode !== null || app.signalCode !== null, {
    label: 'the app to exit',
    timeoutMs: 10000,
  }).catch((error) => console.warn(error.message));
}

/** What every scene's setup can do with the page, on the shared app or one of its own. */
function pageContext(cdp) {
  return {
    CTRL,
    sleep,
    ev: (expression) => cdp.evaluate(expression),
    async click(selector) {
      const found = await cdp.evaluate(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.click(); return !!el; })()`
      );
      if (!found) throw new Error(`Nothing matches ${selector}`);
    },
    /** Let Chromium hit-test the point, including anything clipped by a scroller. */
    async clickAt(x, y) {
      const click = { x, y, button: 'left', clickCount: 1 };
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...click });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...click });
    },
    waitForSelector: (selector) =>
      waitFor(() => cdp.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), {
        label: selector,
        timeoutMs: 10000,
      }),
    /** Fail the scene unless a page expression is truthy right now (a layout check). */
    async expect(expression, label) {
      if (!(await cdp.evaluate(`!!(${expression})`)))
        throw new Error(`Layout check failed: ${label}`);
    },
    /** Wait until a page expression is truthy. */
    waitForExpression: (expression, label = expression) =>
      waitFor(() => cdp.evaluate(`!!(${expression})`), { label, timeoutMs: 10000 }),
    async pressKey(key, { code = key, keyCode = 0, modifiers = 0, text } = {}) {
      const event = {
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
        modifiers,
      };
      await cdp.send('Input.dispatchKeyEvent', {
        type: text ? 'keyDown' : 'rawKeyDown',
        ...event,
        ...(text ? { text } : {}),
      });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    },
    insertText: (text) => cdp.send('Input.insertText', { text }),
  };
}

// A page capture waits for the window to draw a frame, which a window the system hides or counts
// as covered never does. Past this the scene fails with the screen capture alone, which shows what
// was on screen there, instead of holding the job until the step times out.
const PAGE_CAPTURE_TIMEOUT_MS = 20000;

function withTimeout(promise, ms, message) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function capture(name, source, { keepToasts = false } = {}) {
  if (!keepToasts) await source.evaluate(REMOVE_TOASTS);
  const base = path.join(OUT_DIR, `${PLATFORM_TAG}-${name}`);
  let pageError = null;
  try {
    const { data } = await withTimeout(
      source.send('Page.captureScreenshot', { format: 'png' }),
      PAGE_CAPTURE_TIMEOUT_MS,
      `the page capture of ${name} got no frame in ${PAGE_CAPTURE_TIMEOUT_MS / 1000} s`
    );
    fs.writeFileSync(`${base}-page.png`, Buffer.from(data, 'base64'));
  } catch (error) {
    pageError = error;
  }
  // The page target has no Browser domain; the window's own screen geometry is enough.
  const bounds = await source.evaluate(
    '({ left: window.screenX, top: window.screenY, width: window.outerWidth, height: window.outerHeight })'
  );
  if (desktopKeeper) {
    const said = await desktopKeeper.sweep(runningAppPid);
    if (said.length) {
      console.log(`Clearing the desktop before ${name}: ${said.join('; ')}`);
      desktopClearedBefore.push(name);
      if (leftWindowOnScreen(said)) desktopCoveredIn.push(name);
    }
  }
  captureScreen(`${base}-screen.png`, bounds);
  if (pageError) throw pageError;
}

function reportDesktopKeeper() {
  if (desktopClearedBefore.length) {
    console.log(
      `The desktop was cleared again before ${desktopClearedBefore.length} screen capture(s), from ${desktopClearedBefore[0]} on`
    );
  }
  if (!desktopCoveredIn.length) return;
  const message = `${desktopCoveredIn.length} screen capture(s) may have a window over the app: ${desktopCoveredIn.join(', ')}`;
  console.warn(
    process.env.GITHUB_ACTIONS === 'true' ? `::warning title=Snapshot desktop::${message}` : message
  );
}

/**
 * Save a Home Assistant authorization in a profile, as a finished browser pairing does, with the
 * safe storage the app will read it with (save-oauth-authorization.cjs). Electron writes the key
 * Windows encrypts with when it quits, so the helper must be let to finish.
 */
async function saveOAuthAuthorization(profileDir, baseUrl) {
  const env = { ...process.env, SNAPSHOT_OAUTH_URL: baseUrl };
  delete env.ELECTRON_RUN_AS_NODE;
  const helper = spawn(
    require('electron'),
    [path.join(__dirname, 'save-oauth-authorization.cjs'), `--user-data-dir=${profileDir}`],
    { cwd: ROOT, env, stdio: 'inherit' }
  );
  const exited = new Promise((resolve) => helper.on('exit', resolve));
  const code = await Promise.race([exited, sleep(30000).then(() => 'timeout')]);
  if (code === 'timeout') helper.kill('SIGKILL');
  if (code !== 0) throw new Error(`Saving an authorization failed (${code})`);
}

/**
 * Start the app on the profile a start-up scene describes, capture it and stop it. `startup.config`
 * turns the fixture's settings into the config.json the app starts from, `startup.env` adds to the
 * app's environment (the system language, on Linux), and `startup.savedAuthorization` saves a
 * browser authorization beside it.
 */
async function captureStartupScene(scene, baseConfig) {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-snapshot-'));
  let launched = null;
  try {
    fs.writeFileSync(
      path.join(profileDir, 'config.json'),
      JSON.stringify(scene.startup.config(baseConfig), null, 2)
    );
    if (scene.startup.savedAuthorization) {
      await saveOAuthAuthorization(profileDir, baseConfig.homeAssistant.url);
    }
    launched = await launchApp(profileDir, scene.startup.env);
    const { cdp } = launched;
    await waitFor(() => cdp.evaluate(`document.readyState === 'complete'`), {
      label: 'the page to load',
    });
    if (scene.size) {
      await cdp.evaluate(`window.resizeTo(${scene.size.width}, ${scene.size.height})`);
      await sleep(500);
    }
    if (scene.media?.length) {
      await cdp.send('Emulation.setEmulatedMedia', { features: scene.media });
      await sleep(600);
    }
    const result = scene.setup ? await scene.setup(pageContext(cdp)) : null;
    await sleep(scene.settle ?? 900);
    await capture(scene.name, result?.capture || cdp, { keepToasts: scene.keepToasts });
    console.log(`Captured ${scene.name}`);
  } catch (error) {
    console.error(`Scene ${scene.name} failed: ${error.message}`);
    if (launched) await capture(`${scene.name}-failed`, launched.cdp).catch(() => {});
    throw error;
  } finally {
    launched?.cdp.close();
    if (launched) await stopApp(launched.app);
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const shard = parseShard(process.env.SNAPSHOT_SHARD);
  // A scene some operating systems cannot stage (a system language set for one app) is left out
  // where it would only show the default, before the shard is cut (see shard.cjs).
  const { matched, runnable, selected } = selectScenes(scenes, {
    filter: SCENE_FILTER,
    shard,
    platform: process.platform,
  });
  if (!matched.length) throw new Error(`No scene matches ${SCENE_FILTER}`);
  if (shard) {
    const part = `Shard ${shard.index}/${shard.count}`;
    // A filter can match fewer scenes than there are shards; the shards after them have nothing.
    if (!selected.length) {
      console.log(`${part}: no scenes (${runnable.length} to run on this OS)`);
      return;
    }
    console.log(
      `${part}: ${selected.length} of ${runnable.length} scenes, ${selected[0].name} to ${selected.at(-1).name}`
    );
  }
  const shared = selected.filter((scene) => !scene.startup);
  const startups = selected.filter((scene) => scene.startup);

  const server = await startMockHomeAssistant({
    token: TOKEN,
    states: buildStates(),
    services: buildServices(),
    serviceResponses: buildServiceResponses(),
    histories: buildHistories(),
    failingEntities: FAILING_ENTITIES,
    cameraPictures: buildCameraPictures(),
  });
  const haUrl = `http://127.0.0.1:${server.address().port}`;
  const baseConfig = buildConfig(haUrl);
  const failures = [];
  desktopKeeper = startDesktopKeeper({ spawn });
  try {
    if (shared.length) await captureSharedScenes(shared, { server, baseConfig, failures });
    for (const scene of startups) {
      await captureStartupScene(scene, baseConfig).catch(() => failures.push(scene.name));
    }
  } finally {
    desktopKeeper?.close();
    reportDesktopKeeper();
    server.closeAllConnections?.();
    server.close();
    await sleep(500);
  }
  console.log(`Snapshots written to ${OUT_DIR}`);
  if (failures.length)
    throw new Error(`${failures.length} scene(s) failed: ${failures.join(', ')}`);
}

/** The scenes that share one app, each starting from the fixture's dashboard. */
async function captureSharedScenes(selected, { server, baseConfig, failures }) {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-snapshot-'));
  fs.writeFileSync(path.join(profileDir, 'config.json'), JSON.stringify(baseConfig, null, 2));
  installLocalePacks(profileDir);

  // Where a scene with an Omarchy palette stages one (see prepare).
  const paletteFile = path.join(profileDir, 'state', 'omarchy', 'current', 'theme', 'colors.toml');
  let app = null;
  let cdp = null;
  try {
    ({ app, cdp } = await launchApp(profileDir));
    await waitFor(
      () => cdp.evaluate(`document.querySelectorAll('#quick-controls .control-item').length > 3`),
      { label: 'Quick Access tiles', timeoutMs: 45000 }
    );
    // Let fonts, the weather icon and the media artwork settle.
    await sleep(1500);

    // What each scene is measured against: the fixture's own settings and window.
    const settingsToReset = RESETTABLE_SETTINGS;
    function sceneSettings(scene) {
      const settings = Object.fromEntries(settingsToReset.map((key) => [key, baseConfig[key]]));
      return { ...settings, ...scene.config, ui: { ...baseConfig.ui, ...scene.ui } };
    }

    let applied = {
      settings: JSON.stringify(sceneSettings({})),
      media: '[]',
      size: WINDOW_SIZE,
      palette: false,
    };

    const openPins = [];
    const extraTargets = [];
    // Alert cards a scene opened (their CDP clients), and every card window seen so far, so a
    // scene waits for its own card rather than one that is closing.
    const alertPopups = [];
    const alertPopupTargets = [];
    let offline = false;
    let notificationsPushed = false;
    const NOTIFICATIONS = 'persistent_notification/subscribe';
    const ctx = {
      ...pageContext(cdp),
      /** The mock Home Assistant's address, for a scene that types it into the wizard. */
      homeAssistantUrl: baseConfig.homeAssistant.url,
      /**
       * Give the app the persistent notifications the fixture lists, as Home Assistant would send
       * them to its open subscription. They are not there from the start, because their bell
       * would sit in the header of every scene; `restore` takes them away again.
       */
      showNotifications() {
        notificationsPushed = true;
        server.pushEvents(NOTIFICATIONS, buildSubscriptionEvents()({ type: NOTIFICATIONS }));
      },
      /** Take Home Assistant away, as an outage does; the runner brings it back after the scene. */
      async goOffline() {
        offline = true;
        server.refuseConnections(true);
        await waitFor(() => cdp.evaluate(`document.body.classList.contains('ha-offline')`), {
          label: 'the app to notice the outage',
          timeoutMs: 15000,
        });
        await sleep(500);
      },
      /**
       * Clear the runner's own windows off the screen now, as a capture does: a scene that uses
       * the real mouse needs it, since a window that opened over a pin takes the mouse instead
       * (the WSL console on the Windows 11 image does). Does nothing where the keeper is not on.
       */
      async clearDesktop(reason) {
        if (!desktopKeeper) return;
        const said = await desktopKeeper.sweep(runningAppPid);
        if (said.length) console.log(`Clearing the desktop before ${reason}: ${said.join('; ')}`);
      },
      /**
       * Change what the home holds, as Home Assistant's own changes reach the app. Entities a
       * scene's extraStates brought are taken away after the scene as usual.
       */
      changeStates(changes) {
        server.changeStates(changes);
      },
      /**
       * Give the home rooms for this scene ({areas, entities, devices}, as the registries list
       * them). They are taken away again after the scene.
       */
      setRegistries(registries) {
        server.setRegistries(registries);
      },
      /**
       * Wait for the pop-up alert card of an entity (an alert rule opens it) and return the CDP
       * client of its window. The runner closes it after the scene.
       */
      async waitForAlertPopup(entityId) {
        const known = new Set(alertPopupTargets);
        const target = await waitFor(
          async () =>
            (await listTargets()).find(
              (entry) =>
                entry.type === 'page' &&
                entry.url.includes('mode=alert-popup') &&
                !known.has(entry.id)
            ),
          { label: `the ${entityId} alert card`, timeoutMs: 15000 }
        );
        alertPopupTargets.push(target.id);
        const client = await connectCdp(target.webSocketDebuggerUrl);
        extraTargets.push(client);
        // A card that stops answering fails its scene rather than holding the job.
        const card = {
          ...client,
          evaluate: (expression) =>
            withTimeout(
              client.evaluate(expression),
              10000,
              `the ${entityId} alert card did not answer`
            ),
        };
        alertPopups.push(card);
        const features = JSON.parse(applied.media);
        if (features.length) await card.send('Emulation.setEmulatedMedia', { features });
        await waitFor(
          () =>
            card
              .evaluate(`!!document.querySelector('.alert-popup-title')?.textContent`)
              .catch(() => false),
          { label: `the ${entityId} alert card content` }
        );
        // The card slides in, and its camera loads a snapshot.
        await sleep(1500);
        // Where the card is and whether the system shows it, for a run where the capture fails.
        const where = await card.evaluate(
          `JSON.stringify({ visibility: document.visibilityState, x: screenX, y: screenY, width: outerWidth, height: outerHeight })`
        );
        console.log(`Alert card for ${entityId}: ${where}`);
        return card;
      },
      /**
       * Pin an entity to the desktop and return the CDP client of its window. A pin made a moment
       * ago wears a ring for a moment; the pictures are of pins as they sit on the desktop, so it
       * comes off here, unless the scene is the one that shows it (`newPinRing`), which gets it
       * held still.
       */
      async openPin(entityId, { newPinRing = false } = {}) {
        const result = await cdp.evaluate(
          `window.electronAPI.pinEntityToDesktop(${JSON.stringify(entityId)})`
        );
        if (!result?.success) throw new Error(`Pinning ${entityId} failed: ${result?.error}`);
        openPins.push(entityId);
        const pinTarget = await waitFor(
          async () =>
            (await listTargets()).find(
              (entry) =>
                entry.type === 'page' &&
                entry.url.includes('mode=desktop-pin') &&
                decodeURIComponent(entry.url).includes(`entityId=${entityId}`)
            ),
          { label: `the ${entityId} pin window` }
        );
        // A new pin opens beside the main window or in the corner of the screen, depending on
        // what is pinned already; move it to one place in the free space on the right so every
        // screen capture shows its pin in the same spot. Bounds can only change in edit mode.
        const [x, y] = [WINDOW_POSITION.x + WINDOW_SIZE.width + 24, WINDOW_POSITION.y];
        await cdp.evaluate(`(async () => {
          await window.electronAPI.setDesktopPinEditMode(true);
          await window.electronAPI.updateDesktopPinBounds(${JSON.stringify(entityId)}, { x: ${x}, y: ${y} });
          await window.electronAPI.setDesktopPinEditMode(false);
        })()`);
        const pin = await connectCdp(pinTarget.webSocketDebuggerUrl);
        extraTargets.push(pin);
        // Emulation belongs to one page, so a pin window needs the scene's media features too.
        const features = JSON.parse(applied.media);
        if (features.length) await pin.send('Emulation.setEmulatedMedia', { features });
        await waitFor(() => pin.evaluate(`!!document.querySelector('.desktop-pin-shell')`), {
          label: `the ${entityId} pin content`,
        });
        // The pin is told it is new once it has loaded, which can be after this point, so both
        // are done with a rule and not by touching the class once: no ring, or (the observer puts
        // the class back when its few seconds are up) a ring that stays and holds still.
        await pin.evaluate(
          `(() => {
            const rule = document.createElement('style');
            rule.textContent = ${JSON.stringify(
              newPinRing
                ? '.desktop-pin-shell::after { animation: none !important; }'
                : '.desktop-pin-shell::after { content: none !important; }'
            )};
            document.head.appendChild(rule);
            if (${newPinRing}) {
              // Adding a class that is there still counts as a change to the observer.
              const keep = () => {
                if (!document.body.classList.contains('desktop-pin-new')) {
                  document.body.classList.add('desktop-pin-new');
                }
              };
              new MutationObserver(keep).observe(document.body, {
                attributes: true,
                attributeFilter: ['class'],
              });
              keep();
            }
          })()`
        );
        await sleep(900);
        return pin;
      },
    };

    async function closeDialogs() {
      for (let attempt = 0; attempt < 8 && (await cdp.evaluate(OPEN_DIALOGS)) > 0; attempt += 1) {
        // Escape closes most of them; the rest have a Cancel or Close button.
        await ctx.pressKey('Escape', { code: 'Escape', keyCode: 27 });
        await sleep(550);
        if ((await cdp.evaluate(OPEN_DIALOGS)) === 0) break;
        await cdp.evaluate(CLICK_DIALOG_CLOSE);
        await sleep(550);
      }
      if (await cdp.evaluate(`!!document.querySelector('#quick-controls.reorganize-mode')`)) {
        await ctx.click('#reorganize-quick-controls-btn');
        await sleep(400);
      }
    }

    async function restore() {
      if (notificationsPushed) {
        notificationsPushed = false;
        server.pushEvents(NOTIFICATIONS, [{ type: 'current', notifications: {} }]);
      }
      if (offline) {
        // Retry connects at once; waiting for the app's own backoff would run into the next scene.
        offline = false;
        server.refuseConnections(false);
        await cdp.evaluate(`document.querySelector('#widget-state-panel .btn-secondary')?.click()`);
        await waitFor(() => cdp.evaluate(`!document.body.classList.contains('ha-offline')`), {
          label: 'the app to reconnect',
          timeoutMs: 20000,
        });
        await sleep(600);
      }
      for (const card of alertPopups.splice(0)) {
        await card.evaluate(`window.electronAPI.alertPopupAction('dismiss')`).catch(() => {});
      }
      for (const pin of extraTargets.splice(0)) pin.close();
      for (const entityId of openPins.splice(0)) {
        await cdp.evaluate(
          `window.electronAPI.unpinEntityFromDesktop(${JSON.stringify(entityId)})`
        );
        await sleep(400);
      }
      // Before the dialogs close: Settings keeps the scroll position it is closed at.
      await cdp.evaluate(RESET_SETTINGS_VIEW);
      await closeDialogs();
      await cdp.evaluate(DROP_FOCUS);
    }

    async function prepare(scene) {
      // An Omarchy palette exists only for the scenes that ask for one: it adds the Follow Omarchy
      // row to Settings, which no other scene should show. The app notices a changed theme file
      // within a poll (1.5 s).
      const wantsPalette = scene.omarchyPalette === true && process.platform === 'linux';
      if (wantsPalette !== applied.palette) {
        if (wantsPalette) {
          fs.mkdirSync(path.dirname(paletteFile), { recursive: true });
          fs.writeFileSync(paletteFile, OMARCHY_PALETTE);
        } else {
          fs.rmSync(paletteFile, { force: true });
        }
        await sleep(2300);
        applied.palette = wantsPalette;
      }
      const settings = sceneSettings(scene);
      const key = JSON.stringify(settings);
      const settingsChanged = key !== applied.settings;
      if (settingsChanged) {
        await cdp.evaluate(`(async () => {
          const patch = ${key};
          const cfg = await window.electronAPI.getConfig();
          await window.electronAPI.updateConfig({ ...patch, ui: { ...cfg.ui, ...patch.ui } });
        })()`);
        // The tab bar stays hidden while there is a single page and no Right now page.
        const tabsShown =
          settings.customTabs.length > 1 || settings.ui.rightNowPage !== false
            ? `document.querySelector('#quick-access-tabs .quick-access-tab-link.active')?.dataset.tab === ${JSON.stringify(settings.activeTabId)}`
            : `document.getElementById('quick-access-tabs')?.classList.contains('hidden')`;
        await waitFor(() => cdp.evaluate(tabsShown), { label: 'the page tabs', timeoutMs: 10000 });
        // A new language takes longer to repaint than a theme.
        await sleep(settings.ui.language === baseConfig.ui.language ? 700 : 1100);
        applied.settings = key;
      }

      const size = scene.size || WINDOW_SIZE;
      if (size.width !== applied.size.width || size.height !== applied.size.height) {
        const pageSize = () => cdp.evaluate('[innerWidth, innerHeight]');
        const before = await pageSize();
        await cdp.evaluate(`window.resizeTo(${size.width}, ${size.height})`);
        // The window is sized in screen pixels, but an enlarged interface zooms the page, so the
        // page sees fewer CSS pixels than the window has.
        const zoom = settings.ui.scale || 1;
        const cssWidth = Math.round(size.width / zoom);
        const cssHeight = Math.round(size.height / zoom);
        // A window cannot be bigger than the screen holds, and a hosted runner's display is small:
        // macOS keeps a 900x700 window to 900x674 there. A size that has moved, stayed inside what
        // was asked for and stopped changing is the screen's limit, not a slow resize, so the scene
        // goes on at that size instead of waiting out the clock.
        let seen = before;
        let steadySince = Date.now();
        let reached = null;
        await waitFor(
          async () => {
            const [width, height] = (reached = await pageSize());
            if (Math.abs(width - cssWidth) <= 1 && Math.abs(height - cssHeight) <= 1) return true;
            if (width !== seen[0] || height !== seen[1]) {
              seen = [width, height];
              steadySince = Date.now();
            }
            const moved = width !== before[0] || height !== before[1];
            const inside = width <= cssWidth + 1 && height <= cssHeight + 1;
            return moved && inside && Date.now() - steadySince >= 750;
          },
          { label: `a ${size.width}x${size.height} window`, timeoutMs: 5000 }
        )
          .then(() => {
            if (Math.abs(reached[0] - cssWidth) > 1 || Math.abs(reached[1] - cssHeight) > 1)
              console.log(
                `${scene.name}: the screen holds a ${reached[0]}x${reached[1]} window, not ${cssWidth}x${cssHeight}`
              );
          })
          .catch((error) => console.warn(`${scene.name}: ${error.message}`));
        applied.size = size;
        await sleep(500);
      }

      const features = scene.media || [];
      const media = JSON.stringify(features);
      if (media !== applied.media || (features.length && settingsChanged)) {
        // A theme change while forced colours are emulated makes Chromium drop the forced
        // palette even though matchMedia still reports it, so switch the emulation off and on.
        await cdp.send('Emulation.setEmulatedMedia', { features: [] });
        if (features.length) {
          await sleep(250);
          await cdp.send('Emulation.setEmulatedMedia', { features });
        }
        await sleep(600);
        applied.media = media;
      }
    }

    for (const scene of selected) {
      // Entities only this scene needs arrive the way Home Assistant's own changes do and go again
      // once it is captured, so no other scene's lists carry them.
      const sceneStates = scene.extraStates ? scene.extraStates(new Date()) : [];
      try {
        if (scene.failCallsFor)
          server.setFailingEntities([...FAILING_ENTITIES, ...scene.failCallsFor]);
        if (sceneStates.length) server.changeStates({ add: sceneStates });
        await prepare(scene);
        const result = scene.setup ? await scene.setup(ctx) : null;
        await sleep(scene.settle ?? 900);
        await capture(scene.name, result?.capture || cdp, { keepToasts: scene.keepToasts });
        console.log(`Captured ${scene.name}`);
      } catch (error) {
        failures.push(scene.name);
        console.error(`Scene ${scene.name} failed: ${error.message}`);
        // What the window looked like when it went wrong is the best clue.
        await capture(`${scene.name}-failed`, cdp).catch(() => {});
      }
      try {
        // Reset the mock even when the scene's setup or capture failed.
        if (scene.failCallsFor) server.setFailingEntities(FAILING_ENTITIES);
        server.setRegistries(null);
        // A scene that keeps its toast for the picture must not leave it for the next scene.
        await cdp.evaluate(REMOVE_TOASTS);
        // Whatever the scene did to the page itself, which nothing here knows how to put back.
        if (scene.teardown) await scene.teardown(ctx);
        if (sceneStates.length) {
          server.changeStates({ remove: sceneStates.map((entity) => entity.entity_id) });
        }
        await restore();
      } catch (error) {
        // A dialog or pin left behind would leak into every later scene, so the run must not pass.
        failures.push(`${scene.name} (reset)`);
        console.error(`Reset after ${scene.name} failed: ${error.message}`);
      }
    }
  } finally {
    cdp?.close();
    if (app) await stopApp(app);
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
